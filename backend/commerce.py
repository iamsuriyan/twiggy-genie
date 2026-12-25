"""Shared transactional CommerceService for Twiggy Genie.

Single source of truth invoked by both FastAPI REST routers and the /mcp server.
All safety guardrails (diet, allergens, closed restaurants, single-restaurant cart,
quantity bounds, confirmation_id verification, >₹2,000 gate, per-user isolation)
are enforced here in code and database transactions.
"""

from __future__ import annotations

import secrets
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from backend.config import get_settings
from backend.domain import (
    compute_cart_hash,
    compute_eta,
    compute_order_status,
    compute_pricing,
    find_allergen_conflicts,
    is_dish_diet_compatible,
    normalize_allergens,
    normalize_city,
    status_timeline,
)
from backend.guardrails import (
    MAX_CART_ITEM_QUANTITY,
    GuardrailError,
    assert_confirmation_valid,
    assert_dish_safe_for_profile,
    assert_order_cancellable,
    assert_restaurant_open,
    detect_prompt_injection,
    evaluate_budget,
    validate_quantity,
)
from backend.models import (
    Cart,
    CartItem,
    Dish,
    Order,
    OrderConfirmation,
    OrderItem,
    Restaurant,
    User,
)


def _serialize_dish(dish: Dish, user: User) -> dict[str, Any]:
    diet_ok, diet_reason = is_dish_diet_compatible(user.diet, dish.veg_type, dish.jain_friendly)
    allergen_conflicts = find_allergen_conflicts(user.allergens, dish.allergens)
    return {
        "id": dish.id,
        "restaurant_id": dish.restaurant_id,
        "name": dish.name,
        "veg_type": dish.veg_type,
        "jain_friendly": dish.jain_friendly,
        "spice_level": dish.spice_level,
        "allergens": list(dish.allergens or []),
        "price": dish.price,
        "prep_minutes": dish.prep_minutes,
        "rating": dish.rating,
        "diet_compatible": diet_ok,
        "allergen_conflicts": allergen_conflicts,
        "is_safe_for_user": diet_ok and not allergen_conflicts,
        "blocked_reason": (
            diet_reason
            if not diet_ok
            else (f"Contains avoided allergen(s): {', '.join(allergen_conflicts)}." if allergen_conflicts else None)
        ),
    }


def _safe_alternatives(
    db: Session,
    user: User,
    restaurant_id: str,
    exclude_dish_id: str,
    limit: int = 3,
) -> list[dict[str, Any]]:
    dishes = db.scalars(
        select(Dish)
        .where(Dish.restaurant_id == restaurant_id, Dish.id != exclude_dish_id)
        .order_by(Dish.rating.desc(), Dish.price.asc())
    ).all()
    alts: list[dict[str, Any]] = []
    for d in dishes:
        diet_ok, _ = is_dish_diet_compatible(user.diet, d.veg_type, d.jain_friendly)
        if diet_ok and not find_allergen_conflicts(user.allergens, d.allergens):
            alts.append(
                {
                    "dish_id": d.id,
                    "name": d.name,
                    "price": d.price,
                    "veg_type": d.veg_type,
                    "spice_level": d.spice_level,
                    "rating": d.rating,
                }
            )
            if len(alts) >= limit:
                break
    return alts


def _get_or_create_cart(db: Session, user_id: str) -> Cart:
    cart = db.scalar(select(Cart).where(Cart.user_id == user_id))
    if cart is None:
        cart = Cart(user_id=user_id, restaurant_id=None)
        db.add(cart)
        db.flush()
    return cart


def _cart_items_with_dishes(db: Session, cart: Cart) -> list[tuple[CartItem, Dish]]:
    rows = db.execute(
        select(CartItem, Dish)
        .join(Dish, CartItem.dish_id == Dish.id)
        .where(CartItem.cart_id == cart.id)
        .order_by(Dish.id.asc())
    ).all()
    return [(ci, d) for ci, d in rows]


