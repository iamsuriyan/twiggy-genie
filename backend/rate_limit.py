"""Lightweight thread-safe sliding-window rate limiter (protects auth & free LLM quota).

Counters live in process memory. On serverless each warm instance counts separately, so these
are abuse dampeners rather than exact global quotas.
"""

from __future__ import annotations

import os
import threading
import time
from collections import deque

from fastapi import HTTPException, Request, status

from backend.config import get_settings

_SWEEP_EVERY_SECONDS = 60.0


class SlidingWindowLimiter:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._hits: dict[str, deque[float]] = {}
        self._expires: dict[str, float] = {}
        self._next_sweep = 0.0

    def check(self, key: str, limit_rpm: int, window_seconds: float = 60.0) -> None:
        """Record one hit and raise 429 when the window is already full."""
        self._apply(key, limit_rpm, window_seconds, record=True)

    def peek(self, key: str, limit_rpm: int, window_seconds: float = 60.0) -> None:
        """Raise 429 when the window is full, without recording a hit."""
        self._apply(key, limit_rpm, window_seconds, record=False)

    def _apply(self, key: str, limit_rpm: int, window_seconds: float, *, record: bool) -> None:
        if os.getenv("DISABLE_RATE_LIMIT") == "1" or limit_rpm <= 0:
            return
        now = time.monotonic()
        with self._lock:
            self._sweep(now)
            bucket = self._hits.get(key)
            if bucket is None:
                bucket = self._hits[key] = deque()
            while bucket and bucket[0] <= now - window_seconds:
                bucket.popleft()
            self._expires[key] = now + window_seconds
            if len(bucket) >= limit_rpm:
                retry_after = max(1, int(window_seconds - (now - bucket[0])) + 1)
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail={
                        "code": "RATE_LIMITED",
                        "message": f"Too many requests. Please wait {retry_after}s and try again.",
                    },
                    headers={"Retry-After": str(retry_after)},
                )
            if record:
                bucket.append(now)

    def _sweep(self, now: float) -> None:
        """Forget idle keys so the map cannot grow without bound."""
        if now < self._next_sweep:
            return
        self._next_sweep = now + _SWEEP_EVERY_SECONDS
        for key in [k for k, expires in self._expires.items() if expires <= now]:
            self._hits.pop(key, None)
            self._expires.pop(key, None)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()
            self._expires.clear()


limiter = SlidingWindowLimiter()


def client_ip(request: Request) -> str:
    """Best trustworthy client address.

    X-Forwarded-For is attacker-controlled unless something in front of us sets it. Vercel
    overwrites it; behind one self-hosted proxy the last entry is the one that proxy added.
    """
    settings = get_settings()
    if settings.is_serverless or settings.trust_proxy_headers:
        hops = [h.strip() for h in request.headers.get("x-forwarded-for", "").split(",") if h.strip()]
        if hops:
            return hops[0] if settings.is_serverless else hops[-1]
    return request.client.host if request.client else "unknown"
