"""Google OAuth sign-in: API-side authorization-code flow that mints a Lekt session JWT.

start → Google consent → callback (code exchange, user upsert) → redirect to the client with
``#token=<lekt session jwt>``. One flow serves web (https callback) and Android (lekt://auth).
"""
import time
from typing import Any
from urllib.parse import parse_qs, urlparse
from uuid import UUID

import pytest
from httpx import AsyncClient

from app.auth import create_hs256_jwt, decode_hs256_jwt
from app.config import settings
from app.routers import auth as auth_router

SECRET = "test-session-secret"
WEB_CALLBACK = "https://lekt.jeeva.website/auth/callback"


@pytest.fixture(autouse=True)
def _google_config(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "jwt_secret", SECRET)
    monkeypatch.setattr(settings, "google_client_id", "cid.apps.googleusercontent.com")
    monkeypatch.setattr(settings, "google_client_secret", "csecret")
    monkeypatch.setattr(settings, "public_api_url", "https://api.test")


def _google_claims(nonce: str, **overrides: Any) -> dict[str, Any]:
    claims = {
        "iss": "https://accounts.google.com",
        "aud": "cid.apps.googleusercontent.com",
        "sub": "google-123",
        "email": "ada@example.com",
        "email_verified": True,
        "name": "Ada Lovelace",
        "picture": "https://lh3.googleusercontent.com/a/ada",
        "exp": int(time.time()) + 600,
        "nonce": nonce,
    }
    claims.update(overrides)
    return claims


async def _start(client: AsyncClient, redirect_uri: str = WEB_CALLBACK) -> dict[str, list[str]]:
    resp = await client.get("/v1/auth/google/start", params={"redirect_uri": redirect_uri})
    assert resp.status_code == 302, resp.text
    loc = urlparse(resp.headers["location"])
    assert loc.netloc == "accounts.google.com"
    return parse_qs(loc.query)


async def test_start_redirects_to_google_with_signed_state(client: AsyncClient) -> None:
    q = await _start(client)
    assert q["client_id"] == ["cid.apps.googleusercontent.com"]
    assert q["redirect_uri"] == ["https://api.test/v1/auth/google/callback"]
    assert q["response_type"] == ["code"]
    assert set(q["scope"][0].split()) == {"openid", "email", "profile"}
    state = decode_hs256_jwt(q["state"][0], SECRET)
    assert state["redirect_uri"] == WEB_CALLBACK
    assert state["nonce"] == q["nonce"][0]


async def test_start_rejects_unlisted_redirect(client: AsyncClient) -> None:
    resp = await client.get(
        "/v1/auth/google/start", params={"redirect_uri": "https://evil.example/steal"}
    )
    assert resp.status_code == 400


async def test_start_503_when_google_not_configured(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "google_client_id", None)
    resp = await client.get("/v1/auth/google/start", params={"redirect_uri": WEB_CALLBACK})
    assert resp.status_code == 503


