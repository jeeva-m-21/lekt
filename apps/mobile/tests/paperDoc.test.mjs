import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parsePaperDoc, glossarySegments } from "../src/lib/paperDoc.ts";

const real = JSON.parse(fs.readFileSync(new URL("./fixtures/full_document.json", import.meta.url), "utf8"));

test("parses the API's full_document shape (heading/original_blocks/compact_*)", () => {
  const doc = parsePaperDoc(real);
  assert.ok(doc);
  assert.equal(doc.sections.length, 3);
  const s = doc.sections[1];
  assert.equal(s.heading, "Main Results");
  assert.equal(s.number, "2");
  assert.ok(s.compactLead.length > 0);
  assert.ok(s.compactBullets.length > 0 && s.compactBullets[0].lead);
  assert.ok(s.blocks.length > 0 && s.blocks[0].type === "paragraph");
  assert.ok(doc.glossary.length > 0 && doc.glossary[0].term);
  assert.ok(doc.recall?.prompt);
});

test("resolves figure blocks and compact figure ids to figure objects", () => {
  const doc = parsePaperDoc({
    figures: [{ id: "f1", url: "https://x/y.png", caption: "Arch", llm_reason: "shows it" }],
    sections: [
      {
        id: "s1",
        heading: "Method",
        compact_figure_ids: ["f1", "missing"],
        original_blocks: [
          { type: "figure", figureId: "f1" },
          { type: "figure", figureId: "missing" },
          { type: "equation", latex: "a=b" },
        ],
      },
    ],
  });
  const s = doc.sections[0];
  assert.deepEqual(s.compactFigures.map((f) => f.id), ["f1"]);
  assert.equal(s.compactFigures[0].reason, "shows it");
  assert.deepEqual(s.blocks.map((b) => b.type), ["figure", "equation"]);
});

test("accepts the legacy mobile shape and rejects junk", () => {
  const legacy = parsePaperDoc({
    sections: [{ title: "Intro", compact_summary: "Short.", blocks: [{ type: "paragraph", text: "Hi" }] }],
  });
  assert.equal(legacy.sections[0].heading, "Intro");
  assert.equal(legacy.sections[0].compactLead, "Short.");
  assert.equal(parsePaperDoc(null), null);
  assert.equal(parsePaperDoc({ sections: [] }), null);
  assert.equal(parsePaperDoc({ sections: [{ heading: "Empty" }] }), null);
});

test("glossarySegments marks only the first use of each term, case-insensitively", () => {
  const used = new Set();
  const terms = [{ term: "Markovian noise", definition: "d" }, { term: "SA", definition: "d2" }];
  const a = glossarySegments("Under markovian noise, SA converges. Markovian noise again.", terms, used);
  assert.deepEqual(
    a.filter((x) => x.term).map((x) => x.text),
    ["markovian noise", "SA"]
  );
  assert.equal(a.map((x) => x.text).join(""), "Under markovian noise, SA converges. Markovian noise again.");
  const b = glossarySegments("SA is everywhere", terms, used);
  assert.equal(b.filter((x) => x.term).length, 0);
});

test("glossary terms with a parenthetical acronym match either form, not inside words", () => {
  const terms = [{ term: "Stochastic approximation (SA)", definition: "d" }];
  const segs = glossarySegments("We study stochastic approximation here; SAMPLE is not it.", terms, new Set());
  assert.deepEqual(segs.filter((s) => s.term).map((s) => s.text), ["stochastic approximation"]);
});
