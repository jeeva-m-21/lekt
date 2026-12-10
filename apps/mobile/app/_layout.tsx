import React, { useEffect } from "react";
import { SplashScreen, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as NavigationBar from "expo-navigation-bar";
import { Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { useFonts } from "expo-font";
import {
  Newsreader_500Medium,
  Newsreader_500Medium_Italic,
  Newsreader_600SemiBold,
} from "@expo-google-fonts/newsreader";
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from "@expo-google-fonts/plus-jakarta-sans";
import { initOfflineStore } from "../src/lib/offlineStore";
import { LektThemeProvider, useLektTheme } from "../src/lib/theme";
import { AudioPlayerProvider } from "../src/lib/audioPlayer";
import { LibraryProvider } from "../src/lib/libraryStore";
import { loadSession } from "../src/lib/auth";

// Keep the native splash up until fonts are ready: no first frame in the system font.
void SplashScreen.preventAutoHideAsync().catch(() => {});

function RootNavigator() {
  const { mode, colors } = useLektTheme();

  // Android's gesture/button bar otherwise stays black in light mode.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    void NavigationBar.setBackgroundColorAsync(colors.bgCanvas).catch(() => {});
    void NavigationBar.setButtonStyleAsync(mode === "dark" ? "light" : "dark").catch(() => {});
  }, [mode, colors.bgCanvas]);

  return (
    <>
      <StatusBar
        style={mode === "dark" ? "light" : "dark"}
        backgroundColor={colors.bgCanvas}
      />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bgCanvas },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="paper/[id]"
          options={{ headerShown: false, animation: "slide_from_right" }}
        />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Newsreader_500Medium,
    Newsreader_500Medium_Italic,
    Newsreader_600SemiBold,
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
  });

  useEffect(() => {
    void initOfflineStore();
    void loadSession(); // before the first feed fetch, so it's sent signed in
  }, []);

  const ready = fontsLoaded || Boolean(fontError);
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  if (!ready) return null;

  return (
    <SafeAreaProvider>
      <LektThemeProvider>
        <LibraryProvider>
          <AudioPlayerProvider>
            <RootNavigator />
          </AudioPlayerProvider>
        </LibraryProvider>
      </LektThemeProvider>
    </SafeAreaProvider>
  );
}
