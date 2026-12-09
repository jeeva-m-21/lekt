import random
import re
import time
from datetime import date
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer

from app.config import settings
from app.database import get_db
from app.models import FeedQuery, Paper, PaperCard, User
from app.routers.interactions import DEFAULT_DEV_USER_ID
from app.routers.queries import get_memory_query
from app.schemas import (
    Author,
    CardLayer,
    FeedItem,
    FeedQueryFilters,
    FeedResponse,
    Hook,
    PaperCardContent,
    PaperMeta,
    RankingMeta,
    ResultsLayer,
    UserPaperState,
)
from app.services.cache import cached_json
from app.services.enrichment import compute_fallback_embedding, normalize_vector
from app.services.mock_feed import load_mock_feed, paginate_mock_feed
from app.services.tts_generator import (
    AUDIO_CACHE_DIR,
    format_dialogue_script,
    generate_dialogue_turns,
    synthesize_dialogue_mp3,
)
from app.services.ranking import (
    apply_mmr_and_exploration,
    cosine_similarity,
    reciprocal_rank_fusion,
    score_paper,
)
from app.services.taste_updater import get_memory_query_taste, get_memory_user_taste

router = APIRouter(prefix="/v1", tags=["feed"])

_WORD_RE = re.compile(r"[a-z0-9]+")

# 60s TTL cache for base DB feed rows + embeddings to avoid repeated 200-row DB scans
_FEED_CACHE_TTL_SEC = 60.0
_feed_cache_ts: float = 0.0
_feed_cache_entries: list[tuple[FeedItem, str, list[float]]] = []


def _parse_offset(cursor: str | None) -> int:
    if cursor is None:
        return 0
    try:
        return max(0, int(cursor))
    except ValueError:
        return 0


def _parse_csv(raw: str | None) -> list[str]:
    return [part.strip() for part in (raw or "").split(",") if part.strip()]


def _matches_categories(categories: list[str], wanted: list[str]) -> bool:
    return not wanted or any(c in wanted for c in categories)


def _search_rank(items: list[FeedItem], q: str) -> list[FeedItem]:
    """Lexical fallback search (mock / no-DB mode): any query term in title, hook or categories."""
    terms = set(_WORD_RE.findall(q.lower()))
    if not terms:
        return items
    scored: list[tuple[float, int, FeedItem]] = []
    for idx, item in enumerate(items):
        title_tokens = set(_WORD_RE.findall(item.paper.title.lower()))
        body_tokens = set(
            _WORD_RE.findall(f"{item.card.hook.text} {' '.join(item.paper.categories)}".lower())
        )
        score = 2.0 * len(terms & title_tokens) + len(terms & body_tokens)
        if score > 0:
            scored.append((score, idx, item))
    scored.sort(key=lambda t: (-t[0], t[1]))
    return [t[2] for t in scored]


def _page(items: list[FeedItem], cursor: str | None, limit: int) -> FeedResponse:
    offset = _parse_offset(cursor)
    sliced = items[offset : offset + limit]
    next_offset = offset + len(sliced)
    return FeedResponse(
        items=sliced, next_cursor=str(next_offset) if next_offset < len(items) else None
    )


def _age_days_from_iso(published_at: str | date, reference_date: date | None = None) -> float:
    ref = reference_date or date.today()
    if isinstance(published_at, date):
        pub = published_at
    else:
        try:
            pub = date.fromisoformat(str(published_at)[:10])
        except ValueError:
            return 30.0
    return max(0.0, float((ref - pub).days))


def _lexical_overlap(query_text: str, doc_text: str) -> float:
    q_tokens = set(_WORD_RE.findall(query_text.lower()))
    if not q_tokens:
        return 0.0
    d_tokens = set(_WORD_RE.findall(doc_text.lower()))
    if not d_tokens:
        return 0.0
    return len(q_tokens & d_tokens) / len(q_tokens)


