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

    # Primary free LLM (Google AI Studio OpenAI-compatible endpoint)
    llm_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai/"
    llm_api_key: str = ""
    llm_model: str = "gemini-3.5-flash-lite"

    # Automatic free fallback LLM
    fallback_llm_base_url: str = "https://generativelanguage.googleapis.com/v1beta/openai/"
    fallback_llm_api_key: str = ""
    fallback_llm_model: str = "gemini-3.1-flash-lite"

    # Optional third fallback LLM (Groq free tier)
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-120b"

    # Order lifecycle simulator
    order_stage_seconds: int = 15

    # Confirmation & agent safety bounds
    confirmation_ttl_minutes: int = 5
    high_value_threshold: int = 2000
    max_agent_steps: int = 8
    max_chat_message_chars: int = 1500

    # Rate limits (requests per minute)
    rate_limit_chat_rpm: int = 20
    rate_limit_auth_rpm: int = 20
    rate_limit_eval_token_rpm: int = 60

    @field_validator("database_url", "database_url_unpooled", mode="before")
    @classmethod
    def _normalize_db(cls, value: str) -> str:
        return normalize_database_url(value) if value else ""

    @property
    def is_production(self) -> bool:
        return self.env.lower() == "production" or bool(os.getenv("VERCEL_ENV") == "production")

    @property
    def is_serverless(self) -> bool:
        return bool(os.getenv("VERCEL"))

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
