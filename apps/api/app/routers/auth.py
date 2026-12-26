"""Google sign-in. The API runs the OAuth authorization-code flow itself and mints a Lekt session
JWT (HS256, ``settings.jwt_secret``), so web and Android share one flow and no client holds a
Google secret:

    client → GET /v1/auth/google/start?redirect_uri=<allow-listed>&client_state=<random>
                 [&code_challenge=<S256 PKCE challenge>]   (required for the lekt:// app scheme)
           → Google consent
           → GET /v1/auth/google/callback?code&state   (code exchange, user upsert)
           → 302 <redirect_uri>#token=<session jwt>&state=<client_state>
             or, with a code_challenge: #code=<one-time app code>&state=<client_state>
             (fragment: never reaches servers/logs)

``client_state`` is a random value the client keeps (sessionStorage / memory) and checks when the
redirect comes back, so a sign-in link started by someone else is rejected (login CSRF). The app
scheme gets a 2-minute code instead of the session: any Android app can claim ``lekt://``, but only
the app holding the PKCE verifier can exchange the code at ``POST /v1/auth/app/exchange``.

Signed-out visitors get a per-device guest token (``POST /v1/auth/guest``) so their streams, saves
and likes are theirs alone; ``POST /v1/auth/merge-guest`` moves that data into the account on sign-in.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
import uuid
from typing import Any
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import (
    TOKEN_TYP_APP_CODE,
    TOKEN_TYP_GUEST,
    TOKEN_TYP_OAUTH_STATE,
    TOKEN_TYP_SESSION,
    _extract_bearer_token,
    create_hs256_jwt,
    decode_hs256_jwt,
)
from app.config import settings
from app.database import get_db
from app.db_common import ensure_user
from app.models import Collection, FeedQuery, User, UserInteraction
from app.services.sync_bus import sync_bus

router = APIRouter(prefix="/v1/auth", tags=["auth"])

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_ISSUERS = {"https://accounts.google.com", "accounts.google.com"}
STATE_TTL_S = 600
APP_CODE_TTL_S = 120
GUEST_TTL_S = 365 * 86400
APP_SCHEME = "lekt://"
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


def _pkce_s256(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def _mint_session(secret: str, user_id: uuid.UUID | str, claims: dict[str, Any]) -> str:
    return create_hs256_jwt(
        user_id,
        secret,
        exp=int(time.time()) + settings.session_ttl_days * 86400,
        extra_claims={
            "typ": TOKEN_TYP_SESSION,
            "email": claims["email"],
            "name": claims.get("name") or claims["email"],
            "picture": claims.get("picture"),
        },
    )


@router.get("/google/start")
async def google_start(
    redirect_uri: str = Query(...),
    client_state: str | None = Query(default=None, max_length=128),
    code_challenge: str | None = Query(default=None, min_length=43, max_length=128),
) -> RedirectResponse:
    client_id, _, secret = _require_config()
    if redirect_uri not in settings.auth_redirect_allowlist:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "redirect_uri is not allowed")
    if redirect_uri.startswith(APP_SCHEME) and not code_challenge:
        # Never hand a session token to a custom scheme another app could register.
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "code_challenge is required for the app")
    nonce = secrets.token_urlsafe(16)
    claims: dict[str, Any] = {
        "typ": TOKEN_TYP_OAUTH_STATE,
        "redirect_uri": redirect_uri,
        "nonce": nonce,
    }
    if client_state:
        claims["cs"] = client_state
    if code_challenge:
        claims["cc"] = code_challenge
    state = create_hs256_jwt(
        "oauth-state",
        secret,
        exp=int(time.time()) + STATE_TTL_S,
        extra_claims=claims,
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
        if st.get("typ") != TOKEN_TYP_OAUTH_STATE:
            raise ValueError("not a sign-in state")
        redirect_uri, nonce = st["redirect_uri"], st["nonce"]
    except (ValueError, KeyError) as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid or expired sign-in state") from exc
    if redirect_uri not in settings.auth_redirect_allowlist:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "redirect_uri is not allowed")
    echo = {"state": st["cs"]} if st.get("cs") else {}

    if error or not code:
        return _redirect_with(redirect_uri, error=error or "missing_code", **echo)
    try:
        claims = await exchange_code_for_claims(code, _callback_url())
    except (httpx.HTTPError, KeyError, IndexError, ValueError):
        return _redirect_with(redirect_uri, error="google_exchange_failed", **echo)
    if not _valid_identity(claims, nonce):
        return _redirect_with(redirect_uri, error="google_identity_rejected", **echo)

    user_id = await _upsert_user(db, claims)
    if st.get("cc"):
        app_code = create_hs256_jwt(
            user_id,
            secret,
            exp=int(time.time()) + APP_CODE_TTL_S,
            extra_claims={
                "typ": TOKEN_TYP_APP_CODE,
                "jti": uuid.uuid4().hex,
                "cc": st["cc"],
                "email": claims["email"],
                "name": claims.get("name") or claims["email"],
                "picture": claims.get("picture"),
            },
        )
        return _redirect_with(redirect_uri, code=app_code, **echo)
    return _redirect_with(redirect_uri, token=_mint_session(secret, user_id, claims), **echo)


class AppCodeExchange(BaseModel):
    code: str = Field(min_length=1, max_length=4096)
    code_verifier: str = Field(min_length=43, max_length=128)


# Fallback single-use jti replay set (bounded by TTL) when Redis isn't configured.
_used_app_codes: dict[str, float] = {}


async def _claim_app_code_jti(jti: str, ttl_s: int = APP_CODE_TTL_S) -> bool:
    """Return True if ``jti`` was unused and is now claimed; False on replay."""
    from app.services import upstash

    client = upstash.get_redis()
    if client is not None and client.available:
        res = await client.command("SET", f"lekt:app_code:{jti}", "1", "NX", "EX", str(ttl_s))
        if res is not None:
            return res == "OK"
    now = time.time()
    expired = [k for k, exp in _used_app_codes.items() if exp <= now]
    for k in expired:
        _used_app_codes.pop(k, None)
    if jti in _used_app_codes:
        return False
    _used_app_codes[jti] = now + ttl_s
    return True


@router.post("/app/exchange")
async def exchange_app_code(payload: AppCodeExchange) -> dict[str, str]:
    """Swap the one-time code from the ``lekt://auth`` redirect for a session (PKCE, RFC 7636)."""
    _, _, secret = _require_config()
    try:
        claims = decode_hs256_jwt(payload.code, secret)
        if claims.get("typ") != TOKEN_TYP_APP_CODE:
            raise ValueError("not an app code")
        challenge = str(claims["cc"])
        jti = claims.get("jti")
    except (ValueError, KeyError) as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid or expired code") from exc
    if not hmac.compare_digest(_pkce_s256(payload.code_verifier), challenge):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "code_verifier does not match")
    if jti and not await _claim_app_code_jti(str(jti)):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Code has already been used")
    return {"token": _mint_session(secret, claims["sub"], claims)}