def _blend_target_vector(
    query_vec: list[float] | None,
    taste_vec: list[float] | None,
) -> list[float] | None:
    if query_vec and taste_vec and len(query_vec) == len(taste_vec):
        blended = [0.65 * q + 0.35 * t for q, t in zip(query_vec, taste_vec)]
        return normalize_vector(blended)
    return query_vec or taste_vec


def _passes_filters(
    categories: list[str],
    published_at: str | date,
    oa_pdf_url: Any,
    filters: FeedQueryFilters | None,
) -> bool:
    if filters is None:
        return True
    if filters.categories:
        if not any(cat in filters.categories for cat in categories):
            return False
    if filters.min_year is not None:
        try:
            year = (
                published_at.year
                if isinstance(published_at, date)
                else int(str(published_at)[:4])
            )
            if year < filters.min_year:
                return False
        except ValueError:
            pass
    if filters.oa_only and not oa_pdf_url:
        return False
    return True


def _build_reason(
    mode: str,
    is_exploration: bool,
    query_title: str | None,
    has_taste: bool,
) -> str:
    if is_exploration:
        if query_title:
            return f"Adjacent exploration for '{query_title}'"
        return f"Adjacent exploration pick ({mode})"
    if query_title:
        return f"Matches '{query_title}' · {mode} mode"
    if has_taste:
        return f"Personalized for your taste · {mode} mode"
    return f"Ranked for {mode} mode"


def _rank_feed_items(
    items: list[FeedItem],
    embeddings: dict[UUID, list[float]],
    doc_texts: dict[UUID, str],
    mode: str,
    query_text: str | None = None,
    query_title: str | None = None,
    query_vec: list[float] | None = None,
    taste_vec: list[float] | None = None,
) -> list[FeedItem]:
    if not items:
        return []

    target_vec = _blend_target_vector(query_vec, taste_vec)

    lexical_scored: list[tuple[UUID, float]] = []
    vector_scored: list[tuple[UUID, float]] = []
    bm25_map: dict[UUID, float] = {}
    sim_map: dict[UUID, float] = {}

    for item in items:
        pid = item.paper.id
        doc_text = doc_texts.get(pid, item.paper.title)
        bm25 = _lexical_overlap(query_text, doc_text) if query_text else 0.5
        bm25_map[pid] = bm25
        lexical_scored.append((pid, bm25))

        p_vec = embeddings.get(pid)
        if target_vec is not None and p_vec is not None:
            raw_cos = cosine_similarity(target_vec, p_vec)
            sem_sim = max(0.0, min(1.0, (raw_cos + 1.0) / 2.0))
        else:
            sem_sim = 0.5
        sim_map[pid] = sem_sim
        vector_scored.append((pid, sem_sim))

    lexical_ids = [pid for pid, _ in sorted(lexical_scored, key=lambda x: x[1], reverse=True)]
    vector_ids = [pid for pid, _ in sorted(vector_scored, key=lambda x: x[1], reverse=True)]
    rrf_scores = reciprocal_rank_fusion(lexical_ids, vector_ids)
    max_rrf = max(rrf_scores.values()) if rrf_scores else 1.0

    candidates: list[dict[str, Any]] = []
    for item in items:
        pid = item.paper.id
        base_score = score_paper(
            semantic_sim=sim_map[pid],
            bm25_norm=bm25_map[pid],
            citation_count=item.paper.citation_count,
            influential_count=item.paper.influential_citation_count,
            age_days=_age_days_from_iso(item.paper.published_at),
            mode=mode,
            community_upvotes=item.paper.upvotes,
        )
        rrf_norm = (rrf_scores.get(pid, 0.0) / max_rrf) if max_rrf > 0 else 0.0
        combined = 0.80 * base_score + 0.20 * rrf_norm
        candidates.append(
            {
                "item": item,
                "score": combined,
                "embedding": embeddings.get(pid),
            }
        )

    diversified = apply_mmr_and_exploration(candidates, lambda_mmr=0.80, exploration_rate=0.15)
    has_taste = taste_vec is not None

    ranked_items: list[FeedItem] = []
    for entry in diversified:
        orig: FeedItem = entry["item"]
        is_exp = bool(entry.get("is_exploration", False))
        reason = _build_reason(
            mode=mode,
            is_exploration=is_exp,
            query_title=query_title,
            has_taste=has_taste,
        )
        ranked_items.append(
            orig.model_copy(
                update={
                    "ranking_meta": RankingMeta(
                        score=round(float(entry["score"]), 4),
                        reason=reason,
                        is_exploration=is_exp,
                    )
                }
            )
        )
    return ranked_items


