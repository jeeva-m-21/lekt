import React from "react";
import { Pressable, StyleSheet } from "react-native";
import { useLektTheme } from "../lib/theme";

export function IconButton({
  onPress,
  label,
  active = false,
  children,
}: {
  onPress: () => void;
  label: string;
  active?: boolean;
  children: React.ReactNode;
}) {
  const { colors } = useLektTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [
        styles.btn,
        {
          backgroundColor: active || pressed ? colors.bgElevated : "transparent",
        },
      ]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center" },
});
