# AGENTS.md — Lekt

The operating manual for any coding agent, harness or human working in this repo. Read in this order:

1. **This file**: the rules, how the system works, and the pitfalls already paid for.
2. [`HANDOFF.md`](HANDOFF.md): current state, open items, next steps. Update it before you stop.
3. [`README.md`](README.md): the product pitch and measured numbers. Only as background: `spec.md` and `backlog.md` are the original design and sprint plan, partly outdated.

`CLAUDE.md` only imports this file. Keep all guidance here, not in tool-specific files.

---

## 1. Rules (non-negotiable)

### Safety and publishing

| # | Rule |
| :-- | :-- |
| R1 | **The repo is public. Pushing = publishing.** Get the owner's explicit OK for *every* push, every tag and every release. Approval for one push doesn't cover the next. |
| R2 | **Never commit secrets.** `apps/api/.env` holds real credentials (it's git-ignored, keep it that way). Never write secret values into code, docs, logs, commit messages, test fixtures or tool/MCP arguments. Refer to secrets by name only. |
| R3 | **Never commit `apps/mobile/android/`**: it's local Expo prebuild output (git-ignored). |
| R4 | **Production data is the owner's.** Deleting or rewriting rows in the prod database (Supabase), dropping tables, or pausing or deleting projects needs explicit confirmation of the scope first. Prefer a dry run (`card_repair` without `--apply`, the `apply=false` workflow input) and show the result. |
| R5 | **Paid calls need a heads-up.** Fireworks LLM and reranker calls cost the owner money. Before any real eval or backfill, state the rough number of calls (a full card is about 2.5 calls; a 20-paper eval is about 50) and get an OK. Tests never make paid or network calls. |
| R6 | **Don't print tokens.** Push through the gh credential helper (see §8); never `echo $GH_TOKEN` or put it in a URL. |
| R7 | **No force-push to `master`, no history rewrites, no deleting branches or releases** unless the owner asks for exactly that. |

### Engineering

| # | Rule |
| :-- | :-- |
| E1 | **Test first.** Write the failing test, watch it fail, then make the smallest change that passes. A bug fix starts with a test that reproduces the real failure, ideally from real data. |
| E2 | **Verify for real before saying "done".** Test output, a `curl` against the API, a Playwright screenshot for web UI, the workflow log for pipeline changes. Say plainly what was and wasn't verified. Never report numbers that didn't come from a real run. |
| E3 | **`make check` passes before every commit** (API tests + mobile tests + all typechecks). CI runs the same checks plus a web production build, a migration up/down/up and a container build. |
| E4 | **Stay inside the existing architecture.** No speculative abstractions, no new frameworks, no new services without the owner's OK. Reuse what exists (`LektMark` for the logo, `@lekt/shared` for types, `card_quality` for card checks). |
| E5 | **Shared contracts change everywhere at once.** A change to an API response shape updates `app/schemas.py`, `packages/shared/src/schemas.ts`, web and mobile together. |
| E6 | **Schema changes go through Alembic** (`apps/api/alembic/versions/000N_*.py`, with a working downgrade). Render applies migrations at boot, and the ingest workflows run `alembic upgrade head` first. Per-card data that doesn't need querying goes into the `full_document` JSONB instead (no migration). |
| E7 | **Never hard-code a card's quality status.** `verified`/`repaired`/`abstract_only_fallback` come from the grounding gate; non-LLM cards are `summary`. |
| E8 | **Fail soft on optional infrastructure.** Redis, the reranker, OpenAlex and individual paper sources are optimisations: an error is logged and skipped, never fatal to a request or an ingest. |
| E9 | **Small, focused commits** in the form `feat(api): …`, `fix(web): …`, `chore(mobile): …`, `docs: …` (scope = app). Don't mix unrelated changes. Don't commit scratch files, notebooks or eval output other than `apps/api/evals/RESULTS.md` and `results/latest.json`. |
| E10 | **UI changes need the owner's taste.** Don't add badges, banners or status lines to cards without asking (the owner removed a "Verified against the paper" line). Follow the brand: obsidian `#121110`, paper `#F4F1EA`/`#FAF8F4`, amber `#E5A93C`, serif display and sans body. |

### Working style

- Act when you have enough information. Ask only when the decision is really the owner's (scope of a deletion, spending money, product taste).
- Before you finish a session: update `HANDOFF.md` (what changed, with evidence; what's open; what's next) and fix anything in this file you found to be wrong.
- Shell: don't `pkill -f`/`pgrep -f` a pattern that also appears in your own shell's command line, because it kills the shell (exit 144). Kill by PID.

---

## 2. What Lekt is

A daily research-paper feed with a two-layer reader. Every morning papers are harvested from several sources and filtered by an admission gate. Each one is parsed losslessly from LaTeXML HTML and turned into a short PMRC card (Problem · Method · Results · Caveats) by an LLM. The card is **verified against the paper text** and served to a web app and an Android app.

| Surface | Where | Deploys |
| :-- | :-- | :-- |
| Web (Next.js 15) | https://lekt.jeeva.website | Vercel, automatically on push to `master` |
| API (FastAPI) | https://lekt.onrender.com (`/docs` for OpenAPI) | Render free tier (Ohio), automatically on push to `master`; runs `alembic upgrade head` at boot |
| Android (Expo SDK 52) | GitHub Releases `lekt-vX.Y.Z.apk` | `android-apk.yml`, **manual** (see §8) |
| DB | Supabase Postgres 17 + pgvector, project `koiaopozholldkmknwda`, **us-east-2 (Ohio)**; local: Docker `pgvector:pg16` on `:55432` | Alembic |
| Cache / rate limits | Upstash Redis (REST), primary in Ohio | — |

### Workflows (`.github/workflows/`)

| Workflow | When | What |
| :-- | :-- | :-- |
| `ci.yml` | every push and PR | API tests + migrations up/down/up on pgvector, web typecheck + build, mobile typecheck + tests |
| `deploy-smoke.yml` | push to `master` | waits until `/health` reports the pushed SHA, then checks `/health/ready`, the feed and the web pages |
| `daily-ingest.yml` | cron 06:00 UTC + manual (`max_cards`) | harvest → admission → cards → **repair** → LLM upgrades → eval → cache bump. Fails if fewer than half the LLM upgrades come back grounded. **Costs money.** |
| `repair-cards.yml` | manual (`apply` true/false) | quality-gate cleanup only: rebuilds or deletes unfit cards. No harvest, no LLM. |
| `android-apk.yml` | manual or a `v*` tag | signed release APK → GitHub Release |
| `codeql.yml` | push/PR + weekly | security scan. No Dependabot (the owner removed it): upgrade deps deliberately; for Expo/RN use `npx expo install --fix`. |
| `keep-alive.yml` | cron (unreliable) | doesn't actually keep Render warm (see §9) |

---

## 3. Repo map

```
apps/api/                      FastAPI + SQLAlchemy async + Alembic (Python 3.12+)
  app/routers/feed.py          /v1/feed (ranking, ?categories=, ?q= full-text), /v1/streams/{all|id}/papers,
                               /v1/papers/{id}, /v1/stats, audio
  app/routers/queries.py       focus streams CRUD (/v1/queries)
  app/routers/auth.py          Google OAuth → Lekt session JWT
  app/services/sources/        PAPER SOURCES (pluggable) + admission gate (see §7)
  app/services/ingest_runner.py     harvest → merge-upsert → select → basic cards → LLM upgrades
  app/services/paper_parser.py      full-text providers (arxiv.org/html → ar5iv) + LaTeXML parser
  app/services/section_extractor.py same provider chain + PDF/abstract fallback, for the basic card
  app/services/card_generator.py    basic (non-LLM) card: abstract card, section salvage, picks the cleanest
  app/services/card_quality.py      THE card quality gate: card_quality_issues(card) -> [issues]
  app/services/card_repair.py       rebuild/delete stored cards that fail the gate (CLI, dry run by default)
  app/services/full_paper_pipeline.py  LLM overlay (Fireworks) + GROUNDING GATE (validate → verify → re-prompt)
  app/services/grounding_verifier.py   fuzzy quote match + numeric-token check, score
  app/services/readability.py          deterministic style lint fed back into the repair loop
  app/services/stream_feed.py          stream filtering/sorting/paging + hot_score (All Papers ranking)
  app/services/ranking.py, taste_updater.py   RRF hybrid ranking, MMR, user taste vectors
  app/services/cache.py, upstash.py    Redis cache (generation-based) over the Upstash REST API
  app/observability.py                 Sentry init (off without SENTRY_DSN)
  app/services/grounding_eval.py, llm_eval.py   offline evals
  alembic/versions/            0001 schema · 0002 full_document · 0003 sources/upvotes/FTS ·
                               0004 pending_papers · 0005 `summary` card status ·
                               0006 fix impossible publication dates · 0007 papers.word_count
  evals/                       LLM eval dataset + RESULTS.md
  tests/                       pytest (asyncio_mode=auto); conftest overrides the DB with mock fixtures
apps/web/                      Next.js 15 App Router, Tailwind, KaTeX
  src/app/page.tsx             landing (src/components/landing/LandingPageClient.tsx)
  src/app/feed/page.tsx        feed shell; renders FeedList with items=[] on purpose (no SSR wait on a cold API)
  src/components/FeedList.tsx  feed state: streams, source chips, sort, infinite scroll, knownItems pool
  src/components/Sidebar.tsx   streams + library navigation
  src/components/brand/LektMark.tsx   THE logo: reuse it, don't inline new SVG marks
apps/mobile/                   Expo SDK 52 / RN 0.76 / expo-router
  app/(tabs)/feed.tsx, queue.tsx, library.tsx, app/paper/[id].tsx (reader)
  src/lib/feedData.ts (API client, cache), paperDoc.ts (full_document → reader model),
  offlineStore.ts (SQLite), theme.ts (colours + FONTS, embedded TTFs)
packages/shared/               Zod schemas + TS types shared by web and mobile (`@lekt/shared`)
```

---

## 4. Commands

`make help` lists the common targets (`setup | db | migrate | api | api-docker | web | test | typecheck | check`).

```bash
make check                                               # what you run before every commit

# API
cd apps/api && .venv/bin/python -m pytest -q             # whole suite, ~1 s, no network, never real Redis
# DB-backed tests (card repair etc.) run only with a local DB:
cd apps/api && LEKT_TEST_DATABASE_URL="$(grep '^DATABASE_URL=' .env | cut -d= -f2-)" .venv/bin/python -m pytest -q
docker compose up -d                                     # local Postgres on :55432 (from the repo root)
cd apps/api && CORS_ORIGINS='["http://localhost:3005"]' .venv/bin/uvicorn app.main:app --port 8001
cd apps/api && .venv/bin/python -m app.services.card_repair [--apply] [--all]   # dry run by default
# Probes: GET /health (liveness + deployed commit), GET /health/ready (SELECT 1, 503 when the DB is down)

# Web
cd apps/web && npx tsc --noEmit -p .                     # typecheck (no unit tests; ESLint not configured)
cd apps/web && WATCHPACK_POLLING=true npx next dev -p 3005   # polling avoids EMFILE watcher crashes

# Mobile
cd apps/mobile && npm test                               # node --test tests/*.test.mjs (Node 22+)
cd apps/mobile && npx tsc --noEmit -p .

# pnpm is not on PATH on the dev box: use `npx -y pnpm@9 <cmd>` (the lockfile is pnpm 9)
```

`apps/api/.env` points `DATABASE_URL` at the **local** Docker DB. Web dev uses `http://127.0.0.1:8001`.

---

## 5. Data pipeline (`daily-ingest.yml`)

1. **Harvest.** `fetch_from_sources()` runs every name in `settings.ingest_sources`. A failing source is logged and skipped.
2. **Admission gate** (`sources/admission.py`) decides **before storing** whether a paper deserves a place: `score = 0.5·significance + 0.5·interest`.
   - *Significance* = max(community upvotes/points, OpenAlex track record: max author h-index 75% + citations 25%), from `sources/openalex.py`. OpenAlex merges published papers under the venue DOI, so works are matched by the arXiv DOI **or** an arxiv.org location. Don't "fix" this back to DOI-only.
   - *Interest* = max(category affinity, focus-query term match, semantic ≥ 0.5). Affinity = configured scope at 0.5, raised by readers' saves/likes/expands (last 90 days); skips never create interest.
   - Outcomes:
     - **admit**: interest > 0, significance ≥ 0.35 and score ≥ 0.45, or a viral community trend;
     - **reject**;
     - **defer**: interesting, but OpenAlex hasn't indexed it yet. Deferred papers wait in `pending_papers`, are re-scored every run, and expire after 14 days.
   - *Semantic interest* (`admission_reranker_enabled`, Fireworks `qwen3-reranker-8b`, `sources/reranker.py`) only ever RAISES interest. Don't add generic scope queries: a reranker judges "does this answer the query", it isn't a topic classifier (generic queries scored core LLM papers 0.01–0.08). No reader signal means no calls.
3. **Merge-upsert** (`sources/store.py`). Duplicates collapse by arXiv ID: `sources[]` is a union, `community_upvotes` takes the max, and the first non-empty value wins for metadata.
4. **Select** (`sources/selection.py`). Trending papers come first, then round-robin by primary category, capped by `MAX_CARDS`.
5. **Basic card** (`generate_paper_card`) so the feed always has something. It's built from the clean arXiv abstract (`classify_abstract`) or salvaged from sections (`classify_sections`), whichever candidate is cleanest. **The harvest never stores a card that fails the quality gate**: such a paper stays uncarded.
6. **Repair** (`repair_unfit_cards(db, include_llm=True)`). Unfit non-LLM cards are rebuilt from the abstract. Cards that are still unfit, and LLM cards that fail the gate, are **deleted**. The paper stays and goes back to the uncarded backlog.
7. **LLM upgrade** (`process_paper_full_pipeline`) of `deterministic-v1` cards, newest published first:
   - Full text from `fetch_and_parse_paper`: **arxiv.org/html first** (same day), **ar5iv** as a fallback (weeks behind; never make it primary).
   - The Fireworks LLM must return evidence `{section_id, quote}` for the hook and every bullet. `OverlayPayload` validates it; a malformed answer is re-prompted with the errors.
   - `verify_card` fuzzy-matches each quote against the full section text and checks that every number appears in the cited text. An ungrounded answer is re-prompted with the failures. At most `MAX_OVERLAY_ATTEMPTS = 3`.
   - Status: `verified` (first try), `repaired` (after a retry), `abstract_only_fallback` (still failing, i.e. flagged).
   - `full_document.grounding = {score, checked_claims, ungrounded, attempts, verifier}`.
   - **Reasoning model** (`minimax-m3p1-flash`): always send `reasoning_effort=settings.fireworks_reasoning_effort` ("low"). Uncapped, it spent ~10.6k of 12k tokens thinking and the JSON came back truncated or missing.
   - The HTTP timeout is `settings.fireworks_timeout_seconds` (240). A 60 s timeout once made the LLM step fail silently for two weeks.
   - **Readability lint** (`readability.py`): full-sentence hook, sentences ≤ 32 words, acronyms spelled out, no math in prose. It runs through the same repair loop, and grounding always wins over style. Prompt `v2` (plain-English) is the default; `v1` is the terse original.
   - An LLM card that fails the quality gate is replaced by the basic card.
8. **Eval + cache.** `grounding_eval` re-verifies stored cards (it doesn't trust the stored status) and writes the step summary. Then `bump_generation()` invalidates the Redis cache.

### Card quality gate (`card_quality.py`)

A card is unfit if:
- the hook is a section heading;
- it contains author or affiliation text (∗†, emails/URLs, "University of", "Name1,2" superscripts; case-sensitive, so `GPT4` doesn't match);
- the hook is over 260 characters or under 6 words;
- a bullet has fewer than 5 words or ends in "( Fig.";
- the same text appears in several layers, or the hook is repeated as a bullet.

New failure modes get a test built from the real card (`tests/test_card_quality.py`) before the check changes. Non-LLM cards are `summary`, never `verified`. The status isn't shown in the UI.

---

## 6. Feed and ranking

- **`GET /v1/streams/{all|<query_id>}/papers`** takes `sources`, `sort` (`relevance|newest|trending|cited`), `q`, `cursor` and `limit`, and returns `{items, next_cursor, total}`. Web and mobile both use it, with infinite scroll.
- **All Papers, `relevance`** = `stream_feed.hot_score`: `0.35·ln(1+upvotes) + 0.25·ln(1+citations) − 0.3·age_days`. The SQL in `routers/feed.py` mirrors it, so change both together and keep `test_hot_score_puts_fresh_papers_first` green. Recency must dominate: the owner's complaint was "I'm seeing only old ones".
- **A focus stream, `relevance`**: cosine similarity between the paper embedding and the stream's query embedding, blended with the user's taste vector, plus 0.25·ts_rank when searching.
- `/v1/feed` (the older personalised feed) has the filter param `categories` (comma-separated, not `category`); `limit` ≤ 50.
- **Web caches**: FeedList persists a `knownItems` pool (localStorage `lekt-known-items`) and per-stream pages (sessionStorage `lekt-feed-cache:*`). It renders the cache immediately, then refetches. Anything that counts or looks up papers must use `knownItems` or `/v1/stats`, never the `items` prop (always `[]`).

---

## 7. Subsystems

### Adding a paper source

Current sources: `huggingface` (Daily Papers, upvotes + code links), `hackernews` (arXiv links on HN via Algolia, points as upvotes, 7-day lookback) and `arxiv` (OAI-PMH over `settings.arxiv_categories`). Semantic Scholar is used for citation counts only.

A source is a class in `app/services/sources/<name>.py` with `async fetch(days_back: int) -> list[HarvestedPaper]`:
- Key records by canonical arXiv ID (`normalize_arxiv_id`); a source without arXiv IDs must map to them or be skipped.
- Set `source="<name>"`, and put community signal in `upvotes` (it drives selection).
- Enrich missing metadata via `sources/arxiv_api.py`.
- Inject an `httpx.AsyncClient`, keep a pure `parse_*()`, and test it with fixture JSON and `httpx.MockTransport`.
- Register the source in `sources/__init__.py::fetch_from_sources` and in `settings.ingest_sources`, and document it in `app/config.py`.

### LLM eval (`llm_eval.py`)

This runs the real pipeline (no DB writes) on `evals/dataset.json`. It compares the first attempt with the result after the repair loop: pass rate, claim faithfulness, numbers missing from the paper, schema validity, readability, attempts and latency. It **costs money (R5)**.

```bash
cd apps/api && .venv/bin/python -m app.services.llm_eval --concurrency 4 --prompt v2
#   → evals/results/latest.json + evals/RESULTS.md
```

### Auth (Google sign-in)

The OAuth code flow runs **on the API** (`routers/auth.py`) and mints a Lekt session JWT (HS256, `JWT_SECRET`, 30 days); clients never hold a Google secret.
- Flow: `GET /v1/auth/google/start?redirect_uri=<allow-listed>` → Google → `/v1/auth/google/callback` → `302 <redirect_uri>#token=…`. `GET /v1/auth/me` returns the user.
- Signing in is optional: with no token the request runs as the shared anonymous user. A token that is sent must be valid. `X-User-Id` is honoured only when `JWT_SECRET` is unset (dev).
- Redirects must be in `settings.auth_redirect_allowlist` (web `/auth/callback`, `lekt://auth`).
- SSE `/v1/sync/stream` can't send headers, so it's still anonymous.

### Redis (Upstash): cache + rate limits

`upstash.py` talks REST over httpx. Every call fails open, with a 30 s circuit breaker. With no `UPSTASH_REDIS_REST_URL`/`_TOKEN`, cache and limits are off.
- **Cache** (`cache.py`): `/v1/stats`, `/v1/papers/{id}`, `/v1/feed?q=`. Only non-personalised responses are cached; the ranked stream feed isn't. Values carry a *generation*, so `bump_generation()` (one `INCR`) invalidates everything. Responses carry `X-Cache: HIT|MISS`. Measured: 4–5× lower server time on a hit (README "Performance & caching").
- **Rate limits** (`middleware.py`): per IP, 60 s window. `/v1/auth/*` allows 20/min and other `/v1` 240/min; `/health*` is never limited.
- Every response has `Server-Timing: app;dur=<ms>`.
- Tests never touch real Redis: `conftest.py` disables it, and `tests/test_redis_layer.py` has a `FakeUpstash`.
- Render, Supabase and Upstash are all in Ohio. Keep them co-located: a cross-ocean hop (~150 ms per query) costs more than the cache saves.

### Observability (Sentry + Vercel Analytics)

- **Sentry** (org `jeeva-md`; projects `lekt-api` and `lekt-web`). Errors, tracing (10% in production, 100% in dev) and logs.
  - API: `app/observability.py::init_sentry`, called first in `create_app()`. Off when `SENTRY_DSN` is unset. `tests/conftest.py` sets `SENTRY_DSN=""` so tests never report (`test_test_suite_never_reports_to_sentry`).
  - Web: `src/instrumentation-client.ts`, `src/sentry.{server,edge}.config.ts`, `src/instrumentation.ts`, `src/app/global-error.tsx`, `withSentryConfig` in `next.config.ts`. Off when `NEXT_PUBLIC_SENTRY_DSN` is unset. Session Replay only on errors (text and media masked).
  - **Privacy:** `user_info`/`userInfo` collection is off (no IPs or identities). `src/lib/sentryShared.ts` scrubs the `#token=` session JWT from URLs and breadcrumbs: keep it when touching the auth callback.
  - Readable web stack traces need `SENTRY_AUTH_TOKEN` in the Vercel build env (source map upload). Without it, client frames are minified.
- **Vercel Web Analytics + Speed Insights**: `<Analytics />` and `<SpeedInsights />` in `src/app/layout.tsx`. They must also be enabled in the Vercel dashboard; locally their scripts 404 (expected).
- **Product engagement** is first-party: `user_interactions` (like/save/expand/dwell/skip per paper).

---

## 8. Deploying

- **Push** (only after the owner's OK, R1). `GH_TOKEN` is in the env:
  `git -c credential.helper= -c credential.helper='!gh auth git-credential' push origin master`.
  A push to `master` redeploys Render and Vercel. Afterwards, confirm `/health` reports the new SHA (`deploy-smoke.yml` does this too).
- **Android APK**:
  1. Bump `expo.version` and `android.versionCode` in `apps/mobile/app.json`, then push.
  2. Run `gh workflow run android-apk.yml --ref master -f release_tag=vX.Y.Z`.
  3. Allow about 20 min; the signing key lives in CI secrets, so the APK updates the installed app in place.
- **Manual ingest**: `gh workflow run daily-ingest.yml -f max_cards=10`. It costs money (R5), roughly 25 LLM calls per 10 cards.
- **Card cleanup**: `gh workflow run repair-cards.yml -f apply=false` first (dry run), then `apply=true` once the owner is OK with the result (R4).
- **Secrets** (names only): `DATABASE_URL`, `FIREWORKS_API_KEY`, `SEMANTIC_SCHOLAR_API_KEY`, `OPENALEX_API_KEY`, `JWT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `SENTRY_DSN` (Render), `NEXT_PUBLIC_SENTRY_DSN` and `SENTRY_AUTH_TOKEN` (Vercel), `ANDROID_KEYSTORE_*`, `ANDROID_KEY_*`. They live in Render env and GitHub Actions secrets; the agent's token can't read Actions secrets (403). Workflow logs print `Database host:` so you can confirm which DB a run hit.

---

## 9. Pitfalls already paid for

- **Silent LLM failure.** For two weeks every LLM card fell back to raw PDF text labelled "verified" (60 s timeout + uncapped reasoning). Now there's the quality gate, the `summary` status, and the ingest fails when fewer than 50% of upgrades are grounded. Don't weaken any of these.
- **A stale `DATABASE_URL` secret** once made a manual ingest write to the old Tokyo DB. Check the `Database host:` line in the run log.
- **Render free tier sleeps** after ~15 min idle (cold start 25–50 s), and `keep-alive.yml` doesn't fix it (GitHub runs the cron every 5–9 h). Clients must render cached data first and fetch in the background.
- **arXiv's OAI feed misdates re-ingested old papers.** `1906.07774` (June 2019) came back with `<created>2026-11-20</created>`, so 440 of 1,346 local papers showed the wrong year and ranked as new. Every source date now goes through `arxiv_harvester.plausible_published_at` (never later than the month after the arXiv ID's YYMM), and the merge-upsert keeps the earliest date (`LEAST`). Don't trust `created` or a source's "today" fallback.
- **No placeholder numbers in the UI.** `read_time_minutes` comes from `papers.word_count` (parsed full text, set by the ingest), or is null and the clients hide it. `audio_duration_sec` is estimated from `audio_script` (`reading_time.py`). Every card once showed "12 min / 58 s".
- **Vercel-only build step in `@sentry/nextjs`.** On Vercel builds (not local, not CI) the plugin writes `src/app/sentry-tunnel/route.js` unless a route exists, and that untyped file failed `next build` twice, so the site silently stayed on an old commit while the API deployed. Keep `src/app/sentry-tunnel/route.ts`. To reproduce Vercel locally: `VERCEL=1 VERCEL_ENV=production npx next build`. After a push, check the Vercel commit status, not just that the page returns 200.
- **The arXiv export API rate-limits** (429). `sources/arxiv_api.py` retries with backoff; before that, a 429 left every Hugging Face record uncategorised and the gate rejected them all.
- **Figures are often SVG.** RN `Image` can't render SVG on Android, so mobile uses `expo-image`.
- **Local CORS**: the API allows `localhost:3000` and the prod origins; set `CORS_ORIGINS` for other ports.
- **The mobile splash is dark** (`#121110`) in both themes because the mark is cream; `tests/mobile.test.mjs` pins this.
- **`gh run watch` / long builds**: run them in the background and wait for completion; don't poll in a tight loop.
