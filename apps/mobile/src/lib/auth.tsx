/**
 * Google sign-in for the app. Same flow as the web (apps/api/app/routers/auth.py): open the API's
 * /v1/auth/google/start in a browser tab, the API returns lekt://auth#token=<session jwt>.
 * The token lives in kv (SQLite) and is mirrored in memory so API helpers can read it synchronously.
 */
import { useEffect, useState } from "react";
import * as WebBrowser from "expo-web-browser";
import { DEFAULT_API_URL } from "./feedData";
import { setAuthToken, setUnauthorizedHandler } from "./authToken";
import { kvGet, kvSet } from "./kv";
import { AUTH_REDIRECT, decodeSessionClaims, isExpired, parseAuthRedirect, type SessionUser } from "./session";

export type { SessionUser };

WebBrowser.maybeCompleteAuthSession();

const TOKEN_KEY = "session:token";
let token: string | null = null;
let loaded = false;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

export async function loadSession(): Promise<void> {
  if (loaded) return;
  const stored = await kvGet<string | null>(TOKEN_KEY, null);
  const user = stored ? decodeSessionClaims(stored) : null;
  token = user && !isExpired(user) ? stored : null;
  setAuthToken(token);
  loaded = true;
  emit();
}

export async function setSession(next: string | null): Promise<boolean> {
  if (next) {
    const user = decodeSessionClaims(next);
    if (!user || isExpired(user)) return false;
  }
  token = next;
  setAuthToken(next);
  loaded = true;
  await kvSet(TOKEN_KEY, next);
  emit();
  return true;
}

export function getSessionUser(): SessionUser | null {
  const user = token ? decodeSessionClaims(token) : null;
  return user && !isExpired(user) ? user : null;
}

// The API rejected our token (expired / rotated secret): drop it so the app keeps working signed out.
setUnauthorizedHandler(() => {
  if (token) void setSession(null);
});

export type SignInResult = { ok: true; user: SessionUser } | { ok: false; error: string };

export async function signInWithGoogle(): Promise<SignInResult> {
  const start = `${DEFAULT_API_URL.replace(/\/$/, "")}/v1/auth/google/start?redirect_uri=${encodeURIComponent(AUTH_REDIRECT)}`;
  let result: WebBrowser.WebBrowserAuthSessionResult;
  try {
    result = await WebBrowser.openAuthSessionAsync(start, AUTH_REDIRECT);
  } catch {
    return { ok: false, error: "browser_unavailable" };
  }
  if (result.type !== "success") {
    // The redirect may have been delivered to the app router instead (app/auth.tsx handles it).
    const user = getSessionUser();
    return user ? { ok: true, user } : { ok: false, error: result.type };
  }
  return completeSignIn(result.url);
}

export async function completeSignIn(url: string): Promise<SignInResult> {
  const parsed = parseAuthRedirect(url);
  if (!parsed) return { ok: false, error: "unexpected_redirect" };
  if ("error" in parsed) return { ok: false, error: parsed.error };
  if (!(await setSession(parsed.token))) return { ok: false, error: "invalid_token" };
  const user = getSessionUser();
  return user ? { ok: true, user } : { ok: false, error: "invalid_token" };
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
