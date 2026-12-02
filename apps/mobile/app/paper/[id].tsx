import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Image,
  Linking,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  ExternalLink,
  FolderPlus,
  Headphones,
  Heart,
  Pause,
  Play,
  X,
} from "lucide-react-native";
import type { FeedItem } from "@lekt/shared";
import { SaveSheet } from "../../src/components/SaveSheet";
import { useAudioPlayer } from "../../src/lib/audioPlayer";
import { formatInlineMath } from "../../src/lib/mathText";
import {
  DEFAULT_API_URL,
  fetchMobilePaperById,
  getInitialMockFeed,
} from "../../src/lib/feedData";
import { useLibrary } from "../../src/lib/libraryStore";
import {
  cacheBookmarkedCard,
  enqueueInteraction,
  flushOutbox,
  generateEventId,
  getBookmarkedCards,
  removeBookmarkedCard,
} from "../../src/lib/offlineStore";
import { useLektTheme } from "../../src/lib/theme";

interface DocBlock {
  type?: string;
  text?: string;
  latex?: string;
  caption?: string;
}

interface DocSection {
  id?: string;
  title?: string;
  compact_summary?: string;
  blocks?: DocBlock[];
}

type FontScale = "S" | "M" | "L";

const SCALE_MAP: Record<FontScale, { body: number; line: number }> = {
  S: { body: 14.5, line: 22 },
  M: { body: 16, line: 25 },
  L: { body: 18, line: 28 },
};

function formatTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

