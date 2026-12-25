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

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.auth import get_current_user, get_optional_user, sign_value, verify_signed_value
from backend.commerce import assert_deliverable, delivery_check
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
from backend.rate_limit import client_ip, limiter
from backend.schemas import GroupAddItemRequest, GroupCreateRequest, PlaceOrderRequest

router = APIRouter(prefix="/api/group", tags=["group"])

_CODE_ALPHABET = string.ascii_uppercase + string.digits
_ITEM_TOKEN_PURPOSE = "group-item"
MAX_GROUP_LINES = 60


def _delivery(rest: Restaurant, host: User) -> dict[str, Any]:
    eta = compute_eta(0, host.lat, host.lng, rest.lat, rest.lng)
    return delivery_check(float(eta["distance_km"]), rest, host)


def _new_code(db: Session) -> str:
    for _ in range(10):
        code = "".join(secrets.choice(_CODE_ALPHABET) for _ in range(6))
        if db.get(GroupOrder, code) is None:
            return code
    return secrets.token_hex(4).upper()


def _load_group(db: Session, code: str, *, lock: bool = False) -> GroupOrder:
    """Fetch a group by code. Writers lock the row so edits cannot interleave with checkout."""
    stmt = select(GroupOrder).where(GroupOrder.code == code.strip().upper())
    if lock:
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    group = db.scalar(stmt)
    if group is None:
        raise HTTPException(status_code=404, detail={"code": "GROUP_NOT_FOUND", "message": "Group order not found."})
    return group


def _assert_group_open(group: GroupOrder) -> None:
    if group.status != "OPEN":
        raise GuardrailError(code="GROUP_CLOSED", message="This group order has already been placed.", http_status=409)
    if datetime.now(timezone.utc) > ensure_utc(group.expires_at):
        raise GuardrailError(
            code="GROUP_EXPIRED",
            message="This group order has expired. Ask the host to start a new one.",
            http_status=409,
        )


def _assert_host(group: GroupOrder, user: User) -> None:
    if group.host_user_id != user.id:
        raise HTTPException(
            status_code=403, detail={"code": "HOST_ONLY", "message": "Only the host can check out this group order."}
        )


