import { FeedItemSchema, FeedResponseSchema, type FeedItem, type FeedResponse } from "@lekt/shared";

export type FeedSource = "api";

export interface LoadedFeed {
  data: FeedResponse;
  source: FeedSource;
}

export async function loadInitialFeed(): Promise<LoadedFeed> {
  const apiUrl = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8001").replace(/\/$/, "");

  try {
    const controller = new AbortController();
    // Keep SSR fast so /feed navigation never stalls; client FeedList retries with 65s cold-boot budget.
    const timeout = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(`${apiUrl}/v1/feed`, {
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timeout);

    if (res.ok) {
      const json: unknown = await res.json();
      const parsed = FeedResponseSchema.safeParse(json);
      if (parsed.success) {
        return { data: parsed.data, source: "api" };
      }
    }
  } catch {
    // Return empty feed if API is unreachable; never serve mock data
  }

  return { data: { items: [], next_cursor: null }, source: "api" };
}

export async function loadPaperById(paperId: string): Promise<FeedItem | null> {
  const apiUrl = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8001").replace(/\/$/, "");

  try {
    const controller = new AbortController();
    // Keep SSR fast so /feed navigation never stalls; client FeedList retries with 65s cold-boot budget.
    const timeout = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(`${apiUrl}/v1/papers/${encodeURIComponent(paperId)}`, {
      signal: controller.signal,
      cache: "no-store",
    });
    clearTimeout(timeout);

    if (res.ok) {
      const json: unknown = await res.json();
      const parsed = FeedItemSchema.safeParse(json);
      if (parsed.success) {
        return parsed.data;
      }
    }
  } catch {
    // Return null if API is unreachable
  }

  return null;
}
