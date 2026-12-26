"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Menu } from "lucide-react";
import type { FeedItem } from "@lekt/shared";
import {
  createCollection,
  createQuery,
  deleteQuery,
  fetchCollections,
  fetchQueries,
  fetchStats,
  fetchStreamPapers,
  fetchSyncDelta,
  getDeviceId,
  removePaperFromCollection,
  savePaperToCollection,
  sendInteraction,
  updateQuery,
  type CollectionRecord,
  type FeedStats,
  type FocusQueryRecord,
  type PaperSource,
  type StreamFeedResponse,
  type StreamSort,
  type SyncDeltaResponse,
} from "../lib/api";
import {
  STREAM_CACHE_PREFIX,
  clearStreamSessionCache as clearStreamCacheStorage,
  readStreamSessionCache,
  writeStreamSessionCache,
} from "../lib/streamCache";
import { useSyncStream } from "../lib/useSyncStream";
import { PaperCard } from "./PaperCard";
import { ReaderPane } from "./ReaderPane";
import { SaveModal } from "./SaveModal";
import { Sidebar, type NavView } from "./Sidebar";

const CAUGHT_UP_DAYS = 7;

/** "You're caught up": a stopping point between this week's papers and the older backlog, so the
 * feed doesn't scroll from today's papers straight into 2019 without saying so. */
function CaughtUpMarker({ freshCount, onSeen }: { freshCount: number; onSeen: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const onSeenRef = useRef(onSeen);
  onSeenRef.current = onSeen;
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) {
        onSeenRef.current();
        observer.disconnect();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} role="separator" className="flex items-center gap-3 py-3 text-[12px] text-textMuted">
      <span className="h-px flex-1 bg-borderSubtle" />
      <span>
        You&apos;re caught up · {freshCount} {freshCount === 1 ? "paper" : "papers"} this week. Older papers below.
      </span>
      <span className="h-px flex-1 bg-borderSubtle" />
    </div>
  );
}

interface FeedListProps {
  items: FeedItem[];
}

const DEFAULT_COLLECTIONS: CollectionRecord[] = [
  { id: "kv-cache-attention", name: "KV-Cache & Attention" },
  { id: "speculative-decoding", name: "Speculative Decoding" },
  { id: "test-time-compute", name: "Test-Time Compute" },
];

const SOURCE_OPTIONS: ReadonlyArray<{ key: PaperSource; label: string }> = [
  { key: "arxiv", label: "arXiv" },
  { key: "huggingface", label: "Hugging Face" },
  { key: "hackernews", label: "Hacker News" },
];

const SORT_OPTIONS: ReadonlyArray<{ key: StreamSort; label: string }> = [
  { key: "relevance", label: "Relevance" },
  { key: "newest", label: "Newest" },
  { key: "trending", label: "Trending" },
  { key: "cited", label: "Most Cited" },
];

const STORAGE_KEYS = {
  liked: "lekt-liked-ids",
  bookmarked: "lekt-bookmarked-ids",
  saved: "lekt-saved-ids",
  collections: "lekt-collections",
  customQueries: "lekt-custom-queries",
  paperCollections: "lekt-paper-collections",
  paperTags: "lekt-paper-tags",
  paperNotes: "lekt-paper-notes",
  knownItems: "lekt-known-items",
  lastFeed: "lekt-last-feed",
} as const;

const MAX_KNOWN_ITEMS = 300;
// Last default-view page exactly as the server ranked it: shown instantly on a cold visit so the
// list never re-sorts under the reader. Older snapshots are skipped (skeleton, then fresh).
const LAST_FEED_MAX_AGE_MS = 12 * 60 * 60 * 1000;
// Only show the loading skeleton if loading actually takes a while (no flash on fast loads).
const SKELETON_DELAY_MS = 400;

type LastFeedSnapshot = { savedAt: number; res: StreamFeedResponse };

function sameTopIds(a: FeedItem[], b: FeedItem[]): boolean {
  const n = Math.min(a.length, b.length, 10);
  for (let i = 0; i < n; i += 1) if (a[i].paper.id !== b[i].paper.id) return false;
  return n > 0 || a.length === b.length;
}

function readStoredJson<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeStoredJson(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota / privacy mode errors
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Server collections are keyed by UUID; the old slug ids ("kv-cache-attention") got 422 on every
 * save, so collections never left the browser. */
function isServerId(id: string): boolean {
  return UUID_RE.test(id);
}

function newUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function slugifyCollectionName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || `collection-${Date.now()}`;
}

function matchesCustomQuery(item: FeedItem, query: FocusQueryRecord): boolean {
  const cats = query.filters?.categories ?? [];
  if (cats.length > 0) {
    const hasCategory = item.paper.categories.some((c) => cats.includes(c));
    if (!hasCategory) return false;
  }

  const tokens = query.query_text
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return true;

  const haystack = [
    item.paper.title,
    item.card.hook.text,
    ...item.paper.categories,
    ...item.card.problem.bullets.map((b) => `${b.lead} ${b.text}`),
    ...item.card.method.bullets.map((b) => `${b.lead} ${b.text}`),
    ...item.card.results.bullets.map((b) => `${b.lead} ${b.text}`),
  ]
    .join(" ")
    .toLowerCase();

  return tokens.some((token) => haystack.includes(token));
}

function sortFeedItems(list: FeedItem[], sort: StreamSort): FeedItem[] {
  const copy = [...list];
  if (sort === "newest") {
    return copy.sort(
      (a, b) =>
        new Date(b.paper.published_at).getTime() -
        new Date(a.paper.published_at).getTime()
    );
  }
  if (sort === "trending") {
    return copy.sort((a, b) => {
      if (b.paper.upvotes !== a.paper.upvotes) {
        return b.paper.upvotes - a.paper.upvotes;
      }
      return (
        new Date(b.paper.published_at).getTime() -
        new Date(a.paper.published_at).getTime()
      );
    });
  }
  if (sort === "cited") {
    return copy.sort((a, b) => {
      const scoreB =
        b.paper.influential_citation_count * 2 + b.paper.citation_count;
      const scoreA =
        a.paper.influential_citation_count * 2 + a.paper.citation_count;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return (b.paper.read_time_minutes ?? 0) - (a.paper.read_time_minutes ?? 0);
    });
  }
  return copy.sort((a, b) => b.ranking_meta.score - a.ranking_meta.score);
}

