"""Offline LLM eval: run the real card pipeline on a fixed paper set and measure faithfulness.

    python -m app.services.llm_eval --build-dataset 20              # snapshot papers from the live API
    python -m app.services.llm_eval                                 # run (needs FIREWORKS_API_KEY)

For every paper it fetches the full text, runs the validate → verify → re-prompt loop with a trace
of every attempt, and reports two columns:

* **First attempt** — what a plain "prompt the LLM once" pipeline would ship.
* **With grounding gate** — what Lekt ships after verification and up to two repair prompts.

Metrics
* card pass rate        every quote fuzzy-matches its cited section and every number is in cited text
* claim faithfulness    share of checked claims (quotes + numbers) that are grounded
* unsupported numbers   numbers on the card that appear NOWHERE in the paper — independent of the
                        model's own citations, so it also catches a model citing the wrong section
* schema-valid JSON     first reply parses into the card schema
"""

from __future__ import annotations

import argparse
import asyncio
import json
import statistics
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from app.config import settings
from app.services import full_paper_pipeline as fpp
from app.services.grounding_verifier import extract_numeric_tokens
from app.services.paper_parser import ParsedPaperDocument, fetch_and_parse_paper
from app.services.readability import _sentences, _words, card_fields, flesch_reading_ease, readability_issues

EVAL_DIR = Path(__file__).resolve().parents[2] / "evals"
DEFAULT_DATASET = EVAL_DIR / "dataset.json"
DEFAULT_OUT = EVAL_DIR / "results" / "latest.json"
DEFAULT_MARKDOWN = EVAL_DIR / "RESULTS.md"


# --- independent number check ---------------------------------------------------------------------

def _paper_text(doc: ParsedPaperDocument) -> str:
    parts = [doc.abstract_original]
    for sec in doc.sections:  # headings excluded: "2 Method" must not vouch for a claimed "2"
        parts.extend(str(b.get("text", "")) for b in sec.original_blocks if isinstance(b, dict))
    parts.extend(f.caption or "" for f in doc.figures)
    return " ".join(parts)


def _card_number_tokens(card: dict[str, Any]) -> list[str]:
    texts = [str((card.get("hook") or {}).get("text", ""))]
    for b in (card.get("results") or {}).get("bullets") or []:
        texts.append(f"{b.get('lead', '')} {b.get('text', '')}")
    texts.append(str(card.get("audio_script") or ""))
    return [t for text in texts for t in extract_numeric_tokens(text)]


def unsupported_numbers(card: dict[str, Any], doc: ParsedPaperDocument) -> list[str]:
    """Numbers on the card that occur nowhere in the paper (abstract, sections, captions)."""
    text = _paper_text(doc)
    source = set(extract_numeric_tokens(text))
    lower = text.lower()
    return [
        t for t in _card_number_tokens(card)
        if t not in source and not (t.endswith("%") and f"{t[:-1]} percent" in lower)
        and not (t.endswith("%") and t[:-1] in source)
    ]


# --- running --------------------------------------------------------------------------------------

def _attempt_summary(entry: dict[str, Any], doc: ParsedPaperDocument) -> dict[str, Any]:
    card = entry.get("card")
    out = {k: entry[k] for k in ("outcome", "checked", "ungrounded")}
    if card is None:
        return {**out, "numbers": 0, "unsupported_numbers": 0, "error": entry.get("error")}
    bad = unsupported_numbers(card, doc)
    prose = " ".join(t for f, t in card_fields(card) if f != "audio_script")
    sents = _sentences(prose)
    issues = readability_issues(card)
    return {**out, "numbers": len(_card_number_tokens(card)), "unsupported_numbers": len(bad),
            "unsupported": bad[:10], "hook": card["hook"]["text"],
            "readability_issues": len(issues), "readability": issues[:8],
            "flesch": round(flesch_reading_ease(prose), 1),
            "words_per_sentence": round(len(_words(prose)) / len(sents), 1) if sents else 0.0}


