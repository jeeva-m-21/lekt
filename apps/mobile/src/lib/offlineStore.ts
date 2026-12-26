import type { FeedItem, InteractionEvent } from "@lekt/shared";
import { authHeaders, reportUnauthorized } from "./authToken";
import {
  DEFAULT_API_URL,
  fetchMobilePaperById,
  resolveAudioUrl,
} from "./feedData";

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
        CREATE INDEX IF NOT EXISTS ix_bookmarked_cards_cached_at ON bookmarked_cards (cached_at DESC);
        CREATE INDEX IF NOT EXISTS ix_interaction_outbox_client_ts ON interaction_outbox (client_ts ASC);
      `);
      dbInstance = db;
      return db;
    } catch {
      initPromise = null;
      return null;
    }
  })();

  return initPromise;
}

export async function initOfflineStore(): Promise<void> {
  await getDatabase();
}

async function saveCardRow(normalized: FeedItem, cachedAt: string): Promise<void> {
  memoryBookmarkedCards.set(normalized.paper.id, { item: normalized, cachedAt });
  const db = await getDatabase();
  if (!db) return;

  await db.runAsync(
    `INSERT OR REPLACE INTO bookmarked_cards (paper_id, feed_item_json, cached_at) VALUES (?, ?, ?)`,
    normalized.paper.id,
    JSON.stringify(normalized),
    cachedAt
  );
}

async function prefetchFullPaperAndAudio(item: FeedItem): Promise<void> {
  try {
    if (!item.card.full_document) {
      const full = await fetchMobilePaperById(item.paper.id, DEFAULT_API_URL);
      if (full && memoryBookmarkedCards.has(item.paper.id)) {
        await saveCardRow(
          {
            ...full,
            user_state: { ...full.user_state, bookmarked: true },
          },
          new Date().toISOString()
        );
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const FileSystem = require("expo-file-system") as {
      documentDirectory?: string | null;
      getInfoAsync?: (uri: string) => Promise<{ exists: boolean }>;
      makeDirectoryAsync?: (uri: string, opts?: { intermediates?: boolean }) => Promise<void>;
      downloadAsync?: (from: string, to: string) => Promise<{ uri: string }>;
    };
    if (!FileSystem?.documentDirectory || !FileSystem.downloadAsync) return;
    const dir = `${FileSystem.documentDirectory}lekt-audio/`;
    await FileSystem.makeDirectoryAsync?.(dir, { intermediates: true });
    const targetUri = `${dir}${encodeURIComponent(item.paper.id)}.mp3`;
    const info = await FileSystem.getInfoAsync?.(targetUri);
    if (!info?.exists) {
      const remoteUrl = resolveAudioUrl(
        item.paper.id,
        item.card.audio_url,
        DEFAULT_API_URL
      );
      const res = await FileSystem.downloadAsync(remoteUrl, targetUri);
      const status = (res as { status?: number } | undefined)?.status;
      if (typeof status === "number" && (status < 200 || status >= 300)) {
        await (FileSystem as { deleteAsync?: (u: string, o?: { idempotent?: boolean }) => Promise<void> }).deleteAsync?.(
          targetUri,
          { idempotent: true },
        );
      }
    }
  } catch {
    // Best-effort background offline prefetch
  }
}

export async function getCachedAudioUri(paperId: string): Promise<string | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const FileSystem = require("expo-file-system") as {
      documentDirectory?: string | null;
      getInfoAsync?: (uri: string) => Promise<{ exists: boolean }>;
    };
    if (!FileSystem?.documentDirectory || !FileSystem.getInfoAsync) return null;
    const targetUri = `${FileSystem.documentDirectory}lekt-audio/${encodeURIComponent(paperId)}.mp3`;
    const info = await FileSystem.getInfoAsync(targetUri);
    return info?.exists ? targetUri : null;
  } catch {
    return null;
  }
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
  await saveCardRow(normalized, cachedAt);
  void prefetchFullPaperAndAudio(normalized);
}

export async function removeBookmarkedCard(paperId: string): Promise<void> {
  memoryBookmarkedCards.delete(paperId);

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const FileSystem = require("expo-file-system") as {
      documentDirectory?: string | null;
      deleteAsync?: (uri: string, opts?: { idempotent?: boolean }) => Promise<void>;
    };
    if (FileSystem?.documentDirectory && FileSystem.deleteAsync) {
      const targetUri = `${FileSystem.documentDirectory}lekt-audio/${encodeURIComponent(paperId)}.mp3`;
      await FileSystem.deleteAsync(targetUri, { idempotent: true });
    }
  } catch {
    // Ignore file cleanup errors
  }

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

const OUTBOX_FLUSH_BATCH = 200;

export async function flushOutbox(
  apiUrl: string,
  deviceId: string = DEFAULT_MOBILE_DEVICE_ID
): Promise<FlushOutboxResult> {
  const queued = await getOutboxEvents();
  if (queued.length === 0) {
    return { flushed: 0, remaining: 0 };
  }
  // The API caps a batch at 1000 events; send the oldest chunk, the rest goes on the next flush.
  const events = queued.slice(0, OUTBOX_FLUSH_BATCH);
  const left = queued.length - events.length;

  const baseUrl = apiUrl.replace(/\/$/, "");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${baseUrl}/v1/interactions/batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      signal: controller.signal,
      body: JSON.stringify({
        device_id: deviceId,
        events,
      }),
    });

    if (res.status === 401) reportUnauthorized();
    if (!res.ok) {
      return { flushed: 0, remaining: queued.length };
    }

    const db = await getDatabase();
    for (const ev of events) {
      memoryOutbox.delete(ev.id);
    }
    if (db && events.length > 0) {
      const placeholders = events.map(() => "?").join(", ");
      await db.runAsync(
        `DELETE FROM interaction_outbox WHERE id IN (${placeholders})`,
        ...events.map((ev) => ev.id),
      );
    }

    return { flushed: events.length, remaining: left };
  } catch {
    // Offline or unreachable: keep events safely queued in outbox
    return { flushed: 0, remaining: queued.length };
  } finally {
    clearTimeout(timeout);
  }
}
