/**
 * LaTeX → readable Unicode for React Native <Text> (no WebView/KaTeX on device).
 * Only `$…$` / `$$…$$` spans are treated as math; `\$` is a literal dollar sign.
 * Pure and dependency-free so it runs under `node --test`.
 */

const GREEK: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ",
  eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν",
  xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ", varrho: "ρ", sigma: "σ", varsigma: "ς", tau: "τ",
  upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ",
  Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
};

// Binary relations / arrows get a space on each side.
const RELATIONS: Record<string, string> = {
  in: "∈", notin: "∉", leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠",
  approx: "≈", equiv: "≡", sim: "∼", simeq: "≃", propto: "∝", subset: "⊂", subseteq: "⊆",
  supset: "⊃", to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", Leftarrow: "⇐",
  iff: "⇔", mapsto: "↦", ll: "≪", gg: "≫", mid: "|", coloneqq: "≔",
};

const SYMBOLS: Record<string, string> = {
  times: "×", cdot: "·", pm: "±", mp: "∓", div: "÷", infty: "∞", forall: "∀", exists: "∃",
  partial: "∂", nabla: "∇", sum: "∑", prod: "∏", int: "∫", oint: "∮", cup: "∪", cap: "∩",
  emptyset: "∅", varnothing: "∅", ell: "ℓ", top: "⊤", perp: "⊥", circ: "∘", star: "⋆",
  cdots: "⋯", ldots: "…", dots: "…", langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋",
  lceil: "⌈", rceil: "⌉", neg: "¬", land: "∧", lor: "∨", wedge: "∧", vee: "∨", oplus: "⊕",
  otimes: "⊗", dagger: "†", prime: "′", ast: "∗", lvert: "|", rvert: "|", Vert: "‖", vert: "|",
  "{": "{", "}": "}", "%": "%", "&": "&", "#": "#", _: "_",
};

const FUNCTIONS = new Set([
  "log", "ln", "exp", "sin", "cos", "tan", "max", "min", "arg", "argmax", "argmin", "lim",
  "sup", "inf", "det", "tr", "Pr", "deg", "dim", "ker", "softmax", "KL",
]);

const BLACKBOARD: Record<string, string> = {
  R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", E: "𝔼", P: "ℙ", I: "𝕀", "1": "𝟙",
};

const SUP: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸",
  "9": "⁹", "+": "⁺", "-": "⁻", "−": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", "*": "*", "′": "′",
  "'": "′", a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", f: "ᶠ", g: "ᵍ", h: "ʰ", i: "ⁱ", j: "ʲ",
  k: "ᵏ", l: "ˡ", m: "ᵐ", n: "ⁿ", o: "ᵒ", p: "ᵖ", r: "ʳ", s: "ˢ", t: "ᵗ", u: "ᵘ", v: "ᵛ",
  w: "ʷ", x: "ˣ", y: "ʸ", z: "ᶻ", T: "ᵀ", "⊤": "ᵀ",
};

const SUB: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈",
  "9": "₉", "+": "₊", "-": "₋", "−": "₋", "=": "₌", "(": "₍", ")": "₎", a: "ₐ", e: "ₑ",
  h: "ₕ", i: "ᵢ", j: "ⱼ", k: "ₖ", l: "ₗ", m: "ₘ", n: "ₙ", o: "ₒ", p: "ₚ", r: "ᵣ", s: "ₛ",
  t: "ₜ", u: "ᵤ", v: "ᵥ", x: "ₓ",
};

const ACCENTS: Record<string, string> = {
  hat: "̂", widehat: "̂", tilde: "̃", widetilde: "̃", bar: "̄",
  overline: "̄", vec: "⃗", dot: "̇", ddot: "̈",
};

/** Find `\cmd{…}` (balanced braces) and replace with fn(arg). Handles nesting by looping. */
function replaceCommand(s: string, cmd: string, fn: (arg: string) => string): string {
  const needle = `\\${cmd}{`;
  for (let guard = 0; guard < 200; guard++) {
    const start = s.indexOf(needle);
    if (start < 0) return s;
    // must not be a prefix of a longer command name (e.g. \text vs \textbf)
    let depth = 0;
    let end = -1;
    for (let i = start + needle.length - 1; i < s.length; i++) {
      if (s[i] === "{") depth++;
      else if (s[i] === "}") {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end < 0) return s.slice(0, start) + s.slice(start + needle.length);
    s = s.slice(0, start) + fn(s.slice(start + needle.length, end)) + s.slice(end + 1);
  }
  return s;
}

/** Split the first balanced `{…}` group off the front of s. */
function takeGroup(s: string): [string, string] | null {
  if (s[0] !== "{") return null;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "{") depth++;
    else if (s[i] === "}" && --depth === 0) return [s.slice(1, i), s.slice(i + 1)];
  }
  return null;
}

