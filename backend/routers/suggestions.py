"""Contextual suggestions API (Open-Meteo weather + IST time-of-day + G2 preferences)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

import backend.commerce as commerce
from backend.auth import get_current_user
from backend.db import get_db
from backend.models import User
from backend.weather import build_contextual_suggestion

router = APIRouter(prefix="/api", tags=["suggestions"])


@router.get("/suggestions")
async def get_suggestions(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    preferences = await run_in_threadpool(commerce.get_past_preferences, db, user)
    await run_in_threadpool(db.close)  # Release the connection before the outbound weather call.
    contextual = await build_contextual_suggestion(
        city=user.city,
        diet=user.diet,
        budget=user.default_budget or 500,
    )
    return {**contextual, "preferences": preferences}
