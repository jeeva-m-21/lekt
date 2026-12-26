/**
 * Tiny persistent key/value store for settings, the last feed page, reading positions, likes and
 * collections. SQLite on device, localStorage on web, in-memory in tests. Values are JSON.
 */
interface KvDb {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: unknown[]): Promise<unknown>;
  getFirstAsync<T>(sql: string, ...params: unknown[]): Promise<T | null>;
}

const memory = new Map<string, string>();
let dbPromise: Promise<KvDb | null> | null = null;

function webStorage(): Storage | null {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    return ls ?? null;
  } catch {
    return null;
  }
}

async function getDb(): Promise<KvDb | null> {
  if (webStorage()) return null;
  if (!dbPromise) {
    dbPromise = (async () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const sqlite = require("expo-sqlite") as {
          openDatabaseSync?: (name: string) => KvDb;
        };
        if (typeof sqlite?.openDatabaseSync !== "function") return null;
        const db = sqlite.openDatabaseSync("lekt_kv.db");
        await db.execAsync(
          "CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY NOT NULL, v TEXT NOT NULL);"
        );
        return db;
      } catch {
        dbPromise = null;
        return null;
      }
    })();
  }
  return dbPromise;
}

export async function kvGet<T>(key: string, fallback: T): Promise<T> {
  try {
    let raw: string | null = memory.get(key) ?? null;
    if (raw === null) {
      const ls = webStorage();
      if (ls) {
        raw = ls.getItem(`lekt:${key}`);
      } else {
        const db = await getDb();
        const row = db
          ? await db.getFirstAsync<{ v: string }>("SELECT v FROM kv WHERE k = ?", key)
          : null;
        raw = row?.v ?? null;
      }
      if (raw !== null) memory.set(key, raw);
    }
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export async function kvSet<T>(key: string, value: T): Promise<void> {
  const raw = JSON.stringify(value);
  memory.set(key, raw);
  try {
    const ls = webStorage();
    if (ls) {
      ls.setItem(`lekt:${key}`, raw);
      return;
    }
    const db = await getDb();
    await db?.runAsync("INSERT OR REPLACE INTO kv (k, v) VALUES (?, ?)", key, raw);
  } catch {
    // persistence is best-effort; memory copy still serves this session
  }
}

/** Debounced writer for values that change rapidly (e.g. scroll position). */
export function debouncedKvSet<T>(delayMs = 400): (key: string, value: T) => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  return (key, value) => {
    const t = timers.get(key);
    if (t) clearTimeout(t);
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        void kvSet(key, value);
      }, delayMs)
    );
  };
}
