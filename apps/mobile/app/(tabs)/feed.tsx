import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { CloudOff, Moon, RefreshCw, Search, Sun, X } from "lucide-react-native";
import type { FeedItem } from "@lekt/shared";
import { IconButton } from "../../src/components/IconButton";
import { LektLogo } from "../../src/components/LektLogo";
import { PaperCard } from "../../src/components/PaperCard";
import { SaveSheet } from "../../src/components/SaveSheet";
import { FeedSkeleton } from "../../src/components/Skeleton";
import {
  fetchFeedPage,
  feedKey,
  loadCachedFeed,
  saveCachedFeed,
  type RankingMode,
} from "../../src/lib/feedData";
import { kvGet, kvSet } from "../../src/lib/kv";
import { useLibrary } from "../../src/lib/libraryStore";
import { FONTS, useLektTheme } from "../../src/lib/theme";
import { TOPICS } from "../../src/lib/topics";

const MODES: ReadonlyArray<{ id: RankingMode; label: string }> = [
  { id: "balanced", label: "Top" },
  { id: "trending", label: "Latest" },
  { id: "deep", label: "Influential" },
];

type Status = "loading" | "live" | "offline";

function todayLabel(): string {
  return new Date().toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

export default function FeedScreen() {
  const { mode: themeMode, colors, toggleTheme } = useLektTheme();
  const library = useLibrary();

  const [rankMode, setRankMode] = useState<RankingMode>("balanced");
  const [topicId, setTopicId] = useState("all");
  const chipsRef = useRef<ScrollView>(null);
  const chipX = useRef<Record<string, number>>({});
  // a restored topic can sit off-screen: keep the selected chip in view
  useEffect(() => {
    const x = chipX.current[topicId];
    if (x !== undefined) chipsRef.current?.scrollTo({ x: Math.max(0, x - 16), animated: true });
  }, [topicId]);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  const [items, setItems] = useState<FeedItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [showingCache, setShowingCache] = useState(false);
  const [slow, setSlow] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [saveTarget, setSaveTarget] = useState<FeedItem | null>(null);
  const requestId = useRef(0);

  // Restore last topic / ranking so the cached first screen matches what the user left
  useEffect(() => {
    void kvGet<{ mode?: RankingMode; topic?: string }>("feed.prefs", {}).then((p) => {
      if (p.mode) setRankMode(p.mode);
      if (p.topic && TOPICS.some((t) => t.id === p.topic)) setTopicId(p.topic);
      setPrefsLoaded(true);
    });
  }, []);
  useEffect(() => {
    if (prefsLoaded) void kvSet("feed.prefs", { mode: rankMode, topic: topicId });
  }, [rankMode, topicId, prefsLoaded]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 350);
    return () => clearTimeout(t);
  }, [query]);

  const topic = TOPICS.find((t) => t.id === topicId) ?? TOPICS[0];
  const params = useMemo(
    () => ({ mode: rankMode, categories: topic.categories, q: debouncedQuery }),
    [rankMode, topic, debouncedQuery]
  );
  const key = feedKey(params);

  const load = useCallback(
    async (opts: { reshuffle?: boolean } = {}) => {
      const id = ++requestId.current;
      setStatus("loading");
      setSlow(false);
      const slowTimer = setTimeout(() => {
        if (id === requestId.current) setSlow(true);
      }, 4000);

      if (!opts.reshuffle) {
        const cached = params.q ? null : await loadCachedFeed(key);
        if (id !== requestId.current) return clearTimeout(slowTimer);
        setItems(cached?.items ?? []);
        setNextCursor(cached?.nextCursor ?? null);
        setShowingCache(Boolean(cached?.items.length));
      }

      const page = await fetchFeedPage({ ...params, reshuffle: opts.reshuffle });
      clearTimeout(slowTimer);
      if (id !== requestId.current) return;
      if (page) {
        setItems(page.items);
        setNextCursor(page.nextCursor);
        setShowingCache(false);
        setStatus("live");
        library.seedFromFeed(page.items);
        if (!params.q) void saveCachedFeed(key, page);
      } else {
        setStatus("offline");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, params, library.seedFromFeed]
  );

  useEffect(() => {
    if (prefsLoaded) void load();
  }, [load, prefsLoaded]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore || status !== "live") return;
    const id = requestId.current;
    setLoadingMore(true);
    const page = await fetchFeedPage({ ...params, cursor: nextCursor }, { timeoutMs: 30000 });
    if (id === requestId.current && page) {
      setItems((prev) => {
        const seen = new Set(prev.map((i) => i.paper.id));
        return [...prev, ...page.items.filter((i) => !seen.has(i.paper.id))];
      });
      setNextCursor(page.nextCursor);
      library.seedFromFeed(page.items);
    }
    setLoadingMore(false);
  }, [nextCursor, loadingMore, status, params, library.seedFromFeed]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    void library.flush();
    await load({ reshuffle: true });
    setRefreshing(false);
  }, [load, library]);

  const statusText =
    status === "loading"
      ? showingCache
        ? "Updating…"
        : "Loading…"
      : status === "live"
        ? "Up to date"
        : showingCache
          ? "Offline · saved copy"
          : "Offline";

  const renderItem = useCallback(
    ({ item }: { item: FeedItem }) => (
      <PaperCard
        item={item}
        liked={Boolean(library.likedIds[item.paper.id])}
        bookmarked={Boolean(library.bookmarkedIds[item.paper.id])}
        saved={library.isPaperSaved(item.paper.id)}
        onToggleLike={library.toggleLike}
        onToggleBookmark={library.toggleBookmark}
        onSaveToCollection={setSaveTarget}
      />
    ),
    [library]
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      {/* Masthead */}
      <View style={styles.masthead}>
        <View style={styles.brand}>
          <LektLogo size={26} />
          <View>
            <Text style={[styles.brandTitle, { color: colors.textPrimary }]}>Lekt</Text>
          </View>
        </View>
        <View style={styles.actions}>
          <IconButton
            label={searchOpen ? "Close search" : "Search papers"}
            active={searchOpen}
            onPress={() => {
              if (searchOpen) setQuery("");
              setSearchOpen((v) => !v);
            }}
          >
            {searchOpen ? (
              <X size={18} color={colors.textPrimary} />
            ) : (
              <Search size={18} color={colors.textPrimary} />
            )}
          </IconButton>
          <IconButton label="Toggle theme" onPress={toggleTheme}>
            {themeMode === "dark" ? (
              <Sun size={18} color={colors.textPrimary} />
            ) : (
              <Moon size={18} color={colors.textPrimary} />
            )}
          </IconButton>
        </View>
      </View>

      {searchOpen ? (
        <View style={styles.searchRow}>
          <View
            style={[styles.searchBox, { backgroundColor: colors.bgSurface, borderColor: colors.borderStrong }]}
          >
            <Search size={15} color={colors.textMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              autoFocus
              placeholder="Search titles, abstracts, methods…"
              placeholderTextColor={colors.textMuted}
              style={[styles.searchInput, { color: colors.textPrimary }]}
              returnKeyType="search"
              onSubmitEditing={() => setDebouncedQuery(query.trim())}
            />
            {status === "loading" && debouncedQuery ? (
              <ActivityIndicator size="small" color={colors.textMuted} />
            ) : null}
          </View>
        </View>
      ) : (
        <View style={styles.dateline}>
          <Text style={[styles.date, { color: colors.textSecondary }]}>{todayLabel()}</Text>
          <Pressable onPress={() => void onRefresh()} style={styles.statusPill} hitSlop={8}>
            <View
              style={[
                styles.dot,
                {
                  backgroundColor:
                    status === "live"
                      ? colors.semanticPass
                      : status === "loading"
                        ? colors.accentSignal
                        : colors.textMuted,
                },
              ]}
            />
            <Text style={[styles.statusText, { color: colors.textMuted }]}>{statusText}</Text>
          </Pressable>
        </View>
      )}

      {/* Ranking mode + topics */}
      <View style={[styles.filters, { borderBottomColor: colors.borderSubtle }]}>
        <View style={[styles.segment, { backgroundColor: colors.bgElevated }]}>
          {MODES.map((m) => {
            const active = m.id === rankMode;
            return (
              <Pressable
                key={m.id}
                onPress={() => setRankMode(m.id)}
                style={[styles.segmentBtn, active && { backgroundColor: colors.bgSurface }]}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: active ? colors.textPrimary : colors.textMuted },
                  ]}
                >
                  {m.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <ScrollView
          ref={chipsRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
        >
          {TOPICS.map((t) => {
            const active = t.id === topicId;
            return (
              <Pressable
                key={t.id}
                onPress={() => setTopicId(t.id)}
                onLayout={(e) => {
                  chipX.current[t.id] = e.nativeEvent.layout.x;
                  if (active) chipsRef.current?.scrollTo({ x: Math.max(0, e.nativeEvent.layout.x - 16), animated: false });
                }}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.textPrimary : "transparent",
                    borderColor: active ? colors.textPrimary : colors.borderStrong,
                  },
                ]}
              >
                <Text
                  style={[styles.chipText, { color: active ? colors.bgCanvas : colors.textSecondary }]}
                >
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {library.outboxCount > 0 ? (
        <Pressable
          onPress={() => void library.flush()}
          style={[styles.banner, { backgroundColor: colors.bgElevated }]}
        >
          <RefreshCw size={12} color={colors.accentSignal} />
          <Text style={[styles.bannerText, { color: colors.accentSignal }]}>
            {library.outboxCount} change{library.outboxCount === 1 ? "" : "s"} waiting to sync · tap to retry
          </Text>
        </Pressable>
      ) : null}

      {items.length === 0 ? (
        status === "loading" ? (
          <ScrollView contentContainerStyle={styles.listContent}>
            {slow ? (
              <Text style={[styles.slowNote, { color: colors.textMuted }]}>
                Waking up the server — the first load after a quiet spell can take up to a minute.
              </Text>
            ) : null}
            <FeedSkeleton />
          </ScrollView>
        ) : (
          <View style={styles.empty}>
            {status === "offline" ? <CloudOff size={28} color={colors.textMuted} /> : null}
            <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
              {status === "offline"
                ? "Can't reach Lekt"
                : debouncedQuery
                  ? `Nothing matches “${debouncedQuery}”`
                  : "No papers here yet"}
            </Text>
            <Text style={[styles.emptyBody, { color: colors.textSecondary }]}>
              {status === "offline"
                ? "Check your connection. Papers in your Queue are still readable offline."
                : debouncedQuery
                  ? topicId !== "all"
                    ? `Nothing in ${topic.label}. Try all topics or a broader term.`
                    : "Try a broader term."
                  : "New papers arrive every morning. Try another topic meanwhile."}
            </Text>
            {(() => {
              // a no-match search inside a topic: the useful action is widening the topic
              const widen = status !== "offline" && Boolean(debouncedQuery) && topicId !== "all";
              return (
                <Pressable
                  onPress={() => (widen ? setTopicId("all") : void load())}
                  style={[styles.retry, { backgroundColor: colors.textPrimary }]}
                >
                  <Text style={[styles.retryText, { color: colors.bgCanvas }]}>
                    {widen ? "Search all topics" : "Try again"}
                  </Text>
                </Pressable>
              );
            })()}
          </View>
        )
      ) : (
        <FlashList
          data={items}
          keyExtractor={(i) => i.paper.id}
          estimatedItemSize={240}
          renderItem={renderItem}
          extraData={[library.likedIds, library.bookmarkedIds, library.paperCollections, themeMode]}
          contentContainerStyle={styles.listContent}
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.6}
          keyboardDismissMode="on-drag"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void onRefresh()}
              tintColor={colors.accentSignal}
              colors={[colors.accentSignal]}
              progressBackgroundColor={colors.bgSurface}
            />
          }
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator style={styles.footer} color={colors.textMuted} />
            ) : !nextCursor && status === "live" && items.length > 4 ? (
              <Text style={[styles.endNote, { color: colors.textMuted }]}>
                You're all caught up · pull down for a fresh mix
              </Text>
            ) : null
          }
        />
      )}

      <SaveSheet
        visible={saveTarget !== null}
        paperTitle={saveTarget?.paper.title ?? ""}
        collections={library.collections}
        initialCollectionIds={saveTarget ? (library.paperCollections[saveTarget.paper.id] ?? []) : []}
        onAddCollection={library.addCollection}
        onSave={(ids) => {
          if (saveTarget) library.setPaperCollectionsForId(saveTarget, ids);
        }}
        onClose={() => setSaveTarget(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  masthead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 6,
  },
  brand: { flexDirection: "row", alignItems: "center", gap: 9 },
  brandTitle: { fontFamily: FONTS.displayBold, fontSize: 26, letterSpacing: -0.5 },
  actions: { flexDirection: "row", alignItems: "center", gap: 2 },
  dateline: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingTop: 2,
    paddingBottom: 10,
  },
  date: { fontFamily: FONTS.displayItalic, fontSize: 15 }, // a real italic face; fontStyle would fall back to the system font
  statusPill: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontFamily: FONTS.bodyMedium, fontSize: 11.5 },
  searchRow: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 10 },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
  },
  searchInput: { flex: 1, fontFamily: FONTS.body, fontSize: 14.5, paddingVertical: 0 },
  filters: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 10, gap: 10 },
  segment: {
    flexDirection: "row",
    borderRadius: 11,
    padding: 3,
    marginHorizontal: 14,
  },
  segmentBtn: { flex: 1, alignItems: "center", paddingVertical: 6, borderRadius: 8 },
  segmentText: { fontFamily: FONTS.bodySemi, fontSize: 12.5 },
  chips: { paddingHorizontal: 14, gap: 7 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 6 },
  chipText: { fontFamily: FONTS.bodySemi, fontSize: 12.5 },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingVertical: 7,
  },
  bannerText: { fontFamily: FONTS.bodySemi, fontSize: 12 },
  listContent: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 24 },
  slowNote: {
    fontFamily: FONTS.body,
    fontSize: 12.5,
    lineHeight: 18,
    textAlign: "center",
    paddingHorizontal: 24,
    marginBottom: 12,
  },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 8 },
  emptyTitle: { fontFamily: FONTS.displayBold, fontSize: 21, textAlign: "center" },
  emptyBody: {
    fontFamily: FONTS.body,
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
    maxWidth: 300,
  },
  retry: { marginTop: 10, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 11 },
  retryText: { fontFamily: FONTS.bodySemi, fontSize: 13.5 },
  footer: { paddingVertical: 20 },
  endNote: { fontFamily: FONTS.body, fontSize: 12, textAlign: "center", paddingVertical: 20 },
});
