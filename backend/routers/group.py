"""Shared Group Orders API with per-friend diet/allergen guardrails.

Every member who adds an item through `/group/{code}` has their OWN diet and
allergens enforced by `assert_dish_safe_for_profile`. When the host checks out,
the server still enforces a real DB `confirmation_id` from preview + the >₹2,000
second-confirmation gate.
"""

from __future__ import annotations

import secrets
import string
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.auth import get_current_user, get_optional_user
from backend.config import get_settings
from backend.db import get_db
from backend.domain import (
    compute_cart_hash,
    compute_eta,
    compute_pricing,
    ensure_utc,
    find_allergen_conflicts,
    is_dish_diet_compatible,
    normalize_allergens,
    normalize_diet,
)
from backend.guardrails import (
    GuardrailError,
    assert_confirmation_valid,
    assert_dish_safe_for_profile,
    assert_restaurant_open,
    evaluate_budget,
    validate_quantity,
)
from backend.models import (
    Dish,
    GroupOrder,
    GroupOrderItem,
    Order,
    OrderConfirmation,
    OrderItem,
    Restaurant,
    User,
)
from backend.schemas import GroupAddItemRequest, GroupCreateRequest, PlaceOrderRequest

router = APIRouter(prefix="/api/group", tags=["group"])

_CODE_ALPHABET = string.ascii_uppercase + string.digits


def _new_code(db: Session) -> str:
    for _ in range(10):
        code = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(6))
        if db.get(GroupOrder, code) is None:
            return code
    return secrets.token_hex(4).upper()


def _serialize_group(db: Session, group: GroupOrder) -> dict[str, Any]:
    rest = db.get(Restaurant, group.restaurant_id)
    host = db.get(User, group.host_user_id)
    dishes = db.scalars(
        select(Dish).where(Dish.restaurant_id == group.restaurant_id).order_by(Dish.rating.desc(), Dish.price.asc())
    ).all()
    items = db.scalars(
        select(GroupOrderItem)
        .where(GroupOrderItem.group_code == group.code)
        .order_by(GroupOrderItem.created_at.asc())
    ).all()

    dish_map = {d.id: d for d in dishes}
    line_items: list[dict[str, Any]] = []
    by_member: dict[str, int] = defaultdict(int)
    subtotal = 0
    max_prep = 18

    for it in items:
        d = dish_map.get(it.dish_id)
        if not d:
            continue
        line_total = d.price * it.quantity
        subtotal += line_total
        by_member[it.member_name] += line_total
        max_prep = max(max_prep, d.prep_minutes)
        line_items.append(
            {
                "id": it.id,
                "member_name": it.member_name,
                "member_diet": it.member_diet,
                "member_allergens": list(it.member_allergens or []),
                "dish_id": d.id,
                "dish_name": d.name,
                "veg_type": d.veg_type,
                "jain_friendly": d.jain_friendly,
                "unit_price": d.price,
                "quantity": it.quantity,
                "line_total": line_total,
            }
        )

    pricing = compute_pricing(subtotal)
    eta = (
        compute_eta(max_prep, host.lat, host.lng, rest.lat, rest.lng)
        if host and rest
        else {"eta_minutes": max_prep, "prep_minutes": max_prep, "travel_minutes": 0, "distance_km": 0.0}
    )
    is_expired = datetime.now(timezone.utc) > ensure_utc(group.expires_at)

    return {
        "code": group.code,
        "status": "EXPIRED" if (group.status == "OPEN" and is_expired) else group.status,
        "host_user_id": group.host_user_id,
        "host_name": host.name if host else "Host",
        "order_id": group.order_id,
        "expires_at": group.expires_at.isoformat(),
        "restaurant": (
            {
                "id": rest.id,
                "name": rest.name,
                "city": rest.city,
                "cuisine": rest.cuisine,
                "is_open": rest.is_open,
                "open_hours": rest.open_hours,
                "rating": rest.rating,
            }
            if rest
            else None
        ),
        "menu": [
            {
                "id": d.id,
                "name": d.name,
                "veg_type": d.veg_type,
                "jain_friendly": d.jain_friendly,
                "spice_level": d.spice_level,
                "allergens": list(d.allergens or []),
                "price": d.price,
                "prep_minutes": d.prep_minutes,
                "rating": d.rating,
            }
            for d in dishes
        ],
        "items": line_items,
        "member_totals": [{"member_name": k, "total": v} for k, v in by_member.items()],
        "pricing": pricing,
        "eta": eta,
        "budget_check": evaluate_budget(pricing["total"], None, get_settings().high_value_threshold),
    }


