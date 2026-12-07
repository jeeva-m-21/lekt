import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Headphones, Pause, Play, X } from "lucide-react-native";
import { useAudioPlayer } from "../lib/audioPlayer";
import { FONTS, useLektTheme } from "../lib/theme";

function fmt(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Persistent audio brief player, docked above the tab bar while a brief is active. */
export function MiniPlayer() {
  const audio = useAudioPlayer();
  const { colors } = useLektTheme();
  const router = useRouter();
  if (!audio.activePaperId) return null;
  const pct = audio.durationMs > 0 ? Math.min(1, audio.positionMs / audio.durationMs) : 0;
  const paperId = audio.activePaperId;

  return (
    <View
      style={[styles.wrap, { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }]}
    >
      <View style={[styles.track, { backgroundColor: colors.borderSubtle }]}>
        <View style={[styles.fill, { backgroundColor: colors.accentSignal, width: `${pct * 100}%` }]} />
      </View>
      <View style={styles.row}>
        <Headphones size={15} color={colors.accentSignal} />
        <Pressable style={styles.textCol} onPress={() => router.push(`/paper/${paperId}`)}>
          <Text style={[styles.title, { color: colors.textPrimary }]} numberOfLines={1}>
            {audio.activeTitle ?? "Audio brief"}
          </Text>
          <Text style={[styles.time, { color: colors.textMuted }]}>
            {fmt(audio.positionMs)} / {fmt(audio.durationMs)}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => void audio.togglePlay(paperId)}
          style={[styles.play, { backgroundColor: colors.textPrimary }]}
          accessibilityLabel={audio.isPlaying ? "Pause" : "Play"}
        >
          {audio.isLoading ? (
            <ActivityIndicator size="small" color={colors.bgCanvas} />
          ) : audio.isPlaying ? (
            <Pause size={14} color={colors.bgCanvas} fill={colors.bgCanvas} />
          ) : (
            <Play size={14} color={colors.bgCanvas} fill={colors.bgCanvas} />
          )}
        </Pressable>
        <Pressable onPress={() => void audio.stop()} hitSlop={10} accessibilityLabel="Close player">
          <X size={16} color={colors.textMuted} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginHorizontal: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderRadius: 14,
    overflow: "hidden",
    elevation: 4,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  track: { height: 2 },
  fill: { height: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 9 },
  textCol: { flex: 1 },
  title: { fontFamily: FONTS.bodySemi, fontSize: 13 },
  time: { fontFamily: FONTS.mono, fontSize: 10.5, marginTop: 2 },
  play: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
});