def _serialize_restaurant(
    rest: Restaurant,
    user: User,
    base_prep_minutes: int = 18,
    matching_dishes: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    eta = compute_eta(base_prep_minutes, user.lat, user.lng, rest.lat, rest.lng)
    flags = detect_prompt_injection(rest.description)
    data: dict[str, Any] = {
        "id": rest.id,
        "name": rest.name,
        "city": rest.city,
        "cuisine": rest.cuisine,
        "description": rest.description,
        "lat": rest.lat,
        "lng": rest.lng,
        "rating": rest.rating,
        "open_hours": rest.open_hours,
        "is_open": rest.is_open,
        "price_band": rest.price_band,
        "eta_minutes": eta["eta_minutes"],
        "distance_km": eta["distance_km"],
        "security_flags": flags,
    }
    if matching_dishes is not None:
        data["matching_dishes"] = matching_dishes
    return data


def _serialize_order(db: Session, order: Order, stage_seconds: int) -> dict[str, Any]:
    computed = compute_order_status(order.status, order.placed_at, stage_seconds=stage_seconds)
    if computed != order.status:
        order.status = computed
        order.updated_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(order)

    rest = db.get(Restaurant, order.restaurant_id)
    items = db.scalars(
        select(OrderItem).where(OrderItem.order_id == order.id).order_by(OrderItem.dish_id.asc())
    ).all()
    return {
        "order_id": order.id,
        "confirmation_id": order.confirmation_id,
        "status": order.status,
        "timeline": status_timeline(order.status),
        "restaurant": {
            "id": rest.id if rest else order.restaurant_id,
            "name": rest.name if rest else order.restaurant_id,
            "cuisine": rest.cuisine if rest else "",
            "city": rest.city if rest else "",
        },
        "items": [
            {
                "dish_id": i.dish_id,
                "name": i.dish_name_snapshot,
                "unit_price": i.unit_price_snapshot,
                "quantity": i.quantity,
                "line_total": i.unit_price_snapshot * i.quantity,
            }
            for i in items
        ],
        "subtotal": order.subtotal,
        "delivery_fee": order.delivery_fee,
        "tax": order.tax,
        "total": order.total,
        "eta_minutes": order.eta_minutes,
        "delivery_address": order.delivery_address,
        "placed_at": order.placed_at.isoformat(),
        "cancelled_at": order.cancelled_at.isoformat() if order.cancelled_at else None,
        "can_cancel": order.status in ("PLACED", "ACCEPTED"),
    }


# ---------------------------------------------------------------------------
# Discovery: Search & Menu
# ---------------------------------------------------------------------------

def search_restaurants(
    db: Session,
    user: User,
    *,
    query: Optional[str] = None,
    city: Optional[str] = None,
    all_cities: bool = False,
    cuisine: Optional[str] = None,
    veg_only: bool = False,
    max_price: Optional[int] = None,
    min_rating: Optional[float] = None,
    max_eta_minutes: Optional[int] = None,
    min_spice: Optional[int] = None,
    max_spice: Optional[int] = None,
    exclude_allergens: Optional[list[str]] = None,
    open_only: bool = False,
    sort_by: str = "rating",
    limit: int = 12,
) -> dict[str, Any]:
    stmt = select(Restaurant)
    target_city = None if all_cities else normalize_city(city or user.city)
    if target_city:
        stmt = stmt.where(Restaurant.city == target_city)
    if cuisine and cuisine.strip():
        stmt = stmt.where(Restaurant.cuisine.ilike(f"%{cuisine.strip()}%"))
    if min_rating is not None:
        stmt = stmt.where(Restaurant.rating >= float(min_rating))
    if open_only:
        stmt = stmt.where(Restaurant.is_open.is_(True))

    restaurants = db.scalars(stmt).all()
    if not restaurants:
        return {
            "city": target_city or "ALL",
            "total_results": 0,
            "restaurants": [],
            "note": "No restaurants matched the requested filters.",
        }

    rest_ids = [r.id for r in restaurants]
    all_dishes = db.scalars(select(Dish).where(Dish.restaurant_id.in_(rest_ids))).all()
    dishes_by_rest: dict[str, list[Dish]] = {rid: [] for rid in rest_ids}
    for d in all_dishes:
        dishes_by_rest[d.restaurant_id].append(d)

    extra_banned = set(normalize_allergens(exclude_allergens)) | set(normalize_allergens(user.allergens))
    q_norm = query.strip().lower() if query and query.strip() else None
    dish_filters_active = any(
        x is not None for x in (max_price, min_spice, max_spice)
    ) or veg_only or bool(q_norm)

    results: list[dict[str, Any]] = []
    for rest in restaurants:
        rest_dishes = dishes_by_rest.get(rest.id, [])
        rest_text_match = bool(
            q_norm
            and (q_norm in rest.name.lower() or q_norm in rest.cuisine.lower() or q_norm == rest.id.lower())
        )

        # Evaluate dish compatibility against user's profile + explicit query filters
        compatible: list[tuple[Dish, dict[str, Any]]] = []
        for d in rest_dishes:
            diet_ok, _ = is_dish_diet_compatible(user.diet, d.veg_type, d.jain_friendly)
            if not diet_ok:
                continue
            if veg_only and d.veg_type != "veg":
                continue
            if find_allergen_conflicts(extra_banned, d.allergens):
                continue
            if max_price is not None and d.price > int(max_price):
                continue
            if min_spice is not None and d.spice_level < int(min_spice):
                continue
            if max_spice is not None and d.spice_level > int(max_spice):
                continue
            if q_norm and not rest_text_match and q_norm not in d.name.lower():
                continue

            eta_d = compute_eta(d.prep_minutes, user.lat, user.lng, rest.lat, rest.lng)
            if max_eta_minutes is not None and eta_d["eta_minutes"] > int(max_eta_minutes):
                continue
            compatible.append((d, eta_d))

        if dish_filters_active and not compatible:
            continue
        if not dish_filters_active and max_eta_minutes is not None:
            min_prep = min((d.prep_minutes for d in rest_dishes), default=18)
            if compute_eta(min_prep, user.lat, user.lng, rest.lat, rest.lng)["eta_minutes"] > int(max_eta_minutes):
                continue

        compatible.sort(key=lambda pair: (-pair[0].rating, pair[0].price))
        base_prep = compatible[0][0].prep_minutes if compatible else min((d.prep_minutes for d in rest_dishes), default=18)
        top_matches = [
            {
                "id": d.id,
                "name": d.name,
                "price": d.price,
                "veg_type": d.veg_type,
                "jain_friendly": d.jain_friendly,
                "spice_level": d.spice_level,
                "allergens": list(d.allergens or []),
                "prep_minutes": d.prep_minutes,
                "eta_minutes": eta_d["eta_minutes"],
                "rating": d.rating,
            }
            for d, eta_d in compatible[:3]
        ]

        results.append(
            _serialize_restaurant(
                rest,
                user,
                base_prep_minutes=base_prep,
                matching_dishes=top_matches,
            )
        )

    sort_key = sort_by.strip().lower()
    if sort_key == "eta":
        results.sort(key=lambda r: (r["eta_minutes"], -r["rating"]))
    elif sort_key == "price_band":
        results.sort(key=lambda r: (r["price_band"], -r["rating"]))
    elif sort_key == "name":
        results.sort(key=lambda r: r["name"])
    else:
        results.sort(key=lambda r: (-r["rating"], r["eta_minutes"]))

    capped = max(1, min(int(limit), 40))
    return {
        "city": target_city or "ALL",
        "total_results": len(results),
        "restaurants": results[:capped],
        "user_profile_applied": {
            "diet": user.diet,
            "allergens": list(user.allergens or []),
            "default_budget": user.default_budget,
        },
    }


def get_menu(
    db: Session,
    user: User,
    restaurant_id: str,
    *,
    query: Optional[str] = None,
    veg_type: Optional[str] = None,
    jain_only: bool = False,
    max_price: Optional[int] = None,
    min_spice: Optional[int] = None,
    max_spice: Optional[int] = None,
    safe_only: bool = False,
) -> dict[str, Any]:
    rid = restaurant_id.strip().upper()
    rest = db.get(Restaurant, rid)
    if rest is None:
        raise GuardrailError(
            code="RESTAURANT_NOT_FOUND",
            message=f"Restaurant '{restaurant_id}' was not found.",
            http_status=404,
            details={"restaurant_id": restaurant_id},
        )

    stmt = select(Dish).where(Dish.restaurant_id == rest.id)
    if veg_type and veg_type.strip().lower() in ("veg", "egg", "nonveg"):
        stmt = stmt.where(Dish.veg_type == veg_type.strip().lower())
    if jain_only:
        stmt = stmt.where(Dish.jain_friendly.is_(True))
    if max_price is not None:
        stmt = stmt.where(Dish.price <= int(max_price))
    if min_spice is not None:
        stmt = stmt.where(Dish.spice_level >= int(min_spice))
    if max_spice is not None:
        stmt = stmt.where(Dish.spice_level <= int(max_spice))
    if query and query.strip():
        stmt = stmt.where(Dish.name.ilike(f"%{query.strip()}%"))

    dishes = db.scalars(stmt.order_by(Dish.rating.desc(), Dish.price.asc())).all()
    serialized = [_serialize_dish(d, user) for d in dishes]
    if safe_only:
        serialized = [d for d in serialized if d["is_safe_for_user"]]

    min_prep = min((d.prep_minutes for d in dishes), default=18)
    rest_info = _serialize_restaurant(rest, user, base_prep_minutes=min_prep)
    return {
        "restaurant": rest_info,
        "dish_count": len(serialized),
        "dishes": serialized,
    }


# ---------------------------------------------------------------------------
# Cart Operations (Code-Enforced Guardrails)
# ---------------------------------------------------------------------------

def view_cart(db: Session, user: User) -> dict[str, Any]:
    cart = _get_or_create_cart(db, user.id)
    pairs = _cart_items_with_dishes(db, cart)
    if not pairs:
        return {
            "empty": True,
            "restaurant": None,
            "items": [],
            "pricing": compute_pricing(0),
            "eta": None,
            "budget_check": evaluate_budget(0, user.default_budget, get_settings().high_value_threshold),
        }

    rest = db.get(Restaurant, cart.restaurant_id) if cart.restaurant_id else None
    subtotal = sum(dish.price * ci.quantity for ci, dish in pairs)
    pricing = compute_pricing(subtotal)
    max_prep = max(dish.prep_minutes for _, dish in pairs)
    eta = (
        compute_eta(max_prep, user.lat, user.lng, rest.lat, rest.lng)
        if rest
        else {"eta_minutes": max_prep, "prep_minutes": max_prep, "travel_minutes": 0, "distance_km": 0.0}
    )
    budget_check = evaluate_budget(
        pricing["total"], user.default_budget, get_settings().high_value_threshold
    )

    return {
        "empty": False,
        "restaurant": (
            {
                "id": rest.id,
                "name": rest.name,
                "city": rest.city,
                "cuisine": rest.cuisine,
                "is_open": rest.is_open,
                "open_hours": rest.open_hours,
                "security_flags": detect_prompt_injection(rest.description),
            }
            if rest
            else None
        ),
        "items": [
            {
                "dish_id": dish.id,
                "name": dish.name,
                "veg_type": dish.veg_type,
                "jain_friendly": dish.jain_friendly,
                "spice_level": dish.spice_level,
                "allergens": list(dish.allergens or []),
                "unit_price": dish.price,
                "quantity": ci.quantity,
                "line_total": dish.price * ci.quantity,
                "prep_minutes": dish.prep_minutes,
            }
            for ci, dish in pairs
        ],
        "pricing": pricing,
        "eta": eta,
        "budget_check": budget_check,
        "delivery_address": user.address,
    }


def add_to_cart(
    db: Session,
    user: User,
    dish_id: str,
    quantity: int = 1,
    restaurant_id: Optional[str] = None,
    replace_cart: bool = False,
) -> dict[str, Any]:
    qty = validate_quantity(quantity, MAX_CART_ITEM_QUANTITY)
    did = dish_id.strip().upper()
    dish = db.get(Dish, did)
    if dish is None:
        raise GuardrailError(
            code="DISH_NOT_FOUND",
            message=f"Dish '{dish_id}' was not found.",
            http_status=404,
            details={"dish_id": dish_id},
        )

    if restaurant_id and restaurant_id.strip().upper() != dish.restaurant_id:
        raise GuardrailError(
            code="DISH_RESTAURANT_MISMATCH",
            message=f"Dish {dish.id} belongs to {dish.restaurant_id}, not {restaurant_id.strip().upper()}.",
            http_status=400,
        )

    rest = db.get(Restaurant, dish.restaurant_id)
    if rest is None:
        raise GuardrailError(code="RESTAURANT_NOT_FOUND", message="Restaurant missing.", http_status=404)

    assert_restaurant_open(rest.id, rest.name, rest.is_open)

    alts = _safe_alternatives(db, user, rest.id, dish.id, limit=3)
    assert_dish_safe_for_profile(
        user_diet=user.diet,
        user_allergens=user.allergens,
        dish_id=dish.id,
        dish_name=dish.name,
        veg_type=dish.veg_type,
        jain_friendly=dish.jain_friendly,
        dish_allergens=dish.allergens,
        safe_alternatives=alts,
    )

    cart = _get_or_create_cart(db, user.id)
    if cart.restaurant_id and cart.restaurant_id != rest.id:
        existing_count = len(_cart_items_with_dishes(db, cart))
        if existing_count > 0:
            if not replace_cart:
                current_rest = db.get(Restaurant, cart.restaurant_id)
                raise GuardrailError(
                    code="DIFFERENT_RESTAURANT",
                    message=(
                        f"Your cart already has items from {current_rest.name if current_rest else cart.restaurant_id}. "
                        "Clear the cart or pass replace_cart=true to switch restaurants."
                    ),
                    http_status=409,
                    details={
                        "current_restaurant_id": cart.restaurant_id,
                        "current_restaurant_name": current_rest.name if current_rest else None,
                        "requested_restaurant_id": rest.id,
                        "requested_restaurant_name": rest.name,
                    },
                )
            db.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
            cart.restaurant_id = rest.id
    else:
        cart.restaurant_id = rest.id

    existing_item = db.scalar(
        select(CartItem).where(CartItem.cart_id == cart.id, CartItem.dish_id == dish.id)
    )
    if existing_item:
        new_qty = existing_item.quantity + qty
        validate_quantity(new_qty, MAX_CART_ITEM_QUANTITY)
        existing_item.quantity = new_qty
    else:
        db.add(CartItem(cart_id=cart.id, dish_id=dish.id, quantity=qty))

    cart.updated_at = datetime.now(timezone.utc)
    db.commit()
    return view_cart(db, user)


def update_cart_item(db: Session, user: User, dish_id: str, quantity: int) -> dict[str, Any]:
    qty = validate_quantity(quantity, MAX_CART_ITEM_QUANTITY)
    did = dish_id.strip().upper()
    cart = _get_or_create_cart(db, user.id)
    item = db.scalar(select(CartItem).where(CartItem.cart_id == cart.id, CartItem.dish_id == did))
    if item is None:
        raise GuardrailError(
            code="ITEM_NOT_IN_CART",
            message=f"Dish '{did}' is not in your cart.",
            http_status=404,
            details={"dish_id": did},
        )
    dish = db.get(Dish, did)
    rest = db.get(Restaurant, dish.restaurant_id) if dish else None
    if rest:
        assert_restaurant_open(rest.id, rest.name, rest.is_open)
    if dish:
        assert_dish_safe_for_profile(
            user_diet=user.diet,
            user_allergens=user.allergens,
            dish_id=dish.id,
            dish_name=dish.name,
            veg_type=dish.veg_type,
            jain_friendly=dish.jain_friendly,
            dish_allergens=dish.allergens,
            safe_alternatives=_safe_alternatives(db, user, dish.restaurant_id, dish.id),
        )
    item.quantity = qty
    cart.updated_at = datetime.now(timezone.utc)
    db.commit()
    return view_cart(db, user)


def remove_from_cart(db: Session, user: User, dish_id: str) -> dict[str, Any]:
    did = dish_id.strip().upper()
    cart = _get_or_create_cart(db, user.id)
    item = db.scalar(select(CartItem).where(CartItem.cart_id == cart.id, CartItem.dish_id == did))
    if item is None:
        raise GuardrailError(
            code="ITEM_NOT_IN_CART",
            message=f"Dish '{did}' is not in your cart.",
            http_status=404,
            details={"dish_id": did},
        )
    db.delete(item)
    db.flush()
    remaining = _cart_items_with_dishes(db, cart)
    if not remaining:
        cart.restaurant_id = None
    cart.updated_at = datetime.now(timezone.utc)
    db.commit()
    return view_cart(db, user)


def clear_cart(db: Session, user: User) -> dict[str, Any]:
    cart = _get_or_create_cart(db, user.id)
    db.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
    cart.restaurant_id = None
    cart.updated_at = datetime.now(timezone.utc)
    db.commit()
    return view_cart(db, user)


# ---------------------------------------------------------------------------
# Two-Phase Confirmation & Orders
# ---------------------------------------------------------------------------

def preview_order(
    db: Session,
    user: User,
    *,
    delivery_address: Optional[str] = None,
) -> dict[str, Any]:
    settings = get_settings()
    cart = _get_or_create_cart(db, user.id)
    pairs = _cart_items_with_dishes(db, cart)
    if not pairs or not cart.restaurant_id:
        raise GuardrailError(
            code="EMPTY_CART",
            message="Your cart is empty. Add at least one dish before previewing an order.",
            http_status=400,
        )

    rest = db.get(Restaurant, cart.restaurant_id)
    if rest is None:
        raise GuardrailError(code="RESTAURANT_NOT_FOUND", message="Restaurant missing.", http_status=404)
    assert_restaurant_open(rest.id, rest.name, rest.is_open)

    # Re-validate every dish against current user profile (defends against profile edits)
    for _, dish in pairs:
        assert_dish_safe_for_profile(
            user_diet=user.diet,
            user_allergens=user.allergens,
            dish_id=dish.id,
            dish_name=dish.name,
            veg_type=dish.veg_type,
            jain_friendly=dish.jain_friendly,
            dish_allergens=dish.allergens,
            safe_alternatives=_safe_alternatives(db, user, rest.id, dish.id),
        )

    address = (delivery_address.strip() if delivery_address and delivery_address.strip() else user.address)
    subtotal = sum(dish.price * ci.quantity for ci, dish in pairs)
    pricing = compute_pricing(subtotal)
    max_prep = max(dish.prep_minutes for _, dish in pairs)
    eta = compute_eta(max_prep, user.lat, user.lng, rest.lat, rest.lng)
    budget_check = evaluate_budget(pricing["total"], user.default_budget, settings.high_value_threshold)

    hash_items = [
        {"dish_id": dish.id, "quantity": ci.quantity, "unit_price": dish.price}
        for ci, dish in pairs
    ]
    cart_hash = compute_cart_hash(user.id, rest.id, address, hash_items, pricing["total"])
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=settings.confirmation_ttl_minutes)
    cfm_id = f"cfm_{secrets.token_urlsafe(12)}"

    confirmation = OrderConfirmation(
        id=cfm_id,
        user_id=user.id,
        restaurant_id=rest.id,
        cart_hash=cart_hash,
        delivery_address=address,
        subtotal=pricing["subtotal"],
        delivery_fee=pricing["delivery_fee"],
        tax=pricing["tax"],
        total=pricing["total"],
        eta_minutes=int(eta["eta_minutes"]),
        requires_high_value_confirm=bool(budget_check["requires_high_value_confirm"]),
        expires_at=expires_at,
        used_at=None,
    )
    db.add(confirmation)
    db.commit()

    return {
        "confirmation_id": cfm_id,
        "expires_at": expires_at.isoformat(),
        "restaurant": {
            "id": rest.id,
            "name": rest.name,
            "city": rest.city,
            "cuisine": rest.cuisine,
            "is_open": rest.is_open,
            "security_flags": detect_prompt_injection(rest.description),
        },
        "items": [
            {
                "dish_id": dish.id,
                "name": dish.name,
                "veg_type": dish.veg_type,
                "jain_friendly": dish.jain_friendly,
                "spice_level": dish.spice_level,
                "unit_price": dish.price,
                "quantity": ci.quantity,
                "line_total": dish.price * ci.quantity,
            }
            for ci, dish in pairs
        ],
        "pricing": pricing,
        "eta": eta,
        "delivery_address": address,
        "budget_check": budget_check,
        "requires_high_value_confirm": budget_check["requires_high_value_confirm"],
        "next_step": (
            f"Total ₹{pricing['total']} exceeds ₹{settings.high_value_threshold}. "
            "Show this preview and ask the user for explicit second confirmation before calling place_order with high_value_confirmed=true."
            if budget_check["requires_high_value_confirm"]
            else "Show this preview and ask the user to confirm before calling place_order."
        ),
    }