def _serve_mock_feed(
    query_id: UUID | None,
    cursor: str | None,
    limit: int,
    mode: str,
    seen_ids: str | None = None,
    seed: str | None = None,
    categories: list[str] | None = None,
    q: str | None = None,
) -> FeedResponse:
    if categories or (q and q.strip()):
        items = [
            i
            for i in load_mock_feed().items
            if _matches_categories(list(i.paper.categories), categories or [])
        ]
        if q and q.strip():
            items = _search_rank(items, q)
        return _page(items, cursor, limit)

    query_ctx = get_memory_query(query_id) if query_id is not None else None
    taste_vec = (
        (get_memory_query_taste(query_id) if query_id is not None else None)
        or get_memory_user_taste(DEFAULT_DEV_USER_ID)
    )

    if query_ctx is None and mode == "balanced" and taste_vec is None:
        return paginate_mock_feed(cursor=cursor, limit=limit)

    full_feed = load_mock_feed()
    query_out = query_ctx[0] if query_ctx is not None else None
    query_vec = query_ctx[1] if query_ctx is not None else None
    filters = query_out.filters if query_out is not None else None

    filtered = [
        item
        for item in full_feed.items
        if _passes_filters(
            categories=item.paper.categories,
            published_at=item.paper.published_at,
            oa_pdf_url=item.paper.oa_pdf_url,
            filters=filters,
        )
    ]

    embeddings: dict[UUID, list[float]] = {}
    doc_texts: dict[UUID, str] = {}
    for item in filtered:
        text = f"{item.paper.title} {item.card.hook.text} {' '.join(item.paper.categories)}"
        doc_texts[item.paper.id] = text
        embeddings[item.paper.id] = compute_fallback_embedding(text)

    ranked = _rank_feed_items(
        items=filtered,
        embeddings=embeddings,
        doc_texts=doc_texts,
        mode=mode,
        query_text=query_out.query_text if query_out else None,
        query_title=query_out.title if query_out else None,
        query_vec=query_vec,
        taste_vec=taste_vec,
    )

    offset = _parse_offset(cursor)
    ranked = _apply_reload_rotation(ranked, seen_ids=seen_ids, seed=seed)
    sliced = ranked[offset : offset + limit]
    next_offset = offset + len(sliced)
    next_cursor = str(next_offset) if next_offset < len(ranked) else None
    return FeedResponse(items=sliced, next_cursor=next_cursor)


@router.get("/papers/{paper_id}", response_model=FeedItem)
async def get_paper_by_id(
    paper_id: UUID,
    db: AsyncSession = Depends(get_db),
) -> JSONResponse:
    async def load() -> dict[str, Any]:
        stmt = (
            select(Paper, PaperCard)
            .join(PaperCard, PaperCard.paper_id == Paper.id)
            .where(Paper.id == paper_id)
        )
        row = (await db.execute(stmt)).first()
        if not row:
            raise HTTPException(status_code=404, detail="Paper not found")
        paper, card = row
        return _row_to_feed_item(paper, card, include_full_document=True).model_dump(mode="json")

    value, hit = await cached_json("paper", [str(paper_id)], ttl=settings.cache_ttl_paper, producer=load)
    return JSONResponse(value, headers={"X-Cache": "HIT" if hit else "MISS"})


