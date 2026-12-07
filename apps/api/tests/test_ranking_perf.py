"""MMR must stay output-identical to the original greedy algorithm while scaling to feed-sized pools."""
import random
import time

from app.services.ranking import apply_mmr_and_exploration, cosine_similarity


def _reference_mmr(items, lambda_mmr=0.80, exploration_rate=0.15):
    """Original O(n^3) pure-Python implementation, kept as the behavioural oracle."""
    items = list(items)
    n = len(items)
    if n <= 1:
        return [dict(it, is_exploration=False) for it in items]
    candidates = sorted(items, key=lambda x: float(x.get("score", 0.0)), reverse=True)
    mx = max(float(c["score"]) for c in candidates)
    mn = min(float(c["score"]) for c in candidates)
    span = mx - mn
    norm = lambda it: (float(it["score"]) - mn) / span if span > 1e-12 else 1.0  # noqa: E731
    exp_count = 0
    if exploration_rate > 0 and n >= 4:
        exp_count = min(max(1, round(n * exploration_rate)), n // 3)
    main_target = n - exp_count
    selected = [candidates.pop(0)]
    while candidates and len(selected) < main_target:
        best_idx, best = 0, float("-inf")
        for idx, cand in enumerate(candidates):
            e = cand.get("embedding")
            ms = max(cosine_similarity(e, s.get("embedding")) for s in selected) if e else 0.0
            v = lambda_mmr * norm(cand) - (1.0 - lambda_mmr) * ms
            if v > best:
                best, best_idx = v, idx
        selected.append(candidates.pop(best_idx))
    pool = []
    if exp_count > 0 and candidates:
        refs = selected[: min(3, len(selected))]
        scored = []
        for cand in candidates:
            e = cand.get("embedding")
            avg = sum(cosine_similarity(e, r.get("embedding")) for r in refs) / len(refs) if e else 0.0
            scored.append((avg, cand))
        scored.sort(key=lambda p: p[0])
        pool = [p[1] for p in scored[:exp_count]]
    if not pool:
        return [dict(it, is_exploration=False) for it in selected]
    out, stride, mi, ei = [], max(2, n // (len(pool) + 1)), 0, 0
    for slot in range(n):
        if ei < len(pool) and slot > 0 and ((slot + 1) % stride == 0 or mi >= len(selected)):
            out.append(dict(pool[ei], is_exploration=True)); ei += 1
        elif mi < len(selected):
            out.append(dict(selected[mi], is_exploration=False)); mi += 1
    while ei < len(pool):
        out.append(dict(pool[ei], is_exploration=True)); ei += 1
    return out


def _make_items(n, dim=32, seed=7, missing_every=0):
    rng = random.Random(seed)
    items = []
    for i in range(n):
        emb = [rng.gauss(0, 1) for _ in range(dim)]
        if missing_every and i % missing_every == 0:
            emb = None
        items.append({"item": i, "score": rng.random(), "embedding": emb})
    return items


def test_mmr_matches_reference_ordering() -> None:
    for n, missing in ((2, 0), (5, 0), (23, 0), (40, 4), (60, 0)):
        items = _make_items(n, missing_every=missing, seed=n)
        got = apply_mmr_and_exploration(items)
        want = _reference_mmr(items)
        assert [g["item"] for g in got] == [w["item"] for w in want]
        assert [g["is_exploration"] for g in got] == [w["is_exploration"] for w in want]


def test_mmr_is_fast_for_feed_sized_pool() -> None:
    items = _make_items(200, dim=768)
    start = time.perf_counter()
    result = apply_mmr_and_exploration(items)
    elapsed = time.perf_counter() - start
    assert len(result) == 200
    assert elapsed < 1.0, f"MMR over 200 papers took {elapsed:.2f}s"
