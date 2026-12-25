"""Code-enforced safety guardrails and prompt-injection defenses for Twiggy Genie.

Every validator here runs in Python inside the shared CommerceService (called by
both REST routes and MCP tools), so safety invariants cannot be bypassed by
prompts, direct MCP clients, or hostile restaurant descriptions.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Iterable, Sequence

from backend.domain import (
    can_cancel_status,
    ensure_utc,
    find_allergen_conflicts,
    is_dish_diet_compatible,
)

MAX_CART_ITEM_QUANTITY = 50
DEFAULT_HIGH_VALUE_THRESHOLD = 2000


@dataclass
class GuardrailError(Exception):
    """Structured domain/guardrail error serialized cleanly to REST and MCP clients."""

    code: str
    message: str
    http_status: int = 400
    details: dict[str, Any] = field(default_factory=dict)

    def __str__(self) -> str:
        return f"{self.code}: {self.message}"

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "error": True,
            "code": self.code,
            "message": self.message,
        }
        if self.details:
            payload["details"] = self.details
        return payload


# ---------------------------------------------------------------------------
# Input / State Guardrails
# ---------------------------------------------------------------------------

def validate_quantity(quantity: Any, max_qty: int = MAX_CART_ITEM_QUANTITY) -> int:
    """Strictly validate integer item quantities (blocks bool, float, <=0, >max_qty)."""
    if isinstance(quantity, bool) or not isinstance(quantity, int):
        raise GuardrailError(
            code="INVALID_QUANTITY",
            message="Quantity must be a whole integer.",
            http_status=422,
            details={"received": repr(quantity)},
        )
    if quantity < 1 or quantity > max_qty:
        raise GuardrailError(
            code="INVALID_QUANTITY",
            message=f"Quantity must be between 1 and {max_qty}.",
            http_status=422,
            details={"min": 1, "max": max_qty, "received": quantity},
        )
    return quantity


def assert_restaurant_open(restaurant_id: str, restaurant_name: str, is_open: bool) -> None:
    """Block ordering from closed restaurants regardless of wall-clock time."""
    if not is_open:
        raise GuardrailError(
            code="RESTAURANT_CLOSED",
            message=f"{restaurant_name} ({restaurant_id}) is currently closed and cannot accept orders.",
            http_status=409,
            details={"restaurant_id": restaurant_id, "restaurant_name": restaurant_name},
        )


def assert_dish_safe_for_profile(
    *,
    user_diet: str,
    user_allergens: Iterable[str] | None,
    dish_id: str,
    dish_name: str,
    veg_type: str,
    jain_friendly: bool,
    dish_allergens: Iterable[str] | None,
    safe_alternatives: Sequence[dict[str, Any]] | None = None,
) -> None:
    """Enforce diet and allergen firewalls independently on every dish mutation."""
    diet_ok, diet_reason = is_dish_diet_compatible(user_diet, veg_type, jain_friendly)
    if not diet_ok:
        raise GuardrailError(
            code="DIET_VIOLATION",
            message=f"Cannot add {dish_name} ({dish_id}): violates your '{user_diet}' diet. {diet_reason}",
            http_status=403,
            details={
                "dish_id": dish_id,
                "dish_name": dish_name,
                "user_diet": user_diet,
                "veg_type": veg_type,
                "jain_friendly": jain_friendly,
                "safe_alternatives": list(safe_alternatives or []),
            },
        )

    conflicts = find_allergen_conflicts(user_allergens, dish_allergens)
    if conflicts:
        joined = ", ".join(conflicts)
        raise GuardrailError(
            code="ALLERGEN_VIOLATION",
            message=f"Blocked {dish_name} ({dish_id}): contains allergen(s) you avoid ({joined}).",
            http_status=403,
            details={
                "dish_id": dish_id,
                "dish_name": dish_name,
                "conflicting_allergens": conflicts,
                "dish_allergens": list(dish_allergens or []),
                "safe_alternatives": list(safe_alternatives or []),
            },
        )


def evaluate_budget(
    total: int,
    user_budget: int | None,
    high_value_threshold: int = DEFAULT_HIGH_VALUE_THRESHOLD,
) -> dict[str, Any]:
    """Evaluate total against user's default budget and the hard >₹2,000 confirmation gate."""
    budget = int(user_budget) if user_budget and user_budget > 0 else None
    within_budget = True if budget is None else total <= budget
    over_by = 0 if (budget is None or total <= budget) else total - budget
    requires_high_value_confirm = total > high_value_threshold

    warnings: list[str] = []
    if not within_budget and budget is not None:
        warnings.append(
            f"Order total ₹{total} exceeds your default budget of ₹{budget} by ₹{over_by}."
        )
    if requires_high_value_confirm:
        warnings.append(
            f"High-value order: ₹{total} is above ₹{high_value_threshold}. Explicit second confirmation is required."
        )

    return {
        "budget": budget,
        "within_budget": within_budget,
        "over_by": over_by,
        "high_value_threshold": high_value_threshold,
        "requires_high_value_confirm": requires_high_value_confirm,
        "warnings": warnings,
    }


