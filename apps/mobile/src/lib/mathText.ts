const SYMBOL_MAP: ReadonlyArray<[RegExp, string]> = [
  [/\\prod(?![a-zA-Z])/g, "∏"],
  [/\\sum(?![a-zA-Z])/g, "∑"],
  [/\\int(?![a-zA-Z])/g, "∫"],
  [/\\geq(?![a-zA-Z])|\\ge(?![a-zA-Z])/g, "≥"],
  [/\\leq(?![a-zA-Z])|\\le(?![a-zA-Z])/g, "≤"],
  [/\\neq(?![a-zA-Z])|\\ne(?![a-zA-Z])/g, "≠"],
  [/\\approx(?![a-zA-Z])/g, "≈"],
  [/\\equiv(?![a-zA-Z])/g, "≡"],
  [/\\times(?![a-zA-Z])/g, "×"],
  [/\\cdot(?![a-zA-Z])/g, "·"],
  [/\\pm(?![a-zA-Z])/g, "±"],
  [/\\infty(?![a-zA-Z])/g, "∞"],
  [/\\in(?![a-zA-Z])/g, "∈"],
  [/\\notin(?![a-zA-Z])/g, "∉"],
  [/\\subset(?![a-zA-Z])/g, "⊂"],
  [/\\subseteq(?![a-zA-Z])/g, "⊆"],
  [/\\forall(?![a-zA-Z])/g, "∀"],
  [/\\exists(?![a-zA-Z])/g, "∃"],
  [/\\to(?![a-zA-Z])|\\rightarrow(?![a-zA-Z])/g, "→"],
  [/\\leftarrow(?![a-zA-Z])/g, "←"],
  [/\\Rightarrow(?![a-zA-Z])/g, "⇒"],
  [/\\mathbb\{R\}/g, "ℝ"],
  [/\\mathbb\{N\}/g, "ℕ"],
  [/\\mathbb\{Z\}/g, "ℤ"],
  [/\\mathbb\{E\}/g, "𝔼"],
  [/\\alpha(?![a-zA-Z])/g, "α"],
  [/\\beta(?![a-zA-Z])/g, "β"],
  [/\\gamma(?![a-zA-Z])/g, "γ"],
  [/\\delta(?![a-zA-Z])/g, "δ"],
  [/\\epsilon(?![a-zA-Z])|\\varepsilon(?![a-zA-Z])/g, "ε"],
  [/\\theta(?![a-zA-Z])/g, "θ"],
  [/\\lambda(?![a-zA-Z])/g, "λ"],
  [/\\mu(?![a-zA-Z])/g, "μ"],
  [/\\sigma(?![a-zA-Z])/g, "σ"],
  [/\\omega(?![a-zA-Z])/g, "ω"],
  [/\\Delta(?![a-zA-Z])/g, "Δ"],
  [/\\Omega(?![a-zA-Z])/g, "Ω"],
  [/\\ell(?![a-zA-Z])/g, "ℓ"],
  [/\\(sin|cos|tan|log|exp|max|min|lim|sup|inf)(?![a-zA-Z])/g, "$1"],
  [/\\sqrt\{([^}]+)\}/g, "√($1)"],
  [/\\frac\{([^}]+)\}\{([^}]+)\}/g, "($1)/($2)"],
  [/\\text\{([^}]+)\}/g, "$1"],
  [/\\mathrm\{([^}]+)\}/g, "$1"],
  [/\\mathcal\{([^}]+)\}/g, "$1"],
];

const SUPERSCRIPTS: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  n: "ⁿ",
  i: "ⁱ",
};

/**
 * Converts inline LaTeX ($...$) into clean readable Unicode text for React Native <Text>.
 */
export function formatInlineMath(input: string): string {
  if (!input || !input.includes("$") && !input.includes("\\")) {
    return input;
  }

  let out = input.replace(/\$\$([^$]+)\$\$/g, "$1").replace(/\$([^$]+)\$/g, "$1");

  for (const [pattern, replacement] of SYMBOL_MAP) {
    out = out.replace(pattern, replacement);
  }

  out = out.replace(/\^\{([0-9ni])\}/g, (_, ch: string) => SUPERSCRIPTS[ch] ?? `^${ch}`);
  out = out.replace(/\^([0-9ni])\b/g, (_, ch: string) => SUPERSCRIPTS[ch] ?? `^${ch}`);
  out = out.replace(/_\{([^}]+)\}/g, "_$1");

  return out;
}
