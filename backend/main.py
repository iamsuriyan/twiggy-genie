"""FastAPI application entrypoint for Twiggy Genie."""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DataError
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from backend.config import get_settings
from backend.db import ping_db
from backend.guardrails import GuardrailError
from backend.mcp_server import register_mcp_routes
from backend.routers import auth, chat, commerce, eval_token, group, suggestions, voice


logger = logging.getLogger("twiggy")


class PathAwareCORSMiddleware:
    """Cookie-credentialed CORS for the app, open CORS for `/mcp`.

    Browser-based MCP clients (e.g. MCP Inspector) call from origins we cannot list ahead of
    time. `/mcp` reads only the Authorization header, never cookies, so any origin is safe there.
    """

    def __init__(self, app: ASGIApp, allow_origins: list[str]) -> None:
        exposed = ["mcp-session-id", "mcp-protocol-version", "retry-after"]
        self.site = CORSMiddleware(
            app,
            allow_origins=allow_origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
            expose_headers=exposed,
        )
        self.mcp = CORSMiddleware(
            app,
            allow_origins=["*"],
            allow_credentials=False,
            allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
            allow_headers=["*"],
            expose_headers=exposed,
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        is_mcp = scope["type"] == "http" and scope["path"].rstrip("/") == "/mcp"
        await (self.mcp if is_mcp else self.site)(scope, receive, send)


class SecurityHeadersMiddleware:
    """Plain ASGI middleware, so streaming responses are not buffered."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers.setdefault("X-Content-Type-Options", "nosniff")
                headers.setdefault("X-Frame-Options", "DENY")
                headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
                headers.setdefault("Cache-Control", "no-store")
            await send(message)

        await self.app(scope, receive, send_with_headers)


def create_app() -> FastAPI:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    # httpx logs full request URLs at INFO; they add noise and nothing useful here.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    settings = get_settings()

    app = FastAPI(
        title="Twiggy Genie API",
        description="Commerce API, per-user Auth, Eval Token contract, and MCP Server for Twiggy Genie.",
        version="1.0.0",
        redirect_slashes=False,  # Critical: prevents 307 redirects dropping Authorization header on /mcp!
    )

    app.add_middleware(SecurityHeadersMiddleware)
    app.add_middleware(PathAwareCORSMiddleware, allow_origins=settings.cors_origin_list)

    @app.exception_handler(GuardrailError)
    async def guardrail_error_handler(_request: Request, exc: GuardrailError) -> JSONResponse:
        return JSONResponse(status_code=exc.http_status, content=exc.to_dict())

    @app.exception_handler(DataError)
    async def unstorable_value_handler(_request: Request, _exc: DataError) -> JSONResponse:
        # Postgres refuses some values SQLite takes, such as text holding a NUL character.
        return JSONResponse(
            status_code=422,
            content={"error": True, "code": "INVALID_INPUT", "message": "That request contains a value that can't be used."},
        )

    @app.exception_handler(Exception)
    async def unexpected_error_handler(request: Request, exc: Exception) -> JSONResponse:
        logger.error("Unhandled error on %s %s", request.method, request.url.path, exc_info=exc)
        return JSONResponse(
            status_code=500,
            content={"error": True, "code": "INTERNAL_ERROR", "message": "Something went wrong. Please try again."},
        )

    @app.get("/api/health", tags=["meta"])
    def health(response: Response) -> dict:
        db_status = {"ok": False}
        try:
            db_status = ping_db()
        except Exception as exc:
            logger.error("Health check could not reach the database", exc_info=exc)
            db_status = {"ok": False, "error": type(exc).__name__}
        if not db_status["ok"]:
            response.status_code = 503
        return {
            "ok": bool(db_status.get("ok")),
            "service": "twiggy-genie",
            "env": settings.env,
            "db": db_status,
            "llm_configured": bool(settings.anthropic_api_key or settings.llm_api_key),
            "llm_model": settings.llm_model,
            "order_stage_seconds": settings.order_stage_seconds,
        }

    app.include_router(auth.router)
    app.include_router(eval_token.router)
    app.include_router(commerce.router)
    app.include_router(chat.router)
    app.include_router(suggestions.router)
    app.include_router(group.router)
    app.include_router(voice.router)
    register_mcp_routes(app)

    return app


app = create_app()