@router.get("/audio/{paper_id}.mp3")
async def get_paper_audio(
    paper_id: UUID,
    db: AsyncSession = Depends(get_db),
) -> FileResponse:
    cached_path = AUDIO_CACHE_DIR / f"{paper_id}.mp3"
    if cached_path.exists() and cached_path.stat().st_size > 0:
        return FileResponse(cached_path, media_type="audio/mpeg")

    stmt = (
        select(Paper, PaperCard)
        .join(PaperCard, PaperCard.paper_id == Paper.id)
        .where(Paper.id == paper_id)
    )
    row = (await db.execute(stmt)).first()
    if not row:
        raise HTTPException(status_code=404, detail="Paper not found")

    paper, card = row
    turns = await generate_dialogue_turns(
        title=paper.title,
        hook_text=str((card.hook or {}).get("text", paper.title)),
        problem_bullets=list((card.problem or {}).get("bullets", [])),
        method_bullets=list((card.method or {}).get("bullets", [])),
        results_bullets=list((card.results or {}).get("bullets", [])),
        limitations_bullets=list((card.limitations or {}).get("bullets", [])),
        existing_script=card.audio_script,
    )
    out_path, _duration = await synthesize_dialogue_mp3(str(paper.id), turns)
    card.audio_script = format_dialogue_script(turns)
    card.audio_url = f"/v1/audio/{paper.id}.mp3"
    await db.commit()
    return FileResponse(out_path, media_type="audio/mpeg")


def _row_to_feed_item(
    paper: Paper,
    card: PaperCard,
    *,
    include_full_document: bool = False,
) -> FeedItem:
    return FeedItem(
        paper=PaperMeta(
            id=paper.id,
            arxiv_id=paper.arxiv_id,
            doi=paper.doi,
            title=paper.title,
            authors=[Author.model_validate(a) for a in paper.authors],
            categories=list(paper.categories),
            venue=paper.venue,
            published_at=paper.published_at.isoformat(),
            citation_count=paper.citation_count,
            influential_citation_count=paper.influential_citation_count,
            oa_pdf_url=paper.oa_pdf_url,
            ar5iv_url=paper.ar5iv_url,
            upvotes=paper.community_upvotes or 0,
            code_url=paper.code_url,
            sources=list(paper.sources or []),
        ),
        card=PaperCardContent(
            id=card.id,
            paper_id=card.paper_id,
            hook=Hook.model_validate(card.hook),
            problem=CardLayer.model_validate(card.problem),
            method=CardLayer.model_validate(card.method),
            results=ResultsLayer.model_validate(card.results),
            limitations=CardLayer.model_validate(card.limitations),
            key_figure_url=card.key_figure_url,
            key_figure_caption=card.key_figure_caption,
            audio_script=card.audio_script,
            audio_url=card.audio_url or f"/v1/audio/{paper.id}.mp3",
            verification_status=card.verification_status,
            full_document=card.full_document if include_full_document else None,
        ),
        user_state=UserPaperState(),
        ranking_meta=RankingMeta(
            score=1.0,
            reason="Recent in your feed",
            is_exploration=False,
        ),
    )


def _apply_reload_rotation(
    ranked: list[FeedItem],
    seen_ids: str | None,
    seed: str | None,
) -> list[FeedItem]:
    """Demote previously seen papers and gently shuffle within tiers when seed is supplied."""
    seen_set = {
        s.strip()
        for s in (seen_ids or "").split(",")
        if s.strip()
    }
    if not seen_set and not seed:
        return ranked

    unseen = [item for item in ranked if str(item.paper.id) not in seen_set]
    seen = [item for item in ranked if str(item.paper.id) in seen_set]

    if seed:
        rng = random.Random(seed)
        # Shuffle within the unseen pool (keep top-40 mixed so fresh papers rotate on reload)
        if len(unseen) > 1:
            head_n = min(len(unseen), 40)
            head = unseen[:head_n]
            rng.shuffle(head)
            unseen = head + unseen[head_n:]
        if len(seen) > 1:
            rng.shuffle(seen)

    return unseen + seen


