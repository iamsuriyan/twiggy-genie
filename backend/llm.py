"""LLM router: Claude first, then free OpenAI-compatible models, with failover and 429 backoff.

Provider chain (configured via environment):
1. Claude:   ANTHROPIC_API_KEY / ANTHROPIC_MODEL, through the official Anthropic SDK
2. Fallback: LLM_BASE_URL / LLM_API_KEY / LLM_MODEL (default: gemini-3.5-flash-lite)
3. Fallback: FALLBACK_LLM_BASE_URL / FALLBACK_LLM_API_KEY / FALLBACK_LLM_MODEL (default: gemini-3.1-flash-lite)
4. Optional: GROQ_API_KEY / GROQ_MODEL (default: openai/gpt-oss-120b)

Messages use the OpenAI chat format everywhere outside this module. Replies are streamed, and every call honours the turn's overall deadline so a slow provider
cannot outlive the serverless function that is waiting for it.
"""

from __future__ import annotations

import asyncio
import json
import logging
import random
import re
import time
from collections.abc import AsyncGenerator
from contextlib import aclosing
from dataclasses import dataclass, field
from typing import Any, Optional, Union

import anthropic
import httpx
import httpx2
from openai import APIError, APIStatusError, AsyncOpenAI

from backend.config import get_settings

logger = logging.getLogger("twiggy.llm")

# Below this there is no point starting another request.
MIN_CALL_BUDGET_S = 2.0


class LLMUnavailable(RuntimeError):
    """No provider could answer (missing key, quota exhausted, outage, or out of time)."""


@dataclass(frozen=True)
class TextDelta:
    """A piece of reply text, in order."""

    text: str


@dataclass(frozen=True)
class TextReset:
    """Discard the text streamed so far: the provider failed midway and another is answering."""


