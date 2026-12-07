"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Menu } from "lucide-react";
import type { FeedItem } from "@lekt/shared";
import {
  createQuery,
  fetchCollections,
  fetchFeed,
  fetchQueries,
  fetchStats,
  fetchSyncDelta,
  getDeviceId,
  savePaperToCollection,
  sendInteraction,
  type CollectionRecord,
  type FeedStats,
  type FocusQueryRecord,
  type RankingMode,
} from "../lib/api";
import { useSyncStream } from "../lib/useSyncStream";
import { PaperCard } from "./PaperCard";
import { ReaderPane } from "./ReaderPane";
import { SaveModal } from "./SaveModal";
import { FOCUS_TOPICS, Sidebar, type NavView } from "./Sidebar";

interface FeedListProps {
  items: FeedItem[];
}

const DEFAULT_COLLECTIONS: CollectionRecord[] = [
  { id: "kv-cache-attention", name: "KV-Cache & Attention" },
  { id: "speculative-decoding", name: "Speculative Decoding" },
  { id: "test-time-compute", name: "Test-Time Compute" },
];

const RANKING_MODES: ReadonlyArray<{ key: RankingMode; label: string }> = [
  { key: "trending", label: "Trending" },
  { key: "balanced", label: "Balanced" },
  { key: "deep", label: "Deep" },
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
} as const;

const MAX_KNOWN_ITEMS = 300;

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

function sortFeedItems(list: FeedItem[], mode: RankingMode): FeedItem[] {
  const copy = [...list];
  if (mode === "trending") {
    return copy.sort(
      (a, b) =>
        new Date(b.paper.published_at).getTime() -
        new Date(a.paper.published_at).getTime()
    );
  }
  if (mode === "deep") {
    return copy.sort((a, b) => {
      const scoreB =
        b.paper.influential_citation_count * 2 + b.paper.citation_count;
      const scoreA =
        a.paper.influential_citation_count * 2 + a.paper.citation_count;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return b.paper.read_time_minutes - a.paper.read_time_minutes;
    });
  }
  return copy.sort((a, b) => b.ranking_meta.score - a.ranking_meta.score);
}

