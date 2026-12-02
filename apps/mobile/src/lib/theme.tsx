import React, { createContext, useContext, useState } from "react";
import { LEKT_COLORS } from "@lekt/shared";

export type ThemeMode = "dark" | "light";
export type LektPalette = (typeof LEKT_COLORS)["dark"] | (typeof LEKT_COLORS)["light"];

interface ThemeContextValue {
  mode: ThemeMode;
  colors: LektPalette;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: "dark",
  colors: LEKT_COLORS.dark,
  toggleTheme: () => {},
});

export function LektThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>("dark");

  const toggleTheme = () => {
    setMode((prev) => (prev === "dark" ? "light" : "dark"));
  };

  return (
    <ThemeContext.Provider
      value={{
        mode,
        colors: mode === "dark" ? LEKT_COLORS.dark : LEKT_COLORS.light,
        toggleTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useLektTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
