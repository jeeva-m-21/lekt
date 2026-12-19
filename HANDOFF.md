# HANDOFF — state of work

**Last updated:** 2026-12-19 (Upstash Redis live at `Cache generation: 5`; web `streamCache` + empty-section hiding + `section_extractor` figure/URL fixes committed; `daily-ingest.yml` regenerating `2612.26424,2612.28743,2612.23815`). **Read [`AGENTS.md`](AGENTS.md) first**: its §1 rules apply to every session.

This file is the only place for in-flight state. Keep it short and current, and rewrite it at the end of every session using the template at the bottom:
- move finished items into "Recently shipped", with evidence;
- drop anything older than a few weeks (git history keeps it).


## Current state

| | |
| :-- | :-- |
| `master` | `5042cab` + web/API bug-fix commits (`streamCache`, empty-section hiding, `section_extractor` URL/figure fixes). |
| Prod DB | New Supabase DB (`aws-1-us-east-2.pooler.supabase.com`), `24` cards checked (`0` unfit) after run `50478091842` (`5/5` HTML upgrades grounded, `grounding=1.0`, `99.4%` claim faithfulness `308/310`, `Cache generation: 5`). |
| Tests | API 234 passed / 6 skipped, web 7/7 (`node --test apps/web/tests/*.test.mjs`), mobile 36/36, web + mobile + shared typechecks clean, `VERCEL=1 next build` green. |
| Android | **v0.5.3 installed builds are still behind the API** (see Open). |

## Recently shipped (2026-12-19, reader & cache fixes)

1. **Web `sessionStorage` sticky 0-card fix:** added `apps/web/src/lib/streamCache.ts` + `tests/streamCache.test.mjs`, wired into `FeedList.tsx` — evicts/refuses empty `{items: [], total: 0}` snapshots and revalidates entries older than 60s while preserving scrolled pages when top IDs match.
2. **Web reader empty-section hiding:** `apps/web/src/lib/paperViewAdapter.ts` (+ `tests/paperViewAdapter.test.mjs`) drops empty sections in both `full_document` and fallback modes and renumbers fallback sections sequentially (fixes blank headers in reader + TOC).
3. **API figure extraction & URL resolution:** `apps/api/app/services/section_extractor.py` (+ `tests/test_sprint2_pipeline.py`) skips `<figure>` entries without an image URL (e.g. inline `<svg class="ltx_picture">` / `<table>` captions) and ensures relative figure URLs keep the arXiv ID segment when `base_url` lacks a trailing slash.
4. **Verified live `daily-ingest.yml` run `50478091842`:** Upstash Redis connected (`Cache generation: 5`), 7 new basic cards created, 5/5 HTML cards upgraded with `muse-ember-1.1` (`grounding=1.0`, `92.3%` card pass rate, `99.4%` claim faithfulness `308/310`).

## Recently shipped / Ready locally (2026-12-18, egress + bot protection)

1. **Eliminated 12×/day `full_document` table scans in ingest:** `card_repair.py` now checks only card text fields + `full_document IS NOT NULL` without pulling `full_document` or `Paper.embedding` (`test_card_repair_query_defers_heavy_columns`); `grounding_eval.py` skips `audio_script`/figures and accepts `--since-hours` (`daily-ingest.yml` runs `--since-hours 24` daily and full-table Mondays / manual dispatch).
2. **Reduced API Postgres egress & added caching:** `feed.py` defers `Paper.embedding`, `Paper.abstract`, `Paper.search_tsv`, and `Paper.concepts` on `/v1/papers/{id}`, `/v1/streams/*/papers`, `/v1/feed?q=`, and `/v1/audio/{id}.mp3`; `/v1/streams/all/papers` is now cached in Redis (`cache_ttl_stream = 600`) and emits `Cache-Control` alongside `/v1/papers/{id}` and `/v1/stats`; `_FEED_CACHE_TTL_SEC` raised `60s → 600s`; web `PaperDetailLoader.tsx` now reads `lekt-stream-cache:` too.
3. **Anti-scraping guardrails:** added `GET /robots.txt` (`Disallow: /`) and `apps/web/src/app/robots.ts`, hid `/docs`/`/redoc`/`/openapi.json` by default (`expose_openapi_docs=False`), blocked known AI/SEO scraper UAs on `/v1/*` (`403`), lowered general rate limit `240 → 60/min` with a `20/min` heavy bucket (`/v1/papers/*` and `?q=`), and capped anonymous `offset >= 300` before querying Postgres.
4. **Human Substack-style `v3` prompt + source-aware curation + cleaner figures:** added `SYSTEM_PROMPT_V3` (default `llm_prompt_version="v3"`), banned-phrase readability lint (`readability.py`), `source_context` (`sources`, `upvotes`, `code_url`) + `editorial_note` in `full_paper_pipeline.py` & `daily-ingest.yml`, scored hero-figure selection (`select_hero_figure` penalizing icons/logos), and `referrerPolicy="no-referrer"` on Web figure `<img>` tags.
5. **Audio kept intact:** MP3s stay on Render local disk (`/app/audio_cache`, 0 Supabase egress), and `audio_script` (~0.8 KB) is unchanged so shared schemas stay intact.
6. **Eliminated double LLM calls & false ingest failures (pending push):** `harvest_and_generate_cards(..., use_llm=False)` in `daily-ingest.yml` stops `CardLLMClient` from generating old-prompt `verified` cards without `full_document`, `llm_attempted` excludes HTML-less skips from the `<50% grounded` failure check, and `daily-ingest.yml` adds `permissions: contents: read`, `pip` cache, and explicit `HARVEST` logic.