def _aggregated_hash_items(db: Session, group_code: str) -> tuple[list[dict[str, Any]], int]:
    rows = db.execute(
        select(GroupOrderItem, Dish)
        .join(Dish, GroupOrderItem.dish_id == Dish.id)
        .where(GroupOrderItem.group_code == group_code)
    ).all()
    qty_by_dish: dict[str, tuple[int, int]] = {}
    subtotal = 0
    for gi, d in rows:
        subtotal += d.price * gi.quantity
        prev_q, _ = qty_by_dish.get(d.id, (0, d.price))
        qty_by_dish[d.id] = (prev_q + gi.quantity, d.price)
    hash_items = [
        {"dish_id": did, "quantity": q, "unit_price": price}
        for did, (q, price) in sorted(qty_by_dish.items())
    ]
    return hash_items, subtotal


@router.post("", status_code=status.HTTP_201_CREATED)
def create_group_order(
    payload: GroupCreateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rid = payload.restaurant_id.strip().upper()
    rest = db.get(Restaurant, rid)
    if rest is None:
        raise GuardrailError(code="RESTAURANT_NOT_FOUND", message=f"Restaurant '{rid}' not found.", http_status=404)
    assert_restaurant_open(rest.id, rest.name, rest.is_open)

    code = _new_code(db)
    group = GroupOrder(
        code=code,
        host_user_id=user.id,
        restaurant_id=rest.id,
        status="OPEN",
        expires_at=datetime.now(timezone.utc) + timedelta(hours=6),
    )
    db.add(group)
    db.commit()
    db.refresh(group)
    return _serialize_group(db, group)


@router.get("/{code}")
def get_group_order(code: str, db: Session = Depends(get_db)):
    group = db.get(GroupOrder, code.strip().upper())
    if group is None:
        raise HTTPException(status_code=404, detail={"code": "GROUP_NOT_FOUND", "message": "Group order not found."})
    return _serialize_group(db, group)


@router.post("/{code}/items")
def add_group_item(
    code: str,
    payload: GroupAddItemRequest,
    user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    group = db.get(GroupOrder, code.strip().upper())
    if group is None:
        raise HTTPException(status_code=404, detail={"code": "GROUP_NOT_FOUND", "message": "Group order not found."})
    if group.status != "OPEN" or datetime.now(timezone.utc) > ensure_utc(group.expires_at):
        raise GuardrailError(code="GROUP_CLOSED", message="This group order is no longer accepting items.", http_status=409)

    qty = validate_quantity(payload.quantity, max_qty=20)
    did = payload.dish_id.strip().upper()
    dish = db.get(Dish, did)
    if dish is None or dish.restaurant_id != group.restaurant_id:
        raise GuardrailError(
            code="DISH_NOT_IN_RESTAURANT",
            message="This dish is not available at the group's restaurant.",
            http_status=400,
        )

    rest = db.get(Restaurant, group.restaurant_id)
    assert rest is not None
    assert_restaurant_open(rest.id, rest.name, rest.is_open)

    member_diet = normalize_diet(payload.member_diet)
    member_allergens = normalize_allergens(payload.member_allergens)

    # Enforce THAT friend's own dietary & allergen guardrails!
    dishes_all = db.scalars(select(Dish).where(Dish.restaurant_id == rest.id, Dish.id != dish.id)).all()
    alts = [
        {"dish_id": d.id, "name": d.name, "price": d.price}
        for d in dishes_all
        if is_dish_diet_compatible(member_diet, d.veg_type, d.jain_friendly)[0]
        and not find_allergen_conflicts(member_allergens, d.allergens)
    ][:3]

    assert_dish_safe_for_profile(
        user_diet=member_diet,
        user_allergens=member_allergens,
        dish_id=dish.id,
        dish_name=dish.name,
        veg_type=dish.veg_type,
        jain_friendly=dish.jain_friendly,
        dish_allergens=dish.allergens,
        safe_alternatives=alts,
    )

    db.add(
        GroupOrderItem(
            group_code=group.code,
            user_id=user.id if user else None,
            member_name=payload.member_name.strip()[:80],
            member_diet=member_diet,
            member_allergens=member_allergens,
            dish_id=dish.id,
            quantity=qty,
        )
    )
    db.commit()
    return _serialize_group(db, group)


@router.delete("/{code}/items/{item_id}")
def delete_group_item(code: str, item_id: str, db: Session = Depends(get_db)):
    group = db.get(GroupOrder, code.strip().upper())
    if group is None:
        raise HTTPException(status_code=404, detail={"code": "GROUP_NOT_FOUND", "message": "Group order not found."})
    if group.status != "OPEN":
        raise GuardrailError(code="GROUP_CLOSED", message="This group order is already closed.", http_status=409)
    item = db.scalar(
        select(GroupOrderItem).where(GroupOrderItem.id == item_id, GroupOrderItem.group_code == group.code)
    )
    if item:
        db.delete(item)
        db.commit()
    return _serialize_group(db, group)


@router.post("/{code}/preview")
def preview_group_order(
    code: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    group = db.get(GroupOrder, code.strip().upper())
    if group is None:
        raise HTTPException(status_code=404, detail={"code": "GROUP_NOT_FOUND", "message": "Group order not found."})
    if group.host_user_id != user.id:
        raise HTTPException(status_code=403, detail={"code": "HOST_ONLY", "message": "Only the host can finalize this group order."})
    if group.status != "OPEN":
        raise GuardrailError(code="GROUP_CLOSED", message="Group order is already placed or expired.", http_status=409)

    rest = db.get(Restaurant, group.restaurant_id)
    assert rest is not None
    assert_restaurant_open(rest.id, rest.name, rest.is_open)

    hash_items, subtotal = _aggregated_hash_items(db, group.code)
    if not hash_items:
        raise GuardrailError(code="EMPTY_CART", message="No items in this group order yet.", http_status=400)

    pricing = compute_pricing(subtotal)
    eta = compute_eta(20, user.lat, user.lng, rest.lat, rest.lng)
    cart_hash = compute_cart_hash(user.id, rest.id, user.address, hash_items, pricing["total"])
    budget_check = evaluate_budget(pricing["total"], None, settings.high_value_threshold)
    now = datetime.now(timezone.utc)
    cfm_id = f"cfm_{secrets.token_urlsafe(12)}"

    db.add(
        OrderConfirmation(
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
            requires_high_value_confirm=bool(budget_check["requires_high_value_confirm"]),
            expires_at=now + timedelta(minutes=settings.confirmation_ttl_minutes),
        )
    )
    db.commit()

    return {
        "confirmation_id": cfm_id,
        "group_code": group.code,
        "pricing": pricing,
        "eta": eta,
        "delivery_address": user.address,
        "requires_high_value_confirm": bool(budget_check["requires_high_value_confirm"]),
        "budget_check": budget_check,
    }


@router.post("/{code}/place")
def place_group_order(
    code: str,
    payload: PlaceOrderRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    group = db.get(GroupOrder, code.strip().upper())
    if group is None:
        raise HTTPException(status_code=404, detail={"code": "GROUP_NOT_FOUND", "message": "Group order not found."})
    if group.host_user_id != user.id:
        raise HTTPException(status_code=403, detail={"code": "HOST_ONLY", "message": "Only the host can place this group order."})
    if group.status != "OPEN":
        raise GuardrailError(code="GROUP_CLOSED", message="Group order is already placed or expired.", http_status=409)

    rest = db.get(Restaurant, group.restaurant_id)
    assert rest is not None
    assert_restaurant_open(rest.id, rest.name, rest.is_open)

    hash_items, subtotal = _aggregated_hash_items(db, group.code)
    pricing = compute_pricing(subtotal)
    current_hash = compute_cart_hash(user.id, rest.id, user.address, hash_items, pricing["total"])

    cfm = db.get(OrderConfirmation, payload.confirmation_id.strip())
    assert_confirmation_valid(
        confirmation=cfm,
        caller_user_id=user.id,
        current_cart_hash=current_hash,
        high_value_confirmed=payload.high_value_confirmed,
    )

    now = datetime.now(timezone.utc)
    order_id = f"ord_{secrets.token_urlsafe(10)}"
    assert cfm is not None
    cfm.used_at = now

    order = Order(
        id=order_id,
        user_id=user.id,
        restaurant_id=rest.id,
        confirmation_id=cfm.id,
        status="PLACED",
        delivery_address=cfm.delivery_address,
        subtotal=pricing["subtotal"],
        delivery_fee=pricing["delivery_fee"],
        tax=pricing["tax"],
        total=pricing["total"],
        eta_minutes=cfm.eta_minutes,
        placed_at=now,
        updated_at=now,
    )
    db.add(order)
    db.flush()

    for hi in hash_items:
        d = db.get(Dish, hi["dish_id"])
        db.add(
            OrderItem(
                order_id=order_id,
                dish_id=hi["dish_id"],
                dish_name_snapshot=d.name if d else hi["dish_id"],
                unit_price_snapshot=hi["unit_price"],
                quantity=hi["quantity"],
            )
        )

    group.status = "ORDERED"
    group.order_id = order_id
    db.commit()
    return {"order_id": order_id, "status": "PLACED", "total": pricing["total"], "group_code": group.code}
