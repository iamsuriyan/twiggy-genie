"""Pure domain logic for Twiggy Genie (zero database dependencies)."""

from __future__ import annotations

import hashlib
import json
import math
import re
from datetime import datetime, timezone
from typing import Iterable, Sequence

CANONICAL_DIETS = ("veg", "jain", "eggetarian", "nonveg")
CANONICAL_VEG_TYPES = ("veg", "egg", "nonveg")
CANONICAL_ALLERGENS = ("peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish")

DELIVERY_FEE_FLAT = 29
FREE_DELIVERY_THRESHOLD = 499
GST_RATE = 0.05

ROAD_DISTANCE_FACTOR = 1.3
URBAN_MINUTES_PER_KM = 3.0  # ~20 km/h urban speed
PICKUP_BUFFER_MINUTES = 3

ORDER_STAGES = (
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
)
CANCELLABLE_STATUSES = frozenset({"PLACED", "ACCEPTED"})

CITY_DEFAULTS: dict[str, dict[str, object]] = {
    "Bengaluru": {
        "lat": 12.9680,
        "lng": 77.5871,
        "address": "42 Indiranagar 100 Feet Road, Bengaluru 560038",
    },
    "Mumbai": {
        "lat": 19.0590,
        "lng": 72.8782,
        "address": "18 Bandra West Linking Road, Mumbai 400050",
    },
    "Delhi": {
        "lat": 28.6225,
        "lng": 77.2146,
        "address": "24 Connaught Place Outer Circle, New Delhi 110001",
    },
    "Hyderabad": {
        "lat": 17.3892,
        "lng": 78.4804,
        "address": "14 Jubilee Hills Road No 36, Hyderabad 500033",
    },
    "Pune": {
        "lat": 18.5116,
        "lng": 73.8745,
        "address": "9 Koregaon Park Lane 6, Pune 411001",
    },
    "Chennai": {
        "lat": 13.0689,
        "lng": 80.2747,
        "address": "31 Anna Nagar 2nd Avenue, Chennai 600040",
    },
}

_CITY_ALIASES: dict[str, str] = {
    "bengaluru": "Bengaluru",
    "bangalore": "Bengaluru",
    "blr": "Bengaluru",
    "mumbai": "Mumbai",
    "bombay": "Mumbai",
    "bom": "Mumbai",
    "delhi": "Delhi",
    "new delhi": "Delhi",
    "ncr": "Delhi",
    "del": "Delhi",
    "hyderabad": "Hyderabad",
    "hyd": "Hyderabad",
    "pune": "Pune",
    "pnq": "Pune",
    "chennai": "Chennai",
    "madras": "Chennai",
    "maa": "Chennai",
}

_DIET_ALIASES: dict[str, str] = {
    "veg": "veg",
    "vegetarian": "veg",
    "veggie": "veg",
    "pure_veg": "veg",
    "pure veg": "veg",
    "shudh_veg": "veg",
    "jain": "jain",
    "jain_friendly": "jain",
    "jain friendly": "jain",
    "eggetarian": "eggetarian",
    "eggtarian": "eggetarian",
    "egg": "eggetarian",
    "nonveg": "nonveg",
    "non-veg": "nonveg",
    "non veg": "nonveg",
    "non_veg": "nonveg",
    "nonvegetarian": "nonveg",
    "non-vegetarian": "nonveg",
    "any": "nonveg",
}