## Recently shipped (2026-12-12, from the external code review + feed-quality report)

Source: the owner's `lekt-review-fixes.patch` (applied as-is: collection takeover S1, unknown-paper batches S4, cross-user taste S5/S6, size limits S13, F2/F3/F7, atomic audio) plus:

1. **Auth.** Every token has `typ` (`session`/`guest`/`oauth_state`/`app_code`); an OAuth state can't be used as a session or vice versa. Web sign-in sends a random `client_state`, the callback rejects a mismatch (login CSRF, S7). `lekt://` redirects now require a PKCE `code_challenge` and get a 2-minute one-time code, exchanged at `POST /v1/auth/app/exchange` (S8). Callback rejects `//host` return paths.
2. **No more shared anonymous account (S2).** Tokenless writes get 401; tokenless per-user reads are empty. Signed-out browsers get a per-device guest JWT (`POST /v1/auth/guest`, no DB row until first write). `POST /v1/auth/merge-guest` moves guest data into the account on sign-in (DB test covers it).
3. **No fake successes (S3, R5).** `db_fallback_to_mock` now defaults to **false**; a global handler turns DB errors into 503 + Retry-After, so clients keep their retry queues and mock cards are never served as the feed. Local `.env` still opts in.
4. **Rate limit (S11)**, measured on prod: a spoofed `cf-connecting-ip` gets 403 from Cloudflare (safe), but a rotating `true-client-ip` walked past the 20/min auth limit. Key is now `cf-connecting-ip`, else the last X-Forwarded-For hop. Audio has its own 10/min limit + a per-paper synthesis lock (S10).
5. **Sync.** Saved (`save`) and Queue (`bookmark`) are separate (`saved` flag in `paper_states`, F5); incremental `/sync/delta` replays only papers touched since the cursor (R2); in-memory stores no longer written on the DB path (R1). Web: fetch-based authenticated SSE (S9), full sync on load and on sign-in with server-clock cursor (F4), applies collections/items/streams from the delta.
6. **Collections (F1, F6).** `DELETE /v1/collections/{id}` and `/items/{paper_id}` (soft delete). Web creates collections with UUIDs on the server, migrates old slug collections (and their papers/notes/tags) once, removes items when unticked.
7. **Shared helpers (Q3):** `app/db_common.py` replaces 4 copies of `_ensure_user`/`_normalize_ts`/`_utcnow`. `/papers/{id}` and `/audio` work without a DB (F9). Fallback-hash stream embeddings are flagged and re-embedded on next read (R3).
8. **Feed quality.** Root cause of stuck fallback cards found in run logs: each run made 2 new basic cards then upgraded the 2 *newest*, i.e. the same 2, so older ones were never upgraded. `select_cards_for_llm_upgrade` now takes half newest, half oldest waiting (30 days), and a card whose attempt stored nothing waits 20 h (`paper_cards.llm_attempted_at`). LLM cards must fill all four sections before storing. Hot score pushes `repaired` back 1 day and `summary`/`abstract_only_fallback` 10 days (Python + SQL). Readability lint flags hooks over 20 words; prompt gets per-paper-type guidance (survey/benchmark/position) + hook proofreading; `full_document.paper_type` stored.
9. **Web reading experience.** Empty sections are hidden; "Breakdown · Nm" shows card time, the paper time stays in the reader only; a quiet "· Abstract only" in the meta line of summary cards (**owner: check this fits E10, it's easy to remove**); a "You're caught up" separator before papers older than a week.
10. **Measuring PDF exits (U7).** New interaction types `open_pdf`, `open_original`, `open_full_text`, `section_view` (with `detail`), `audio_play`, `audio_complete`, `feed_end` (migration 0008; zero taste weight). Web sends them.
11. **Hygiene:** removed the `images` wildcard (S12), added frame/nosniff/referrer/permissions headers + a minimal CSP (Q1), untracked `lekt_api.egg-info` (Q6), replaced deprecated `escape()`.

## Open: needs the owner

- [ ] **Android must be updated before people use it signed in** (next session's first job): installed APKs (a) sign in via `lekt://auth` without PKCE → now 400, and (b) send writes without a token → 401, so the outbox keeps (not loses) events until a new APK. Plan: PKCE sign-in + `/app/exchange`, guest token, `expo-secure-store` for the token (Q2), wait for the session before the first fetch (F8), hide empty sections, card time, "Abstract only", reader events, caught-up marker; then v0.6.0 APK (release needs the owner's OK).
- [ ] **Verify regenerated HN cards:** confirm `2612.26424`, `2612.28743`, `2612.23815` moved to `verified`/`repaired` with `full_document` after the dispatched `daily-ingest.yml` run.
- [ ] Earlier items still open: Sentry/Vercel analytics env, pause old Tokyo project, rotate credentials.

## Next steps (in priority order)

1. Android update (above).
2. Browser-check the web changes on the live site (Playwright): sign in, save to a collection on two browsers, caught-up marker, empty-section hiding.
3. Not done from the reports: R4 (Redis pub/sub for sync — single instance today), Q4 (split `FeedList.tsx`, web lint/tests), Q5 (landing F/A single-key shortcuts, FAQ visible without JS), section relabelling per paper type in the UI, onboarding interests (F3), ruff in CI (`ruff check --select F` is clean; full rules report ~88).

---

## Ideas backlog: infra (not decided, discuss with the owner first)

Ordered by value for effort. Each needs the owner's OK (E4: no new services without it).

| # | Idea | Why | Effort / cost |
| :-- | :-- | :-- | :-- |
| I1 | **Uptime monitor** on `/health/ready` every 5 min (Sentry Uptime or UptimeRobot) | Alerts when the API or DB is down; the 5-min ping also keeps the Render free tier from sleeping (fixes cold starts) | ~10 min, free |
| I2 | **Sentry Cron monitor** for `daily-ingest.yml` (check-in at start/end) | Alerts when the daily ingest didn't run, failed or ran too long, instead of finding out from a stale feed | ~30 min, free |
| I3 | **Sentry alerts → email/Discord** for new issues and error spikes | Errors are recorded but nobody is notified yet | ~10 min, free |
| I4 | **LLM token + cost logging**: record Fireworks `usage` per call in the ingest step summary (or Sentry AI monitoring) | Today daily token use is only an estimate (~0.7–0.8M/day); real numbers for cost control and the README | ~1 h, free |
| I5 | **DB backups**: weekly `pg_dump` from a GitHub Action to private storage (e.g. Cloudflare R2) | Supabase free tier has no point-in-time recovery; one bad repair or migration could lose the corpus | ~1 h, free tier |
| I6 | **Object storage for audio** (`audio_cache/` → R2 or Supabase Storage) | Render's disk is wiped on every deploy, so generated MP3s are lost and re-generated | ~2 h, free tier |
| I7 | **Staging**: Vercel preview deploys + a Supabase branch (or a second free project) wired to PR builds | Test migrations and pipeline changes without touching prod data (R4) | ~half a day |
| I8 | **CDN caching for public reads**: `Cache-Control`/`s-maxage` on `/v1/papers/{id}` and `/v1/stats`, ISR for paper pages on Vercel | Faster first loads, fewer hits on the sleeping Render instance | ~2 h, free |
| I9 | **Load test** (k6) against a staging API: p50/p95 at N concurrent readers | Real scalability numbers for the README / resume | ~2 h, free |
| I10 | **Secrets hygiene**: rotate DB/Upstash creds (already open above), GitHub `production` environment with required reviewers for `daily-ingest.yml` | Limits blast radius of a leaked token on a public repo | ~1 h |
| I11 | **Paid Render instance** (~$7/mo) | Removes cold starts entirely; I1 is the free alternative | money |

---

## Template for the next update

```
**Last updated:** YYYY-MM-DD
## Current state        — master SHA, what's deployed, test counts, anything broken
## Recently shipped     — what changed, and the evidence (run IDs, curl output, test counts)
## Open: needs the owner — decisions, secrets, paid runs, destructive actions
## Next steps           — ordered, each small enough for one session
```
