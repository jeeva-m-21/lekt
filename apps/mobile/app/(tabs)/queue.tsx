import React, { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "expo-router";
import { FlashList } from "@shopify/flash-list";
import { WifiOff } from "lucide-react-native";
import type { FeedItem } from "@lekt/shared";
import { PaperCard } from "../../src/components/PaperCard";
import { SaveSheet } from "../../src/components/SaveSheet";
import { useLibrary } from "../../src/lib/libraryStore";
import { getBookmarkedCards } from "../../src/lib/offlineStore";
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

  const handleUnbookmark = useCallback(
    (item: FeedItem) => {
      library.toggleBookmark(item);
      setQueuedItems((prev) => prev.filter((e) => e.paper.id !== item.paper.id));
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
          Queue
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
            Your queue is empty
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
            <PaperCard
              item={item}
              liked={Boolean(library.likedIds[item.paper.id])}
              bookmarked={true}
              saved={library.isPaperSaved(item.paper.id)}
              onToggleLike={library.toggleLike}
              onToggleBookmark={handleUnbookmark}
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
        onSave={(collectionIds) => {
          if (saveTarget) library.setPaperCollectionsForId(saveTarget, collectionIds);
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
