export interface Topic {
  id: string;
  label: string;
  categories: readonly string[];
}

/** Feed topics. Filtering happens server-side (`/v1/feed?categories=`). */
export const TOPICS: readonly Topic[] = [
  { id: "all", label: "For you", categories: [] },
  { id: "llm", label: "Language & LLMs", categories: ["cs.CL"] },
  { id: "ml", label: "Machine learning", categories: ["cs.LG", "stat.ML"] },
  { id: "vision", label: "Vision", categories: ["cs.CV"] },
  { id: "ai", label: "AI & agents", categories: ["cs.AI"] },
  { id: "robotics", label: "Robotics", categories: ["cs.RO"] },
  { id: "retrieval", label: "Search & retrieval", categories: ["cs.IR"] },
  { id: "neuro", label: "Neural & evolutionary", categories: ["cs.NE"] },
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
