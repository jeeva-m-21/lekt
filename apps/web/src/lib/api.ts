import type {
  FeedItem,
  InteractionType,
  PaperSource,
  StreamFeedResponse,
  StreamSort,
} from "@lekt/shared";
import { authHeaders, ensureGuestToken } from "./auth";

export type { PaperSource, StreamFeedResponse, StreamSort };

const DEFAULT_API_URL = "http://127.0.0.1:8001";
const DEVICE_ID_STORAGE_KEY = "lekt-device-id";

export type RankingMode = "trending" | "balanced" | "deep";

export interface CollectionRecord {
  id: string;
  name: string;
  item_count?: number;
}

export interface FocusQueryFilters {
  categories?: string[];
  min_year?: number;
  oa_only?: boolean;
}

export interface FocusQueryRecord {
  id: string;
  title: string;
  query_text: string;
  filters?: FocusQueryFilters;
}

export interface CreateQueryPayload {
  title: string;
  query_text: string;
  filters?: FocusQueryFilters;
}

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  const base = configured && configured.length > 0 ? configured : DEFAULT_API_URL;
  return base.replace(/\/$/, "");
}

function generateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getDeviceId(): string {
  if (typeof window === "undefined") {
    return "lekt-ssr-device";
  }
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim().length > 0) {
      return existing;
    }
    const created = generateUuid();
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return "lekt-web-device";
  }
}

/** Headers for a write: a signed-out browser first gets its own guest identity, and the device id
 * lets this tab skip the sync echo of its own change. */
async function writeHeaders(json = true): Promise<Record<string, string>> {
  await ensureGuestToken();
  return {
    ...(json ? { "Content-Type": "application/json" } : {}),
    "X-Device-Id": getDeviceId(),
    ...authHeaders(),
  };
}

export async function sendInteraction(
  paperId: string,
  interactionType: InteractionType,
  options?: { feedQueryId?: string | null; dwellMs?: number | null; detail?: string | null }
): Promise<boolean> {
  try {
    const headers = await writeHeaders(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`${getApiBaseUrl()}/v1/interactions/batch`, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        device_id: getDeviceId(),
        events: [
          {
            id: generateUuid(),
            paper_id: paperId,
            feed_query_id: options?.feedQueryId ?? null,
            interaction_type: interactionType,
            dwell_ms: options?.dwellMs ?? null,
            detail: options?.detail ?? null,
            client_ts: new Date().toISOString(),
          },
        ],
      }),
    });
    window.clearTimeout(timeout);
    return res.ok;
  } catch {
    // Fail silently so optimistic UI continues working offline
    return false;
  }
}

export async function fetchCollections(): Promise<CollectionRecord[] | null> {
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`${getApiBaseUrl()}/v1/collections`, {
      method: "GET",
      headers: authHeaders(),
      signal: controller.signal,
      cache: "no-store",
    });
    window.clearTimeout(timeout);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (Array.isArray(data)) {
      return data.filter(
        (c): c is CollectionRecord =>
          typeof c === "object" &&
          c !== null &&
          typeof (c as CollectionRecord).id === "string" &&
          typeof (c as CollectionRecord).name === "string"
      );
    }
    // The API answers { collections: [...], paper_collections: {...} } (CollectionsListResponse).
    const list =
      typeof data === "object" && data !== null
        ? ((data as { collections?: unknown }).collections ??
          (data as { items?: unknown }).items)
        : undefined;
    if (Array.isArray(list)) {
      return (list as unknown[]).filter(
        (c): c is CollectionRecord =>
          typeof c === "object" &&
          c !== null &&
          typeof (c as CollectionRecord).id === "string" &&
          typeof (c as CollectionRecord).name === "string"
      );
    }
    return null;
  } catch {
    return null;
  }
}

export async function savePaperToCollection(
  collectionId: string,
  paperId: string,
  note: string,
  tags: string[]
): Promise<boolean> {
  try {
    const headers = await writeHeaders(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    const res = await fetch(
      `${getApiBaseUrl()}/v1/collections/${encodeURIComponent(collectionId)}/items`,
      {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          paper_id: paperId,
          note_markdown: note,
          tags,
        }),
      }
    );
    window.clearTimeout(timeout);
    return res.ok;
  } catch {
    // Fail silently so local persistence remains uninterrupted
    return false;
  }
}

