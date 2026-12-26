import asyncio
from contextlib import asynccontextmanager
import hmac
import logging

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy.exc import SQLAlchemyError

from app.config import settings
from app.metrics import metrics_store, run_otlp_pusher
from app.middleware import ServerTimingMiddleware, rate_limit
from app.routers import auth, collections, feed, health, interactions, queries, sync


@asynccontextmanager
async def _lifespan(_: FastAPI):
    task: asyncio.Task[None] | None = None
    stop_event = asyncio.Event()
    if settings.otel_exporter_otlp_endpoint and settings.otel_exporter_otlp_headers:
        task = asyncio.create_task(
            run_otlp_pusher(
                endpoint=settings.otel_exporter_otlp_endpoint,
                headers_raw=settings.otel_exporter_otlp_headers,
                service_name=settings.otel_service_name,
                interval_seconds=settings.otel_metrics_export_interval_seconds,
                stop_event=stop_event,
            )
        )
    try:
        yield
    finally:
        stop_event.set()
        if task is not None:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass


def create_app() -> FastAPI:
    show_docs = settings.expose_openapi_docs or settings.standalone_dev_mode
    app = FastAPI(
        title="Lekt API",
        version="0.1.0",
        description="Backend API for Lekt research paper discovery and reading.",
        docs_url="/docs" if show_docs else None,
        redoc_url="/redoc" if show_docs else None,
        openapi_url="/openapi.json" if show_docs else None,
        lifespan=_lifespan,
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
        # Data/integrity bugs should not masquerade as transient 503s.
        from sqlalchemy.exc import DataError, IntegrityError, MultipleResultsFound

        if isinstance(exc, (DataError, IntegrityError, MultipleResultsFound)):
            logging.getLogger("lekt.db").warning("database request error on %s: %s", request.url.path, exc)
            return JSONResponse({"detail": "Invalid request data"}, status_code=400)
        # A failed save must look failed (clients keep their retry queue), never like a 500 bug
        # or, as before, a success that only lived in process memory.
        metrics_store.record_db_error()
        logging.getLogger("lekt.db").error("database error on %s: %s", request.url.path, exc)
        return JSONResponse(
            {"detail": "Database unavailable, try again shortly"},
            status_code=503,
            headers={"Retry-After": "15"},
        )

    @app.get("/robots.txt", include_in_schema=False)
    async def robots_txt() -> PlainTextResponse:
        return PlainTextResponse("User-agent: *\nDisallow: /\n")

    @app.get("/metrics", include_in_schema=False)
    async def prometheus_metrics(request: Request) -> PlainTextResponse:
        expected = settings.metrics_token
        if not expected:
            return PlainTextResponse("not found\n", status_code=404)
        auth = request.headers.get("authorization") or ""
        token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
        if not token or not hmac.compare_digest(token.encode("utf-8"), expected.encode("utf-8")):
            return PlainTextResponse("unauthorized\n", status_code=401)
        return PlainTextResponse(
            metrics_store.render_prometheus(),
            media_type="text/plain; version=0.0.4; charset=utf-8",
        )

    app.include_router(health.router)
    limited = [Depends(rate_limit)]  # every /v1 route; /health stays unlimited for probes
    for module in (auth, feed, interactions, collections, queries, sync):
        app.include_router(module.router, dependencies=limited)

    return app


app = create_app()
