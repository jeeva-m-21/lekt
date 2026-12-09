from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.middleware import ServerTimingMiddleware, rate_limit
from app.routers import auth, collections, feed, health, interactions, queries, sync


def create_app() -> FastAPI:
    app = FastAPI(
        title="Lekt API",
        version="0.1.0",
        description="Backend API for Lekt research paper discovery and reading.",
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

    app.include_router(health.router)
    limited = [Depends(rate_limit)]  # every /v1 route; /health stays unlimited for probes
    for module in (auth, feed, interactions, collections, queries, sync):
        app.include_router(module.router, dependencies=limited)

    return app


app = create_app()
