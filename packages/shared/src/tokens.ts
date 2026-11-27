export const LEKT_COLORS = {
  dark: {
    bgCanvas: "#121110",
    bgSurface: "#1A1917",
    bgElevated: "#24221F",
    borderSubtle: "#2A2825",
    textPrimary: "#EDEAE4",
    textSecondary: "#A8A29E",
    textMuted: "#78716C",
    accentSignal: "#E5A93C",
    accentFocus: "#2DD4BF",
    semanticPass: "#4ADE80",
    semanticWarn: "#F87171",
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
