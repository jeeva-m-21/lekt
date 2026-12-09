import { z } from "zod";

export const CitationSpanSchema = z.object({
  section: z.string(),
  quote: z.string(),
});

export const MetricChipSchema = z.object({
  dataset: z.string(),
  metric: z.string(),
  value: z.string(),
  baseline: z.string().nullable().optional(),
});

export const LayerBulletSchema = z.object({
  lead: z.string(),
  text: z.string(),
  chips: z.array(z.string()).default([]),
});

export const CardLayerSchema = z.object({
  bullets: z.array(LayerBulletSchema).max(3),
  citations: z.array(CitationSpanSchema).default([]),
});

export const ResultsLayerSchema = CardLayerSchema.extend({
  metrics: z.array(MetricChipSchema).default([]),
});

export const HookSchema = z.object({
  text: z.string(),
  highlight_metric: z.string().nullable().optional(),
  citations: z.array(CitationSpanSchema).default([]),
});

export const AuthorSchema = z.object({
  name: z.string(),
  affiliation: z.string().nullable().optional(),
});

export const PaperMetaSchema = z.object({
  id: z.string().uuid(),
  arxiv_id: z.string().nullable().optional(),
  doi: z.string().nullable().optional(),
  title: z.string(),
  authors: z.array(AuthorSchema),
  categories: z.array(z.string()),
  venue: z.string().nullable().optional(),
  published_at: z.string(),
  read_time_minutes: z.number().int().positive().default(12),
  citation_count: z.number().int().nonnegative().default(0),
  influential_citation_count: z.number().int().nonnegative().default(0),
  oa_pdf_url: z.string().url().nullable().optional(),
  ar5iv_url: z.string().url().nullable().optional(),
  upvotes: z.number().int().nonnegative().default(0),
  code_url: z.string().url().nullable().optional(),
  sources: z.array(z.string()).default([]),
});

export const PaperCardContentSchema = z.object({
  id: z.string().uuid(),
  paper_id: z.string().uuid(),
  impact_badge: z.string().nullable().optional(),
  hook: HookSchema,
  problem: CardLayerSchema,
  method: CardLayerSchema,
  results: ResultsLayerSchema,
  limitations: CardLayerSchema,
  key_figure_url: z.string().nullable().optional(),
  key_figure_caption: z.string().nullable().optional(),
  audio_script: z.string(),
  audio_url: z.string().nullable().optional(),
  audio_duration_sec: z.number().int().positive().default(58),
  verification_status: z.enum([
    "verified",
    "repaired",
    "abstract_only_fallback",
    "summary", // extractive card from the abstract, no LLM: shown until the grounded card exists
  ]),
  full_document: z.record(z.any()).nullable().optional(),
});

export const UserPaperStateSchema = z.object({
  liked: z.boolean().default(false),
  bookmarked: z.boolean().default(false),
  collection_ids: z.array(z.string().uuid()).default([]),
});

export const FeedItemSchema = z.object({
  paper: PaperMetaSchema,
  card: PaperCardContentSchema,
  user_state: UserPaperStateSchema,
  ranking_meta: z.object({
    score: z.number(),
    reason: z.string(),
    is_exploration: z.boolean().default(false),
  }),
});

export const PaperSourceSchema = z.enum(["arxiv", "huggingface", "hackernews"]);

export const StreamSortSchema = z.enum([
  "relevance",
  "newest",
  "trending",
  "cited",
]);

export const FeedResponseSchema = z.object({
  items: z.array(FeedItemSchema),
  next_cursor: z.string().nullable(),
});

export const StreamFeedResponseSchema = FeedResponseSchema.extend({
  total: z.number().int().nonnegative(),
});

export const InteractionTypeSchema = z.enum([
  "like",
  "unlike",
  "bookmark",
  "unbookmark",
  "save",
  "unsave",
  "expand",
  "dwell",
  "skip",
]);

export const InteractionEventSchema = z.object({
  id: z.string().uuid(),
  paper_id: z.string().uuid(),
  feed_query_id: z.string().uuid().nullable().optional(),
  interaction_type: InteractionTypeSchema,
  dwell_ms: z.number().int().nonnegative().nullable().optional(),
  client_ts: z.string(),
});

export const InteractionBatchRequestSchema = z.object({
  device_id: z.string().min(1),
  events: z.array(InteractionEventSchema).min(1),
});

export const FeedQueryCreateSchema = z.object({
  title: z.string().min(1).max(80),
  query_text: z.string().min(2).max(500),
  filters: z
    .object({
      categories: z.array(z.string()).default([]),
      min_year: z.number().int().optional(),
      oa_only: z.boolean().default(true),
    })
    .default({}),
});

export const FeedQueryUpdateSchema = z.object({
  title: z.string().min(1).max(80).optional(),
  query_text: z.string().min(2).max(500).optional(),
  filters: z
    .object({
      categories: z.array(z.string()).default([]),
      min_year: z.number().int().optional(),
      oa_only: z.boolean().default(true),
    })
    .optional(),
});

export type PaperMeta = z.infer<typeof PaperMetaSchema>;
export type PaperCardContent = z.infer<typeof PaperCardContentSchema>;
export type FeedItem = z.infer<typeof FeedItemSchema>;
export type FeedResponse = z.infer<typeof FeedResponseSchema>;
export type PaperSource = z.infer<typeof PaperSourceSchema>;
export type StreamSort = z.infer<typeof StreamSortSchema>;
export type StreamFeedResponse = z.infer<typeof StreamFeedResponseSchema>;
export type InteractionType = z.infer<typeof InteractionTypeSchema>;
export type InteractionEvent = z.infer<typeof InteractionEventSchema>;
export type FeedQueryCreate = z.infer<typeof FeedQueryCreateSchema>;
export type FeedQueryUpdate = z.infer<typeof FeedQueryUpdateSchema>;

/** What a card's verification_status means to a reader. One source of truth for web + mobile. */
export type CardStatusTone = "pass" | "muted" | "warn";
export function cardStatusLabel(
  status: PaperCardContent["verification_status"]
): { label: string; tone: CardStatusTone; detail: string } {
  switch (status) {
    case "verified":
    case "repaired":
      return {
        label: "Verified against the paper",
        tone: "pass",
        detail: "Every quote and number in this card was found in the paper's text.",
      };
    case "abstract_only_fallback":
      return {
        label: "Some claims unverified",
        tone: "warn",
        detail: "The checker could not find every claim of this card in the paper's text.",
      };
    case "summary":
    default:
      return {
        label: "Abstract summary",
        tone: "muted",
        detail: "Sentences taken from the abstract. The full verified card is still being written.",
      };
  }
}
