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
import { SafeAreaView } from "react-native-safe-area-context";
import { FlashList } from "@shopify/flash-list";
import { Moon, RefreshCw, Search, SlidersHorizontal, Sun, X } from "lucide-react-native";
import type { FeedItem, InteractionType } from "@lekt/shared";
import { LektLogo } from "../../src/components/LektLogo";
import { MobilePaperCard } from "../../src/components/MobilePaperCard";
import { SaveSheet } from "../../src/components/SaveSheet";
import {
  DEFAULT_API_URL,
  fetchMobileFeed,
  getInitialMockFeed,
} from "../../src/lib/feedData";
import { useLibrary } from "../../src/lib/libraryStore";
import {
  cacheBookmarkedCard,
  enqueueInteraction,
  flushOutbox,
  generateEventId,
  getBookmarkedCards,
  getOutboxCount,
  removeBookmarkedCard,
} from "../../src/lib/offlineStore";
import { useLektTheme } from "../../src/lib/theme";

const TOPICS: ReadonlyArray<{
  id: string;
  label: string;
  categories: readonly string[];
}> = [
  { id: "All", label: "All", categories: [] },
  { id: "cs.LG", label: "Machine Learning", categories: ["cs.LG"] },
  { id: "cs.CL", label: "Language & LLMs", categories: ["cs.CL"] },
  { id: "cs.AR", label: "Systems", categories: ["cs.AR"] },
  { id: "cs.AI", label: "AI", categories: ["cs.AI"] },
];

type RankingMode = "balanced" | "trending" | "deep";
const RANKING_ORDER: RankingMode[] = ["balanced", "trending", "deep"];
const RANKING_LABELS: Record<RankingMode, string> = {
  balanced: "Balanced",
  trending: "Trending",
  deep: "Deep",
};

