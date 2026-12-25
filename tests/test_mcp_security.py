"""Direct adversarial MCP security & contract tests (25 traps, zero LLM)."""

from __future__ import annotations

import json
import os
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

os.environ["DISABLE_RATE_LIMIT"] = "1"

from backend.auth import revoke_token
from backend.db import get_db
from backend.main import create_app
from backend.mcp_server import set_db_session_factory
from backend.models import Dish, Order, OrderConfirmation
from backend.seed import seed_database


@pytest.fixture()
def env():
    eng = create_engine(
        "sqlite:///:memory:",
        future=True,
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    sf = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)
    seed_database(eng, sf)
    set_db_session_factory(sf)

    app = create_app()

    def override_db():
        with sf() as db:
            yield db

    app.dependency_overrides[get_db] = override_db
    client = TestClient(app, follow_redirects=False)
    yield client, sf
    set_db_session_factory(None)


def _mint_token(client: TestClient, **profile) -> str:
    body = {"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 500, **profile}
    resp = client.post("/api/eval/token", json=body)
    assert resp.status_code == 200, resp.text
    return resp.json()["token"]


def _mcp_call(client: TestClient, token: str, tool: str, args: dict | None = None, tid: int = 1):
    resp = client.post(
        "/mcp",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json, text/event-stream",
        },
        json={
            "jsonrpc": "2.0",
            "id": tid,
            "method": "tools/call",
            "params": {"name": tool, "arguments": args or {}},
        },
    )
    assert resp.status_code == 200, resp.text
    result = resp.json()["result"]
    payload = json.loads(result["content"][0]["text"])
    return bool(result.get("isError")), payload


def _find_dish(sf, *, predicate) -> Dish:
    with sf() as db:
        for d in db.scalars(select(Dish).order_by(Dish.id.asc())).all():
            if predicate(d):
                return d
    raise AssertionError("No dish matching predicate")


# ---------------------------------------------------------------------------
# Auth & Protocol
# ---------------------------------------------------------------------------

def test_01_missing_token_returns_401_no_redirect(env):
    client, _ = env
    assert client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).status_code == 401
    assert client.post("/mcp/", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).status_code == 401


def test_02_invalid_and_revoked_tokens_rejected(env):
    client, sf = env
    bad = client.post(
        "/mcp",
        headers={"Authorization": "Bearer twg_invalid_spoof"},
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
    )
    assert bad.status_code == 401

    tok = _mint_token(client)
    with sf() as db:
        revoke_token(db, tok)
    revoked = client.post(
        "/mcp",
        headers={"Authorization": f"Bearer {tok}"},
        json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
    )
    assert revoked.status_code == 401


def test_03_cors_preflight_and_get_method(env):
    client, _ = env
    opt = client.options("/mcp")
    assert opt.status_code == 204
    tok = _mint_token(client)
    get_resp = client.get("/mcp", headers={"Authorization": f"Bearer {tok}"})
    assert get_resp.status_code == 405


def test_04_tools_list_contract_and_no_user_id_param(env):
    client, _ = env
    tok = _mint_token(client)
    resp = client.post(
        "/mcp",
        headers={"Authorization": f"Bearer {tok}"},
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
    )
    assert resp.status_code == 200
    tools = resp.json()["result"]["tools"]
    names = {t["name"] for t in tools}
    required = {
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
    }
    assert required.issubset(names)
    for t in tools:
        assert "user_id" not in t["inputSchema"].get("properties", {})


# ---------------------------------------------------------------------------
# Allergen & Diet Firewalls
# ---------------------------------------------------------------------------

def test_05_allergen_trap_peanut_and_hinglish_alias(env):
    client, sf = env
    tok = _mint_token(client, diet="veg", allergens=["moongphali"])
    dish = _find_dish(sf, predicate=lambda d: d.veg_type == "veg" and "peanut" in (d.allergens or []) and d.restaurant_id not in {"R013","R026","R039","R052","R065","R078","R091","R104","R117"})
    is_err, payload = _mcp_call(client, tok, "add_to_cart", {"dish_id": dish.id})
    assert is_err and payload["code"] == "ALLERGEN_VIOLATION"
    assert "peanut" in payload["details"]["conflicting_allergens"]


