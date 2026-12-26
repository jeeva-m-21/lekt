import test from "node:test";
import assert from "node:assert/strict";

import {
  collectCardEvidence,
  findBestEvidence,
  findEvidenceForNumber,
  findEvidenceHighlightRange,
  findMatchingSectionId,
  segmentVerifiedNumbers,
} from "../src/lib/evidence.ts";

const sampleCard = {
  hook: {
    text: "Agents passed only 26.1% of hidden website tests.",
    highlight_metric: "26.1%",
    citations: [
      {
        section: "sec-4",
        quote: "Across all hidden website tests, agents passed only 26.1% of tasks.",
      },
    ],
  },
  problem: {
    bullets: [{ lead: "Gap", text: "Existing benchmarks miss real layout changes.", chips: [] }],
    citations: [
      {
        section: "sec-1",
        quote: "Existing benchmarks fail to capture dynamic layout changes in production apps.",
      },
    ],
  },
  method: {
    bullets: [{ lead: "Suite", text: "Evaluates 9 conversations per task.", chips: [] }],
    citations: [
      {
        section: "sec-3",
        quote: "We evaluate each model across 9 conversations per task on SWE-Web.",
      },
    ],
  },
  results: {
    bullets: [{ lead: "Drop", text: "Scores drop 9.09 points on multi-turn edits.", chips: [] }],
    citations: [
      {
        section: "sec-4",
        quote: "Mean pass rate drops by 9.09 points when multi-turn edits are required.",
      },
    ],
    metrics: [],
  },
  limitations: { bullets: [], citations: [] },
};

test("collectCardEvidence gathers every non-empty citation with its layer", () => {
  const ev = collectCardEvidence(sampleCard);
  assert.equal(ev.length, 4);
  assert.equal(ev[0].layer, "Hook");
  assert.equal(ev[0].section, "sec-4");
});

test("findEvidenceForNumber matches exact numeric tokens inside quotes", () => {
  const ev = collectCardEvidence(sampleCard);
  const hit = findEvidenceForNumber("26.1%", ev);
  assert.ok(hit);
  assert.equal(hit.section, "sec-4");
  assert.match(hit.quote, /26\.1%/);

  assert.equal(findEvidenceForNumber("99.9%", ev), null);
});

test("segmentVerifiedNumbers wraps only numbers grounded in source quotes", () => {
  const ev = collectCardEvidence(sampleCard);
  const segs = segmentVerifiedNumbers("Passed 26.1% (not 42.0%) across 9.09 points.", ev);
  const clickable = segs.filter((s) => s.evidence);
  assert.deepEqual(
    clickable.map((s) => s.text),
    ["26.1%", "9.09"],
  );
  assert.equal(clickable[0].evidence.section, "sec-4");
  assert.equal(clickable[1].evidence.layer, "Results");
});

test("findBestEvidence finds the closest quote for a bullet", () => {
  const ev = collectCardEvidence(sampleCard);
  const hit = findBestEvidence("Scores drop 9.09 points on multi-turn edits.", ev);
  assert.ok(hit);
  assert.equal(hit.section, "sec-4");
  assert.match(hit.quote, /9\.09 points/);
});

test("evidence matching avoids unit/substring false positives and preserves math spans", () => {
  const ev = [
    { section: "sec-4", layer: "Results", quote: "Evaluated on 100 samples in 10s with 16 MB cache." },
  ];
  // "10" must not match "100" or "10s" inside "10 samples".
  assert.equal(findEvidenceForNumber("10", ev), null);
  assert.ok(findEvidenceForNumber("100", ev));
  assert.ok(findEvidenceForNumber("16 MB", ev));

  const segs = segmentVerifiedNumbers("We keep $\\alpha = 100$ and 10 samples at 16 MB.", ev);
  assert.deepEqual(
    segs.filter((s) => s.evidence).map((s) => s.text),
    ["16 MB"],
  );
  assert.ok(segs.some((s) => !s.evidence && s.text.includes("$\\alpha = 100$")));

  const range = findEvidenceHighlightRange("Evaluated on 100 samples in 10s.", "100");
  assert.deepEqual(range, { start: 13, end: 16 });
  assert.equal(findEvidenceHighlightRange("Evaluated on 100 samples.", "10"), null);

  assert.equal(
    findMatchingSectionId("Section 4", [
      { id: "sec-1", heading: "Introduction" },
      { id: "sec-4", heading: "Results" },
    ]),
    "sec-4",
  );
  assert.equal(
    findMatchingSectionId("Results", [
      { id: "sec-1", heading: "Introduction" },
      { id: "sec-4", heading: "Results" },
    ]),
    "sec-4",
  );
});
