# HANDOFF — state of work (2026-12-09)

Read `AGENTS.md` first (conventions, pipeline, pitfalls). This file tracks what is done, what is
still open, and what to do next. Delete or rewrite it when the items below are resolved.

## Ground rules that still apply

- The repo is **public**. Pushing = publishing. Get the owner's explicit OK for **every** push.
  Push method: `git -c credential.helper= -c credential.helper='!gh auth git-credential' push origin master`
  (fine-grained token in `GH_TOKEN`; never print it).
- Never commit `apps/api/.env` (holds real Upstash credentials + local DB URL) or `apps/mobile/android/`.
- TDD; verify with real evidence (test output, curl, screenshots) before claiming done.
- LLM/reranker runs cost the owner money (Fireworks key is in the shell env, not in `.env`). A
  20-paper eval is ~50 LLM calls; say so before starting one.

## Git state

- `master` is pushed through `1b3ff32` (Render + Vercel deployed).
- Latest local test run (`make check`): API `148 passed, 1 skipped` (`LEKT_TEST_DATABASE_URL` unset),
  Mobile `29 passed, 0 failed`, `@lekt/shared` build + `@lekt/web` / `@lekt/mobile` typechecks clean.

## Completed (with evidence)

1. **LLM step + eval harness**: 240 s timeout, `reasoning_effort=low`, `OverlayResponseError` retries,
   `_abstract_card` fallback, `readability.py` lint + prompt `v2` (Flesch 20 → 31, first-attempt
   grounding 58% → 79%, final 89% vs `v1` 95%), and `llm_eval.py` results in `apps/api/evals/RESULTS.md`.
2. **Admission gate improvements**: `fireworks/qwen3-reranker-8b` boost-only semantic interest
   (`sources/reranker.py`) and arXiv Atom API 429 retry backoff (`sources/arxiv_api.py`).
3. **Supabase DB migrated to East US (Ohio)**: `nzsjgmkbmjnssnnrgffv` (`ap-northeast-1`) →
   `koiaopozholldkmknwda` (`aws-1-us-east-2.pooler.supabase.com:5432`, PostgreSQL 17.12, `0004_pending_papers`).
   Verified identical row counts: `users=2`, `papers=1881` (`82` embedded, `1881` `search_tsv`),
   `paper_cards=82`, `user_interactions=159`, `pending_papers=104`.
4. **Upstash Redis cache + Render cutover verified live** on `https://lekt.onrender.com` and
   `https://lekt.jeeva.website`:
   - `/health/ready`: `version=1b3ff323ed03437fec2b251ada5c64778118a14d`, warm `database_ms=19.3` (down from ~150+ ms cross-ocean hops).
   - `/v1/stats`: `X-Cache: HIT`, `7.3 ms` server time.
   - `/v1/papers/{id}`: `X-Cache: HIT`, `8.9–10.1 ms` server time.
   - `/v1/feed?q=`: `MISS` (`30.9 ms`) → `HIT` (`8.6 ms`).
5. **Focus streams + source chips + sort + infinite scroll**:
   - `GET /v1/streams/{all|<id>}/papers` (`sources`, `sort`, `q`, `cursor`, `limit` → `{items, next_cursor, total}`),
     `PATCH`/`DELETE /v1/queries/{id}`, `embed_text()` logging + `prompt_template` fix.
   - Web (`Sidebar.tsx`, `FeedList.tsx`, `PaperCard.tsx`) & Mobile (`feed.tsx`, `feedData.ts`, `topics.ts`)
     updated; removed hard-coded `FOCUS_TOPICS` (`cs.AR`). Verified live on `https://lekt.jeeva.website/feed`
     (`82 papers`, infinite scroll `15` → `30` cards, `Hugging Face` chip, `46.3 ms` page 2, 0 errors).

## IN PROGRESS: feed quality (2026-12-09, uncommitted)

Owner: "the quality of the feed is f***ed up". Read all 82 prod cards: 28 were raw PDF/HTML text
(author blocks, "5.1 Experimental Setup…" hooks, figure labels, the same sentence in every layer),
all labelled "verified". Every card with an LLM full_document was fine; the LLM step had failed
since ~Nov 26 (60 s timeout / reasoning tokens — fixed on Dec 9, after the last ingest ran).
Done locally (API 163 passed incl. DB tests, web + mobile typecheck, mobile 29/29, Playwright check):
- `card_quality.py` gate; `generate_paper_card` never returns an unfit card; status `summary` for
  non-LLM cards (migration 0005, also relabels `deterministic-v1` cards).
- `card_repair.py` (dry run on local copy: 12/12 unfit rebuilt, 0 still unfit).
- `upgrade_with_fireworks` now selects deterministic cards (was: newest papers) and only stamps the
  LLM model when the LLM card was kept; same fix in harvest.
- `daily-ingest.yml`: repair step, card-pipeline step summary, fails when < 50% LLM upgrades grounded.
- Web/mobile status line under the hook (`cardStatusLabel`).
Waiting on owner: OK to commit + push; OK for the paid backfill (`workflow_dispatch` with
`max_cards=30`, ~75 LLM calls) to give the 28 repaired cards grounded LLM versions; decide on the
2021–2024 demo-fixture papers in prod.

## Decisions / Ops remaining for owner

- [ ] **GitHub Actions secrets**: confirm `DATABASE_URL` (new Ohio Session pooler `asyncpg` URI),
      `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN` are updated for `daily-ingest.yml`.
- [ ] **Pause old Supabase project** (`nzsjgmkbmjnssnnrgffv`) after confirming next daily ingest succeeds.
- [ ] **Rotate dev credentials before release**: DB passwords (`koiaopozholldkmknwda`), Upstash token
      (also update Render, GitHub Actions, and `apps/api/.env`).
- [ ] **Reranker & prompt defaults**: confirm keeping `ADMISSION_RERANKER_ENABLED=true` and
      `FIREWORKS_PROMPT_VERSION=v2` (vs `v1`).
- [ ] Optional: `ruff` CI lint step, `LICENSE` file.

## Next steps

1. **Audio & embeddings cleanup**: add `reasoning_effort=settings.fireworks_reasoning_effort` + timeout
   to `tts_generator.py`, move `audio_cache/` MP3s to object storage, and backfill `embedding IS NULL`
   on the 20 unembedded local carded papers (`44` local cards, `24` embedded).
2. **Readability**: try two-stage generation (extract verified quotes per layer → plain-English rewrite)
   and benchmark with `llm_eval --prompt`.
3. **Reader & Sync**: click-to-source citation highlighting in Original view, Redis pub/sub for `sync_bus`,
   authenticated `/v1/sync/stream`, and Android Google sign-in (`lekt://auth`).
4. **Ops**: replace ineffective `keep-alive.yml` with an external 5-min pinger (or paid Render instance)
   and update `README.md` with before/after Ohio DB latency numbers.