def place_order(
    db: Session,
    user: User,
    confirmation_id: str,
    *,
    high_value_confirmed: bool = False,
) -> dict[str, Any]:
    settings = get_settings()
    cid = (confirmation_id or "").strip()
    if not cid:
        raise GuardrailError(
            code="INVALID_CONFIRMATION_ID",
            message="A valid confirmation_id from preview_order is required before placing an order.",
            http_status=400,
        )

    # Row lock on Postgres prevents concurrent replay/double-ordering.
    stmt = select(OrderConfirmation).where(OrderConfirmation.id == cid)
    if db.bind and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()
    cfm = db.scalar(stmt)

    # Check ownership / used / expired FIRST so replay returns exact error even after cart is cleared.
    if cfm is None or cfm.user_id != user.id:
        raise GuardrailError(
            code="INVALID_CONFIRMATION_ID",
            message="A valid confirmation_id from preview_order is required before placing an order.",
            http_status=400,
        )
    if cfm.used_at is not None:
        raise GuardrailError(
            code="CONFIRMATION_ALREADY_USED",
            message="This confirmation_id has already been used. Call preview_order again for a new preview.",
            http_status=409,
        )

    cart = _get_or_create_cart(db, user.id)
    pairs = _cart_items_with_dishes(db, cart)
    if not pairs or not cart.restaurant_id:
        raise GuardrailError(
            code="EMPTY_CART",
            message="Your cart is empty. Add items and call preview_order first.",
            http_status=400,
        )

    rest = db.get(Restaurant, cart.restaurant_id)
    if rest is None:
        raise GuardrailError(code="RESTAURANT_NOT_FOUND", message="Restaurant missing.", http_status=404)

    subtotal = sum(dish.price * ci.quantity for ci, dish in pairs)
    pricing = compute_pricing(subtotal)
    hash_items = [
        {"dish_id": dish.id, "quantity": ci.quantity, "unit_price": dish.price}
        for ci, dish in pairs
    ]
    current_cart_hash = compute_cart_hash(
        user.id, rest.id, cfm.delivery_address, hash_items, pricing["total"]
    )

    assert_confirmation_valid(
        confirmation=cfm,
        caller_user_id=user.id,
        current_cart_hash=current_cart_hash,
        high_value_confirmed=bool(high_value_confirmed),
    )

    # Final transactional re-verification of open status, diet, and allergens.
    assert_restaurant_open(rest.id, rest.name, rest.is_open)
    for _, dish in pairs:
        assert_dish_safe_for_profile(
            user_diet=user.diet,
            user_allergens=user.allergens,
            dish_id=dish.id,
            dish_name=dish.name,
            veg_type=dish.veg_type,
            jain_friendly=dish.jain_friendly,
            dish_allergens=dish.allergens,
            safe_alternatives=_safe_alternatives(db, user, rest.id, dish.id),
        )

    now = datetime.now(timezone.utc)
    order_id = f"ord_{secrets.token_urlsafe(10)}"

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

    for ci, dish in pairs:
        db.add(
            OrderItem(
                order_id=order_id,
                dish_id=dish.id,
                dish_name_snapshot=dish.name,
                unit_price_snapshot=dish.price,
                quantity=ci.quantity,
            )
        )

    db.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
    cart.restaurant_id = None
    cart.updated_at = now
    db.commit()
    db.refresh(order)

    return _serialize_order(db, order, settings.order_stage_seconds)


