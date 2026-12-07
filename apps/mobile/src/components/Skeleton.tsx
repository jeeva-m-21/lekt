import React, { useEffect, useRef } from "react";
import { Animated, StyleSheet, View } from "react-native";
import { useLektTheme } from "../lib/theme";

function Bar({ width, height = 12, style }: { width: number | `${number}%`; height?: number; style?: object }) {
  const { colors } = useLektTheme();
  return (
    <View
      style={[{ width, height, borderRadius: 6, backgroundColor: colors.bgElevated }, style]}
    />
  );
}

/** Placeholder cards shown only when there is no cached feed at all. */
export function FeedSkeleton({ count = 3 }: { count?: number }) {
  const { colors } = useLektTheme();
  const pulse = useRef(new Animated.Value(0.55)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.55, duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <Animated.View style={{ opacity: pulse }} accessibilityLabel="Loading papers">
      {Array.from({ length: count }).map((_, i) => (
        <View
          key={i}
          style={[styles.card, { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }]}
        >
          <Bar width="55%" height={10} />
          <Bar width="92%" height={18} style={{ marginTop: 14 }} />
          <Bar width="70%" height={18} style={{ marginTop: 8 }} />
          <Bar width="100%" style={{ marginTop: 14 }} />
          <Bar width="96%" style={{ marginTop: 7 }} />
          <Bar width="60%" style={{ marginTop: 7 }} />
          <View style={[styles.footer, { borderTopColor: colors.borderSubtle }]}>
            <Bar width={84} height={26} />
            <Bar width={84} height={26} />
          </View>
        </View>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 18, padding: 18, marginBottom: 12 },
  footer: {
    flexDirection: "row",
    gap: 8,
    marginTop: 16,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
