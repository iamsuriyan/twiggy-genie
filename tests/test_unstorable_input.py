"""Postgres refuses text holding a NUL character. SQLite takes it, so its refusal is imitated here."""

import pytest
from sqlalchemy.exc import DataError

import backend.commerce as commerce


@pytest.fixture
def refusing_database(monkeypatch):
    def refuse(*_args, **_kwargs):
        raise DataError("SELECT", {}, Exception("cannot contain NUL"))

    monkeypatch.setattr(commerce, "add_to_cart", refuse)


def test_api_answers_422(api, refusing_database):
    token = api.token(city="Pune")
    response = api.client.post(
        "/api/cart/items", json={"dish_id": "D1", "quantity": 1}, headers={"Authorization": f"Bearer {token}"}
    )
    assert response.status_code == 422
    assert response.json()["code"] == "INVALID_INPUT"


def test_mcp_tool_says_so(api, refusing_database):
    result = api.tool(api.token(city="Pune"), "add_to_cart", dish_id="D1", quantity=1)
    assert result.data["code"] == "VALIDATION_ERROR"
