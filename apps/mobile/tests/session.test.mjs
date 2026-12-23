import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  decodeSessionClaims,
  generateClientState,
  generatePkcePair,
  isExpired,
  isGuestToken,
  parseAuthRedirect,
} from "../src/lib/session.ts";

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims) => `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url(claims)}.sig`;
const future = Math.floor(Date.now() / 1000) + 3600;

test("reads the PKCE code and state from the API's lekt://auth#code=… redirect", () => {
  assert.deepEqual(
    parseAuthRedirect("lekt://auth#code=abc.def.ghi&state=st123"),
    { code: "abc.def.ghi", state: "st123" },
  );
  assert.deepEqual(
    parseAuthRedirect("lekt://auth#code=onlycode"),
    { code: "onlycode", state: null },
  );
});

test("reads the session token from legacy lekt://auth#token=… redirect", () => {
  const token = jwt({ sub: "u1", email: "a@b.c", name: "Ada", exp: future });
  assert.deepEqual(parseAuthRedirect(`lekt://auth#token=${token}&state=s1`), {
    token,
    state: "s1",
  });
});

test("surfaces the API's error fragment, and ignores unrelated URLs", () => {
  assert.deepEqual(parseAuthRedirect("lekt://auth#error=google_exchange_failed&state=s2"), {
    error: "google_exchange_failed",
    state: "s2",
  });
  assert.deepEqual(parseAuthRedirect("lekt://auth"), { error: "missing_code", state: null });
  assert.equal(parseAuthRedirect("lekt://paper/123"), null);
});

test("generatePkcePair produces RFC 7636 S256 verifier and matching challenge", () => {
  const { verifier, challenge } = generatePkcePair();
  assert.ok(verifier.length >= 43 && verifier.length <= 128);
  assert.match(verifier, /^[A-Za-z0-9_-]+$/);
  const expected = createHash("sha256").update(verifier, "ascii").digest("base64url");
  assert.equal(challenge, expected);

  const s1 = generateClientState();
  const s2 = generateClientState();
  assert.ok(s1.length >= 16);
  assert.notEqual(s1, s2);
});

test("decodes non-ASCII names (UTF-8 inside base64url) and detects guest tokens", () => {
  const user = decodeSessionClaims(jwt({ sub: "u1", email: "j@x.io", name: "Jéeva Ünïcode", exp: future }));
  assert.equal(user?.name, "Jéeva Ünïcode");
  assert.equal(user?.email, "j@x.io");

  const guest = jwt({ sub: "g1", typ: "guest", exp: future });
  assert.equal(isGuestToken(guest), true);
  assert.equal(isGuestToken(jwt({ sub: "u1", typ: "session", email: "a@b.c", exp: future })), false);
  assert.equal(isGuestToken("not-a-jwt"), false);
});

test("rejects malformed tokens and detects expiry", () => {
  assert.equal(decodeSessionClaims("not-a-jwt"), null);
  assert.equal(decodeSessionClaims(jwt({ email: "x" })), null);
  const old = decodeSessionClaims(jwt({ sub: "u", exp: 1000 }));
  assert.ok(old && isExpired(old));
});
