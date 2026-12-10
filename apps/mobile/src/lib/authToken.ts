/** In-memory session token for API helpers (no imports: avoids a feedData ↔ auth cycle).
 *  src/lib/auth.tsx owns persistence and keeps this in sync. */
let token: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(next: string | null): void {
  token = next;
}

export function authHeaders(): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

/** Call when the API answered 401 to a request that carried our token. */
export function reportUnauthorized(): void {
  if (token) unauthorizedHandler?.();
}