function replaceFrac(s: string): string {
  for (let guard = 0; guard < 100; guard++) {
    const m = s.match(/\\[dt]?frac\s*/);
    if (!m || m.index === undefined) return s;
    const rest = s.slice(m.index + m[0].length);
    const a = takeGroup(rest);
    const b = a ? takeGroup(a[1].trimStart()) : null;
    if (!a || !b) return s.slice(0, m.index) + rest;
    const wrap = (x: string) => (/^[\w.]+$|^[^\s+\-−]{1,2}$/.test(x) ? x : `(${x})`);
    s = s.slice(0, m.index) + `${wrap(a[0])}/${wrap(b[0])}` + b[1];
  }
  return s;
}

function scriptify(content: string, table: Record<string, string>, marker: string): string {
  const chars = [...content];
  if (chars.length && chars.every((c) => table[c] !== undefined)) {
    return chars.map((c) => table[c]).join("");
  }
  if (marker === "^" && content === "*") return "*";
  return chars.length === 1 ? `${marker}${content}` : `${marker}${content.length > 3 ? `(${content})` : content}`;
}

function convertMath(input: string): string {
  let s = input;
  s = s.replace(/\\(left|right|big|Big|bigg|Bigg)\b\s*/g, "");
  s = s.replace(/\\(eqref|ref|label|cite|citep|citet)\s*\{[^{}]*\}/g, "");
  s = s.replace(/\\[,;:!]|\\quad|\\qquad|~/g, " ");
  for (const cmd of [
    "text", "textrm", "textit", "textbf", "mathrm", "mathbf", "mathit", "mathsf", "mathtt",
    "mathcal", "mathscr", "mathfrak", "boldsymbol", "bm", "operatorname", "emph",
  ]) {
    s = replaceCommand(s, cmd, (a) => a);
  }
  s = replaceCommand(s, "mathbb", (a) => BLACKBOARD[a.trim()] ?? a);
  s = replaceCommand(s, "quantity", (a) => `(${a})`);
  s = replaceCommand(s, "qty", (a) => `(${a})`);
  // \quantity[...] / \quantity(...) / \qty|x| keep their own delimiters
  s = s.replace(/\\(quantity|qty)\s*(?=[[(|])/g, "");
  s = replaceCommand(s, "abs", (a) => `|${a}|`);
  s = replaceCommand(s, "norm", (a) => `‖${a}‖`);
  s = replaceCommand(s, "sqrt", (a) => (/^[\w.]+$/.test(a) || a.length === 1 ? `√${a}` : `√(${a})`));
  for (const [cmd, mark] of Object.entries(ACCENTS)) {
    s = replaceCommand(s, cmd, (a) => `${a}${mark}`);
  }
  s = replaceFrac(s);

  // Greek before generic commands; relations padded with spaces
  s = s.replace(/\\([A-Za-z]+)/g, (whole, name: string, offset: number, full: string) => {
    if (GREEK[name]) return GREEK[name];
    if (RELATIONS[name]) return ` ${RELATIONS[name]} `;
    if (SYMBOLS[name]) return SYMBOLS[name];
    if (FUNCTIONS.has(name)) {
      const prev = full[offset - 1];
      return prev && !/[\s(\[{]/.test(prev) ? ` ${name}` : name;
    }
    return name;
  });
  s = s.replace(/\\([{}%&#_|])/g, (_, c: string) => (c === "|" ? "‖" : c));
  s = s.replace(/\\/g, "");
  s = s.replace(/(^|\s)-(?=\s)/g, "$1−").replace(/(\w|\))\s-\s/g, "$1 − ");

  // Sub/superscripts (braced first, then single character)
  for (let guard = 0; guard < 50; guard++) {
    const m = s.match(/([_^])\{/);
    if (!m || m.index === undefined) break;
    const g = takeGroup(s.slice(m.index + 1));
    if (!g) break;
    const inner = g[0].replace(/[{}]/g, "").trim();
    s = s.slice(0, m.index) + scriptify(inner, m[1] === "^" ? SUP : SUB, m[1]) + g[1];
  }
  s = s.replace(/\^(\S)/g, (_, c: string) => scriptify(c, SUP, "^"));
  s = s.replace(/_([A-Za-z0-9])/g, (_, c: string) => scriptify(c, SUB, "_"));

  s = s.replace(/[{}]/g, "");
  return s.replace(/[ \t]{2,}/g, " ").trim();
}

const DOLLAR = "";

export function formatInlineMath(input: string): string {
  if (!input || (!input.includes("$") && !input.includes("\\"))) return input;
  let text = input.replace(/\\\$/g, DOLLAR);
  if (text.includes("$")) {
    text = text
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, m: string) => convertMath(m))
      .replace(/\$([^$]+?)\$/g, (_, m: string) => convertMath(m));
  } else if (/\\[A-Za-z]/.test(text)) {
    // bare LaTeX commands in prose (LLM output sometimes omits the $)
    text = text.replace(/\\([A-Za-z]+)/g, (whole, name: string) => GREEK[name] ?? RELATIONS[name] ?? SYMBOLS[name] ?? whole);
  }
  return text.split(DOLLAR).join("$");
}

/** Display equations: same conversion, without the surrounding $. */
export function formatDisplayMath(latex: string): string {
  return convertMath(latex.replace(/^\$+|\$+$/g, ""));
}
