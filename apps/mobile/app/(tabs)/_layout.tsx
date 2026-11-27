import React from "react";
import { Tabs } from "expo-router";
import { Bookmark, Flame, Library } from "lucide-react-native";
import { LEKT_COLORS } from "@lekt/shared";

const COLORS = LEKT_COLORS.dark;

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerStyle: {
          backgroundColor: COLORS.bgCanvas,
        },
        headerTintColor: COLORS.textPrimary,
        headerShadowVisible: false,
        tabBarStyle: {
          backgroundColor: COLORS.bgSurface,
          borderTopColor: COLORS.borderSubtle,
          borderTopWidth: 1,
        },
        tabBarActiveTintColor: COLORS.accentSignal,
        tabBarInactiveTintColor: COLORS.textMuted,
      }}
    >
      <Tabs.Screen
        name="feed"
        options={{
          title: "Feed",
          headerTitle: "Lekt · Daily Feed",
          tabBarIcon: ({ color, size }) => <Flame size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="queue"
        options={{
          title: "Queue",
          headerTitle: "Offline Reading Queue",
          tabBarIcon: ({ color, size }) => (
            <Bookmark size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="library"
        options={{
          title: "Library",
          headerTitle: "Saved & Collections",
          tabBarIcon: ({ color, size }) => (
            <Library size={size} color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
