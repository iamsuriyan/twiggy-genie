"""Streaming Genie chat endpoints backed by Twiggy's own `/mcp` server."""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Any, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

import backend.commerce as commerce
from backend.agent import derive_pending_confirmation, derive_suggested, run_genie_turn
from backend.auth import extract_request_token, get_current_user
from backend.config import get_settings
from backend.db import get_db, new_session
from backend.llm import LLMUnavailable
from backend.models import ChatMessage, ChatSession, OrderConfirmation, User
from backend.rate_limit import client_ip, limiter
from backend.schemas import ChatRequest

router = APIRouter(prefix="/api/chat", tags=["chat"])

logger = logging.getLogger("twiggy.chat")

HISTORY_LIMIT = 12


def _unanswered(trace: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Mark a broken-off turn's calls, so nothing in it counts as having been put to the user."""
    return [{**entry, "unanswered": True} for entry in trace]


def _save_assistant_message(
    session_id: str,
    content: str,
    tool_trace: list[dict[str, Any]],
    preview_data: Optional[dict[str, Any]],
) -> None:
    with new_session() as db:
        chat = db.get(ChatSession, session_id)
        if chat is None:  # Deleted while the reply was being written.
            return
        db.add(
            ChatMessage(
                session_id=session_id,
                role="assistant",
                content=content,
                tool_trace=tool_trace,
                preview_data=preview_data,
            )
        )
        chat.updated_at = datetime.now(timezone.utc)
        db.commit()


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
def chat_stream(
    payload: ChatRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    limiter.check(f"chat:{user.id}", settings.rate_limit_chat_rpm)
    limiter.check(f"chat_ip:{client_ip(request)}", settings.rate_limit_chat_ip_rpm)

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
    prior_msgs = list(
        db.scalars(
            select(ChatMessage)
            .where(ChatMessage.session_id == sess.id)
            .order_by(ChatMessage.created_at.desc())
            .limit(HISTORY_LIMIT)
        )
    )[::-1]
    history = [{"role": m.role, "content": m.content} for m in prior_msgs]
    pending = derive_pending_confirmation(prior_msgs)
    suggested = derive_suggested(prior_msgs)
    if pending is not None:
        # The cart button makes previews too. If one is newer than the chat's, a "yes" may mean that
        # one, so neither is assumed and Genie previews again.
        newest = db.scalar(
            select(OrderConfirmation.id)
            .where(OrderConfirmation.user_id == user.id)
            .order_by(OrderConfirmation.created_at.desc())
            .limit(1)
        )
        if newest != pending.confirmation_id:
            pending = None

    # Persist user turn immediately.
    user_msg = ChatMessage(session_id=sess.id, role="user", content=msg_text)
    db.add(user_msg)
    sess.updated_at = datetime.now(timezone.utc)
    db.commit()

    # The agent calls /mcp as this user, with the token they authenticated with.
    bearer_token = extract_request_token(request) or ""

    user_profile = {
        "name": user.name,
        "city": user.city,
        "address": user.address,
        "diet": user.diet,
        "allergens": list(user.allergens or []),
        "default_budget": user.default_budget,
    }
    prefs = commerce.get_past_preferences(db, user)
    cart = commerce.view_cart(db, user)
    session_id = sess.id
    # The request-scoped session would otherwise pin a pooled connection until the reply ends.
    db.close()
    # In-process ASGI transport executes the full /mcp HTTP + Bearer + FastMCP stack with zero deadlock on Vercel!
    asgi_transport = httpx.ASGITransport(app=request.app)

    async def event_stream():
        trace: list[dict[str, Any]] = []
        placed: Optional[dict[str, Any]] = None
        saved = False

        def apology(default: str) -> str:
            return f"Your order {placed['order_id']} is placed, but my reply was cut off." if placed else default

        async def save(content: str, tool_trace: list[dict[str, Any]], preview_data: Optional[dict[str, Any]]) -> None:
            nonlocal saved
            saved = True
            await run_in_threadpool(_save_assistant_message, session_id, content, tool_trace, preview_data)

        yield f"event: session\ndata: {json.dumps({'session_id': session_id})}\n\n"
        try:
            async for event in run_genie_turn(
                user_profile=user_profile,
                bearer_token=bearer_token,
                history=history,
                user_message=msg_text,
                preferences=prefs,
                pending=pending,
                cart=cart,
                suggested=suggested,
                mcp_url="http://internal.twiggy/mcp",
                mcp_transport=asgi_transport,
            ):
                etype = event["type"]
                edata = event["data"]
                if etype == "trace":
                    trace.append(edata)
                elif etype == "order_placed":
                    placed = edata
                elif etype == "done":
                    # Save first: once "done" is sent the client may hang up.
                    await save(edata.get("reply") or "", edata.get("tool_trace") or [], edata.get("preview_data"))
                yield f"event: {etype}\ndata: {json.dumps(edata, ensure_ascii=False)}\n\n"
        except LLMUnavailable:
            logger.exception("Genie turn failed: no language model available")
            message = apology("Genie is very busy right now. Your cart is safe. Please try again in a minute.")
            await save(message, _unanswered(trace), None)
            yield f"event: error\ndata: {json.dumps({'code': 'LLM_UNAVAILABLE', 'message': message})}\n\n"
        except Exception:
            logger.exception("Genie turn failed")
            message = apology("Something went wrong while I was working on that. Check your cart, then please try again.")
            await save(message, _unanswered(trace), None)
            yield f"event: error\ndata: {json.dumps({'code': 'AGENT_ERROR', 'message': message})}\n\n"
        finally:
            # The client left mid-turn. Tools may already have acted, so keep a record of them.
            # No awaits here: the task is being cancelled.
            if not saved and trace:
                _save_assistant_message(session_id, apology("(This reply was interrupted.)"), _unanswered(trace), None)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",  # no-transform: proxies must not gzip (and so buffer) SSE
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