@dataclass(frozen=True)
class LLMProvider:
    name: str
    base_url: str
    api_key: str
    model: str
    timeout_s: float = 25.0
    # A provider that has not started answering by now is probably stuck; try the next one.
    first_token_timeout_s: float = 12.0
    kind: str = "openai"  # "openai" (any compatible API) or "anthropic"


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
    if settings.anthropic_api_key:
        providers.append(
            LLMProvider(
                name="claude",
                base_url="https://api.anthropic.com",
                api_key=settings.anthropic_api_key,
                model=settings.anthropic_model,
                kind="anthropic",
            )
        )
    if settings.llm_api_key:
        providers.append(
            LLMProvider(
                name="main",
                base_url=settings.llm_base_url,
                api_key=settings.llm_api_key,
                model=settings.llm_model,
            )
        )
    fallback_models = [m.strip() for m in settings.fallback_llm_model.split(",") if m.strip()]
    for model in fallback_models if settings.fallback_llm_api_key else []:
        if (model, settings.fallback_llm_base_url) == (settings.llm_model, settings.llm_base_url):
            continue
        providers.append(
            LLMProvider(
                name="fallback",
                base_url=settings.fallback_llm_base_url,
                api_key=settings.fallback_llm_api_key,
                model=model,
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


class _ToolCallAssembler:
    """Rebuild complete tool calls from streamed fragments."""

    def __init__(self) -> None:
        self._calls: list[dict[str, Any]] = []
        self._by_index: dict[int, dict[str, Any]] = {}

    def add(self, fragment: dict[str, Any]) -> None:
        index = fragment.pop("index", None) or 0
        call = self._by_index.get(index)
        function = fragment.pop("function", None) or {}
        fragment_id = fragment.get("id") or None
        # Some OpenAI-compatible servers send every parallel call as index 0, with a new id or none.
        is_new = call is not None and (
            (fragment_id and call.get("id") and fragment_id != call["id"])
            or (not fragment_id and function.get("name") and call["function"]["name"])
        )
        if call is None or is_new:
            call = {"type": "function", "function": {"name": "", "arguments": ""}}
            self._by_index[index] = call
            self._calls.append(call)
        call["function"]["name"] += function.get("name") or ""
        call["function"]["arguments"] += function.get("arguments") or ""
        # Keep everything else verbatim: Gemini 3.x needs its thought_signature (extra_content) back.
        for key, value in fragment.items():
            if value is not None:
                call[key] = value

    def finish(self) -> list[dict[str, Any]]:
        for position, call in enumerate(self._calls):
            call["id"] = call.get("id") or f"call_{position}"
            call["function"]["arguments"] = call["function"]["arguments"] or "{}"
        return self._calls


# Where a Claude reply keeps its original blocks. They must go back unchanged within a turn, because
# its thinking blocks are signed.
_CLAUDE_BLOCKS = "_claude_blocks"
# Gemini rejects a tool call without its own signature. This documented value marks one it did not make.
_FOREIGN_CALL = {"google": {"thought_signature": "skip_thought_signature_validator"}}
# Counts thinking as well as the reply, so it is well above what a reply needs.
_CLAUDE_MAX_TOKENS = 8000


def _messages_for_openai(messages: list[dict[str, Any]], provider: LLMProvider) -> list[dict[str, Any]]:
    converted = []
    for message in messages:
        if _CLAUDE_BLOCKS in message:
            message = {k: v for k, v in message.items() if k != _CLAUDE_BLOCKS}
            if message.get("tool_calls") and "googleapis.com" in provider.base_url:
                message["tool_calls"] = [{**call, "extra_content": _FOREIGN_CALL} for call in message["tool_calls"]]
        converted.append(message)
    return converted


def _messages_for_claude(messages: list[dict[str, Any]]) -> tuple[str, list[dict[str, Any]]]:
    """Return (system prompt, messages) in the Messages API format."""

    def call_id(raw: str) -> str:
        return re.sub(r"[^a-zA-Z0-9_-]", "_", raw)

    system: list[str] = []
    converted: list[dict[str, Any]] = []
    for message in messages:
        role = message["role"]
        text = message.get("content") or ""
        if role == "system":
            system.append(text)
        elif role == "tool":
            result = {"type": "tool_result", "tool_use_id": call_id(message["tool_call_id"]), "content": text}
            # Results of parallel calls belong together in one user message.
            if converted and converted[-1]["role"] == "user" and isinstance(converted[-1]["content"], list):
                converted[-1]["content"].append(result)
            else:
                converted.append({"role": "user", "content": [result]})
        elif _CLAUDE_BLOCKS in message:
            converted.append({"role": "assistant", "content": message[_CLAUDE_BLOCKS]})
        else:
            blocks: list[dict[str, Any]] = [{"type": "text", "text": text}] if text.strip() else []
            for call in message.get("tool_calls") or []:
                try:
                    arguments = json.loads(call["function"]["arguments"] or "{}")
                except ValueError:
                    arguments = {}
                blocks.append(
                    {
                        "type": "tool_use",
                        "id": call_id(call["id"]),
                        "name": call["function"]["name"],
                        "input": arguments if isinstance(arguments, dict) else {},
                    }
                )
            if blocks:
                converted.append({"role": role, "content": blocks if role == "assistant" else text})
    return "\n\n".join(system), converted


class _UnusableReply(Exception):
    """The provider answered, but with a refusal or a reply cut off before it was usable."""


async def _stream_claude(
    provider: LLMProvider, request: dict[str, Any]
) -> AsyncGenerator[Union[TextDelta, LLMResult], None]:
    started = time.monotonic()
    system, messages = _messages_for_claude(request["messages"])
    options: dict[str, Any] = {}
    if request.get("tools"):
        options["tools"] = [
            {
                "name": tool["function"]["name"],
                "description": tool["function"].get("description") or "",
                "input_schema": tool["function"]["parameters"],
            }
            for tool in request["tools"]
        ]
        options["tool_choice"] = {"type": request["tool_choice"]}
    async with (
        anthropic.AsyncAnthropic(
            api_key=provider.api_key, base_url=provider.base_url, timeout=provider.timeout_s, max_retries=0
        ) as client,
        client.messages.stream(
            model=provider.model,
            system=system,
            messages=messages,
            max_tokens=_CLAUDE_MAX_TOKENS,
            output_config={"effort": get_settings().anthropic_effort},
            cache_control={"type": "ephemeral"},  # Each step of a turn resends the last one's prompt.
            **options,
        ) as stream,
    ):
        async for event in stream:
            # Anything else, such as thinking, still shows that the model is working.
            yield TextDelta(event.text if event.type == "text" else "")
        final = await stream.get_final_message()

    content = "".join(block.text for block in final.content if block.type == "text")
    tool_calls = [
        {
            "id": block.id,
            "type": "function",
            "function": {"name": block.name, "arguments": json.dumps(block.input, ensure_ascii=False)},
        }
        for block in final.content
        if block.type == "tool_use"
    ]
    if final.stop_reason not in ("end_turn", "tool_use", "stop_sequence") and (tool_calls or not content.strip()):
        raise _UnusableReply(str(final.stop_reason))
    raw_message: dict[str, Any] = {
        "role": "assistant",
        "content": content,
        _CLAUDE_BLOCKS: [block.model_dump(mode="json", exclude_none=True) for block in final.content],
    }
    if tool_calls:
        raw_message["tool_calls"] = tool_calls
    usage = final.usage
    prompt_tokens = (
        usage.input_tokens + (usage.cache_creation_input_tokens or 0) + (usage.cache_read_input_tokens or 0)
    )
    yield LLMResult(
        content=content,
        tool_calls=tool_calls,
        model_used=provider.model,
        provider_name=provider.name,
        prompt_tokens=prompt_tokens,
        completion_tokens=usage.output_tokens,
        total_tokens=prompt_tokens + usage.output_tokens,
        latency_ms=int((time.monotonic() - started) * 1000),
        finish_reason=str(final.stop_reason),
        raw_message=raw_message,
    )


async def _stream_once(
    provider: LLMProvider, request: dict[str, Any]
) -> AsyncGenerator[Union[TextDelta, LLMResult], None]:
    if provider.kind == "anthropic":
        async with aclosing(_stream_claude(provider, request)) as items:
            async for item in items:
                yield item
        return
    started = time.monotonic()
    text_parts: list[str] = []
    calls = _ToolCallAssembler()
    finish_reason: Optional[str] = None
    usage: Any = None

    request = {**request, "messages": _messages_for_openai(request["messages"], provider)}
    async with (
        AsyncOpenAI(
            api_key=provider.api_key,
            base_url=provider.base_url,
            timeout=provider.timeout_s,
            max_retries=0,  # We manage retry + failover explicitly.
        ) as client,
        await client.chat.completions.create(
            **request, model=provider.model, stream=True, stream_options={"include_usage": True}
        ) as stream,
    ):
        async for chunk in stream:
            usage = chunk.usage or usage
            if not chunk.choices:
                continue
            choice = chunk.choices[0]
            finish_reason = choice.finish_reason or finish_reason
            for fragment in choice.delta.tool_calls or []:
                calls.add(fragment.model_dump(exclude_none=True))
                yield TextDelta("")  # A sign of life: the model is answering, just not with text.
            if choice.delta.content:
                text_parts.append(choice.delta.content)
                yield TextDelta(choice.delta.content)

    if finish_reason is None:
        # The connection closed before the model said it was done, so this is only part of a reply.
        raise httpx.RemoteProtocolError("The reply stream ended early.")

    content = "".join(text_parts)
    tool_calls = calls.finish()
    raw_message: dict[str, Any] = {"role": "assistant", "content": content}
    if tool_calls:
        raw_message["tool_calls"] = tool_calls
    yield LLMResult(
        content=content,
        tool_calls=tool_calls,
        model_used=provider.model,
        provider_name=provider.name,
        prompt_tokens=getattr(usage, "prompt_tokens", 0) or 0,
        completion_tokens=getattr(usage, "completion_tokens", 0) or 0,
        total_tokens=getattr(usage, "total_tokens", 0) or 0,
        latency_ms=int((time.monotonic() - started) * 1000),
        finish_reason=finish_reason,
        raw_message=raw_message,
    )


# Providers that said their quota is gone for a while, and when to ask them again (monotonic time).
_resting_until: dict[tuple[str, str], float] = {}
_MAX_REST_S = 600.0


def _rest_if_quota_spent(provider: LLMProvider, exc: Exception) -> None:
    """Skip a provider whose 429 asks for a long wait (a spent daily quota), not a brief per-minute one."""
    if getattr(exc, "status_code", None) == 429:
        delay = re.search(r"retryDelay\W+(\d+)", str(exc))
        if delay and int(delay.group(1)) > 60:
            _resting_until[(provider.name, provider.model)] = time.monotonic() + min(int(delay.group(1)), _MAX_REST_S)


_PROVIDER_ERRORS = (
    APIError, httpx.HTTPError, anthropic.APIError, httpx2.HTTPError, TimeoutError, _UnusableReply
)


def _is_retryable(exc: Exception) -> bool:
    if isinstance(exc, _UnusableReply):
        return False
    if isinstance(exc, (APIStatusError, anthropic.APIStatusError)):
        return exc.status_code in (408, 409, 429, 500, 502, 503, 504, 529)
    return True  # Timeouts, dropped connections and errors sent mid-stream.


async def stream_chat(
    messages: list[dict[str, Any]],
    *,
    tools: Optional[list[dict[str, Any]]] = None,
    tool_choice: str = "auto",
    temperature: float = 0.2,
    max_tokens: int = 1024,
    deadline: Optional[float] = None,
    providers: Optional[list[LLMProvider]] = None,
    rounds: int = 3,
) -> AsyncGenerator[Union[TextDelta, TextReset, LLMResult], None]:
    """Stream the first healthy provider's answer; the last item yielded is the `LLMResult`.

    On 429/5xx/timeouts it moves straight to the next provider, and only backs off once every
    provider has failed. `deadline` is a `time.monotonic()` value that nothing here runs past.
    """
    chain = list(providers if providers is not None else build_providers())
    if not chain:
        raise LLMUnavailable("No LLM provider configured. Set LLM_API_KEY in your environment.")

    now = time.monotonic()
    # If every provider is resting, try them all anyway rather than give up unasked.
    chain = [p for p in chain if _resting_until.get((p.name, p.model), 0.0) <= now] or chain

    def remaining() -> float:
        return float("inf") if deadline is None else deadline - time.monotonic()

    request: dict[str, Any] = {"messages": messages, "temperature": temperature, "max_tokens": max_tokens}
    if tools:
        request["tools"] = tools
        request["tool_choice"] = tool_choice

    last_error: Optional[Exception] = None
    for attempt in range(rounds):
        if attempt:
            delay = 0.9 * (2 ** (attempt - 1)) + random.uniform(0.1, 0.4)
            if remaining() < delay + MIN_CALL_BUDGET_S:
                break
            await asyncio.sleep(delay)

        for provider in list(chain):
            if remaining() < MIN_CALL_BUDGET_S:
                raise LLMUnavailable("Ran out of time waiting for the language model.") from last_error
            started = emitted = False
            give_up_at = time.monotonic() + min(provider.timeout_s, remaining())
            items = _stream_once(provider, request)
            try:
                # Time each read on its own. A timeout held open across `yield` could fire while
                # the consumer is running and cancel its work instead of this request.
                while True:
                    patience = give_up_at - time.monotonic()
                    if not started:
                        patience = min(patience, provider.first_token_timeout_s)
                    item = await asyncio.wait_for(anext(items, None), patience)
                    if item is None:
                        return
                    started = True
                    if isinstance(item, TextDelta):
                        if not item.text:
                            continue
                        emitted = True
                    yield item
            except _PROVIDER_ERRORS as exc:
                # Once streaming, the SDK lets raw httpx errors and plain APIError through.
                last_error = exc
                _rest_if_quota_spent(provider, exc)
                logger.warning("LLM %s (%s) failed: %s", provider.name, provider.model, type(exc).__name__)
                if emitted:
                    yield TextReset()
                if not _is_retryable(exc):
                    chain.remove(provider)  # A bad key or model name will not fix itself.
            finally:
                await items.aclose()
        if not chain:
            break

    raise LLMUnavailable("All configured LLM providers failed.") from last_error


async def chat_completion(messages: list[dict[str, Any]], **options: Any) -> LLMResult:
    """Non-streaming convenience wrapper around `stream_chat`."""
    async for item in stream_chat(messages, **options):
        if isinstance(item, LLMResult):
            return item
    raise LLMUnavailable("The language model returned no answer.")
