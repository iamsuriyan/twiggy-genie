"""SQLAlchemy 2.0 database engine and session management (Neon serverless-safe)."""

from __future__ import annotations

from collections.abc import Generator
from typing import Any, Callable, Optional

from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import NullPool

from backend.config import get_settings


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy ORM models."""


def _build_engine():
    settings = get_settings()
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL is not configured.")

    kwargs: dict[str, Any] = {
        "future": True,
        "pool_pre_ping": True,
    }

    if settings.database_url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
    elif settings.is_serverless:
        # Avoid holding idle pooled sockets across frozen serverless containers.
        kwargs["poolclass"] = NullPool
    else:
        kwargs["pool_size"] = 5
        kwargs["max_overflow"] = 5
        kwargs["pool_recycle"] = 300

    return create_engine(settings.database_url, **kwargs)


engine = _build_engine()
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a scoped DB session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


_session_factory_override: Optional[Callable[[], Session]] = None


def set_session_factory(factory: Optional[Callable[[], Session]]) -> None:
    """Point code that runs outside a request dependency (MCP tools, SSE) at another database."""
    global _session_factory_override
    _session_factory_override = factory


def new_session() -> Session:
    """Open a short-lived session for work that must not hold a request-scoped connection."""
    return (_session_factory_override or SessionLocal)()


def ping_db() -> dict[str, Any]:
    """Run a lightweight connectivity check against the configured database."""
    with new_session() as db:
        return {"ok": db.scalar(text("SELECT 1")) == 1}
