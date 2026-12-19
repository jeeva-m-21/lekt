import type { FeedItem, PaperCardContent } from "@lekt/shared";

type LayerBullet = PaperCardContent["problem"]["bullets"][number];
type CitationSpan = PaperCardContent["problem"]["citations"][number];
type MetricChip = PaperCardContent["results"]["metrics"][number];

export interface GlossaryEntry {
  term: string;
  definition: string;
  inPaper?: string;
}

export interface PaperFigure {
  id: string;
  label: string;
  url: string;
  caption: string;
  /** LLM-selected reason why this figure is needed in Compact mode */
  llmReason?: string;
}

export type LosslessBlock =
  | { id: string; type: "paragraph"; text: string }
  | { id: string; type: "equation"; latex: string; label?: string }
  | { id: string; type: "figure"; figureId: string };

export interface PaperSectionModel {
  id: string;
  number?: string;
  heading: string;
  /** Layer A: Verbatim lossless blocks (not a single word changed) */
  originalBlocks: LosslessBlock[];
  /** Layer B: LLM-curated compact reading representation */
  compactLead: string;
  compactBullets: LayerBullet[];
  /** Figure IDs chosen by the LLM to present in Compact mode for this section */
  compactFigureIds: string[];
  citations: CitationSpan[];
}

export interface FullPaperViewModel {
  item: FeedItem;
  venueLabel: string;
  year: string;
  primaryAuthors: string[];
  remainingAuthorCount: number;
  allAuthors: string[];
  deltaText: string;
  scopeTags: string[];
  abstractCompact: string;
  abstractOriginal: string;
  figures: PaperFigure[];
  sections: PaperSectionModel[];
  metrics: MetricChip[];
  glossary: GlossaryEntry[];
  recallPrompt: string;
  recallAnswer: string;
}

const DOMAIN_GLOSSARY: GlossaryEntry[] = [
  {
    term: "memristor",
    definition:
      "A passive two-terminal electronic component whose electrical resistance depends on the history of current that has flowed through it, enabling non-volatile analog memory and in-memory computing.",
    inPaper: "Used as a physical substrate to store weights or state directly in hardware.",
  },
  {
    term: "autoregressive",
    definition:
      "A sequence generation approach that predicts each next token or step conditioned on all previously generated tokens.",
  },
  {
    term: "KV cache",
    definition:
      "Key-Value cache: stores previously computed attention keys and values during transformer decoding so earlier tokens do not need to be recomputed at each step.",
  },
  {
    term: "KL divergence",
    definition:
      "Kullback–Leibler divergence: an asymmetric measure of how much one probability distribution differs from a reference distribution.",
  },
  {
    term: "quantization",
    definition:
      "Reducing the numerical precision of model weights or activations (e.g., from 16-bit floats to 4-bit integers) to cut memory and speed up inference.",
  },
  {
    term: "ablation",
    definition:
      "An experiment that removes or disables one specific component of a system to measure how much that single piece actually contributes to performance.",
  },
  {
    term: "LoRA",
    definition:
      "Low-Rank Adaptation: a parameter-efficient fine-tuning method that freezes base weights and trains small low-rank update matrices instead.",
  },
  {
    term: "RLHF",
    definition:
      "Reinforcement Learning from Human Feedback: aligning a model’s outputs using a reward model trained on human preference comparisons.",
  },
  {
    term: "DPO",
    definition:
      "Direct Preference Optimization: a simpler alternative to RLHF that optimizes a policy directly on preference pairs without training a separate reward model.",
  },
  {
    term: "PPO",
    definition:
      "Proximal Policy Optimization: a policy-gradient reinforcement learning algorithm that clips updates to keep training stable.",
  },
  {
    term: "attention",
    definition:
      "A neural mechanism that dynamically weights the relevance of every token in a context window relative to the current token.",
  },
  {
    term: "transformer",
    definition:
      "A neural network architecture built around self-attention layers rather than recurrence, enabling parallel sequence processing.",
  },
  {
    term: "perplexity",
    definition:
      "A standard language-model evaluation metric measuring how well a probability model predicts a sample; lower perplexity indicates better prediction.",
  },
  {
    term: "distillation",
    definition:
      "Training a smaller student model to reproduce the outputs or internal representations of a larger teacher model.",
  },
  {
    term: "sparsity",
    definition:
      "A property where most weights, activations, or connections are zero, allowing computation or memory to be skipped.",
  },
  {
    term: "latent",
    definition:
      "An internal, compressed representation learned by a model that captures underlying structure not directly observed in raw inputs.",
  },
  {
    term: "diffusion",
    definition:
      "A generative modeling family that learns to reverse a gradual noising process to synthesize data from random noise.",
  },
  {
    term: "embedding",
    definition:
      "A dense vector representation mapping discrete objects (words, papers, images) into a continuous geometric space where similarity corresponds to distance.",
  },
  {
    term: "retrieval",
    definition:
      "Fetching relevant external documents or passages from a corpus at query time to ground generation or ranking.",
  },
  {
    term: "gradient",
    definition:
      "The vector of partial derivatives indicating how model parameters should be adjusted to reduce a loss function.",
  },
  {
    term: "hallucination",
    definition:
      "When a generative model produces fluent, confident statements that are factually unsupported or contradict the source context.",
  },
  {
    term: "benchmark",
    definition:
      "A standardized dataset and evaluation protocol used to compare different methods on a shared task.",
  },
  {
    term: "latency",
    definition:
      "The wall-clock delay between issuing a request (such as a prompt) and receiving the system’s response.",
  },
  {
    term: "throughput",
    definition:
      "The total volume of work (e.g., tokens or queries per second) a system processes over time.",
  },
  {
    term: "PRM",
    definition:
      "Process Reward Model: a verifier trained to score each intermediate reasoning step rather than only the final answer.",
  },
  {
    term: "FLOPs",
    definition:
      "Floating-Point Operations: a hardware-independent count of arithmetic work required to train or run a model.",
  },
];

