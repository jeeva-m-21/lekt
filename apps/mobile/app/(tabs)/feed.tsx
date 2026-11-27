import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { FlashList } from "@shopify/flash-list";
import { RefreshCw, Search, X } from "lucide-react-native";
import { LEKT_COLORS, type FeedItem, type InteractionType } from "@lekt/shared";
import { MobilePaperCard } from "../../src/components/MobilePaperCard";
import {
  DEFAULT_API_URL,
  fetchMobileFeed,
  getInitialMockFeed,
} from "../../src/lib/feedData";
import {
  cacheBookmarkedCard,
  enqueueInteraction,
  flushOutbox,
  generateEventId,
  getBookmarkedCards,
  getOutboxCount,
  removeBookmarkedCard,
} from "../../src/lib/offlineStore";

const COLORS = LEKT_COLORS.dark;
const CATEGORIES = ["All", "cs.AI", "cs.LG", "cs.CL", "stat.ML"] as const;

export default function FeedScreen() {
  const [items, setItems] = useState<FeedItem[]>(() => getInitialMockFeed());
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const [bookmarkedIds, setBookmarkedIds] = useState<Record<string, boolean>>(
    {}
  );
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const [outboxCount, setOutboxCount] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [syncState, setSyncState] = useState<"syncing" | "live" | "offline">(
    "syncing"
  );
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState("");

  const syncLocalState = useCallback(async (feedItems: FeedItem[]) => {
    const cached = await getBookmarkedCards();
    const cachedMap: Record<string, boolean> = {};
    for (const c of cached) {
      cachedMap[c.paper.id] = true;
    }

    const nextLiked: Record<string, boolean> = {};
    const nextBookmarked: Record<string, boolean> = { ...cachedMap };
    const nextSaved: Record<string, boolean> = {};

    for (const item of feedItems) {
      if (item.user_state.liked) nextLiked[item.paper.id] = true;
      if (item.user_state.bookmarked) {
        nextBookmarked[item.paper.id] = true;
        await cacheBookmarkedCard(item);
      }
      if (item.user_state.collection_ids.length > 0) {
        nextSaved[item.paper.id] = true;
      }
    }

    setLikedIds((prev) => ({ ...nextLiked, ...prev }));
    setBookmarkedIds((prev) => ({ ...nextBookmarked, ...prev }));
    setSavedIds((prev) => ({ ...nextSaved, ...prev }));
    setOutboxCount(await getOutboxCount());
  }, []);

  useEffect(() => {
    let active = true;
    void syncLocalState(items);

    void fetchMobileFeed(DEFAULT_API_URL).then(async (remote) => {
      if (!active) return;
      if (remote && remote.length > 0) {
        setItems(remote);
        setSyncState("live");
        await syncLocalState(remote);
      } else {
        setSyncState("offline");
      }
    });

    void flushOutbox(DEFAULT_API_URL).then((res) => {
      if (active) setOutboxCount(res.remaining);
    });

    return () => {
      active = false;
    };
  }, [syncLocalState]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const catMatch =
        selectedCategory === "All" ||
        item.paper.categories.includes(selectedCategory);
      if (!catMatch) return false;
      if (!q) return true;
      const haystack = `${item.paper.title} ${item.paper.arxiv_id ?? ""} ${item.card.hook.text}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [items, selectedCategory, searchQuery]);

  const queueAndFlush = useCallback(
    async (paperId: string, interactionType: InteractionType) => {
      await enqueueInteraction({
        id: generateEventId(),
        paper_id: paperId,
        feed_query_id: null,
        interaction_type: interactionType,
        dwell_ms: null,
        client_ts: new Date().toISOString(),
      });
      setOutboxCount(await getOutboxCount());
      const result = await flushOutbox(DEFAULT_API_URL);
      setOutboxCount(result.remaining);
    },
    []
  );

  const handleToggleLike = useCallback(
    (item: FeedItem) => {
      const next = !likedIds[item.paper.id];
      setLikedIds((prev) => ({ ...prev, [item.paper.id]: next }));
      void queueAndFlush(item.paper.id, next ? "like" : "unlike");
    },
    [likedIds, queueAndFlush]
  );

  const handleToggleBookmark = useCallback(
    (item: FeedItem) => {
      const next = !bookmarkedIds[item.paper.id];
      setBookmarkedIds((prev) => ({ ...prev, [item.paper.id]: next }));
      if (next) {
        void cacheBookmarkedCard(item);
      } else {
        void removeBookmarkedCard(item.paper.id);
      }
      void queueAndFlush(item.paper.id, next ? "bookmark" : "unbookmark");
    },
    [bookmarkedIds, queueAndFlush]
  );

  const handleSaveToCollection = useCallback(
    (item: FeedItem) => {
      const next = !savedIds[item.paper.id];
      setSavedIds((prev) => ({ ...prev, [item.paper.id]: next }));
      void queueAndFlush(item.paper.id, next ? "save" : "unsave");
    },
    [savedIds, queueAndFlush]
  );

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    setSyncState("syncing");
    const flushRes = await flushOutbox(DEFAULT_API_URL);
    setOutboxCount(flushRes.remaining);
    const remote = await fetchMobileFeed(DEFAULT_API_URL);
    if (remote && remote.length > 0) {
      setItems(remote);
      setSyncState("live");
      await syncLocalState(remote);
    } else {
      setSyncState("offline");
    }
    setRefreshing(false);
  }, [syncLocalState]);

  return (
    <View style={styles.container}>
      {outboxCount > 0 ? (
        <Pressable
          onPress={() => {
            void flushOutbox(DEFAULT_API_URL).then((r) =>
              setOutboxCount(r.remaining)
            );
          }}
          style={styles.outboxBanner}
        >
          <RefreshCw size={13} color={COLORS.accentSignal} />
          <Text style={styles.outboxText}>
            {outboxCount} offline action{outboxCount === 1 ? "" : "s"} queued ·
            Tap to sync
          </Text>
        </Pressable>
      ) : null}

      {/* Search & Category Filter Header */}
      <View style={styles.controlsBar}>
        <View style={styles.searchWrap}>
          <Search size={15} color={COLORS.textMuted} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search papers, methods, or arXiv ID..."
            placeholderTextColor={COLORS.textMuted}
            style={styles.searchInput}
            returnKeyType="search"
          />
          {searchQuery.length > 0 ? (
            <Pressable
              onPress={() => setSearchQuery("")}
              hitSlop={8}
              accessibilityLabel="Clear search"
            >
              <X size={15} color={COLORS.textMuted} />
            </Pressable>
          ) : null}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScroll}
        >
          {CATEGORIES.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <Pressable
                key={cat}
                onPress={() => setSelectedCategory(cat)}
                style={[styles.catChip, active ? styles.catChipActive : null]}
              >
                <Text
                  style={[
                    styles.catChipText,
                    active ? styles.catChipTextActive : null,
                  ]}
                >
                  {cat}
                </Text>
              </Pressable>
            );
          })}

          <Pressable
            onPress={() => void handleRefresh()}
            style={styles.statusChip}
          >
            {syncState === "syncing" ? (
              <ActivityIndicator size="small" color={COLORS.accentSignal} />
            ) : (
              <View
                style={[
                  styles.statusDot,
                  syncState === "live"
                    ? styles.statusDotLive
                    : styles.statusDotOffline,
                ]}
              />
            )}
            <Text style={styles.statusText}>
              {syncState === "syncing"
                ? "Syncing..."
                : syncState === "live"
                  ? `Live · ${filteredItems.length}`
                  : "Offline · Retry"}
            </Text>
          </Pressable>
        </ScrollView>
      </View>

      {filteredItems.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyTitle}>No matching papers</Text>
          <Text style={styles.emptyBody}>
            Try another arXiv category or clear your search filter.
          </Text>
          <Pressable
            onPress={() => {
              setSelectedCategory("All");
              setSearchQuery("");
            }}
            style={styles.resetBtn}
          >
            <Text style={styles.resetBtnText}>Reset filters</Text>
          </Pressable>
        </View>
      ) : (
        <FlashList
          data={filteredItems}
          keyExtractor={(item) => item.paper.id}
          estimatedItemSize={360}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={COLORS.accentSignal}
              colors={[COLORS.accentSignal]}
              progressBackgroundColor={COLORS.bgSurface}
            />
          }
          contentContainerStyle={styles.listContent}
          extraData={{ likedIds, bookmarkedIds, savedIds }}
          renderItem={({ item }) => (
            <MobilePaperCard
              item={item}
              liked={Boolean(likedIds[item.paper.id])}
              bookmarked={Boolean(bookmarkedIds[item.paper.id])}
              saved={Boolean(savedIds[item.paper.id])}
              offlineReady={Boolean(bookmarkedIds[item.paper.id])}
              onToggleLike={handleToggleLike}
              onToggleBookmark={handleToggleBookmark}
              onSaveToCollection={handleSaveToCollection}
            />
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bgCanvas,
  },
  controlsBar: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 6,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.borderSubtle,
  },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.bgSurface,
    borderColor: COLORS.borderSubtle,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
  },
  searchInput: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 14,
    paddingVertical: 0,
  },
  chipsScroll: {
    gap: 8,
    paddingBottom: 4,
    alignItems: "center",
  },
  catChip: {
    backgroundColor: COLORS.bgSurface,
    borderColor: COLORS.borderSubtle,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  catChipActive: {
    backgroundColor: COLORS.accentSignal,
    borderColor: COLORS.accentSignal,
  },
  catChipText: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: "600",
  },
  catChipTextActive: {
    color: COLORS.bgCanvas,
  },
  statusChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusDotLive: {
    backgroundColor: COLORS.semanticPass,
  },
  statusDotOffline: {
    backgroundColor: COLORS.accentSignal,
  },
  statusText: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontWeight: "500",
  },
  listContent: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 24,
  },
  outboxBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "rgba(229, 169, 60, 0.12)",
    borderBottomColor: "rgba(229, 169, 60, 0.3)",
    borderBottomWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  outboxText: {
    color: COLORS.accentSignal,
    fontSize: 12,
    fontWeight: "600",
  },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  emptyTitle: {
    color: COLORS.textPrimary,
    fontSize: 18,
    fontWeight: "600",
  },
  emptyBody: {
    color: COLORS.textSecondary,
    fontSize: 14,
    marginTop: 6,
    textAlign: "center",
  },
  resetBtn: {
    marginTop: 16,
    backgroundColor: COLORS.accentSignal,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 8,
  },
  resetBtnText: {
    color: COLORS.bgCanvas,
    fontSize: 13.5,
    fontWeight: "600",
  },
});
