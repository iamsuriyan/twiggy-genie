"""Required automated grader endpoint: POST /api/eval/token."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from backend.auth import create_eval_user_and_token
from backend.config import get_settings
from backend.db import get_db
from backend.rate_limit import client_ip, limiter
from backend.schemas import EvalTokenRequest, EvalTokenResponse

router = APIRouter(prefix="/api/eval", tags=["eval"])


@router.post("/token", response_model=EvalTokenResponse)
def mint_eval_token(
    payload: EvalTokenRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    """Create a fresh isolated user with the given dietary profile and return a Bearer token."""
    settings = get_settings()
    limiter.check(f"eval_token:{client_ip(request)}", settings.rate_limit_eval_token_rpm)

    try:
        user, token = create_eval_user_and_token(
            db,
            diet=payload.diet,
            allergens=payload.allergens,
            city=payload.city,
            budget=payload.budget,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "INVALID_PROFILE", "message": str(exc)},
        )

    return EvalTokenResponse(
        token=token,
        user_id=user.id,
        profile={
            "diet": user.diet,
            "allergens": list(user.allergens or []),
            "city": user.city,
            "address": user.address,
            "budget": user.default_budget,
        },
    )
