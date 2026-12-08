"""Admission gate: decide BEFORE storing which harvested papers deserve a place in Lekt.

    score = 0.5 * significance + 0.5 * interest          (both in [0, 1])
    admit  if interest > 0, significance >= MIN_SIGNIFICANCE and score >= threshold,
    or     if the community signal alone is viral (a huge HF/HN trend beats our topic scope);
    defer  if interesting but significance is unknown (OpenAlex hasn't indexed it, no upvotes):
           the paper waits in ``pending_papers`` and is re-scored on later runs (sources/pending.py).

significance  max(community, track record). community = upvotes/points on a log scale; track record
              = OpenAlex max author h-index (75%) + citations (25%). Papers OpenAlex hasn't indexed
              yet (it lags a few days) get UNINDEXED_PRIOR instead of being called weak.
interest      max(category affinity, focus-query match). Affinity = configured scope at 0.5, raised
              by what readers actually save/like/expand; focus queries match on their terms.
"""
from __future__ import annotations

import math
import re
from collections import defaultdict
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta, timezone

from app.services.arxiv_harvester import HarvestedPaper
from app.services.sources.openalex import OpenAlexSignal, fetch_openalex_signals

SCOPE_WEIGHT = 0.5
UNINDEXED_PRIOR = 0.3
VIRAL_COMMUNITY = 0.8  # ~40 upvotes/points
MIN_SIGNIFICANCE = 0.35  # interest alone never admits a paper
_COMMUNITY_SCALE = math.log1p(100)
_H_SCALE = math.log1p(50)
_CITE_SCALE = math.log1p(50)
_STOPWORDS = {"the", "and", "for", "with", "from", "into", "via", "using", "towards", "toward", "of", "on", "in"}
_WORD_RE = re.compile(r"[a-z0-9][a-z0-9\-]+")


@dataclass
class InterestProfile:
    category_weights: dict[str, float] = field(default_factory=dict)
    focus_terms: list[list[str]] = field(default_factory=list)


@dataclass(frozen=True)
class Decision:
    arxiv_id: str
    outcome: str  # "admit" | "defer" | "reject"
    score: float
    significance: float
    interest: float
    reason: str

    @property
    def admitted(self) -> bool:
        return self.outcome == "admit"


@dataclass
class AdmissionResult:
    admitted: list[HarvestedPaper]  # every source record of admitted papers (for the merge-upsert)
    deferred: list[HarvestedPaper]  # one merged record per deferred paper (for pending_papers)
    decisions: list[Decision]


def _terms(text: str) -> list[str]:
    return [w for w in _WORD_RE.findall(text.lower()) if len(w) >= 3 and w not in _STOPWORDS]


def build_interest_profile(
    scope: list[str],
    events: list[tuple[list[str], float]],
    focus_queries: list[str],
) -> InterestProfile:
    """events: (paper categories, interaction weight) — negative weights (skips) only subtract."""
    learned: dict[str, float] = defaultdict(float)
    for cats, weight in events:
        for c in cats:
            learned[c] += weight
    positive = {c: w for c, w in learned.items() if w > 0}
    top = max(positive.values(), default=0.0)
    weights = {c: SCOPE_WEIGHT for c in scope}
    for c, w in positive.items():
        weights[c] = max(weights.get(c, 0.0), w / top)
    terms = [t for t in (_terms(q) for q in focus_queries) if t]
    return InterestProfile(category_weights=weights, focus_terms=terms)


def interest_score(record: HarvestedPaper, profile: InterestProfile) -> float:
    category = max((profile.category_weights.get(c, 0.0) for c in record.categories), default=0.0)
    text_terms = set(_terms(f"{record.title} {record.abstract}"))
    focus = 0.0
    for terms in profile.focus_terms:
        hit = sum(t in text_terms for t in terms) / len(terms)
        focus = max(focus, 1.0 if hit == 1.0 else 0.8 * hit if hit >= 0.5 else 0.0)
    return max(category, focus)


def community_score(record: HarvestedPaper) -> float:
    return min(1.0, math.log1p(max(record.upvotes, 0)) / _COMMUNITY_SCALE)


def significance_score(record: HarvestedPaper, signal: OpenAlexSignal | None) -> float:
    if signal is None or signal.max_author_h is None:
        track = UNINDEXED_PRIOR
        if signal is not None:  # indexed, author stats unavailable: citations can still lift it
            track = max(track, min(1.0, math.log1p(signal.cited_by_count) / _CITE_SCALE))
    else:
        authors = min(1.0, math.log1p(signal.max_author_h) / _H_SCALE)
        cites = min(1.0, math.log1p(signal.cited_by_count) / _CITE_SCALE)
        track = 0.75 * authors + 0.25 * cites
    return max(community_score(record), track)


