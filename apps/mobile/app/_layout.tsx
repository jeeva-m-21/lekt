import React, { useEffect } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useFonts } from "expo-font";
import {
  Newsreader_500Medium,
  Newsreader_600SemiBold,
} from "@expo-google-fonts/newsreader";
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from "@expo-google-fonts/plus-jakarta-sans";
import { LEKT_COLORS } from "@lekt/shared";
import { initOfflineStore } from "../src/lib/offlineStore";

export default function RootLayout() {
  useFonts({
    Newsreader_500Medium,
    Newsreader_600SemiBold,
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
  });

  useEffect(() => {
    void initOfflineStore();
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" backgroundColor={LEKT_COLORS.dark.bgCanvas} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: LEKT_COLORS.dark.bgCanvas },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="paper/[id]" options={{ headerShown: false }} />
      </Stack>
    </SafeAreaProvider>
  );
}
