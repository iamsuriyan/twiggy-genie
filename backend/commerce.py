"""Shared transactional CommerceService for Twiggy Genie.

Single source of truth invoked by both FastAPI REST routers and the /mcp server.
All safety guardrails (diet, allergens, closed restaurants, single-restaurant cart,
quantity bounds, confirmation_id verification, >₹2,000 gate, per-user isolation)
are enforced here in code and database transactions.
"""

from __future__ import annotations

import logging
import secrets
from collections import Counter
from collections.abc import Sequence
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Optional

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.config import get_settings
from backend.domain import (
    can_cancel_status,
    compute_cart_hash,
    compute_eta,
    compute_order_status,
    compute_pricing,
    ensure_utc,
    find_allergen_conflicts,
    is_dish_diet_compatible,
    is_within_delivery_range,
    matches_search,
    tokenize_search,
    normalize_allergens,
    normalize_city,
    status_timeline,
    untracked_allergens,
)
from backend.guardrails import (
    MAX_CART_ITEM_QUANTITY,
    GuardrailError,
    assert_address_not_from_catalog,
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


logger = logging.getLogger("twiggy.commerce")


def _dish_safety(user: User, dish: Dish) -> tuple[bool, list[str], Optional[str]]:
    """Return (diet_ok, allergen_conflicts, human-readable reason when blocked)."""
    diet_ok, diet_reason = is_dish_diet_compatible(user.diet, dish.veg_type, dish.jain_friendly)
    conflicts = find_allergen_conflicts(user.allergens, dish.allergens, dish.name)
    if not diet_ok:
        return False, conflicts, diet_reason
    if conflicts:
        return True, conflicts, f"Contains {', '.join(conflicts).replace('_', ' ')}, which you avoid."
    return True, [], None


def _is_safe(user: User, dish: Dish) -> bool:
    diet_ok, conflicts, _ = _dish_safety(user, dish)
    return diet_ok and not conflicts


def _serialize_dish(dish: Dish, user: User) -> dict[str, Any]:
    diet_ok, conflicts, reason = _dish_safety(user, dish)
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
        "allergen_conflicts": conflicts,
        "is_safe_for_user": reason is None,
        "blocked_reason": reason,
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
    )
    alts: list[dict[str, Any]] = []
    for d in dishes:
        if not _is_safe(user, d):
            continue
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


def _assert_dish_safe(db: Session, user: User, dish: Dish) -> None:
    lookup: Callable[[], list[dict[str, Any]]] = lambda: _safe_alternatives(db, user, dish.restaurant_id, dish.id)
    assert_dish_safe_for_profile(
        user_diet=user.diet,
        user_allergens=user.allergens,
        dish_id=dish.id,
        dish_name=dish.name,
        veg_type=dish.veg_type,
        jain_friendly=dish.jain_friendly,
        dish_allergens=dish.allergens,
        safe_alternatives=lookup,
    )


def _find_cart(db: Session, user_id: str) -> Optional[Cart]:
    return db.scalar(select(Cart).where(Cart.user_id == user_id))