export function FeedList({ items: initialItems }: FeedListProps) {
  const router = useRouter();
  const [activeView, setActiveView] = useState<NavView>("feed");
  const [activeTopicId, setActiveTopicId] = useState<string>("all");
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [rankingMode, setRankingMode] = useState<RankingMode>("balanced");
  const [customQueries, setCustomQueries] = useState<FocusQueryRecord[]>([]);
  const [remoteFeedItems, setRemoteFeedItems] = useState<FeedItem[] | null>(
    null
  );
  const [isLoadingFeed, setIsLoadingFeed] = useState<boolean>(initialItems.length === 0);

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

    const storedCollections = readStoredJson<CollectionRecord[]>(
      STORAGE_KEYS.collections
    );
    if (storedCollections && storedCollections.length > 0) {
      setCollections((prev) => {
        const merged = [...prev];
        for (const col of storedCollections) {
          if (!merged.some((m) => m.id === col.id)) {
            merged.push(col);
          }
        }
        return merged;
      });
    }

    void fetchCollections().then((remote) => {
      if (!remote || remote.length === 0) return;
      setCollections((prev) => {
        const merged = [...prev];
        for (const col of remote) {
          if (
            !merged.some(
              (m) =>
                m.id === col.id ||
                m.name.toLowerCase() === col.name.toLowerCase()
            )
          ) {
            merged.push(col);
          }
        }
        return merged;
      });
    });

    const storedQueries = readStoredJson<FocusQueryRecord[]>(
      STORAGE_KEYS.customQueries
    );
    if (storedQueries && storedQueries.length > 0) {
      setCustomQueries(storedQueries);
    }

    void fetchQueries().then((remote) => {
      if (!remote || remote.length === 0) return;
      setCustomQueries((prev) => {
        const merged = [...prev];
        for (const q of remote) {
          if (
            !merged.some(
              (m) =>
                m.id === q.id ||
                m.title.toLowerCase() === q.title.toLowerCase()
            )
          ) {
            merged.push(q);
          }
        }
        writeStoredJson(STORAGE_KEYS.customQueries, merged);
        return merged;
      });
    });
  }, []);

  const activeCustomQuery = useMemo(
    () => customQueries.find((q) => q.id === activeTopicId) ?? null,
    [customQueries, activeTopicId]
  );

  const lastSyncTsRef = useRef<string>(new Date().toISOString());

  const handleSyncDelta = useCallback(async () => {
    const delta = await fetchSyncDelta(lastSyncTsRef.current, getDeviceId());
    if (!delta) return;

    if (delta.server_ts) {
      lastSyncTsRef.current = delta.server_ts;
    } else {
      lastSyncTsRef.current = new Date().toISOString();
    }

    const paperStates = delta.paper_states;
    if (paperStates && paperStates.length > 0) {
      setLikedIds((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const state of paperStates) {
          if (typeof state.liked === "boolean" && next[state.paper_id] !== state.liked) {
            next[state.paper_id] = state.liked;
            changed = true;
          }
        }
        if (changed) {
          writeStoredJson(STORAGE_KEYS.liked, next);
          return next;
        }
        return prev;
      });

      setBookmarkedIds((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const state of paperStates) {
          if (
            typeof state.bookmarked === "boolean" &&
            next[state.paper_id] !== state.bookmarked
          ) {
            next[state.paper_id] = state.bookmarked;
            changed = true;
          }
        }
        if (changed) {
          writeStoredJson(STORAGE_KEYS.bookmarked, next);
          return next;
        }
        return prev;
      });
    }
  }, []);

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

  useEffect(() => {
    if (!remoteFeedItems || remoteFeedItems.length === 0) return;
    setKnownItems((prev) => {
      const next = { ...prev };
      for (const item of remoteFeedItems) next[item.paper.id] = item;
      // keep the newest MAX_KNOWN_ITEMS so localStorage stays small
      const trimmed = Object.values(next)
        .sort((a, b) => b.paper.published_at.localeCompare(a.paper.published_at))
        .slice(0, MAX_KNOWN_ITEMS);
      writeStoredJson(STORAGE_KEYS.knownItems, trimmed);
      return Object.fromEntries(trimmed.map((i) => [i.paper.id, i]));
    });
  }, [remoteFeedItems]);

  useSyncStream({
    onDelta: () => {
      void handleSyncDelta();
    },
  });

  // Fetch server-ranked feed when ranking mode or active custom query changes (with sessionStorage cache so Back nav doesn't reload/shuffle)
  useEffect(() => {
    if (activeView !== "feed") return;
    let cancelled = false;
    const cacheKey = `lekt-feed-cache:${rankingMode}:${activeCustomQuery?.id ?? "default"}`;

    if (typeof window !== "undefined") {
      try {
        const raw = window.sessionStorage.getItem(cacheKey);
        if (raw) {
          const cached = JSON.parse(raw) as FeedItem[];
          if (Array.isArray(cached) && cached.length > 0) {
            setRemoteFeedItems(cached);
            setIsLoadingFeed(false);
            return;
          }
        }
      } catch {
        // ignore storage errors
      }
    }

    setIsLoadingFeed(items.length === 0);
    void fetchFeed({
      queryId: activeCustomQuery?.id,
      mode: rankingMode,
    })
      .then((remote) => {
        if (cancelled) return;
        if (remote && remote.length > 0) {
          setRemoteFeedItems(remote);
          if (typeof window !== "undefined") {
            try {
              window.sessionStorage.setItem(cacheKey, JSON.stringify(remote));
            } catch {
              // ignore storage quota errors
            }
          }
        } else {
          setRemoteFeedItems(null);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingFeed(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeView, activeCustomQuery?.id, rankingMode]);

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

    const baseId = slugifyCollectionName(trimmed);
    const id = collections.some((c) => c.id === baseId)
      ? `${baseId}-${Date.now()}`
      : baseId;
    const created: CollectionRecord = { id, name: trimmed };
    setCollections((prev) => {
      const next = [...prev, created];
      writeStoredJson(STORAGE_KEYS.collections, next);
      return next;
    });
    return created;
  };

  const handleSaveModalConfirm = (data: {
    collectionIds: string[];
    tags: string[];
    note: string;
  }) => {
    if (!saveModalPaperId) return;
    const paperId = saveModalPaperId;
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
      void savePaperToCollection(collectionId, paperId, data.note, data.tags);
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
    categories: string[];
  }) => {
    const filters = {
      categories: payload.categories,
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
    setActiveView("feed");
    setActiveTopicId(created.id);
  };

  const openReader = (id: string) => {
    setReadIds((prev) => ({ ...prev, [id]: true }));
    void sendInteraction(id, "expand", {
      feedQueryId: activeCustomQuery?.id ?? null,
    });
    router.push(`/paper/${id}`);
  };

  const activeTopic =
    FOCUS_TOPICS.find((t) => t.id === activeTopicId) ?? FOCUS_TOPICS[0];

  const topicCounts = useMemo(() => {
    const counts: Record<string, number> = { all: stats?.total_papers ?? items.length };
    for (const topic of FOCUS_TOPICS) {
      if (topic.categories.length === 0) continue;
      const loaded = items.filter((item) =>
        item.paper.categories.some((c) => topic.categories.includes(c))
      ).length;
      // server totals cover the whole library; single-category topics map 1:1
      const server = stats
        ? topic.categories.reduce((sum, c) => sum + (stats.categories[c] ?? 0), 0)
        : 0;
      counts[topic.id] = Math.max(server, loaded);
    }
    for (const query of customQueries) {
      counts[query.id] = items.filter((item) =>
        matchesCustomQuery(item, query)
      ).length;
    }
    return counts;
  }, [items, customQueries, stats]);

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

  const visibleItems = useMemo(() => {
    const sourceItems =
      activeView === "feed" && remoteFeedItems ? remoteFeedItems : items;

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
    } else if (activeCustomQuery) {
      if (!remoteFeedItems) {
        list = list.filter((item) => matchesCustomQuery(item, activeCustomQuery));
      }
    } else if (activeTopic.categories.length > 0) {
      list = list.filter((item) =>
        item.paper.categories.some((c) => activeTopic.categories.includes(c))
      );
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (item) =>
          item.paper.title.toLowerCase().includes(q) ||
          item.card.hook.text.toLowerCase().includes(q) ||
          item.paper.authors.some((a) => a.name.toLowerCase().includes(q))
      );
    }

    if (activeView === "feed" && remoteFeedItems) {
      return list;
    }
    return sortFeedItems(list, rankingMode);
  }, [
    items,
    remoteFeedItems,
    mutedCategories,
    activeView,
    activeCollectionId,
    activeCustomQuery,
    activeTopic,
    bookmarkedIds,
    savedIds,
    paperCollections,
    searchQuery,
    rankingMode,
  ]);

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

  const viewTitle =
    activeView === "queue"
      ? "Reading Queue"
      : activeView === "library"
        ? activeCollection
          ? activeCollection.name
          : "Library"
        : activeCustomQuery
          ? activeCustomQuery.title
          : activeTopic.label;

  return (
    <div className="flex min-h-screen bg-canvas text-textPrimary">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        activeTopicId={activeTopicId}
        onSelectTopic={setActiveTopicId}
        customQueries={customQueries}
        onCreateQuery={handleCreateQuery}
        collections={collections}
        activeCollectionId={activeCollectionId}
        onSelectCollection={setActiveCollectionId}
        collectionCounts={collectionCounts}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        topicCounts={topicCounts}
        queueCount={queueCount}
        savedCount={savedCount}
        readCount={readCount}
        totalCount={stats?.total_papers ?? items.length}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      {/* Center Feed Column */}
      <main className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-[640px] px-4 py-6 sm:px-6">
          {/* Quiet Context Bar */}
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-borderSubtle bg-surface text-textSecondary lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <h1 className="text-[14px] font-medium text-textPrimary">
                {viewTitle}
              </h1>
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

            <div className="flex items-center gap-3">
              <div
                role="group"
                aria-label="Ranking mode"
                className="inline-flex rounded-lg bg-elevated p-0.5"
              >
                {RANKING_MODES.map((mode) => {
                  const selected = rankingMode === mode.key;
                  return (
                    <button
                      key={mode.key}
                      type="button"
                      onClick={() => setRankingMode(mode.key)}
                      aria-pressed={selected}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium lekt-ease transition-all duration-150 ${
                        selected
                          ? "bg-surface text-textPrimary shadow-sm"
                          : "text-textMuted hover:text-textSecondary"
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>

              <span className="font-mono text-[11px] tabular-nums text-textMuted">
                {visibleItems.length}{" "}
                {visibleItems.length === 1 ? "paper" : "papers"}
              </span>
            </div>
          </div>

          {isLoadingFeed && visibleItems.length === 0 ? (
            <div className="space-y-4">
              <p className="text-[12.5px] text-textMuted">
                Loading papers from API (cold boots on Render can take up to 50s)...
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
                {searchQuery
                  ? "Try clearing your filter query."
                  : activeView === "queue"
                    ? "Bookmark any paper card to add it to your reading queue."
                    : activeView === "library" && activeCollection
                      ? `Save a paper to "${activeCollection.name}" to see it here.`
                      : "Save a paper to organize it into your library."}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {visibleItems.map((item) => (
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
                />
              ))}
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
