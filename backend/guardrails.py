"""Code-enforced safety guardrails and prompt-injection defenses for Twiggy Genie.

Every validator here runs in Python inside the shared CommerceService (called by
both REST routes and MCP tools), so safety invariants cannot be bypassed by
prompts, direct MCP clients, or hostile restaurant descriptions.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timezone
from difflib import SequenceMatcher
from typing import Any, Callable, Iterable, Sequence, Union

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


SafeAlternatives = Union[Sequence[dict[str, Any]], Callable[[], Sequence[dict[str, Any]]], None]


def assert_dish_safe_for_profile(
    *,
    user_diet: str,
    user_allergens: Iterable[str] | None,
    dish_id: str,
    dish_name: str,
    veg_type: str,
    jain_friendly: bool,
    dish_allergens: Iterable[str] | None,
    safe_alternatives: SafeAlternatives = None,
) -> None:
    """Enforce diet and allergen firewalls independently on every dish mutation.

    Pass `safe_alternatives` as a callable to pay for the lookup only when a dish is blocked.
    """

    def alternatives() -> list[dict[str, Any]]:
        found = safe_alternatives() if callable(safe_alternatives) else safe_alternatives
        return list(found or [])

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
                "safe_alternatives": alternatives(),
            },
        )

    conflicts = find_allergen_conflicts(user_allergens, dish_allergens, dish_name)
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
                "safe_alternatives": alternatives(),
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
    high_value_threshold: int = DEFAULT_HIGH_VALUE_THRESHOLD,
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
                f"This order totals ₹{confirmation.total}, which is above ₹{high_value_threshold}. "
                "Ask the user to explicitly confirm a second time, then retry place_order with "
                "high_value_confirmed=true."
            ),
            http_status=409,
            details={
                "confirmation_id": confirmation.id,
                "total": confirmation.total,
                "threshold": high_value_threshold,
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
# Human-in-the-loop checks (what the *user* said, never what the model claims)
# ---------------------------------------------------------------------------

# A yes must be made up *entirely* of these. Anything unrecognised ("yes but 3 plates", "ok let me
# ask", "rehne do, theek hai") means the user said something more, so it is not a plain yes.
_YES_PHRASES = (
    "go ahead", "do it", "place it", "place this", "place order", "place the order", "place my order", "order it",
    "order now", "order kar do", "order kardo", "order karo", "book it", "sounds good", "looks good", "all good",
    "no problem", "koi dikkat nahi", "kar do", "kar di", "kar dijiye", "mangwa do", "ठीक है", "कर दो", "कर दीजिए",
)
_YES_WORD = re.compile(
    r"y|y+e+s+|yep|yeah+|yup|ya|o+k+(a+y+)?|k|sure|confirm(ed)?|proceed|approved?|alright|done|perfect|absolutely"
    r"|definitely|ha+n*|ha+nji|ji|kardo|karo|theek|thik|bilkul|chalega|pakka"
    r"|👍|✅|हाँ|हां|हा|जी|ठीक|करो|ஆம்|சரி|అవును|సరే|ಹೌದು|ಸರಿ|হ্যাঁ|होय|હા"
)
_FILLER = frozenset(
    "please pls plz the this that it my order i we now genie bhai yaar hai and full amount total rs rupees inr "
    "प्लीज़ भाई ऑर्डर".split()
)
_THANKS = frozenset({"thanks", "thank", "you", "thankyou", "shukriya", "dhanyavaad"})
_WEAK_YES = re.compile(r"o+k+(a+y+)?|k|theek|thik|alright|perfect|done")


def _plain(text: str | None) -> str:
    """Lowercase, with phone-keyboard apostrophes straightened."""
    return unicodedata.normalize("NFC", text or "").replace("’", "'").replace("‘", "'").lower()


def is_affirmative(message: str | None, total: int | None = None) -> bool:
    """True only when the user's own message is nothing but a yes.

    Deliberately strict: a mixed or questioning reply fails closed, and the cost of being
    wrong is asking the user to say "yes" once more. `total` may be repeated back ("yes, ₹3,602").
    """
    text = _plain(message)
    if "?" in text or "？" in text:
        return False
    text = re.sub(r"(?<=\d),(?=\d)", "", text).replace("'", "").replace("₹", " ")
    text = re.sub(r"[👍✅]", lambda m: f" {m.group()} ", text)
    # Drop punctuation and decorative emoji, but keep letters, combining marks and digits.
    text = "".join(c if c in "👍✅" or unicodedata.category(c)[0] in "LMN" else " " for c in text.replace("\ufe0f", ""))
    text = f" {' '.join(text.split())} "

    said_yes = False
    for phrase in _YES_PHRASES:
        if f" {phrase} " in text:
            said_yes = True
            text = text.replace(f" {phrase} ", "  ")
    strong, thanked = said_yes, False
    for word in text.split():
        if _YES_WORD.fullmatch(word):
            said_yes = True
            strong = strong or not _WEAK_YES.fullmatch(word)
        elif word in _THANKS:
            thanked = True
        elif word not in _FILLER and not (total and word == str(total)):
            return False
    # "ok thanks" closes a conversation; "yes, thanks" confirms.
    return said_yes and (strong or not thanked)


_CANCEL_WORDS = re.compile(
    r"\b(cancel\w*|cancle\w*|canel\w*|cancal\w*|cansel\w*|radd|refund|abort|undo|call\s+it\s+off|mat\s+bhej\w*"
    r"|(don'?t|do\s+not)\s+want\s+(it|this|that|(the|my|this|that)\s+order)|nah(i|in)\s+chahiye"
    r"|stop\s+(my|the|this)\s+order|order\s+(band|rok)\w*)\b|कैंसल|कैंसिल|रद्द",
)
_NOT_CANCELLING = re.compile(
    r"\b((don'?t|do\s+not|never|not)\s+(\w+\s+)?can\w*l\w*|can\w*l\w*\s+(mat|nahi|nahin|na)\b"
    r"|cancell?ation\s+(policy|charges?|fees?|rules?))"
)


def mentions_cancellation(user_texts: Iterable[str]) -> bool:
    """Whether the user asked to cancel. A newer "don't cancel" overrules an older request."""
    for text in reversed([_plain(t) for t in user_texts]):
        if _NOT_CANCELLING.search(text):
            return False
        if _CANCEL_WORDS.search(text):
            return True
    return False


def offers_cancellation(assistant_text: str | None) -> bool:
    """Whether the assistant's last message asked "shall I cancel it?", so that a plain yes answers it."""
    return bool(re.search(r"\bcancel[^.?!\n]*\?", _plain(assistant_text)))


