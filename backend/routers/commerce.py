"""REST endpoints for restaurants, menus, cart, orders, SSE tracking, and G2 preferences."""

from __future__ import annotations

import asyncio
import json
from typing import Optional

from fastapi import APIRouter, Depends, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

import backend.commerce as commerce
from backend.auth import get_current_user
from backend.db import get_db, new_session
from backend.models import User
from backend.schemas import (
    AddToCartRequest,
    CancelOrderRequest,
    PlaceOrderRequest,
    PreviewOrderRequest,
    UpdateCartItemRequest,
)

router = APIRouter(prefix="/api", tags=["commerce"])


@router.get("/restaurants")
def list_restaurants(
    query: Optional[str] = None,
    city: Optional[str] = None,
    all_cities: bool = False,
    cuisine: Optional[str] = None,
    veg_only: bool = False,
    max_price: Optional[int] = Query(default=None, ge=1),
    max_total: Optional[int] = Query(default=None, ge=1),
    min_rating: Optional[float] = Query(default=None, ge=0, le=5),
    max_eta_minutes: Optional[int] = Query(default=None, ge=1),
    min_spice: Optional[int] = Query(default=None, ge=0, le=5),
    max_spice: Optional[int] = Query(default=None, ge=0, le=5),
    open_only: bool = False,
    sort_by: str = "rating",
    limit: int = Query(default=20, ge=1, le=40),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return commerce.search_restaurants(
        db,
        user,
        query=query,
        city=city,
        all_cities=all_cities,
        cuisine=cuisine,
        veg_only=veg_only,
        max_price=max_price,
        max_total=max_total,
        min_rating=min_rating,
        max_eta_minutes=max_eta_minutes,
        min_spice=min_spice,
        max_spice=max_spice,
        open_only=open_only,
        sort_by=sort_by,
        limit=limit,
    )


@router.get("/restaurants/{restaurant_id}/menu")
def get_restaurant_menu(
    restaurant_id: str,
    query: Optional[str] = None,
    veg_type: Optional[str] = None,
    jain_only: bool = False,
    max_price: Optional[int] = Query(default=None, ge=1),
    min_spice: Optional[int] = Query(default=None, ge=0, le=5),
    max_spice: Optional[int] = Query(default=None, ge=0, le=5),
    safe_only: bool = False,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return commerce.get_menu(
        db,
        user,
        restaurant_id,
        query=query,
        veg_type=veg_type,
        jain_only=jain_only,
        max_price=max_price,
        min_spice=min_spice,
        max_spice=max_spice,
        safe_only=safe_only,
    )


@router.get("/cart")
def get_cart(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return commerce.view_cart(db, user)


@router.post("/cart/items")
def add_cart_item(
    payload: AddToCartRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return commerce.add_to_cart(
        db,
        user,
        dish_id=payload.dish_id,
        quantity=payload.quantity,
        restaurant_id=payload.restaurant_id,
        replace_cart=payload.replace_cart,
    )


@router.patch("/cart/items/{dish_id}")
def update_cart_item_route(
    dish_id: str,
    payload: UpdateCartItemRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return commerce.update_cart_item(db, user, dish_id=dish_id, quantity=payload.quantity)


@router.delete("/cart/items/{dish_id}")
def delete_cart_item_route(
    dish_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return commerce.remove_from_cart(db, user, dish_id=dish_id)


@router.delete("/cart")
def clear_cart_route(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return commerce.clear_cart(db, user)


@router.post("/orders/preview")
def preview_order_route(
    payload: PreviewOrderRequest = PreviewOrderRequest(),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return commerce.preview_order(db, user, delivery_address=payload.delivery_address)


@router.post("/orders")
def place_order_route(
    payload: PlaceOrderRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return commerce.place_order(
        db,
        user,
        confirmation_id=payload.confirmation_id,
        high_value_confirmed=payload.high_value_confirmed,
    )


@router.get("/orders")
def list_orders_route(
    limit: int = Query(default=20, ge=1, le=50),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return {"orders": commerce.list_orders(db, user, limit=limit)}


@router.get("/orders/{order_id}")
def track_order_route(
    order_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return commerce.track_order(db, user, order_id=order_id)


@router.post("/orders/{order_id}/cancel")
def cancel_order_route(
    order_id: str,
    payload: CancelOrderRequest = CancelOrderRequest(),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return commerce.cancel_order(db, user, order_id=order_id, reason=payload.reason)


@router.get("/orders/{order_id}/stream")
def stream_order_status(
    order_id: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Server-Sent Events stream pushing order lifecycle updates (G3)."""
    user_id = user.id
    commerce.track_order(db, user, order_id=order_id)  # 404 now, while we can still set a status code.
    # The request-scoped session would otherwise pin a pooled connection for the whole stream.
    db.close()

    def load_snapshot() -> Optional[dict]:
        with new_session() as session:
            current_user = session.get(User, user_id)
            return commerce.track_order(session, current_user, order_id=order_id) if current_user else None

    async def event_gen():
        last_status: Optional[str] = None
        yield "retry: 2000\n\n"
        # Cap each SSE connection to ~50s so Vercel Hobby functions terminate cleanly and EventSource reconnects.
        for _ in range(25):
            if await request.is_disconnected():
                break
            snapshot = await run_in_threadpool(load_snapshot)
            if snapshot is None:
                break
            if snapshot["status"] != last_status:
                last_status = snapshot["status"]
                yield f"event: status\ndata: {json.dumps(snapshot)}\n\n"
            else:
                yield ": keepalive\n\n"
            if last_status in ("DELIVERED", "CANCELLED"):
                yield f"event: done\ndata: {json.dumps({'status': last_status})}\n\n"
                break
            await asyncio.sleep(2.0)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",  # no-transform: proxies must not gzip (and so buffer) SSE
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/preferences")
def past_preferences(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return commerce.get_past_preferences(db, user)