/** Create (or rename) a collection on the server under a client-chosen UUID. */
export async function createCollection(id: string, name: string): Promise<boolean> {
  try {
    const headers = await writeHeaders(true);
    const res = await fetch(`${getApiBaseUrl()}/v1/collections`, {
      method: "POST",
      headers,
      body: JSON.stringify({ id, name }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function removePaperFromCollection(
  collectionId: string,
  paperId: string
): Promise<boolean> {
  try {
    const headers = await writeHeaders(false);
    const res = await fetch(
      `${getApiBaseUrl()}/v1/collections/${encodeURIComponent(collectionId)}/items/${encodeURIComponent(paperId)}`,
      { method: "DELETE", headers }
    );
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

export async function deleteCollection(collectionId: string): Promise<boolean> {
  try {
    const headers = await writeHeaders(false);
    const res = await fetch(
      `${getApiBaseUrl()}/v1/collections/${encodeURIComponent(collectionId)}`,
      { method: "DELETE", headers }
    );
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

function isFocusQueryRecord(value: unknown): value is FocusQueryRecord {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as FocusQueryRecord).id === "string" &&
    typeof (value as FocusQueryRecord).title === "string" &&
    typeof (value as FocusQueryRecord).query_text === "string"
  );
}

export async function fetchQueries(): Promise<FocusQueryRecord[] | null> {
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`${getApiBaseUrl()}/v1/queries`, {
      method: "GET",
      headers: authHeaders(),
      signal: controller.signal,
      cache: "no-store",
    });
    window.clearTimeout(timeout);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (Array.isArray(data)) {
      return data.filter(isFocusQueryRecord);
    }
    if (
      typeof data === "object" &&
      data !== null &&
      Array.isArray((data as { items?: unknown }).items)
    ) {
      return (data as { items: unknown[] }).items.filter(isFocusQueryRecord);
    }
    return null;
  } catch {
    return null;
  }
}

export async function createQuery(
  payload: CreateQueryPayload
): Promise<FocusQueryRecord | null> {
  try {
    const headers = await writeHeaders(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`${getApiBaseUrl()}/v1/queries`, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        title: payload.title,
        query_text: payload.query_text,
        filters: payload.filters ?? { categories: [], oa_only: true },
      }),
    });
    window.clearTimeout(timeout);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return isFocusQueryRecord(data) ? data : null;
  } catch {
    return null;
  }
}

export async function updateQuery(
  queryId: string,
  payload: { title?: string; query_text?: string }
): Promise<FocusQueryRecord | null> {
  try {
    const headers = await writeHeaders(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${getApiBaseUrl()}/v1/queries/${encodeURIComponent(queryId)}`, {
      method: "PATCH",
      headers,
      signal: controller.signal,
      body: JSON.stringify(payload),
    });
    window.clearTimeout(timeout);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return isFocusQueryRecord(data) ? data : null;
  } catch {
    return null;
  }
}

export async function deleteQuery(queryId: string): Promise<boolean> {
  try {
    const headers = await writeHeaders(false);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${getApiBaseUrl()}/v1/queries/${encodeURIComponent(queryId)}`, {
      method: "DELETE",
      headers,
      signal: controller.signal,
    });
    window.clearTimeout(timeout);
    return res.ok;
  } catch {
    return false;
  }
}

export interface FetchStreamParams {
  streamId: string;
  sources?: PaperSource[];
  sort?: StreamSort;
  q?: string;
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
}

export async function fetchStreamPapers(
  params: FetchStreamParams
): Promise<StreamFeedResponse | null> {
  try {
    const search = new URLSearchParams();
    if (params.sources && params.sources.length > 0) {
      search.set("sources", params.sources.join(","));
    }
    if (params.sort) {
      search.set("sort", params.sort);
    }
    if (params.q && params.q.trim()) {
      search.set("q", params.q.trim());
    }
    if (params.cursor) {
      search.set("cursor", params.cursor);
    }
    search.set("limit", String(params.limit ?? 15));

    const qs = search.toString();
    const url = `${getApiBaseUrl()}/v1/streams/${encodeURIComponent(params.streamId)}/papers${qs ? `?${qs}` : ""}`;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 65000);
    const onAbort = () => controller.abort();
    params.signal?.addEventListener("abort", onAbort);

    try {
      const res = await fetch(url, {
        method: "GET",
        headers: authHeaders(),
        signal: controller.signal,
        cache: "no-store",
      });
      if (!res.ok) return null;
      const data = (await res.json()) as Partial<StreamFeedResponse>;
      if (!Array.isArray(data.items) || typeof data.total !== "number") {
        return null;
      }
      return {
        items: data.items,
        next_cursor: data.next_cursor ?? null,
        total: data.total,
      };
    } finally {
      window.clearTimeout(timeout);
      params.signal?.removeEventListener("abort", onAbort);
    }
  } catch {
    return null;
  }
}
const SEEN_IDS_STORAGE_KEY = "lekt_seen_paper_ids";
const MAX_SEEN_IDS = 45;

function readSeenPaperIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(SEEN_IDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function recordSeenPaperIds(items: FeedItem[]): void {
  if (typeof window === "undefined" || items.length === 0) return;
  try {
    const prev = readSeenPaperIds();
    const merged = Array.from(
      new Set([...prev, ...items.map((item) => item.paper.id)])
    );
    const trimmed =
      merged.length > MAX_SEEN_IDS
        ? merged.slice(merged.length - MAX_SEEN_IDS)
        : merged;
    window.sessionStorage.setItem(SEEN_IDS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

export interface FeedStats {
  total_papers: number;
  categories: Record<string, number>;
}

/** Real paper totals (overall + per arXiv category) for sidebar counts. */
export async function fetchStats(): Promise<FeedStats | null> {
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 65000);
    const res = await fetch(`${getApiBaseUrl()}/v1/stats`, {
      signal: controller.signal,
      cache: "no-store",
    });
    window.clearTimeout(timeout);
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<FeedStats>;
    if (typeof data.total_papers !== "number" || typeof data.categories !== "object" || !data.categories) {
      return null;
    }
    return { total_papers: data.total_papers, categories: data.categories };
  } catch {
    return null;
  }
}

export async function fetchFeed(params?: {
  queryId?: string;
  mode?: RankingMode;
}): Promise<FeedItem[] | null> {
  try {
    const search = new URLSearchParams();
    if (params?.queryId) {
      search.set("query_id", params.queryId);
    }
    if (params?.mode) {
      search.set("mode", params.mode);
    }
    const seen = readSeenPaperIds();
    if (seen.length > 0) {
      search.set("seen_ids", seen.join(","));
    }
    search.set("seed", `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    const qs = search.toString();
    const url = `${getApiBaseUrl()}/v1/feed${qs ? `?${qs}` : ""}`;

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 65000);
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });
    window.clearTimeout(timeout);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (Array.isArray(data)) {
      const list = data as FeedItem[];
      recordSeenPaperIds(list);
      return list;
    }
    if (
      typeof data === "object" &&
      data !== null &&
      Array.isArray((data as { items?: unknown }).items)
    ) {
      const list = (data as { items: FeedItem[] }).items;
      recordSeenPaperIds(list);
      return list;
    }
    return null;
  } catch {
    return null;
  }
}

export async function fetchPaperByIdClient(
  paperId: string
): Promise<{ item: FeedItem | null; notFound: boolean }> {
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 65000);
    const res = await fetch(
      `${getApiBaseUrl()}/v1/papers/${encodeURIComponent(paperId)}`,
      {
        method: "GET",
        signal: controller.signal,
        cache: "no-store",
      }
    );
    window.clearTimeout(timeout);
    if (res.status === 404) {
      return { item: null, notFound: true };
    }
    if (!res.ok) {
      return { item: null, notFound: false };
    }
    const data = (await res.json()) as FeedItem;
    if (data && data.paper && data.card) {
      return { item: data, notFound: false };
    }
    return { item: null, notFound: false };
  } catch {
    return { item: null, notFound: false };
  }
}

export interface SyncPaperStateDelta {
  paper_id: string;
  liked?: boolean;
  /** In the reading Queue. */
  bookmarked?: boolean;
  /** Saved to a collection (kept apart from the Queue since the API split them). */
  saved?: boolean;
  updated_at?: string;
}

export interface SyncCollectionDelta {
  id: string;
  name: string;
  is_deleted?: boolean;
  updated_at?: string;
}

export interface SyncCollectionItemDelta {
  collection_id: string;
  paper_id: string;
  note_markdown?: string | null;
  tags?: string[];
  is_deleted?: boolean;
  updated_at?: string;
}

export interface SyncQueryDelta extends FocusQueryRecord {
  is_active?: boolean;
}

export interface SyncDeltaResponse {
  server_ts?: string;
  paper_states?: SyncPaperStateDelta[];
  collections?: SyncCollectionDelta[];
  collection_items?: SyncCollectionItemDelta[];
  feed_queries?: SyncQueryDelta[];
}

/** ``since`` = a server_ts from an earlier delta (never the browser clock); omit for a full sync. */
export async function fetchSyncDelta(
  since: string | null,
  deviceId: string
): Promise<SyncDeltaResponse | null> {
  try {
    const search = new URLSearchParams({ device_id: deviceId });
    if (since) search.set("since", since);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`${getApiBaseUrl()}/v1/sync/delta?${search.toString()}`, {
      method: "GET",
      headers: authHeaders(),
      signal: controller.signal,
      cache: "no-store",
    });
    window.clearTimeout(timeout);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (typeof data !== "object" || data === null) return null;
    return data as SyncDeltaResponse;
  } catch {
    return null;
  }
}