function buildOriginalBlocksFromLayer(
  bullets: LayerBullet[],
  citations: CitationSpan[],
  figureIds: string[] = []
): LosslessBlock[] {
  const blocks: LosslessBlock[] = [];

  citations.forEach((c, idx) => {
    blocks.push({
      id: `orig-cite-${idx}`,
      type: "paragraph",
      text: `[${c.section}] ${c.quote}`,
    });
  });

  if (blocks.length === 0) {
    bullets.forEach((b, idx) => {
      blocks.push({
        id: `orig-b-${idx}`,
        type: "paragraph",
        text: `${b.lead} ${b.text}`,
      });
    });
  }

  figureIds.forEach((figureId, idx) => {
    blocks.push({
      id: `orig-fig-${idx}`,
      type: "figure",
      figureId,
    });
  });

  return blocks;
}

/** Join fragments into prose, giving each a closing full stop so they never run together. */
export function joinSentences(parts: Array<string | undefined | null>): string {
  return parts
    .map((p) => (p ?? "").trim())
    .filter(Boolean)
    .map((p) => (/[.!?:;]["')\]]?$/.test(p) ? p : `${p}.`))
    .join(" ");
}

export function buildFullPaperViewModel(item: FeedItem): FullPaperViewModel {
  const { paper, card } = item;
  const venueLabel = paper.venue || paper.categories[0] || "arXiv";
  const year = /^\d{4}/.test(paper.published_at) ? paper.published_at.slice(0, 4) : "";
  const allAuthors = paper.authors.map((a) =>
    a.affiliation ? `${a.name} (${a.affiliation})` : a.name
  );
  const primaryAuthors =
    allAuthors.length <= 2
      ? allAuthors
      : [allAuthors[0], allAuthors[allAuthors.length - 1]];
  const remainingAuthorCount = Math.max(0, allAuthors.length - primaryAuthors.length);

  // If the backend pipeline populated lossless + LLM overlay `full_document`, use it directly!
  const fd = card.full_document as
    | {
        scope_tags?: string[];
        abstract_compact?: string;
        abstract_original?: string;
        figures?: Array<{
          id: string;
          label: string;
          url: string;
          caption: string;
          llm_reason?: string;
        }>;
        sections?: Array<{
          id: string;
          number?: string;
          heading: string;
          original_blocks?: LosslessBlock[];
          compact_lead?: string;
          compact_bullets?: Array<{ lead: string; text: string; chips?: string[] }>;
          compact_figure_ids?: string[];
        }>;
        glossary?: Array<{ term: string; definition: string; in_paper?: string }>;
        recall_prompt?: string;
        recall_answer?: string;
      }
    | null
    | undefined;

  if (fd && Array.isArray(fd.sections) && fd.sections.length > 0) {
    const fdFigures: PaperFigure[] = (fd.figures ?? []).map((f) => ({
      id: f.id,
      label: f.label,
      url: f.url,
      caption: f.caption,
      llmReason: f.llm_reason,
    }));

    const fdSections: PaperSectionModel[] = fd.sections.map((s) => ({
      id: s.id,
      number: s.number,
      heading: s.heading,
      originalBlocks: s.original_blocks ?? [],
      compactLead: s.compact_lead ?? s.heading,
      compactBullets: (s.compact_bullets ?? []).map((b) => ({
        lead: b.lead,
        text: b.text,
        chips: b.chips ?? [],
      })),
      compactFigureIds: s.compact_figure_ids ?? [],
      citations: [],
    }));

    const paperGlossary: GlossaryEntry[] = (fd.glossary ?? []).map((g) => ({
      term: g.term,
      definition: g.definition,
      inPaper: g.in_paper,
    }));

    const seenTerms = new Set(paperGlossary.map((g) => g.term.toLowerCase()));
    const mergedGlossary = [
      ...paperGlossary,
      ...DOMAIN_GLOSSARY.filter((g) => !seenTerms.has(g.term.toLowerCase())),
    ];

    return {
      item,
      venueLabel,
      year,
      primaryAuthors,
      remainingAuthorCount,
      allAuthors,
      deltaText: card.hook.text,
      scopeTags: fd.scope_tags ?? paper.categories.slice(0, 3),
      abstractCompact: fd.abstract_compact ?? card.hook.text,
      abstractOriginal: fd.abstract_original ?? card.hook.text,
      figures: fdFigures,
      sections: fdSections.filter(
        (sec) =>
          sec.compactBullets.length > 0 ||
          sec.originalBlocks.length > 0 ||
          sec.compactFigureIds.length > 0
      ),
      metrics: card.results.metrics,
      glossary: mergedGlossary,
      recallPrompt:
        fd.recall_prompt ??
        `In your own words, what bottleneck does "${paper.title}" solve?`,
      recallAnswer: fd.recall_answer ?? card.hook.text,
    };
  }

  const scopeTags = [
    ...paper.categories.slice(0, 2),
    ...card.results.metrics.map((m) => m.dataset).slice(0, 2),
  ].filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i);

  const figures: PaperFigure[] = card.key_figure_url
    ? [
        {
          id: "fig-1",
          label: "Figure 1",
          url: card.key_figure_url,
          caption: card.key_figure_caption ?? paper.title,
          llmReason:
            "Primary visual anchor selected to show the core mechanism and empirical trade-off.",
        },
      ]
    : [];

  const primaryFigureIds = figures.map((f) => f.id);

  // Bullet leads are 2-4 word labels, not sentences: gluing "lead text" onto the hook produced
  // run-ons like "…sets SGD rates Full-matrix SGD rate Prop. 2…". Use full sentences only.
  const abstractCompact = joinSentences([card.hook.text, card.method.bullets[0]?.text]);

  const abstractOriginal = joinSentences([
    card.hook.text,
    ...card.problem.bullets.map((b) => b.text),
    ...card.method.bullets.map((b) => b.text),
    ...card.results.bullets.map((b) => b.text),
  ]);

  const sections: PaperSectionModel[] = [
    {
      id: "sec-1",
      number: "1",
      heading: "Introduction & Problem",
      compactLead: "What bottleneck or gap this paper addresses",
      compactBullets: card.problem.bullets,
      compactFigureIds: [],
      citations: card.problem.citations,
      originalBlocks: buildOriginalBlocksFromLayer(
        card.problem.bullets,
        card.problem.citations
      ),
    },
    {
      id: "sec-2",
      number: "2",
      heading: "Method & Mechanism",
      compactLead: "How the proposed approach works in practice",
      compactBullets: card.method.bullets,
      compactFigureIds: primaryFigureIds,
      citations: card.method.citations,
      originalBlocks: buildOriginalBlocksFromLayer(
        card.method.bullets,
        card.method.citations,
        primaryFigureIds
      ),
    },
    {
      id: "sec-3",
      number: "3",
      heading: "Results & Evaluation",
      compactLead: "Measured outcomes against named baselines",
      compactBullets: card.results.bullets,
      compactFigureIds: [],
      citations: card.results.citations,
      originalBlocks: buildOriginalBlocksFromLayer(
        card.results.bullets,
        card.results.citations
      ),
    },
    {
      id: "sec-4",
      number: "4",
      heading: "Limitations & Discussion",
      compactLead: "Failure modes, practical costs, and open boundaries",
      compactBullets: card.limitations.bullets,
      compactFigureIds: [],
      citations: card.limitations.citations,
      originalBlocks: buildOriginalBlocksFromLayer(
        card.limitations.bullets,
        card.limitations.citations
      ),
    },
  ]
    .filter(
      (sec) =>
        sec.compactBullets.length > 0 ||
        sec.originalBlocks.length > 0 ||
        sec.compactFigureIds.length > 0
    )
    .map((sec, idx) => ({ ...sec, number: String(idx + 1) }));

  const recallPrompt = `In your own words, what specific bottleneck does "${paper.title}" solve, and what mechanism makes it work?`;
  const recallAnswer = [
    card.method.bullets[0]
      ? `${card.method.bullets[0].lead}: ${card.method.bullets[0].text}`
      : card.hook.text,
    card.results.metrics[0]
      ? `Key evidence: ${card.results.metrics[0].metric} = ${card.results.metrics[0].value} on ${card.results.metrics[0].dataset}${
          card.results.metrics[0].baseline
            ? ` (vs ${card.results.metrics[0].baseline})`
            : ""
        }.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  return {
    item,
    venueLabel,
    year,
    primaryAuthors,
    remainingAuthorCount,
    allAuthors,
    deltaText: card.hook.text,
    scopeTags,
    abstractCompact,
    abstractOriginal,
    figures,
    sections,
    metrics: card.results.metrics,
    glossary: DOMAIN_GLOSSARY,
    recallPrompt,
    recallAnswer,
  };
}
