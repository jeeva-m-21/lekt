import type { FeedItem, InteractionEvent } from "@lekt/shared";

interface SQLiteStatementResult<T> {
  getAllAsync?: <R = T>() => Promise<R[]>;
}

interface SQLiteDatabaseLike {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: unknown[]): Promise<unknown>;
  getAllAsync<T>(sql: string, ...params: unknown[]): Promise<T[]>;
}

interface BookmarkedCardRow {
  paper_id: string;
  feed_item_json: string;
  cached_at: string;
}

interface OutboxRow {
  id: string;
  paper_id: string;
  feed_query_id: string | null;
  interaction_type: string;
  dwell_ms: number | null;
  client_ts: string;
}

export interface FlushOutboxResult {
  flushed: number;
  remaining: number;
}

const DEFAULT_MOBILE_DEVICE_ID = "lekt-mobile-device";

// In-memory fallback when expo-sqlite native runtime is unavailable (e.g. web/tests)
const memoryBookmarkedCards = new Map<string, { item: FeedItem; cachedAt: string }>();
const memoryOutbox = new Map<string, InteractionEvent>();

let dbInstance: SQLiteDatabaseLike | null = null;
let initPromise: Promise<SQLiteDatabaseLike | null> | null = null;

export function generateEventId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function getDatabase(): Promise<SQLiteDatabaseLike | null> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      // Dynamic require so TypeScript & non-native environments work cleanly
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const sqlite = require("expo-sqlite") as {
        openDatabaseSync?: (name: string) => SQLiteDatabaseLike & SQLiteStatementResult<unknown>;
      };
      if (typeof sqlite?.openDatabaseSync !== "function") {
        return null;
      }
      const db = sqlite.openDatabaseSync("lekt_offline.db");
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS bookmarked_cards (
          paper_id TEXT PRIMARY KEY NOT NULL,
          feed_item_json TEXT NOT NULL,
          cached_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS interaction_outbox (
          id TEXT PRIMARY KEY NOT NULL,
          paper_id TEXT NOT NULL,
          feed_query_id TEXT,
          interaction_type TEXT NOT NULL,
          dwell_ms INTEGER,
          client_ts TEXT NOT NULL
        );
      `);
      dbInstance = db;
      return db;
    } catch {
      return null;
    }
  })();

  return initPromise;
}

export async function initOfflineStore(): Promise<void> {
  await getDatabase();
}

export async function cacheBookmarkedCard(item: FeedItem): Promise<void> {
  const cachedAt = new Date().toISOString();
  const normalized: FeedItem = {
    ...item,
    user_state: {
      ...item.user_state,
      bookmarked: true,
    },
  };
  memoryBookmarkedCards.set(item.paper.id, { item: normalized, cachedAt });

  const db = await getDatabase();
  if (!db) return;

  await db.runAsync(
    `INSERT OR REPLACE INTO bookmarked_cards (paper_id, feed_item_json, cached_at) VALUES (?, ?, ?)`,
    item.paper.id,
    JSON.stringify(normalized),
    cachedAt
  );
}

export async function removeBookmarkedCard(paperId: string): Promise<void> {
  memoryBookmarkedCards.delete(paperId);

  const db = await getDatabase();
  if (!db) return;

  await db.runAsync(`DELETE FROM bookmarked_cards WHERE paper_id = ?`, paperId);
}

export async function getBookmarkedCards(): Promise<FeedItem[]> {
  const db = await getDatabase();
  if (!db) {
    return Array.from(memoryBookmarkedCards.values())
      .sort((a, b) => b.cachedAt.localeCompare(a.cachedAt))
      .map((entry) => entry.item);
  }

  const rows = await db.getAllAsync<BookmarkedCardRow>(
    `SELECT paper_id, feed_item_json, cached_at FROM bookmarked_cards ORDER BY cached_at DESC`
  );
  const items: FeedItem[] = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.feed_item_json) as FeedItem;
      items.push(parsed);
    } catch {
      // Skip malformed cached row
    }
  }
  return items;
}

export async function enqueueInteraction(event: InteractionEvent): Promise<void> {
  memoryOutbox.set(event.id, event);

  const db = await getDatabase();
  if (!db) return;

  await db.runAsync(
    `INSERT OR IGNORE INTO interaction_outbox (id, paper_id, feed_query_id, interaction_type, dwell_ms, client_ts) VALUES (?, ?, ?, ?, ?, ?)`,
    event.id,
    event.paper_id,
    event.feed_query_id ?? null,
    event.interaction_type,
    event.dwell_ms ?? null,
    event.client_ts
  );
}

export async function getOutboxEvents(): Promise<InteractionEvent[]> {
  const db = await getDatabase();
  if (!db) {
    return Array.from(memoryOutbox.values()).sort((a, b) =>
      a.client_ts.localeCompare(b.client_ts)
    );
  }

  const rows = await db.getAllAsync<OutboxRow>(
    `SELECT id, paper_id, feed_query_id, interaction_type, dwell_ms, client_ts FROM interaction_outbox ORDER BY client_ts ASC`
  );
  return rows.map((row) => ({
    id: row.id,
    paper_id: row.paper_id,
    feed_query_id: row.feed_query_id,
    interaction_type: row.interaction_type as InteractionEvent["interaction_type"],
    dwell_ms: row.dwell_ms,
    client_ts: row.client_ts,
  }));
}

export async function getOutboxCount(): Promise<number> {
  const events = await getOutboxEvents();
  return events.length;
}

export async function flushOutbox(
  apiUrl: string,
  deviceId: string = DEFAULT_MOBILE_DEVICE_ID
): Promise<FlushOutboxResult> {
  const events = await getOutboxEvents();
  if (events.length === 0) {
    return { flushed: 0, remaining: 0 };
  }

  const baseUrl = apiUrl.replace(/\/$/, "");
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${baseUrl}/v1/interactions/batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        device_id: deviceId,
        events,
      }),
    });
    clearTimeout(timeout);

    if (!res.ok) {
      return { flushed: 0, remaining: events.length };
    }

    const db = await getDatabase();
    for (const ev of events) {
      memoryOutbox.delete(ev.id);
      if (db) {
        await db.runAsync(`DELETE FROM interaction_outbox WHERE id = ?`, ev.id);
      }
    }

    return { flushed: events.length, remaining: 0 };
  } catch {
    // Offline or unreachable: keep events safely queued in outbox
    return { flushed: 0, remaining: events.length };
  }
}