async def evaluate_paper(paper: dict[str, str]) -> dict[str, Any]:
    arxiv_id = paper["arxiv_id"]
    started = time.perf_counter()
    try:
        doc = await fetch_and_parse_paper(arxiv_id)
    except Exception as exc:  # noqa: BLE001
        return {"arxiv_id": arxiv_id, "status": "no_full_text", "error": type(exc).__name__}
    if not doc or not doc.sections:
        return {"arxiv_id": arxiv_id, "status": "no_full_text"}
    if not doc.abstract_original:
        doc.abstract_original = paper.get("abstract", "")

    trace: list[dict[str, Any]] = []
    try:
        await fpp.generate_grounded_overlay(paper.get("title", ""), doc, trace=trace)
    except Exception as exc:  # noqa: BLE001 — network/LLM errors are reported, not fatal
        return {"arxiv_id": arxiv_id, "status": "error", "error": f"{type(exc).__name__}: {exc}"[:200]}
    if not trace:
        return {"arxiv_id": arxiv_id, "status": "error", "error": "no attempts"}

    parsed = [t for t in trace if t["card"] is not None]
    grounded = next((t for t in parsed if t["outcome"] == "grounded"), None)
    final_entry = grounded or (min(parsed, key=lambda t: t["ungrounded"]) if parsed else trace[-1])
    if grounded is not None:
        final_status = "verified" if grounded["attempt"] == 1 else "repaired"
    else:
        final_status = "flagged"
    return {
        "arxiv_id": arxiv_id,
        "title": paper.get("title", ""),
        "status": "ok",
        "source": doc.source,
        "sections": len(doc.sections),
        "attempts": len(trace),
        "first": _attempt_summary(trace[0], doc),
        "final": _attempt_summary(final_entry, doc),
        "final_status": final_status,
        "seconds": round(time.perf_counter() - started, 2),
        "attempt_seconds": [round(t["seconds"], 2) for t in trace],
    }


async def run_eval(papers: list[dict[str, str]], concurrency: int = 3) -> list[dict[str, Any]]:
    sem = asyncio.Semaphore(concurrency)

    async def one(p: dict[str, str]) -> dict[str, Any]:
        async with sem:
            rec = await evaluate_paper(p)
            print(f"  {rec['arxiv_id']:<12} {rec.get('final_status', rec['status']):<9} "
                  f"attempts={rec.get('attempts', '-')} {rec.get('seconds', '')}s", flush=True)
            return rec

    return list(await asyncio.gather(*(one(p) for p in papers)))


# --- summary --------------------------------------------------------------------------------------

def _rate(num: int | float, den: int | float) -> float:
    return num / den if den else 0.0


NO_CARD = ("schema_error", "response_error")


def _side(entries: list[dict[str, Any]], n: int) -> dict[str, Any]:
    parsed = [e for e in entries if e["outcome"] not in NO_CARD]
    checked = sum(e["checked"] for e in parsed)
    return {
        "schema_valid_rate": _rate(len(parsed), n),
        "card_pass_rate": _rate(sum(e["outcome"] == "grounded" for e in entries), n),
        "claim_faithfulness": 1 - _rate(sum(e["ungrounded"] for e in parsed), checked) if checked else 0.0,
        "checked_claims": checked,
        "numbers": sum(e["numbers"] for e in parsed),
        "unsupported_number_rate": _rate(sum(e["unsupported_numbers"] for e in parsed),
                                         sum(e["numbers"] for e in parsed)),
        "readable_rate": _rate(sum(e.get("readability_issues", 1) == 0 for e in parsed), n),
        "flesch": statistics.mean(e.get("flesch", 0.0) for e in parsed) if parsed else 0.0,
        "words_per_sentence": statistics.mean(e.get("words_per_sentence", 0.0) for e in parsed) if parsed else 0.0,
    }


def _percentile(values: list[float], q: float) -> float:
    if not values:
        return 0.0
    if len(values) == 1:
        return values[0]
    return statistics.quantiles(values, n=100, method="inclusive")[int(q) - 1]


def summarize(records: list[dict[str, Any]]) -> dict[str, Any]:
    ok = [r for r in records if r.get("status") == "ok"]
    n = len(ok)
    with_gate = _side([r["final"] for r in ok], n)
    with_gate.update(
        verified_first_try=sum(r["final_status"] == "verified" for r in ok),
        repaired=sum(r["final_status"] == "repaired" for r in ok),
        flagged=sum(r["final_status"] == "flagged" for r in ok),
    )
    secs = [float(r["seconds"]) for r in ok]
    return {
        "papers": len(records),
        "evaluated": n,
        "no_full_text": sum(r.get("status") == "no_full_text" for r in records),
        "errors": sum(r.get("status") == "error" for r in records),
        "first_attempt": _side([r["first"] for r in ok], n),
        "with_gate": with_gate,
        "mean_attempts": statistics.mean(r["attempts"] for r in ok) if ok else 0.0,
        "latency_p50_s": statistics.median(secs) if secs else 0.0,
        "latency_p95_s": _percentile(secs, 95),
        "sources": {s: sum(r["source"] == s for r in ok) for s in sorted({r["source"] for r in ok})},
    }


