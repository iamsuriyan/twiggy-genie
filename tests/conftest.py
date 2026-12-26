"""Shared fixtures. Runs before any backend import, so tests never read real credentials.

Without this, importing `backend.db` would need a DATABASE_URL (failing on a fresh clone) or
would pick up `.env.local` and point at the live database.
"""

from __future__ import annotations

import json
import os
from types import SimpleNamespace

os.environ.update(
    {
        "ENV": "test",
        "DATABASE_URL": "sqlite+pysqlite:///:memory:",
        "DATABASE_URL_UNPOOLED": "",
        "SESSION_SECRET": "unit-test-signing-key-0123456789abcdef",
        "ANTHROPIC_API_KEY": "",
        "LLM_API_KEY": "",
        "FALLBACK_LLM_API_KEY": "",
        "GROQ_API_KEY": "",
        "VOICE_API_KEY": "",
        "DISABLE_RATE_LIMIT": "1",
        "CORS_ORIGINS": "http://localhost:3000",
        "APP_BASE_URL": "http://localhost:3000",
    }
)
os.environ.pop("VERCEL", None)
os.environ.pop("VERCEL_ENV", None)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from backend.db import get_db, set_session_factory  # noqa: E402
from backend.main import create_app  # noqa: E402
from backend.seed import seed_database  # noqa: E402


class Api:
    """A seeded app plus the calls most tests make."""

    def __init__(self, client: TestClient, sessions: sessionmaker) -> None:
        self.client = client
        self.sessions = sessions
        self.app = client.app

    def token(self, **profile) -> str:
        body = {"diet": "nonveg", "allergens": [], "city": "Bengaluru", "budget": 500, **profile}
        resp = self.client.post("/api/eval/token", json=body)
        assert resp.status_code == 200, resp.text
        return resp.json()["token"]

    @staticmethod
    def auth(token: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {token}"}

    def rpc(self, token: str, body, **headers):
        return self.client.post("/mcp", headers={**self.auth(token), **headers}, json=body)

    def tool(self, token: str, name: str, **args) -> SimpleNamespace:
        resp = self.rpc(
            token, {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}}
        )
        assert resp.status_code == 200, resp.text
        result = resp.json()["result"]
        return SimpleNamespace(error=bool(result.get("isError")), data=json.loads(result["content"][0]["text"]))

    def place_one(self, token: str, dish_id: str = "D0001", quantity: int = 1) -> dict:
        assert not self.tool(token, "add_to_cart", dish_id=dish_id, quantity=quantity).error
        preview = self.tool(token, "preview_order").data
        placed = self.tool(token, "place_order", confirmation_id=preview["confirmation_id"], high_value_confirmed=True)
        assert not placed.error, placed.data
        return placed.data


def _memory_engine():
    return create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)


@pytest.fixture(scope="session")
def seeded_template():
    """Seed the 3,000-dish catalogue once; each test gets its own copy."""
    engine = _memory_engine()
    seed_database(engine, sessionmaker(bind=engine, autoflush=False, expire_on_commit=False))
    yield engine
    engine.dispose()


@pytest.fixture()
def api(seeded_template):
    engine = _memory_engine()
    with seeded_template.connect() as source, engine.connect() as target:
        source.connection.driver_connection.backup(target.connection.driver_connection)
    sessions = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    set_session_factory(sessions)

    app = create_app()

    def override_db():
        with sessions() as db:
            yield db

    app.dependency_overrides[get_db] = override_db
    yield Api(TestClient(app, follow_redirects=False, raise_server_exceptions=False), sessions)
    set_session_factory(None)
    engine.dispose()
