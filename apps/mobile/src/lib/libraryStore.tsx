import React, { createContext, useCallback, useContext, useState } from "react";
import type { FeedItem } from "@lekt/shared";

export interface CollectionItem {
  id: string;
  name: string;
  description?: string;
}

const DEFAULT_COLLECTIONS: CollectionItem[] = [
  {
    id: "kv-cache-attention",
    name: "KV-Cache & Attention",
    description: "Hardware-aware attention kernels & memory optimization",
  },
  {
    id: "speculative-decoding",
    name: "Speculative Decoding",
    description: "Draft-verify inference acceleration",
  },
  {
    id: "test-time-compute",
    name: "Test-Time Compute",
    description: "Reasoning, RL & verification scaling",
  },
];

interface LibraryContextValue {
  collections: CollectionItem[];
  paperCollections: Record<string, string[]>;
  likedIds: Record<string, boolean>;
  savedPapers: Record<string, FeedItem>;
  setLiked: (paperId: string, liked: boolean) => void;
  seedFromFeed: (items: FeedItem[]) => void;
  addCollection: (name: string) => CollectionItem | null;
  setPaperCollectionsForId: (item: FeedItem, collectionIds: string[]) => void;
  isPaperSaved: (paperId: string) => boolean;
}

const LibraryContext = createContext<LibraryContextValue>({
  collections: DEFAULT_COLLECTIONS,
  paperCollections: {},
  likedIds: {},
  savedPapers: {},
  setLiked: () => {},
  seedFromFeed: () => {},
  addCollection: () => null,
  setPaperCollectionsForId: () => {},
  isPaperSaved: () => false,
});

function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || `collection-${Date.now()}`;
}

export function LibraryProvider({ children }: { children: React.ReactNode }) {
  const [collections, setCollections] =
    useState<CollectionItem[]>(DEFAULT_COLLECTIONS);
  const [paperCollections, setPaperCollections] = useState<
    Record<string, string[]>
  >({});
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const [savedPapers, setSavedPapers] = useState<Record<string, FeedItem>>({});

  const setLiked = useCallback((paperId: string, liked: boolean) => {
    setLikedIds((prev) => ({ ...prev, [paperId]: liked }));
  }, []);

  const seedFromFeed = useCallback((items: FeedItem[]) => {
    setLikedIds((prev) => {
      const next = { ...prev };
      for (const item of items) {
        if (next[item.paper.id] === undefined && item.user_state.liked) {
          next[item.paper.id] = true;
        }
      }
      return next;
    });

    setPaperCollections((prev) => {
      const next = { ...prev };
      for (const item of items) {
        if (
          next[item.paper.id] === undefined &&
          item.user_state.collection_ids.length > 0
        ) {
          next[item.paper.id] = item.user_state.collection_ids;
        }
      }
      return next;
    });

    setSavedPapers((prev) => {
      const next = { ...prev };
      for (const item of items) {
        if (item.user_state.collection_ids.length > 0 || next[item.paper.id]) {
          next[item.paper.id] = item;
        }
      }
      return next;
    });
  }, []);

  const addCollection = useCallback(
    (name: string): CollectionItem | null => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const existing = collections.find(
        (c) => c.name.toLowerCase() === trimmed.toLowerCase()
      );
      if (existing) return existing;
      const created: CollectionItem = {
        id: slugify(trimmed),
        name: trimmed,
      };
      setCollections((prev) => [...prev, created]);
      return created;
    },
    [collections]
  );

  const setPaperCollectionsForId = useCallback(
    (item: FeedItem, collectionIds: string[]) => {
      setPaperCollections((prev) => ({
        ...prev,
        [item.paper.id]: collectionIds,
      }));
      setSavedPapers((prev) => {
        const next = { ...prev };
        if (collectionIds.length > 0) {
          next[item.paper.id] = item;
        } else {
          delete next[item.paper.id];
        }
        return next;
      });
    },
    []
  );

  const isPaperSaved = useCallback(
    (paperId: string) => (paperCollections[paperId]?.length ?? 0) > 0,
    [paperCollections]
  );

  return (
    <LibraryContext.Provider
      value={{
        collections,
        paperCollections,
        likedIds,
        savedPapers,
        setLiked,
        seedFromFeed,
        addCollection,
        setPaperCollectionsForId,
        isPaperSaved,
      }}
    >
      {children}
    </LibraryContext.Provider>
  );
}

export function useLibrary(): LibraryContextValue {
  return useContext(LibraryContext);
}
