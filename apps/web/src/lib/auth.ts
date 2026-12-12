import { useEffect, useState } from "react";
import { getApiBaseUrl } from "./api";

/** Lekt session = HS256 JWT minted by the API after Google sign-in (see apps/api/app/routers/auth.py).
 * Signed out, the browser holds a per-device guest token instead, so its streams and saves are its
 * own (without one every signed-out visitor shared a single account). */
const SESSION_KEY = "lekt-session";
const GUEST_KEY = "lekt-guest";
const AUTH_STATE_KEY = "lekt-auth-state";
const SESSION_EVENT = "lekt-session-change";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  picture: string | null;
  exp: number;
}

function decodeClaims(token: string): SessionUser | null {
  try {
    const payload = token.split(".")[1];
    const binary = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    const c = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    if (typeof c.sub !== "string" || typeof c.exp !== "number") return null;
    if (c.typ !== undefined && c.typ !== "session") return null; // a guest is not signed in
    return {
      id: c.sub,
      email: String(c.email ?? ""),
      name: String(c.name ?? c.email ?? ""),
      picture: typeof c.picture === "string" ? c.picture : null,
      exp: c.exp,
    };
  } catch {
    return null;
  }
}

export function getSessionToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const token = window.localStorage.getItem(SESSION_KEY);
    if (!token) return null;
    const user = decodeClaims(token);
    if (!user || user.exp * 1000 <= Date.now()) {
      window.localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function getSessionUser(): SessionUser | null {
  const token = getSessionToken();
  return token ? decodeClaims(token) : null;
}

function guestExpired(token: string): boolean {
  try {
    const binary = atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"));
    const exp = (JSON.parse(binary) as { exp?: unknown }).exp;
    return typeof exp !== "number" || exp * 1000 <= Date.now();
  } catch {
    return true;
  }
}

function getGuestToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const token = window.localStorage.getItem(GUEST_KEY);
    if (!token || guestExpired(token)) return null;
    return token;
  } catch {
    return null;
  }
}

let guestRequest: Promise<string | null> | null = null;

/** Make sure a signed-out browser has its own guest identity before it saves anything. Resolves to
 * null when the API can't mint one (dev without JWT_SECRET, offline): calls then go out tokenless. */
export function ensureGuestToken(): Promise<string | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (getSessionToken()) return Promise.resolve(null);
  const existing = getGuestToken();
  if (existing) return Promise.resolve(existing);
  guestRequest ??= fetch(`${getApiBaseUrl()}/v1/auth/guest`, { method: "POST" })
    .then(async (res) => {
      if (!res.ok) return null;
      const token = ((await res.json()) as { token?: unknown }).token;
      if (typeof token !== "string") return null;
      window.localStorage.setItem(GUEST_KEY, token);
      return token;
    })
    .catch(() => null)
    .finally(() => {
      guestRequest = null;
    });
  return guestRequest;
}

export function setSessionToken(token: string): boolean {
  if (!decodeClaims(token)) return false;
  window.localStorage.setItem(SESSION_KEY, token);
  window.dispatchEvent(new Event(SESSION_EVENT));
  return true;
}

/** After sign-in: move what this browser saved as a guest into the account, then forget the guest. */
export async function mergeGuestIntoSession(deviceId: string): Promise<void> {
  const guest = getGuestToken();
  const session = getSessionToken();
  if (!guest || !session) return;
  try {
    const res = await fetch(`${getApiBaseUrl()}/v1/auth/merge-guest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session}` },
      body: JSON.stringify({ guest_token: guest, device_id: deviceId }),
    });
    if (res.ok || res.status === 400) window.localStorage.removeItem(GUEST_KEY);
  } catch {
    /* keep the guest token; the next sign-in retries */
  }
}

export function signOut(): void {
  window.localStorage.removeItem(SESSION_KEY);
  window.dispatchEvent(new Event(SESSION_EVENT));
}

/** Headers for user-scoped API calls: the session, else this device's guest token, else nothing
 * (the API then serves public reads only). */
export function authHeaders(): Record<string, string> {
  const token = getSessionToken() ?? getGuestToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function randomState(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function googleSignInUrl(returnTo?: string): string {
  // client_state ties the sign-in to this tab: the callback rejects a redirect it didn't start
  // (login CSRF: someone else's sign-in link would otherwise sign you into their account).
  const state = randomState();
  try {
    window.sessionStorage.setItem(AUTH_STATE_KEY, state);
    if (returnTo) window.sessionStorage.setItem("lekt-auth-return", returnTo);
  } catch {
    /* ignore */
  }
  const redirect = `${window.location.origin}/auth/callback`;
  const params = new URLSearchParams({ redirect_uri: redirect, client_state: state });
  return `${getApiBaseUrl()}/v1/auth/google/start?${params.toString()}`;
}

/** True when the callback's state is the one this tab sent (consumed: one use). */
export function consumeAuthState(returned: string | null): boolean {
  try {
    const expected = window.sessionStorage.getItem(AUTH_STATE_KEY);
    window.sessionStorage.removeItem(AUTH_STATE_KEY);
    return Boolean(expected) && expected === returned;
  } catch {
    return false;
  }
}

export function useSession(): SessionUser | null {
  const [user, setUser] = useState<SessionUser | null>(null);
  useEffect(() => {
    const sync = () => setUser(getSessionUser());
    sync();
    window.addEventListener(SESSION_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SESSION_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return user;
}
