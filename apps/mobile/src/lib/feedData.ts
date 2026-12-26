import type { FeedItem, PaperSource, StreamSort } from "@lekt/shared";
import mockFeedData from "@lekt/shared/fixtures/mock_cards.json";
import { authHeaders, reportUnauthorized } from "./authToken";
import { kvGet, kvSet } from "./kv";
import type { StreamSummary } from "./topics";

export type { PaperSource, StreamSort };

declare const process: { env: Record<string, string | undefined> };

export const DEFAULT_API_URL =
  process.env.EXPO_PUBLIC_API_URL?.trim() || "https://lekt.onrender.com";

const base = (apiUrl: string) => apiUrl.replace(/\/$/, "");

/** Fill fields newer than the API that served this payload (older deploys, cached JSON). */
export function normalizeItem(raw: FeedItem): FeedItem {
  const paper = raw.paper as FeedItem["paper"] & Partial<Pick<FeedItem["paper"], "upvotes" | "sources">>;
  return {
    ...raw,
    paper: {
      ...paper,
      upvotes: paper.upvotes ?? 0,
      sources: paper.sources ?? [],
      code_url: paper.code_url ?? null,
    },
  };
}

export function getInitialMockFeed(): FeedItem[] {
  const data = mockFeedData as unknown as { items?: FeedItem[] };
  return Array.isArray(data?.items) ? data.items.map(normalizeItem) : [];
}

export interface FeedParams {
  streamId: string;
  sources: readonly PaperSource[];
  sort: StreamSort;
  q: string;
}

export interface FeedPage {
  items: FeedItem[];
  nextCursor: string | null;
  total?: number;
}

export function feedKey(p: FeedParams): string {
  return `${p.streamId}|${p.sort}|${[...p.sources].sort().join(",")}|${p.q.trim().toLowerCase()}`;
}

async function fetchJson<T>(url: string, timeoutMs: number, signal?: AbortSignal): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: authHeaders() });
    if (res.status === 401) reportUnauthorized();
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

export async function fetchMobileStreams(
  opts: { apiUrl?: string; timeoutMs?: number } = {}
): Promise<StreamSummary[] | null> {
  const data = await fetchJson<StreamSummary[]>(
    `${base(opts.apiUrl ?? DEFAULT_API_URL)}/v1/queries`,
    opts.timeoutMs ?? 15000
  );
  if (!Array.isArray(data)) return null;
  return data.filter(
    (s): s is StreamSummary =>
      Boolean(s) && typeof s.id === "string" && typeof s.title === "string" && typeof s.query_text === "string"
  );
}

/**
 * One page of a stream (`/v1/streams/{streamId}/papers`). ``timeoutMs`` defaults to 65s because
 * the free-tier API can take ~50s to cold-boot; callers show cached content meanwhile.
 */
export async function fetchFeedPage(
  params: FeedParams & { cursor?: string | null; limit?: number },
  opts: { apiUrl?: string; timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<FeedPage | null> {
  const qs = new URLSearchParams();
  qs.set("sort", params.sort);
  qs.set("limit", String(params.limit ?? 15));
  if (params.sources.length) qs.set("sources", params.sources.join(","));
  if (params.cursor) qs.set("cursor", params.cursor);
  if (params.q.trim()) qs.set("q", params.q.trim());

  const data = await fetchJson<{
    items?: FeedItem[];
    next_cursor?: string | null;
    total?: number;
  }>(
    `${base(opts.apiUrl ?? DEFAULT_API_URL)}/v1/streams/${encodeURIComponent(params.streamId)}/papers?${qs.toString()}`,
    opts.timeoutMs ?? 65000,
    opts.signal
  );
  if (!data || !Array.isArray(data.items)) return null;
  const items = data.items.map(normalizeItem);
  return {
    items,
    nextCursor: data.next_cursor ?? null,
    total: typeof data.total === "number" ? data.total : items.length,
  };
}

// ---- last-seen feed cache (instant launch) -------------------------------------------------

interface CachedFeed extends FeedPage {
  savedAt: number;
}

export async function loadCachedFeed(key: string): Promise<CachedFeed | null> {
  const cached = await kvGet<CachedFeed | null>(`feed:${key}`, null);
  if (!cached || !Array.isArray(cached.items) || cached.items.length === 0) return null;
  return { ...cached, items: cached.items.map(normalizeItem) };
}

export async function saveCachedFeed(key: string, page: FeedPage): Promise<void> {
  // Never persist an empty snapshot, so a transient 0-card response never sticks on launch.
  if (!Array.isArray(page.items) || page.items.length === 0) return;
  // only the first ~30 cards: enough for an instant first screen, small on disk
  await kvSet<CachedFeed>(`feed:${key}`, {
    items: page.items.slice(0, 30),
    nextCursor: page.nextCursor,
    total: page.total,
    savedAt: Date.now(),
  });
}

// ---- single paper (with in-memory LRU + prefetch) -----------------------------------------

const paperCache = new Map<string, FeedItem>();
const inflight = new Map<string, Promise<FeedItem | null>>();
const PAPER_CACHE_MAX = 24;

export function peekPaper(paperId: string): FeedItem | null {
  const hit = paperCache.get(paperId);
  if (!hit) return null;
  paperCache.delete(paperId);
  paperCache.set(paperId, hit);
  return hit;
}

export function fetchMobilePaperById(
  paperId: string,
  apiUrl: string = DEFAULT_API_URL
): Promise<FeedItem | null> {
  const existing = inflight.get(paperId);
  if (existing) return existing;
  const p = (async () => {
    const data = await fetchJson<FeedItem>(
      `${base(apiUrl)}/v1/papers/${encodeURIComponent(paperId)}`,
      65000
    );
    if (!data?.paper || !data.card) return null;
    const item = normalizeItem(data);
    paperCache.delete(paperId);
    paperCache.set(paperId, item);
    while (paperCache.size > PAPER_CACHE_MAX) {
      const oldest = paperCache.keys().next().value;
      if (oldest === undefined) break;
      paperCache.delete(oldest);
    }
    return item;
  })().finally(() => inflight.delete(paperId));
  inflight.set(paperId, p);
  return p;
}

/** Warm the full paper while the user's finger is still on the card. */
export function prefetchPaper(paperId: string): void {
  if (!paperCache.has(paperId)) void fetchMobilePaperById(paperId);
}

export function resolveAudioUrl(
  paperId: string,
  audioUrl?: string | null,
  apiUrl: string = DEFAULT_API_URL
): string {
  if (audioUrl && /^https?:\/\//i.test(audioUrl)) return audioUrl;
  if (audioUrl && audioUrl.startsWith("/")) return `${base(apiUrl)}${audioUrl}`;
  return `${base(apiUrl)}/v1/audio/${encodeURIComponent(paperId)}.mp3`;
}

/** Compact "2h", "3d", "Dec 1" style age for card metadata. */
export function formatAge(publishedAt: string, now: Date = new Date()): string {
  const d = new Date(`${publishedAt.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return publishedAt.slice(0, 4);
  const days = Math.floor((now.getTime() - d.getTime()) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "1d";
  if (days < 7) return `${days}d`;
  const sameYear = d.getUTCFullYear() === now.getUTCFullYear();
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
}