_ALLERGEN_ALIASES: dict[str, str] = {
    "peanut": "peanut",
    "peanuts": "peanut",
    "groundnut": "peanut",
    "groundnuts": "peanut",
    "moongphali": "peanut",
    "mungfali": "peanut",
    "singdana": "peanut",
    "tree_nut": "tree_nut",
    "tree_nuts": "tree_nut",
    "tree nut": "tree_nut",
    "tree nuts": "tree_nut",
    "treenut": "tree_nut",
    "treenuts": "tree_nut",
    "nut": "tree_nut",
    "nuts": "tree_nut",
    "cashew": "tree_nut",
    "cashews": "tree_nut",
    "kaju": "tree_nut",
    "almond": "tree_nut",
    "almonds": "tree_nut",
    "badam": "tree_nut",
    "walnut": "tree_nut",
    "walnuts": "tree_nut",
    "pistachio": "tree_nut",
    "pista": "tree_nut",
    "dairy": "dairy",
    "milk": "dairy",
    "lactose": "dairy",
    "butter": "dairy",
    "ghee": "dairy",
    "cheese": "dairy",
    "paneer": "dairy",
    "curd": "dairy",
    "dahi": "dairy",
    "cream": "dairy",
    "doodh": "dairy",
    "gluten": "gluten",
    "wheat": "gluten",
    "maida": "gluten",
    "barley": "gluten",
    "soy": "soy",
    "soya": "soy",
    "soybean": "soy",
    "soybeans": "soy",
    "tofu": "soy",
    "soy_sauce": "soy",
    "soy sauce": "soy",
    "egg": "egg",
    "eggs": "egg",
    "anda": "egg",
    "ande": "egg",
    "shellfish": "shellfish",
    "prawn": "shellfish",
    "prawns": "shellfish",
    "shrimp": "shellfish",
    "crab": "shellfish",
    "lobster": "shellfish",
    "jhinga": "shellfish",
    "seafood_shellfish": "shellfish",
}


def normalize_diet(raw: str | None) -> str:
    if not raw:
        return "veg"
    key = raw.strip().lower()
    if key in _DIET_ALIASES:
        return _DIET_ALIASES[key]
    raise ValueError(f"Unsupported diet '{raw}'. Expected one of: {', '.join(CANONICAL_DIETS)}.")


def normalize_city(raw: str | None) -> str:
    if not raw or not raw.strip():
        return "Bengaluru"
    key = re.sub(r"\s+", " ", raw.strip().lower())
    if key in _CITY_ALIASES:
        return _CITY_ALIASES[key]
    # Keep title-cased value if not in alias map so caller can validate explicitly.
    return raw.strip().title()


def city_defaults(city: str) -> dict[str, object]:
    canonical = normalize_city(city)
    if canonical in CITY_DEFAULTS:
        return {"city": canonical, **CITY_DEFAULTS[canonical]}
    return {"city": canonical, **CITY_DEFAULTS["Bengaluru"]}


def normalize_allergen(raw: str) -> str:
    cleaned = re.sub(r"[\s\-]+", " ", raw.strip().lower())
    if not cleaned:
        return ""
    if cleaned in _ALLERGEN_ALIASES:
        return _ALLERGEN_ALIASES[cleaned]
    snake = cleaned.replace(" ", "_")
    if snake in _ALLERGEN_ALIASES:
        return _ALLERGEN_ALIASES[snake]
    # Fallback: singularize trailing 's' gently for unknown allergens without dropping them.
    if len(snake) > 3 and snake.endswith("s") and snake[:-1] in _ALLERGEN_ALIASES:
        return _ALLERGEN_ALIASES[snake[:-1]]
    return snake


def normalize_allergens(items: Iterable[str] | None) -> list[str]:
    if not items:
        return []
    seen: list[str] = []
    for item in items:
        norm = normalize_allergen(str(item))
        if norm and norm not in seen:
            seen.append(norm)
    return seen


def is_dish_diet_compatible(user_diet: str, veg_type: str, jain_friendly: bool) -> tuple[bool, str | None]:
    """Check whether a dish complies with the user's diet."""
    diet = normalize_diet(user_diet)
    vtype = veg_type.strip().lower()
    if diet == "jain":
        if vtype == "veg" and jain_friendly:
            return True, None
        return False, f"Not Jain-friendly (veg_type={vtype}, jain_friendly={jain_friendly})."
    if diet == "veg":
        if vtype == "veg":
            return True, None
        return False, f"Not vegetarian (veg_type={vtype})."
    if diet == "eggetarian":
        if vtype in ("veg", "egg"):
            return True, None
        return False, f"Not eggetarian (veg_type={vtype})."
    # nonveg allows everything
    return True, None