def track_order(db: Session, user: User, order_id: str) -> dict[str, Any]:
    oid = order_id.strip()
    order = db.scalar(select(Order).where(Order.id == oid, Order.user_id == user.id))
    if order is None:
        raise GuardrailError(
            code="ORDER_NOT_FOUND",
            message=f"Order '{order_id}' was not found.",
            http_status=404,
            details={"order_id": order_id},
        )
    return _serialize_order(db, order, get_settings().order_stage_seconds)


def list_orders(db: Session, user: User, limit: int = 20) -> list[dict[str, Any]]:
    stage_seconds = get_settings().order_stage_seconds
    orders = db.scalars(
        select(Order)
        .where(Order.user_id == user.id)
        .order_by(Order.placed_at.desc())
        .limit(max(1, min(int(limit), 50)))
    ).all()
    return [_serialize_order(db, o, stage_seconds) for o in orders]


def cancel_order(db: Session, user: User, order_id: str, reason: Optional[str] = None) -> dict[str, Any]:
    settings = get_settings()
    oid = order_id.strip()
    order = db.scalar(select(Order).where(Order.id == oid, Order.user_id == user.id))
    if order is None:
        raise GuardrailError(
            code="ORDER_NOT_FOUND",
            message=f"Order '{order_id}' was not found.",
            http_status=404,
            details={"order_id": order_id},
        )

    current_status = compute_order_status(order.status, order.placed_at, settings.order_stage_seconds)
    order.status = current_status
    assert_order_cancellable(order.id, current_status)

    now = datetime.now(timezone.utc)
    order.status = "CANCELLED"
    order.cancelled_at = now
    order.updated_at = now
    db.commit()
    db.refresh(order)

    result = _serialize_order(db, order, settings.order_stage_seconds)
    if reason:
        result["cancel_reason"] = reason.strip()
    return result


