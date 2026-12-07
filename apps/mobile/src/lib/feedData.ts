import type { FeedItem } from "@lekt/shared";
import mockFeedData from "@lekt/shared/fixtures/mock_cards.json";

declare const process: { env: Record<string, string | undefined> };

export const DEFAULT_API_URL =
  process.env.EXPO_PUBLIC_API_URL?.trim() || "https://lekt.onrender.com";

export function getInitialMockFeed(): FeedItem[] {
  const data = mockFeedData as unknown as { items?: FeedItem[] };
  return Array.isArray(data?.items) ? data.items : [];
}

const mobileSeenIds: string[] = [];

export async function fetchMobileFeed(
  apiUrl: string = DEFAULT_API_URL
): Promise<FeedItem[] | null> {
  try {
    const controller = new AbortController();
    // Allow up to 65s for Render free-tier cold boot (~50s) + DB query (~10s)
    const timeout = setTimeout(() => controller.abort(), 65000);
    const params = new URLSearchParams();
    if (mobileSeenIds.length > 0) {
      params.set("seen_ids", mobileSeenIds.slice(-45).join(","));
    }
    params.set("seed", `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    const res = await fetch(
      `${apiUrl.replace(/\/$/, "")}/v1/feed?${params.toString()}`,
      {
        method: "GET",
        signal: controller.signal,
      }
    );
    clearTimeout(timeout);
    if (!res.ok) return null;
    const data = (await res.json()) as { items?: FeedItem[] } | FeedItem[];
    const items = Array.isArray(data)
      ? data
      : data && Array.isArray(data.items)
        ? data.items
        : null;
    if (items && items.length > 0) {
      for (const item of items) {
        if (!mobileSeenIds.includes(item.paper.id)) {
          mobileSeenIds.push(item.paper.id);
        }
      }
    }
    return items;
  } catch {
    return null;
  }
}

export async function fetchMobilePaperById(
  paperId: string,
  apiUrl: string = DEFAULT_API_URL
): Promise<FeedItem | null> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 65000);
    const res = await fetch(
      `${apiUrl.replace(/\/$/, "")}/v1/papers/${encodeURIComponent(paperId)}`,
      {
        method: "GET",
        signal: controller.signal,
      }
    );
    clearTimeout(timeout);
    if (!res.ok) return null;
    const data = (await res.json()) as FeedItem;
    if (data && data.paper && data.card) return data;
    return null;
  } catch {
    return null;
  }
}

export function resolveAudioUrl(
  paperId: string,
  audioUrl?: string | null,
  apiUrl: string = DEFAULT_API_URL
): string {
  const base = apiUrl.replace(/\/$/, "");
  if (audioUrl && /^https?:\/\//i.test(audioUrl)) return audioUrl;
  if (audioUrl && audioUrl.startsWith("/")) return `${base}${audioUrl}`;
  return `${base}/v1/audio/${encodeURIComponent(paperId)}.mp3`;
}
