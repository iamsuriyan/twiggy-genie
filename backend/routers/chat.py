"""Streaming Genie chat endpoints backed by Twiggy's own `/mcp` server."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

import backend.commerce as commerce
from backend.agent import run_genie_turn
from backend.auth import extract_request_token, get_current_user, issue_token
from backend.config import get_settings
from backend.db import SessionLocal, get_db
from backend.models import ChatMessage, ChatSession, User
from backend.rate_limit import client_ip, limiter
from backend.schemas import ChatRequest

router = APIRouter(prefix="/api/chat", tags=["chat"])

_db_session_factory = None


def set_chat_db_session_factory(factory) -> None:
    global _db_session_factory
    _db_session_factory = factory


@router.get("/sessions")
def list_sessions(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(ChatSession)
        .where(ChatSession.user_id == user.id)
        .order_by(ChatSession.updated_at.desc())
        .limit(30)
    ).all()
    return {
        "sessions": [
            {
                "id": s.id,
                "title": s.title,
                "created_at": s.created_at.isoformat(),
                "updated_at": s.updated_at.isoformat(),
            }
            for s in rows
        ]
    }


@router.get("/sessions/{session_id}")
def get_session(
    session_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    sess = db.scalar(
        select(ChatSession).where(ChatSession.id == session_id, ChatSession.user_id == user.id)
    )
    if sess is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "SESSION_NOT_FOUND", "message": "Chat session not found."},
        )
    msgs = db.scalars(
        select(ChatMessage)
        .where(ChatMessage.session_id == sess.id)
        .order_by(ChatMessage.created_at.asc())
    ).all()
    return {
        "session": {
            "id": sess.id,
            "title": sess.title,
            "created_at": sess.created_at.isoformat(),
            "updated_at": sess.updated_at.isoformat(),
        },
        "messages": [
            {
                "id": m.id,
                "role": m.role,
                "content": m.content,
                "tool_trace": m.tool_trace or [],
                "preview_data": m.preview_data,
                "created_at": m.created_at.isoformat(),
            }
            for m in msgs
        ],
    }


@router.delete("/sessions/{session_id}")
def delete_session(
    session_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    sess = db.scalar(
        select(ChatSession).where(ChatSession.id == session_id, ChatSession.user_id == user.id)
    )
    if sess is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "SESSION_NOT_FOUND", "message": "Chat session not found."},
        )
    db.delete(sess)
    db.commit()
    return {"ok": True}


@router.post("")
async def chat_stream(
    payload: ChatRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    limiter.check(f"chat:{user.id}:{client_ip(request)}", settings.rate_limit_chat_rpm)

    msg_text = payload.message.strip()
    if not msg_text or len(msg_text) > settings.max_chat_message_chars:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "INVALID_MESSAGE",
                "message": f"Message must be between 1 and {settings.max_chat_message_chars} characters.",
            },
        )

    # Resolve or create chat session strictly owned by this user.
    sess: Optional[ChatSession] = None
    if payload.session_id:
        sess = db.scalar(
            select(ChatSession).where(
                ChatSession.id == payload.session_id,
                ChatSession.user_id == user.id,
            )
        )
        if sess is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={"code": "SESSION_NOT_FOUND", "message": "Chat session not found."},
            )
    else:
        title = msg_text[:60] + ("..." if len(msg_text) > 60 else "")
        sess = ChatSession(user_id=user.id, title=title)
        db.add(sess)
        db.commit()
        db.refresh(sess)

    # Load recent conversation history before appending current user turn.
    prior_msgs = db.scalars(
        select(ChatMessage)
        .where(ChatMessage.session_id == sess.id)
        .order_by(ChatMessage.created_at.asc())
    ).all()
    history = [{"role": m.role, "content": m.content} for m in prior_msgs[-12:]]

    # Persist user turn immediately.
    user_msg = ChatMessage(session_id=sess.id, role="user", content=msg_text)
    db.add(user_msg)
    sess.updated_at = datetime.now(timezone.utc)
    db.commit()

    # Use caller's raw token for /mcp Bearer auth (or mint an ephemeral mcp token if absent).
    bearer_token = extract_request_token(request)
    if not bearer_token:
        bearer_token, _ = issue_token(db, user, kind="mcp", ttl_hours=1)

    user_profile = {
        "name": user.name,
        "city": user.city,
        "address": user.address,
        "diet": user.diet,
        "allergens": list(user.allergens or []),
        "default_budget": user.default_budget,
    }
    prefs = commerce.get_past_preferences(db, user)
    session_id = sess.id
    # In-process ASGI transport executes the full /mcp HTTP + Bearer + FastMCP stack with zero deadlock on Vercel!
    asgi_transport = httpx.ASGITransport(app=request.app)

    async def event_stream():
        yield f"event: session\ndata: {json.dumps({'session_id': session_id})}\n\n"
        try:
            async for event in run_genie_turn(
                user_profile=user_profile,
                bearer_token=bearer_token,
                history=history,
                user_message=msg_text,
                preferences=prefs,
                mcp_url="http://internal.twiggy/mcp",
                mcp_transport=asgi_transport,
            ):
                etype = event["type"]
                edata = event["data"]
                yield f"event: {etype}\ndata: {json.dumps(edata, ensure_ascii=False)}\n\n"

                if etype == "done":
                    factory = _db_session_factory or SessionLocal
                    with factory() as write_db:
                        assistant_msg = ChatMessage(
                            session_id=session_id,
                            role="assistant",
                            content=edata.get("reply") or "",
                            tool_trace=edata.get("tool_trace") or [],
                            preview_data=edata.get("preview_data"),
                        )
                        write_db.add(assistant_msg)
                        s_row = write_db.get(ChatSession, session_id)
                        if s_row:
                            s_row.updated_at = datetime.now(timezone.utc)
                        write_db.commit()
        except Exception as exc:
            err_payload = {"code": "AGENT_ERROR", "message": str(exc)[:300]}
            yield f"event: error\ndata: {json.dumps(err_payload)}\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
