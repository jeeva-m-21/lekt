"""Offline grounding eval: re-verify every stored card against its own stored full text.

    python -m app.services.grounding_eval            # human summary
    python -m app.services.grounding_eval --json     # machine-readable (CI / README numbers)

Re-running the verifier (instead of trusting the stored status) means the numbers stay honest
when the verifier or threshold changes.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

from app.schemas import PaperCardContent
from app.services.grounding_verifier import verify_card


@dataclass
class EvalSummary:
    cards: int = 0
    with_full_text: int = 0
    with_citations: int = 0
    passed: int = 0
    checked_claims: int = 0
    ungrounded_claims: int = 0
    mean_attempts: float = 0.0
    by_model: dict[str, dict[str, int]] = field(default_factory=dict)

    @property
    def pass_rate(self) -> float:
        return self.passed / self.with_full_text if self.with_full_text else 0.0

    @property
    def claim_faithfulness(self) -> float:
        if not self.checked_claims:
            return 0.0
        return 1.0 - self.ungrounded_claims / self.checked_claims


def sections_from_full_document(full_document: dict[str, Any]) -> list[dict[str, str]]:
    out = [
        {
            "id": "abstract",
            "heading": "Abstract",
            "text": str(full_document.get("abstract_original") or ""),
        }
    ]
    for sec in full_document.get("sections") or []:
        text = " ".join(
            str(b.get("text", ""))
            for b in sec.get("original_blocks") or []
            if isinstance(b, dict) and b.get("type") == "paragraph"
        )
        out.append({"id": str(sec.get("id", "")), "heading": str(sec.get("heading", "")), "text": text})
    return out


def _has_citations(card: dict[str, Any]) -> bool:
    return any(
        (card.get(k) or {}).get("citations")
        for k in ("hook", "problem", "method", "results", "limitations")
    )


def summarize(rows: list[dict[str, Any]]) -> EvalSummary:
    """rows: dicts with hook/problem/method/results/limitations/audio_script/model_version/full_document."""
    s = EvalSummary()
    attempts: list[int] = []
    for row in rows:
        s.cards += 1
        model = str(row.get("model_version") or "unknown")
        bucket = s.by_model.setdefault(model, {"cards": 0, "passed": 0})
        bucket["cards"] += 1
        doc = row.get("full_document")
        if not doc:
            continue
        s.with_full_text += 1
        if _has_citations(row):
            s.with_citations += 1
        content = PaperCardContent.model_validate(
            {
                **{k: row[k] for k in ("hook", "problem", "method", "results", "limitations")},
                "audio_script": row.get("audio_script") or "",
                "id": uuid.uuid4(),
                "paper_id": uuid.uuid4(),
                "verification_status": "verified",
            }
        )
        result = verify_card(content, sections_from_full_document(doc))
        uncited = 0 if _has_citations(row) else sum(
            len((row.get(k) or {}).get("bullets") or [])
            for k in ("problem", "method", "results", "limitations")
        )
        checked = result.checked_claims + uncited
        ungrounded = len(result.ungrounded_claims) + uncited
        s.checked_claims += checked
        s.ungrounded_claims += ungrounded
        if ungrounded == 0:
            s.passed += 1
            bucket["passed"] += 1
        grounding = doc.get("grounding") or {}
        if isinstance(grounding.get("attempts"), int):
            attempts.append(grounding["attempts"])
    s.mean_attempts = sum(attempts) / len(attempts) if attempts else 0.0
    return s


def _eval_select_stmt(*, since_hours: int | None = None):
    """Select only the columns needed for grounding verification (skip audio_script, figures)."""
    from sqlalchemy import select

    from app.models import PaperCard

    stmt = select(
        PaperCard.hook,
        PaperCard.problem,
        PaperCard.method,
        PaperCard.results,
        PaperCard.limitations,
        PaperCard.model_version,
        PaperCard.full_document,
    )
    if since_hours is not None and since_hours > 0:
        cutoff = datetime.now(timezone.utc) - timedelta(hours=since_hours)
        stmt = stmt.where(PaperCard.generated_at >= cutoff)
    return stmt


async def _load_rows(*, since_hours: int | None = None) -> list[dict[str, Any]]:
    from app.database import async_session_factory

    async with async_session_factory() as db:
        rows = (await db.execute(_eval_select_stmt(since_hours=since_hours))).mappings().all()
        return [
            {
                "hook": r["hook"],
                "problem": r["problem"],
                "method": r["method"],
                "results": r["results"],
                "limitations": r["limitations"],
                "audio_script": "",
                "model_version": r["model_version"],
                "full_document": r["full_document"],
            }
            for r in rows
        ]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true")
    parser.add_argument(
        "--since-hours",
        type=int,
        default=None,
        help="Only evaluate cards generated/updated within the last N hours (saves DB egress).",
    )
    args = parser.parse_args()
    s = summarize(asyncio.run(_load_rows(since_hours=args.since_hours)))
    if args.json:
        print(json.dumps({**asdict(s), "pass_rate": s.pass_rate, "claim_faithfulness": s.claim_faithfulness}, indent=2))
        return
    print(f"cards                 {s.cards}")
    print(f"with full text        {s.with_full_text}")
    print(f"with citations        {s.with_citations}")
    print(f"card pass rate        {s.pass_rate:.1%}  (every quote + number grounded)")
    print(f"claim faithfulness    {s.claim_faithfulness:.1%}  ({s.checked_claims - s.ungrounded_claims}/{s.checked_claims} claims)")
    print(f"mean LLM attempts     {s.mean_attempts:.2f}")
    for model, b in sorted(s.by_model.items()):
        print(f"  {model:<40} {b['passed']}/{b['cards']} passed")


if __name__ == "__main__":
    main()
