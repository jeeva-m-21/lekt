import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FeedItem, InteractionType } from "@lekt/shared";
import { loadSession } from "./auth";
import { DEFAULT_API_URL } from "./feedData";
import { kvGet, kvSet } from "./kv";
import {
  cacheBookmarkedCard,
  enqueueInteraction,
  flushOutbox,
  generateEventId,
  getBookmarkedCards,
  getOutboxCount,
  removeBookmarkedCard,
} from "./offlineStore";

export interface CollectionItem {
  id: string;
  name: string;
  description?: string;
}

const DEFAULT_COLLECTIONS: CollectionItem[] = [
  { id: "to-read", name: "To read", description: "Papers to come back to" },
  { id: "favourites", name: "Favourites", description: "The ones worth re-reading" },
];

interface PersistedLibrary {
  collections: CollectionItem[];
  paperCollections: Record<string, string[]>;
  likedIds: Record<string, boolean>;
  savedPapers: Record<string, FeedItem>;
}

const STORAGE_KEY = "library.v2";

interface LibraryContextValue extends PersistedLibrary {
  hydrated: boolean;
  bookmarkedIds: Record<string, boolean>;
  outboxCount: number;
  setLiked: (paperId: string, liked: boolean) => void;
  toggleLike: (item: FeedItem) => void;
  toggleBookmark: (item: FeedItem) => void;
  seedFromFeed: (items: FeedItem[]) => void;
  addCollection: (name: string) => CollectionItem | null;
  setPaperCollectionsForId: (item: FeedItem, collectionIds: string[]) => void;
  isPaperSaved: (paperId: string) => boolean;
  flush: () => Promise<void>;
}

const noop = () => {};
const LibraryContext = createContext<LibraryContextValue>({
  hydrated: false,
  collections: DEFAULT_COLLECTIONS,
  paperCollections: {},
  likedIds: {},
  savedPapers: {},
  bookmarkedIds: {},
  outboxCount: 0,
  setLiked: noop,
  toggleLike: noop,
  toggleBookmark: noop,
  seedFromFeed: noop,
  addCollection: () => null,
  setPaperCollectionsForId: noop,
  isPaperSaved: () => false,
  flush: async () => {},
});

