import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useColorScheme } from "react-native";
import { LEKT_COLORS } from "@lekt/shared";
import { kvGet, kvSet } from "./kv";

export type ThemeMode = "dark" | "light";
export type ThemePreference = "system" | ThemeMode;
export type LektPalette = { [K in keyof (typeof LEKT_COLORS)["dark"]]: string };

/**
 * Font family names. On Android a custom family must never be combined with `fontWeight`
 * (it silently falls back to Roboto) — pick the weighted family instead.
 */
export const FONTS = {
  display: "Newsreader_500Medium",
  displayItalic: "Newsreader_500Medium_Italic",
  displayBold: "Newsreader_600SemiBold",
  body: "PlusJakartaSans_400Regular",
  bodyMedium: "PlusJakartaSans_500Medium",
  bodySemi: "PlusJakartaSans_600SemiBold",
  bodyBold: "PlusJakartaSans_700Bold",
  // Android maps "monospace" to the OEM system font (rounded on OPPO/ColorOS): use the body face
  mono: "PlusJakartaSans_500Medium",
} as const;

interface ThemeContextValue {
  mode: ThemeMode;
  preference: ThemePreference;
  colors: LektPalette;
  setPreference: (pref: ThemePreference) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: "light",
  preference: "system",
  colors: LEKT_COLORS.light,
  setPreference: () => {},
  toggleTheme: () => {},
});

export function LektThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useColorScheme();
  const [preference, setPref] = useState<ThemePreference>("system");

  useEffect(() => {
    void kvGet<ThemePreference>("theme.preference", "system").then(setPref);
  }, []);

  const mode: ThemeMode =
    preference === "system" ? (system === "dark" ? "dark" : "light") : preference;

  const setPreference = useCallback((pref: ThemePreference) => {
    setPref(pref);
    void kvSet("theme.preference", pref);
  }, []);

  const toggleTheme = useCallback(() => {
    setPreference(mode === "dark" ? "light" : "dark");
  }, [mode, setPreference]);

  const value = useMemo(
    () => ({
      mode,
      preference,
      colors: mode === "dark" ? LEKT_COLORS.dark : LEKT_COLORS.light,
      setPreference,
      toggleTheme,
    }),
    [mode, preference, setPreference, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useLektTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
