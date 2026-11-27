"use client";

import React, { useState } from "react";
import { BookOpen, Volume2, Check, ChevronRight, Sparkles } from "lucide-react";
import { MathText } from "@/components/MathText";

export type PmrcTab = "problem" | "method" | "results" | "caveats";
export type DisclosureMode = "compact" | "original";
export type ReadingMeasure = "compact" | "editorial" | "relaxed";

interface InteractivePaperCardProps {
  disclosure: DisclosureMode;
  activeTab: PmrcTab;
  showGlossary: boolean;
  measure: ReadingMeasure;
  onSelectTab: (tab: PmrcTab) => void;
  onToggleDisclosure: (mode: DisclosureMode) => void;
}

const PMRC_CONTENT: Record<
  PmrcTab,
  {
    label: string;
    compact: string;
    original: string;
    equation?: string;
    glossaryTerm?: { term: string; definition: string };
  }
> = {
  problem: {
    label: "Problem",
    compact:
      "Long-context transformers drift on multi-hop retrieval because attention entropy grows logarithmically with sequence length.",
    original:
      "As context length $N$ scales past 64k tokens, standard softmax attention distributes mass across irrelevant tokens, inflating variance on sparse key-value lookups.",
    equation: "\\mathcal{H}(\\alpha_i) = -\\sum_{j=1}^{N} \\alpha_{ij} \\log \\alpha_{ij} \\ge \\Omega(\\log N)",
  },
  method: {
    label: "Method",
    compact:
      "Replace global softmax normalization with a temperature-calibrated concentration bound per head, keeping O(N) memory.",
    original:
      "Each attention head applies a learnable log-temperature $\\tau_h$ bounded by a concentration bound $\\delta_h$ so salient keys stay sharp regardless of sequence length $N$.",
    equation: "\\alpha_{ij}^{(h)} = \\operatorname{softmax}\\!\\left(\\frac{q_i^\\top k_j}{\\tau_h \\sqrt{d}} + \\delta_h \\log N\\right)",
    glossaryTerm: {
      term: "concentration bound",
      definition:
        "An upper bound on how far attention weights deviate from the true target key as sequence length grows.",
    },
  },
  results: {
    label: "Results",
    compact:
      "98.4% exact recall at 128k context on RULER multi-hop, with zero throughput regression over FlashAttention-2.",
    original:
      "Across 128k-token needle-in-a-haystack and RULER multi-hop benchmarks, calibrated heads improve exact match from 81.2% to 98.4% while adding under 1.8% latency.",
    equation: "\\text{EM}_{128\\text{k}} = 98.4\\% \\quad (+17.2\\text{ pts vs. RoPE baseline})",
  },
  caveats: {
    label: "Caveats",
    compact:
      "Requires 200M-token continual pretraining; dense summarization tasks see minimal gain over standard softmax.",
    original:
      "Log-temperature scaling assumes sparse retrieval patterns; on dense aggregation benchmarks (e.g., SummScreen), accuracy matches standard attention within 0.3 points.",
  },
};

