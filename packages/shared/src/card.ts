import type { PaperCardContent } from "./schemas.js";

export type CardLayerKey = "problem" | "method" | "results" | "limitations";

export const CARD_LAYERS: ReadonlyArray<{ key: CardLayerKey; label: string }> = [
  { key: "problem", label: "Problem" },
  { key: "method", label: "Method" },
  { key: "results", label: "Results" },
  { key: "limitations", label: "Caveats" },
];

/** Sections that have something to show: abstract-only cards can leave Results or Caveats empty,
 * and an empty tab reads as a bug and sends the reader to the PDF. */
export function filledCardLayers(card: PaperCardContent): Array<{ key: CardLayerKey; label: string }> {
  return CARD_LAYERS.filter(({ key }) => (card[key]?.bullets?.length ?? 0) > 0);
}

const WORDS_PER_MINUTE = 200;

/** Minutes to read the card itself (hook + bullets), never the paper: a "135m" label on a two-minute
 * card tells a reader "big task" before they start. */
export function cardReadMinutes(card: PaperCardContent): number {
  const text = [
    card.hook.text,
    ...CARD_LAYERS.flatMap(({ key }) => (card[key]?.bullets ?? []).map((b) => `${b.lead} ${b.text}`)),
  ].join(" ");
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

/** Built from the abstract only: the full-text (grounded) card hasn't been made yet, or failed. */
export function isAbstractOnly(card: PaperCardContent): boolean {
  return card.verification_status === "summary" || card.verification_status === "abstract_only_fallback";
}
