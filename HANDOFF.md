# HANDOFF — state of work (2026-12-09)

Read `AGENTS.md` first (conventions, pipeline, pitfalls). This file is the *current* state: what is
done, what is uncommitted, what is blocked on the owner, and what to do next. Delete or rewrite it
when the items below are resolved.

## Ground rules that still apply

- The repo is **public**. Pushing = publishing. Get the owner's explicit OK for **every** push.
  Push method: `git -c credential.helper= -c credential.helper='!gh auth git-credential' push origin master`
  (fine-grained token in `GH_TOKEN`; never print it).
- Never commit `apps/api/.env` (holds real Upstash credentials + local DB URL) or `apps/mobile/android/`.
- TDD; verify with real evidence (test output, curl, screenshots) before claiming done.
- LLM/reranker runs cost the owner money (Fireworks key is in the shell env, not in `.env`). A
  20-paper eval is ~50 LLM calls; say so before starting one.

## Git state

**3 local commits, not pushed** (owner has not approved yet): `8a6c88c` push docs, `9ad6603` CI +
README, `78adf79` infra (health/ready probes, deploy smoke, CodeQL, Dependabot, Makefile, templates).

**Uncommitted work** — `cd apps/api && .venv/bin/python -m pytest -q` → 141 passed, 1 skipped.
Suggested commits:

| Change | Files |
| :-- | :-- |
| fix(api): LLM timeout → setting (240 s), `reasoning_effort=low`, `OverlayResponseError` for missing/truncated answers | `full_paper_pipeline.py`, `config.py`, `card_generator.py` (client), `tests/test_grounded_overlay.py` |
| feat(api): LLM eval harness + per-attempt trace | `app/services/llm_eval.py`, `tests/test_llm_eval.py`, `apps/api/evals/` |
| feat(api): Redis (Upstash REST) cache + rate limits + Server-Timing | `upstash.py`, `cache.py`, `middleware.py`, `main.py`, `routers/feed.py`, `config.py`, `tests/conftest.py`, `tests/test_redis_layer.py`, `daily-ingest.yml` |
| fix(api): fallback card from the clean abstract | `card_generator.py`, `tests/test_fallback_card.py` |
| feat(api): readability lint + prompt v2 in the repair loop | `readability.py`, `full_paper_pipeline.py`, `tests/test_readability.py` |
| feat(api): reranker semantic interest in the admission gate | `sources/reranker.py`, `sources/admission.py`, `ingest_runner.py`, `config.py`, `tests/test_semantic_interest.py` |
| fix(api): retry arXiv API on 429 | `sources/arxiv_api.py`, `tests/test_arxiv_api_retry.py` |
| docs: README LLM eval section, AGENTS, HANDOFF | `README.md`, `AGENTS.md`, `HANDOFF.md` |

## Findings (with evidence)

1. **LLM step fixed.** It was timing out (60 s) and the reasoning model burned its token budget
   thinking (`finish_reason=length` / no `content`). With 240 s + `reasoning_effort=low` the
   20-paper eval runs clean (0 errors, 100% schema-valid on v2). Numbers: README "LLM eval",
   `apps/api/evals/RESULTS.md`.
2. **Prompt A/B (v1 terse vs v2 plain-English), same 19 papers:** v2 Flesch 20 → 31, first-draft
   sentences 30 → 21 words, first-attempt pass 58% → 79%, fewer calls (2.58 vs 2.89), but final
   pass 89% vs 95% (2 flagged vs 1). The readability lint still fails 79% of v2 cards; remaining
   issues are real (undefined all-caps acronyms like FID/VGIF, sentences of 33–38 words). The
   readability repair only moves 16% → 21% — repair attempts mostly trade off against grounding.
   Lint now ignores mixed-case model names (SigLIP, HPSv3, CodeV) and GPT/BERT/CLIP/DINO;
   re-scoring the stored results showed this didn't change the pass rate.
3. **Gibberish cards were the deterministic fallback** (PDF front matter). Fixed: `_abstract_card`.
4. **Reranker (`fireworks/qwen3-reranker-8b`) in the admission gate** — see "Decisions" below.
   Dry runs on a real 1.3k-paper harvest:
   - Generic scope queries ("Research paper on machine learning") **do not work**: core LLM/vision
     papers scored 0.01–0.08; blended into interest it rejected 295–310 papers the baseline
     admitted (CodeV, Mirai, VGGT-Prime, JouleShare…). Design changed to boost-only from reader
     signal (focus queries + saved/liked titles), semantic ≥ 0.5 required.
   - With a reader profile, matches score 0.97–0.99 and unrelated papers ~0.0002.
   - See `DRY RUN` below for the final with/without comparison.
5. **arXiv API 429** left every HF record uncategorised in local dry runs (prod data was fine).
   Added retry with backoff.
6. **Latency root cause is geography.** Render = Ohio, Supabase = ap-northeast, Upstash = Global
   (primary Ohio). ~150 ms per DB round trip × ~5 → ~1 s on every endpoint. Measured prod (incl.
   ~0.3 s client RTT): `/health` 0.31 s, `/v1/stats` 1.2–1.8 s, `/v1/feed` 1.2–1.3 s,
   `/v1/papers/{id}` 1.4–1.6 s, search 1.7 s.