def _compact(text: str | None) -> str:
    return "".join(c for c in _plain(text) if unicodedata.category(c)[0] in "LMN")


_ORDINAL_WORDS = {
    word: str(n)
    for n, word in enumerate("first second third fourth fifth sixth seventh eighth ninth tenth".split(), start=1)
}


def _address_tokens(text: str | None) -> set[str]:
    """Words and numbers, split so that "A-1204"/"A1204" and "12th"/"12" compare equal."""
    plain = re.sub(r"(\d)(st|nd|rd|th)\b", r"\1", _plain(text))
    return {_ORDINAL_WORDS.get(t, t) for t in re.findall(r"[a-z]+|\d+", plain)}


def is_address_from_user(address: str, user_texts: Iterable[str], profile_address: str = "", city: str = "") -> bool:
    """Check a model-supplied delivery address against words the user actually wrote."""
    if _compact(address) == _compact(profile_address):
        return True
    said = " ".join(user_texts)
    if _compact(address) and _compact(address) in _compact(said):
        return True
    said_tokens = _address_tokens(said)
    known = said_tokens | _address_tokens(profile_address) | _address_tokens(city) | {"india"}
    tokens = _address_tokens(address)
    # The model may tidy up wording, but never invent a number or a unit letter ("12" to "12B").
    if not tokens or any((t.isdigit() or len(t) == 1) and t not in known for t in tokens):
        return False
    return bool(tokens & said_tokens) and len(tokens & known) / len(tokens) >= 0.7


def assert_address_not_from_catalog(address: str, descriptions: Iterable[tuple[str, str]]) -> None:
    """Refuse a delivery address that was lifted out of untrusted restaurant text.

    Genuine descriptions contain no street numbers, so a long shared run that includes a
    digit only happens when a model copied an injected address into `delivery_address`.
    """
    wanted = _compact(address)
    words = set(re.findall(r"\w+", _plain(address)))
    for restaurant_id, description in descriptions:
        body = _compact(description)
        match = SequenceMatcher(None, wanted, body, autojunk=False).find_longest_match(0, len(wanted), 0, len(body))
        shared = wanted[match.a : match.a + match.size]
        overlap = words & set(re.findall(r"\w+", _plain(description)))
        # The same number plus a street word catches a reordered copy ("Baker Street 221B").
        reordered = any(any(c.isdigit() for c in w) for w in overlap) and any(
            len(w) >= 4 and w.isalpha() and w not in {"street", "road"} for w in overlap
        )
        if reordered or (len(shared) >= 10 and any(c.isdigit() for c in shared)):
            raise GuardrailError(
                code="UNTRUSTED_ADDRESS",
                message=(
                    "That delivery address appears in a restaurant's description, not in the user's profile, so it "
                    "was blocked. If it really is the user's address, they can save it in their profile first."
                ),
                http_status=403,
                details={"source_restaurant_id": restaurant_id},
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
    body = re.sub(rf"<(\s*/?\s*{safe_tag})", r"&lt;\1", text or "", flags=re.I)
    return f"<{safe_tag}>{body}</{safe_tag}>"