function clearStreamSessionCache(streamId?: string): void {
  if (typeof window === "undefined") return;
  clearStreamCacheStorage(window.sessionStorage, streamId);
}

export function FeedList({ items: initialItems }: FeedListProps) {
  const router = useRouter();
  const [activeView, setActiveView] = useState<NavView>("feed");
  const [activeStreamId, setActiveStreamId] = useState<string>("all");
  const [selectedSources, setSelectedSources] = useState<PaperSource[]>([]);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = useState<string>("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sort, setSort] = useState<StreamSort>("relevance");
  const [customQueries, setCustomQueries] = useState<FocusQueryRecord[]>([]);
  const [streamState, setStreamState] = useState<{
    key: string;
    items: FeedItem[];
    nextCursor: string | null;
    total: number;
  } | null>(
    initialItems.length > 0
      ? {
          key: `${STREAM_CACHE_PREFIX}all::relevance:`,
          items: initialItems,
          nextCursor: null,
          total: initialItems.length,
        }
      : null
  );
  const [allPapersTotal, setAllPapersTotal] = useState<number | null>(null);
  const [streamOffline, setStreamOffline] = useState<boolean>(false);
  const [streamRefreshNonce, setStreamRefreshNonce] = useState(0);
  const [isLoadingFeed, setIsLoadingFeed] = useState<boolean>(initialItems.length === 0);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [skeletonDue, setSkeletonDue] = useState(false);
  // A fresher first page that differs from what's on screen: offered via a pill, never swapped in.
  const [pendingFresh, setPendingFresh] = useState<{ key: string; res: StreamFeedResponse } | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const streamRequestIdRef = useRef(0);

  const [activeId, setActiveId] = useState<string | null>(
    initialItems[0]?.paper.id ?? null
  );
  const [readerPaperId, setReaderPaperId] = useState<string | null>(null);
  const [readIds, setReadIds] = useState<Record<string, boolean>>({});
  const [mutedCategories, setMutedCategories] = useState<
    Record<string, boolean>
  >({});

  // Lifted interaction state so Sidebar counts & Queue/Library views update live
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const item of initialItems) {
      if (item.user_state.liked) map[item.paper.id] = true;
    }
    return map;
  });

  const [bookmarkedIds, setBookmarkedIds] = useState<Record<string, boolean>>(
    () => {
      const map: Record<string, boolean> = {};
      for (const item of initialItems) {
        if (item.user_state.bookmarked) map[item.paper.id] = true;
      }
      return map;
    }
  );

  const [savedIds, setSavedIds] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const item of initialItems) {
      if (item.user_state.collection_ids.length > 0) map[item.paper.id] = true;
    }
    return map;
  });

  const [collections, setCollections] =
    useState<CollectionRecord[]>(DEFAULT_COLLECTIONS);

  const [paperCollections, setPaperCollections] = useState<
    Record<string, string[]>
  >(() => {
    const map: Record<string, string[]> = {};
    for (const item of initialItems) {
      if (item.user_state.collection_ids.length > 0) {
        map[item.paper.id] = item.user_state.collection_ids;
      }
    }
    return map;
  });

  // Every paper this browser has loaded (the page renders with no server items so it never blocks on
  // a cold API). Counts, Queue, Library, reader and save-modal lookups all read from this pool;
  // reading only the empty server prop is what made every sidebar count 0.
  const [knownItems, setKnownItems] = useState<Record<string, FeedItem>>(() => {
    const map: Record<string, FeedItem> = {};
    for (const item of initialItems) map[item.paper.id] = item;
    return map;
  });
  const items = useMemo(() => Object.values(knownItems), [knownItems]);
  const [stats, setStats] = useState<FeedStats | null>(null);

  const [paperTags, setPaperTags] = useState<Record<string, string[]>>({});
  const [paperNotes, setPaperNotes] = useState<Record<string, string>>({});
  const [saveModalPaperId, setSaveModalPaperId] = useState<string | null>(null);

  // Hydrate persisted state from localStorage and sync remote collections if available
  useEffect(() => {
    const storedLiked = readStoredJson<Record<string, boolean>>(
      STORAGE_KEYS.liked
    );
    if (storedLiked) {
      setLikedIds((prev) => ({ ...prev, ...storedLiked }));
    }

    const storedBookmarked = readStoredJson<Record<string, boolean>>(
      STORAGE_KEYS.bookmarked
    );
    if (storedBookmarked) {
      setBookmarkedIds((prev) => ({ ...prev, ...storedBookmarked }));
    }

    const storedSaved = readStoredJson<Record<string, boolean>>(
      STORAGE_KEYS.saved
    );
    if (storedSaved) {
      setSavedIds((prev) => ({ ...prev, ...storedSaved }));
    }

    const storedPaperCols = readStoredJson<Record<string, string[]>>(
      STORAGE_KEYS.paperCollections
    );
    if (storedPaperCols) {
      setPaperCollections((prev) => ({ ...prev, ...storedPaperCols }));
    }

    const storedTags = readStoredJson<Record<string, string[]>>(
      STORAGE_KEYS.paperTags
    );
    if (storedTags) {
      setPaperTags(storedTags);
    }

    const storedNotes = readStoredJson<Record<string, string>>(
      STORAGE_KEYS.paperNotes
    );
    if (storedNotes) {
      setPaperNotes(storedNotes);
    }

    const mergeCollectionRecords = (
      prev: CollectionRecord[],
      incoming: CollectionRecord[],
    ): { next: CollectionRecord[]; renames: Record<string, string> } => {
      const merged: CollectionRecord[] = [...prev];
      const renames: Record<string, string> = {};
      for (const col of incoming) {
        const norm = col.name.trim().toLowerCase();
        const idx = merged.findIndex(
          (m) => m.id === col.id || m.name.trim().toLowerCase() === norm
        );
        if (idx === -1) {
          merged.push(col);
        } else if (!isServerId(merged[idx].id) && isServerId(col.id)) {
          // Prefer the persisted server UUID over the starter slug placeholder.
          renames[merged[idx].id] = col.id;
          merged[idx] = col;
        }
      }
      // Deduplicate by id in case both a slug and a matching UUID existed.
      const seenIds = new Set<string>();
      const next = merged.filter((m) => {
        if (seenIds.has(m.id)) return false;
        seenIds.add(m.id);
        return true;
      });
      return { next, renames };
    };

    const applyRenamesToPaperCollections = (renames: Record<string, string>) => {
      if (Object.keys(renames).length === 0) return;
      setPaperCollections((prev) => {
        const next: Record<string, string[]> = {};
        for (const [paperId, colIds] of Object.entries(prev)) {
          next[paperId] = Array.from(new Set(colIds.map((id) => renames[id] ?? id)));
        }
        writeStoredJson(STORAGE_KEYS.paperCollections, next);
        return next;
      });
      setActiveCollectionId((curr) => (curr && renames[curr] ? renames[curr] : curr));
    };

    const storedCollections = readStoredJson<CollectionRecord[]>(
      STORAGE_KEYS.collections
    );
    const localBase = storedCollections && storedCollections.length > 0
      ? mergeCollectionRecords(DEFAULT_COLLECTIONS, storedCollections)
      : null;
    if (localBase) {
      writeStoredJson(STORAGE_KEYS.collections, localBase.next);
      setCollections(localBase.next);
      if (Object.keys(localBase.renames).length > 0) {
        applyRenamesToPaperCollections(localBase.renames);
      }
    }

    void fetchCollections()
      .then((remote) => {
        if (!remote || remote.length === 0) return;
        const baseList = localBase?.next ?? DEFAULT_COLLECTIONS;
        const { next, renames } = mergeCollectionRecords(baseList, remote);
        writeStoredJson(STORAGE_KEYS.collections, next);
        setCollections(next);
        if (Object.keys(renames).length > 0) {
          applyRenamesToPaperCollections(renames);
        }
      })
      .finally(() => {
        setCollectionsSettled(true);
      });

    const storedQueries = readStoredJson<FocusQueryRecord[]>(
      STORAGE_KEYS.customQueries
    );
    if (storedQueries && storedQueries.length > 0) {
      setCustomQueries(storedQueries);
    }

    void fetchQueries().then((remote) => {
      if (!remote) return;
      setCustomQueries(() => {
        writeStoredJson(STORAGE_KEYS.customQueries, remote);
        return remote;
      });
    });
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const activeCustomQuery = useMemo(
    () => customQueries.find((q) => q.id === activeStreamId) ?? null,
    [customQueries, activeStreamId]
  );

  // Cursor = the server's own clock from the last delta (null → full sync). The browser clock is
  // never used: a fast or slow clock skipped or repeated changes.
  const lastSyncTsRef = useRef<string | null>(null);

  const applySyncDelta = useCallback((delta: SyncDeltaResponse) => {
    const setFlag = (
      key: "liked" | "bookmarked" | "saved",
      setter: React.Dispatch<React.SetStateAction<Record<string, boolean>>>,
      storageKey: string
    ) => {
      const states = (delta.paper_states ?? []).filter((st) => typeof st[key] === "boolean");
      if (states.length === 0) return;
      setter((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const st of states) {
          if (Boolean(next[st.paper_id]) !== st[key]) {
            next[st.paper_id] = st[key] as boolean;
            changed = true;
          }
        }
        if (!changed) return prev;
        writeStoredJson(storageKey, next);
        return next;
      });
    };
    setFlag("liked", setLikedIds, STORAGE_KEYS.liked);
    setFlag("bookmarked", setBookmarkedIds, STORAGE_KEYS.bookmarked);
    setFlag("saved", setSavedIds, STORAGE_KEYS.saved);

    const cols = delta.collections ?? [];
    if (cols.length > 0) {
      setCollections((prev) => {
        let next = [...prev];
        for (const col of cols) {
          if (col.is_deleted) {
            next = next.filter((c) => c.id !== col.id);
          } else if (next.some((c) => c.id === col.id)) {
            next = next.map((c) => (c.id === col.id ? { ...c, name: col.name } : c));
          } else {
            next.push({ id: col.id, name: col.name });
          }
        }
        writeStoredJson(STORAGE_KEYS.collections, next);
        return next;
      });
    }

    const items = delta.collection_items ?? [];
    if (items.length > 0) {
      const deletedCols = new Set(cols.filter((c) => c.is_deleted).map((c) => c.id));
      setPaperCollections((prev) => {
        const next = { ...prev };
        for (const it of items) {
          const current = new Set(next[it.paper_id] ?? []);
          if (it.is_deleted || deletedCols.has(it.collection_id)) current.delete(it.collection_id);
          else current.add(it.collection_id);
          next[it.paper_id] = [...current];
        }
        writeStoredJson(STORAGE_KEYS.paperCollections, next);
        return next;
      });
      const live = items.filter((it) => !it.is_deleted);
      if (live.length > 0) {
        setPaperNotes((prev) => {
          const next = { ...prev };
          for (const it of live) if (it.note_markdown) next[it.paper_id] = it.note_markdown;
          writeStoredJson(STORAGE_KEYS.paperNotes, next);
          return next;
        });
        setPaperTags((prev) => {
          const next = { ...prev };
          for (const it of live) if (it.tags && it.tags.length > 0) next[it.paper_id] = it.tags;
          writeStoredJson(STORAGE_KEYS.paperTags, next);
          return next;
        });
      }
    }

    const queries = delta.feed_queries ?? [];
    if (queries.length > 0) {
      setCustomQueries((prev) => {
        let next = [...prev];
        for (const q of queries) {
          next = next.filter((existing) => existing.id !== q.id);
          if (q.is_active !== false) {
            next.push({ id: q.id, title: q.title, query_text: q.query_text, filters: q.filters });
          }
        }
        writeStoredJson(STORAGE_KEYS.customQueries, next);
        return next;
      });
    }
  }, []);

  const handleSyncDelta = useCallback(async () => {
    const delta = await fetchSyncDelta(lastSyncTsRef.current, getDeviceId());
    if (!delta) return;
    if (delta.server_ts) lastSyncTsRef.current = delta.server_ts;
    applySyncDelta(delta);
  }, [applySyncDelta]);

  // Pull what changed on other devices while this tab was closed (and again after signing in/out);
  // the live stream only reports changes made while the page is open.
  useEffect(() => {
    const full = () => {
      lastSyncTsRef.current = null;
      void handleSyncDelta();
    };
    full();
    window.addEventListener("lekt-session-change", full);
    return () => window.removeEventListener("lekt-session-change", full);
  }, [handleSyncDelta]);

  useEffect(() => {
    const stored = readStoredJson<FeedItem[]>(STORAGE_KEYS.knownItems);
    if (Array.isArray(stored) && stored.length > 0) {
      setKnownItems((prev) => {
        const next = { ...prev };
        for (const item of stored) if (item?.paper?.id && !next[item.paper.id]) next[item.paper.id] = item;
        return next;
      });
    }
    void fetchStats().then((s) => s && setStats(s));
  }, []);

  const sourcesKey = useMemo(
    () => [...selectedSources].sort().join(","),
    [selectedSources]
  );

  const streamCacheKey = `${STREAM_CACHE_PREFIX}${activeStreamId}:${sourcesKey}:${sort}:${debouncedSearch}`;
  const currentStream =
    streamState && streamState.key === streamCacheKey ? streamState : null;
  const [collectionsSettled, setCollectionsSettled] = useState(false);
  const loadingMoreRef = useRef(false);
  const loadMoreAbortRef = useRef<AbortController | null>(null);
  const streamItems = currentStream?.items ?? null;
  const streamTotal = currentStream?.total ?? null;
  const nextCursor = currentStream?.nextCursor ?? null;

  useEffect(() => {
    return () => {
      loadMoreAbortRef.current?.abort();
    };
  }, [streamCacheKey]);

  useEffect(() => {
    if (!streamItems || streamItems.length === 0) return;
    setKnownItems((prev) => {
      const next = { ...prev };
      for (const item of streamItems) next[item.paper.id] = item;
      const protectedIds = new Set<string>([
        ...Object.keys(bookmarkedIds).filter((id) => bookmarkedIds[id]),
        ...Object.keys(savedIds).filter((id) => savedIds[id]),
        ...Object.keys(paperCollections),
      ]);
      const all = Object.values(next);
      const pinned = all.filter((i) => protectedIds.has(i.paper.id));
      const evictable = all
        .filter((i) => !protectedIds.has(i.paper.id))
        .sort((a, b) => (b.paper.published_at ?? "").localeCompare(a.paper.published_at ?? ""))
        .slice(0, Math.max(0, MAX_KNOWN_ITEMS - pinned.length));
      const trimmed = [...pinned, ...evictable];
      writeStoredJson(STORAGE_KEYS.knownItems, trimmed);
      return Object.fromEntries(trimmed.map((i) => [i.paper.id, i]));
    });
  }, [streamItems, bookmarkedIds, savedIds, paperCollections]);

  useSyncStream({
    onDelta: () => {
      void handleSyncDelta();
    },
  });

  // Fetch page 1 of the active stream whenever stream, sources, sort, or search changes
  useEffect(() => {
    if (activeView !== "feed") return;
    const reqId = ++streamRequestIdRef.current;
    const controller = new AbortController();

    let shownItems: FeedItem[] | null = null;
    let sessionHitNextCursor: string | null = null;

    if (typeof window !== "undefined") {
      const sessionHit = readStreamSessionCache(window.sessionStorage, streamCacheKey);
      if (sessionHit) {
        shownItems = sessionHit.response.items;
        sessionHitNextCursor = sessionHit.response.next_cursor;
        setStreamState({
          key: streamCacheKey,
          items: sessionHit.response.items,
          nextCursor: sessionHit.response.next_cursor,
          total: sessionHit.response.total,
        });
        setStreamOffline(false);
        if (activeStreamId === "all" && selectedSources.length === 0 && !debouncedSearch) {
          setAllPapersTotal(sessionHit.response.total);
        }
        if (sessionHit.isFresh) {
          setIsLoadingFeed(false);
          return () => controller.abort();
        }
      }
    }

    const isDefaultView =
      activeStreamId === "all" && selectedSources.length === 0 && !debouncedSearch && sort === "relevance";
    if (!shownItems && isDefaultView) {
      const snap = readStoredJson<LastFeedSnapshot>(STORAGE_KEYS.lastFeed);
      if (
        snap &&
        Date.now() - snap.savedAt < LAST_FEED_MAX_AGE_MS &&
        Array.isArray(snap.res?.items) &&
        snap.res.items.length > 0
      ) {
        shownItems = snap.res.items;
        setStreamState({
          key: streamCacheKey,
          items: snap.res.items,
          nextCursor: snap.res.next_cursor ?? null,
          total: snap.res.total,
        });
        setAllPapersTotal(snap.res.total);
      }
    }

    setStreamOffline(false);
    setIsLoadingFeed(shownItems === null);
    setIsLoadingMore(false);
    setPendingFresh(null);

    void fetchStreamPapers({
      streamId: activeStreamId,
      sources: selectedSources,
      sort,
      q: debouncedSearch,
      limit: 15,
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted || reqId !== streamRequestIdRef.current) return;
        if (res) {
          let cachedPayload: StreamFeedResponse = res;
          if (res.items.length > 0 && shownItems && !sameTopIds(shownItems, res.items)) {
            setPendingFresh({ key: streamCacheKey, res });
          } else if (
            shownItems &&
            res.items.length > 0 &&
            shownItems.length > res.items.length &&
            sameTopIds(shownItems, res.items)
          ) {
            cachedPayload = {
              items: shownItems,
              next_cursor: sessionHitNextCursor ?? res.next_cursor,
              total: res.total,
            };
            setStreamState({
              key: streamCacheKey,
              items: cachedPayload.items,
              nextCursor: cachedPayload.next_cursor,
              total: cachedPayload.total,
            });
          } else {
            setStreamState({
              key: streamCacheKey,
              items: res.items,
              nextCursor: res.next_cursor,
              total: res.total,
            });
          }
          setStreamOffline(false);
          if (activeStreamId === "all" && selectedSources.length === 0 && !debouncedSearch) {
            setAllPapersTotal(res.total);
          }
          if (isDefaultView && res.items.length > 0) {
            writeStoredJson(STORAGE_KEYS.lastFeed, { savedAt: Date.now(), res } satisfies LastFeedSnapshot);
          }
          if (typeof window !== "undefined") {
            writeStreamSessionCache(window.sessionStorage, streamCacheKey, cachedPayload);
          }
        } else if (!shownItems) {
          setStreamOffline(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && reqId === streamRequestIdRef.current) {
          setIsLoadingFeed(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [
    activeView,
    activeStreamId,
    selectedSources,
    sourcesKey,
    sort,
    debouncedSearch,
    streamCacheKey,
    streamRefreshNonce,
  ]);

  const loadMore = useCallback(async () => {
    if (
      activeView !== "feed" ||
      !nextCursor ||
      isLoadingFeed ||
      isLoadingMore ||
      loadingMoreRef.current
    ) {
      return;
    }
    const reqId = streamRequestIdRef.current;
    loadingMoreRef.current = true;
    loadMoreAbortRef.current?.abort();
    const ac = new AbortController();
    loadMoreAbortRef.current = ac;
    setIsLoadingMore(true);
    try {
      const res = await fetchStreamPapers({
        streamId: activeStreamId,
        sources: selectedSources,
        sort,
        q: debouncedSearch,
        cursor: nextCursor,
        limit: 15,
        signal: ac.signal,
      });
      if (!res || ac.signal.aborted || reqId !== streamRequestIdRef.current) return;
      setStreamState((prev) => {
        const existing = prev && prev.key === streamCacheKey ? prev.items : [];
        const seen = new Set(existing.map((i) => i.paper.id));
        const merged = [...existing, ...res.items.filter((i) => !seen.has(i.paper.id))];
        if (typeof window !== "undefined") {
          writeStreamSessionCache(window.sessionStorage, streamCacheKey, {
            items: merged,
            next_cursor: res.next_cursor,
            total: res.total,
          });
        }
        return {
          key: streamCacheKey,
          items: merged,
          nextCursor: res.next_cursor,
          total: res.total,
        };
      });
    } finally {
      loadingMoreRef.current = false;
      if (loadMoreAbortRef.current === ac) {
        loadMoreAbortRef.current = null;
      }
      if (reqId === streamRequestIdRef.current) {
        setIsLoadingMore(false);
      }
    }
  }, [
    activeView,
    nextCursor,
    isLoadingFeed,
    isLoadingMore,
    activeStreamId,
    selectedSources,
    sort,
    debouncedSearch,
    streamCacheKey,
  ]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (
      !el ||
      activeView !== "feed" ||
      !nextCursor ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMore();
        }
      },
      { rootMargin: "300px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeView, nextCursor, loadMore]);

  const handleToggleLike = (paperId: string) => {
    const nextValue = !likedIds[paperId];
    setLikedIds((prev) => {
      const next = { ...prev, [paperId]: nextValue };
      writeStoredJson(STORAGE_KEYS.liked, next);
      return next;
    });
    void sendInteraction(paperId, nextValue ? "like" : "unlike");
  };

  const handleToggleBookmark = (paperId: string) => {
    const nextValue = !bookmarkedIds[paperId];
    setBookmarkedIds((prev) => {
      const next = { ...prev, [paperId]: nextValue };
      writeStoredJson(STORAGE_KEYS.bookmarked, next);
      return next;
    });
    void sendInteraction(paperId, nextValue ? "bookmark" : "unbookmark");
  };

  const handleMuteTopic = (category: string | undefined) => {
    if (!category) return;
    setMutedCategories((prev) => ({ ...prev, [category]: true }));
  };

  const handleAddCollection = (name: string): CollectionRecord | null => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const existing = collections.find(
      (c) => c.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (existing) return existing;

    const created: CollectionRecord = { id: newUuid(), name: trimmed };
    setCollections((prev) => {
      const next = [...prev, created];
      writeStoredJson(STORAGE_KEYS.collections, next);
      return next;
    });
    void createCollection(created.id, created.name);
    return created;
  };

  /** Give slug-id collections (the starter suggestions, or ones made before collections synced) a
   * UUID and create them on the server; returns the old → new id map. */
  const materializeCollections = (
    ids: string[],
    known: CollectionRecord[] = collections
  ): { renames: Record<string, string>; ready: Record<string, Promise<boolean>> } => {
    const renames: Record<string, string> = {};
    const ready: Record<string, Promise<boolean>> = {};
    const uniqueIds = Array.from(new Set(ids));
    for (const id of uniqueIds) {
      if (isServerId(id)) continue;
      const name = known.find((c) => c.id === id)?.name ?? "Saved";
      const existingServer = known.find(
        (c) => isServerId(c.id) && c.name.trim().toLowerCase() === name.trim().toLowerCase()
      );
      if (existingServer) {
        renames[id] = existingServer.id;
        ready[existingServer.id] = Promise.resolve(true);
        continue;
      }
      const fresh = newUuid();
      renames[id] = fresh;
      ready[fresh] = createCollection(fresh, name);
    }
    if (Object.keys(renames).length === 0) return { renames, ready };
    setCollections((prev) => {
      const mapped = prev.map((c) => (renames[c.id] ? { ...c, id: renames[c.id] } : c));
      const seenIds = new Set<string>();
      const next = mapped.filter((c) => {
        if (seenIds.has(c.id)) return false;
        seenIds.add(c.id);
        return true;
      });
      writeStoredJson(STORAGE_KEYS.collections, next);
      return next;
    });
    setPaperCollections((prev) => {
      const next: Record<string, string[]> = {};
      for (const [paperId, colIds] of Object.entries(prev)) {
        next[paperId] = Array.from(new Set(colIds.map((id) => renames[id] ?? id)));
      }
      writeStoredJson(STORAGE_KEYS.paperCollections, next);
      return next;
    });
    if (activeCollectionId && renames[activeCollectionId]) {
      setActiveCollectionId(renames[activeCollectionId]);
    }
    return { renames, ready };
  };

  // One-time migration of collections saved before they synced: slug ids that hold papers move to
  // UUIDs and are pushed to the server with their papers, notes and tags.
  const migratedRef = useRef(false);
  useEffect(() => {
    if (migratedRef.current || !collectionsSettled) return;
    const stored = readStoredJson<Record<string, string[]>>(STORAGE_KEYS.paperCollections) ?? {};
    const used = new Set(Object.values(stored).flat().filter((id) => !isServerId(id)));
    migratedRef.current = true;
    if (used.size === 0) return;
    const storedCols = readStoredJson<CollectionRecord[]>(STORAGE_KEYS.collections) ?? [];
    const { renames, ready } = materializeCollections(
      [...used],
      [...collections, ...DEFAULT_COLLECTIONS, ...storedCols],
    );
    const notes = readStoredJson<Record<string, string>>(STORAGE_KEYS.paperNotes) ?? {};
    const tags = readStoredJson<Record<string, string[]>>(STORAGE_KEYS.paperTags) ?? {};
    for (const [paperId, colIds] of Object.entries(stored)) {
      for (const id of colIds) {
        const target = renames[id];
        if (target) {
          void ready[target].then((ok) => {
            if (!ok) return;
            return savePaperToCollection(
              target,
              paperId,
              notes[paperId] ?? "",
              tags[paperId] ?? [],
            );
          });
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collections, collectionsSettled]);

  const handleSaveModalConfirm = (data: {
    collectionIds: string[];
    tags: string[];
    note: string;
  }) => {
    if (!saveModalPaperId) return;
    const paperId = saveModalPaperId;
    const { renames, ready } = materializeCollections(data.collectionIds);
    const collectionIds = data.collectionIds.map((id) => renames[id] ?? id);
    const removedIds = (paperCollections[paperId] ?? []).filter(
      (id) => !collectionIds.includes(id) && isServerId(id)
    );
    data = { ...data, collectionIds };
    const isSaved = data.collectionIds.length > 0;

    setPaperCollections((prev) => {
      const next = { ...prev, [paperId]: data.collectionIds };
      writeStoredJson(STORAGE_KEYS.paperCollections, next);
      return next;
    });

    setSavedIds((prev) => {
      const next = { ...prev, [paperId]: isSaved };
      writeStoredJson(STORAGE_KEYS.saved, next);
      return next;
    });

    setPaperTags((prev) => {
      const next = { ...prev, [paperId]: data.tags };
      writeStoredJson(STORAGE_KEYS.paperTags, next);
      return next;
    });

    setPaperNotes((prev) => {
      const next = { ...prev, [paperId]: data.note };
      writeStoredJson(STORAGE_KEYS.paperNotes, next);
      return next;
    });

    void sendInteraction(paperId, isSaved ? "save" : "unsave");
    for (const collectionId of data.collectionIds) {
      // A just-materialized collection must exist on the server before its first item.
      const created = ready[collectionId] ?? Promise.resolve(true);
      void created.then(() => savePaperToCollection(collectionId, paperId, data.note, data.tags));
    }
    for (const collectionId of removedIds) {
      void removePaperFromCollection(collectionId, paperId);
    }

    setSaveModalPaperId(null);
  };

  const handleNoteChange = (paperId: string, note: string) => {
    setPaperNotes((prev) => {
      const next = { ...prev, [paperId]: note };
      writeStoredJson(STORAGE_KEYS.paperNotes, next);
      return next;
    });
  };

  const handleCreateQuery = async (payload: {
    title: string;
    query_text: string;
  }) => {
    const filters = {
      categories: [],
      oa_only: true,
    };
    const remote = await createQuery({
      title: payload.title,
      query_text: payload.query_text,
      filters,
    });
    const baseId = slugifyCollectionName(payload.title);
    const localId = customQueries.some((q) => q.id === baseId)
      ? `${baseId}-${Date.now()}`
      : baseId;
    const created: FocusQueryRecord = remote ?? {
      id: localId,
      title: payload.title,
      query_text: payload.query_text,
      filters,
    };

    setCustomQueries((prev) => {
      const next = prev.some((q) => q.id === created.id)
        ? prev
        : [...prev, created];
      writeStoredJson(STORAGE_KEYS.customQueries, next);
      return next;
    });
    clearStreamSessionCache(created.id);
    setActiveView("feed");
    setSort("relevance");
    setActiveStreamId(created.id);
  };

  const handleUpdateQuery = async (
    queryId: string,
    payload: { title: string; query_text: string }
  ) => {
    const updated = await updateQuery(queryId, payload);
    if (!updated) return;
    setCustomQueries((prev) => {
      const next = prev.map((q) => (q.id === queryId ? updated : q));
      writeStoredJson(STORAGE_KEYS.customQueries, next);
      return next;
    });
    clearStreamSessionCache(queryId);
    if (activeStreamId === queryId) {
      setStreamRefreshNonce((n) => n + 1);
    }
  };

  const handleDeleteQuery = async (queryId: string) => {
    const ok = await deleteQuery(queryId);
    if (!ok) return;
    setCustomQueries((prev) => {
      const next = prev.filter((q) => q.id !== queryId);
      writeStoredJson(STORAGE_KEYS.customQueries, next);
      return next;
    });
    clearStreamSessionCache(queryId);
    if (activeStreamId === queryId) {
      setActiveStreamId("all");
    }
  };

  const toggleSource = (source: PaperSource) => {
    setSelectedSources((prev) =>
      prev.includes(source) ? prev.filter((s) => s !== source) : [...prev, source]
    );
  };

  const openReader = (id: string) => {
    setReadIds((prev) => ({ ...prev, [id]: true }));
    void sendInteraction(id, "expand", {
      feedQueryId: activeCustomQuery?.id ?? null,
    });
    router.push(`/paper/${id}`);
  };

  const collectionCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const col of collections) {
      // count membership itself, not just papers that happen to be loaded
      counts[col.id] = Object.values(paperCollections).filter((ids) =>
        ids?.includes(col.id)
      ).length;
    }
    return counts;
  }, [collections, paperCollections]);

  // The old cold-boot path showed the whole localStorage pool in client-side order, then the
  // server's ranking replaced it a second later (the feed visibly reshuffled). The server-ordered
  // snapshot (STORAGE_KEYS.lastFeed) replaces it.
  const canShowColdBootCache = false;

  useEffect(() => {
    if (!isLoadingFeed) {
      setSkeletonDue(false);
      return;
    }
    const t = window.setTimeout(() => setSkeletonDue(true), SKELETON_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [isLoadingFeed]);

  const showFreshPapers = () => {
    if (!pendingFresh) return;
    const { key, res } = pendingFresh;
    setStreamState({ key, items: res.items, nextCursor: res.next_cursor, total: res.total });
    setPendingFresh(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const freshCount =
    pendingFresh && pendingFresh.key === streamCacheKey && streamItems
      ? pendingFresh.res.items.filter((i) => !streamItems.some((s) => s.paper.id === i.paper.id)).length
      : 0;
  const hasPendingFresh = pendingFresh !== null && pendingFresh.key === streamCacheKey;

  const visibleItems = useMemo(() => {
    const usingServerStream = activeView === "feed" && streamItems !== null;
    if (activeView === "feed" && !usingServerStream && !streamOffline && !canShowColdBootCache) {
      return [];
    }
    const sourceItems = usingServerStream ? streamItems : items;

    let list = sourceItems.filter((item) => {
      const primaryCat = item.paper.categories[0];
      return !(primaryCat && mutedCategories[primaryCat]);
    });

    if (activeView === "queue") {
      list = list.filter((item) => bookmarkedIds[item.paper.id]);
    } else if (activeView === "library") {
      if (activeCollectionId) {
        list = list.filter((item) =>
          paperCollections[item.paper.id]?.includes(activeCollectionId)
        );
      } else {
        list = list.filter((item) => savedIds[item.paper.id]);
      }
    } else if (!usingServerStream) {
      // Offline / fallback path if API is unreachable
      if (selectedSources.length > 0) {
        list = list.filter((item) =>
          item.paper.sources.some((s) =>
            selectedSources.includes(s as PaperSource)
          )
        );
      }
      if (activeCustomQuery) {
        list = list.filter((item) => matchesCustomQuery(item, activeCustomQuery));
      }
    }

    if (!usingServerStream) {
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        list = list.filter(
          (item) =>
            item.paper.title.toLowerCase().includes(q) ||
            item.card.hook.text.toLowerCase().includes(q) ||
            item.paper.authors.some((a) => a.name.toLowerCase().includes(q))
        );
      }
      return sortFeedItems(list, sort);
    }

    return list;
  }, [
    items,
    streamItems,
    streamOffline,
    canShowColdBootCache,
    mutedCategories,
    activeView,
    activeCollectionId,
    activeCustomQuery,
    selectedSources,
    bookmarkedIds,
    savedIds,
    paperCollections,
    searchQuery,
    sort,
  ]);

  // Index of the first paper older than a week in the default ranked feed (-1: no marker).
  const caughtUpIndex = useMemo(() => {
    if (activeView !== "feed" || activeStreamId !== "all" || debouncedSearch) return -1;
    if (sort !== "relevance" && sort !== "newest") return -1;
    const cutoff = Date.now() - CAUGHT_UP_DAYS * 86_400_000;
    const idx = visibleItems.findIndex((it) => Date.parse(it.paper.published_at) < cutoff);
    return idx > 0 ? idx : -1;
  }, [activeView, activeStreamId, debouncedSearch, sort, visibleItems]);

  const readerItem = useMemo(
    () => items.find((i) => i.paper.id === readerPaperId) ?? null,
    [items, readerPaperId]
  );

  const saveModalItem = useMemo(
    () => items.find((i) => i.paper.id === saveModalPaperId) ?? null,
    [items, saveModalPaperId]
  );

  const queueCount = Object.values(bookmarkedIds).filter(Boolean).length;
  const savedCount = Object.values(savedIds).filter(Boolean).length;
  const readCount = Object.values(readIds).filter(Boolean).length;
  const mutedCount = Object.values(mutedCategories).filter(Boolean).length;

  const activeCollection = activeCollectionId
    ? collections.find((c) => c.id === activeCollectionId)
    : null;

  // null = not known yet (cold API, nothing cached): show "—", never a misleading 0.
  const allPapersCount: number | null = allPapersTotal ?? stats?.total_papers ?? null;
  const unfilteredAll =
    activeStreamId === "all" && selectedSources.length === 0 && !debouncedSearch;
  // visibleItems is only the loaded page (15 at a time), so it is never the total of a feed view.
  const displayTotal: number | null =
    activeView !== "feed"
      ? visibleItems.length
      : streamTotal ?? (unfilteredAll ? allPapersCount : null);

  const viewTitle =
    activeView === "queue"
      ? "Reading Queue"
      : activeView === "library"
        ? activeCollection
          ? activeCollection.name
          : "Library"
        : activeCustomQuery
          ? activeCustomQuery.title
          : "All Papers";

  return (
    <div className="flex min-h-screen bg-canvas text-textPrimary">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        activeStreamId={activeStreamId}
        onSelectStream={setActiveStreamId}
        customQueries={customQueries}
        onCreateQuery={handleCreateQuery}
        onUpdateQuery={handleUpdateQuery}
        onDeleteQuery={handleDeleteQuery}
        collections={collections}
        activeCollectionId={activeCollectionId}
        onSelectCollection={setActiveCollectionId}
        collectionCounts={collectionCounts}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        allPapersCount={allPapersCount}
        queueCount={queueCount}
        savedCount={savedCount}
        readCount={readCount}
        totalCount={allPapersCount}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      {/* Center Feed Column */}
      <main className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-[640px] px-4 py-6 sm:px-6">
          {/* Stream Toolbar */}
          <div className="mb-5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(true)}
                  aria-label="Open navigation"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-borderSubtle bg-surface text-textSecondary lg:hidden"
                >
                  <Menu className="h-4 w-4" />
                </button>
                <h1 className="text-[15px] font-medium text-textPrimary">
                  {viewTitle}
                </h1>
                <span className="font-mono text-[11px] tabular-nums text-textMuted">
                  {displayTotal === null
                    ? isLoadingFeed
                      ? "Loading…"
                      : ""
                    : `${displayTotal} ${displayTotal === 1 ? "paper" : "papers"}`}
                </span>
                {mutedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setMutedCategories({})}
                    className="rounded-md bg-elevated px-2 py-0.5 font-mono text-[10.5px] text-textMuted lekt-ease transition-colors hover:text-textPrimary"
                  >
                    {mutedCount} muted · Reset
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <label htmlFor="feed-sort" className="sr-only">
                  Sort papers
                </label>
                <select
                  id="feed-sort"
                  aria-label="Sort papers"
                  value={sort}
                  onChange={(e) => setSort(e.target.value as StreamSort)}
                  className="h-7 rounded-lg border border-borderSubtle bg-surface px-2.5 text-[11.5px] font-medium text-textPrimary focus:border-accentFocus/50 focus:outline-none"
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      Sort: {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {activeView === "feed" && (
              <div
                role="group"
                aria-label="Filter by source"
                className="flex flex-wrap items-center gap-1.5"
              >
                <button
                  type="button"
                  onClick={() => setSelectedSources([])}
                  aria-pressed={selectedSources.length === 0}
                  className={`rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium lekt-ease transition-colors ${
                    selectedSources.length === 0
                      ? "border-textPrimary bg-textPrimary text-canvas"
                      : "border-borderSubtle bg-surface text-textSecondary hover:border-textPrimary/30 hover:text-textPrimary"
                  }`}
                >
                  All sources
                </button>
                {SOURCE_OPTIONS.map((opt) => {
                  const selected = selectedSources.includes(opt.key);
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => toggleSource(opt.key)}
                      aria-pressed={selected}
                      className={`rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium lekt-ease transition-colors ${
                        selected
                          ? "border-accentSignal/70 bg-accentSignal/15 text-accentSignal"
                          : "border-borderSubtle bg-surface text-textSecondary hover:border-textPrimary/30 hover:text-textPrimary"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {activeView === "feed" && hasPendingFresh && (
            <div className="sticky top-3 z-20 flex justify-center">
              <button
                type="button"
                onClick={showFreshPapers}
                className="rounded-full border border-accentSignal/70 bg-surface px-3.5 py-1 text-[12px] font-medium text-accentSignal shadow-md lekt-ease transition-colors hover:bg-elevated"
              >
                {freshCount > 0
                  ? `${freshCount} new ${freshCount === 1 ? "paper" : "papers"} · Show`
                  : "Updated ranking · Refresh"}
              </button>
            </div>
          )}

          {isLoadingFeed && visibleItems.length === 0 && !skeletonDue ? (
            <div aria-busy="true" className="min-h-[40vh]" />
          ) : isLoadingFeed && visibleItems.length === 0 ? (
            <div className="space-y-4">
              <p className="text-[12.5px] text-textMuted">
                Waking the server. The first load can take up to a minute; after that, papers open instantly.
              </p>
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="space-y-3 rounded-2xl border border-borderSubtle bg-surface p-6"
                >
                  <div className="h-3 w-40 animate-pulse rounded bg-elevated" />
                  <div className="h-6 w-4/5 animate-pulse rounded bg-elevated" />
                  <div className="h-4 w-full animate-pulse rounded bg-elevated" />
                  <div className="h-4 w-2/3 animate-pulse rounded bg-elevated" />
                </div>
              ))}
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="rounded-2xl border border-borderSubtle bg-surface px-6 py-12 text-center">
              <p className="text-[14px] font-medium text-textPrimary">
                Nothing matches
              </p>
              <p className="mt-1 text-[13px] text-textMuted">
                {searchQuery || selectedSources.length > 0
                  ? "Try clearing your search or source filters."
                  : activeView === "queue"
                    ? "Bookmark any paper card to add it to your reading queue."
                    : activeView === "library" && activeCollection
                      ? `Save a paper to "${activeCollection.name}" to see it here.`
                      : "Save a paper to organize it into your library."}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {visibleItems.flatMap((item, index) => [
                index === caughtUpIndex ? (
                  <CaughtUpMarker
                    key="caught-up"
                    freshCount={caughtUpIndex}
                    onSeen={() => {
                      const last = visibleItems[caughtUpIndex - 1];
                      if (last) void sendInteraction(last.paper.id, "feed_end");
                    }}
                  />
                ) : null,
                <PaperCard
                  key={item.paper.id}
                  item={item}
                  isActive={activeId === item.paper.id}
                  isReading={readerPaperId === item.paper.id}
                  liked={Boolean(likedIds[item.paper.id])}
                  bookmarked={Boolean(bookmarkedIds[item.paper.id])}
                  saved={Boolean(savedIds[item.paper.id])}
                  onActivate={() => setActiveId(item.paper.id)}
                  onOpenReader={() => openReader(item.paper.id)}
                  onExpand={() =>
                    void sendInteraction(item.paper.id, "expand", {
                      feedQueryId: activeCustomQuery?.id ?? null,
                    })
                  }
                  onDwell={(dwellMs) =>
                    void sendInteraction(item.paper.id, "dwell", {
                      feedQueryId: activeCustomQuery?.id ?? null,
                      dwellMs,
                    })
                  }
                  onToggleLike={() => handleToggleLike(item.paper.id)}
                  onToggleBookmark={() => handleToggleBookmark(item.paper.id)}
                  onToggleSave={() => setSaveModalPaperId(item.paper.id)}
                  onMuteTopic={() => handleMuteTopic(item.paper.categories[0])}
                  onEvent={(type, detail) =>
                    void sendInteraction(item.paper.id, type, {
                      feedQueryId: activeCustomQuery?.id ?? null,
                      detail: detail ?? null,
                    })
                  }
                />,
              ])}

              {activeView === "feed" && (
                <>
                  <div ref={sentinelRef} className="h-2" aria-hidden="true" />
                  {isLoadingMore && (
                    <div className="space-y-3" aria-label="Loading more papers">
                      {[0, 1].map((i) => (
                        <div
                          key={i}
                          className="space-y-2.5 rounded-2xl border border-borderSubtle bg-surface p-5"
                        >
                          <div className="h-3 w-36 animate-pulse rounded bg-elevated" />
                          <div className="h-5 w-3/4 animate-pulse rounded bg-elevated" />
                          <div className="h-4 w-full animate-pulse rounded bg-elevated" />
                        </div>
                      ))}
                    </div>
                  )}
                  {!isLoadingMore && nextCursor === null && (
                    <p className="py-4 text-center font-mono text-[11px] text-textMuted">
                      End of stream · {visibleItems.length}{" "}
                      {visibleItems.length === 1 ? "paper" : "papers"}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Right Split Reading Mode */}
      <ReaderPane
        item={readerItem}
        liked={readerItem ? Boolean(likedIds[readerItem.paper.id]) : false}
        bookmarked={
          readerItem ? Boolean(bookmarkedIds[readerItem.paper.id]) : false
        }
        saved={readerItem ? Boolean(savedIds[readerItem.paper.id]) : false}
        note={readerItem ? (paperNotes[readerItem.paper.id] ?? "") : ""}
        onNoteChange={(note) =>
          readerItem && handleNoteChange(readerItem.paper.id, note)
        }
        onToggleLike={() => readerItem && handleToggleLike(readerItem.paper.id)}
        onToggleBookmark={() =>
          readerItem && handleToggleBookmark(readerItem.paper.id)
        }
        onToggleSave={() =>
          readerItem && setSaveModalPaperId(readerItem.paper.id)
        }
        onMuteTopic={() =>
          readerItem && handleMuteTopic(readerItem.paper.categories[0])
        }
        onClose={() => setReaderPaperId(null)}
      />

      {/* Save to Library Modal */}
      <SaveModal
        open={Boolean(saveModalItem)}
        paperTitle={saveModalItem?.paper.title ?? ""}
        collections={collections}
        initialCollectionIds={
          saveModalItem ? (paperCollections[saveModalItem.paper.id] ?? []) : []
        }
        initialTags={
          saveModalItem ? (paperTags[saveModalItem.paper.id] ?? []) : []
        }
        initialNote={
          saveModalItem ? (paperNotes[saveModalItem.paper.id] ?? "") : ""
        }
        onAddCollection={handleAddCollection}
        onSave={handleSaveModalConfirm}
        onClose={() => setSaveModalPaperId(null)}
      />
    </div>
  );
}