7. Redis verified against real Upstash from the dev box (MISS → HIT, `X-Cache`, `Server-Timing`).

DRY RUN (final design, 1,308 harvested papers, sample reader profile = 2 focus queries + 8 saved
titles, OpenAlex signals shared between both runs): baseline admit/reject/defer 794/346/155,
with reranker 806/334/155 → **12 rescued, 0 demoted**, reranker time 28 s. Caveat: arXiv still
answered 429 to this dev box after the retries, so the 95 HF papers had no categories in both runs;
11 of the 12 rescues are such HF papers (agents, world models, video LLMs: all on-profile). Re-run
from a fresh IP (or the Actions runner) to measure the effect with categories present.

## Decisions needed from the owner

- [ ] **Push** (3 commits + the uncommitted work once committed).
- [ ] **Upstash**: add `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` to Render env and GitHub
      Actions secrets, then **rotate the token** (it was pasted in chat) and update both + `.env`.
- [ ] **Supabase → East US (Ohio)** migration (plan: owner creates project, agent runs
      `pg_dump`/`pg_restore` via Docker read-only on the old DB, compares counts, owner switches
      `DATABASE_URL` in Render + GitHub, pauses old project; enable `vector`, `pg_trgm` first).
- [ ] **Reranker in the admission gate** (`ADMISSION_RERANKER_ENABLED`, default on; uses the
      existing `FIREWORKS_API_KEY` in Actions). Cost per daily run ≈ (#reader queries) × ~1.3k
      docs × ~200 tokens ≈ 0.25M tokens per query — check Fireworks reranker pricing. Off = set the
      env var to `false`. It only does anything once readers have saved/liked papers or set
      focus queries.
- [ ] **LLM judge for significance of unindexed papers?** Agent recommends **no**: deferring until
      OpenAlex indexes the paper (4–8 days) is cheap and objective; an LLM "is this important"
      score is unverifiable and would cost an LLM call per harvested paper (~1.3k/day).
- [ ] **Prompt version**: v2 (default) reads better and is cheaper; v1 grounds slightly better
      (95% vs 89% final pass). Keep v2, or set `FIREWORKS_PROMPT_VERSION=v1`.
- [ ] Optional: `ruff` (owner runs `! apps/api/.venv/bin/pip install ruff`, then add a CI lint
      step), LICENSE choice.

## Next steps

1. Commit in the split above; ask to push; watch `ci.yml`, `codeql.yml`, `deploy-smoke.yml`.
2. Readability: try two-stage generation (extract quotes per layer, then write prose from them)
   and measure with `llm_eval --prompt` before/after. Consider loosening the sentence limit to 35
   only if the eval shows it's the sole remaining issue.
3. Latency before/after the Supabase move → README.
4. Later: Redis pub/sub for `sync_bus`, CDN cache headers, audio to object storage, Postgres job
   queue for the card pipeline, Android Google sign-in.

## IN PROGRESS: focus streams + sources + sort + infinite scroll (owner's request, 2026-12-09)

Owner wants: no arXiv-category topics in the UI. Users create **streams** (title + description);
each stream's feed is curated by similarity to that text; filter by **source** (arxiv /
huggingface / hackernews) via chips; a **sort** dropdown; **infinite scroll**; clean toolbar.

Bug the owner reported, root-caused (not fixed yet): sidebar "Language & LLMs" shows 14 but the
list is empty. The count comes from `/v1/stats` (whole DB), but `fetchFeed()`
(`apps/web/src/lib/api.ts`) sends no `categories`/`cursor`, gets one page of 15 ranked papers,
and `FeedList.tsx` filters those client-side; topic changes don't refetch (effect deps) and the
page is sessionStorage-cached. Prod `GET /v1/feed?categories=cs.CL` returns all 14.

Plan (nothing written yet):
1. API `GET /v1/streams/{all|<feed_query_id>}/papers?sources=&sort=relevance|newest|trending|cited&cursor=&limit=`
   → `{items, next_cursor, total}` (count and list from the same query). Pure helpers in
   `app/services/stream_feed.py` (source filter, sort, page) tested with fixture items
   (`mock_cards.json` papers have no sources/upvotes; build test items with `model_copy`).
   SQL path: `Paper.sources.overlap(...)`, stream = pgvector cosine to `FeedQuery.query_embedding`
   (+ optional reranker on the top ~100, cached in Redis), stable tie-break on id.
2. `PATCH`/`DELETE /v1/queries/{id}` (only GET/POST exist).
3. Web: toolbar (stream name · source chips · sort), source badges on cards, infinite scroll
   (IntersectionObserver, skeletons, end marker); remove hard-coded `FOCUS_TOPICS` in `Sidebar.tsx`
   (also `cs.AR` "Systems & Hardware" is never harvested → always 0). Verify with Playwright.
4. Mobile, same API.
Open questions for the owner: streams per signed-in user (assumed: yes, anonymous = shared dev
user); commit the earlier uncommitted work first?
Data facts: only carded papers are in feeds and get embeddings (local 44 cards / 1,346 papers,
24 embedded; prod 82 papers). `embed_text` silently falls back to a hash embedding on error —
check/backfill before trusting similarity. Session factory is `app.database.async_session_factory`.
