/**
 * Google sign-in + per-device guest tokens for the app (apps/api/app/routers/auth.py).
 *
 *   1. Signed-out devices mint a guest token via POST /v1/auth/guest so streams, saves, likes and
 *      interaction batches carry a valid Bearer token instead of returning 401.
 *   2. Google sign-in uses PKCE (S256): open /v1/auth/google/start?redirect_uri=lekt://auth
 *      &client_state=...&code_challenge=..., receive lekt://auth#code=...&state=..., exchange at
 *      POST /v1/auth/app/exchange, and merge any guest data via POST /v1/auth/merge-guest.
 */
import { useEffect, useState } from "react";
import * as WebBrowser from "expo-web-browser";
import { DEFAULT_API_URL } from "./feedData";
import { setAuthToken, setUnauthorizedHandler } from "./authToken";
import { kvGet, kvSet } from "./kv";
import {
  AUTH_REDIRECT,
  decodeSessionClaims,
  generateClientState,
  generatePkcePair,
  isExpired,
  isGuestToken,
  parseAuthRedirect,
  type SessionUser,
} from "./session";

export type { SessionUser };

WebBrowser.maybeCompleteAuthSession();

const TOKEN_KEY = "session:token";
const GUEST_TOKEN_KEY = "session:guest_token";
const PENDING_PKCE_KEY = "session:pending_pkce";

interface PendingPkce {
  verifier: string;
  state: string;
}

let sessionToken: string | null = null;
let guestToken: string | null = null;
let loaded = false;
let loadPromise: Promise<void> | null = null;
let guestMintPromise: Promise<string | null> | null = null;
const listeners = new Set<() => void>();

function apiBase(): string {
  return DEFAULT_API_URL.replace(/\/$/, "");
}

function emit() {
  for (const l of listeners) l();
}

function syncActiveToken() {
  setAuthToken(sessionToken ?? guestToken);
}

async function mintGuestToken(): Promise<string | null> {
  if (guestMintPromise) return guestMintPromise;
  guestMintPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch(`${apiBase()}/v1/auth/guest`, {
          method: "POST",
          signal: controller.signal,
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { token?: string };
        if (typeof data.token !== "string" || !data.token) return null;
        guestToken = data.token;
        await kvSet(GUEST_TOKEN_KEY, guestToken);
        syncActiveToken();
        return guestToken;
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return null;
    } finally {
      guestMintPromise = null;
    }
  })();
  return guestMintPromise;
}

export async function ensureGuestToken(): Promise<string | null> {
  if (sessionToken) return null;
  if (guestToken) {
    const claims = decodeSessionClaims(guestToken);
    if (claims && !isExpired(claims)) {
      syncActiveToken();
      return guestToken;
    }
    guestToken = null;
    await kvSet(GUEST_TOKEN_KEY, null);
  }
  return mintGuestToken();
}

export function loadSession(): Promise<void> {
  if (loaded) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    const [storedSession, storedGuest] = await Promise.all([
      kvGet<string | null>(TOKEN_KEY, null),
      kvGet<string | null>(GUEST_TOKEN_KEY, null),
    ]);
    const user = storedSession ? decodeSessionClaims(storedSession) : null;
    sessionToken = user && !isExpired(user) && !isGuestToken(storedSession!) ? storedSession : null;

    const guestClaims = storedGuest ? decodeSessionClaims(storedGuest) : null;
    guestToken =
      guestClaims && !isExpired(guestClaims) && isGuestToken(storedGuest!)
        ? storedGuest
        : null;

    syncActiveToken();
    if (sessionToken && guestToken) {
      // Retry a guest merge that may have failed offline during sign-in.
      void mergeGuestIntoAccount(sessionToken, guestToken);
    } else if (!sessionToken && !guestToken) {
      await mintGuestToken();
    }
    loaded = true;
    emit();
  })();
  return loadPromise;
}

export async function setSession(next: string | null): Promise<boolean> {
  if (next) {
    const user = decodeSessionClaims(next);
    if (!user || isExpired(user) || isGuestToken(next)) return false;
  }
  sessionToken = next;
  syncActiveToken();
  loaded = true;
  await kvSet(TOKEN_KEY, next);
  if (!next) {
    void ensureGuestToken();
  }
  emit();
  return true;
}