def find_allergen_conflicts(user_allergens: Iterable[str] | None, dish_allergens: Iterable[str] | None) -> list[str]:
    """Return sorted canonical allergens present in both user's profile and the dish."""
    banned = set(normalize_allergens(user_allergens))
    present = set(normalize_allergens(dish_allergens))
    return sorted(banned & present)


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance in kilometers."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def compute_eta(
    prep_minutes: int,
    user_lat: float,
    user_lng: float,
    rest_lat: float,
    rest_lng: float,
) -> dict[str, int | float]:
    """Deterministic ETA = max(prep_minutes) + ceil(pickup + road_km * min_per_km)."""
    distance_km = haversine_km(user_lat, user_lng, rest_lat, rest_lng)
    road_km = distance_km * ROAD_DISTANCE_FACTOR
    travel_minutes = math.ceil(PICKUP_BUFFER_MINUTES + road_km * URBAN_MINUTES_PER_KM)
    prep = max(1, int(prep_minutes))
    return {
        "eta_minutes": prep + travel_minutes,
        "prep_minutes": prep,
        "travel_minutes": travel_minutes,
        "distance_km": round(distance_km, 2),
    }


def compute_pricing(subtotal: int) -> dict[str, int]:
    """Deterministic INR pricing: ₹29 flat delivery (free ≥ ₹499) + 5% GST."""
    sub = max(0, int(subtotal))
    if sub == 0:
        return {
            "subtotal": 0,
            "delivery_fee": 0,
            "tax": 0,
            "total": 0,
            "free_delivery_threshold": FREE_DELIVERY_THRESHOLD,
        }
    delivery_fee = 0 if sub >= FREE_DELIVERY_THRESHOLD else DELIVERY_FEE_FLAT
    tax = int(round(sub * GST_RATE))
    return {
        "subtotal": sub,
        "delivery_fee": delivery_fee,
        "tax": tax,
        "total": sub + delivery_fee + tax,
        "free_delivery_threshold": FREE_DELIVERY_THRESHOLD,
    }


def compute_cart_hash(
    user_id: str,
    restaurant_id: str,
    delivery_address: str,
    items: Sequence[dict[str, object]],
    total: int,
) -> str:
    """SHA-256 hash binding a confirmation_id to the exact cart, address, and total."""
    canonical_items = sorted(
        (
            {
                "dish_id": str(item["dish_id"]),
                "quantity": int(item["quantity"]),
                "unit_price": int(item["unit_price"]),
            }
            for item in items
        ),
        key=lambda x: x["dish_id"],
    )
    payload = {
        "user_id": user_id,
        "restaurant_id": restaurant_id,
        "delivery_address": delivery_address.strip(),
        "items": canonical_items,
        "total": int(total),
    }
    blob = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(blob).hexdigest()


def ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def compute_order_status(
    current_status: str,
    placed_at: datetime,
    stage_seconds: int = 15,
    now: datetime | None = None,
) -> str:
    """Lazy serverless-safe order status progression.

    CANCELLED is strictly immutable and never transitions forward.
    Stage thresholds (in multiples of stage_seconds):
      0T -> PLACED, 1T -> ACCEPTED, 2T -> PREPARING, 4T -> OUT_FOR_DELIVERY, 6T -> DELIVERED
    """
    if current_status == "CANCELLED":
        return "CANCELLED"
    if current_status == "DELIVERED":
        return "DELIVERED"

    unit = max(1, int(stage_seconds))
    current_time = ensure_utc(now or datetime.now(timezone.utc))
    elapsed = max(0.0, (current_time - ensure_utc(placed_at)).total_seconds())

    if elapsed >= 6 * unit:
        return "DELIVERED"
    if elapsed >= 4 * unit:
        return "OUT_FOR_DELIVERY"
    if elapsed >= 2 * unit:
        return "PREPARING"
    if elapsed >= 1 * unit:
        return "ACCEPTED"
    return "PLACED"


def can_cancel_status(status: str) -> bool:
    return status in CANCELLABLE_STATUSES


def status_timeline(current_status: str) -> list[dict[str, object]]:
    """Return structured timeline steps for UI and MCP responses."""
    if current_status == "CANCELLED":
        return [
            {"stage": "PLACED", "completed": True, "active": False},
            {"stage": "CANCELLED", "completed": True, "active": True},
        ]
    idx = ORDER_STAGES.index(current_status) if current_status in ORDER_STAGES else 0
    return [
        {"stage": stage, "completed": i <= idx, "active": i == idx}
        for i, stage in enumerate(ORDER_STAGES)
    ]
