"""Authentication helpers: scrypt password hashing and SHA-256 hashed opaque tokens."""

from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Iterable, Optional

from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.config import get_settings
from backend.db import get_db
from backend.domain import city_defaults, ensure_utc, normalize_allergens, normalize_diet
from backend.models import ApiToken, User

SCRYPT_N = 2**14
SCRYPT_R = 8
SCRYPT_P = 1
TOKEN_PREFIX = "twg_"


def hash_password(password: str) -> str:
    """Hash password with per-user random salt using stdlib hashlib.scrypt."""
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
    )
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${salt.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Constant-time verification against a stored scrypt hash."""
    try:
        scheme, n_s, r_s, p_s, salt_hex, hash_hex = stored_hash.split("$")
        if scheme != "scrypt":
            return False
        derived = hashlib.scrypt(
            password.encode("utf-8"),
            salt=bytes.fromhex(salt_hex),
            n=int(n_s),
            r=int(r_s),
            p=int(p_s),
        )
        return hmac.compare_digest(derived.hex(), hash_hex)
    except Exception:
        return False


def hash_token(raw_token: str) -> str:
    """Compute SHA-256 hex digest stored in DB (never store plaintext tokens)."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def issue_token(
    db: Session,
    user: User,
    *,
    kind: str = "session",
    ttl_hours: Optional[int] = None,
) -> tuple[str, ApiToken]:
    """Create and persist a new opaque bearer/session token; returns (plaintext, row)."""
    raw_token = TOKEN_PREFIX + secrets.token_urlsafe(32)
    expires_at = None
    if ttl_hours is not None:
        expires_at = datetime.now(timezone.utc) + timedelta(hours=ttl_hours)
    row = ApiToken(
        user_id=user.id,
        token_hash=hash_token(raw_token),
        kind=kind,
        expires_at=expires_at,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return raw_token, row


def revoke_token(db: Session, raw_token: str) -> None:
    token_hash = hash_token(raw_token)
    row = db.scalar(select(ApiToken).where(ApiToken.token_hash == token_hash))
    if row and row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        db.commit()


def extract_bearer_token(authorization_header: Optional[str]) -> Optional[str]:
    if not authorization_header:
        return None
    parts = authorization_header.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
        return parts[1].strip()
    return None


def resolve_user_from_token(db: Session, raw_token: Optional[str]) -> Optional[User]:
    """Look up active, non-expired, non-revoked token and return owning User."""
    if not raw_token:
        return None
    token_hash = hash_token(raw_token)
    row = db.scalar(select(ApiToken).where(ApiToken.token_hash == token_hash))
    if row is None or row.revoked_at is not None:
        return None
    if row.expires_at is not None and datetime.now(timezone.utc) > ensure_utc(row.expires_at):
        return None
    return db.get(User, row.user_id)


def extract_request_token(request: Request) -> Optional[str]:
    """Prefer Authorization Bearer token, falling back to httpOnly session cookie."""
    bearer = extract_bearer_token(request.headers.get("authorization"))
    if bearer:
        return bearer
    settings = get_settings()
    return request.cookies.get(settings.session_cookie_name)


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    raw = extract_request_token(request)
    user = resolve_user_from_token(db, raw)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "UNAUTHORIZED", "message": "Valid authentication token required."},
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def get_optional_user(request: Request, db: Session = Depends(get_db)) -> Optional[User]:
    return resolve_user_from_token(db, extract_request_token(request))


def set_session_cookie(response: Response, raw_token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        key=settings.session_cookie_name,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=settings.is_production,
        max_age=settings.session_ttl_hours * 3600,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie(key=settings.session_cookie_name, path="/")


def create_eval_user_and_token(
    db: Session,
    *,
    diet: str,
    allergens: Iterable[str] | None,
    city: str,
    budget: int | None = 500,
) -> tuple[User, str]:
    """Provision a fresh isolated eval user + Bearer token for POST /api/eval/token."""
    norm_diet = normalize_diet(diet)
    norm_allergens = normalize_allergens(allergens)
    defaults = city_defaults(city)
    eval_budget = int(budget) if budget is not None and int(budget) >= 0 else 500
    unique = secrets.token_hex(8)

    user = User(
        email=f"eval.{unique}@eval.twiggy.local",
        password_hash=hash_password(secrets.token_urlsafe(24)),
        name=f"Eval User ({defaults['city']})",
        city=str(defaults["city"]),
        address=str(defaults["address"]),
        lat=float(defaults["lat"]),
        lng=float(defaults["lng"]),
        diet=norm_diet,
        allergens=norm_allergens,
        default_budget=eval_budget,
        is_eval_user=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    raw_token, _ = issue_token(db, user, kind="eval", ttl_hours=24 * 30)
    return user, raw_token
