import base64
import hashlib
import hmac
import json
import time
from typing import Any
from uuid import UUID

from fastapi import Header, HTTPException, status

from app.config import settings

DEFAULT_DEV_USER_ID = UUID("00000000-0000-4000-8000-000000000001")


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def create_hs256_jwt(
    sub: str | UUID,
    secret: str,
    exp: int | None = None,
    extra_claims: dict[str, Any] | None = None,
) -> str:
    """Create a compact HS256 JWT token."""
    header = {"alg": "HS256", "typ": "JWT"}
    payload: dict[str, Any] = {"sub": str(sub)}
    if exp is not None:
        payload["exp"] = exp
    if extra_claims:
        payload.update(extra_claims)

    header_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    sig = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    sig_b64 = _b64url_encode(sig)
    return f"{header_b64}.{payload_b64}.{sig_b64}"


def decode_hs256_jwt(token: str, secret: str) -> dict[str, Any]:
    """Validate and decode an HS256 JWT token, raising ValueError on failure."""
    parts = token.split(".")
    if len(parts) != 3:
        raise ValueError("Invalid JWT format")

    header_b64, payload_b64, sig_b64 = parts
    try:
        header = json.loads(_b64url_decode(header_b64))
        payload = json.loads(_b64url_decode(payload_b64))
    except (ValueError, UnicodeDecodeError) as exc:
        raise ValueError("Malformed JWT encoding") from exc

    if not isinstance(header, dict) or header.get("alg") != "HS256":
        raise ValueError("Unsupported JWT algorithm")
    if not isinstance(payload, dict):
        raise ValueError("Invalid JWT payload")

    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = _b64url_encode(
        hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    )
    if not hmac.compare_digest(expected_sig, sig_b64):
        raise ValueError("Invalid JWT signature")

    exp = payload.get("exp")
    if exp is not None:
        if not isinstance(exp, (int, float)) or exp < time.time():
            raise ValueError("JWT has expired")

    return payload


def _extract_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    scheme, _, token = authorization.strip().partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        return None
    return token.strip()


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


async def get_current_user_id(
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_user_id: str | None = Header(default=None, alias="X-User-Id"),
) -> UUID:
    """Resolve the authenticated user UUID.

    - In dev mode (when ``settings.jwt_secret`` is unset), accepts optional
      ``X-User-Id`` or ``Authorization: Bearer ...`` headers and falls back to
      ``DEFAULT_DEV_USER_ID``.
    - When ``settings.jwt_secret`` is configured, validates an HS256 JWT and
      extracts its ``sub`` UUID claim, returning 401 on invalid tokens. A missing token
      maps to ``DEFAULT_DEV_USER_ID`` while ``settings.allow_anonymous`` is on (signing in is
      optional), else 401.
    """
    if settings.jwt_secret:
        token = _extract_bearer_token(authorization)
        if not token:
            if settings.allow_anonymous:
                return DEFAULT_DEV_USER_ID
            raise _unauthorized("Missing bearer token")
        try:
            payload = decode_hs256_jwt(token, settings.jwt_secret)
            sub = payload.get("sub")
            if not sub:
                raise ValueError("Missing sub claim")
            return UUID(str(sub))
        except ValueError as exc:
            raise _unauthorized(str(exc)) from exc

    # Dev mode
    if x_user_id:
        try:
            return UUID(x_user_id.strip())
        except ValueError as exc:
            raise _unauthorized("Invalid X-User-Id header") from exc

    token = _extract_bearer_token(authorization)
    if token:
        try:
            return UUID(token)
        except ValueError:
            pass
        parts = token.split(".")
        if len(parts) == 3:
            try:
                payload = json.loads(_b64url_decode(parts[1]))
                if isinstance(payload, dict) and payload.get("sub"):
                    return UUID(str(payload["sub"]))
            except (ValueError, UnicodeDecodeError):
                pass

    return DEFAULT_DEV_USER_ID
