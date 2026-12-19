import test from "node:test";
import assert from "node:assert/strict";

import {
  STREAM_CACHE_PREFIX,
  STREAM_SESSION_TTL_MS,
  clearStreamSessionCache,
  readStreamSessionCache,
  writeStreamSessionCache,
} from "../src/lib/streamCache.ts";

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

const sampleItem = { paper: { id: "paper-1" } };

test("readStreamSessionCache ignores and evicts empty cached responses", () => {
  const key = `${STREAM_CACHE_PREFIX}all::relevance:`;
  const storage = makeMemoryStorage({
    [key]: JSON.stringify({ items: [], next_cursor: null, total: 0, savedAt: 1_000 }),
  });

  const hit = readStreamSessionCache(storage, key, 1_500);
  assert.equal(hit, null);
  assert.equal(storage.getItem(key), null);
});

test("writeStreamSessionCache refuses to persist empty responses and clears existing entry", () => {
  const key = `${STREAM_CACHE_PREFIX}all::relevance:`;
  const storage = makeMemoryStorage({
    [key]: JSON.stringify({ items: [sampleItem], next_cursor: null, total: 1, savedAt: 1_000 }),
  });

  writeStreamSessionCache(storage, key, { items: [], next_cursor: null, total: 0 }, 2_000);
  assert.equal(storage.getItem(key), null);
});

test("readStreamSessionCache marks entries fresh within TTL and stale afterwards", () => {
  const key = `${STREAM_CACHE_PREFIX}all::relevance:`;
  const storage = makeMemoryStorage();
  writeStreamSessionCache(
    storage,
    key,
    { items: [sampleItem], next_cursor: "c1", total: 17 },
    10_000,
  );

  const fresh = readStreamSessionCache(storage, key, 10_000 + STREAM_SESSION_TTL_MS - 1);
  assert.ok(fresh);
  assert.equal(fresh.isFresh, true);
  assert.equal(fresh.response.total, 17);
  assert.equal(fresh.response.items.length, 1);

  const stale = readStreamSessionCache(storage, key, 10_000 + STREAM_SESSION_TTL_MS);
  assert.ok(stale);
  assert.equal(stale.isFresh, false);
  assert.equal(stale.response.items.length, 1);
});

test("readStreamSessionCache treats legacy entries without savedAt as stale", () => {
  const key = `${STREAM_CACHE_PREFIX}all::relevance:`;
  const storage = makeMemoryStorage({
    [key]: JSON.stringify({ items: [sampleItem], next_cursor: null, total: 1 }),
  });

  const hit = readStreamSessionCache(storage, key, 50_000);
  assert.ok(hit);
  assert.equal(hit.isFresh, false);
});

test("clearStreamSessionCache removes matching keys only", () => {
  const k1 = `${STREAM_CACHE_PREFIX}all::relevance:`;
  const k2 = `${STREAM_CACHE_PREFIX}q1::newest:`;
  const other = "unrelated-key";
  const storage = makeMemoryStorage({
    [k1]: "1",
    [k2]: "2",
    [other]: "3",
  });

  clearStreamSessionCache(storage, "q1");
  assert.equal(storage.getItem(k1), "1");
  assert.equal(storage.getItem(k2), null);
  assert.equal(storage.getItem(other), "3");

  clearStreamSessionCache(storage);
  assert.equal(storage.getItem(k1), null);
  assert.equal(storage.getItem(other), "3");
});