def _lock_cart(db: Session, user_id: str) -> Cart:
    """Return the user's cart row locked for this transaction, creating it if needed.

    Every cart write and `place_order` take this lock, so two confirmations for the same cart
    cannot both be placed and an item cannot be added while its cart is being checked out.
    (SQLite ignores FOR UPDATE; it already serializes writers.)
    """
    locked = (
        select(Cart)
        .where(Cart.user_id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    cart = db.scalar(locked)
    if cart is None:
        try:
            with db.begin_nested():
                db.add(Cart(user_id=user_id, restaurant_id=None))
        except IntegrityError:
            pass  # A concurrent first request created it.
        cart = db.scalar(locked)
    assert cart is not None
    return cart


def _cart_items_with_dishes(db: Session, cart: Cart) -> list[tuple[CartItem, Dish]]:
    rows = db.execute(
        select(CartItem, Dish)
        .join(Dish, CartItem.dish_id == Dish.id)
        .where(CartItem.cart_id == cart.id)
        .order_by(Dish.id.asc())
        .execution_options(populate_existing=True)
    ).all()
    return [(ci, d) for ci, d in rows]


def delivery_check(distance_km: float, restaurant: Restaurant, user: User) -> dict[str, Any]:
    max_km = get_settings().max_delivery_km
    in_range = is_within_delivery_range(distance_km, max_km)
    return {
        "in_range": in_range,
        "distance_km": distance_km,
        "max_km": max_km,
        "warning": (
            None
            if in_range
            else f"{restaurant.name} is in {restaurant.city}, {distance_km:.0f} km from your address in {user.city}. "
            "It is too far to deliver hot food; pick a kitchen in your own city."
        ),
    }


def assert_deliverable(check: dict[str, Any]) -> None:
    if get_settings().enforce_delivery_range and not check["in_range"]:
        raise GuardrailError(
            code="OUT_OF_DELIVERY_RANGE",
            message=str(check["warning"]),
            http_status=409,
            details={"distance_km": check["distance_km"], "max_km": check["max_km"]},
        )


def _allergen_notice(user: User, extra: Optional[list[str]] = None) -> Optional[str]:
    unknown = untracked_allergens([*(user.allergens or []), *(extra or [])])
    if not unknown:
        return None
    names = ", ".join(a.replace("_", " ") for a in unknown)
    return f"Menus have no ingredient data for {names}. Only dishes named after it are blocked; check with the kitchen."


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


def _advance_statuses(db: Session, orders: Sequence[Order], stage_seconds: int) -> None:
    """Persist time-based lifecycle progress without ever reviving a cancelled order.

    The update is conditional on the status we read, so a cancellation that commits between
    our read and our write wins.
    """
    stale: list[Order] = []
    for order in orders:
        computed = compute_order_status(order.status, order.placed_at, stage_seconds=stage_seconds)
        if computed == order.status:
            continue
        db.execute(
            update(Order)
            .where(Order.id == order.id, Order.status == order.status)
            .values(status=computed, updated_at=datetime.now(timezone.utc))
            .execution_options(synchronize_session=False)
        )
        stale.append(order)
    if stale:
        db.commit()
        for order in stale:
            db.refresh(order)


def _serialize_orders(db: Session, orders: Sequence[Order], stage_seconds: int) -> list[dict[str, Any]]:
    if not orders:
        return []
    _advance_statuses(db, orders, stage_seconds)

    restaurants = {
        r.id: r for r in db.scalars(select(Restaurant).where(Restaurant.id.in_({o.restaurant_id for o in orders})))
    }
    items_by_order: dict[str, list[OrderItem]] = {o.id: [] for o in orders}
    for item in db.scalars(
        select(OrderItem).where(OrderItem.order_id.in_(list(items_by_order))).order_by(OrderItem.dish_id.asc())
    ):
        items_by_order[item.order_id].append(item)

    serialized: list[dict[str, Any]] = []
    for order in orders:
        rest = restaurants.get(order.restaurant_id)
        serialized.append(
            {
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
                    for i in items_by_order[order.id]
                ],
                "subtotal": order.subtotal,
                "delivery_fee": order.delivery_fee,
                "tax": order.tax,
                "total": order.total,
                "eta_minutes": order.eta_minutes,
                "delivery_address": order.delivery_address,
                "placed_at": ensure_utc(order.placed_at).isoformat(),
                "cancelled_at": ensure_utc(order.cancelled_at).isoformat() if order.cancelled_at else None,
                "can_cancel": can_cancel_status(order.status),
            }
        )
    return serialized


def _serialize_order(db: Session, order: Order, stage_seconds: int) -> dict[str, Any]:
    return _serialize_orders(db, [order], stage_seconds)[0]


# ---------------------------------------------------------------------------
# Discovery: Search & Menu
# ---------------------------------------------------------------------------

MAX_ALTERNATIVES = 3


def _explain_missing_dish(
    db: Session,
    user: User,
    wanted: str,
    city: Optional[str],
    banned: set[str],
    fits_filters: Callable[[Dish], bool],
) -> dict[str, Any]:
    """Say why nobody can sell this person the dish they named, and what comes closest.

    Empty when the dish can be had, or when `wanted` names no dish at all (it may be a restaurant).
    One answer settles it, so an agent has no reason to search again in other words.
    """
    stmt = select(Dish, Restaurant).join(Restaurant, Dish.restaurant_id == Restaurant.id)
    rows = db.execute(stmt.where(Restaurant.city == city) if city else stmt).all()

    def safe(dish: Dish) -> bool:
        return _is_safe(user, dish) and not find_allergen_conflicts(banned, dish.allergens, dish.name)

    named = [(d, r) for d, r in rows if matches_search(wanted, d.name)]
    if any(safe(d) for d, _ in named):
        return {}
    if named:
        reason = "BLOCKED_BY_PROFILE"
        why = f"'{wanted}' is sold here, but every one conflicts with the user's diet or allergens."
    else:
        named = [(d, r) for d, r in db.execute(stmt).all() if matches_search(wanted, d.name)] if city else []
        if not named:
            return {}
        reason = "NOT_SOLD_IN_CITY"
        why = f"No restaurant in {city} sells '{wanted}'."
        if not any(safe(d) for d, _ in named):
            why += " It also conflicts with the user's diet or allergens."

    # Judge likeness from the menu itself: shared words, the same kind of kitchen, then spice and price.
    words = set(tokenize_search(wanted))
    cuisines = {r.cuisine for _, r in named}
    usual_spice = sum(d.spice_level for d, _ in named) / len(named)
    usual_price = sum(d.price for d, _ in named) / len(named)

    def unlikeness(pair: tuple[Dish, Restaurant]) -> tuple[float, ...]:
        dish, rest = pair
        gap = abs(dish.spice_level - usual_spice) / 5 + abs(dish.price - usual_price) / usual_price
        return (
            -len(words & set(tokenize_search(dish.name))),
            rest.cuisine not in cuisines,
            round(gap, 1),
            -dish.rating,
            dish.price,
        )

    candidates = [(d, r) for d, r in rows if r.is_open and safe(d) and fits_filters(d)]
    candidates.sort(key=unlikeness)
    alternatives: list[dict[str, Any]] = []
    kinds: set[str] = set()
    for dish, rest in candidates:
        kind = dish.name.split(" (")[0]
        if kind in kinds:  # Five sizes of one dish are not five ideas.
            continue
        kinds.add(kind)
        alternatives.append(
            {
                "id": dish.id,
                "name": dish.name,
                "price": dish.price,
                "payable_total": compute_pricing(dish.price)["total"],
                "veg_type": dish.veg_type,
                "spice_level": dish.spice_level,
                "rating": dish.rating,
                "restaurant_id": rest.id,
                "restaurant_name": rest.name,
                "eta_minutes": compute_eta(dish.prep_minutes, user.lat, user.lng, rest.lat, rest.lng)["eta_minutes"],
            }
        )
        if len(alternatives) == MAX_ALTERNATIVES:
            break
    return {
        "unavailable": {"dish": wanted, "reason": reason, "message": why},
        "safe_alternatives": alternatives,
        "note": (
            f"{why} This answer is final: do not search for it again. "
            + (
                "Tell the user why, and offer `safe_alternatives`, which are all safe for them and can be ordered now."
                if alternatives
                else "Tell the user why, and ask what else they would like."
            )
        ),
    }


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
    max_total: Optional[int] = None,
) -> dict[str, Any]:
    stmt = select(Restaurant)
    target_city = None if all_cities else normalize_city(city or user.city)
    if target_city:
        stmt = stmt.where(Restaurant.city == target_city)
    if cuisine and cuisine.strip():
        stmt = stmt.where(Restaurant.cuisine.icontains(cuisine.strip(), autoescape=True))
    if min_rating is not None:
        stmt = stmt.where(Restaurant.rating >= float(min_rating))
    if open_only:
        stmt = stmt.where(Restaurant.is_open.is_(True))

    extra_banned = set(normalize_allergens(exclude_allergens)) | set(normalize_allergens(user.allergens))
    q_norm = query.strip() if query and query.strip() else None

    def fits_filters(d: Dish) -> bool:
        return not (
            (veg_only and d.veg_type != "veg")
            or (max_price is not None and d.price > int(max_price))
            or (max_total is not None and compute_pricing(d.price)["total"] > int(max_total))
            or (min_spice is not None and d.spice_level < int(min_spice))
            or (max_spice is not None and d.spice_level > int(max_spice))
        )

    wanted = q_norm or (cuisine.strip() if cuisine and cuisine.strip() else None)

    def missing_dish() -> dict[str, Any]:
        return _explain_missing_dish(db, user, wanted, target_city, extra_banned, fits_filters) if wanted else {}

    restaurants = db.scalars(stmt).all()
    if not restaurants:
        return {
            "city": target_city or "ALL",
            "total_results": 0,
            "restaurants": [],
            "note": "No restaurants matched the requested filters.",
            **missing_dish(),
        }

    rest_ids = [r.id for r in restaurants]
    all_dishes = db.scalars(select(Dish).where(Dish.restaurant_id.in_(rest_ids))).all()
    dishes_by_rest: dict[str, list[Dish]] = {rid: [] for rid in rest_ids}
    for d in all_dishes:
        dishes_by_rest[d.restaurant_id].append(d)

    dish_filters_active = any(
        x is not None for x in (max_price, max_total, min_spice, max_spice)
    ) or veg_only or bool(q_norm)
    # Dishes the user asked for by name that exist but are unsafe for them. Reported so an
    # agent can say "blocked by your profile" instead of "not available".
    blocked_matches = 0
    named_and_safe = 0

    results: list[dict[str, Any]] = []
    for rest in restaurants:
        rest_dishes = dishes_by_rest.get(rest.id, [])
        rest_text_match = bool(
            q_norm
            and (q_norm.upper() == rest.id or matches_search(q_norm, f"{rest.name} {rest.cuisine}"))
        )

        # Evaluate dish compatibility against user's profile + explicit query filters
        compatible: list[tuple[Dish, dict[str, Any]]] = []
        for d in rest_dishes:
            named = bool(q_norm) and (q_norm.upper() == d.id or matches_search(q_norm, d.name))
            if q_norm and not rest_text_match and not named:
                continue
            diet_ok, _ = is_dish_diet_compatible(user.diet, d.veg_type, d.jain_friendly)
            if not diet_ok or find_allergen_conflicts(extra_banned, d.allergens, d.name):
                blocked_matches += named
                continue
            if not fits_filters(d):
                continue
            named_and_safe += named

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
        # The soonest something this user can have would arrive. `get_menu` works it out the same way.
        base_prep = min((d.prep_minutes for d, _ in compatible), default=None) or min(
            (d.prep_minutes for d in rest_dishes), default=18
        )
        top_matches = [
            {
                "id": d.id,
                "name": d.name,
                "price": d.price,
                "payable_total": compute_pricing(d.price)["total"],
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
    response: dict[str, Any] = {
        "city": target_city or "ALL",
        "total_results": len(results),
        "restaurants": results[:capped],
        "user_profile_applied": {
            "diet": user.diet,
            "allergens": list(user.allergens or []),
            "default_budget": user.default_budget,
        },
    }
    if blocked_matches:
        response["blocked_matches"] = blocked_matches
        response["note"] = (
            f"{blocked_matches} matching dish(es) exist but are hidden because they conflict with the user's "
            "diet or allergens."
        )
    if q_norm and not named_and_safe:
        response.update(missing_dish())
    notice = _allergen_notice(user, exclude_allergens)
    if notice:
        response["notices"] = [notice]
    return response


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
    dishes = list(db.scalars(stmt.order_by(Dish.rating.desc(), Dish.price.asc())))
    if query and query.strip():
        wanted = query.strip()
        dishes = [d for d in dishes if d.id == wanted.upper() or matches_search(wanted, d.name)]
    serialized = [_serialize_dish(d, user) for d in dishes]
    if safe_only:
        serialized = [d for d in serialized if d["is_safe_for_user"]]

    suitable = [d.prep_minutes for d in dishes if _is_safe(user, d)] or [d.prep_minutes for d in dishes]
    min_prep = min(suitable, default=18)
    rest_info = _serialize_restaurant(rest, user, base_prep_minutes=min_prep)
    notice = _allergen_notice(user)
    return {
        "restaurant": rest_info,
        "dish_count": len(serialized),
        "dishes": serialized,
        **({"notices": [notice]} if notice else {}),
    }


# ---------------------------------------------------------------------------
# Cart Operations (Code-Enforced Guardrails)
# ---------------------------------------------------------------------------

def view_cart(db: Session, user: User) -> dict[str, Any]:
    cart = _find_cart(db, user.id)
    pairs = _cart_items_with_dishes(db, cart) if cart else []
    if cart is None or not pairs:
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
    # The profile can change after a dish was added, so say so here instead of only at checkout.
    blocked = {dish.id: reason for _, dish in pairs if (reason := _dish_safety(user, dish)[2])}
    delivery = delivery_check(float(eta["distance_km"]), rest, user) if rest else None
    notices = [n for n in (_allergen_notice(user), delivery["warning"] if delivery else None) if n]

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
                "is_safe_for_user": dish.id not in blocked,
                "blocked_reason": blocked.get(dish.id),
            }
            for ci, dish in pairs
        ],
        "pricing": pricing,
        "eta": eta,
        "budget_check": budget_check,
        "delivery": delivery,
        "delivery_address": user.address,
        **({"notices": notices} if notices else {}),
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

    _assert_dish_safe(db, user, dish)
    distance = compute_eta(dish.prep_minutes, user.lat, user.lng, rest.lat, rest.lng)["distance_km"]
    assert_deliverable(delivery_check(float(distance), rest, user))

    cart = _lock_cart(db, user.id)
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
    cart = _lock_cart(db, user.id)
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
        _assert_dish_safe(db, user, dish)
    item.quantity = qty
    cart.updated_at = datetime.now(timezone.utc)
    db.commit()
    return view_cart(db, user)


