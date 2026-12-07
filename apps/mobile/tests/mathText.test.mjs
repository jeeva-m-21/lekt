import test from "node:test";
import assert from "node:assert/strict";
import { formatInlineMath } from "../src/lib/mathText.ts";

const cases = [
  ["plain text stays", "plain text stays"],
  ["the chain $\\quantity{Y_t}$ mixes", "the chain (Yₜ) mixes"],
  ["$\\varrho\\in[0,1)$", "ρ ∈ [0,1)"],
  ["$d_{\\mathcal{Y}}$", "d_Y"],
  ["$P^{n}$ step", "Pⁿ step"],
  ["$x^2 + y_{ij}$", "x² + yᵢⱼ"],
  ["$C_{\\text{A\\ref{assu markov chain}}}$", "C_A"],
  ["$\\norm{w_t - w^*}$", "‖wₜ − w*‖"],
  ["$\\abs{x}$ and $\\hat{\\theta}$", "|x| and θ̂"],
  ["$\\frac{1}{2}$", "1/2"],
  ["$\\mathbb{R}^d$", "ℝᵈ"],
  ["$O(\\sqrt{T}\\log T)$", "O(√T log T)"],
  ["$\\left( a \\right)$", "( a )"],
  ["cost \\$5", "cost $5"],
  ["$\\mathbb{E}\\quantity[H(Y_t)]$", "𝔼[H(Yₜ)]"],
  ["$\\qty(a+b)$", "(a+b)"],
];

for (const [input, want] of cases) {
  test(`formatInlineMath: ${input}`, () => {
    assert.equal(formatInlineMath(input), want);
  });
}
