import type { PaperSource, StreamSort } from "@lekt/shared";

export interface StreamSummary {
  id: string;
  title: string;
  query_text: string;
}

export const SOURCE_FILTERS: ReadonlyArray<{ id: PaperSource; label: string }> = [
  { id: "arxiv", label: "arXiv" },
  { id: "huggingface", label: "Hugging Face" },
  { id: "hackernews", label: "Hacker News" },
];

export const SORT_MODES: ReadonlyArray<{ id: StreamSort; label: string }> = [
  { id: "relevance", label: "Relevance" },
  { id: "newest", label: "Newest" },
  { id: "trending", label: "Trending" },
  { id: "cited", label: "Cited" },
];

const CATEGORY_LABELS: Record<string, string> = {
  "cs.CL": "Language",
  "cs.LG": "Machine learning",
  "stat.ML": "Statistical ML",
  "cs.CV": "Vision",
  "cs.AI": "AI",
  "cs.RO": "Robotics",
  "cs.IR": "Retrieval",
  "cs.NE": "Neural computing",
  "cs.AR": "Hardware",
  "cs.CR": "Security",
  "cs.SE": "Software eng.",
  "cs.HC": "HCI",
  "cs.DC": "Distributed",
};

export function categoryLabel(cat: string | undefined | null): string {
  if (!cat) return "arXiv";
  return CATEGORY_LABELS[cat] ?? cat;
}