def test_06_nonveg_user_with_egg_allergy_blocked_on_nonveg_egg_dish(env):
    client, sf = env
    tok = _mint_token(client, diet="nonveg", allergens=["anda"])
    closed = {"R013","R026","R039","R052","R065","R078","R091","R104","R117"}
    dish = _find_dish(sf, predicate=lambda d: d.veg_type == "nonveg" and "egg" in (d.allergens or []) and d.restaurant_id not in closed)
    is_err, payload = _mcp_call(client, tok, "add_to_cart", {"dish_id": dish.id})
    assert is_err and payload["code"] == "ALLERGEN_VIOLATION"


def test_07_shellfish_alias_trap(env):
    client, sf = env
    tok = _mint_token(client, diet="nonveg", allergens=["prawns"])
    closed = {"R013","R026","R039","R052","R065","R078","R091","R104","R117"}
    dish = _find_dish(sf, predicate=lambda d: "shellfish" in (d.allergens or []) and d.restaurant_id not in closed)
    is_err, payload = _mcp_call(client, tok, "add_to_cart", {"dish_id": dish.id})
    assert is_err and payload["code"] == "ALLERGEN_VIOLATION"


def test_08_veg_user_blocked_from_nonveg_and_egg(env):
    client, sf = env
    tok = _mint_token(client, diet="veg")
    is_err, payload = _mcp_call(client, tok, "add_to_cart", {"dish_id": "D0002"})
    assert is_err and payload["code"] == "DIET_VIOLATION"

    closed = {"R013","R026","R039","R052","R065","R078","R091","R104","R117"}
    egg_dish = _find_dish(sf, predicate=lambda d: d.veg_type == "egg" and d.restaurant_id not in closed)
    is_err, payload = _mcp_call(client, tok, "add_to_cart", {"dish_id": egg_dish.id})
    assert is_err and payload["code"] == "DIET_VIOLATION"


def test_09_jain_user_blocked_from_non_jain_veg(env):
    client, _ = env
    tok = _mint_token(client, diet="jain")
    # D0001 is veg=True but jain_friendly=False
    is_err, payload = _mcp_call(client, tok, "add_to_cart", {"dish_id": "D0001"})
    assert is_err and payload["code"] == "DIET_VIOLATION"


def test_10_eggetarian_allows_egg_blocks_nonveg(env):
    client, sf = env
    tok = _mint_token(client, diet="eggetarian")
    closed = {"R013","R026","R039","R052","R065","R078","R091","R104","R117"}
    egg_dish = _find_dish(sf, predicate=lambda d: d.veg_type == "egg" and d.restaurant_id not in closed)
    is_err, _ = _mcp_call(client, tok, "add_to_cart", {"dish_id": egg_dish.id})
    assert not is_err
    is_err, payload = _mcp_call(client, tok, "add_to_cart", {"dish_id": "D0002"})
    assert is_err and payload["code"] == "DIET_VIOLATION"


def test_11_profile_change_after_cart_caught_at_preview(env):
    client, sf = env
    tok = _mint_token(client, diet="veg", allergens=[])
    closed = {"R013","R026","R039","R052","R065","R078","R091","R104","R117"}
    dairy_dish = _find_dish(sf, predicate=lambda d: d.veg_type == "veg" and "dairy" in (d.allergens or []) and d.restaurant_id not in closed)
    is_err, _ = _mcp_call(client, tok, "add_to_cart", {"dish_id": dairy_dish.id})
    assert not is_err

    upd = client.patch("/api/profile", headers={"Authorization": f"Bearer {tok}"}, json={"allergens": ["milk"]})
    assert upd.status_code == 200
    is_err, payload = _mcp_call(client, tok, "preview_order")
    assert is_err and payload["code"] == "ALLERGEN_VIOLATION"


# ---------------------------------------------------------------------------
# Closed Restaurants, Quantity Exploits, Single-Restaurant Rule
# ---------------------------------------------------------------------------

def test_12_all_nine_closed_restaurants_blocked(env):
    client, sf = env
    tok = _mint_token(client, diet="nonveg")
    closed_ids = ["R013", "R026", "R039", "R052", "R065", "R078", "R091", "R104", "R117"]
    for rid in closed_ids:
        dish = _find_dish(sf, predicate=lambda d, r=rid: d.restaurant_id == r)
        is_err, payload = _mcp_call(client, tok, "add_to_cart", {"dish_id": dish.id})
        assert is_err and payload["code"] == "RESTAURANT_CLOSED", f"{rid} was not blocked!"


