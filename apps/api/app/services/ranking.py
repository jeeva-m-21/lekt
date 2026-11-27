import math
from collections.abc import Sequence
from typing import Any

MODE_LAMBDAS: dict[str, float] = {
    "trending": 0.05,
    "balanced": 0.015,
    "deep": 0.004,
    # Backwards-compatible aliases
    "recent": 0.05,
    "seminal": 0.004,
}


def cosine_similarity(a: Sequence[float] | None, b: Sequence[float] | None) -> float:
    """Compute cosine similarity between two vectors, returning 0.0 if missing/zero."""
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = 0.0
    norm_a = 0.0
    norm_b = 0.0
    for x, y in zip(a, b):
        fx = float(x)
        fy = float(y)
        dot += fx * fy
        norm_a += fx * fx
        norm_b += fy * fy
    denom = math.sqrt(norm_a) * math.sqrt(norm_b)
    if denom <= 1e-12:
        return 0.0
    return max(-1.0, min(1.0, dot / denom))


def score_paper(
    semantic_sim: float,
    bm25_norm: float,
    citation_count: int,
    influential_count: int,
    age_days: float,
    mode: str = "balanced",
) -> float:
    """Compute hybrid paper score: 0.55 * S_rel + 0.25 * V_impact + 0.20 * R_decay."""
    sem_clamped = max(0.0, min(1.0, float(semantic_sim)))
    bm25_clamped = max(0.0, min(1.0, float(bm25_norm)))
    s_rel = 0.70 * sem_clamped + 0.30 * bm25_clamped

    cit_score = min(1.0, math.log1p(max(0, int(citation_count))) / math.log1p(1000))
    inf_score = min(1.0, math.log1p(max(0, int(influential_count))) / math.log1p(150))
    v_impact = 0.60 * cit_score + 0.40 * inf_score

    lam = MODE_LAMBDAS.get(mode, MODE_LAMBDAS["balanced"])
    r_decay = math.exp(-lam * max(0.0, float(age_days)))

    return 0.55 * s_rel + 0.25 * v_impact + 0.20 * r_decay


def reciprocal_rank_fusion(
    lexical_ids: Sequence[Any],
    vector_ids: Sequence[Any],
    k: int = 60,
) -> dict[Any, float]:
    """Fuse lexical and vector ranked ID lists via Reciprocal Rank Fusion (RRF)."""
    scores: dict[Any, float] = {}
    for rank, doc_id in enumerate(lexical_ids, start=1):
        scores[doc_id] = scores.get(doc_id, 0.0) + 1.0 / (k + rank)
    for rank, doc_id in enumerate(vector_ids, start=1):
        scores[doc_id] = scores.get(doc_id, 0.0) + 1.0 / (k + rank)

    return dict(sorted(scores.items(), key=lambda kv: kv[1], reverse=True))


def _get_field(item: Any, key: str, default: Any = None) -> Any:
    if isinstance(item, dict):
        return item.get(key, default)
    return getattr(item, key, default)


def _with_exploration(item: Any, is_exploration: bool) -> Any:
    if isinstance(item, dict):
        copy = dict(item)
        copy["is_exploration"] = is_exploration
        return copy
    setattr(item, "is_exploration", is_exploration)
    return item


def apply_mmr_and_exploration(
    ranked_items: Sequence[Any],
    lambda_mmr: float = 0.80,
    exploration_rate: float = 0.15,
) -> list[Any]:
    """Reorder items via Maximal Marginal Relevance and inject ~15% exploration slots."""
    items = list(ranked_items)
    n = len(items)
    if n <= 1:
        return [_with_exploration(it, False) for it in items]

    # Sort descending by base score to ensure deterministic starting point
    candidates = sorted(items, key=lambda x: float(_get_field(x, "score", 0.0)), reverse=True)
    max_score = max(float(_get_field(c, "score", 0.0)) for c in candidates)
    min_score = min(float(_get_field(c, "score", 0.0)) for c in candidates)
    span = max_score - min_score

    def _norm_score(item: Any) -> float:
        s = float(_get_field(item, "score", 0.0))
        return (s - min_score) / span if span > 1e-12 else 1.0

    # Reserve exploration count (~15% of slots, at least 1 when n >= 4)
    exp_count = 0
    if exploration_rate > 0 and n >= 4:
        exp_count = max(1, round(n * exploration_rate))
        exp_count = min(exp_count, n // 3)

    # Greedy MMR selection for main slots
    main_target = n - exp_count
    selected_main: list[Any] = [candidates.pop(0)]

    while candidates and len(selected_main) < main_target:
        best_idx = 0
        best_mmr = float("-inf")
        for idx, cand in enumerate(candidates):
            cand_emb = _get_field(cand, "embedding")
            if cand_emb:
                max_sim = max(
                    cosine_similarity(cand_emb, _get_field(sel, "embedding"))
                    for sel in selected_main
                )
            else:
                max_sim = 0.0
            mmr_val = lambda_mmr * _norm_score(cand) - (1.0 - lambda_mmr) * max_sim
            if mmr_val > best_mmr:
                best_mmr = mmr_val
                best_idx = idx
        selected_main.append(candidates.pop(best_idx))

    # Remaining candidates become exploration items, ordered by novelty (lowest sim to top items)
    exploration_pool: list[Any] = []
    if exp_count > 0 and candidates:
        scored_novelty: list[tuple[float, Any]] = []
        top_refs = selected_main[: min(3, len(selected_main))]
        for cand in candidates:
            cand_emb = _get_field(cand, "embedding")
            avg_sim = (
                sum(cosine_similarity(cand_emb, _get_field(ref, "embedding")) for ref in top_refs)
                / len(top_refs)
                if cand_emb
                else 0.0
            )
            scored_novelty.append((avg_sim, cand))
        scored_novelty.sort(key=lambda pair: pair[0])
        exploration_pool = [pair[1] for pair in scored_novelty[:exp_count]]

    if not exploration_pool:
        return [_with_exploration(it, False) for it in selected_main]

    # Interleave exploration slots evenly (~1 every stride items, never at index 0)
    result: list[Any] = []
    stride = max(2, n // (len(exploration_pool) + 1))
    main_idx = 0
    exp_idx = 0
    for slot in range(n):
        should_explore = (
            exp_idx < len(exploration_pool)
            and slot > 0
            and ((slot + 1) % stride == 0 or main_idx >= len(selected_main))
        )
        if should_explore:
            result.append(_with_exploration(exploration_pool[exp_idx], True))
            exp_idx += 1
        elif main_idx < len(selected_main):
            result.append(_with_exploration(selected_main[main_idx], False))
            main_idx += 1

    while exp_idx < len(exploration_pool):
        result.append(_with_exploration(exploration_pool[exp_idx], True))
        exp_idx += 1

    return result