def decide(
    records: list[HarvestedPaper],
    signals: dict[str, OpenAlexSignal],
    profile: InterestProfile,
    threshold: float,
) -> list[Decision]:
    out: list[Decision] = []
    for r in records:
        signal = signals.get(r.arxiv_id)
        sig = significance_score(r, signal)
        intr = interest_score(r, profile)
        score = round(min(1.0, 0.5 * sig + 0.5 * intr), 4)
        community = community_score(r)
        known = signal is not None or r.upvotes > 0
        if community >= VIRAL_COMMUNITY and intr == 0.0:
            outcome, reason = "admit", f"community trend ({r.upvotes} upvotes) overrides topic scope"
        elif intr == 0.0:
            outcome, reason = "reject", f"off-scope: no reader interest in {', '.join(r.categories[:2]) or 'uncategorised'}"
        elif not known:
            outcome, reason = "defer", f"interest {intr:.2f}; awaiting OpenAlex index for significance"
        elif sig < MIN_SIGNIFICANCE:
            outcome, reason = "reject", f"low significance {sig:.2f} (interest {intr:.2f})"
        elif score >= threshold:
            outcome, reason = "admit", f"score {score:.2f} (significance {sig:.2f}, interest {intr:.2f})"
        else:
            outcome, reason = "reject", f"below {threshold:.2f}: significance {sig:.2f}, interest {intr:.2f}"
        out.append(Decision(r.arxiv_id, outcome, score, round(sig, 4), round(intr, 4), reason))
    return out


def _merge_by_id(records: list[HarvestedPaper]) -> dict[str, HarvestedPaper]:
    """One representative per arXiv ID for scoring: max upvotes, first non-empty categories."""
    merged: dict[str, HarvestedPaper] = {}
    for r in records:
        cur = merged.get(r.arxiv_id)
        if cur is None:
            merged[r.arxiv_id] = r
            continue
        if r.upvotes > cur.upvotes or (not cur.categories and r.categories):
            merged[r.arxiv_id] = replace(
                cur, upvotes=max(r.upvotes, cur.upvotes), categories=cur.categories or r.categories
            )
    return merged


async def admit_records(
    records: list[HarvestedPaper],
    profile: InterestProfile,
    threshold: float,
    lookup_cap: int = 1500,
    api_key: str | None = None,
    client=None,
) -> AdmissionResult:
    """Two stages: cheap local interest/community filter, then OpenAlex lookups for the survivors
    (capped, best first)."""
    merged = _merge_by_id(records)
    candidates = [
        r for r in merged.values() if interest_score(r, profile) > 0 or community_score(r) >= VIRAL_COMMUNITY
    ]
    candidates.sort(key=lambda r: (community_score(r), interest_score(r, profile)), reverse=True)
    signals = await fetch_openalex_signals(
        [r.arxiv_id for r in candidates[:lookup_cap]], client=client, api_key=api_key
    )
    decisions = decide(list(merged.values()), signals, profile, threshold)
    admitted_ids = {d.arxiv_id for d in decisions if d.outcome == "admit"}
    deferred_ids = [d.arxiv_id for d in decisions if d.outcome == "defer"]
    return AdmissionResult(
        admitted=[r for r in records if r.arxiv_id in admitted_ids],
        deferred=[merged[a] for a in deferred_ids],
        decisions=decisions,
    )


async def load_interest_profile(session, scope: list[str], days: int = 90) -> InterestProfile:
    """Aggregate every reader's recent interactions + active focus queries into one profile."""
    from sqlalchemy import select

    from app.models import FeedQuery, Paper, UserInteraction
    from app.services.taste_updater import compute_interaction_weight

    since = datetime.now(timezone.utc) - timedelta(days=days)
    rows = (
        await session.execute(
            select(Paper.categories, UserInteraction.interaction_type, UserInteraction.dwell_ms)
            .join(Paper, Paper.id == UserInteraction.paper_id)
            .where(UserInteraction.client_ts >= since)
        )
    ).all()
    events = [(list(cats or []), compute_interaction_weight(t, dwell)) for cats, t, dwell in rows]
    queries = (await session.scalars(select(FeedQuery.query_text).where(FeedQuery.is_active.is_(True)))).all()
    return build_interest_profile(scope=scope, events=events, focus_queries=list(queries))