def to_markdown(s: dict[str, Any], *, model: str, date: str | None = None) -> str:
    f, g = s["first_attempt"], s["with_gate"]
    pct = lambda x: f"{x:.0%}"  # noqa: E731
    lines = [
        f"**{s['evaluated']} papers** evaluated (of {s['papers']}; {s['no_full_text']} without full "
        f"text, {s['errors']} errors) · model `{model}` · verifier `fuzzy-quote+numeric-v1`"
        + (f" · {date}" if date else ""),
        "",
        "| Metric | First attempt | With grounding gate |",
        "| :-- | --: | --: |",
        f"| Card pass rate (every quote + number grounded) | {pct(f['card_pass_rate'])} | **{pct(g['card_pass_rate'])}** |",
        f"| Claim faithfulness ({g['checked_claims']} claims) | {pct(f['claim_faithfulness'])} | **{pct(g['claim_faithfulness'])}** |",
        f"| Numbers not found anywhere in the paper | {pct(f['unsupported_number_rate'])} | **{pct(g['unsupported_number_rate'])}** |",
        f"| Schema-valid JSON | {pct(f['schema_valid_rate'])} | — |",
        f"| Readable (no lint issues: full-sentence hook, ≤32-word sentences, acronyms defined, no math in prose) | {pct(f['readable_rate'])} | **{pct(g['readable_rate'])}** |",
        f"| Flesch reading ease (higher = easier; 30–50 ≈ academic, 60+ ≈ plain English) | {f['flesch']:.0f} | **{g['flesch']:.0f}** |",
        f"| Words per sentence | {f['words_per_sentence']:.1f} | **{g['words_per_sentence']:.1f}** |",
        "",
        f"Outcomes with the gate: **{g['verified_first_try']} verified** first try, "
        f"**{g['repaired']} repaired** by a re-prompt, **{g['flagged']} flagged** (shown with a warning, "
        f"never labelled verified). Mean {s['mean_attempts']:.2f} LLM calls per paper; "
        f"latency p50 {s['latency_p50_s']:.0f}s, p95 {s['latency_p95_s']:.0f}s per paper "
        f"(full-text fetch + all attempts).",
    ]
    return "\n".join(lines) + "\n"


# --- dataset --------------------------------------------------------------------------------------

async def build_dataset(n: int, api: str = "https://lekt.onrender.com") -> list[dict[str, str]]:
    import httpx

    async with httpx.AsyncClient(timeout=90) as client:
        resp = await client.get(f"{api}/v1/feed", params={"limit": 50})
        resp.raise_for_status()
    papers = [
        {"arxiv_id": it["paper"]["arxiv_id"], "title": it["paper"]["title"],
         "abstract": it["paper"].get("abstract") or ""}
        for it in resp.json()["items"] if it["paper"].get("arxiv_id")
    ]
    return sorted(papers, key=lambda p: p["arxiv_id"], reverse=True)[:n]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dataset", type=Path, default=DEFAULT_DATASET)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--markdown", type=Path, default=DEFAULT_MARKDOWN)
    parser.add_argument("--build-dataset", type=int, metavar="N")
    parser.add_argument("--concurrency", type=int, default=3)
    parser.add_argument("--prompt", choices=["v1", "v2"], help="system prompt version (default: settings)")
    args = parser.parse_args()

    if args.build_dataset:
        papers = asyncio.run(build_dataset(args.build_dataset))
        args.dataset.parent.mkdir(parents=True, exist_ok=True)
        args.dataset.write_text(json.dumps(papers, indent=2, ensure_ascii=False) + "\n")
        print(f"wrote {len(papers)} papers to {args.dataset}")
        return

    if not settings.fireworks_api_key:
        raise SystemExit("FIREWORKS_API_KEY is not set")
    if args.prompt:
        settings.fireworks_prompt_version = args.prompt
    papers = json.loads(args.dataset.read_text())
    print(f"evaluating {len(papers)} papers with {settings.fireworks_llm_model}")
    records = asyncio.run(run_eval(papers, args.concurrency))
    summary = summarize(records)
    date = datetime.now(UTC).strftime("%Y-%m-%d")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps({"date": date, "model": settings.fireworks_llm_model,
                                    "prompt": settings.fireworks_prompt_version,
                                    "reasoning_effort": settings.fireworks_reasoning_effort,
                                    "summary": summary, "papers": records}, indent=2, ensure_ascii=False) + "\n")
    md = to_markdown(summary, model=f"{settings.fireworks_llm_model}, prompt {settings.fireworks_prompt_version}", date=date)
    args.markdown.write_text("# LLM eval results\n\nGenerated by `python -m app.services.llm_eval`.\n\n" + md)
    print(md)


if __name__ == "__main__":
    main()
