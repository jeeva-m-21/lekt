from collections.abc import Sequence
from uuid import UUID

from app.services.enrichment import normalize_vector

INTERACTION_WEIGHTS: dict[str, float] = {
    "save": 1.0,
    "bookmark": 0.80,
    "like": 0.60,
    "expand": 0.35,
    "skip": -0.30,
    "unlike": 0.0,
    "unbookmark": 0.0,
    "unsave": 0.0,
}

_memory_user_taste: dict[UUID, list[float]] = {}
_memory_query_taste: dict[UUID, list[float]] = {}


def reset_memory_taste_store() -> None:
    """Clear in-memory user and query taste vectors (primarily for tests)."""
    _memory_user_taste.clear()
    _memory_query_taste.clear()


def get_memory_user_taste(user_id: UUID) -> list[float] | None:
    """Return the in-memory global taste vector for a user, if any."""
    return _memory_user_taste.get(user_id)


def get_memory_query_taste(query_id: UUID) -> list[float] | None:
    """Return the in-memory taste vector for a feed query, if any."""
    return _memory_query_taste.get(query_id)


def compute_interaction_weight(
    interaction_type: str,
    dwell_ms: int | None = None,
) -> float:
    """Return the behavioral signal weight for an interaction type."""
    if interaction_type == "dwell":
        if dwell_ms is None or dwell_ms < 4000:
            return 0.0
        return 0.25 * min(1.0, (dwell_ms - 4000) / 26000.0)
    return INTERACTION_WEIGHTS.get(interaction_type, 0.0)


def update_taste_vector(
    taste_vec: Sequence[float] | None,
    paper_vec: Sequence[float] | None,
    interaction_type: str,
    dwell_ms: int | None = None,
    eta: float = 0.08,
) -> list[float] | None:
    """Update a unit-normalized taste vector with a weighted paper embedding."""
    if not paper_vec:
        return list(taste_vec) if taste_vec is not None else None

    weight = compute_interaction_weight(interaction_type, dwell_ms=dwell_ms)
    if weight == 0.0:
        return normalize_vector(taste_vec) if taste_vec is not None else None

    if taste_vec is None:
        if weight < 0:
            return normalize_vector([weight * float(p) for p in paper_vec])
        return normalize_vector(paper_vec)

    if len(taste_vec) != len(paper_vec):
        raise ValueError(
            f"Vector dimension mismatch: taste={len(taste_vec)}, paper={len(paper_vec)}"
        )

    step = eta * weight
    updated = [float(t) + step * float(p) for t, p in zip(taste_vec, paper_vec)]
    return normalize_vector(updated)


def apply_interaction_to_memory_taste(
    user_id: UUID,
    paper_vec: Sequence[float] | None,
    interaction_type: str,
    dwell_ms: int | None = None,
    query_id: UUID | None = None,
    eta: float = 0.08,
) -> None:
    """Update in-memory user (and optionally query) taste vectors for an interaction."""
    if not paper_vec:
        return

    updated_user = update_taste_vector(
        _memory_user_taste.get(user_id),
        paper_vec,
        interaction_type=interaction_type,
        dwell_ms=dwell_ms,
        eta=eta,
    )
    if updated_user is not None:
        _memory_user_taste[user_id] = updated_user

    if query_id is not None:
        updated_query = update_taste_vector(
            _memory_query_taste.get(query_id),
            paper_vec,
            interaction_type=interaction_type,
            dwell_ms=dwell_ms,
            eta=eta,
        )
        if updated_query is not None:
            _memory_query_taste[query_id] = updated_query