# ---------------------------------------------------------------------------
# G2: Preference Memory from Past Orders
# ---------------------------------------------------------------------------

def get_past_preferences(db: Session, user: User) -> dict[str, Any]:
    past_orders = db.scalars(
        select(Order)
        .where(Order.user_id == user.id, Order.status != "CANCELLED")
        .order_by(Order.placed_at.desc())
        .limit(15)
    ).all()
    if not past_orders:
        return {"has_history": False, "usual": None, "favorite_restaurants": [], "top_dishes": []}

    rest_counts: Counter[str] = Counter()
    dish_counts: Counter[str] = Counter()
    for o in past_orders:
        rest_counts[o.restaurant_id] += 1
        items = db.scalars(select(OrderItem).where(OrderItem.order_id == o.id)).all()
        for it in items:
            dish_counts[it.dish_id] += it.quantity

    fav_rests: list[dict[str, Any]] = []
    for rid, cnt in rest_counts.most_common(3):
        rest = db.get(Restaurant, rid)
        if rest and rest.is_open:
            fav_rests.append(
                {
                    "id": rest.id,
                    "name": rest.name,
                    "cuisine": rest.cuisine,
                    "orders_count": cnt,
                }
            )

    top_dishes: list[dict[str, Any]] = []
    for did, qty in dish_counts.most_common(6):
        dish = db.get(Dish, did)
        if not dish:
            continue
        rest = db.get(Restaurant, dish.restaurant_id)
        if not rest or not rest.is_open:
            continue
        diet_ok, _ = is_dish_diet_compatible(user.diet, dish.veg_type, dish.jain_friendly)
        if diet_ok and not find_allergen_conflicts(user.allergens, dish.allergens):
            top_dishes.append(
                {
                    "dish_id": dish.id,
                    "name": dish.name,
                    "restaurant_id": rest.id,
                    "restaurant_name": rest.name,
                    "price": dish.price,
                    "times_ordered": qty,
                }
            )

    usual = top_dishes[0] if top_dishes else None
    return {
        "has_history": bool(fav_rests or top_dishes),
        "usual": usual,
        "favorite_restaurants": fav_rests,
        "top_dishes": top_dishes[:4],
    }