def remove_from_cart(db: Session, user: User, dish_id: str) -> dict[str, Any]:
    did = dish_id.strip().upper()
    cart = _lock_cart(db, user.id)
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
    cart = _lock_cart(db, user.id)
    db.execute(delete(CartItem).where(CartItem.cart_id == cart.id))
    cart.restaurant_id = None
    cart.updated_at = datetime.now(timezone.utc)
    db.commit()
    return view_cart(db, user)


# ---------------------------------------------------------------------------
# Two-Phase Confirmation & Orders
# ---------------------------------------------------------------------------

def _resolve_address(db: Session, user: User, requested: Optional[str]) -> tuple[str, str]:
    """Return (address, "profile" | "override"), refusing addresses lifted from restaurant text."""
    address = " ".join((requested or "").split())
    if not address or address.casefold() == " ".join(user.address.split()).casefold():
        return user.address, "profile"
    if not 5 <= len(address) <= 300:
        raise GuardrailError(
            code="INVALID_ADDRESS",
            message="delivery_address must be between 5 and 300 characters.",
            http_status=400,
        )
    assert_address_not_from_catalog(
        address, [(rid, text) for rid, text in db.execute(select(Restaurant.id, Restaurant.description))]
    )
    return address, "override"


def preview_order(
    db: Session,
    user: User,
    *,
    delivery_address: Optional[str] = None,
) -> dict[str, Any]:
    settings = get_settings()
    cart = _find_cart(db, user.id)
    pairs = _cart_items_with_dishes(db, cart) if cart else []
    if cart is None or not pairs or not cart.restaurant_id:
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
        _assert_dish_safe(db, user, dish)

    address, address_source = _resolve_address(db, user, delivery_address)
    subtotal = sum(dish.price * ci.quantity for ci, dish in pairs)
    pricing = compute_pricing(subtotal)
    max_prep = max(dish.prep_minutes for _, dish in pairs)
    eta = compute_eta(max_prep, user.lat, user.lng, rest.lat, rest.lng)
    delivery = delivery_check(float(eta["distance_km"]), rest, user)
    assert_deliverable(delivery)
    notices = [n for n in (_allergen_notice(user), delivery["warning"]) if n]
    if address_source == "override":
        notices.append("Delivering to an address that is not the one saved in the profile. ETA uses the saved one.")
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
        "address_source": address_source,
        "delivery": delivery,
        **({"notices": notices} if notices else {}),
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

    # Row lock on Postgres prevents concurrent replay of the same confirmation.
    cfm = db.scalar(
        select(OrderConfirmation)
        .where(OrderConfirmation.id == cid)
        .with_for_update()
        .execution_options(populate_existing=True)
    )

    # Check ownership / used / expired FIRST so replay returns exact error even after cart is cleared.
    if cfm is None or cfm.user_id != user.id:
        raise GuardrailError(
            code="INVALID_CONFIRMATION_ID",
            message="A valid confirmation_id from preview_order is required before placing an order.",
            http_status=400,
        )
    if cfm.used_at is not None:
        # Name the order it produced, so a client that lost the first response can recover.
        placed_id = db.scalar(select(Order.id).where(Order.confirmation_id == cfm.id, Order.user_id == user.id))
        raise GuardrailError(
            code="CONFIRMATION_ALREADY_USED",
            message="This confirmation_id has already been used. Call preview_order again for a new preview.",
            http_status=409,
            details={"order_id": placed_id} if placed_id else {},
        )

    # The cart lock stops two *different* confirmations for one cart from both being placed.
    cart = _lock_cart(db, user.id)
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
        high_value_threshold=settings.high_value_threshold,
    )

    # Final transactional re-verification of open status, diet, and allergens.
    assert_restaurant_open(rest.id, rest.name, rest.is_open)
    for _, dish in pairs:
        _assert_dish_safe(db, user, dish)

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
    return _serialize_orders(db, orders, stage_seconds)