@router.post("/guest")
async def create_guest() -> dict[str, str]:
    """A fresh per-device identity for a signed-out visitor (no users row until its first write)."""
    if not settings.jwt_secret:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Guest accounts need JWT_SECRET")
    token = create_hs256_jwt(
        uuid.uuid4(),
        settings.jwt_secret,
        exp=int(time.time()) + GUEST_TTL_S,
        extra_claims={"typ": TOKEN_TYP_GUEST},
    )
    return {"token": token}


def _session_claims(authorization: str | None) -> dict[str, Any]:
    token = _extract_bearer_token(authorization)
    if not token or not settings.jwt_secret:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in")
    try:
        claims = decode_hs256_jwt(token, settings.jwt_secret)
    except ValueError as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, str(exc)) from exc
    if claims.get("typ") not in (None, TOKEN_TYP_SESSION):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in")
    return claims


class GuestMerge(BaseModel):
    guest_token: str = Field(min_length=1, max_length=4096)
    device_id: str | None = Field(default=None, max_length=128)


@router.post("/merge-guest")
async def merge_guest(
    payload: GuestMerge,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: AsyncSession | None = Depends(get_db),
) -> dict[str, int]:
    """Move a guest's streams, collections and interactions into the signed-in account."""
    claims = _session_claims(authorization)
    user_id = uuid.UUID(str(claims["sub"]))
    try:
        guest = decode_hs256_jwt(payload.guest_token, settings.jwt_secret or "")
        if guest.get("typ") != TOKEN_TYP_GUEST:
            raise ValueError("not a guest token")
        guest_id = uuid.UUID(str(guest["sub"]))
    except (ValueError, KeyError) as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid guest token") from exc
    if db is None or guest_id == user_id:
        return {"moved": 0}
    moved = 0
    try:
        await ensure_user(db, user_id)
        for model in (FeedQuery, Collection, UserInteraction):
            res = await db.execute(
                update(model).where(model.user_id == guest_id).values(user_id=user_id)
            )
            moved += res.rowcount or 0
        from sqlalchemy import delete as sa_delete
        from app.models import User

        await db.execute(sa_delete(User).where(User.id == guest_id))
        await db.commit()
    except SQLAlchemyError:
        await db.rollback()
        raise
    if moved:
        await sync_bus.publish(user_id=user_id, source_device_id=payload.device_id)
    return {"moved": moved}


@router.get("/me")
async def me(authorization: str | None = Header(default=None, alias="Authorization")) -> dict[str, Any]:
    claims = _session_claims(authorization)
    return {
        "id": claims["sub"],
        "email": claims.get("email"),
        "name": claims.get("name"),
        "picture": claims.get("picture"),
    }
