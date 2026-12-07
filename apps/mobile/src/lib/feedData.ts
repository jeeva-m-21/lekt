import type { FeedItem } from "@lekt/shared";
import mockFeedData from "@lekt/shared/fixtures/mock_cards.json";
import { kvGet, kvSet } from "./kv";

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

export type RankingMode = "balanced" | "trending" | "deep";

export interface FeedParams {
  mode: RankingMode;
  categories: readonly string[];
  q: string;
}

export interface FeedPage {
  items: FeedItem[];
  nextCursor: string | null;
}

export function feedKey(p: FeedParams): string {
  return `${p.mode}|${[...p.categories].sort().join(",")}|${p.q.trim().toLowerCase()}`;
}

async function fetchJson<T>(url: string, timeoutMs: number, signal?: AbortSignal): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

const seenIds: string[] = [];

/**
 * One page of the feed. ``timeoutMs`` defaults to 65s because the free-tier API can take ~50s to
 * cold-boot; callers show cached content meanwhile, so the wait is never a blank screen.
 */
export async function fetchFeedPage(
  params: FeedParams & { cursor?: string | null; limit?: number; reshuffle?: boolean },
  opts: { apiUrl?: string; timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<FeedPage | null> {
  const qs = new URLSearchParams();
  qs.set("mode", params.mode);
  qs.set("limit", String(params.limit ?? 15));
  if (params.cursor) qs.set("cursor", params.cursor);
  if (params.categories.length) qs.set("categories", params.categories.join(","));
  if (params.q.trim()) qs.set("q", params.q.trim());
  if (params.reshuffle && !params.cursor) {
    if (seenIds.length) qs.set("seen_ids", seenIds.slice(-45).join(","));
    qs.set("seed", `${Date.now()}`);
  }
  const data = await fetchJson<{ items?: FeedItem[]; next_cursor?: string | null }>(
    `${base(opts.apiUrl ?? DEFAULT_API_URL)}/v1/feed?${qs.toString()}`,
    opts.timeoutMs ?? 65000,
    opts.signal
  );
  if (!data || !Array.isArray(data.items)) return null;
  const items = data.items.map(normalizeItem);
  for (const it of items) if (!seenIds.includes(it.paper.id)) seenIds.push(it.paper.id);
  return { items, nextCursor: data.next_cursor ?? null };
}

// ---- last-seen feed cache (instant launch) -------------------------------------------------

interface CachedFeed extends FeedPage {
  savedAt: number;
}

export async function loadCachedFeed(key: string): Promise<CachedFeed | null> {
  const cached = await kvGet<CachedFeed | null>(`feed:${key}`, null);
  if (!cached || !Array.isArray(cached.items)) return null;
  return { ...cached, items: cached.items.map(normalizeItem) };
}

export async function saveCachedFeed(key: string, page: FeedPage): Promise<void> {
  // only the first ~30 cards: enough for an instant first screen, small on disk
  await kvSet<CachedFeed>(`feed:${key}`, {
    items: page.items.slice(0, 30),
    nextCursor: page.nextCursor,
    savedAt: Date.now(),
  });
}

// ---- single paper (with in-memory LRU + prefetch) -----------------------------------------

const paperCache = new Map<string, FeedItem>();
const inflight = new Map<string, Promise<FeedItem | null>>();
const PAPER_CACHE_MAX = 24;

export function peekPaper(paperId: string): FeedItem | null {
  return paperCache.get(paperId) ?? null;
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
