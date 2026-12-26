"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { FeedItem } from "@lekt/shared";
import { fetchPaperByIdClient } from "@/lib/api";
import { FullPaperView } from "./FullPaperView";

interface PaperDetailLoaderProps {
  paperId: string;
  initialItem: FeedItem | null;
}

function findCachedFeedItem(paperId: string): FeedItem | null {
  if (typeof window === "undefined") return null;
  try {
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const key = window.sessionStorage.key(i);
      if (!key) continue;
      if (key.startsWith("lekt-stream-cache:")) {
        const raw = window.sessionStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as { items?: FeedItem[] };
        if (Array.isArray(parsed?.items)) {
          const match = parsed.items.find((entry) => entry?.paper?.id === paperId);
          if (match) return match;
        }
      } else if (key.startsWith("lekt-feed-cache:")) {
        const raw = window.sessionStorage.getItem(key);
        if (!raw) continue;
        const list = JSON.parse(raw) as FeedItem[];
        if (Array.isArray(list)) {
          const match = list.find((entry) => entry?.paper?.id === paperId);
          if (match) return match;
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function PaperDetailLoader({
  paperId,
  initialItem,
}: PaperDetailLoaderProps) {
  const [item, setItem] = useState<FeedItem | null>(initialItem);
  const [loading, setLoading] = useState<boolean>(!initialItem);
  const [notFoundState, setNotFoundState] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let hasItem = Boolean(initialItem);
    if (!hasItem) {
      const cached = findCachedFeedItem(paperId);
      if (cached) {
        hasItem = true;
        setItem(cached);
      }
    }

    void fetchPaperByIdClient(paperId).then((res) => {
      if (cancelled) return;
      if (res.item) {
        setItem(res.item);
        setNotFoundState(false);
      } else if (res.notFound && !hasItem) {
        setNotFoundState(true);
      }
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [paperId, initialItem]);

  if (item) {
    return <FullPaperView item={item} />;
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-canvas px-4 py-10 text-textPrimary sm:px-6">
        <div className="mx-auto max-w-[680px] space-y-5">
          <div className="h-5 w-28 animate-pulse rounded bg-surface" />
          <div className="h-9 w-5/6 animate-pulse rounded bg-surface" />
          <div className="h-4 w-1/2 animate-pulse rounded bg-surface" />
          <div className="mt-6 h-28 w-full animate-pulse rounded-2xl bg-surface" />
          <div className="h-48 w-full animate-pulse rounded-2xl bg-surface" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 text-center text-textPrimary">
      <h1 className="font-display text-2xl font-medium">
        {notFoundState ? "Paper not found" : "Unable to load paper"}
      </h1>
      <p className="mt-2 max-w-md text-sm text-textSecondary">
        {notFoundState
          ? "This paper ID could not be found."
          : "The API is still waking up or unreachable. Try reloading or return to the feed."}
      </p>
      <div className="mt-6 flex items-center gap-3">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-lg bg-accentSignal px-4 py-2 text-sm font-medium text-canvas"
        >
          Retry
        </button>
        <Link
          href="/feed"
          className="rounded-lg border border-borderSubtle bg-surface px-4 py-2 text-sm font-medium text-textPrimary"
        >
          Back to Feed
        </Link>
      </div>
    </div>
  );
}
