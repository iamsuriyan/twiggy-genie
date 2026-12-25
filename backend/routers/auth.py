"""Authentication and user profile REST endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.auth import (
    clear_session_cookie,
    extract_request_token,
    get_current_user,
    hash_password,
    issue_token,
    revoke_token,
    set_session_cookie,
    verify_password,
)
from backend.config import get_settings
from backend.db import get_db
from backend.domain import city_defaults, normalize_allergens, normalize_city, normalize_diet
from backend.models import User
from backend.rate_limit import client_ip, limiter
from backend.schemas import (
    LoginRequest,
    ProfileUpdateRequest,
    SignupRequest,
    UserProfileResponse,
)

router = APIRouter(prefix="/api", tags=["auth"])


def _profile_dict(user: User) -> dict:
    return UserProfileResponse.model_validate(user).model_dump(mode="json")


@router.post("/auth/signup", status_code=status.HTTP_201_CREATED)
def signup(payload: SignupRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    settings = get_settings()
    limiter.check(f"signup:{client_ip(request)}", settings.rate_limit_auth_rpm)

    email = payload.email.strip().lower()
    if "@" not in email or "." not in email.split("@", 1)[-1]:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "INVALID_EMAIL", "message": "Please enter a valid email address."},
        )

    existing = db.scalar(select(User).where(User.email == email))
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "EMAIL_EXISTS", "message": "An account with this email already exists."},
        )

    try:
        diet = normalize_diet(payload.diet)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "INVALID_DIET", "message": str(exc)},
        )

    defaults = city_defaults(payload.city)
    user = User(
        email=email,
        password_hash=hash_password(payload.password),
        name=payload.name.strip(),
        city=str(defaults["city"]),
        address=(payload.address.strip() if payload.address and payload.address.strip() else str(defaults["address"])),
        lat=float(defaults["lat"]),
        lng=float(defaults["lng"]),
        diet=diet,
        allergens=normalize_allergens(payload.allergens),
        default_budget=int(payload.default_budget),
        is_eval_user=False,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    raw_token, _ = issue_token(db, user, kind="session", ttl_hours=settings.session_ttl_hours)
    set_session_cookie(response, raw_token)
    return {"user": _profile_dict(user), "token": raw_token}


@router.post("/auth/login")
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    settings = get_settings()
    limiter.check(f"login:{client_ip(request)}", settings.rate_limit_auth_rpm)

    email = payload.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "INVALID_CREDENTIALS", "message": "Incorrect email or password."},
        )

    raw_token, _ = issue_token(db, user, kind="session", ttl_hours=settings.session_ttl_hours)
    set_session_cookie(response, raw_token)
    return {"user": _profile_dict(user), "token": raw_token}


@router.post("/auth/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    raw = extract_request_token(request)
    if raw:
        revoke_token(db, raw)
    clear_session_cookie(response)
    return {"ok": True}


@router.get("/auth/me")
def me(user: User = Depends(get_current_user)):
    return {"user": _profile_dict(user)}


@router.get("/profile")
def get_profile(user: User = Depends(get_current_user)):
    return {"profile": _profile_dict(user)}


@router.put("/profile")
@router.patch("/profile")
def update_profile(
    payload: ProfileUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if payload.name is not None:
        user.name = payload.name.strip()
    if payload.city is not None:
        norm_city = normalize_city(payload.city)
        if norm_city != user.city:
            defaults = city_defaults(norm_city)
            user.city = str(defaults["city"])
            if payload.lat is None and payload.lng is None:
                user.lat = float(defaults["lat"])
                user.lng = float(defaults["lng"])
            if payload.address is None:
                user.address = str(defaults["address"])
    if payload.address is not None:
        user.address = payload.address.strip()
    if payload.lat is not None:
        user.lat = float(payload.lat)
    if payload.lng is not None:
        user.lng = float(payload.lng)
    if payload.diet is not None:
        try:
            user.diet = normalize_diet(payload.diet)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail={"code": "INVALID_DIET", "message": str(exc)},
            )
    if payload.allergens is not None:
        user.allergens = normalize_allergens(payload.allergens)
    if payload.default_budget is not None:
        user.default_budget = int(payload.default_budget)

    db.commit()
    db.refresh(user)
    return {"profile": _profile_dict(user)}
