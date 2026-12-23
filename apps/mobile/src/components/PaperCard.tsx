import React, { memo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useRouter } from "expo-router";
import { Image } from "expo-image";
import {
  Bookmark,
  CheckCircle2,
  ChevronDown,
  FolderPlus,
  Headphones,
  Heart,
  Pause,
  TrendingUp,
} from "lucide-react-native";
import type { FeedItem } from "@lekt/shared";
import { useAudioPlayer } from "../lib/audioPlayer";
import { formatAge, prefetchPaper } from "../lib/feedData";
import { formatInlineMath } from "../lib/mathText";
import { FONTS, useLektTheme } from "../lib/theme";
import { categoryLabel } from "../lib/topics";

type LayerKey = "problem" | "method" | "results" | "limitations";

const LAYERS: ReadonlyArray<{ key: LayerKey; label: string }> = [
  { key: "problem", label: "Problem" },
  { key: "method", label: "Method" },
  { key: "results", label: "Results" },
  { key: "limitations", label: "Caveats" },
];

export interface PaperCardProps {
  item: FeedItem;
  liked: boolean;
  bookmarked: boolean;
  saved: boolean;
  onToggleLike: (item: FeedItem) => void;
  onToggleBookmark: (item: FeedItem) => void;
  onSaveToCollection: (item: FeedItem) => void;
}

