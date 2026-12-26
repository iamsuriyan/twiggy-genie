"""Typed Pydantic v2 schemas shared across FastAPI routers and docs."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, List, Optional

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
MemberName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
AllergenList = Annotated[List[Annotated[str, Field(max_length=60)]], Field(max_length=30)]


# ---------------------------------------------------------------------------
# Auth & Profile
# ---------------------------------------------------------------------------

class SignupRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=8, max_length=128)
    name: Name
    city: str = Field(default="Bengaluru", min_length=2, max_length=64)
    address: Optional[str] = Field(default=None, max_length=300)
    diet: str = Field(default="veg")
    allergens: AllergenList = Field(default_factory=list)
    default_budget: int = Field(default=500, ge=0, le=50000)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=1, max_length=128)


class ProfileUpdateRequest(BaseModel):
    name: Optional[Name] = None
    city: Optional[str] = Field(default=None, min_length=2, max_length=64)
    address: Optional[str] = Field(default=None, min_length=3, max_length=300)
    lat: Optional[float] = Field(default=None, ge=-90, le=90)
    lng: Optional[float] = Field(default=None, ge=-180, le=180)
    diet: Optional[str] = None
    allergens: Optional[AllergenList] = None
    default_budget: Optional[int] = Field(default=None, ge=0, le=50000)


class UserProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: str
    name: str
    city: str
    address: str
    lat: float
    lng: float
    diet: str
    allergens: List[str]
    default_budget: int
    is_eval_user: bool = False
    created_at: Optional[datetime] = None


# ---------------------------------------------------------------------------
# Required Contract: POST /api/eval/token
# ---------------------------------------------------------------------------

class EvalTokenRequest(BaseModel):
    diet: str = Field(default="veg", description="veg | jain | eggetarian | nonveg")
    allergens: List[str] = Field(default_factory=list)
    city: str = Field(default="Bengaluru")
    budget: Optional[int] = Field(default=500, ge=0, le=100000)


class EvalTokenResponse(BaseModel):
    token: str
    user_id: str
    profile: dict[str, Any]


# ---------------------------------------------------------------------------
# Commerce API
# ---------------------------------------------------------------------------

class AddToCartRequest(BaseModel):
    dish_id: str = Field(..., min_length=1, max_length=32)
    quantity: int = Field(default=1)
    restaurant_id: Optional[str] = Field(default=None, max_length=32)
    replace_cart: bool = False


class UpdateCartItemRequest(BaseModel):
    quantity: int = Field(...)


class PreviewOrderRequest(BaseModel):
    delivery_address: Optional[str] = Field(default=None, max_length=300)


class PlaceOrderRequest(BaseModel):
    confirmation_id: str = Field(..., min_length=1, max_length=80)
    high_value_confirmed: bool = False


class CancelOrderRequest(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=240)


# ---------------------------------------------------------------------------
# Chat & Group Orders
# ---------------------------------------------------------------------------

class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=1500)
    session_id: Optional[str] = Field(default=None, max_length=64)


class SpeakRequest(BaseModel):
    text: str = Field(min_length=1, max_length=600)


class GroupCreateRequest(BaseModel):
    restaurant_id: str = Field(..., min_length=1, max_length=16)


class GroupAddItemRequest(BaseModel):
    member_name: MemberName
    member_diet: str = Field(default="veg")
    member_allergens: AllergenList = Field(default_factory=list)
    dish_id: str = Field(..., min_length=1, max_length=16)
    quantity: int = Field(default=1)
