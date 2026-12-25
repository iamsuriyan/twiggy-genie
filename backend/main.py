"""FastAPI application entrypoint for Twiggy Genie."""

from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.config import get_settings
from backend.db import ping_db
from backend.guardrails import GuardrailError
from backend.mcp_server import register_mcp_routes
from backend.routers import auth, chat, commerce, eval_token, group, suggestions


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title="Twiggy Genie API",
        description="Commerce API, per-user Auth, Eval Token contract, and MCP Server for Twiggy Genie.",
        version="1.0.0",
        redirect_slashes=False,  # Critical: prevents 307 redirects dropping Authorization header on /mcp!
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["mcp-session-id", "mcp-protocol-version"],
    )

    @app.exception_handler(GuardrailError)
    async def guardrail_error_handler(_request: Request, exc: GuardrailError) -> JSONResponse:
        return JSONResponse(status_code=exc.http_status, content=exc.to_dict())

    @app.get("/api/health", tags=["meta"])
    def health() -> dict:
        db_status = {"ok": False}
        try:
            db_status = ping_db()
        except Exception as exc:
            db_status = {"ok": False, "error": type(exc).__name__}
        return {
            "ok": bool(db_status.get("ok")),
            "service": "twiggy-genie",
            "env": settings.env,
            "db": db_status,
            "llm_configured": bool(settings.llm_api_key),
            "llm_model": settings.llm_model,
            "order_stage_seconds": settings.order_stage_seconds,
        }

    app.include_router(auth.router)
    app.include_router(eval_token.router)
    app.include_router(commerce.router)
    app.include_router(chat.router)
    app.include_router(suggestions.router)
    app.include_router(group.router)
    register_mcp_routes(app)

    return app


app = create_app()