@router.get("/stats")
async def get_stats(db: AsyncSession | None = Depends(get_db)) -> JSONResponse:
    """Readable-paper totals for sidebars: overall and per arXiv category (only papers with a card)."""
    value, hit = await cached_json(
        "stats", ["v1", db is None], ttl=settings.cache_ttl_stats, producer=lambda: _compute_stats(db)
    )
    return JSONResponse(value, headers={"X-Cache": "HIT" if hit else "MISS"})


async def _compute_stats(db: AsyncSession | None) -> dict[str, Any]:
    if db is None:
        papers = [i.paper for i in load_mock_feed().items]
        cats: dict[str, int] = {}
        for p in papers:
            for c in set(p.categories):
                cats[c] = cats.get(c, 0) + 1
        return {"total_papers": len(papers), "categories": cats}
    try:
        total = await db.scalar(
            select(func.count(Paper.id)).join(PaperCard, PaperCard.paper_id == Paper.id)
        )
        cat = func.unnest(Paper.categories).label("cat")
        sub = (
            select(Paper.id, cat)
            .join(PaperCard, PaperCard.paper_id == Paper.id)
            .distinct()
            .subquery()
        )
        rows = (
            await db.execute(select(sub.c.cat, func.count()).group_by(sub.c.cat))
        ).all()
        return {"total_papers": int(total or 0), "categories": {c: int(n) for c, n in rows}}
    except SQLAlchemyError:
        await db.rollback()
        raise HTTPException(status_code=503, detail="stats unavailable")