export function InteractivePaperCard({
  disclosure,
  activeTab,
  showGlossary,
  measure,
  onSelectTab,
  onToggleDisclosure,
}: InteractivePaperCardProps) {
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const current = PMRC_CONTENT[activeTab];

  const measureClass =
    measure === "compact"
      ? "text-[14.5px] leading-[1.45] max-w-[36ch]"
      : measure === "relaxed"
        ? "text-[16.5px] leading-[1.72] max-w-[46ch]"
        : "text-[15.5px] leading-[1.58] max-w-[42ch]";

  return (
    <div
      data-ui="true"
      className="w-full max-w-[460px] rounded-xl border border-[#2A2825] bg-[#1A1917] p-6 text-[#EDEAE4]"
    >
      {/* Header metadata row */}
      <div className="flex items-center justify-between gap-3 pb-3">
        <div className="flex items-center gap-2 text-[13px] text-[#A8A29E]">
          <span className="inline-block h-2 w-2 rounded-full bg-[#E5A93C]" />
          <span>arXiv cs.CL</span>
          <span>·</span>
          <span>4 min read</span>
        </div>
        <div className="inline-flex rounded-md border border-[#2A2825] bg-[#121110] p-0.5 text-[13px]">
          <button
            type="button"
            onClick={() => onToggleDisclosure("compact")}
            className={`rounded px-2.5 py-1 transition-colors ${
              disclosure === "compact"
                ? "bg-[#24221F] font-medium text-[#EDEAE4]"
                : "text-[#8C857B] hover:text-[#EDEAE4]"
            }`}
          >
            Compact
          </button>
          <button
            type="button"
            onClick={() => onToggleDisclosure("original")}
            className={`rounded px-2.5 py-1 transition-colors ${
              disclosure === "original"
                ? "bg-[#24221F] font-medium text-[#EDEAE4]"
                : "text-[#8C857B] hover:text-[#EDEAE4]"
            }`}
          >
            Original
          </button>
        </div>
      </div>

      {/* Title & 30s hook */}
      <h3 className="mt-4 font-serif text-[22px] font-medium leading-[1.25] tracking-[-0.015em] text-[#EDEAE4]">
        Log-Temperature Attention for 128k Multi-Hop Retrieval
      </h3>
      <p className="mt-2.5 text-[14px] leading-[1.5] text-[#A8A29E]">
        30s hook: Scaling attention temperature with context length stops entropy collapse in long-horizon retrieval without extra KV cache memory.
      </p>

      {/* PMRC Tabs */}
      <div className="mt-5 flex gap-1 rounded-md bg-[#121110] p-1 text-[13px]">
        {(["problem", "method", "results", "caveats"] as const).map((tab) => {
          const active = tab === activeTab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => {
                onSelectTab(tab);
                setGlossaryOpen(false);
              }}
              className={`relative pb-2.5 pr-4 font-medium transition-colors ${
                active ? "text-[#EDEAE4]" : "text-[#78716C] hover:text-[#A8A29E]"
              }`}
            >
              {PMRC_CONTENT[tab].label}
              {active && (
                <span className="absolute bottom-0 left-0 right-4 h-[2px] bg-[#E5A93C]" />
              )}
            </button>
          );
        })}
      </div>

      {/* Active PMRC Content */}
      <div className="mt-4 min-h-[148px]">
        <div className={`text-[#EDEAE4] transition-[font-size,line-height] duration-200 ${measureClass}`}>
          {disclosure === "compact" ? (
            <p>{current.compact}</p>
          ) : (
            <div>
              <MathText text={current.original} terms={[]} />
              {showGlossary && current.glossaryTerm && (
                <div className="mt-2.5">
                  <button
                    type="button"
                    onClick={() => setGlossaryOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-[#2DD4BF] underline decoration-dashed underline-offset-4 transition-colors hover:text-[#5EEAD4]"
                  >
                    <span>{current.glossaryTerm.term}</span>
                    <span className="text-[12px] opacity-80">
                      {glossaryOpen ? "Hide note" : "Define"}
                    </span>
                  </button>
                  {glossaryOpen && (
                    <div className="mt-2 rounded-lg border border-[#2A2825] bg-[#121110] p-3 text-[13.5px] leading-[1.48] text-[#D6D1C7]">
                      {current.glossaryTerm.definition}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {disclosure === "original" && current.equation && (
          <div className="mt-3.5 overflow-x-auto rounded-lg border border-[#2A2825] bg-[#121110] px-3.5 py-2.5 text-[14px] text-[#EDEAE4]">
            <MathText text={`$$${current.equation}$$`} terms={[]} />
          </div>
        )}
      </div>

      {/* Footer action bar */}
      <div className="mt-5 flex items-center justify-between rounded-lg bg-[#121110] px-3.5 py-2.5 text-[13px] text-[#A8A29E]">
        <span className="inline-flex items-center gap-1.5">
          <Volume2 className="h-4 w-4 text-[#E5A93C]" />
          <span>60s audio brief ready</span>
        </span>
        <span className="inline-flex items-center gap-1 font-medium text-[#EDEAE4]">
          <span>Open reader</span>
          <ChevronRight className="h-4 w-4" />
        </span>
      </div>
    </div>
  );
}

export function PipelineStepOneFragment() {
  return (
    <div
      data-ui="true"
      className="rounded-lg border border-[#2A2825] bg-[#1A1917] p-4 text-[#EDEAE4]"
    >
      <div className="flex items-center justify-between text-[13px] text-[#A8A29E]">
        <span>Parsed 14 sections · 6 figures · 11 equations</span>
        <span className="inline-flex items-center gap-1 text-[#4ADE80]">
          <Check className="h-3.5 w-3.5" />
          <span>KaTeX verified</span>
        </span>
      </div>
      <div className="mt-3 rounded border border-[#2A2825] bg-[#121110] px-3.5 py-2.5 text-[14px] text-[#EDEAE4]">
        <MathText text="$$\mathcal{L}_{\text{align}}(\theta) = \mathbb{E}_{(x,y)\sim\mathcal{D}}\!\left[\|f_\theta(x) - \Pi_{\mathcal{M}}(y)\|_2^2\right]$$" terms={[]} />
      </div>
    </div>
  );
}

export function PipelineStepTwoFragment() {
  return (
    <div
      data-ui="true"
      className="rounded-lg border border-[#2A2825] bg-[#1A1917] p-4 text-[#EDEAE4]"
    >
      <div className="flex flex-wrap gap-2 text-[13px]">
        {["Problem", "Method", "Results", "Caveats"].map((layer, idx) => (
          <span
            key={layer}
            className={`rounded px-2.5 py-1 ${
              idx === 1
                ? "bg-[#E5A93C] font-medium text-[#121110]"
                : "border border-[#2A2825] bg-[#121110] text-[#A8A29E]"
            }`}
          >
            {layer}
          </span>
        ))}
      </div>
      <p className="mt-3 text-[14.5px] leading-[1.5] text-[#D6D1C7]">
        Projects target embeddings onto a{" "}
        <span className="text-[#2DD4BF] underline decoration-dashed underline-offset-4">
          Riemannian manifold
        </span>{" "}
        before computing contrastive loss, cutting gradient variance by 38%.
      </p>
    </div>
  );
}

export function PipelineStepThreeFragment() {
  return (
    <div
      data-ui="true"
      className="rounded-lg border border-[#2A2825] bg-[#1A1917] p-5 text-[#EDEAE4]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[13px] text-[#A8A29E]">Ranked for your reading vector · 60s brief</p>
          <p className="mt-1 font-serif text-[20px] font-medium text-[#EDEAE4]">
            Manifold-Constrained Alignment at Test Time
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-md border border-[#2A2825] bg-[#121110] px-3 py-2 text-[13px] text-[#EDEAE4]">
          <Volume2 className="h-4 w-4 text-[#E5A93C]" />
          <span>0:18 / 0:58</span>
        </div>
      </div>
    </div>
  );
}

export function ReaderPortraitFragment() {
  return (
    <div
      data-ui="true"
      className="flex h-full w-full flex-col justify-between bg-[#FAF8F4] p-7 text-[#1F1D1A]"
    >
      <div>
        <div className="flex items-center justify-between pb-3 text-[13px] text-[#57534E]">
          <span>Single Paper Reader</span>
          <span className="rounded border border-[#1F1D1A]/15 px-2 py-0.5 font-medium text-[#1F1D1A]">
            Aa · Serif · 65ch
          </span>
        </div>
        <div className="mt-6">
          <p className="font-serif text-[24px] font-medium leading-[1.2] tracking-[-0.02em] text-[#1F1D1A]">
            Sparse Orthogonal Projections in Deep State Spaces
          </p>
          <p className="mt-4 font-serif text-[16px] leading-[1.65] text-[#3F3B36]">
            By enforcing block-diagonal orthogonality across recurrent state transitions, eigenvalues remain strictly inside the unit disk without explicit spectral clipping.
          </p>
          <div className="mt-5 border-l-2 border-[#B45309] bg-[#F3EFE7] px-4 py-3 text-[15px] text-[#1F1D1A]">
            <MathText text="$$\|A_t x_t\|_2 \le (1 - \eta_t)\|x_t\|_2 \quad \forall t \ge 1$$" terms={[]} />
          </div>
        </div>
      </div>
      <div className="pt-4">
        <div className="h-[3px] w-full bg-[#1F1D1A]/10">
          <div className="h-full w-2/3 bg-[#B45309]" />
        </div>
        <div className="mt-2.5 flex items-center justify-between text-[13px] text-[#57534E]">
          <span className="inline-flex items-center gap-1.5">
            <BookOpen className="h-3.5 w-3.5" />
            <span>Section 3 of 5</span>
          </span>
          <span>64% read</span>
        </div>
      </div>
    </div>
  );
}

export function MobileApkPortraitFragment() {
  return (
    <div
      data-ui="true"
      className="flex h-full w-full flex-col justify-between bg-[#121110] p-7 text-[#EDEAE4]"
    >
      <div>
        <div className="flex items-center justify-between pb-3 text-[13px] text-[#A8A29E]">
          <span>Lekt Android v0.1.5</span>
          <span className="inline-flex items-center gap-1 text-[#2DD4BF]">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Offline cache</span>
          </span>
        </div>
        <div className="mt-6 space-y-3.5">
          {[
            {
              title: "Variational Flow Matching on Discrete Graphs",
              meta: "cs.LG · 3 min · Audio cached",
              active: true,
            },
            {
              title: "Sub-Quadratic KV Compression via Low-Rank Sketching",
              meta: "cs.CL · 5 min · Saved",
              active: false,
            },
            {
              title: "When Do Synthetic Reasoning Traces Generalize?",
              meta: "cs.AI · 4 min · Saved",
              active: false,
            },
          ].map((item) => (
            <div
              key={item.title}
              className={`rounded-lg border p-3.5 ${
                item.active
                  ? "border-[#E5A93C]/50 bg-[#1A1917]"
                  : "border-[#2A2825] bg-[#161513]"
              }`}
            >
              <p className="font-serif text-[16px] font-medium leading-[1.3] text-[#EDEAE4]">
                {item.title}
              </p>
              <p className="mt-1.5 text-[13px] text-[#8C857B]">{item.meta}</p>
            </div>
          ))}
        </div>
      </div>
      <div className="rounded-lg border border-[#2A2825] bg-[#1A1917] p-3.5">
        <div className="flex items-center justify-between text-[13px]">
          <span className="font-medium text-[#EDEAE4]">60s Morning Brief</span>
          <span className="text-[#E5A93C]">Playing</span>
        </div>
        <div className="mt-2.5 h-1 w-full bg-[#2A2825]">
          <div className="h-full w-1/2 bg-[#E5A93C]" />
        </div>
      </div>
    </div>
  );
}
