import React, { useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import {
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FolderPlus,
  Headphones,
  Heart,
  Pause,
  Play,
  WifiOff,
} from "lucide-react-native";
import { cardStatusLabel, type FeedItem } from "@lekt/shared";
import { useAudioPlayer } from "../lib/audioPlayer";
import { formatInlineMath } from "../lib/mathText";
import { useLektTheme } from "../lib/theme";

type PmrcLayerKey = "problem" | "method" | "results" | "limitations";

const PMRC_TABS: ReadonlyArray<{ key: PmrcLayerKey; label: string }> = [
  { key: "problem", label: "Problem" },
  { key: "method", label: "Method" },
  { key: "results", label: "Results" },
  { key: "limitations", label: "Caveats" },
];

export interface MobilePaperCardProps {
  item: FeedItem;
  liked: boolean;
  bookmarked: boolean;
  saved: boolean;
  offlineReady?: boolean;
  defaultExpanded?: boolean;
  onToggleLike: (item: FeedItem) => void;
  onToggleBookmark: (item: FeedItem) => void;
  onSaveToCollection: (item: FeedItem) => void;
}

function formatSec(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

export function MobilePaperCard({
  item,
  liked,
  bookmarked,
  saved,
  offlineReady = false,
  defaultExpanded = false,
  onToggleLike,
  onToggleBookmark,
  onSaveToCollection,
}: MobilePaperCardProps) {
  const router = useRouter();
  const { colors } = useLektTheme();
  const audio = useAudioPlayer();

  const [expanded, setExpanded] = useState(defaultExpanded);
  const [activeLayer, setActiveLayer] = useState<PmrcLayerKey>("problem");

  const { paper, card } = item;
  const isThisAudio = audio.activePaperId === paper.id;
  const isPlaying = isThisAudio && audio.isPlaying;
  const isAudioLoading = isThisAudio && audio.isLoading;

  const leadAuthor = paper.authors[0]?.name ?? "Unknown";
  const authorSummary =
    paper.authors.length > 1 ? `${leadAuthor} et al.` : leadAuthor;
  const venueOrCat = paper.venue ?? paper.categories[0] ?? "arXiv";
  const year = paper.published_at.slice(0, 4);
  const primaryMetric = card.hook.highlight_metric ?? card.impact_badge;
  const status = cardStatusLabel(card.verification_status);

  const layerContent = card[activeLayer];
  const bullets = layerContent.bullets.slice(0, 3);

  const progressPct =
    isThisAudio && audio.durationMs > 0
      ? Math.min(100, Math.round((audio.positionMs / audio.durationMs) * 100))
      : 0;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.bgSurface,
          borderColor: colors.borderSubtle,
        },
      ]}
    >
      {/* 1. Quiet Single-Line Metadata */}
      <View style={styles.metaRow}>
        <Text
          style={[styles.metaText, { color: colors.textMuted }]}
          numberOfLines={1}
        >
          <Text style={{ color: colors.textSecondary, fontWeight: "600" }}>
            {venueOrCat}
          </Text>
          {" · "}
          {authorSummary}
          {" · "}
          {year}
        </Text>

        <View style={styles.metaRight}>
          {offlineReady ? (
            <View style={styles.offlineDotWrap}>
              <WifiOff size={11} color={colors.semanticPass} />
            </View>
          ) : null}
          {primaryMetric ? (
            <Text
              style={[styles.primaryMetric, { color: colors.accentSignal }]}
              numberOfLines={1}
            >
              {primaryMetric}
            </Text>
          ) : (
            <Text style={[styles.readTime, { color: colors.textMuted }]}>
              {paper.read_time_minutes}m
            </Text>
          )}
        </View>
      </View>

      {/* 2. Editorial Title */}
      <Pressable
        onPress={() => router.push(`/paper/${paper.id}`)}
        accessibilityRole="button"
        accessibilityLabel={`Open ${paper.title}`}
      >
        <Text style={[styles.title, { color: colors.textPrimary }]}>
          {paper.title}
        </Text>
      </Pressable>

      {/* 3. Clean 1-2 Sentence Hook */}
      <Text style={[styles.hookText, { color: colors.textSecondary }]}>
        {formatInlineMath(card.hook.text)}
      </Text>
      <Text
        style={[
          styles.statusText,
          {
            color:
              status.tone === "pass"
                ? colors.semanticPass
                : status.tone === "warn"
                  ? colors.semanticWarn
                  : colors.textMuted,
          },
        ]}
        accessibilityHint={status.detail}
      >
        {status.tone === "pass" ? "✓ " : status.tone === "warn" ? "⚠ " : ""}
        {status.label}
      </Text>

      {/* 4. Progressive Disclosure: PMRC Breakdown */}
      {expanded ? (
        <View
          style={[
            styles.pmrcContainer,
            { borderTopColor: colors.borderSubtle },
          ]}
        >
          <View
            style={[
              styles.segmentedRow,
              { backgroundColor: colors.bgElevated },
            ]}
          >
            {PMRC_TABS.map((tab) => {
              const isActive = activeLayer === tab.key;
              return (
                <Pressable
                  key={tab.key}
                  onPress={() => setActiveLayer(tab.key)}
                  style={[
                    styles.segmentPill,
                    isActive
                      ? {
                          backgroundColor: colors.bgSurface,
                          borderColor: colors.borderSubtle,
                          borderWidth: 1,
                        }
                      : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.segmentPillText,
                      {
                        color: isActive
                          ? colors.textPrimary
                          : colors.textMuted,
                      },
                    ]}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.layerBody}>
            {bullets.map((bullet, idx) => (
              <View key={`${activeLayer}-${idx}`} style={styles.bulletRow}>
                <Text
                  style={[styles.bulletText, { color: colors.textSecondary }]}
                >
                  <Text
                    style={{
                      color: colors.textPrimary,
                      fontFamily: "PlusJakartaSans_600SemiBold",
                    }}
                  >
                    {formatInlineMath(bullet.lead)}{" "}
                  </Text>
                  {formatInlineMath(bullet.text)}
                </Text>
                {bullet.chips.length > 0 ? (
                  <View style={styles.chipsRow}>
                    {bullet.chips.map((chip) => (
                      <View
                        key={chip}
                        style={[
                          styles.metricChip,
                          {
                            backgroundColor: colors.bgElevated,
                            borderColor: colors.borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.metricChipText,
                            { color: colors.accentFocus },
                          ]}
                        >
                          {chip}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            ))}

            {activeLayer === "results" && card.results.metrics.length > 0 ? (
              <View style={styles.metricsWrap}>
                {card.results.metrics.slice(0, 3).map((m, idx) => (
                  <View
                    key={`${m.dataset}-${idx}`}
                    style={[
                      styles.metricBadge,
                      {
                        backgroundColor: colors.bgElevated,
                        borderColor: colors.borderSubtle,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.metricDataset,
                        { color: colors.textMuted },
                      ]}
                    >
                      {m.dataset}
                    </Text>
                    <Text
                      style={[
                        styles.metricValue,
                        { color: colors.semanticPass },
                      ]}
                    >
                      {m.value}
                    </Text>
                    {m.baseline ? (
                      <Text
                        style={[
                          styles.metricBaseline,
                          { color: colors.textMuted },
                        ]}
                      >
                        vs {m.baseline}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </View>
            ) : null}

            {card.key_figure_url ? (
              <Pressable
                onPress={() => router.push(`/paper/${paper.id}`)}
                style={[
                  styles.figurePreview,
                  {
                    backgroundColor: colors.bgElevated,
                    borderColor: colors.borderSubtle,
                  },
                ]}
              >
                <Image
                  source={{ uri: card.key_figure_url }}
                  style={styles.figureImg}
                  resizeMode="cover"
                />
                {card.key_figure_caption ? (
                  <Text
                    style={[
                      styles.figureCaption,
                      { color: colors.textMuted },
                    ]}
                    numberOfLines={2}
                  >
                    {card.key_figure_caption}
                  </Text>
                ) : null}
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}

      {/* 5. Inline Audio Scrubber (Only when this card's audio is active) */}
      {isThisAudio ? (
        <View
          style={[
            styles.audioBar,
            {
              backgroundColor: colors.bgElevated,
              borderColor: colors.borderSubtle,
            },
          ]}
        >
          <Pressable
            onPress={() =>
              void audio.togglePlay(
                paper.id,
                card.audio_url,
                card.audio_duration_sec
              )
            }
            style={[
              styles.audioBarPlayBtn,
              { backgroundColor: colors.textPrimary },
            ]}
          >
            {isAudioLoading ? (
              <ActivityIndicator size="small" color={colors.bgCanvas} />
            ) : isPlaying ? (
              <Pause size={13} color={colors.bgCanvas} />
            ) : (
              <Play size={13} color={colors.bgCanvas} />
            )}
          </Pressable>
          <View style={styles.audioBarTrackWrap}>
            <View
              style={[
                styles.audioBarTrack,
                { backgroundColor: colors.borderSubtle },
              ]}
            >
              <View
                style={[
                  styles.audioBarFill,
                  {
                    backgroundColor: colors.accentSignal,
                    width: `${progressPct}%`,
                  },
                ]}
              />
            </View>
          </View>
          <Text style={[styles.audioBarTime, { color: colors.textMuted }]}>
            {formatSec(audio.positionMs)} /{" "}
            {formatSec(audio.durationMs || card.audio_duration_sec * 1000)}
          </Text>
        </View>
      ) : null}

      {/* 6. Quiet, Airy Footer */}
      <View style={[styles.footer, { borderTopColor: colors.borderSubtle }]}>
        <View style={styles.footerLeft}>
          <Pressable
            onPress={() => setExpanded((p) => !p)}
            style={[
              styles.footerPill,
              {
                backgroundColor: expanded
                  ? colors.bgElevated
                  : "transparent",
                borderColor: colors.borderSubtle,
              },
            ]}
            accessibilityLabel={
              expanded ? "Collapse PMRC breakdown" : "Expand PMRC breakdown"
            }
          >
            <Text
              style={[
                styles.footerPillText,
                {
                  color: expanded ? colors.textPrimary : colors.textSecondary,
                },
              ]}
            >
              Breakdown
            </Text>
            {expanded ? (
              <ChevronUp size={13} color={colors.textPrimary} />
            ) : (
              <ChevronDown size={13} color={colors.textSecondary} />
            )}
          </Pressable>

          <Pressable
            onPress={() =>
              void audio.togglePlay(
                paper.id,
                card.audio_url,
                card.audio_duration_sec
              )
            }
            style={[
              styles.footerPill,
              {
                backgroundColor: isThisAudio
                  ? colors.bgElevated
                  : "transparent",
                borderColor: isThisAudio
                  ? colors.accentSignal
                  : colors.borderSubtle,
              },
            ]}
            accessibilityLabel="Play audio brief"
          >
            <Headphones
              size={13}
              color={isThisAudio ? colors.accentSignal : colors.textSecondary}
            />
            <Text
              style={[
                styles.footerPillText,
                {
                  color: isThisAudio
                    ? colors.accentSignal
                    : colors.textSecondary,
                },
              ]}
            >
              {isPlaying ? "Playing" : `${card.audio_duration_sec}s`}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => router.push(`/paper/${paper.id}`)}
            style={styles.readLink}
            accessibilityLabel={`Read ${paper.title}`}
          >
            <Text style={[styles.readLinkText, { color: colors.accentFocus }]}>
              Read
            </Text>
          </Pressable>
        </View>

        <View style={styles.actionsRow}>
          <Pressable
            onPress={() => onToggleLike(item)}
            hitSlop={6}
            style={styles.iconBtn}
            accessibilityLabel="Like paper"
          >
            <Heart
              size={17}
              color={liked ? colors.semanticWarn : colors.textMuted}
              fill={liked ? colors.semanticWarn : "transparent"}
            />
          </Pressable>

          <Pressable
            onPress={() => onToggleBookmark(item)}
            hitSlop={6}
            style={styles.iconBtn}
            accessibilityLabel="Bookmark for offline queue"
          >
            <Bookmark
              size={17}
              color={bookmarked ? colors.accentSignal : colors.textMuted}
              fill={bookmarked ? colors.accentSignal : "transparent"}
            />
          </Pressable>

          <Pressable
            onPress={() => onSaveToCollection(item)}
            hitSlop={6}
            style={styles.iconBtn}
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
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
    marginBottom: 12,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 8,
  },
  metaText: {
    flex: 1,
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
  },
  metaRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  offlineDotWrap: {
    padding: 2,
  },
  primaryMetric: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 11.5,
  },
  readTime: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11.5,
  },
  title: {
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 20,
    lineHeight: 26,
    letterSpacing: -0.2,
    marginBottom: 8,
  },
  hookText: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 14.5,
    lineHeight: 21.5,
    marginBottom: 14,
  },
  statusText: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11.5,
    marginTop: -8,
    marginBottom: 14,
  },
  pmrcContainer: {
    borderTopWidth: 1,
    paddingTop: 12,
    marginBottom: 14,
  },
  segmentedRow: {
    flexDirection: "row",
    borderRadius: 9,
    padding: 3,
    marginBottom: 12,
    gap: 3,
  },
  segmentPill: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 6,
    borderRadius: 7,
  },
  segmentPillText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
  },
  layerBody: {
    gap: 10,
  },
  bulletRow: {
    gap: 4,
  },
  bulletText: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13.5,
    lineHeight: 20,
  },
  chipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 2,
  },
  metricChip: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  metricChipText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11,
  },
  metricsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 2,
  },
  metricBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  metricDataset: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11,
  },
  metricValue: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 11.5,
  },
  metricBaseline: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
  },
  figurePreview: {
    borderWidth: 1,
    borderRadius: 10,
    overflow: "hidden",
    marginTop: 4,
  },
  figureImg: {
    width: "100%",
    height: 150,
  },
  figureCaption: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11.5,
    lineHeight: 16,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  audioBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 12,
  },
  audioBarPlayBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  audioBarTrackWrap: {
    flex: 1,
  },
  audioBarTrack: {
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
  },
  audioBarFill: {
    height: 4,
    borderRadius: 2,
  },
  audioBarTime: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11,
  },
  footer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 1,
    paddingTop: 11,
  },
  footerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  footerPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  footerPillText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
  },
  readLink: {
    paddingHorizontal: 6,
    paddingVertical: 5,
  },
  readLinkText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12.5,
  },
  actionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  iconBtn: {
    padding: 4,
  },
});