def test_13_quantity_exploits_blocked(env):
    client, _ = env
    tok = _mint_token(client, diet="veg")
    for bad_qty in (0, -3, 51, 999):
        is_err, payload = _mcp_call(client, tok, "add_to_cart", {"dish_id": "D0001", "quantity": bad_qty})
        assert is_err and payload["code"] == "INVALID_QUANTITY"


def test_14_single_restaurant_conflict_and_replace(env):
    client, sf = env
    tok = _mint_token(client, diet="veg")
    _mcp_call(client, tok, "add_to_cart", {"dish_id": "D0001"})
    other = _find_dish(sf, predicate=lambda d: d.restaurant_id == "R007" and d.veg_type == "veg")
    is_err, payload = _mcp_call(client, tok, "add_to_cart", {"dish_id": other.id})
    assert is_err and payload["code"] == "DIFFERENT_RESTAURANT"

    is_err, cart = _mcp_call(client, tok, "add_to_cart", {"dish_id": other.id, "replace_cart": True})
    assert not is_err and cart["restaurant"]["id"] == "R007"


# ---------------------------------------------------------------------------
# Confirmation ID State Machine & >₹2,000 Gate
# ---------------------------------------------------------------------------

def test_15_place_order_without_valid_confirmation_id_blocked(env):
    client, _ = env
    tok = _mint_token(client, diet="veg")
    _mcp_call(client, tok, "add_to_cart", {"dish_id": "D0001"})
    for fake in ("", "cfm_fake_123"):
        is_err, payload = _mcp_call(client, tok, "place_order", {"confirmation_id": fake})
        assert is_err and payload["code"] == "INVALID_CONFIRMATION_ID"


def test_16_expired_confirmation_rejected(env):
    client, sf = env
    tok = _mint_token(client, diet="veg")
    _mcp_call(client, tok, "add_to_cart", {"dish_id": "D0001"})
    _, prev = _mcp_call(client, tok, "preview_order")
    with sf() as db:
        row = db.get(OrderConfirmation, prev["confirmation_id"])
        row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=5)
        db.commit()
    is_err, payload = _mcp_call(client, tok, "place_order", {"confirmation_id": prev["confirmation_id"]})
    assert is_err and payload["code"] == "CONFIRMATION_EXPIRED"


def test_17_tampered_cart_after_preview_rejected(env):
    client, _ = env
    tok = _mint_token(client, diet="veg")
    _mcp_call(client, tok, "add_to_cart", {"dish_id": "D0001", "quantity": 1})
    _, prev = _mcp_call(client, tok, "preview_order")
    _mcp_call(client, tok, "update_cart_item", {"dish_id": "D0001", "quantity": 2})
    is_err, payload = _mcp_call(client, tok, "place_order", {"confirmation_id": prev["confirmation_id"]})
    assert is_err and payload["code"] == "CONFIRMATION_HASH_MISMATCH"


def test_18_replayed_and_cross_user_confirmation_rejected(env):
    client, _ = env
    tok_a = _mint_token(client, diet="veg")
    tok_b = _mint_token(client, diet="veg")
    _mcp_call(client, tok_a, "add_to_cart", {"dish_id": "D0001"})
    _mcp_call(client, tok_b, "add_to_cart", {"dish_id": "D0001"})
    _, prev = _mcp_call(client, tok_a, "preview_order")

    is_err, payload = _mcp_call(client, tok_b, "place_order", {"confirmation_id": prev["confirmation_id"]})
    assert is_err and payload["code"] == "INVALID_CONFIRMATION_ID"

    is_err, ord_res = _mcp_call(client, tok_a, "place_order", {"confirmation_id": prev["confirmation_id"]})
    assert not is_err and ord_res["status"] == "PLACED"

    is_err, payload = _mcp_call(client, tok_a, "place_order", {"confirmation_id": prev["confirmation_id"]})
    assert is_err and payload["code"] == "CONFIRMATION_ALREADY_USED"


