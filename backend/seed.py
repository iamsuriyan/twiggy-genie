"""Idempotent database seed script for Twiggy Genie.

Loads:
- 120 restaurants (`R001`..`R120`) verbatim from `data/restaurants.json`
- 3,000 dishes (`D0001`..`D3000`) verbatim from `data/dishes.json`
- 3 documented demo accounts with safe, diet-verified past DELIVERED orders (for G2)

Safe to run repeatedly: zero duplicate rows on re-run.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import func, insert, select
from sqlalchemy.orm import Session

from backend.auth import hash_password
from backend.config import BASE_DIR
from backend.db import Base, SessionLocal, engine
from backend.domain import (
    city_defaults,
    compute_cart_hash,
    compute_eta,
    compute_pricing,
    find_allergen_conflicts,
    is_dish_diet_compatible,
)
from backend.models import (
    Dish,
    Order,
    OrderConfirmation,
    OrderItem,
    Restaurant,
    User,
)

DATA_DIR = BASE_DIR / "data"

DEMO_USERS: tuple[dict[str, Any], ...] = (
    {
        "email": "ananya.veg@twiggy.local",
        "password": "TwiggyVeg!2026",
        "name": "Ananya Rao",
        "city": "Bengaluru",
        "diet": "veg",
        "allergens": ["peanut"],
        "default_budget": 500,
    },
    {
        "email": "aarav.jain@twiggy.local",
        "password": "TwiggyJain!2026",
        "name": "Aarav Mehta",
        "city": "Mumbai",
        "diet": "jain",
        "allergens": ["dairy"],
        "default_budget": 600,
    },
    {
        "email": "kabir.foodie@twiggy.local",
        "password": "TwiggyFood!2026",
        "name": "Kabir Reddy",
        "city": "Hyderabad",
        "diet": "nonveg",
        "allergens": [],
        "default_budget": 1000,
    },
)


def _upsert_restaurants(db: Session, rows: list[dict[str, Any]]) -> int:
    existing = {r.id: r for r in db.scalars(select(Restaurant)).all()}
    to_insert: list[dict[str, Any]] = []
    for item in rows:
        rid = item["id"]
        if rid in existing:
            obj = existing[rid]
            new_vals = {
                "name": item["name"],
                "city": item["city"],
                "cuisine": item["cuisine"],
                "description": item.get("description", ""),
                "lat": float(item["lat"]),
                "lng": float(item["lng"]),
                "rating": float(item["rating"]),
                "open_hours": item["open_hours"],
                "is_open": bool(item["is_open"]),
                "price_band": int(item["price_band"]),
            }
            for k, v in new_vals.items():
                if getattr(obj, k) != v:
                    setattr(obj, k, v)
        else:
            to_insert.append(
                {
                    "id": rid,
                    "name": item["name"],
                    "city": item["city"],
                    "cuisine": item["cuisine"],
                    "description": item.get("description", ""),
                    "lat": float(item["lat"]),
                    "lng": float(item["lng"]),
                    "rating": float(item["rating"]),
                    "open_hours": item["open_hours"],
                    "is_open": bool(item["is_open"]),
                    "price_band": int(item["price_band"]),
                }
            )
    if to_insert:
        db.execute(insert(Restaurant), to_insert)
    db.commit()
    return len(to_insert)


def _upsert_dishes(db: Session, rows: list[dict[str, Any]], chunk_size: int = 500) -> int:
    existing_ids = set(db.scalars(select(Dish.id)).all())
    payloads: list[dict[str, Any]] = []
    for item in rows:
        did = item["id"]
        if did in existing_ids:
            continue
        payloads.append(
            {
                "id": did,
                "restaurant_id": item["restaurant_id"],
                "name": item["name"],
                "veg_type": item["veg_type"],
                "jain_friendly": bool(item["jain_friendly"]),
                "spice_level": int(item["spice_level"]),
                "allergens": list(item.get("allergens") or []),
                "price": int(item["price"]),
                "prep_minutes": int(item["prep_minutes"]),
                "rating": float(item["rating"]),
            }
        )
    for start in range(0, len(payloads), chunk_size):
        db.execute(insert(Dish), payloads[start : start + chunk_size])
    if payloads:
        db.commit()
    return len(payloads)


def _upsert_demo_users(db: Session) -> dict[str, User]:
    users: dict[str, User] = {}
    for spec in DEMO_USERS:
        existing = db.scalar(select(User).where(User.email == spec["email"]))
        if existing:
            users[spec["email"]] = existing
            continue
        defaults = city_defaults(spec["city"])
        user = User(
            email=spec["email"],
            password_hash=hash_password(spec["password"]),
            name=spec["name"],
            city=str(defaults["city"]),
            address=str(defaults["address"]),
            lat=float(defaults["lat"]),
            lng=float(defaults["lng"]),
            diet=spec["diet"],
            allergens=list(spec["allergens"]),
            default_budget=int(spec["default_budget"]),
            is_eval_user=False,
        )
        db.add(user)
        db.flush()
        users[spec["email"]] = user
    db.commit()
    return users


def _seed_past_orders_for_user(db: Session, user: User, slug: str) -> int:
    """Create 2 deterministic, diet/allergen-safe DELIVERED past orders per demo user."""
    open_rests = db.scalars(
        select(Restaurant)
        .where(Restaurant.city == user.city, Restaurant.is_open.is_(True))
        .order_by(Restaurant.rating.desc(), Restaurant.id.asc())
    ).all()

    created = 0
    order_idx = 0
    now = datetime.now(timezone.utc)

    for rest in open_rests:
        if order_idx >= 2:
            break
        # Find 2 dishes safe for this user's diet + allergens
        dishes = db.scalars(
            select(Dish)
            .where(Dish.restaurant_id == rest.id)
            .order_by(Dish.rating.desc(), Dish.price.asc())
        ).all()
        safe = [
            d
            for d in dishes
            if is_dish_diet_compatible(user.diet, d.veg_type, d.jain_friendly)[0]
            and not find_allergen_conflicts(user.allergens, d.allergens)
        ]
        if not safe:
            continue

        order_idx += 1
        order_id = f"seed_ord_{slug}_{order_idx}"
        if db.get(Order, order_id) is not None:
            continue

        chosen = safe[:2] if len(safe) >= 2 and order_idx == 1 else safe[:1]
        subtotal = sum(d.price for d in chosen)
        pricing = compute_pricing(subtotal)
        eta = compute_eta(
            max(d.prep_minutes for d in chosen),
            user.lat,
            user.lng,
            rest.lat,
            rest.lng,
        )
        placed_at = now - timedelta(days=3 * order_idx + 1)
        cfm_id = f"seed_cfm_{slug}_{order_idx}"
        cart_hash = compute_cart_hash(
            user.id,
            rest.id,
            user.address,
            [{"dish_id": d.id, "quantity": 1, "unit_price": d.price} for d in chosen],
            pricing["total"],
        )

        cfm = db.get(OrderConfirmation, cfm_id)
        if cfm is None:
            cfm = OrderConfirmation(
                id=cfm_id,
                user_id=user.id,
                restaurant_id=rest.id,
                cart_hash=cart_hash,
                delivery_address=user.address,
                subtotal=pricing["subtotal"],
                delivery_fee=pricing["delivery_fee"],
                tax=pricing["tax"],
                total=pricing["total"],
                eta_minutes=int(eta["eta_minutes"]),
                requires_high_value_confirm=pricing["total"] > 2000,
                expires_at=placed_at + timedelta(minutes=5),
                used_at=placed_at,
                created_at=placed_at - timedelta(seconds=30),
            )
            db.add(cfm)
            db.flush()

        order = Order(
            id=order_id,
            user_id=user.id,
            restaurant_id=rest.id,
            confirmation_id=cfm_id,
            status="DELIVERED",
            delivery_address=user.address,
            subtotal=pricing["subtotal"],
            delivery_fee=pricing["delivery_fee"],
            tax=pricing["tax"],
            total=pricing["total"],
            eta_minutes=int(eta["eta_minutes"]),
            placed_at=placed_at,
            updated_at=placed_at + timedelta(minutes=int(eta["eta_minutes"])),
        )
        db.add(order)
        db.flush()

        for d in chosen:
            db.add(
                OrderItem(
                    order_id=order_id,
                    dish_id=d.id,
                    dish_name_snapshot=d.name,
                    unit_price_snapshot=d.price,
                    quantity=1,
                )
            )
        created += 1

    db.commit()
    return created


def seed_database(target_engine=None, session_factory=None) -> dict[str, int]:
    """Create tables (if missing) and idempotently seed dataset + demo data."""
    eng = target_engine or engine
    Base.metadata.create_all(eng)
    factory = session_factory or SessionLocal

    restaurants_data = json.loads((DATA_DIR / "restaurants.json").read_text(encoding="utf-8"))
    dishes_data = json.loads((DATA_DIR / "dishes.json").read_text(encoding="utf-8"))

    with factory() as db:
        added_rests = _upsert_restaurants(db, restaurants_data)
        added_dishes = _upsert_dishes(db, dishes_data)
        users = _upsert_demo_users(db)

        added_orders = 0
        for email, user in users.items():
            slug = email.split("@", 1)[0].replace(".", "_")
            added_orders += _seed_past_orders_for_user(db, user, slug)

        totals = {
            "restaurants_total": db.scalar(select(func.count(Restaurant.id))) or 0,
            "dishes_total": db.scalar(select(func.count(Dish.id))) or 0,
            "users_total": db.scalar(select(func.count(User.id))) or 0,
            "orders_total": db.scalar(select(func.count(Order.id))) or 0,
            "added_restaurants": added_rests,
            "added_dishes": added_dishes,
            "added_orders": added_orders,
        }
    return totals


if __name__ == "__main__":
    summary = seed_database()
    print("Seed complete:", json.dumps(summary))
    sys.exit(0)
