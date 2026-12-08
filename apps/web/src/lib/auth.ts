import { useEffect, useState } from "react";
import { getApiBaseUrl } from "./api";

/** Lekt session = HS256 JWT minted by the API after Google sign-in (see apps/api/app/routers/auth.py). */
const SESSION_KEY = "lekt-session";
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
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const c = JSON.parse(decodeURIComponent(escape(json))) as Record<string, unknown>;
    if (typeof c.sub !== "string" || typeof c.exp !== "number") return null;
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

export function setSessionToken(token: string): boolean {
  if (!decodeClaims(token)) return false;
  window.localStorage.setItem(SESSION_KEY, token);
  window.dispatchEvent(new Event(SESSION_EVENT));
  return true;
}

export function signOut(): void {
  window.localStorage.removeItem(SESSION_KEY);
  window.dispatchEvent(new Event(SESSION_EVENT));
}

/** Headers for user-scoped API calls; empty when signed out (the API treats that as anonymous). */
export function authHeaders(): Record<string, string> {
  const token = getSessionToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function googleSignInUrl(returnTo?: string): string {
  if (returnTo) {
    try {
      window.sessionStorage.setItem("lekt-auth-return", returnTo);
    } catch {
      /* ignore */
    }
  }
  const redirect = `${window.location.origin}/auth/callback`;
  return `${getApiBaseUrl()}/v1/auth/google/start?redirect_uri=${encodeURIComponent(redirect)}`;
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
