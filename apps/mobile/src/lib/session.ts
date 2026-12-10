/**
 * Lekt session = HS256 JWT minted by the API after Google sign-in (apps/api/app/routers/auth.py).
 * The API ends the OAuth flow with a 302 to lekt://auth#token=<jwt> (or #error=<code>).
 * Pure helpers only (no React Native imports) so they run under node --test.
 */

export const AUTH_REDIRECT = "lekt://auth";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  picture: string | null;
  exp: number;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64UrlToUtf8(input: string): string {
  const s = input.replace(/-/g, "+").replace(/_/g, "/");
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of s) {
    if (ch === "=") break;
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error("bad base64");
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  // UTF-8 bytes → string without TextDecoder (not guaranteed on every Hermes build)
  return decodeURIComponent(bytes.map((b) => `%${b.toString(16).padStart(2, "0")}`).join(""));
}

export function decodeSessionClaims(token: string): SessionUser | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const c = JSON.parse(base64UrlToUtf8(parts[1])) as Record<string, unknown>;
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

export function isExpired(user: SessionUser, nowMs: number = Date.now()): boolean {
  return user.exp * 1000 <= nowMs;
}

/** null when the URL isn't the auth redirect at all. */
export function parseAuthRedirect(url: string): { token: string } | { error: string } | null {
  if (!url.startsWith(AUTH_REDIRECT)) return null;
  const rest = url.slice(AUTH_REDIRECT.length);
  if (rest && !/^[/?#]/.test(rest)) return null;
  const hash = url.includes("#") ? url.slice(url.indexOf("#") + 1) : "";
  const params = new Map<string, string>();
  for (const pair of hash.split("&")) {
    if (!pair) continue;
    const i = pair.indexOf("=");
    const k = decodeURIComponent(i < 0 ? pair : pair.slice(0, i));
    params.set(k, i < 0 ? "" : decodeURIComponent(pair.slice(i + 1).replace(/\+/g, " ")));
  }
  const token = params.get("token");
  if (token) return { token };
  return { error: params.get("error") || "missing_token" };
}