export default function FeedScreen() {
  const { mode, colors, toggleTheme } = useLektTheme();
  const library = useLibrary();

  const [items, setItems] = useState<FeedItem[]>(() => getInitialMockFeed());
  const [bookmarkedIds, setBookmarkedIds] = useState<Record<string, boolean>>({});
  const [outboxCount, setOutboxCount] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [syncState, setSyncState] = useState<"syncing" | "live" | "offline">("syncing");
  const [selectedTopic, setSelectedTopic] = useState<string>("All");
  const [rankingMode, setRankingMode] = useState<RankingMode>("balanced");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [saveTarget, setSaveTarget] = useState<FeedItem | null>(null);

  const syncLocalState = useCallback(
    async (feedItems: FeedItem[]) => {
      library.seedFromFeed(feedItems);
      const cached = await getBookmarkedCards();
      const nextBookmarked: Record<string, boolean> = {};
      for (const c of cached) {
        nextBookmarked[c.paper.id] = true;
      }
      for (const item of feedItems) {
        if (item.user_state.bookmarked) {
          nextBookmarked[item.paper.id] = true;
          await cacheBookmarkedCard(item);
        }
      }
      setBookmarkedIds((prev) => ({ ...nextBookmarked, ...prev }));
      setOutboxCount(await getOutboxCount());
    },
    [library.seedFromFeed]
  );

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
    const topicObj = TOPICS.find((t) => t.id === selectedTopic);

    const filtered = items.filter((item) => {
      if (topicObj && topicObj.categories.length > 0) {
        const match = item.paper.categories.some((c) =>
          topicObj.categories.includes(c)
        );
        if (!match) return false;
      }
      if (!q) return true;
      const haystack = `${item.paper.title} ${item.paper.arxiv_id ?? ""} ${item.card.hook.text}`.toLowerCase();
      return haystack.includes(q);
    });

    const sorted = [...filtered];
    if (rankingMode === "trending") {
      sorted.sort(
        (a, b) =>
          new Date(b.paper.published_at).getTime() -
          new Date(a.paper.published_at).getTime()
      );
    } else if (rankingMode === "deep") {
      sorted.sort((a, b) => {
        const scoreB =
          b.paper.influential_citation_count * 2 + b.paper.citation_count;
        const scoreA =
          a.paper.influential_citation_count * 2 + a.paper.citation_count;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return b.paper.read_time_minutes - a.paper.read_time_minutes;
      });
    } else {
      sorted.sort((a, b) => b.ranking_meta.score - a.ranking_meta.score);
    }
    return sorted;
  }, [items, selectedTopic, searchQuery, rankingMode]);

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
      const next = !library.likedIds[item.paper.id];
      library.setLiked(item.paper.id, next);
      void queueAndFlush(item.paper.id, next ? "like" : "unlike");
    },
    [library, queueAndFlush]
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

  const cycleRanking = () => {
    const idx = RANKING_ORDER.indexOf(rankingMode);
    setRankingMode(RANKING_ORDER[(idx + 1) % RANKING_ORDER.length]);
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.bgCanvas }]}
      edges={["top"]}
    >
      {/* Editorial Header */}
      <View
        style={[
          styles.headerBar,
          { borderBottomColor: colors.borderSubtle },
        ]}
      >
        <View style={styles.brandRow}>
          <LektLogo size={24} />
          <Text style={[styles.brandTitle, { color: colors.textPrimary }]}>
            Lekt
          </Text>
          <Pressable
            onPress={() => void handleRefresh()}
            style={[
              styles.statusPill,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
              },
            ]}
          >
            {syncState === "syncing" ? (
              <ActivityIndicator size="small" color={colors.accentSignal} />
            ) : (
              <View
                style={[
                  styles.statusDot,
                  {
                    backgroundColor:
                      syncState === "live"
                        ? colors.semanticPass
                        : colors.accentSignal,
                  },
                ]}
              />
            )}
            <Text style={[styles.statusText, { color: colors.textMuted }]}>
              {syncState === "syncing"
                ? "Sync"
                : syncState === "live"
                  ? `${filteredItems.length}`
                  : "Offline"}
            </Text>
          </Pressable>
        </View>

        <View style={styles.headerActions}>
          <Pressable
            onPress={cycleRanking}
            style={[
              styles.headerBtn,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
              },
            ]}
            accessibilityLabel="Switch ranking mode"
          >
            <SlidersHorizontal size={14} color={colors.textSecondary} />
            <Text style={[styles.rankText, { color: colors.textSecondary }]}>
              {RANKING_LABELS[rankingMode]}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setSearchOpen((p) => !p)}
            style={[
              styles.iconHeaderBtn,
              {
                backgroundColor: searchOpen
                  ? colors.bgElevated
                  : colors.bgSurface,
                borderColor: searchOpen
                  ? colors.accentSignal
                  : colors.borderSubtle,
              },
            ]}
            accessibilityLabel="Toggle search"
          >
            <Search size={15} color={colors.textSecondary} />
          </Pressable>

          <Pressable
            onPress={toggleTheme}
            style={[
              styles.iconHeaderBtn,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
              },
            ]}
            accessibilityLabel="Toggle theme"
          >
            {mode === "dark" ? (
              <Sun size={15} color={colors.textSecondary} />
            ) : (
              <Moon size={15} color={colors.textSecondary} />
            )}
          </Pressable>
        </View>
      </View>

      {/* Outbox Banner */}
      {outboxCount > 0 ? (
        <Pressable
          onPress={() => {
            void flushOutbox(DEFAULT_API_URL).then((r) =>
              setOutboxCount(r.remaining)
            );
          }}
          style={[
            styles.outboxBanner,
            {
              backgroundColor: colors.bgElevated,
              borderBottomColor: colors.borderSubtle,
            },
          ]}
        >
          <RefreshCw size={12} color={colors.accentSignal} />
          <Text style={[styles.outboxText, { color: colors.accentSignal }]}>
            {outboxCount} offline action{outboxCount === 1 ? "" : "s"} queued · Tap to sync
          </Text>
        </Pressable>
      ) : null}

      {/* Expandable Search Bar */}
      {searchOpen || searchQuery.length > 0 ? (
        <View
          style={[
            styles.searchSection,
            { borderBottomColor: colors.borderSubtle },
          ]}
        >
          <View
            style={[
              styles.searchWrap,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
              },
            ]}
          >
            <Search size={15} color={colors.textMuted} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search papers, methods, or arXiv ID..."
              placeholderTextColor={colors.textMuted}
              style={[styles.searchInput, { color: colors.textPrimary }]}
              returnKeyType="search"
              autoFocus={searchOpen && searchQuery.length === 0}
            />
            {searchQuery.length > 0 ? (
              <Pressable
                onPress={() => setSearchQuery("")}
                hitSlop={8}
                accessibilityLabel="Clear search"
              >
                <X size={15} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* Topic Pills */}
      <View
        style={[
          styles.topicsBar,
          { borderBottomColor: colors.borderSubtle },
        ]}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScroll}
        >
          {TOPICS.map((topic) => {
            const active = selectedTopic === topic.id;
            return (
              <Pressable
                key={topic.id}
                onPress={() => setSelectedTopic(topic.id)}
                style={[
                  styles.catChip,
                  {
                    backgroundColor: active
                      ? colors.textPrimary
                      : colors.bgSurface,
                    borderColor: active
                      ? colors.textPrimary
                      : colors.borderSubtle,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.catChipText,
                    {
                      color: active ? colors.bgCanvas : colors.textSecondary,
                    },
                  ]}
                >
                  {topic.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Feed List */}
      {filteredItems.length === 0 ? (
        <View style={styles.emptyState}>
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
            No matching papers
          </Text>
          <Text style={[styles.emptyBody, { color: colors.textSecondary }]}>
            Try another topic or clear your search filter.
          </Text>
          <Pressable
            onPress={() => {
              setSelectedTopic("All");
              setSearchQuery("");
            }}
            style={[styles.resetBtn, { backgroundColor: colors.accentSignal }]}
          >
            <Text style={[styles.resetBtnText, { color: colors.bgCanvas }]}>
              Reset filters
            </Text>
          </Pressable>
        </View>
      ) : (
        <FlashList
          data={filteredItems}
          keyExtractor={(item) => item.paper.id}
          estimatedItemSize={220}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={colors.accentSignal}
              colors={[colors.accentSignal]}
              progressBackgroundColor={colors.bgSurface}
            />
          }
          contentContainerStyle={styles.listContent}
          extraData={{
            likedIds: library.likedIds,
            bookmarkedIds,
            paperCollections: library.paperCollections,
            mode,
          }}
          renderItem={({ item }) => (
            <MobilePaperCard
              item={item}
              liked={Boolean(library.likedIds[item.paper.id])}
              bookmarked={Boolean(bookmarkedIds[item.paper.id])}
              saved={library.isPaperSaved(item.paper.id)}
              offlineReady={Boolean(bookmarkedIds[item.paper.id])}
              onToggleLike={handleToggleLike}
              onToggleBookmark={handleToggleBookmark}
              onSaveToCollection={(target) => setSaveTarget(target)}
            />
          )}
        />
      )}

      {/* Save to Collection Bottom Sheet */}
      <SaveSheet
        visible={saveTarget !== null}
        paperTitle={saveTarget?.paper.title ?? ""}
        collections={library.collections}
        initialCollectionIds={
          saveTarget ? (library.paperCollections[saveTarget.paper.id] ?? []) : []
        }
        onAddCollection={library.addCollection}
        onSave={(collectionIds) => {
          if (!saveTarget) return;
          library.setPaperCollectionsForId(saveTarget, collectionIds);
          void queueAndFlush(
            saveTarget.paper.id,
            collectionIds.length > 0 ? "save" : "unsave"
          );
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
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  brandTitle: {
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 21,
    letterSpacing: -0.3,
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginLeft: 2,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 11,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  headerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 9,
    height: 33,
  },
  rankText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
  },
  iconHeaderBtn: {
    width: 33,
    height: 33,
    borderWidth: 1,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  searchSection: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 38,
  },
  searchInput: {
    flex: 1,
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 14,
    paddingVertical: 0,
  },
  topicsBar: {
    borderBottomWidth: 1,
    paddingVertical: 8,
  },
  chipsScroll: {
    paddingHorizontal: 14,
    gap: 7,
    alignItems: "center",
  },
  catChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  catChipText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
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
    gap: 7,
    borderBottomWidth: 1,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  outboxText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
  },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  emptyTitle: {
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 20,
  },
  emptyBody: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 14,
    marginTop: 6,
    textAlign: "center",
  },
  resetBtn: {
    marginTop: 16,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 9,
  },
  resetBtnText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 13.5,
  },
});
