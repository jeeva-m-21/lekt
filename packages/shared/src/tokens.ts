export const LEKT_COLORS = {
  dark: {
    bgCanvas: "#0B0D11",
    bgSurface: "#131720",
    bgElevated: "#1B212E",
    borderSubtle: "#262E3D",
    textPrimary: "#EDEBE6",
    textSecondary: "#9BA3B4",
    textMuted: "#6B7487",
    accentSignal: "#F59E0B",
    accentFocus: "#38BDF8",
    semanticPass: "#34D399",
    semanticWarn: "#FB7185",
  },
  light: {
    bgCanvas: "#F5F2EB",
    bgSurface: "#FFFDF9",
    bgElevated: "#EFECE4",
    borderSubtle: "#E0DBD0",
    textPrimary: "#181A1F",
    textSecondary: "#4B5262",
    textMuted: "#6E7687",
    accentSignal: "#B45309",
    accentFocus: "#0369A1",
    semanticPass: "#047857",
    semanticWarn: "#BE123C",
  },
} as const;

export const LEKT_TYPOGRAPHY = {
  fonts: {
    display: "Newsreader",
    body: "Plus Jakarta Sans",
    mono: "JetBrains Mono",
  },
  maxMeasureCh: 58,
  centerColumnMaxWidthPx: 600,
} as const;