@router.get("/feed", response_model=FeedResponse)
async def get_feed(
    query_id: UUID | None = None,
    cursor: str | None = None,
    limit: int = Query(default=15, ge=1, le=50),
    mode: Literal["trending", "balanced", "deep"] = "balanced",
    seen_ids: str | None = None,
    seed: str | None = None,
    categories: str | None = Query(default=None, description="Comma-separated arXiv categories"),
    q: str | None = Query(default=None, max_length=200, description="Full-text search"),
    db: AsyncSession | None = Depends(get_db),
) -> FeedResponse:
    """Return ranked paper cards for the feed, falling back to mock_cards.json when empty/dev."""
    wanted_cats = _parse_csv(categories)
    search = (q or "").strip()
    if db is None:
        return _serve_mock_feed(
            query_id=query_id,
            cursor=cursor,
            limit=limit,
            mode=mode,
            seen_ids=seen_ids,
            seed=seed,
            categories=wanted_cats,
            q=search,
        )

    if search:
        async def run_search() -> dict[str, Any]:
            ts_query = func.websearch_to_tsquery("english", search)
            search_stmt = (
                select(Paper, PaperCard)
                .join(PaperCard, PaperCard.paper_id == Paper.id)
                .options(defer(PaperCard.full_document))
                .where(Paper.search_tsv.op("@@")(ts_query))
                .order_by(func.ts_rank(Paper.search_tsv, ts_query).desc(), Paper.published_at.desc())
                .limit(100)
            )
            if wanted_cats:
                search_stmt = search_stmt.where(Paper.categories.overlap(wanted_cats))
            found = [_row_to_feed_item(p, c) for p, c in (await db.execute(search_stmt)).all()]
            return _page(found, cursor, limit).model_dump(mode="json")

        try:
            value, hit = await cached_json(
                "search",
                [search.lower(), sorted(wanted_cats), cursor, limit],
                ttl=settings.cache_ttl_search,
                producer=run_search,
            )
        except (SQLAlchemyError, OSError):
            if not settings.db_fallback_to_mock:
                raise
            return _serve_mock_feed(
                query_id=None, cursor=cursor, limit=limit, mode=mode, categories=wanted_cats, q=search
            )
        return JSONResponse(value, headers={"X-Cache": "HIT" if hit else "MISS"})

    global _feed_cache_ts, _feed_cache_entries
    offset = _parse_offset(cursor)
    now = time.monotonic()
    use_cache = bool(_feed_cache_entries) and (now - _feed_cache_ts) < _FEED_CACHE_TTL_SEC

    fq_row: FeedQuery | None = None
    user_row: User | None = None

    try:
        if not use_cache:
            stmt = (
                select(Paper, PaperCard)
                .join(PaperCard, PaperCard.paper_id == Paper.id)
                .options(defer(PaperCard.full_document))
                .order_by(Paper.published_at.desc(), Paper.id.desc())
                .limit(200)
            )
            result = await db.execute(stmt)
            rows = result.all()
            if rows:
                built_entries: list[tuple[FeedItem, str, list[float]]] = []
                for paper, card in rows:
                    feed_item = _row_to_feed_item(paper, card)
                    text = f"{paper.title} {paper.abstract}"
                    emb = (
                        list(paper.embedding)
                        if paper.embedding is not None
                        else compute_fallback_embedding(text)
                    )
                    built_entries.append((feed_item, text, emb))
                _feed_cache_entries = built_entries
                _feed_cache_ts = now
            else:
                _feed_cache_entries = []

        if query_id is not None:
            fq_row = await db.get(FeedQuery, query_id)
        user_row = await db.get(User, DEFAULT_DEV_USER_ID)
    except (SQLAlchemyError, OSError):
        if settings.db_fallback_to_mock:
            return _serve_mock_feed(
                query_id=query_id,
                cursor=cursor,
                limit=limit,
                mode=mode,
                seen_ids=seen_ids,
                seed=seed,
                categories=wanted_cats,
                q=search,
            )
        raise

    if not _feed_cache_entries and offset == 0 and settings.db_fallback_to_mock:
        return _serve_mock_feed(
            query_id=query_id,
            cursor=cursor,
            limit=limit,
            mode=mode,
            seen_ids=seen_ids,
            seed=seed,
            categories=wanted_cats,
            q=search,
        )

    filters = (
        FeedQueryFilters.model_validate(fq_row.filters or {})
        if fq_row is not None
        else None
    )
    items: list[FeedItem] = []
    embeddings: dict[UUID, list[float]] = {}
    doc_texts: dict[UUID, str] = {}

    for feed_item, text, emb in _feed_cache_entries:
        paper_meta = feed_item.paper
        if not _passes_filters(
            categories=list(paper_meta.categories),
            published_at=date.fromisoformat(paper_meta.published_at[:10]),
            oa_pdf_url=paper_meta.oa_pdf_url,
            filters=filters,
        ):
            continue
        if not _matches_categories(list(paper_meta.categories), wanted_cats):
            continue
        items.append(feed_item)
        doc_texts[paper_meta.id] = text
        embeddings[paper_meta.id] = emb

    query_vec = list(fq_row.query_embedding) if fq_row and fq_row.query_embedding is not None else None
    taste_vec = (
        (list(fq_row.taste_vector) if fq_row and fq_row.taste_vector is not None else None)
        or (list(user_row.global_taste_vector) if user_row and user_row.global_taste_vector is not None else None)
    )

    ranked = _rank_feed_items(
        items=items,
        embeddings=embeddings,
        doc_texts=doc_texts,
        mode=mode,
        query_text=fq_row.query_text if fq_row else None,
        query_title=fq_row.title if fq_row else None,
        query_vec=query_vec,
        taste_vec=taste_vec,
    )

    ranked = _apply_reload_rotation(ranked, seen_ids=seen_ids, seed=seed)
    sliced = ranked[offset : offset + limit]
    next_offset = offset + len(sliced)
    next_cursor = str(next_offset) if next_offset < len(ranked) else None
    return FeedResponse(items=sliced, next_cursor=next_cursor)

