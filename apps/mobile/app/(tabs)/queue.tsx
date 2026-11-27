import React, { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { FlashList } from "@shopify/flash-list";
import { WifiOff } from "lucide-react-native";
import { LEKT_COLORS, type FeedItem } from "@lekt/shared";
import { MobilePaperCard } from "../../src/components/MobilePaperCard";
import { DEFAULT_API_URL } from "../../src/lib/feedData";
import {
  enqueueInteraction,
  flushOutbox,
  generateEventId,
  getBookmarkedCards,
  removeBookmarkedCard,
} from "../../src/lib/offlineStore";

const COLORS = LEKT_COLORS.dark;

export default function QueueScreen() {
  const [queuedItems, setQueuedItems] = useState<FeedItem[]>([]);

  const loadQueue = useCallback(async () => {
    const cards = await getBookmarkedCards();
    setQueuedItems(cards);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadQueue();
    }, [loadQueue])
  );

  const handleUnbookmark = useCallback(
    async (item: FeedItem) => {
      await removeBookmarkedCard(item.paper.id);
      setQueuedItems((prev) =>
        prev.filter((entry) => entry.paper.id !== item.paper.id)
      );
      await enqueueInteraction({
        id: generateEventId(),
        paper_id: item.paper.id,
        feed_query_id: null,
        interaction_type: "unbookmark",
        dwell_ms: null,
        client_ts: new Date().toISOString(),
      });
      void flushOutbox(DEFAULT_API_URL);
    },
    []
  );

  const handleLike = useCallback(async (item: FeedItem) => {
    await enqueueInteraction({
      id: generateEventId(),
      paper_id: item.paper.id,
      feed_query_id: null,
      interaction_type: "like",
      dwell_ms: null,
      client_ts: new Date().toISOString(),
    });
    void flushOutbox(DEFAULT_API_URL);
  }, []);

  return (
    <View style={styles.container}>
      <View style={styles.headerBanner}>
        <WifiOff size={14} color={COLORS.semanticPass} />
        <Text style={styles.headerBannerText}>
          Offline Ready · {queuedItems.length} cached paper
          {queuedItems.length === 1 ? "" : "s"}
        </Text>
      </View>

      {queuedItems.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={styles.emptyTitle}>Your Offline Queue is empty</Text>
          <Text style={styles.emptySubtitle}>
            Bookmark papers in the Feed to cache their 30s Hook and PMRC layers
            for airplane-mode reading.
          </Text>
        </View>
      ) : (
        <FlashList
          data={queuedItems}
          keyExtractor={(item) => item.paper.id}
          estimatedItemSize={360}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <MobilePaperCard
              item={item}
              liked={item.user_state.liked}
              bookmarked={true}
              saved={item.user_state.collection_ids.length > 0}
              offlineReady={true}
              onToggleLike={(target) => {
                void handleLike(target);
              }}
              onToggleBookmark={(target) => {
                void handleUnbookmark(target);
              }}
              onSaveToCollection={() => {}}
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
  headerBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: COLORS.bgSurface,
    borderBottomColor: COLORS.borderSubtle,
    borderBottomWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  headerBannerText: {
    color: COLORS.semanticPass,
    fontSize: 12,
    fontWeight: "600",
  },
  listContent: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 24,
  },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    gap: 8,
  },
  emptyTitle: {
    color: COLORS.textPrimary,
    fontSize: 17,
    fontWeight: "700",
    textAlign: "center",
  },
  emptySubtitle: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    textAlign: "center",
  },
});
