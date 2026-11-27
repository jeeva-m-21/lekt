import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Image,
  Linking,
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
import { Audio } from "expo-av";
import {
  ArrowLeft,
  ExternalLink,
  Headphones,
  Pause,
  Play,
} from "lucide-react-native";
import { LEKT_COLORS, type FeedItem } from "@lekt/shared";
import {
  DEFAULT_API_URL,
  fetchMobilePaperById,
  getInitialMockFeed,
  resolveAudioUrl,
} from "../../src/lib/feedData";
import { getBookmarkedCards, getCachedAudioUri } from "../../src/lib/offlineStore";

const COLORS = LEKT_COLORS.dark;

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

  const [item, setItem] = useState<FeedItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [disclosure, setDisclosure] = useState<"compact" | "original">(
    "compact"
  );
  const [fontScale, setFontScale] = useState<FontScale>("M");
  const [playingAudio, setPlayingAudio] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioPosMs, setAudioPosMs] = useState(0);
  const [audioDurMs, setAudioDurMs] = useState(0);
  const soundRef = useRef<Audio.Sound | null>(null);
  const progressAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let active = true;
    const paperId = typeof id === "string" ? id : "";

    async function load() {
      const cached = await getBookmarkedCards();
      const localMatch =
        cached.find((c) => c.paper.id === paperId) ??
        getInitialMockFeed().find((m) => m.paper.id === paperId) ??
        null;
      if (active && localMatch) {
        setItem(localMatch);
      }

      const remote = await fetchMobilePaperById(paperId, DEFAULT_API_URL);
      if (active && remote) {
        setItem(remote);
      }
      if (active) setLoading(false);
    }

    void load();

    return () => {
      active = false;
      if (soundRef.current) {
        void soundRef.current.unloadAsync();
        soundRef.current = null;
      }
    };
  }, [id]);

  function handleScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const scrollable = contentSize.height - layoutMeasurement.height;
    if (scrollable <= 0) return;
    const pct = Math.min(1, Math.max(0, contentOffset.y / scrollable));
    progressAnim.setValue(pct);
  }

  async function handleToggleAudio() {
    if (!item || audioLoading) return;
    try {
      if (soundRef.current) {
        if (playingAudio) {
          await soundRef.current.pauseAsync();
          setPlayingAudio(false);
        } else {
          await soundRef.current.playAsync();
          setPlayingAudio(true);
        }
        return;
      }

      setAudioLoading(true);
      await Audio.setAudioModeAsync({ playsInSilentModeIOS: true });
      const cachedUri = await getCachedAudioUri(item.paper.id);
      const uri =
        cachedUri ??
        resolveAudioUrl(item.paper.id, item.card.audio_url, DEFAULT_API_URL);
      const { sound } = await Audio.Sound.createAsync(
        { uri },
        { shouldPlay: true },
        (status) => {
          if (!status.isLoaded) return;
          setAudioPosMs(status.positionMillis ?? 0);
          setAudioDurMs(
            status.durationMillis ?? item.card.audio_duration_sec * 1000
          );
          if (status.didJustFinish) {
            setPlayingAudio(false);
            setAudioPosMs(0);
          }
        }
      );
      soundRef.current = sound;
      setPlayingAudio(true);
    } catch {
      setPlayingAudio(false);
    } finally {
      setAudioLoading(false);
    }
  }

  if (loading && !item) {
    return (
      <SafeAreaView style={styles.centerContainer}>
        <ActivityIndicator size="large" color={COLORS.accentSignal} />
        <Text style={styles.loadingText}>Loading paper...</Text>
      </SafeAreaView>
    );
  }

  if (!item) {
    return (
      <SafeAreaView style={styles.centerContainer}>
        <Text style={styles.errorTitle}>Paper not found</Text>
        <Pressable onPress={() => router.back()} style={styles.backPill}>
          <Text style={styles.backPillText}>Back to Feed</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const { paper, card } = item;
  const fullDoc = card.full_document as
    | { sections?: DocSection[] }
    | null
    | undefined;
  const docSections = Array.isArray(fullDoc?.sections) ? fullDoc.sections : [];
  const typo = SCALE_MAP[fontScale];

  const progressWidth = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ["0%", "100%"],
  });

  const cycleFontScale = () => {
    setFontScale((prev) => (prev === "S" ? "M" : prev === "M" ? "L" : "S"));
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      {/* Sticky Top Reader Bar */}
      <View style={styles.topBarWrap}>
        <View style={styles.topBar}>
          <Pressable
            onPress={() => router.back()}
            style={styles.backBtn}
            accessibilityLabel="Back to feed"
          >
            <ArrowLeft size={18} color={COLORS.textPrimary} />
            <Text style={styles.backBtnText}>Feed</Text>
          </Pressable>

          <View style={styles.topRightControls}>
            <Pressable
              onPress={cycleFontScale}
              style={styles.aaBtn}
              accessibilityLabel="Cycle reading text size"
            >
              <Text style={styles.aaBtnText}>Aa · {fontScale}</Text>
            </Pressable>

            <View style={styles.disclosureGroup}>
              {(["compact", "original"] as const).map((mode) => (
                <Pressable
                  key={mode}
                  onPress={() => setDisclosure(mode)}
                  style={[
                    styles.disclosureBtn,
                    disclosure === mode ? styles.disclosureBtnActive : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.disclosureText,
                      disclosure === mode ? styles.disclosureTextActive : null,
                    ]}
                  >
                    {mode === "compact" ? "Compact" : "Original"}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        </View>
        <View style={styles.progressTrack}>
          <Animated.View
            style={[styles.progressFill, { width: progressWidth }]}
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
        <Text style={styles.metaLine}>
          {paper.venue ?? paper.categories[0] ?? "arXiv"} ·{" "}
          {paper.arxiv_id ?? paper.published_at.slice(0, 4)} ·{" "}
          {paper.read_time_minutes} min read
        </Text>

        {/* Title & Authors */}
        <Text style={styles.title}>{paper.title}</Text>
        <Text style={styles.authors}>
          {paper.authors.map((a) => a.name).join(", ")}
        </Text>

        {/* Action Strip: 60s Audio Brief + Source PDF */}
        <View style={styles.actionStrip}>
          <Pressable
            onPress={() => void handleToggleAudio()}
            style={styles.audioBtn}
          >
            {audioLoading ? (
              <ActivityIndicator size="small" color={COLORS.bgCanvas} />
            ) : playingAudio ? (
              <Pause size={15} color={COLORS.bgCanvas} />
            ) : (
              <Play size={15} color={COLORS.bgCanvas} />
            )}
            <Headphones size={15} color={COLORS.bgCanvas} />
            <Text style={styles.audioBtnText}>
              {playingAudio || audioPosMs > 0
                ? `${formatTime(audioPosMs)} / ${formatTime(
                    audioDurMs || card.audio_duration_sec * 1000
                  )}`
                : `Play ${card.audio_duration_sec}s brief`}
            </Text>
          </Pressable>

          {paper.oa_pdf_url ? (
            <Pressable
              onPress={() => void Linking.openURL(paper.oa_pdf_url!)}
              style={styles.pdfBtn}
            >
              <ExternalLink size={14} color={COLORS.textPrimary} />
              <Text style={styles.pdfBtnText}>PDF</Text>
            </Pressable>
          ) : null}
        </View>

        {/* 30s Hook */}
        <View style={styles.hookCard}>
          <Text style={styles.hookTag}>30-SECOND HOOK</Text>
          <Text style={styles.hookBody}>{card.hook.text}</Text>
        </View>

        {/* Key Figure if present */}
        {card.key_figure_url ? (
          <View style={styles.figureCard}>
            <Image
              source={{ uri: card.key_figure_url }}
              style={styles.figureImage}
              resizeMode="contain"
            />
            {card.key_figure_caption ? (
              <Text style={styles.figureCaption}>
                {card.key_figure_caption}
              </Text>
            ) : null}
          </View>
        ) : null}

        {/* Structured Full Document OR PMRC Layers */}
        {docSections.length > 0 ? (
          <View style={styles.sectionsList}>
            {docSections.map((sec, idx) => (
              <View key={sec.id ?? idx} style={styles.sectionBlock}>
                <Text style={styles.sectionTitle}>
                  {sec.title ?? `Section ${idx + 1}`}
                </Text>
                {disclosure === "compact" && sec.compact_summary ? (
                  <Text
                    style={[
                      styles.bodyText,
                      { fontSize: typo.body, lineHeight: typo.line },
                    ]}
                  >
                    {sec.compact_summary}
                  </Text>
                ) : (
                  <View style={styles.blocksStack}>
                    {(sec.blocks ?? []).map((b, bIdx) => {
                      if (b.type === "equation" && b.latex) {
                        return (
                          <View key={bIdx} style={styles.equationBox}>
                            <Text style={styles.equationText}>{b.latex}</Text>
                          </View>
                        );
                      }
                      if (b.text) {
                        return (
                          <Text
                            key={bIdx}
                            style={[
                              styles.bodyText,
                              { fontSize: typo.body, lineHeight: typo.line },
                            ]}
                          >
                            {b.text}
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
                <Text style={styles.sectionTitle}>{label}</Text>
                {layer.bullets.map((b, idx) => (
                  <Text
                    key={idx}
                    style={[
                      styles.bodyText,
                      { fontSize: typo.body, lineHeight: typo.line },
                    ]}
                  >
                    <Text style={styles.bulletLead}>{b.lead} </Text>
                    {b.text}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bgCanvas,
  },
  centerContainer: {
    flex: 1,
    backgroundColor: COLORS.bgCanvas,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    color: COLORS.textSecondary,
    fontSize: 15,
  },
  errorTitle: {
    color: COLORS.textPrimary,
    fontSize: 18,
    fontWeight: "600",
    marginBottom: 14,
  },
  backPill: {
    backgroundColor: COLORS.accentSignal,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
  },
  backPillText: {
    color: COLORS.bgCanvas,
    fontWeight: "600",
  },
  topBarWrap: {
    backgroundColor: COLORS.bgCanvas,
  },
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
    backgroundColor: COLORS.bgSurface,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  aaBtnText: {
    color: COLORS.textPrimary,
    fontSize: 12.5,
    fontWeight: "600",
  },
  progressTrack: {
    height: 2,
    width: "100%",
    backgroundColor: COLORS.borderSubtle,
  },
  progressFill: {
    height: 2,
    backgroundColor: COLORS.accentSignal,
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 6,
  },
  backBtnText: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: "500",
  },
  disclosureGroup: {
    flexDirection: "row",
    backgroundColor: COLORS.bgSurface,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    padding: 2,
  },
  disclosureBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 6,
  },
  disclosureBtnActive: {
    backgroundColor: COLORS.accentSignal,
  },
  disclosureText: {
    color: COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: "600",
  },
  disclosureTextActive: {
    color: COLORS.bgCanvas,
  },
  scrollContent: {
    padding: 18,
    paddingBottom: 56,
  },
  metaLine: {
    color: COLORS.textMuted,
    fontSize: 13,
    marginBottom: 8,
  },
  title: {
    color: COLORS.textPrimary,
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 26,
    lineHeight: 33,
    marginBottom: 8,
  },
  authors: {
    color: COLORS.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 16,
  },
  actionStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 18,
  },
  audioBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    backgroundColor: COLORS.accentSignal,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  audioBtnText: {
    color: COLORS.bgCanvas,
    fontSize: 14,
    fontWeight: "600",
  },
  pdfBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.bgSurface,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
  },
  pdfBtnText: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: "500",
  },
  hookCard: {
    backgroundColor: COLORS.bgSurface,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    borderRadius: 12,
    padding: 14,
    marginBottom: 22,
  },
  hookTag: {
    color: COLORS.accentSignal,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
    marginBottom: 6,
  },
  hookBody: {
    color: COLORS.textPrimary,
    fontSize: 15,
    lineHeight: 22,
  },
  figureCard: {
    backgroundColor: COLORS.bgSurface,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    borderRadius: 12,
    padding: 12,
    marginBottom: 22,
  },
  figureImage: {
    width: "100%",
    height: 200,
    borderRadius: 8,
    backgroundColor: COLORS.bgElevated,
  },
  figureCaption: {
    color: COLORS.textSecondary,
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
    color: COLORS.textPrimary,
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 20,
  },
  blocksStack: {
    gap: 12,
  },
  bodyText: {
    color: COLORS.textSecondary,
    fontFamily: "PlusJakartaSans_400Regular",
  },
  bulletLead: {
    color: COLORS.textPrimary,
    fontWeight: "600",
  },
  equationBox: {
    backgroundColor: COLORS.bgSurface,
    borderLeftWidth: 3,
    borderLeftColor: COLORS.accentSignal,
    padding: 12,
    borderRadius: 6,
  },
  equationText: {
    color: COLORS.textPrimary,
    fontSize: 13.5,
    fontFamily: "monospace",
  },
});
