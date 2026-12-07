import React from "react";
import { View } from "react-native";
import { Tabs } from "expo-router";
import { BottomTabBar } from "@react-navigation/bottom-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Bookmark, Library, Newspaper } from "lucide-react-native";
import { MiniPlayer } from "../../src/components/MiniPlayer";
import { useLibrary } from "../../src/lib/libraryStore";
import { FONTS, useLektTheme } from "../../src/lib/theme";

export default function TabsLayout() {
  const { colors } = useLektTheme();
  const insets = useSafeAreaInsets();
  const library = useLibrary();
  const queued = Object.values(library.bookmarkedIds).filter(Boolean).length;

  return (
    <Tabs
      tabBar={(props) => (
        <View style={{ backgroundColor: colors.bgCanvas }}>
          <MiniPlayer />
          <BottomTabBar {...props} />
        </View>
      )}
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor: colors.bgCanvas,
          borderTopColor: colors.borderSubtle,
          borderTopWidth: 1,
          // 28px icon box + 14px label + breathing room, plus the gesture-nav / home-indicator
          // inset (the old fixed 60px ignored the inset and clipped labels on Android).
          height: 64 + insets.bottom,
          paddingTop: 4,
          paddingBottom: insets.bottom + 4,
          elevation: 0,
        },
        tabBarLabelStyle: { fontFamily: FONTS.bodySemi, fontSize: 11, lineHeight: 14 },
        tabBarLabelPosition: "below-icon",
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: colors.textPrimary,
        tabBarInactiveTintColor: colors.textMuted,
      }}
    >
      <Tabs.Screen
        name="feed"
        options={{
          title: "Today",
          tabBarIcon: ({ color, size }) => <Newspaper size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="queue"
        options={{
          title: "Queue",
          tabBarBadge: queued > 0 ? queued : undefined,
          tabBarBadgeStyle: {
            backgroundColor: colors.accentSignal,
            color: colors.bgCanvas,
            fontFamily: FONTS.bodyBold,
            fontSize: 10,
          },
          tabBarIcon: ({ color, size }) => <Bookmark size={size - 2} color={color} />,
        }}
      />
      <Tabs.Screen
        name="library"
        options={{
          title: "Library",
          tabBarIcon: ({ color, size }) => <Library size={size - 2} color={color} />,
        }}
      />
    </Tabs>
  );
}
