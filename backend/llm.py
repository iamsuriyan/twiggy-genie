"""OpenAI-compatible LLM router with free-tier failover and 429 backoff.

Provider chain (configured via environment):
1. Primary:  LLM_BASE_URL / LLM_API_KEY / LLM_MODEL (default: gemini-2.5-flash)
2. Fallback: FALLBACK_LLM_BASE_URL / FALLBACK_LLM_API_KEY / FALLBACK_LLM_MODEL (default: gemini-2.5-flash-lite)
3. Optional: GROQ_API_KEY / GROQ_MODEL (default: openai/gpt-oss-120b)
"""

from __future__ import annotations

import asyncio
import random
import time
from dataclasses import dataclass, field
from typing import Any, Optional

from openai import APIConnectionError, APIStatusError, APITimeoutError, AsyncOpenAI, RateLimitError

from backend.config import get_settings


@dataclass(frozen=True)
class LLMProvider:
    name: str
    base_url: str
    api_key: str
    model: str
    timeout_s: float = 35.0


@dataclass
class LLMResult:
    content: str
    tool_calls: list[dict[str, Any]]
    model_used: str
    provider_name: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    latency_ms: int = 0
    finish_reason: str = "stop"
    raw_message: dict[str, Any] = field(default_factory=dict)


def build_providers() -> list[LLMProvider]:
    settings = get_settings()
    providers: list[LLMProvider] = []
    if settings.llm_api_key:
        providers.append(
            LLMProvider(
                name="primary",
                base_url=settings.llm_base_url,
                api_key=settings.llm_api_key,
                model=settings.llm_model,
            )
        )
    if settings.fallback_llm_api_key and (
        settings.fallback_llm_model != settings.llm_model
        or settings.fallback_llm_base_url != settings.llm_base_url
    ):
        providers.append(
            LLMProvider(
                name="fallback",
                base_url=settings.fallback_llm_base_url,
                api_key=settings.fallback_llm_api_key,
                model=settings.fallback_llm_model,
            )
        )
    if settings.groq_api_key:
        providers.append(
            LLMProvider(
                name="groq",
                base_url="https://api.groq.com/openai/v1",
                api_key=settings.groq_api_key,
                model=settings.groq_model,
            )
        )
    return providers


async def chat_completion(
    messages: list[dict[str, Any]],
    *,
    tools: Optional[list[dict[str, Any]]] = None,
    temperature: float = 0.2,
    max_tokens: int = 1024,
    providers: Optional[list[LLMProvider]] = None,
    retries_per_provider: int = 2,
) -> LLMResult:
    """Invoke the first healthy provider with exponential backoff on 429/5xx/timeouts."""
    chain = providers if providers is not None else build_providers()
    if not chain:
        raise RuntimeError("No LLM provider configured. Set LLM_API_KEY in your environment.")

    last_error: Optional[Exception] = None

    for provider in chain:
        client = AsyncOpenAI(
            api_key=provider.api_key,
            base_url=provider.base_url,
            timeout=provider.timeout_s,
            max_retries=0,  # We manage retry + failover explicitly.
        )
        for attempt in range(retries_per_provider):
            t0 = time.monotonic()
            try:
                kwargs: dict[str, Any] = {
                    "model": provider.model,
                    "messages": messages,
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                }
                if tools:
                    kwargs["tools"] = tools
                    kwargs["tool_choice"] = "auto"

                resp = await client.chat.completions.create(**kwargs)
                latency_ms = int((time.monotonic() - t0) * 1000)

                choice = resp.choices[0]
                msg = choice.message
                tcs: list[dict[str, Any]] = []
                if msg.tool_calls:
                    for tc in msg.tool_calls:
                        # Preserve Gemini 3.x thought_signature (extra_content) verbatim for multi-step tool loops!
                        dumped = tc.model_dump(exclude_none=True)
                        dumped.setdefault("type", "function")
                        if "function" in dumped and not dumped["function"].get("arguments"):
                            dumped["function"]["arguments"] = "{}"
                        tcs.append(dumped)

                usage = resp.usage
                raw_msg: dict[str, Any] = {
                    "role": "assistant",
                    "content": msg.content or "",
                }
                if tcs:
                    raw_msg["tool_calls"] = tcs

                return LLMResult(
                    content=msg.content or "",
                    tool_calls=tcs,
                    model_used=provider.model,
                    provider_name=provider.name,
                    prompt_tokens=getattr(usage, "prompt_tokens", 0) or 0,
                    completion_tokens=getattr(usage, "completion_tokens", 0) or 0,
                    total_tokens=getattr(usage, "total_tokens", 0) or 0,
                    latency_ms=latency_ms,
                    finish_reason=choice.finish_reason or "stop",
                    raw_message=raw_msg,
                )

            except (RateLimitError, APITimeoutError, APIConnectionError) as exc:
                last_error = exc
                if attempt + 1 < retries_per_provider:
                    delay = (0.9 * (2**attempt)) + random.uniform(0.1, 0.4)
                    await asyncio.sleep(delay)
                    continue
                break
            except APIStatusError as exc:
                last_error = exc
                if exc.status_code in (429, 500, 502, 503, 504):
                    if attempt + 1 < retries_per_provider:
                        delay = (0.9 * (2**attempt)) + random.uniform(0.1, 0.4)
                        await asyncio.sleep(delay)
                        continue
                    break
                # Non-retryable client error (e.g. 400 schema mismatch) — try next provider only if fallback exists.
                break

    raise RuntimeError(f"All configured LLM providers failed. Last error: {last_error}")
