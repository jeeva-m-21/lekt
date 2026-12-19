import type { StreamFeedResponse } from "@lekt/shared";

export const STREAM_CACHE_PREFIX = "lekt-stream-cache:";
export const STREAM_SESSION_TTL_MS = 60_000;

export interface CachedStreamEntry extends StreamFeedResponse {
  savedAt?: number;
}

export interface StreamCacheHit {
  response: StreamFeedResponse;
  isFresh: boolean;
}

export type StorageLike = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

/**
 * Read a cached stream snapshot from sessionStorage.
 * Empty snapshots are evicted rather than returned so a transient 0-card feed
 * never sticks across reloads, and entries older than STREAM_SESSION_TTL_MS
 * trigger background revalidation.
 */
export function readStreamSessionCache(
  storage: StorageLike | null | undefined,
  key: string,
  now = Date.now(),
): StreamCacheHit | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedStreamEntry> | null;
    if (
      !parsed ||
      !Array.isArray(parsed.items) ||
      parsed.items.length === 0 ||
      typeof parsed.total !== "number"
    ) {
      storage.removeItem(key);
      return null;
    }
    const isFresh =
      typeof parsed.savedAt === "number" &&
      now >= parsed.savedAt &&
      now - parsed.savedAt < STREAM_SESSION_TTL_MS;
    return {
      response: {
        items: parsed.items,
        next_cursor: parsed.next_cursor ?? null,
        total: parsed.total,
      },
      isFresh,
    };
  } catch {
    return null;
  }
}

/**
 * Persist a non-empty stream snapshot to sessionStorage with a freshness timestamp.
 * Empty responses remove any cached entry so subsequent visits refetch live data.
 */
export function writeStreamSessionCache(
  storage: StorageLike | null | undefined,
  key: string,
  res: StreamFeedResponse,
  now = Date.now(),
): void {
  if (!storage) return;
  try {
    if (!Array.isArray(res.items) || res.items.length === 0) {
      storage.removeItem(key);
      return;
    }
    const payload: CachedStreamEntry = {
      items: res.items,
      next_cursor: res.next_cursor ?? null,
      total: res.total,
      savedAt: now,
    };
    storage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private-browsing errors
  }
}

/**
 * Clear cached stream snapshots for one streamId or across all streams.
 */
export function clearStreamSessionCache(
  storage: StorageLike | null | undefined,
  streamId?: string,
): void {
  if (!storage) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key || !key.startsWith(STREAM_CACHE_PREFIX)) continue;
      if (!streamId || key.startsWith(`${STREAM_CACHE_PREFIX}${streamId}:`)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      storage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}