def cancel_order(db: Session, user: User, order_id: str, reason: Optional[str] = None) -> dict[str, Any]:
    settings = get_settings()
    oid = order_id.strip()
    order = db.scalar(
        select(Order)
        .where(Order.id == oid, Order.user_id == user.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if order is None:
        raise GuardrailError(
            code="ORDER_NOT_FOUND",
            message=f"Order '{order_id}' was not found.",
            http_status=404,
            details={"order_id": order_id},
        )

    current_status = compute_order_status(order.status, order.placed_at, settings.order_stage_seconds)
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
    for it in db.scalars(select(OrderItem).where(OrderItem.order_id.in_([o.id for o in past_orders]))):
        dish_counts[it.dish_id] += it.quantity

    top_dish_ids = [did for did, _ in dish_counts.most_common(6)]
    dishes = {d.id: d for d in db.scalars(select(Dish).where(Dish.id.in_(top_dish_ids)))}
    rest_ids = {rid for rid, _ in rest_counts.most_common(3)} | {d.restaurant_id for d in dishes.values()}
    restaurants = {r.id: r for r in db.scalars(select(Restaurant).where(Restaurant.id.in_(rest_ids)))}

    fav_rests: list[dict[str, Any]] = []
    for rid, cnt in rest_counts.most_common(3):
        rest = restaurants.get(rid)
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
        dish = dishes.get(did)
        if not dish:
            continue
        rest = restaurants.get(dish.restaurant_id)
        if not rest or not rest.is_open:
            continue
        if _is_safe(user, dish):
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
