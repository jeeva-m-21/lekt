import logging

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy.exc import SQLAlchemyError

from app.config import settings
from app.middleware import ServerTimingMiddleware, rate_limit
from app.observability import init_sentry
from app.routers import auth, collections, feed, health, interactions, queries, sync


def create_app() -> FastAPI:
    init_sentry(dsn=settings.sentry_dsn)  # before the app is built, so its integration hooks in
    show_docs = settings.expose_openapi_docs or settings.standalone_dev_mode
    app = FastAPI(
        title="Lekt API",
        version="0.1.0",
        description="Backend API for Lekt research paper discovery and reading.",
        docs_url="/docs" if show_docs else None,
        redoc_url="/redoc" if show_docs else None,
        openapi_url="/openapi.json" if show_docs else None,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_origin_regex=settings.cors_origin_regex,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Server-Timing", "X-Cache", "Retry-After"],
    )
    app.add_middleware(ServerTimingMiddleware)

    @app.exception_handler(SQLAlchemyError)
    @app.exception_handler(ConnectionError)  # asyncpg: connection refused / reset
    async def _db_unavailable(request: Request, exc: Exception) -> JSONResponse:
        # A failed save must look failed (clients keep their retry queue), never like a 500 bug
        # or, as before, a success that only lived in process memory.
        logging.getLogger("lekt.db").error("database error on %s: %s", request.url.path, exc)
        return JSONResponse(
            {"detail": "Database unavailable, try again shortly"},
            status_code=503,
            headers={"Retry-After": "15"},
        )

    @app.get("/robots.txt", include_in_schema=False)
    async def robots_txt() -> PlainTextResponse:
        return PlainTextResponse("User-agent: *\nDisallow: /\n")

    app.include_router(health.router)
    limited = [Depends(rate_limit)]  # every /v1 route; /health stays unlimited for probes
    for module in (auth, feed, interactions, collections, queries, sync):
        app.include_router(module.router, dependencies=limited)

    return app


app = create_app()
