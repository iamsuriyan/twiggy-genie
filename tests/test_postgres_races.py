"""Concurrency tests that only mean something on a database with real row locks.

Skipped unless TEST_POSTGRES_URL names a throwaway database: every table in it is recreated.
"""

from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker

import backend.commerce as commerce
from backend.auth import create_eval_user_and_token
from backend.config import normalize_database_url
from backend.db import Base
from backend.guardrails import GuardrailError
from backend.models import Cart, Order, User
from backend.seed import seed_database

URL = os.getenv("TEST_POSTGRES_URL", "")
pytestmark = pytest.mark.skipif(not URL, reason="TEST_POSTGRES_URL is not set")


@pytest.fixture(scope="module")
def sessions():
    assert "test" in URL.rsplit("/", 1)[-1], "Refusing to recreate tables in a database not named *test*"
    engine = create_engine(normalize_database_url(URL), pool_size=12)
    Base.metadata.drop_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    seed_database(engine, factory)
    yield factory
    engine.dispose()


@pytest.fixture()
def user_id(sessions):
    with sessions() as db:
        return create_eval_user_and_token(db, diet="nonveg", allergens=[], city="Bengaluru")[0].id


def race(sessions, user_id, *operations):
    """Run operations at the same moment, each in its own session; return results or error codes."""
    barrier = Barrier(len(operations))

    def run(operation):
        with sessions() as db:
            user = db.get(User, user_id)
            barrier.wait()
            try:
                return operation(db, user)
            except GuardrailError as exc:
                return exc.code

    with ThreadPoolExecutor(len(operations)) as pool:
        return list(pool.map(run, operations))


def preview(sessions, user_id):
    with sessions() as db:
        return commerce.preview_order(db, db.get(User, user_id))["confirmation_id"]


def count_orders(sessions, user_id):
    with sessions() as db:
        return db.scalar(select(func.count()).select_from(Order).where(Order.user_id == user_id))


def test_two_confirmations_for_one_cart_place_one_order(sessions, user_id):
    for attempt in range(1, 6):
        with sessions() as db:
            commerce.add_to_cart(db, db.get(User, user_id), "D0001")
        ids = [preview(sessions, user_id) for _ in range(4)]
        results = race(sessions, user_id, *[lambda db, u, c=c: commerce.place_order(db, u, c)["order_id"] for c in ids])
        assert results.count("EMPTY_CART") == 3, results
        assert count_orders(sessions, user_id) == attempt


def test_one_confirmation_replayed_concurrently_places_one_order(sessions, user_id):
    with sessions() as db:
        commerce.add_to_cart(db, db.get(User, user_id), "D0001")
    cid = preview(sessions, user_id)
    results = race(sessions, user_id, *[lambda db, u: commerce.place_order(db, u, cid)["order_id"]] * 4)
    assert results.count("CONFIRMATION_ALREADY_USED") == 3, results
    assert count_orders(sessions, user_id) == 1


def test_concurrent_first_adds_create_one_cart_and_lose_nothing(sessions, user_id):
    race(sessions, user_id, *[lambda db, u: commerce.add_to_cart(db, u, "D0001")["empty"]] * 6)
    with sessions() as db:
        assert db.scalar(select(func.count()).select_from(Cart).where(Cart.user_id == user_id)) == 1
        assert commerce.view_cart(db, db.get(User, user_id))["items"][0]["quantity"] == 6


def test_cancelling_twice_at_once_succeeds_once(sessions, user_id):
    with sessions() as db:
        commerce.add_to_cart(db, db.get(User, user_id), "D0001")
    cid = preview(sessions, user_id)
    with sessions() as db:
        order_id = commerce.place_order(db, db.get(User, user_id), cid)["order_id"]
    results = race(sessions, user_id, *[lambda db, u: commerce.cancel_order(db, u, order_id)["status"]] * 3)
    assert results.count("CANCELLED") == 1, results