def _serialize_group(db: Session, group: GroupOrder, viewer: Optional[User] = None) -> dict[str, Any]:
    """Public view of a group. Anyone with the link can read it, so it carries no account ids,
    and only the host and the person concerned see a member's allergens (health information)."""
    is_host = viewer is not None and viewer.id == group.host_user_id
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
    max_prep = 0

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
                "member_allergens": (
                    list(it.member_allergens or [])
                    if is_host or (viewer is not None and it.user_id == viewer.id)
                    else None
                ),
                "can_remove": is_host or (viewer is not None and it.user_id == viewer.id),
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
    max_prep = max_prep or 18  # Nothing added yet: show a typical kitchen time.
    eta = (
        compute_eta(max_prep, host.lat, host.lng, rest.lat, rest.lng)
        if host and rest
        else {"eta_minutes": max_prep, "prep_minutes": max_prep, "travel_minutes": 0, "distance_km": 0.0}
    )
    is_expired = datetime.now(timezone.utc) > ensure_utc(group.expires_at)

    return {
        "code": group.code,
        "status": "EXPIRED" if (group.status == "OPEN" and is_expired) else group.status,
        "is_host": is_host,
        "host_name": host.name if host else "Host",
        "order_id": group.order_id,
        "expires_at": ensure_utc(group.expires_at).isoformat(),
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


def _aggregated_hash_items(db: Session, group_code: str) -> tuple[list[dict[str, Any]], int, int]:
    """Return (cart-hash items, subtotal, longest prep time) across every member."""
    rows = db.execute(
        select(GroupOrderItem, Dish)
        .join(Dish, GroupOrderItem.dish_id == Dish.id)
        .where(GroupOrderItem.group_code == group_code)
    ).all()
    qty_by_dish: dict[str, tuple[int, int]] = {}
    subtotal = 0
    max_prep = 0
    for gi, d in rows:
        subtotal += d.price * gi.quantity
        max_prep = max(max_prep, d.prep_minutes)
        prev_q, _ = qty_by_dish.get(d.id, (0, d.price))
        qty_by_dish[d.id] = (prev_q + gi.quantity, d.price)
    hash_items = [
        {"dish_id": did, "quantity": q, "unit_price": price}
        for did, (q, price) in sorted(qty_by_dish.items())
    ]
    return hash_items, subtotal, max_prep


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
    assert_deliverable(_delivery(rest, user))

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
    return _serialize_group(db, group, user)


@router.get("/{code}")
def get_group_order(
    code: str,
    request: Request,
    viewer: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    # Codes are the only secret protecting a group, so make guessing them slow.
    limiter.check(f"group:{client_ip(request)}", get_settings().rate_limit_group_rpm)
    return _serialize_group(db, _load_group(db, code), viewer)


@router.post("/{code}/items")
def add_group_item(
    code: str,
    payload: GroupAddItemRequest,
    request: Request,
    user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    limiter.check(f"group:{client_ip(request)}", get_settings().rate_limit_group_rpm)
    group = _load_group(db, code, lock=True)
    _assert_group_open(group)
    lines = db.scalar(select(func.count()).select_from(GroupOrderItem).where(GroupOrderItem.group_code == group.code))
    if (lines or 0) >= MAX_GROUP_LINES:
        raise GuardrailError(code="GROUP_FULL", message="This group order has reached its item limit.", http_status=409)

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

    try:
        member_diet = normalize_diet(payload.member_diet)
    except ValueError as exc:
        raise GuardrailError(code="INVALID_DIET", message=str(exc), http_status=422) from exc
    member_allergens = normalize_allergens(payload.member_allergens)

    # Enforce THAT friend's own dietary & allergen guardrails!
    def alternatives() -> list[dict[str, Any]]:
        candidates = db.scalars(
            select(Dish).where(Dish.restaurant_id == rest.id, Dish.id != dish.id).order_by(Dish.rating.desc())
        )
        return [
            {"dish_id": d.id, "name": d.name, "price": d.price}
            for d in candidates
            if is_dish_diet_compatible(member_diet, d.veg_type, d.jain_friendly)[0]
            and not find_allergen_conflicts(member_allergens, d.allergens, d.name)
        ][:3]

    assert_dish_safe_for_profile(
        user_diet=member_diet,
        user_allergens=member_allergens,
        dish_id=dish.id,
        dish_name=dish.name,
        veg_type=dish.veg_type,
        jain_friendly=dish.jain_friendly,
        dish_allergens=dish.allergens,
        safe_alternatives=alternatives,
    )

    item = GroupOrderItem(
        group_code=group.code,
        user_id=user.id if user else None,
        member_name=payload.member_name,
        member_diet=member_diet,
        member_allergens=member_allergens,
        dish_id=dish.id,
        quantity=qty,
    )
    db.add(item)
    db.commit()
    return {
        **_serialize_group(db, group, user),
        # Friends join without an account, so this is how they later prove the item is theirs.
        "added_item": {"id": item.id, "token": sign_value(_ITEM_TOKEN_PURPOSE, item.id)},
    }


@router.delete("/{code}/items/{item_id}")
def delete_group_item(
    code: str,
    item_id: str,
    x_item_token: Optional[str] = Header(default=None),
    user: Optional[User] = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    """Remove an item: allowed for the host, the signed-in member who added it, or its item token."""
    group = _load_group(db, code, lock=True)
    _assert_group_open(group)
    item = db.scalar(
        select(GroupOrderItem).where(GroupOrderItem.id == item_id, GroupOrderItem.group_code == group.code)
    )
    if item is not None:
        allowed = (
            (user is not None and user.id in (group.host_user_id, item.user_id))
            or verify_signed_value(_ITEM_TOKEN_PURPOSE, item.id, x_item_token)
        )
        if not allowed:
            raise GuardrailError(
                code="NOT_YOUR_ITEM",
                message="Only the host or the person who added this item can remove it.",
                http_status=403,
            )
        db.delete(item)
        db.commit()
    return _serialize_group(db, group, user)


@router.post("/{code}/preview")
def preview_group_order(
    code: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    group = _load_group(db, code)
    _assert_host(group, user)
    _assert_group_open(group)

    rest = db.get(Restaurant, group.restaurant_id)
    assert rest is not None
    assert_restaurant_open(rest.id, rest.name, rest.is_open)

    hash_items, subtotal, max_prep = _aggregated_hash_items(db, group.code)
    if not hash_items:
        raise GuardrailError(code="EMPTY_CART", message="No items in this group order yet.", http_status=400)

    pricing = compute_pricing(subtotal)
    eta = compute_eta(max_prep, user.lat, user.lng, rest.lat, rest.lng)
    delivery = _delivery(rest, user)
    assert_deliverable(delivery)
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
        "notices": [delivery["warning"]] if delivery["warning"] else [],
    }


@router.post("/{code}/place")
def place_group_order(
    code: str,
    payload: PlaceOrderRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    group = _load_group(db, code, lock=True)
    _assert_host(group, user)
    _assert_group_open(group)

    rest = db.get(Restaurant, group.restaurant_id)
    assert rest is not None
    assert_restaurant_open(rest.id, rest.name, rest.is_open)

    hash_items, subtotal, _ = _aggregated_hash_items(db, group.code)
    if not hash_items:
        raise GuardrailError(code="EMPTY_CART", message="No items in this group order yet.", http_status=400)
    pricing = compute_pricing(subtotal)
    assert_deliverable(_delivery(rest, user))
    current_hash = compute_cart_hash(user.id, rest.id, user.address, hash_items, pricing["total"])

    cfm = db.scalar(
        select(OrderConfirmation)
        .where(OrderConfirmation.id == payload.confirmation_id.strip())
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    assert_confirmation_valid(
        confirmation=cfm,
        caller_user_id=user.id,
        current_cart_hash=current_hash,
        high_value_confirmed=payload.high_value_confirmed,
        high_value_threshold=get_settings().high_value_threshold,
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

    names = {
        d.id: d.name for d in db.scalars(select(Dish).where(Dish.id.in_([hi["dish_id"] for hi in hash_items])))
    }
    for hi in hash_items:
        db.add(
            OrderItem(
                order_id=order_id,
                dish_id=hi["dish_id"],
                dish_name_snapshot=names.get(hi["dish_id"], hi["dish_id"]),
                unit_price_snapshot=hi["unit_price"],
                quantity=hi["quantity"],
            )
        )

    group.status = "ORDERED"
    group.order_id = order_id
    db.commit()
    return {"order_id": order_id, "status": "PLACED", "total": pricing["total"], "group_code": group.code}