export function getSessionUser(): SessionUser | null {
  const user = sessionToken ? decodeSessionClaims(sessionToken) : null;
  return user && !isExpired(user) ? user : null;
}

// Drop whichever token the API rejected so the app recovers without getting stuck in a 401 loop.
setUnauthorizedHandler(() => {
  if (sessionToken) {
    void setSession(null);
  } else if (guestToken) {
    guestToken = null;
    syncActiveToken();
    void kvSet(GUEST_TOKEN_KEY, null);
    void mintGuestToken();
  }
});

async function exchangeAppCode(code: string, verifier: string): Promise<string | null> {
  try {
    const res = await fetch(`${apiBase()}/v1/auth/app/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, code_verifier: verifier }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { token?: string };
    return typeof data.token === "string" && data.token ? data.token : null;
  } catch {
    return null;
  }
}

async function mergeGuestIntoAccount(newSessionToken: string, oldGuestToken: string): Promise<void> {
  try {
    const res = await fetch(`${apiBase()}/v1/auth/merge-guest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${newSessionToken}`,
      },
      body: JSON.stringify({ guest_token: oldGuestToken }),
    });
    if (res.ok) {
      guestToken = null;
      await kvSet(GUEST_TOKEN_KEY, null);
    }
  } catch {
    // Non-fatal: keep guest token so it isn't lost if offline.
  }
}

export type SignInResult = { ok: true; user: SessionUser } | { ok: false; error: string };

export async function signInWithGoogle(): Promise<SignInResult> {
  const { verifier, challenge } = generatePkcePair();
  const state = generateClientState();
  await kvSet<PendingPkce>(PENDING_PKCE_KEY, { verifier, state });

  const qs = new URLSearchParams({
    redirect_uri: AUTH_REDIRECT,
    client_state: state,
    code_challenge: challenge,
  });
  const start = `${apiBase()}/v1/auth/google/start?${qs.toString()}`;

  let result: WebBrowser.WebBrowserAuthSessionResult;
  try {
    result = await WebBrowser.openAuthSessionAsync(start, AUTH_REDIRECT);
  } catch {
    await kvSet<PendingPkce | null>(PENDING_PKCE_KEY, null);
    return { ok: false, error: "browser_unavailable" };
  }
  if (result.type !== "success") {
    // The redirect may have been delivered to the app router instead (app/auth.tsx handles it).
    const user = getSessionUser();
    return user ? { ok: true, user } : { ok: false, error: result.type };
  }
  return completeSignIn(result.url);
}

let inflightComplete: Promise<SignInResult> | null = null;

export async function completeSignIn(url: string): Promise<SignInResult> {
  if (inflightComplete) return inflightComplete;
  inflightComplete = (async (): Promise<SignInResult> => {
    const parsed = parseAuthRedirect(url);
    if (!parsed) return { ok: false, error: "unexpected_redirect" };

    const pending = await kvGet<PendingPkce | null>(PENDING_PKCE_KEY, null);
    await kvSet<PendingPkce | null>(PENDING_PKCE_KEY, null);

    if (!pending?.state || !parsed.state || parsed.state !== pending.state) {
      return { ok: false, error: "state_mismatch" };
    }
    if ("error" in parsed) return { ok: false, error: parsed.error };

    // Mobile only accepts RFC 7636 PKCE code exchange (never legacy #token= redirects).
    if (!("code" in parsed)) return { ok: false, error: "unexpected_redirect" };
    if (!pending.verifier) return { ok: false, error: "missing_pkce_verifier" };
    const nextToken = await exchangeAppCode(parsed.code, pending.verifier);
    if (!nextToken) return { ok: false, error: "code_exchange_failed" };

    const oldGuest = guestToken;
    if (!(await setSession(nextToken))) return { ok: false, error: "invalid_token" };
    if (oldGuest) {
      await mergeGuestIntoAccount(nextToken, oldGuest);
    }
    const user = getSessionUser();
    return user ? { ok: true, user } : { ok: false, error: "invalid_token" };
  })().finally(() => {
    inflightComplete = null;
  });
  return inflightComplete;
}

export function signOut(): Promise<boolean> {
  return setSession(null);
}

export function useSession(): { user: SessionUser | null; loaded: boolean } {
  const [, setTick] = useState(0);
  useEffect(() => {
    const l = () => setTick((t) => t + 1);
    listeners.add(l);
    void loadSession();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return { user: getSessionUser(), loaded };
}
