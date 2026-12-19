import test from "node:test";
import assert from "node:assert/strict";

import { buildFullPaperViewModel } from "../src/lib/paperViewAdapter.ts";

function makeSummaryItem({ problem = [], method = [], results = [], limitations = [] }) {
  return {
    paper: {
      id: "p1",
      arxiv_id: "2612.23815",
      doi: null,
      title: "Decoupling the Unix Dynamic Linker from the C Library",
      authors: [{ name: "Alice Smith", affiliation: null }],
      categories: ["cs.OS"],
      venue: null,
      published_at: "2026-12-16",
      read_time_minutes: null,
      citation_count: 0,
      influential_citation_count: 0,
      oa_pdf_url: "https://arxiv.org/pdf/2612.23815",
      ar5iv_url: "https://arxiv.org/html/2612.23815",
      upvotes: 10,
      code_url: null,
      sources: ["hackernews"],
    },
    card: {
      id: "c1",
      paper_id: "p1",
      impact_badge: null,
      hook: { text: "Short hook.", highlight_metric: null, citations: [] },
      problem: { bullets: problem, citations: [] },
      method: { bullets: method, citations: [] },
      results: { bullets: results, citations: [], metrics: [] },
      limitations: { bullets: limitations, citations: [] },
      key_figure_url: null,
      key_figure_caption: null,
      audio_script: "Short hook.",
      audio_url: "/v1/audio/p1.mp3",
      audio_duration_sec: 10,
      verification_status: "summary",
      full_document: null,
    },
    user_state: { liked: false, bookmarked: false, collection_ids: [] },
    ranking_meta: { score: 1, reason: "test", is_exploration: false },
  };
}

test("buildFullPaperViewModel drops empty fallback sections and renumbers cleanly", () => {
  const vm = buildFullPaperViewModel(
    makeSummaryItem({
      problem: [{ lead: "Problem", text: "Linker is coupled to libc.", chips: [] }],
      results: [{ lead: "Finding", text: "Clean boundary achieved.", chips: [] }],
    }),
  );

  assert.deepEqual(
    vm.sections.map((s) => [s.number, s.id, s.heading]),
    [
      ["1", "sec-1", "Introduction & Problem"],
      ["2", "sec-3", "Results & Evaluation"],
    ],
  );
});

test("buildFullPaperViewModel drops empty sections in full_document mode", () => {
  const item = makeSummaryItem({});
  item.card.verification_status = "verified";
  item.card.full_document = {
    sections: [
      {
        id: "sec-1",
        number: "1",
        heading: "Intro",
        compact_lead: "lead",
        compact_bullets: [{ lead: "Point", text: "Real text.", chips: [] }],
        compact_figure_ids: [],
        original_blocks: [],
      },
      {
        id: "sec-2",
        number: "2",
        heading: "Empty Section",
        compact_lead: "",
        compact_bullets: [],
        compact_figure_ids: [],
        original_blocks: [],
      },
    ],
    figures: [],
  };

  const vm = buildFullPaperViewModel(item);
  assert.deepEqual(
    vm.sections.map((s) => s.id),
    ["sec-1"],
  );
});
