import React, { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { RefreshCw } from "lucide-react-native";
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

export default function FeedScreen() {
  const [items, setItems] = useState<FeedItem[]>(() => getInitialMockFeed());
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const [bookmarkedIds, setBookmarkedIds] = useState<Record<string, boolean>>(
    {}
  );
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const [outboxCount, setOutboxCount] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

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
      if (!active || !remote || remote.length === 0) return;
      setItems(remote);
      await syncLocalState(remote);
    });

    void flushOutbox(DEFAULT_API_URL).then((res) => {
      if (active) setOutboxCount(res.remaining);
    });

    return () => {
      active = false;
    };
  }, [syncLocalState]);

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
    const flushRes = await flushOutbox(DEFAULT_API_URL);
    setOutboxCount(flushRes.remaining);
    const remote = await fetchMobileFeed(DEFAULT_API_URL);
    if (remote && remote.length > 0) {
      setItems(remote);
      await syncLocalState(remote);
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

      <FlashList
        data={items}
        keyExtractor={(item) => item.paper.id}
        estimatedItemSize={360}
        refreshing={refreshing}
        onRefresh={() => {
          void handleRefresh();
        }}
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
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bgCanvas,
  },
  listContent: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 24,
  },
  outboxBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "rgba(245, 158, 11, 0.12)",
    borderBottomColor: "rgba(245, 158, 11, 0.3)",
    borderBottomWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  outboxText: {
    color: COLORS.accentSignal,
    fontSize: 12,
    fontWeight: "600",
  },
});