function PaperCardImpl({
  item,
  liked,
  bookmarked,
  saved,
  onToggleLike,
  onToggleBookmark,
  onSaveToCollection,
}: PaperCardProps) {
  const router = useRouter();
  const { colors } = useLektTheme();
  const audio = useAudioPlayer();
  const [expanded, setExpanded] = useState(false);
  // ~360dp phones: the footer row only has ~300px, so the audio pill drops its label
  const narrow = useWindowDimensions().width < 380;
  const [layer, setLayer] = useState<LayerKey>("problem");

  const { paper, card } = item;
  const lead = paper.authors[0]?.name ?? "Unknown authors";
  const authors = paper.authors.length > 1 ? `${lead} et al.` : lead;
  const isThisAudio = audio.activePaperId === paper.id;
  const playing = isThisAudio && audio.isPlaying;
  const audioLoading = isThisAudio && audio.isLoading;
  const metric = card.hook.highlight_metric ?? card.impact_badge;
  const isSummary = card.verification_status === "summary";
  const availableLayers = LAYERS.filter((l) => card[l.key].bullets.length > 0);
  const activeLayer = availableLayers.some((l) => l.key === layer)
    ? layer
    : (availableLayers[0]?.key ?? "problem");
  const upvoteLabel = paper.sources.includes("hackernews")
    ? `${paper.upvotes} points on Hacker News`
    : paper.sources.includes("huggingface")
      ? `${paper.upvotes} upvotes on Hugging Face`
      : `${paper.upvotes} community upvotes`;
  const open = () => router.push(`/paper/${paper.id}`);
  // URL, not boolean: FlashList recycles this component for other papers
  const [failedFigure, setFailedFigure] = useState<string | null>(null);

  return (
    <View
      style={[styles.card, { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }]}
    >
      <View style={styles.metaRow}>
        <Text style={[styles.meta, { color: colors.textMuted }]} numberOfLines={1}>
          <Text style={{ color: colors.textSecondary, fontFamily: FONTS.bodySemi }}>
            {categoryLabel(paper.categories[0])}
          </Text>
          {"  ·  "}
          {authors}
          {"  ·  "}
          {formatAge(paper.published_at)}
          {isSummary ? "  ·  Abstract only" : ""}
        </Text>
        {paper.upvotes > 0 ? (
          <View style={styles.trend} accessibilityLabel={upvoteLabel}>
            <TrendingUp size={12} color={colors.accentSignal} />
            <Text style={[styles.trendText, { color: colors.accentSignal }]}>{paper.upvotes}</Text>
          </View>
        ) : metric ? (
          <Text style={[styles.metric, { color: colors.accentSignal }]} numberOfLines={1}>
            {metric}
          </Text>
        ) : null}
      </View>

      <Pressable
        onPress={open}
        onPressIn={() => prefetchPaper(paper.id)}
        accessibilityRole="button"
        accessibilityLabel={`Open ${paper.title}`}
        android_ripple={{ color: colors.borderSubtle, borderless: false }}
      >
        <Text style={[styles.title, { color: colors.textPrimary }]}>{paper.title}</Text>
        <Text style={[styles.hook, { color: colors.textSecondary }]}>
          {formatInlineMath(card.hook.text)}
        </Text>
        {/* Key figure in the feed: whole figure on a paper panel (diagrams are often transparent or
            white), expo-image because many arXiv figures are SVG. Hidden if it fails to load. */}
        {card.key_figure_url && failedFigure !== card.key_figure_url ? (
          <View style={[styles.figure, { borderColor: colors.borderSubtle }]}>
            <Image
              source={{ uri: card.key_figure_url }}
              style={styles.figureImg}
              contentFit="contain"
              transition={150}
              recyclingKey={card.key_figure_url}
              accessibilityLabel={card.key_figure_caption ?? "Key figure"}
              onError={() => setFailedFigure(card.key_figure_url ?? null)}
            />
          </View>
        ) : null}
      </Pressable>

      {expanded && availableLayers.length > 0 ? (
        <View style={[styles.breakdown, { borderTopColor: colors.borderSubtle }]}>
          <View style={[styles.segment, { backgroundColor: colors.bgElevated }]}>
            {availableLayers.map((l) => {
              const active = l.key === activeLayer;
              return (
                <Pressable
                  key={l.key}
                  onPress={() => setLayer(l.key)}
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
                    {l.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {card[activeLayer].bullets.slice(0, 3).map((b, i) => (
            <Text key={`${activeLayer}-${i}`} style={[styles.bullet, { color: colors.textSecondary }]}>
              <Text style={{ color: colors.textPrimary, fontFamily: FONTS.bodySemi }}>
                {formatInlineMath(b.lead)}{" "}
              </Text>
              {formatInlineMath(b.text)}
            </Text>
          ))}
          {activeLayer === "results" && card.results.metrics.length > 0 ? (
            <View style={styles.metricsRow}>
              {card.results.metrics.slice(0, 4).map((m, i) => (
                <View
                  key={`${m.dataset}-${i}`}
                  style={[
                    styles.metricChip,
                    { backgroundColor: colors.bgElevated, borderColor: colors.borderSubtle },
                  ]}
                >
                  <Text style={[styles.metricChipText, { color: colors.textMuted }]}>
                    {m.dataset}{" "}
                    <Text style={{ color: colors.semanticPass }}>{m.value}</Text>
                    {m.baseline ? ` vs ${m.baseline}` : ""}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={[styles.footer, { borderTopColor: colors.borderSubtle }]}>
        <Pressable
          onPress={open}
          onPressIn={() => prefetchPaper(paper.id)}
          style={[styles.pill, { backgroundColor: colors.bgElevated }]}
        >
          <Text style={[styles.pillText, { color: colors.textPrimary }]}>
            {paper.read_time_minutes ? `Read · ${paper.read_time_minutes}m` : "Read"}
          </Text>
        </Pressable>
        {availableLayers.length > 0 ? (
          <Pressable
            onPress={() => setExpanded((v) => !v)}
            style={[styles.pill, expanded && { backgroundColor: colors.bgElevated }]}
            accessibilityState={{ expanded }}
          >
            <Text style={[styles.pillText, { color: colors.textSecondary }]}>Breakdown</Text>
            <ChevronDown
              size={14}
              color={colors.textSecondary}
              style={{ transform: [{ rotate: expanded ? "180deg" : "0deg" }] }}
            />
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => void audio.togglePlay(paper.id, card.audio_url, card.audio_duration_sec, paper.title)}
          style={[styles.pill, isThisAudio && { backgroundColor: colors.bgElevated }]}
          accessibilityLabel={playing ? "Pause audio brief" : "Play audio brief"}
        >
          {audioLoading ? (
            <ActivityIndicator size="small" color={colors.accentSignal} />
          ) : playing ? (
            <Pause size={13} color={colors.accentSignal} />
          ) : (
            <Headphones size={13} color={colors.textMuted} />
          )}
          {narrow ? null : (
            <Text style={[styles.mono, { color: isThisAudio ? colors.accentSignal : colors.textMuted }]}>
              {card.audio_duration_sec}s
            </Text>
          )}
        </Pressable>

        <View style={styles.spacer} />

        <Pressable onPress={() => onToggleLike(item)} hitSlop={10} style={styles.icon} accessibilityLabel="Like">
          <Heart
            size={17}
            color={liked ? colors.semanticWarn : colors.textMuted}
            fill={liked ? colors.semanticWarn : "transparent"}
          />
        </Pressable>
        <Pressable
          onPress={() => onToggleBookmark(item)}
          hitSlop={10}
          style={styles.icon}
          accessibilityLabel={bookmarked ? "Remove from queue" : "Add to queue"}
        >
          <Bookmark
            size={17}
            color={bookmarked ? colors.accentSignal : colors.textMuted}
            fill={bookmarked ? colors.accentSignal : "transparent"}
          />
        </Pressable>
        <Pressable
          onPress={() => onSaveToCollection(item)}
          hitSlop={10}
          style={styles.icon}
          accessibilityLabel="Save to collection"
        >
          {saved ? (
            <CheckCircle2 size={17} color={colors.semanticPass} />
          ) : (
            <FolderPlus size={17} color={colors.textMuted} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

export const PaperCard = memo(PaperCardImpl);

const styles = StyleSheet.create({
  figure: {
    marginTop: 12,
    borderWidth: 1,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#FAF8F4",
  },
  figureImg: { width: "100%", height: 190 },
  card: {
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 10,
    marginBottom: 12,
  },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  meta: { flex: 1, fontFamily: FONTS.body, fontSize: 12 },
  trend: { flexDirection: "row", alignItems: "center", gap: 3 },
  trendText: { fontFamily: FONTS.bodySemi, fontSize: 11.5 },
  metric: { fontFamily: FONTS.mono, fontSize: 11, maxWidth: 130 },
  title: {
    fontFamily: FONTS.display,
    fontSize: 21,
    lineHeight: 26.5,
    letterSpacing: -0.35,
    marginTop: 9,
  },
  hook: {
    fontFamily: FONTS.body,
    fontSize: 14.5,
    lineHeight: 22.5,
    marginTop: 8,
  },
  breakdown: { marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  segment: { flexDirection: "row", borderRadius: 10, padding: 3, alignSelf: "flex-start" },
  segmentBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 7 },
  segmentText: { fontFamily: FONTS.bodySemi, fontSize: 12 },
  bullet: { fontFamily: FONTS.body, fontSize: 13.5, lineHeight: 21, marginTop: 10 },
  metricsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 12 },
  metricChip: { borderWidth: 1, borderRadius: 7, paddingHorizontal: 8, paddingVertical: 4 },
  metricChipText: { fontFamily: FONTS.mono, fontSize: 11 },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    marginTop: 14,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 30,
    paddingHorizontal: 8,
    borderRadius: 9,
  },
  pillText: { fontFamily: FONTS.bodySemi, fontSize: 12 },
  mono: { fontFamily: FONTS.mono, fontSize: 11 },
  spacer: { flex: 1 },
  icon: { width: 29, height: 34, alignItems: "center", justifyContent: "center" },
});
