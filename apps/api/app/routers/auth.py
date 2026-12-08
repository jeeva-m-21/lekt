"""Google sign-in. The API runs the OAuth authorization-code flow itself and mints a Lekt session
JWT (HS256, ``settings.jwt_secret``), so web and Android share one flow and no client holds a
Google secret:

    client → GET /v1/auth/google/start?redirect_uri=<allow-listed>
           → Google consent
           → GET /v1/auth/google/callback?code&state   (code exchange, user upsert)
           → 302 <redirect_uri>#token=<session jwt>   (fragment: never reaches servers/logs)
"""
from __future__ import annotations

import base64
import json
import secrets
import time
import uuid
from typing import Any
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from fastapi.responses import RedirectResponse
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import _extract_bearer_token, create_hs256_jwt, decode_hs256_jwt
from app.config import settings
from app.database import get_db
from app.models import User

router = APIRouter(prefix="/v1/auth", tags=["auth"])

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_ISSUERS = {"https://accounts.google.com", "accounts.google.com"}
STATE_TTL_S = 600
# Stable user id per Google account, also used when running without a database.
_USER_NS = uuid.UUID("5b0c2f6e-7c1d-4e8a-9a51-6c1f4e3d2a10")


def _callback_url() -> str:
    return f"{settings.public_api_url.rstrip('/')}/v1/auth/google/callback"


def _require_config() -> tuple[str, str, str]:
    if not (settings.google_client_id and settings.google_client_secret and settings.jwt_secret):
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Google sign-in is not configured")
    return settings.google_client_id, settings.google_client_secret, settings.jwt_secret


def _redirect_with(redirect_uri: str, **fragment: str) -> RedirectResponse:
    return RedirectResponse(f"{redirect_uri}#{urlencode(fragment)}", status_code=302)


@router.get("/google/start")
async def google_start(redirect_uri: str = Query(...)) -> RedirectResponse:
    client_id, _, secret = _require_config()
    if redirect_uri not in settings.auth_redirect_allowlist:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "redirect_uri is not allowed")
    nonce = secrets.token_urlsafe(16)
    state = create_hs256_jwt(
        "oauth-state",
        secret,
        exp=int(time.time()) + STATE_TTL_S,
        extra_claims={"redirect_uri": redirect_uri, "nonce": nonce},
    )
    params = {
        "client_id": client_id,
        "redirect_uri": _callback_url(),
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "nonce": nonce,
        "prompt": "select_account",
    }
    return RedirectResponse(f"{GOOGLE_AUTH_URL}?{urlencode(params)}", status_code=302)


async def exchange_code_for_claims(code: str, redirect_uri: str) -> dict[str, Any]:
    """Exchange the code at Google's token endpoint and return the ID token's claims.

    The ID token comes straight from Google over TLS in this back-channel call, so per OIDC Core
    3.1.3.7 its signature check may be skipped; iss/aud/exp/nonce are still validated by the caller.
    """
    client_id, client_secret, _ = _require_config()
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
        )
        resp.raise_for_status()
    id_token = resp.json()["id_token"]
    payload = id_token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))


def _valid_identity(claims: dict[str, Any], nonce: str) -> bool:
    return (
        claims.get("iss") in GOOGLE_ISSUERS
        and claims.get("aud") == settings.google_client_id
        and isinstance(claims.get("exp"), (int, float))
        and claims["exp"] > time.time()
        and claims.get("nonce") == nonce
        and claims.get("email_verified") is True
        and bool(claims.get("email"))
        and bool(claims.get("sub"))
    )


async def _upsert_user(db: AsyncSession | None, claims: dict[str, Any]) -> uuid.UUID:
    default_id = uuid.uuid5(_USER_NS, f"google:{claims['sub']}")
    if db is None:
        return default_id
    stmt = (
        pg_insert(User)
        .values(id=default_id, email=claims["email"], display_name=claims.get("name"))
        .on_conflict_do_update(
            index_elements=[User.email], set_={"display_name": claims.get("name")}
        )
        .returning(User.id)
    )
    try:
        user_id = (await db.execute(stmt)).scalar_one()
        await db.commit()
        return user_id
    except SQLAlchemyError:
        await db.rollback()
        if settings.db_fallback_to_mock:
            return default_id
        raise


@router.get("/google/callback")
async def google_callback(
    state: str = Query(...),
    code: str | None = Query(default=None),
    error: str | None = Query(default=None),
    db: AsyncSession | None = Depends(get_db),
) -> RedirectResponse:
    _, _, secret = _require_config()
    try:
        st = decode_hs256_jwt(state, secret)
        redirect_uri, nonce = st["redirect_uri"], st["nonce"]
    except (ValueError, KeyError) as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid or expired sign-in state") from exc
    if redirect_uri not in settings.auth_redirect_allowlist:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "redirect_uri is not allowed")

    if error or not code:
        return _redirect_with(redirect_uri, error=error or "missing_code")
    try:
        claims = await exchange_code_for_claims(code, _callback_url())
    except (httpx.HTTPError, KeyError, IndexError, ValueError):
        return _redirect_with(redirect_uri, error="google_exchange_failed")
    if not _valid_identity(claims, nonce):
        return _redirect_with(redirect_uri, error="google_identity_rejected")

    user_id = await _upsert_user(db, claims)
    token = create_hs256_jwt(
        user_id,
        secret,
        exp=int(time.time()) + settings.session_ttl_days * 86400,
        extra_claims={
            "email": claims["email"],
            "name": claims.get("name") or claims["email"],
            "picture": claims.get("picture"),
        },
    )
    return _redirect_with(redirect_uri, token=token)


@router.get("/me")
async def me(authorization: str | None = Header(default=None, alias="Authorization")) -> dict[str, Any]:
    token = _extract_bearer_token(authorization)
    if not token or not settings.jwt_secret:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in")
    try:
        claims = decode_hs256_jwt(token, settings.jwt_secret)
    except ValueError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, str(exc)) from exc
    return {
        "id": claims["sub"],
        "email": claims.get("email"),
        "name": claims.get("name"),
        "picture": claims.get("picture"),
    }