async def test_callback_mints_session_and_redirects_with_token(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    q = await _start(client)
    nonce = q["nonce"][0]
    seen: dict[str, str] = {}

    async def fake_exchange(code: str, redirect_uri: str) -> dict[str, Any]:
        seen.update(code=code, redirect_uri=redirect_uri)
        return _google_claims(nonce)

    monkeypatch.setattr(auth_router, "exchange_code_for_claims", fake_exchange)
    resp = await client.get(
        "/v1/auth/google/callback", params={"code": "auth-code", "state": q["state"][0]}
    )

    assert resp.status_code == 302
    assert seen == {"code": "auth-code", "redirect_uri": "https://api.test/v1/auth/google/callback"}
    loc = urlparse(resp.headers["location"])
    assert f"{loc.scheme}://{loc.netloc}{loc.path}" == WEB_CALLBACK
    token = parse_qs(loc.fragment)["token"][0]  # fragment: never sent to servers / logs
    session = decode_hs256_jwt(token, SECRET)
    assert UUID(session["sub"])
    assert session["email"] == "ada@example.com"
    assert session["name"] == "Ada Lovelace"
    assert session["exp"] > time.time() + 7 * 86400

    me = await client.get("/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json() == {
        "id": session["sub"],
        "email": "ada@example.com",
        "name": "Ada Lovelace",
        "picture": "https://lh3.googleusercontent.com/a/ada",
    }


async def test_same_google_account_gets_same_user_id(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    subs = []
    for _ in range(2):
        q = await _start(client)
        nonce = q["nonce"][0]

        async def fake_exchange(code: str, redirect_uri: str, nonce: str = nonce) -> dict[str, Any]:
            return _google_claims(nonce)

        monkeypatch.setattr(auth_router, "exchange_code_for_claims", fake_exchange)
        resp = await client.get(
            "/v1/auth/google/callback", params={"code": "c", "state": q["state"][0]}
        )
        token = parse_qs(urlparse(resp.headers["location"]).fragment)["token"][0]
        subs.append(decode_hs256_jwt(token, SECRET)["sub"])
    assert subs[0] == subs[1]


def _pkce_pair() -> tuple[str, str]:
    import base64
    import hashlib
    import secrets

    verifier = secrets.token_urlsafe(48)
    challenge = (
        base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    )
    return verifier, challenge


async def test_app_scheme_requires_pkce(client: AsyncClient) -> None:
    resp = await client.get("/v1/auth/google/start", params={"redirect_uri": "lekt://auth"})
    assert resp.status_code == 400


async def test_mobile_deep_link_gets_one_time_code_not_token(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    verifier, challenge = _pkce_pair()
    resp = await client.get(
        "/v1/auth/google/start",
        params={"redirect_uri": "lekt://auth", "code_challenge": challenge, "client_state": "s1"},
    )
    q = parse_qs(urlparse(resp.headers["location"]).query)
    nonce = q["nonce"][0]

    async def fake_exchange(code: str, redirect_uri: str) -> dict[str, Any]:
        return _google_claims(nonce)

    monkeypatch.setattr(auth_router, "exchange_code_for_claims", fake_exchange)
    resp = await client.get("/v1/auth/google/callback", params={"code": "c", "state": q["state"][0]})
    loc = resp.headers["location"]
    assert loc.startswith("lekt://auth#")
    frag = parse_qs(urlparse(loc).fragment)
    assert "token" not in frag  # another app claiming lekt:// gets nothing usable
    assert frag["state"] == ["s1"]
    app_code = frag["code"][0]

    # The code is not a session...
    me = await client.get("/v1/auth/me", headers={"Authorization": f"Bearer {app_code}"})
    assert me.status_code == 401
    # ...and can't be exchanged without the verifier.
    wrong_verifier, _ = _pkce_pair()
    bad = await client.post(
        "/v1/auth/app/exchange", json={"code": app_code, "code_verifier": wrong_verifier}
    )
    assert bad.status_code == 400
    ok = await client.post("/v1/auth/app/exchange", json={"code": app_code, "code_verifier": verifier})
    assert ok.status_code == 200
    token = ok.json()["token"]
    session = decode_hs256_jwt(token, SECRET)
    assert session["typ"] == "session"
    assert session["email"] == "ada@example.com"
    me = await client.get("/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200


async def test_client_state_is_echoed_for_csrf_check(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    resp = await client.get(
        "/v1/auth/google/start", params={"redirect_uri": WEB_CALLBACK, "client_state": "abc123"}
    )
    q = parse_qs(urlparse(resp.headers["location"]).query)
    nonce = q["nonce"][0]

    async def fake_exchange(code: str, redirect_uri: str) -> dict[str, Any]:
        return _google_claims(nonce)

    monkeypatch.setattr(auth_router, "exchange_code_for_claims", fake_exchange)
    resp = await client.get("/v1/auth/google/callback", params={"code": "c", "state": q["state"][0]})
    frag = parse_qs(urlparse(resp.headers["location"]).fragment)
    assert frag["state"] == ["abc123"]
    assert "token" in frag


async def test_oauth_state_token_is_not_a_session(client: AsyncClient) -> None:
    q = await _start(client)
    state = q["state"][0]
    assert (await client.get("/v1/auth/me", headers={"Authorization": f"Bearer {state}"})).status_code == 401
    resp = await client.get("/v1/queries", headers={"Authorization": f"Bearer {state}"})
    assert resp.status_code == 401


async def test_session_token_cannot_be_used_as_oauth_state(client: AsyncClient) -> None:
    session_like = create_hs256_jwt(
        "x", SECRET, exp=int(time.time()) + 60,
        extra_claims={"typ": "session", "redirect_uri": WEB_CALLBACK, "nonce": "n"},
    )
    resp = await client.get("/v1/auth/google/callback", params={"code": "c", "state": session_like})
    assert resp.status_code == 400


@pytest.mark.parametrize(
    "override, reason",
    [
        ({"email_verified": False}, "email"),
        ({"aud": "someone-else"}, "audience"),
        ({"iss": "https://evil.example"}, "issuer"),
        ({"nonce": "replayed"}, "nonce"),
        ({"exp": int(time.time()) - 5}, "expired"),
    ],
)
async def test_callback_rejects_bad_google_identity(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch, override: dict[str, Any], reason: str
) -> None:
    q = await _start(client)
    nonce = q["nonce"][0]

    async def fake_exchange(code: str, redirect_uri: str) -> dict[str, Any]:
        return {**_google_claims(nonce), **override}

    monkeypatch.setattr(auth_router, "exchange_code_for_claims", fake_exchange)
    resp = await client.get("/v1/auth/google/callback", params={"code": "c", "state": q["state"][0]})
    assert resp.status_code == 302
    frag = parse_qs(urlparse(resp.headers["location"]).fragment)
    assert "token" not in frag
    assert frag["error"] == ["google_identity_rejected"]


async def test_callback_rejects_forged_or_expired_state(client: AsyncClient) -> None:
    forged = create_hs256_jwt("x", "wrong", extra_claims={"redirect_uri": WEB_CALLBACK, "nonce": "n"})
    resp = await client.get("/v1/auth/google/callback", params={"code": "c", "state": forged})
    assert resp.status_code == 400

    expired = create_hs256_jwt(
        "x", SECRET, exp=int(time.time()) - 1, extra_claims={"redirect_uri": WEB_CALLBACK, "nonce": "n"}
    )
    resp = await client.get("/v1/auth/google/callback", params={"code": "c", "state": expired})
    assert resp.status_code == 400


async def test_user_cancelled_consent_returns_error_to_client(client: AsyncClient) -> None:
    q = await _start(client)
    resp = await client.get(
        "/v1/auth/google/callback", params={"error": "access_denied", "state": q["state"][0]}
    )
    assert resp.status_code == 302
    assert resp.headers["location"] == f"{WEB_CALLBACK}#error=access_denied"


async def test_me_requires_a_session(client: AsyncClient) -> None:
    assert (await client.get("/v1/auth/me")).status_code == 401


async def test_signed_out_requests_stay_anonymous_when_jwt_enabled(client: AsyncClient) -> None:
    # Signing in is optional: reading works without a token.
    resp = await client.get("/v1/sync/delta")
    assert resp.status_code == 200
    bad = await client.get("/v1/sync/delta", headers={"Authorization": "Bearer not.a.jwt"})
    assert bad.status_code == 401  # a token that IS sent must be valid


async def test_tokenless_writes_are_refused_so_visitors_never_share_an_account(
    client: AsyncClient,
) -> None:
    resp = await client.post("/v1/queries", json={"title": "Mine", "query_text": "kv cache"})
    assert resp.status_code == 401
    resp = await client.post("/v1/collections", json={"name": "Mine"})
    assert resp.status_code == 401


async def test_guest_tokens_give_each_device_its_own_data(client: AsyncClient) -> None:
    a = (await client.post("/v1/auth/guest")).json()["token"]
    b = (await client.post("/v1/auth/guest")).json()["token"]
    assert decode_hs256_jwt(a, SECRET)["typ"] == "guest"
    ha, hb = {"Authorization": f"Bearer {a}"}, {"Authorization": f"Bearer {b}"}

    created = await client.post("/v1/queries", json={"title": "A", "query_text": "kv cache"}, headers=ha)
    assert created.status_code == 201
    assert [q["title"] for q in (await client.get("/v1/queries", headers=ha)).json()] == ["A"]
    assert (await client.get("/v1/queries", headers=hb)).json() == []
    assert (await client.get("/v1/queries")).json() == []  # tokenless sees nobody's streams
    # A guest is not signed in.
    assert (await client.get("/v1/auth/me", headers=ha)).status_code == 401


async def test_merge_guest_requires_session_and_guest_token(client: AsyncClient) -> None:
    guest = (await client.post("/v1/auth/guest")).json()["token"]
    # A guest can't merge into itself, and a missing session is refused.
    resp = await client.post("/v1/auth/merge-guest", json={"guest_token": guest})
    assert resp.status_code == 401
    session = create_hs256_jwt(
        "11111111-1111-4111-8111-111111111111", SECRET, exp=int(time.time()) + 60,
        extra_claims={"typ": "session", "email": "a@b.c"},
    )
    hs = {"Authorization": f"Bearer {session}"}
    bad = await client.post("/v1/auth/merge-guest", json={"guest_token": session}, headers=hs)
    assert bad.status_code == 400
    ok = await client.post("/v1/auth/merge-guest", json={"guest_token": guest}, headers=hs)
    assert ok.status_code == 200