export default function MobilePaperDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useLektTheme();
  const audio = useAudioPlayer();
  const library = useLibrary();

  const [item, setItem] = useState<FeedItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [bookmarked, setBookmarked] = useState(false);
  const [disclosure, setDisclosure] = useState<"compact" | "original">("compact");
  const [fontScale, setFontScale] = useState<FontScale>("M");
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);

  const progressAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let active = true;
    const paperId = typeof id === "string" ? id : "";

    async function load() {
      const cached = await getBookmarkedCards();
      const isCached = cached.some((c) => c.paper.id === paperId);
      if (active) setBookmarked(isCached);

      const localMatch =
        cached.find((c) => c.paper.id === paperId) ??
        getInitialMockFeed().find((m) => m.paper.id === paperId) ??
        null;
      if (active && localMatch) {
        setItem(localMatch);
        library.seedFromFeed([localMatch]);
      }

      const remote = await fetchMobilePaperById(paperId, DEFAULT_API_URL);
      if (active && remote) {
        setItem(remote);
        library.seedFromFeed([remote]);
        if (remote.user_state.bookmarked) setBookmarked(true);
      }
      if (active) setLoading(false);
    }

    void load();

    return () => {
      active = false;
    };
  }, [id, library.seedFromFeed]);

  function handleScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const scrollable = contentSize.height - layoutMeasurement.height;
    if (scrollable <= 0) return;
    const pct = Math.min(1, Math.max(0, contentOffset.y / scrollable));
    progressAnim.setValue(pct);
  }

  if (loading && !item) {
    return (
      <SafeAreaView
        style={[styles.centerContainer, { backgroundColor: colors.bgCanvas }]}
      >
        <ActivityIndicator size="large" color={colors.accentSignal} />
        <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
          Loading paper...
        </Text>
      </SafeAreaView>
    );
  }

  if (!item) {
    return (
      <SafeAreaView
        style={[styles.centerContainer, { backgroundColor: colors.bgCanvas }]}
      >
        <Text style={[styles.errorTitle, { color: colors.textPrimary }]}>
          Paper not found
        </Text>
        <Pressable
          onPress={() => router.back()}
          style={[styles.backPill, { backgroundColor: colors.accentSignal }]}
        >
          <Text style={[styles.backPillText, { color: colors.bgCanvas }]}>
            Back to Feed
          </Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const { paper, card } = item;
  const fullDoc = card.full_document as
    | { sections?: DocSection[] }
    | null
    | undefined;
  const docSections = (Array.isArray(fullDoc?.sections) ? fullDoc.sections : []).filter(
    (sec) => {
      const hasSummary = Boolean(sec.compact_summary?.trim());
      const hasBlocks = Array.isArray(sec.blocks) && sec.blocks.some((b) => Boolean(b.text?.trim() || b.latex?.trim()));
      return hasSummary || hasBlocks;
    }
  );
  const typo = SCALE_MAP[fontScale];

  const isThisAudio = audio.activePaperId === paper.id;
  const isPlaying = isThisAudio && audio.isPlaying;
  const isAudioLoading = isThisAudio && audio.isLoading;
  const audioProgressPct =
    isThisAudio && audio.durationMs > 0
      ? Math.min(100, Math.round((audio.positionMs / audio.durationMs) * 100))
      : 0;

  const liked = Boolean(library.likedIds[paper.id]);
  const saved = library.isPaperSaved(paper.id);

  const progressWidth = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ["0%", "100%"],
  });

  const cycleFontScale = () => {
    setFontScale((prev) => (prev === "S" ? "M" : prev === "M" ? "L" : "S"));
  };

  const handleToggleLike = () => {
    const next = !liked;
    library.setLiked(paper.id, next);
    void enqueueInteraction({
      id: generateEventId(),
      paper_id: paper.id,
      feed_query_id: null,
      interaction_type: next ? "like" : "unlike",
      dwell_ms: null,
      client_ts: new Date().toISOString(),
    }).then(() => flushOutbox(DEFAULT_API_URL));
  };

  const handleToggleBookmark = () => {
    const next = !bookmarked;
    setBookmarked(next);
    if (next) {
      void cacheBookmarkedCard(item);
    } else {
      void removeBookmarkedCard(paper.id);
    }
    void enqueueInteraction({
      id: generateEventId(),
      paper_id: paper.id,
      feed_query_id: null,
      interaction_type: next ? "bookmark" : "unbookmark",
      dwell_ms: null,
      client_ts: new Date().toISOString(),
    }).then(() => flushOutbox(DEFAULT_API_URL));
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.bgCanvas }]}
      edges={["top"]}
    >
      {/* Sticky Top Reader Bar */}
      <View style={[styles.topBarWrap, { backgroundColor: colors.bgCanvas }]}>
        <View style={styles.topBar}>
          <Pressable
            onPress={() => router.back()}
            style={styles.backBtn}
            accessibilityLabel="Back to feed"
          >
            <ArrowLeft size={18} color={colors.textPrimary} />
            <Text style={[styles.backBtnText, { color: colors.textPrimary }]}>
              Feed
            </Text>
          </Pressable>

          <View style={styles.topRightControls}>
            <Pressable
              onPress={cycleFontScale}
              style={[
                styles.aaBtn,
                {
                  backgroundColor: colors.bgSurface,
                  borderColor: colors.borderSubtle,
                },
              ]}
              accessibilityLabel="Cycle reading text size"
            >
              <Text style={[styles.aaBtnText, { color: colors.textPrimary }]}>
                Aa · {fontScale}
              </Text>
            </Pressable>

            <View
              style={[
                styles.disclosureGroup,
                {
                  backgroundColor: colors.bgSurface,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              {(["compact", "original"] as const).map((mode) => {
                const active = disclosure === mode;
                return (
                  <Pressable
                    key={mode}
                    onPress={() => setDisclosure(mode)}
                    style={[
                      styles.disclosureBtn,
                      active ? { backgroundColor: colors.accentSignal } : null,
                    ]}
                  >
                    <Text
                      style={[
                        styles.disclosureText,
                        {
                          color: active
                            ? colors.bgCanvas
                            : colors.textSecondary,
                        },
                      ]}
                    >
                      {mode === "compact" ? "Compact" : "Original"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
        <View
          style={[styles.progressTrack, { backgroundColor: colors.borderSubtle }]}
        >
          <Animated.View
            style={[
              styles.progressFill,
              { backgroundColor: colors.accentSignal, width: progressWidth },
            ]}
          />
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        onScroll={handleScroll}
        scrollEventThrottle={16}
      >
        {/* Metadata */}
        <Text style={[styles.metaLine, { color: colors.textMuted }]}>
          {paper.venue ?? paper.categories[0] ?? "arXiv"} ·{" "}
          {paper.arxiv_id ?? paper.published_at.slice(0, 4)} ·{" "}
          {paper.read_time_minutes} min read
        </Text>

        {/* Title & Authors */}
        <Text style={[styles.title, { color: colors.textPrimary }]}>
          {paper.title}
        </Text>
        <Text style={[styles.authors, { color: colors.textSecondary }]}>
          {paper.authors.map((a) => a.name).join(", ")}
        </Text>

        {/* Action Strip */}
        <View style={styles.actionStrip}>
          <Pressable
            onPress={() =>
              void audio.togglePlay(
                paper.id,
                card.audio_url,
                card.audio_duration_sec
              )
            }
            style={[styles.audioBtn, { backgroundColor: colors.accentSignal }]}
          >
            {isAudioLoading ? (
              <ActivityIndicator size="small" color={colors.bgCanvas} />
            ) : isPlaying ? (
              <Pause size={14} color={colors.bgCanvas} />
            ) : (
              <Play size={14} color={colors.bgCanvas} />
            )}
            <Headphones size={14} color={colors.bgCanvas} />
            <Text style={[styles.audioBtnText, { color: colors.bgCanvas }]}>
              {isThisAudio
                ? `${formatTime(audio.positionMs)} / ${formatTime(
                    audio.durationMs || card.audio_duration_sec * 1000
                  )}`
                : `${card.audio_duration_sec}s brief`}
            </Text>
          </Pressable>

          {paper.oa_pdf_url ? (
            <Pressable
              onPress={() => void Linking.openURL(paper.oa_pdf_url!)}
              style={[
                styles.pdfBtn,
                {
                  backgroundColor: colors.bgSurface,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              <ExternalLink size={14} color={colors.textPrimary} />
              <Text style={[styles.pdfBtnText, { color: colors.textPrimary }]}>
                PDF
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.readerQuickActions}>
            <Pressable onPress={handleToggleLike} hitSlop={8}>
              <Heart
                size={18}
                color={liked ? colors.semanticWarn : colors.textMuted}
                fill={liked ? colors.semanticWarn : "transparent"}
              />
            </Pressable>
            <Pressable onPress={handleToggleBookmark} hitSlop={8}>
              <Bookmark
                size={18}
                color={bookmarked ? colors.accentSignal : colors.textMuted}
                fill={bookmarked ? colors.accentSignal : "transparent"}
              />
            </Pressable>
            <Pressable onPress={() => setSaveOpen(true)} hitSlop={8}>
              {saved ? (
                <CheckCircle2 size={18} color={colors.semanticPass} />
              ) : (
                <FolderPlus size={18} color={colors.textMuted} />
              )}
            </Pressable>
          </View>
        </View>

        {/* Active Audio Progress Bar */}
        {isThisAudio ? (
          <View
            style={[
              styles.audioTrack,
              { backgroundColor: colors.borderSubtle },
            ]}
          >
            <View
              style={[
                styles.audioTrackFill,
                {
                  backgroundColor: colors.accentSignal,
                  width: `${audioProgressPct}%`,
                },
              ]}
            />
          </View>
        ) : null}

        {/* 30s Hook */}
        <View
          style={[
            styles.hookCard,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
            },
          ]}
        >
          <Text style={[styles.hookTag, { color: colors.accentSignal }]}>
            TL;DR
          </Text>
          <Text style={[styles.hookBody, { color: colors.textPrimary }]}>
            {formatInlineMath(card.hook.text)}
          </Text>
        </View>

        {/* Key Figure with Tap-to-Zoom */}
        {card.key_figure_url ? (
          <Pressable
            onPress={() => setLightboxOpen(true)}
            style={[
              styles.figureCard,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
              },
            ]}
          >
            <Image
              source={{ uri: card.key_figure_url }}
              style={[
                styles.figureImage,
                { backgroundColor: colors.bgElevated },
              ]}
              resizeMode="contain"
            />
            {card.key_figure_caption ? (
              <Text
                style={[styles.figureCaption, { color: colors.textSecondary }]}
              >
                {card.key_figure_caption}
              </Text>
            ) : null}
          </Pressable>
        ) : null}

        {/* Structured Full Document OR PMRC Layers */}
        {docSections.length > 0 ? (
          <View style={styles.sectionsList}>
            {docSections.map((sec, idx) => (
              <View key={sec.id ?? idx} style={styles.sectionBlock}>
                <Text
                  style={[styles.sectionTitle, { color: colors.textPrimary }]}
                >
                  {sec.title ?? `Section ${idx + 1}`}
                </Text>
                {disclosure === "compact" && sec.compact_summary ? (
                  <Text
                    style={[
                      styles.bodyText,
                      {
                        color: colors.textSecondary,
                        fontSize: typo.body,
                        lineHeight: typo.line,
                      },
                    ]}
                  >
                    {sec.compact_summary}
                  </Text>
                ) : (
                  <View style={styles.blocksStack}>
                    {(sec.blocks ?? []).map((b, bIdx) => {
                      if (b.type === "equation" && b.latex) {
                        return (
                          <View
                            key={bIdx}
                            style={[
                              styles.equationBox,
                              {
                                backgroundColor: colors.bgSurface,
                                borderLeftColor: colors.accentSignal,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.equationText,
                                { color: colors.textPrimary },
                              ]}
                            >
                              {formatInlineMath(b.latex)}
                            </Text>
                          </View>
                        );
                      }
                      if (b.text) {
                        return (
                          <Text
                            key={bIdx}
                            style={[
                              styles.bodyText,
                              {
                                color: colors.textSecondary,
                                fontSize: typo.body,
                                lineHeight: typo.line,
                              },
                            ]}
                          >
                            {formatInlineMath(b.text)}
                          </Text>
                        );
                      }
                      return null;
                    })}
                  </View>
                )}
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.sectionsList}>
            {(
              [
                ["Problem", card.problem],
                ["Method", card.method],
                ["Results", card.results],
                ["Caveats", card.limitations],
              ] as const
            ).map(([label, layer]) => (
              <View key={label} style={styles.sectionBlock}>
                <Text
                  style={[styles.sectionTitle, { color: colors.textPrimary }]}
                >
                  {label}
                </Text>
                {layer.bullets.map((b, idx) => (
                  <Text
                    key={idx}
                    style={[
                      styles.bodyText,
                      {
                        color: colors.textSecondary,
                        fontSize: typo.body,
                        lineHeight: typo.line,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: colors.textPrimary,
                        fontFamily: "PlusJakartaSans_600SemiBold",
                      }}
                    >
                      {formatInlineMath(b.lead)}{" "}
                    </Text>
                    {formatInlineMath(b.text)}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Figure Lightbox Modal */}
      {card.key_figure_url ? (
        <Modal
          visible={lightboxOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setLightboxOpen(false)}
        >
          <View style={styles.lightboxBackdrop}>
            <Pressable
              onPress={() => setLightboxOpen(false)}
              style={styles.lightboxClose}
            >
              <X size={22} color="#FFFFFF" />
            </Pressable>
            <Image
              source={{ uri: card.key_figure_url }}
              style={styles.lightboxImg}
              resizeMode="contain"
            />
            {card.key_figure_caption ? (
              <Text style={styles.lightboxCaption}>
                {card.key_figure_caption}
              </Text>
            ) : null}
          </View>
        </Modal>
      ) : null}

      <SaveSheet
        visible={saveOpen}
        paperTitle={paper.title}
        collections={library.collections}
        initialCollectionIds={library.paperCollections[paper.id] ?? []}
        onAddCollection={library.addCollection}
        onSave={(collectionIds) => {
          library.setPaperCollectionsForId(item, collectionIds);
          void enqueueInteraction({
            id: generateEventId(),
            paper_id: paper.id,
            feed_query_id: null,
            interaction_type: collectionIds.length > 0 ? "save" : "unsave",
            dwell_ms: null,
            client_ts: new Date().toISOString(),
          }).then(() => flushOutbox(DEFAULT_API_URL));
        }}
        onClose={() => setSaveOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  centerContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 15,
  },
  errorTitle: {
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 20,
    marginBottom: 14,
  },
  backPill: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
  },
  backPillText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
  },
  topBarWrap: {},
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  topRightControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  aaBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  aaBtnText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12.5,
  },
  progressTrack: {
    height: 2,
    width: "100%",
  },
  progressFill: {
    height: 2,
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  backBtnText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 15,
  },
  disclosureGroup: {
    flexDirection: "row",
    borderRadius: 8,
    borderWidth: 1,
    padding: 2,
  },
  disclosureBtn: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 6,
  },
  disclosureText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12.5,
  },
  scrollContent: {
    padding: 18,
    paddingBottom: 56,
  },
  metaLine: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 12.5,
    marginBottom: 8,
  },
  title: {
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 26,
    lineHeight: 33,
    letterSpacing: -0.3,
    marginBottom: 8,
  },
  authors: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 16,
  },
  actionStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 14,
  },
  audioBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 10,
  },
  audioBtnText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 13.5,
  },
  pdfBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
  },
  pdfBtnText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 13.5,
  },
  readerQuickActions: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 14,
  },
  audioTrack: {
    height: 3,
    borderRadius: 2,
    overflow: "hidden",
    marginBottom: 16,
  },
  audioTrackFill: {
    height: 3,
  },
  hookCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 22,
  },
  hookTag: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 11,
    letterSpacing: 0.8,
    marginBottom: 6,
  },
  hookBody: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 15,
    lineHeight: 22,
  },
  figureCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 22,
  },
  figureImage: {
    width: "100%",
    height: 200,
    borderRadius: 8,
  },
  figureCaption: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12.5,
    lineHeight: 18,
    marginTop: 8,
  },
  sectionsList: {
    gap: 24,
  },
  sectionBlock: {
    gap: 10,
  },
  sectionTitle: {
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 21,
  },
  blocksStack: {
    gap: 12,
  },
  bodyText: {
    fontFamily: "PlusJakartaSans_400Regular",
  },
  equationBox: {
    borderLeftWidth: 3,
    padding: 12,
    borderRadius: 6,
  },
  equationText: {
    fontSize: 13.5,
    fontFamily: "monospace",
  },
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.92)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  lightboxClose: {
    position: "absolute",
    top: 48,
    right: 20,
    padding: 8,
    zIndex: 10,
  },
  lightboxImg: {
    width: "100%",
    height: "65%",
  },
  lightboxCaption: {
    color: "#D6D1C7",
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 19,
    textAlign: "center",
    marginTop: 14,
  },
});
