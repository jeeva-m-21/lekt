"""Pure helpers for stream feed filtering, relevance scoring, sorting, and pagination."""
from __future__ import annotations

import math
import re
from collections.abc import Sequence

from app.schemas import FeedItem, FeedQueryFilters, RankingMeta, StreamSort
from app.services.enrichment import compute_fallback_embedding
from app.services.ranking import cosine_similarity

ALLOWED_SOURCES: tuple[str, ...] = ("arxiv", "huggingface", "hackernews")
_ALLOWED_SOURCE_SET = frozenset(ALLOWED_SOURCES)
_WORD_RE = re.compile(r"[a-z0-9]+")

# "All Papers" relevance = a hot score: community signal on a log scale, minus a per-day age
# penalty. One day of age costs about as much as ~1.35x more upvotes, so fresh papers lead and a
# five-day-old trend no longer buries yesterday's papers. routers/feed.py mirrors it in SQL.
HOT_UPVOTE_WEIGHT = 0.35
HOT_CITATION_WEIGHT = 0.25
HOT_AGE_PENALTY_PER_DAY = 0.3
# Card quality, in days of freshness: a repaired card ranks like one a day older; an abstract-only
# card (deterministic `summary`, or an LLM card that never grounded) like one ten days older, so
# a week of failed cards no longer fills the first screen (16 of the first 47 on 2026-12-12).
HOT_STATUS_PENALTY_DAYS: dict[str, float] = {
    "repaired": 1.0,
    "summary": 10.0,
    "abstract_only_fallback": 10.0,
}


def hot_score(*, upvotes: int, citations: int, age_days: int, status: str | None = None) -> float:
    penalty_days = HOT_STATUS_PENALTY_DAYS.get(status or "", 0.0)
    return (
        math.log1p(max(upvotes, 0)) * HOT_UPVOTE_WEIGHT
        + math.log1p(max(citations, 0)) * HOT_CITATION_WEIGHT
        - (max(age_days, 0) + penalty_days) * HOT_AGE_PENALTY_PER_DAY
    )


def parse_sources_param(raw: str | None) -> list[str]:
    """Parse comma-separated source names into a deduplicated, normalized list."""
    seen: list[str] = []
    for part in (raw or "").split(","):
        token = part.strip().lower()
        if token in _ALLOWED_SOURCE_SET and token not in seen:
            seen.append(token)
    return seen


def _matches_query_terms(item: FeedItem, q: str) -> float:
    terms = set(_WORD_RE.findall(q.lower()))
    if not terms:
        return 1.0
    title_tokens = set(_WORD_RE.findall(item.paper.title.lower()))
    body_tokens = set(
        _WORD_RE.findall(
            f"{item.card.hook.text} {' '.join(item.paper.categories)} {' '.join(item.paper.sources)}".lower()
        )
    )
    score = 2.0 * len(terms & title_tokens) + len(terms & body_tokens)
    return float(score)


def filter_stream_items(
    items: Sequence[FeedItem],
    *,
    sources: Sequence[str] = (),
    q: str | None = None,
    filters: FeedQueryFilters | None = None,
) -> list[FeedItem]:
    """Filter feed items by source overlap, optional stream filters, and search query."""
    wanted_sources = {s.lower() for s in sources if s}
    search = (q or "").strip()
    out: list[FeedItem] = []
    for item in items:
        if wanted_sources and not (set(item.paper.sources) & wanted_sources):
            continue
        if filters is not None:
            if filters.categories and not (set(item.paper.categories) & set(filters.categories)):
                continue
            if filters.min_year is not None:
                try:
                    if int(item.paper.published_at[:4]) < filters.min_year:
                        continue
                except ValueError:
                    pass
        if search and _matches_query_terms(item, search) <= 0:
            continue
        out.append(item)
    return out


def score_stream_items(
    items: Sequence[FeedItem],
    *,
    query_title: str | None = None,
    query_text: str | None = None,
    query_vec: Sequence[float] | None = None,
    q: str | None = None,
) -> list[FeedItem]:
    """Assign deterministic relevance scores and reasons for mock/in-memory stream feeds."""
    combined_query = " ".join(part for part in (query_title, query_text) if part).strip()
    target_vec = (
        list(query_vec)
        if query_vec is not None
        else (compute_fallback_embedding(combined_query) if combined_query else None)
    )
    q_terms = set(_WORD_RE.findall(combined_query.lower()))

    scored: list[FeedItem] = []
    for item in items:
        doc_text = f"{item.paper.title} {item.card.hook.text} {' '.join(item.paper.categories)}"
        if target_vec is not None:
            p_vec = compute_fallback_embedding(doc_text)
            cos = max(0.0, (cosine_similarity(target_vec, p_vec) + 1.0) / 2.0)
            lex = (
                len(q_terms & set(_WORD_RE.findall(doc_text.lower()))) / len(q_terms)
                if q_terms
                else 0.0
            )
            score = round(0.75 * cos + 0.25 * lex, 4)
            reason = f"Matches '{query_title}'" if query_title else "Matches your stream"
        elif q and q.strip():
            score = round(_matches_query_terms(item, q), 4)
            reason = "Matches search"
        else:
            score = round(float(item.ranking_meta.score), 4)
            reason = item.ranking_meta.reason

        scored.append(
            item.model_copy(
                update={
                    "ranking_meta": RankingMeta(
                        score=score,
                        reason=reason,
                        is_exploration=False,
                    )
                }
            )
        )
    return scored


def sort_stream_items(
    items: Sequence[FeedItem],
    *,
    sort: StreamSort = "relevance",
) -> list[FeedItem]:
    """Sort feed items deterministically with stable ID tie-breaking."""
    if sort == "newest":
        return sorted(
            items,
            key=lambda i: (i.paper.published_at[:10], str(i.paper.id)),
            reverse=True,
        )
    if sort == "trending":
        return sorted(
            items,
            key=lambda i: (i.paper.upvotes, i.paper.published_at[:10], str(i.paper.id)),
            reverse=True,
        )
    if sort == "cited":
        return sorted(
            items,
            key=lambda i: (
                i.paper.citation_count,
                i.paper.influential_citation_count,
                i.paper.published_at[:10],
                str(i.paper.id),
            ),
            reverse=True,
        )
    return sorted(
        items,
        key=lambda i: (float(i.ranking_meta.score), i.paper.published_at[:10], str(i.paper.id)),
        reverse=True,
    )


def paginate_stream_items(
    items: Sequence[FeedItem],
    *,
    cursor: str | None = None,
    limit: int = 15,
) -> tuple[list[FeedItem], str | None, int]:
    """Slice sorted items by offset cursor and return (items, next_cursor, total)."""
    total = len(items)
    try:
        offset = max(0, int(cursor)) if cursor is not None else 0
    except ValueError:
        offset = 0
    sliced = list(items[offset : offset + limit])
    next_offset = offset + len(sliced)
    next_cursor = str(next_offset) if next_offset < total else None
    return sliced, next_cursor, total