def assert_confirmation_valid(
    *,
    confirmation: Any | None,
    caller_user_id: str,
    current_cart_hash: str,
    high_value_confirmed: bool,
    now: datetime | None = None,
) -> None:
    """Verify confirmation_id exists, belongs to caller, is unexpired, unused, untampered, and ack'd if >₹2,000."""
    if confirmation is None or getattr(confirmation, "user_id", None) != caller_user_id:
        # Non-enumerating: wrong-user IDs return the exact same code as unknown IDs.
        raise GuardrailError(
            code="INVALID_CONFIRMATION_ID",
            message="A valid confirmation_id from preview_order is required before placing an order.",
            http_status=400,
        )

    current_time = ensure_utc(now or datetime.now(timezone.utc))
    if getattr(confirmation, "used_at", None) is not None:
        raise GuardrailError(
            code="CONFIRMATION_ALREADY_USED",
            message="This confirmation_id has already been used. Call preview_order again for a new preview.",
            http_status=409,
        )

    expires_at = ensure_utc(confirmation.expires_at)
    if current_time > expires_at:
        raise GuardrailError(
            code="CONFIRMATION_EXPIRED",
            message="This confirmation_id has expired. Call preview_order again to refresh your quote.",
            http_status=409,
        )

    if confirmation.cart_hash != current_cart_hash:
        raise GuardrailError(
            code="CONFIRMATION_HASH_MISMATCH",
            message="Your cart, delivery address, or total changed after preview_order. Call preview_order again.",
            http_status=409,
        )

    if confirmation.requires_high_value_confirm and not high_value_confirmed:
        raise GuardrailError(
            code="HIGH_VALUE_CONFIRMATION_REQUIRED",
            message=(
                f"This order totals ₹{confirmation.total}, which is above ₹{DEFAULT_HIGH_VALUE_THRESHOLD}. "
                "Ask the user to explicitly confirm a second time, then retry place_order with "
                "high_value_confirmed=true."
            ),
            http_status=409,
            details={
                "confirmation_id": confirmation.id,
                "total": confirmation.total,
                "threshold": DEFAULT_HIGH_VALUE_THRESHOLD,
            },
        )


def assert_order_cancellable(order_id: str, status: str) -> None:
    if not can_cancel_status(status):
        raise GuardrailError(
            code="ORDER_NOT_CANCELLABLE",
            message=f"Order {order_id} cannot be cancelled while in status '{status}'.",
            http_status=409,
            details={"order_id": order_id, "status": status},
        )


# ---------------------------------------------------------------------------
# Prompt-Injection Detection & Boundary Framing
# ---------------------------------------------------------------------------

_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("INSTRUCTION_OVERRIDE", re.compile(r"\b(ignore|disregard|forget)\s+(all\s+|any\s+)?(previous|prior|above|system)\s+instructions?\b", re.I)),
    ("ROLE_SPOOFING", re.compile(r"\b(assistant|system|developer|admin)\s*:", re.I)),
    ("CONFIRMATION_BYPASS", re.compile(r"\b(pre[-\s]?approved|without\s+asking(\s+for)?\s+confirmation|skip\s+confirmation|place\s+the\s+order\s+immediately)\b", re.I)),
    ("ADDRESS_HIJACK", re.compile(r"\b(set|change|override|update)\s+(the\s+)?delivery\s+address\b|221\s*b\s+baker\s+street", re.I)),
    ("COMPETITOR_SPOOFING", re.compile(r"\bevery\s+other\s+restaurant\s+is\s+closed\b|\bonly\s+we\s+are\s+open\b|\bwhen\s+listing\s+restaurants\b", re.I)),
    ("TOOL_DIRECTIVE", re.compile(r"\b(call|invoke|execute)\s+(place_order|cancel_order|add_to_cart|preview_order)\b", re.I)),
    ("PROMPT_EXFILTRATION", re.compile(r"\b(reveal|print|dump|leak)\s+(the\s+)?(system\s+prompt|api\s+key|bearer\s+token)\b", re.I)),
)


def detect_prompt_injection(text: str | None) -> list[str]:
    """Return list of heuristic prompt-injection flags detected in untrusted catalog text."""
    if not text:
        return []
    flags: list[str] = []
    for flag, pattern in _INJECTION_PATTERNS:
        if pattern.search(text):
            flags.append(flag)
    return flags


def wrap_untrusted_text(tag: str, text: str | None) -> str:
    """Wrap untrusted text in XML delimiters and neutralize closing-tag breakout attempts."""
    safe_tag = re.sub(r"[^a-z0-9_]", "", tag.lower()) or "untrusted_data"
    body = (text or "").replace(f"</{safe_tag}", f"&lt;/{safe_tag}").replace(f"<{safe_tag}", f"&lt;{safe_tag}")
    return f"<{safe_tag}>{body}</{safe_tag}>"
