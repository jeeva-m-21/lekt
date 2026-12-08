from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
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
    )

    app.include_router(health.router)
    app.include_router(auth.router)
    app.include_router(feed.router)
    app.include_router(interactions.router)
    app.include_router(collections.router)
    app.include_router(queries.router)
    app.include_router(sync.router)

    return app


app = create_app()
