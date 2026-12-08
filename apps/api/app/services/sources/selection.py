"""Choose which harvested papers get an (LLM-costly) card in this run."""
from collections import defaultdict

from app.services.arxiv_harvester import HarvestedPaper


def select_for_cards(
    records: list[HarvestedPaper], limit: int, scores: dict[str, float] | None = None
) -> list[HarvestedPaper]:
    """Community-trending papers first (by upvotes), then round-robin across primary
    categories so one busy category cannot crowd out the rest. Within a category, papers go
    by admission score when ``scores`` is given, else newest first."""
    if limit <= 0:
        return []
    trending = sorted((r for r in records if r.upvotes > 0), key=lambda r: -r.upvotes)
    picked = trending[:limit]
    taken = {r.arxiv_id for r in picked}

    buckets: dict[str, list[HarvestedPaper]] = defaultdict(list)
    order = (
        (lambda r: (scores.get(r.arxiv_id, 0.0), r.published_at))
        if scores
        else (lambda r: r.published_at)
    )
    for r in sorted(records, key=order, reverse=True):
        if r.arxiv_id not in taken:
            buckets[r.categories[0] if r.categories else "other"].append(r)

    queues = [buckets[k] for k in sorted(buckets)]
    while len(picked) < limit and any(queues):
        for q in queues:
            if q and len(picked) < limit:
                picked.append(q.pop(0))
    return picked
