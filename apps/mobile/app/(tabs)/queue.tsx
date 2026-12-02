import React, { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "expo-router";
import { FlashList } from "@shopify/flash-list";
import { WifiOff } from "lucide-react-native";
import type { FeedItem } from "@lekt/shared";
import { MobilePaperCard } from "../../src/components/MobilePaperCard";
import { SaveSheet } from "../../src/components/SaveSheet";
import { DEFAULT_API_URL } from "../../src/lib/feedData";
import { useLibrary } from "../../src/lib/libraryStore";
import {
  enqueueInteraction,
  flushOutbox,
  generateEventId,
  getBookmarkedCards,
  removeBookmarkedCard,
} from "../../src/lib/offlineStore";
import { useLektTheme } from "../../src/lib/theme";

export default function QueueScreen() {
  const { colors, mode } = useLektTheme();
  const library = useLibrary();
  const [queuedItems, setQueuedItems] = useState<FeedItem[]>([]);
  const [saveTarget, setSaveTarget] = useState<FeedItem | null>(null);

  const loadQueue = useCallback(async () => {
    const cards = await getBookmarkedCards();
    library.seedFromFeed(cards);
    setQueuedItems(cards);
  }, [library.seedFromFeed]);

  useFocusEffect(
    useCallback(() => {
      void loadQueue();
    }, [loadQueue])
  );

  const handleUnbookmark = useCallback(async (item: FeedItem) => {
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
  }, []);

  const handleToggleLike = useCallback(
    async (item: FeedItem) => {
      const next = !library.likedIds[item.paper.id];
      library.setLiked(item.paper.id, next);
      await enqueueInteraction({
        id: generateEventId(),
        paper_id: item.paper.id,
        feed_query_id: null,
        interaction_type: next ? "like" : "unlike",
        dwell_ms: null,
        client_ts: new Date().toISOString(),
      });
      void flushOutbox(DEFAULT_API_URL);
    },
    [library]
  );

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.bgCanvas }]}
      edges={["top"]}
    >
      {/* Editorial Header */}
      <View
        style={[styles.headerBar, { borderBottomColor: colors.borderSubtle }]}
      >
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
          Offline Queue
        </Text>
        <View
          style={[
            styles.offlineBadge,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
            },
          ]}
        >
          <WifiOff size={12} color={colors.semanticPass} />
          <Text
            style={[styles.offlineBadgeText, { color: colors.semanticPass }]}
          >
            {queuedItems.length} cached
          </Text>
        </View>
      </View>

      {queuedItems.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
            Your Offline Queue is empty
          </Text>
          <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>
            Bookmark papers in the Feed to cache their summaries and audio briefs
            for airplane-mode reading.
          </Text>
        </View>
      ) : (
        <FlashList
          data={queuedItems}
          keyExtractor={(item) => item.paper.id}
          estimatedItemSize={220}
          contentContainerStyle={styles.listContent}
          extraData={{
            likedIds: library.likedIds,
            paperCollections: library.paperCollections,
            mode,
          }}
          renderItem={({ item }) => (
            <MobilePaperCard
              item={item}
              liked={Boolean(library.likedIds[item.paper.id])}
              bookmarked={true}
              saved={library.isPaperSaved(item.paper.id)}
              offlineReady={true}
              onToggleLike={(target) => {
                void handleToggleLike(target);
              }}
              onToggleBookmark={(target) => {
                void handleUnbookmark(target);
              }}
              onSaveToCollection={(target) => setSaveTarget(target)}
            />
          )}
        />
      )}

      <SaveSheet
        visible={saveTarget !== null}
        paperTitle={saveTarget?.paper.title ?? ""}
        collections={library.collections}
        initialCollectionIds={
          saveTarget ? (library.paperCollections[saveTarget.paper.id] ?? []) : []
        }
        onAddCollection={library.addCollection}
        onSave={async (collectionIds) => {
          if (!saveTarget) return;
          library.setPaperCollectionsForId(saveTarget, collectionIds);
          await enqueueInteraction({
            id: generateEventId(),
            paper_id: saveTarget.paper.id,
            feed_query_id: null,
            interaction_type: collectionIds.length > 0 ? "save" : "unsave",
            dwell_ms: null,
            client_ts: new Date().toISOString(),
          });
          void flushOutbox(DEFAULT_API_URL);
        }}
        onClose={() => setSaveTarget(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  headerTitle: {
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 22,
    letterSpacing: -0.3,
  },
  offlineBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  offlineBadgeText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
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
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 20,
    textAlign: "center",
  },
  emptySubtitle: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
});