function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || `collection-${Date.now()}`;
}

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<PersistedLibrary>({
    collections: DEFAULT_COLLECTIONS,
    paperCollections: {},
    likedIds: {},
    savedPapers: {},
  });
  const [hydrated, setHydrated] = useState(false);
  const [bookmarkedIds, setBookmarkedIds] = useState<Record<string, boolean>>({});
  const [outboxCount, setOutboxCount] = useState(0);
  const flushing = useRef(false);

  // Hydrate once from disk
  useEffect(() => {
    let active = true;
    void (async () => {
      const [persisted, cards, pending] = await Promise.all([
        kvGet<PersistedLibrary | null>(STORAGE_KEY, null),
        getBookmarkedCards(),
        getOutboxCount(),
      ]);
      if (!active) return;
      if (persisted) {
        setState((prev) => ({
          collections: persisted.collections?.length ? persisted.collections : prev.collections,
          paperCollections: { ...persisted.paperCollections, ...prev.paperCollections },
          likedIds: { ...persisted.likedIds, ...prev.likedIds },
          savedPapers: { ...persisted.savedPapers, ...prev.savedPapers },
        }));
      }
      const marks: Record<string, boolean> = {};
      for (const c of cards) marks[c.paper.id] = true;
      setBookmarkedIds((prev) => ({ ...marks, ...prev }));
      setOutboxCount(pending);
      setHydrated(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  // Persist after hydration
  useEffect(() => {
    if (hydrated) void kvSet(STORAGE_KEY, state);
  }, [state, hydrated]);

  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      await loadSession();
      const res = await flushOutbox(DEFAULT_API_URL);
      setOutboxCount(res.remaining);
    } finally {
      flushing.current = false;
    }
  }, []);

  const record = useCallback(
    async (paperId: string, type: InteractionType) => {
      await enqueueInteraction({
        id: generateEventId(),
        paper_id: paperId,
        feed_query_id: null,
        interaction_type: type,
        dwell_ms: null,
        client_ts: new Date().toISOString(),
      });
      setOutboxCount(await getOutboxCount());
      void flush();
    },
    [flush]
  );

  const setLiked = useCallback((paperId: string, liked: boolean) => {
    setState((prev) => ({ ...prev, likedIds: { ...prev.likedIds, [paperId]: liked } }));
  }, []);

  const toggleLike = useCallback(
    (item: FeedItem) => {
      const next = !state.likedIds[item.paper.id];
      setLiked(item.paper.id, next);
      void record(item.paper.id, next ? "like" : "unlike");
    },
    [state.likedIds, setLiked, record]
  );

  const toggleBookmark = useCallback(
    (item: FeedItem) => {
      const next = !bookmarkedIds[item.paper.id];
      setBookmarkedIds((prev) => ({ ...prev, [item.paper.id]: next }));
      void (next ? cacheBookmarkedCard(item) : removeBookmarkedCard(item.paper.id));
      void record(item.paper.id, next ? "bookmark" : "unbookmark");
    },
    [bookmarkedIds, record]
  );

  const seedFromFeed = useCallback((items: FeedItem[]) => {
    setState((prev) => {
      let changed = false;
      const likedIds = { ...prev.likedIds };
      const paperCollections = { ...prev.paperCollections };
      for (const item of items) {
        if (likedIds[item.paper.id] === undefined && item.user_state.liked) {
          likedIds[item.paper.id] = true;
          changed = true;
        }
        if (
          paperCollections[item.paper.id] === undefined &&
          item.user_state.collection_ids.length > 0
        ) {
          paperCollections[item.paper.id] = item.user_state.collection_ids;
          changed = true;
        }
      }
      return changed ? { ...prev, likedIds, paperCollections } : prev;
    });
    const serverMarked = items.filter((i) => i.user_state.bookmarked);
    if (serverMarked.length) {
      setBookmarkedIds((prev) => {
        const next = { ...prev };
        for (const i of serverMarked) {
          if (next[i.paper.id] === undefined) {
            next[i.paper.id] = true;
            void cacheBookmarkedCard(i);
          }
        }
        return next;
      });
    }
  }, []);

  const addCollection = useCallback(
    (name: string): CollectionItem | null => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const existing = state.collections.find(
        (c) => c.name.toLowerCase() === trimmed.toLowerCase()
      );
      if (existing) return existing;
      const created: CollectionItem = { id: slugify(trimmed), name: trimmed };
      setState((prev) => ({ ...prev, collections: [...prev.collections, created] }));
      return created;
    },
    [state.collections]
  );

  const setPaperCollectionsForId = useCallback(
    (item: FeedItem, collectionIds: string[]) => {
      const wasSaved = (state.paperCollections[item.paper.id]?.length ?? 0) > 0;
      setState((prev) => {
        const savedPapers = { ...prev.savedPapers };
        if (collectionIds.length > 0) {
          // strip the heavy full document; the reader refetches it
          savedPapers[item.paper.id] = {
            ...item,
            card: { ...item.card, full_document: null },
          };
        } else {
          delete savedPapers[item.paper.id];
        }
        return {
          ...prev,
          paperCollections: { ...prev.paperCollections, [item.paper.id]: collectionIds },
          savedPapers,
        };
      });
      const nowSaved = collectionIds.length > 0;
      if (nowSaved !== wasSaved || nowSaved) {
        void record(item.paper.id, nowSaved ? "save" : "unsave");
      }
    },
    [state.paperCollections, record]
  );

  const isPaperSaved = useCallback(
    (paperId: string) => (state.paperCollections[paperId]?.length ?? 0) > 0,
    [state.paperCollections]
  );

  const value = useMemo<LibraryContextValue>(
    () => ({
      ...state,
      hydrated,
      bookmarkedIds,
      outboxCount,
      setLiked,
      toggleLike,
      toggleBookmark,
      seedFromFeed,
      addCollection,
      setPaperCollectionsForId,
      isPaperSaved,
      flush,
    }),
    [
      state,
      hydrated,
      bookmarkedIds,
      outboxCount,
      setLiked,
      toggleLike,
      toggleBookmark,
      seedFromFeed,
      addCollection,
      setPaperCollectionsForId,
      isPaperSaved,
      flush,
    ]
  );

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): LibraryContextValue {
  return useContext(LibraryContext);
}