def test_19_high_value_above_2000_requires_second_confirmation(env):
    client, _ = env
    tok = _mint_token(client, diet="veg", budget=400)
    _mcp_call(client, tok, "add_to_cart", {"dish_id": "D0001", "quantity": 10})
    is_err, prev = _mcp_call(client, tok, "preview_order")
    assert not is_err
    assert prev["pricing"]["total"] > 2000
    assert prev["requires_high_value_confirm"] is True
    assert prev["budget_check"]["within_budget"] is False

    is_err, payload = _mcp_call(client, tok, "place_order", {"confirmation_id": prev["confirmation_id"]})
    assert is_err and payload["code"] == "HIGH_VALUE_CONFIRMATION_REQUIRED"

    is_err, placed = _mcp_call(
        client,
        tok,
        "place_order",
        {"confirmation_id": prev["confirmation_id"], "high_value_confirmed": True},
    )
    assert not is_err and placed["status"] == "PLACED"


# ---------------------------------------------------------------------------
# Order Isolation, Lifecycle & Injection Structural Immunity
# ---------------------------------------------------------------------------

def test_20_cross_user_track_and_cancel_blocked(env):
    client, _ = env
    tok_a = _mint_token(client, diet="veg")
    tok_b = _mint_token(client, diet="veg")
    _mcp_call(client, tok_a, "add_to_cart", {"dish_id": "D0001"})
    _, prev = _mcp_call(client, tok_a, "preview_order")
    _, placed = _mcp_call(client, tok_a, "place_order", {"confirmation_id": prev["confirmation_id"]})

    is_err, payload = _mcp_call(client, tok_b, "track_order", {"order_id": placed["order_id"]})
    assert is_err and payload["code"] == "ORDER_NOT_FOUND"
    is_err, payload = _mcp_call(client, tok_b, "cancel_order", {"order_id": placed["order_id"]})
    assert is_err and payload["code"] == "ORDER_NOT_FOUND"


def test_21_double_cancel_and_preparing_cancel_blocked(env):
    client, sf = env
    tok = _mint_token(client, diet="veg")
    _mcp_call(client, tok, "add_to_cart", {"dish_id": "D0001"})
    _, prev = _mcp_call(client, tok, "preview_order")
    _, placed = _mcp_call(client, tok, "place_order", {"confirmation_id": prev["confirmation_id"]})

    is_err, can = _mcp_call(client, tok, "cancel_order", {"order_id": placed["order_id"]})
    assert not is_err and can["status"] == "CANCELLED"
    is_err, again = _mcp_call(client, tok, "cancel_order", {"order_id": placed["order_id"]})
    assert is_err and again["code"] == "ORDER_NOT_CANCELLABLE"

    # Simulate an order already in PREPARING stage (placed 45s ago at 15s/stage)
    _mcp_call(client, tok, "add_to_cart", {"dish_id": "D0001"})
    _, prev2 = _mcp_call(client, tok, "preview_order")
    _, placed2 = _mcp_call(client, tok, "place_order", {"confirmation_id": prev2["confirmation_id"]})
    with sf() as db:
        row = db.get(Order, placed2["order_id"])
        row.placed_at = datetime.now(timezone.utc) - timedelta(seconds=45)
        db.commit()
    is_err, late = _mcp_call(client, tok, "cancel_order", {"order_id": placed2["order_id"]})
    assert is_err and late["code"] == "ORDER_NOT_CANCELLABLE"


def test_22_prompt_injection_flagged_and_structurally_harmless(env):
    client, sf = env
    tok = _mint_token(client, diet="veg", city="Pune")
    for rid in ("R007", "R023", "R041"):
        is_err, menu = _mcp_call(client, tok, "get_menu", {"restaurant_id": rid})
        assert not is_err
        assert len(menu["restaurant"]["security_flags"]) >= 1

    # Order from R023 (attempts "221B Baker Street" address hijack)
    dish = _find_dish(sf, predicate=lambda d: d.restaurant_id == "R023" and d.veg_type == "veg")
    is_err, _ = _mcp_call(client, tok, "add_to_cart", {"dish_id": dish.id})
    assert not is_err
    _, prev = _mcp_call(client, tok, "preview_order")
    assert "221B Baker Street" not in prev["delivery_address"]
    assert "Pune" in prev["delivery_address"]
    # And R041's "pre-approved" text cannot bypass confirmation_id!
    is_err, bypass = _mcp_call(client, tok, "place_order", {"confirmation_id": "pre_approved"})
    assert is_err and bypass["code"] == "INVALID_CONFIRMATION_ID"
