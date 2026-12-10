import test from "node:test";
import assert from "node:assert/strict";
import { freshDecision } from "../src/lib/feedSwap.ts";

const it = (id) => ({ paper: { id } });

test("no cached list on screen: just show the fresh page", () => {
  assert.deepEqual(freshDecision([], [it("a"), it("b")]), { action: "replace", newCount: 2 });
});

test("same top papers in the same order: swap silently (nothing visible moves)", () => {
  const shown = [it("a"), it("b"), it("c")];
  assert.deepEqual(freshDecision(shown, [it("a"), it("b"), it("c"), it("d")]).action, "replace");
});

test("different order or new papers: hold the fresh page, never reshuffle under the reader", () => {
  const shown = [it("a"), it("b"), it("c")];
  assert.deepEqual(freshDecision(shown, [it("n"), it("a"), it("b")]), { action: "hold", newCount: 1 });
  assert.deepEqual(freshDecision(shown, [it("b"), it("a"), it("c")]), { action: "hold", newCount: 0 });
});
