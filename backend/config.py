"""Application configuration with fail-fast production secret validation."""

from __future__ import annotations

import os
import secrets
from functools import lru_cache
from pathlib import Path
from typing import List

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent
_WEAK_SECRET_MARKERS = ("replace-with", "changeme", "secret", "example", "default")


def normalize_database_url(url: str) -> str:
    """Normalize Neon/Postgres URLs to SQLAlchemy psycopg3 driver format."""
    cleaned = url.strip()
    if cleaned.startswith("postgres://"):
        cleaned = "postgresql+psycopg://" + cleaned[len("postgres://") :]
    elif cleaned.startswith("postgresql://") and "+psycopg" not in cleaned.split("://", 1)[0]:
        cleaned = "postgresql+psycopg://" + cleaned[len("postgresql://") :]
    return cleaned


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(BASE_DIR / ".env.local"), str(BASE_DIR / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    env: str = "development"
    database_url: str = ""
    database_url_unpooled: str = ""

    app_base_url: str = "http://localhost:3000"
    mcp_internal_url: str = "http://127.0.0.1:8000/mcp"
    cors_origins: str = "http://localhost:3000"

    session_secret: str = ""
    session_cookie_name: str = "twiggy_session"
    session_ttl_hours: int = 168  # 7 days

    # Primary LLM: Claude. Leave the key empty to run on the free models below only.
    anthropic_api_key: str = ""
    anthropic_model: str = "claude-opus-5-6"
    anthropic_effort: str = "low"  # low | medium | high; higher thinks longer before replying

    # First fallback, or the primary when there is no Anthropic key (Google AI Studio OpenAI-compatible endpoint)
    llm_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai/"
    llm_api_key: str = ""
    llm_model: str = "gemini-3.5-flash-lite"

    # Second free LLM. Several models may be listed, tried in order: each has its own free quota.
    fallback_llm_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai/"
    fallback_llm_api_key: str = ""
    fallback_llm_model: str = "gemini-3.1-flash-lite,gemini-3-flash-preview"

    # Optional last fallback LLM (Groq free tier)
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-120b"

    # Speech, through Gemini's own API. Uses LLM_API_KEY unless VOICE_API_KEY is set. Models are tried
    # in order, those with a large free quota first (2.5 Flash-Lite allows only 20 requests a day). Chat's main
    # model comes after its fallback, so voice rarely eats into it.
    voice_api_key: str = ""
    voice_base_url: str = "https://generativelanguage.googleapis.com/v1beta"
    voice_transcribe_models: str = "gemini-3.1-flash-lite,gemini-3.5-flash-lite,gemini-3-flash-preview,gemini-2.5-flash-lite"
    voice_speak_models: str = "gemini-3.8-flash-lite-tts,gemini-3.8-flash-tts,gemini-3.1-flash-tts-preview"
    voice_name: str = "Kore"

    # Order lifecycle simulator
    order_stage_seconds: int = 15

    # Confirmation & agent safety bounds
    confirmation_ttl_minutes: int = 5
    high_value_threshold: int = 2000
    max_agent_steps: int = 8
    # Whole-turn budget. Must stay below the 60s function limit so the user always gets a reply.
    agent_turn_timeout_s: float = 50.0
    max_chat_message_chars: int = 1500

    # Kitchens farther than this are always flagged. Set the switch to refuse them outright.
    max_delivery_km: float = 40.0
    enforce_delivery_range: bool = False

    # Rate limits (requests per minute)
    rate_limit_chat_rpm: int = 20
    rate_limit_chat_ip_rpm: int = 60
    rate_limit_auth_rpm: int = 20
    # Per account. Higher than the per-IP limit so one client cannot lock somebody else out.
    rate_limit_login_failures_rpm: int = 30
    rate_limit_eval_token_rpm: int = 60
    rate_limit_mcp_rpm: int = 300
    rate_limit_group_rpm: int = 120
    rate_limit_voice_rpm: int = 20

    # Set only when self-hosting behind one reverse proxy that appends X-Forwarded-For.
    trust_proxy_headers: bool = False

    # Personal MCP tokens (Profile -> Connect an AI assistant)
    mcp_token_ttl_days: int = 90
    max_active_mcp_tokens: int = 10

    @field_validator("database_url", "database_url_unpooled", mode="before")
    @classmethod
    def _normalize_db(cls, value: str) -> str:
        return normalize_database_url(value) if value else ""

    @property
    def voice_key(self) -> str:
        if self.voice_api_key:
            return self.voice_api_key
        # The chat key only works for speech when it is a Google one.
        return self.llm_api_key if "googleapis.com" in self.llm_base_url else ""

    @property
    def is_production(self) -> bool:
        return self.env.lower() == "production" or bool(os.getenv("VERCEL_ENV") == "production")

    @property
    def is_serverless(self) -> bool:
        return any(os.getenv(name) for name in ("VERCEL", "VERCEL_ENV", "AWS_LAMBDA_FUNCTION_NAME"))

    @property
    def secure_cookies(self) -> bool:
        # Preview deployments are served over HTTPS too, not just production.
        return self.is_production or self.is_serverless

    @property
    def cors_origin_list(self) -> List[str]:
        origins = [o.strip().rstrip("/") for o in self.cors_origins.split(",") if o.strip()]
        base = self.app_base_url.strip().rstrip("/")
        if base and base not in origins:
            origins.append(base)
        return origins

    def validate_runtime(self) -> None:
        """Fail fast on missing or weak secrets in production."""
        if not self.database_url:
            if self.is_production:
                raise RuntimeError("DATABASE_URL is required in production.")
        if self.is_production:
            secret = self.session_secret.strip()
            if (
                len(secret) < 32
                or any(marker in secret.lower() for marker in _WEAK_SECRET_MARKERS)
            ):
                raise RuntimeError(
                    "SESSION_SECRET must be a strong random value (>=32 chars) in production."
                )
        elif not self.session_secret:
            # Ephemeral local dev secret so dev never crashes or ships a hardcoded constant.
            object.__setattr__(self, "session_secret", secrets.token_hex(32))


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    settings = Settings()
    settings.validate_runtime()
    return settings
