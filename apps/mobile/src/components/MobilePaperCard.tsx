import React, { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Audio } from "expo-av";
import {
  Bookmark,
  CheckCircle2,
  FolderPlus,
  Headphones,
  Heart,
  Pause,
  Play,
  WifiOff,
} from "lucide-react-native";
import { LEKT_COLORS, type FeedItem } from "@lekt/shared";
import { DEFAULT_API_URL, resolveAudioUrl } from "../lib/feedData";
import { getCachedAudioUri } from "../lib/offlineStore";

type PmrcLayerKey = "problem" | "method" | "results" | "limitations";

const PMRC_TABS: ReadonlyArray<{ key: PmrcLayerKey; label: string }> = [
  { key: "problem", label: "Problem" },
  { key: "method", label: "Method" },
  { key: "results", label: "Results" },
  { key: "limitations", label: "Limits" },
];

export interface MobilePaperCardProps {
  item: FeedItem;
  liked: boolean;
  bookmarked: boolean;
  saved: boolean;
  offlineReady?: boolean;
  onToggleLike: (item: FeedItem) => void;
  onToggleBookmark: (item: FeedItem) => void;
  onSaveToCollection: (item: FeedItem) => void;
}

const COLORS = LEKT_COLORS.dark;

export function MobilePaperCard({
  item,
  liked,
  bookmarked,
  saved,
  offlineReady = false,
  onToggleLike,
  onToggleBookmark,
  onSaveToCollection,
}: MobilePaperCardProps) {
  const router = useRouter();
  const [activeLayer, setActiveLayer] = useState<PmrcLayerKey>("problem");
  const [playingAudio, setPlayingAudio] = useState(false);
  const soundRef = useRef<Audio.Sound | null>(null);
  const { paper, card } = item;

  useEffect(() => {
    return () => {
      if (soundRef.current) {
        void soundRef.current.unloadAsync();
        soundRef.current = null;
      }
    };
  }, []);

  async function handleToggleAudio() {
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
      await Audio.setAudioModeAsync({ playsInSilentModeIOS: true });
      const cachedUri = await getCachedAudioUri(paper.id);
      const uri =
        cachedUri ?? resolveAudioUrl(paper.id, card.audio_url, DEFAULT_API_URL);
      const { sound } = await Audio.Sound.createAsync(
        { uri },
        { shouldPlay: true },
        (status) => {
          if (status.isLoaded && status.didJustFinish) {
            setPlayingAudio(false);
          }
        }
      );
      soundRef.current = sound;
      setPlayingAudio(true);
    } catch {
      setPlayingAudio(false);
    }
  }

  const layerContent = card[activeLayer];
  const authorLine =
    paper.authors.length > 0
      ? paper.authors
          .slice(0, 3)
          .map((a) => a.name)
          .join(", ") + (paper.authors.length > 3 ? " et al." : "")
      : "Unknown authors";

  return (
    <View style={styles.card}>
      {/* Top Badges Row */}
      <View style={styles.topRow}>
        <View style={styles.badgeGroup}>
          {card.impact_badge ? (
            <View style={styles.impactBadge}>
              <Text style={styles.impactBadgeText}>{card.impact_badge}</Text>
            </View>
          ) : null}
          {offlineReady ? (
            <View style={styles.offlineBadge}>
              <WifiOff size={11} color={COLORS.semanticPass} />
              <Text style={styles.offlineBadgeText}>Offline Ready</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.metaText}>
          {paper.venue ?? paper.categories[0] ?? "arXiv"} ·{" "}
          {paper.read_time_minutes}m
        </Text>
      </View>

      {/* Title & Authors */}
      <Pressable
        onPress={() => router.push(`/paper/${paper.id}`)}
        accessibilityRole="button"
        accessibilityLabel={`Open ${paper.title}`}
      >
        <Text style={styles.title}>{paper.title}</Text>
      </Pressable>
      <Text style={styles.authors} numberOfLines={1}>
        {authorLine} · {paper.published_at.slice(0, 4)}
      </Text>

      {/* 30s Hook */}
      <View style={styles.hookBox}>
        <View style={styles.hookHeader}>
          <Text style={styles.hookLabel}>30S HOOK</Text>
          {card.hook.highlight_metric ? (
            <View style={styles.highlightChip}>
              <Text style={styles.highlightChipText}>
                {card.hook.highlight_metric}
              </Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.hookText}>{card.hook.text}</Text>
      </View>

      {/* PMRC Segmented Pills */}
      <View style={styles.segmentedRow}>
        {PMRC_TABS.map((tab) => {
          const isActive = activeLayer === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => setActiveLayer(tab.key)}
              style={[
                styles.segmentPill,
                isActive ? styles.segmentPillActive : null,
              ]}
            >
              <Text
                style={[
                  styles.segmentPillText,
                  isActive ? styles.segmentPillTextActive : null,
                ]}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Active PMRC Layer Bullets */}
      <View style={styles.layerBody}>
        {layerContent.bullets.map((bullet, idx) => (
          <View key={`${activeLayer}-${idx}`} style={styles.bulletRow}>
            <Text style={styles.bulletText}>
              <Text style={styles.bulletLead}>{bullet.lead} </Text>
              {bullet.text}
            </Text>
            {bullet.chips.length > 0 ? (
              <View style={styles.chipsRow}>
                {bullet.chips.map((chip) => (
                  <View key={chip} style={styles.metricChip}>
                    <Text style={styles.metricChipText}>{chip}</Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ))}

        {activeLayer === "results" && card.results.metrics.length > 0 ? (
          <View style={styles.metricsGrid}>
            {card.results.metrics.slice(0, 3).map((m, idx) => (
              <View key={`${m.dataset}-${idx}`} style={styles.resultMetricCard}>
                <Text style={styles.resultMetricDataset} numberOfLines={1}>
                  {m.dataset}
                </Text>
                <Text style={styles.resultMetricValue}>{m.value}</Text>
                <Text style={styles.resultMetricName} numberOfLines={1}>
                  {m.metric}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      {/* Footer Actions */}
      <View style={styles.footer}>
        <View style={styles.footerLeft}>
          <Pressable
            onPress={() => void handleToggleAudio()}
            style={styles.audioPill}
            accessibilityLabel="Play audio brief"
          >
            {playingAudio ? (
              <Pause size={13} color={COLORS.accentSignal} />
            ) : (
              <Play size={13} color={COLORS.accentSignal} />
            )}
            <Headphones size={13} color={COLORS.textSecondary} />
            <Text style={styles.audioText}>
              {playingAudio ? "Playing" : `${card.audio_duration_sec}s`}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => router.push(`/paper/${paper.id}`)}
            style={styles.readPill}
            accessibilityLabel={`Read full paper ${paper.title}`}
          >
            <Text style={styles.readPillText}>Read →</Text>
          </Pressable>
        </View>

        <View style={styles.actionsRow}>
          <Pressable
            onPress={() => onToggleLike(item)}
            style={[styles.actionBtn, liked ? styles.actionBtnActiveWarn : null]}
            accessibilityLabel="Like paper"
          >
            <Heart
              size={16}
              color={liked ? COLORS.semanticWarn : COLORS.textSecondary}
              fill={liked ? COLORS.semanticWarn : "transparent"}
            />
          </Pressable>

          <Pressable
            onPress={() => onToggleBookmark(item)}
            style={[
              styles.actionBtn,
              bookmarked ? styles.actionBtnActiveSignal : null,
            ]}
            accessibilityLabel="Bookmark for offline queue"
          >
            <Bookmark
              size={16}
              color={bookmarked ? COLORS.accentSignal : COLORS.textSecondary}
              fill={bookmarked ? COLORS.accentSignal : "transparent"}
            />
          </Pressable>

          <Pressable
            onPress={() => onSaveToCollection(item)}
            style={[
              styles.actionBtn,
              saved ? styles.actionBtnActivePass : null,
            ]}
            accessibilityLabel="Save to library"
          >
            {saved ? (
              <CheckCircle2 size={16} color={COLORS.semanticPass} />
            ) : (
              <FolderPlus size={16} color={COLORS.textSecondary} />
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.bgSurface,
    borderColor: COLORS.borderSubtle,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  topRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
    gap: 8,
  },
  badgeGroup: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
    flex: 1,
  },
  impactBadge: {
    backgroundColor: "rgba(245, 158, 11, 0.14)",
    borderColor: "rgba(245, 158, 11, 0.35)",
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  impactBadgeText: {
    color: COLORS.accentSignal,
    fontSize: 11,
    fontWeight: "600",
  },
  offlineBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(52, 211, 153, 0.12)",
    borderColor: "rgba(52, 211, 153, 0.35)",
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  offlineBadgeText: {
    color: COLORS.semanticPass,
    fontSize: 11,
    fontWeight: "600",
  },
  metaText: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontWeight: "500",
  },
  title: {
    color: COLORS.textPrimary,
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 18,
    lineHeight: 24,
    marginBottom: 4,
  },
  authors: {
    color: COLORS.textSecondary,
    fontSize: 12,
    marginBottom: 12,
  },
  hookBox: {
    backgroundColor: COLORS.bgElevated,
    borderColor: COLORS.borderSubtle,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  hookHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  hookLabel: {
    color: COLORS.accentSignal,
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.8,
  },
  highlightChip: {
    backgroundColor: "rgba(56, 189, 248, 0.14)",
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  highlightChipText: {
    color: COLORS.accentFocus,
    fontSize: 11,
    fontWeight: "600",
  },
  hookText: {
    color: COLORS.textPrimary,
    fontSize: 14,
    lineHeight: 20,
  },
  segmentedRow: {
    flexDirection: "row",
    backgroundColor: COLORS.bgCanvas,
    borderRadius: 10,
    padding: 3,
    marginBottom: 12,
    gap: 4,
  },
  segmentPill: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 6,
    borderRadius: 8,
  },
  segmentPillActive: {
    backgroundColor: COLORS.bgElevated,
    borderColor: COLORS.borderSubtle,
    borderWidth: 1,
  },
  segmentPillText: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontWeight: "600",
  },
  segmentPillTextActive: {
    color: COLORS.textPrimary,
  },
  layerBody: {
    gap: 8,
    marginBottom: 14,
  },
  bulletRow: {
    gap: 4,
  },
  bulletText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  bulletLead: {
    color: COLORS.textPrimary,
    fontWeight: "600",
  },
  chipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 2,
  },
  metricChip: {
    backgroundColor: COLORS.bgElevated,
    borderColor: COLORS.borderSubtle,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  metricChipText: {
    color: COLORS.accentFocus,
    fontSize: 11,
    fontWeight: "500",
  },
  metricsGrid: {
    flexDirection: "row",
    gap: 8,
    marginTop: 4,
  },
  resultMetricCard: {
    flex: 1,
    backgroundColor: COLORS.bgCanvas,
    borderColor: COLORS.borderSubtle,
    borderWidth: 1,
    borderRadius: 10,
    padding: 8,
  },
  resultMetricDataset: {
    color: COLORS.textMuted,
    fontSize: 10,
    fontWeight: "600",
  },
  resultMetricValue: {
    color: COLORS.accentSignal,
    fontSize: 14,
    fontWeight: "700",
    marginVertical: 2,
  },
  resultMetricName: {
    color: COLORS.textSecondary,
    fontSize: 10,
  },
  footer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopColor: COLORS.borderSubtle,
    borderTopWidth: 1,
    paddingTop: 12,
  },
  footerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  readPill: {
    backgroundColor: "rgba(229, 169, 60, 0.14)",
    borderColor: "rgba(229, 169, 60, 0.35)",
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  readPillText: {
    color: COLORS.accentSignal,
    fontSize: 12,
    fontWeight: "600",
  },
  audioPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: COLORS.bgElevated,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  audioText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: "500",
  },
  actionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  actionBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: COLORS.bgElevated,
    borderColor: COLORS.borderSubtle,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  actionBtnActiveWarn: {
    borderColor: "rgba(251, 113, 133, 0.5)",
    backgroundColor: "rgba(251, 113, 133, 0.12)",
  },
  actionBtnActiveSignal: {
    borderColor: "rgba(245, 158, 11, 0.5)",
    backgroundColor: "rgba(245, 158, 11, 0.12)",
  },
  actionBtnActivePass: {
    borderColor: "rgba(52, 211, 153, 0.5)",
    backgroundColor: "rgba(52, 211, 153, 0.12)",
  },
});
