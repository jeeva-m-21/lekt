/** Design tokens — kept identical to apps/web/src/app/globals.css (the reference design). */
export const LEKT_COLORS = {
  dark: {
    bgCanvas: "#121110",
    bgSurface: "#1A1917",
    bgElevated: "#24221F",
    borderSubtle: "rgba(237, 234, 228, 0.085)",
    borderStrong: "rgba(237, 234, 228, 0.16)",
    textPrimary: "#EDEAE4",
    textSecondary: "#A8A29E",
    textMuted: "#908984", // WCAG AA (≥4.6:1) on every dark background
    accentSignal: "#E5A93C",
    accentFocus: "#2DD4BF",
    semanticPass: "#4ADE80",
    semanticWarn: "#F87171",
    figureFrame: "#FAF8F4",
  },
  light: {
    bgCanvas: "#FAF8F4",
    bgSurface: "#FFFFFF",
    bgElevated: "#F3EFE7",
    borderSubtle: "rgba(31, 29, 26, 0.09)",
    borderStrong: "rgba(31, 29, 26, 0.16)",
    textPrimary: "#1F1D1A",
    textSecondary: "#57534E",
    textMuted: "#706A62", // WCAG AA (≥4.6:1) on every light background
    accentSignal: "#B45309",
    accentFocus: "#0F766E",
    semanticPass: "#15803D",
    semanticWarn: "#B91C1C",
    figureFrame: "#FAF8F4",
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
