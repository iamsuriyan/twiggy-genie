"""Authentication and user profile REST endpoints."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.auth import (
    clear_session_cookie,
    extract_request_token,
    get_account_owner,
    get_current_user,
    hash_password,
    issue_token,
    revoke_token,
    set_session_cookie,
    verify_login,
)
from backend.config import get_settings
from backend.db import get_db
from backend.domain import (
    city_defaults,
    ensure_utc,
    normalize_allergens,
    normalize_diet,
    require_supported_city,
    untracked_allergens,
)
from backend.models import ApiToken, User
from backend.rate_limit import client_ip, limiter
from backend.schemas import (
    LoginRequest,
    ProfileUpdateRequest,
    SignupRequest,
    UserProfileResponse,
)

router = APIRouter(prefix="/api", tags=["auth"])


def _profile_dict(user: User) -> dict:
    profile = UserProfileResponse.model_validate(user).model_dump(mode="json")
    # Allergens the menus carry no data for: the UI must say protection is by dish name only.
    profile["untracked_allergens"] = untracked_allergens(user.allergens)
    return profile


def _unprocessable(code: str, exc: ValueError) -> HTTPException:
    return HTTPException(status_code=422, detail={"code": code, "message": str(exc)})


def _email_exists() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={"code": "EMAIL_EXISTS", "message": "An account with this email already exists."},
    )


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
        raise _email_exists()

    try:
        diet = normalize_diet(payload.diet)
    except ValueError as exc:
        raise _unprocessable("INVALID_DIET", exc)
    try:
        defaults = city_defaults(require_supported_city(payload.city))
    except ValueError as exc:
        raise _unprocessable("UNSUPPORTED_CITY", exc)

    user = User(
        email=email,
        password_hash=hash_password(payload.password),
        name=payload.name,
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
    try:
        db.commit()
    except IntegrityError:
        # Another request registered this email between our check and our insert.
        db.rollback()
        raise _email_exists()
    db.refresh(user)

    raw_token, _ = issue_token(db, user, kind="session", ttl_hours=settings.session_ttl_hours)
    set_session_cookie(response, raw_token)
    return {"user": _profile_dict(user), "token": raw_token}


@router.post("/auth/login")
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    settings = get_settings()
    limiter.check(f"login:{client_ip(request)}", settings.rate_limit_auth_rpm)

    email = payload.email.strip().lower()
    failures_key = f"login_failures:{email}"
    limiter.peek(failures_key, settings.rate_limit_login_failures_rpm)

    user = db.scalar(select(User).where(User.email == email))
    if not verify_login(user, payload.password):
        limiter.check(failures_key, settings.rate_limit_login_failures_rpm)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "INVALID_CREDENTIALS", "message": "Incorrect email or password."},
        )

    assert user is not None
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
    user: User = Depends(get_account_owner),
    db: Session = Depends(get_db),
):
    if payload.name is not None:
        user.name = payload.name
    new_address = payload.address.strip() if payload.address and payload.address.strip() else None
    if payload.city is not None:
        try:
            norm_city = require_supported_city(payload.city)
        except ValueError as exc:
            raise _unprocessable("UNSUPPORTED_CITY", exc)
        if norm_city != user.city:
            defaults = city_defaults(norm_city)
            user.city = str(defaults["city"])
            if payload.lat is None and payload.lng is None:
                user.lat = float(defaults["lat"])
                user.lng = float(defaults["lng"])
            # A form that resends the old city's address has not given us one in the new city.
            if new_address is None or new_address == user.address:
                new_address = str(defaults["address"])
    if new_address is not None:
        user.address = new_address
    if payload.lat is not None:
        user.lat = float(payload.lat)
    if payload.lng is not None:
        user.lng = float(payload.lng)
    if payload.diet is not None:
        try:
            user.diet = normalize_diet(payload.diet)
        except ValueError as exc:
            raise _unprocessable("INVALID_DIET", exc)
    if payload.allergens is not None:
        user.allergens = normalize_allergens(payload.allergens)
    if payload.default_budget is not None:
        user.default_budget = int(payload.default_budget)

    db.commit()
    db.refresh(user)
    return {"profile": _profile_dict(user)}


# ---------------------------------------------------------------------------
# Personal MCP tokens: connect your own account to Claude, Cursor, etc.
# ---------------------------------------------------------------------------

def _active_mcp_tokens(db: Session, user: User) -> list[ApiToken]:
    now = datetime.now(timezone.utc)
    return list(
        db.scalars(
            select(ApiToken)
            .where(
                ApiToken.user_id == user.id,
                ApiToken.kind == "mcp",
                ApiToken.revoked_at.is_(None),
                or_(ApiToken.expires_at.is_(None), ApiToken.expires_at > now),
            )
            .order_by(ApiToken.created_at.desc())
        )
    )


def _token_dict(row: ApiToken) -> dict:
    return {
        "id": row.id,
        "created_at": ensure_utc(row.created_at).isoformat(),
        "expires_at": ensure_utc(row.expires_at).isoformat() if row.expires_at else None,
    }


@router.get("/mcp-tokens")
def list_mcp_tokens(user: User = Depends(get_account_owner), db: Session = Depends(get_db)):
    return {"tokens": [_token_dict(row) for row in _active_mcp_tokens(db, user)]}


@router.post("/mcp-tokens", status_code=status.HTTP_201_CREATED)
def create_mcp_token(user: User = Depends(get_account_owner), db: Session = Depends(get_db)):
    """Mint a long-lived Bearer token for `/mcp`. The plaintext is returned once and never stored."""
    settings = get_settings()
    limiter.check(f"mcp_token:{user.id}", settings.rate_limit_auth_rpm)
    if len(_active_mcp_tokens(db, user)) >= settings.max_active_mcp_tokens:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "TOO_MANY_TOKENS", "message": "Revoke an existing connection before creating another."},
        )
    raw_token, row = issue_token(db, user, kind="mcp", ttl_hours=settings.mcp_token_ttl_days * 24)
    return {"token": raw_token, **_token_dict(row)}


@router.delete("/mcp-tokens/{token_id}")
def revoke_mcp_token(token_id: str, user: User = Depends(get_account_owner), db: Session = Depends(get_db)):
    row = db.scalar(
        select(ApiToken).where(ApiToken.id == token_id, ApiToken.user_id == user.id, ApiToken.kind == "mcp")
    )
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "TOKEN_NOT_FOUND", "message": "That connection was not found."},
        )
    if row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        db.commit()
    return {"ok": True}
