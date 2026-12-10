import test from "node:test";
import assert from "node:assert/strict";
import { decodeSessionClaims, parseAuthRedirect, isExpired } from "../src/lib/session.ts";

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url(claims)}.sig`;
const future = Math.floor(Date.now() / 1000) + 3600;

test("reads the session token from the API's lekt://auth#token=… redirect", () => {
  const token = jwt({ sub: "u1", email: "a@b.c", name: "Ada", exp: future });
  assert.deepEqual(parseAuthRedirect(`lekt://auth#token=${token}`), { token });
});

test("surfaces the API's error fragment, and ignores unrelated URLs", () => {
  assert.deepEqual(parseAuthRedirect("lekt://auth#error=google_exchange_failed"), { error: "google_exchange_failed" });
  assert.deepEqual(parseAuthRedirect("lekt://auth"), { error: "missing_token" });
  assert.equal(parseAuthRedirect("lekt://paper/123"), null);
});

test("decodes non-ASCII names (UTF-8 inside base64url)", () => {
  const user = decodeSessionClaims(jwt({ sub: "u1", email: "j@x.io", name: "Jéeva Ünïcode", exp: future }));
  assert.equal(user?.name, "Jéeva Ünïcode");
  assert.equal(user?.email, "j@x.io");
});

test("rejects malformed tokens and detects expiry", () => {
  assert.equal(decodeSessionClaims("not-a-jwt"), null);
  assert.equal(decodeSessionClaims(jwt({ email: "x" })), null);
  const old = decodeSessionClaims(jwt({ sub: "u", exp: 1000 }));
  assert.ok(old && isExpired(old));
});
