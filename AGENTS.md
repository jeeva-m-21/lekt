# AGENTS.md — Lekt

Orientation for coding agents (and humans) picking up this repo. Read this first, then `README.md`
for the product pitch, `spec.md` for the original design, `backlog.md` for the sprint plan.

## What Lekt is

A daily research-paper feed with a two-layer reader. Every morning papers are harvested from several
sources, parsed losslessly from LaTeXML HTML, turned into short PMRC cards (Problem · Method ·
Results · Caveats) by an LLM, **verified against the paper text**, and served to a web app and an
Android app.

| Surface | Where | Deploys |
| :-- | :-- | :-- |
| Web (Next.js 15) | https://lekt.jeeva.website | Vercel, auto on push to `master` |
| API (FastAPI) | https://lekt.onrender.com (`/docs` for OpenAPI) | Render free tier, auto on push to `master`; runs `alembic upgrade head` at boot |
| Android (Expo SDK 52) | GitHub Releases `lekt-vX.Y.Z.apk` | `android-apk.yml`, **manual** (see Deploy) |
| CI | `.github/workflows/ci.yml` | every push/PR: API tests + migrations up/down/up on pgvector, web typecheck + build, mobile typecheck + tests |
| Post-deploy smoke | `.github/workflows/deploy-smoke.yml` | push to master: waits for `/health` version == pushed SHA (Render `RENDER_GIT_COMMIT`), checks `/health/ready`, feed, web |
| Security | `codeql.yml`, `.github/dependabot.yml` | CodeQL on push/PR + weekly; grouped Dependabot PRs (Expo/RN ignored — upgrade with `npx expo install --fix`) |
| Daily ingest | `.github/workflows/daily-ingest.yml` | GitHub Actions cron 06:00 UTC + manual dispatch |
| DB | Supabase Postgres + pgvector (prod), Docker `pgvector:pg16` on `:55432` (local) | Alembic migrations |

## Repo map

```
apps/api/                      FastAPI + SQLAlchemy async + Alembic (Python 3.12+)
  app/routers/feed.py          /v1/feed (ranking, ?categories=, ?q= full-text), /v1/papers/{id}, /v1/stats, audio
  app/services/sources/        PAPER SOURCES (pluggable) — see "Adding a paper source"
  app/services/arxiv_harvester.py   arXiv OAI-PMH harvester + HarvestedPaper dataclass (the source contract)
  app/services/ingest_runner.py     harvest → merge-upsert → select → deterministic cards
  app/services/paper_parser.py      FULL-TEXT PROVIDERS (arxiv.org/html → ar5iv) + LaTeXML parser
  app/services/section_extractor.py same provider chain + PDF/abstract fallback, for the basic card path
  app/services/full_paper_pipeline.py  LLM overlay (Fireworks) + GROUNDING GATE (validate → verify → re-prompt)
  app/services/grounding_verifier.py   fuzzy quote match + numeric-token check, score
  app/services/grounding_eval.py       offline eval: `python -m app.services.grounding_eval [--json]`
  app/services/ranking.py, taste_updater.py   RRF hybrid ranking, MMR, user taste vectors from save/like/skip
  alembic/versions/            0001 schema · 0002 full_document · 0003 paper sources/upvotes/FTS · 0004 pending_papers
  tests/                       pytest (asyncio_mode=auto); conftest overrides DB → mock fixtures
apps/web/                      Next.js 15 App Router, Tailwind, KaTeX
  src/app/page.tsx             landing (src/components/landing/LandingPageClient.tsx)
  src/app/feed/page.tsx        feed shell; renders FeedList with items=[] on purpose (no SSR wait on cold API)
  src/components/FeedList.tsx  feed state: knownItems pool (persisted), /v1/stats counts, queue/library
  src/components/brand/LektMark.tsx   THE logo — reuse it, don't inline new SVG marks
apps/mobile/                   Expo SDK 52 / RN 0.76 / expo-router
  app/(tabs)/feed.tsx, queue.tsx, library.tsx, app/paper/[id].tsx (reader)
  src/lib/feedData.ts (API client, cache), paperDoc.ts (full_document → reader model), offlineStore.ts (SQLite)
  src/lib/theme.ts             colours + FONTS (embedded TTFs in assets/fonts)
  assets/icon.png, adaptive-icon.png, splash-icon.png   generated from the LektMark SVG
packages/shared/               Zod schemas + TS types shared by web and mobile (`@lekt/shared`)
```

## Commands

`make help` wraps the common ones (`make setup|db|migrate|api|api-docker|web|test|typecheck|check`).

```bash
# API
cd apps/api && .venv/bin/python -m pytest -q            # whole suite, ~1s, no network
docker compose up -d                                     # local Postgres on :55432 (from repo root)
cd apps/api && CORS_ORIGINS='["http://localhost:3005"]' .venv/bin/uvicorn app.main:app --port 8001
docker compose --profile api up --build api               # production image locally (redis/minio: --profile extras, unused)
# Probes: GET /health (liveness + deployed commit), GET /health/ready (SELECT 1, 503 when DB down)
#   apps/api/.env points DATABASE_URL at the local Docker DB. Web dev uses http://127.0.0.1:8001.

# Web
cd apps/web && npx tsc --noEmit -p .                     # typecheck (no unit tests; ESLint not configured)
cd apps/web && WATCHPACK_POLLING=true npx next dev -p 3005   # polling avoids EMFILE watcher crashes here

# Mobile
cd apps/mobile && npm test                               # node --test tests/*.test.mjs (needs Node 22+/24)
cd apps/mobile && npx tsc --noEmit -p .

# pnpm is not on PATH on the dev box: use `npx -y pnpm@9 <cmd>` (lockfile is pnpm 9)
```

## Data pipeline (daily-ingest.yml)

1. **Harvest** — `fetch_from_sources()` runs every name in `settings.ingest_sources`. One failing
   source is logged and skipped, never fatal.
2. **Admission gate** — `sources/admission.py` decides **before storing** whether a paper deserves a
   place: `score = 0.5·significance + 0.5·interest`.
   - *significance* = max(community upvotes/points, OpenAlex track record: max author h-index 75% +
     citations 25%) — `sources/openalex.py`. OpenAlex merges published papers under the venue DOI, so
     works are matched by the arXiv DOI **or** an arxiv.org location (don't "fix" this back to DOI-only).
   - *interest* = max(category affinity, focus-query term match). Affinity = configured scope at 0.5,
     raised by all readers' saves/likes/expands (last 90 days); skips never create interest.
   - Outcomes: **admit** (interest > 0, significance ≥ 0.35, score ≥ `admission_threshold` 0.45, or a
     viral community trend), **reject**, or **defer** — interesting but OpenAlex hasn't indexed it yet
     (lag 4–8 days > harvest window). Deferred papers wait in `pending_papers` (migration 0004,
     `sources/pending.py`) and are re-scored every run; expire after 14 days.
   - The run log prints `[admission]` lines with the reason for each top decision. Set
     `OPENALEX_API_KEY` (free) for budget beyond the keyless ~1000 calls/day per IP.
3. **Merge-upsert** — `sources/store.py` collapses duplicates by arXiv ID: `sources[]` is a union,
   `community_upvotes` the max, first non-empty wins for code_url/doi/categories/authors.
4. **Select** — `sources/selection.py`: upvoted (trending) papers first, then round-robin by primary
   category (by admission score within a category), capped by `MAX_CARDS`.
5. **Basic card** — `generate_paper_card` (deterministic-v1) so the feed always has something.
6. **Full paper** — `process_paper_full_pipeline(title, arxiv_id)`:
   - full text from `fetch_and_parse_paper`: **arxiv.org/html first** (same-day), **ar5iv** fallback
     (lags weeks; redirects new papers to /abs);
   - Fireworks LLM overlay must return evidence `{section_id, quote}` for the hook and every bullet;
   - `OverlayPayload` (Pydantic) validates; malformed → re-prompt with the errors;
   - `verify_card` fuzzy-matches each quote against the FULL section text and checks every number in
     hook/results/audio appears in cited text; ungrounded → re-prompt with the failures;
   - up to `MAX_OVERLAY_ATTEMPTS = 3`. Status: `verified` (first try), `repaired` (after a retry),
     `abstract_only_fallback` (= **flagged**, still failing). Never hard-code "verified".
   - `full_document.grounding = {score, checked_claims, ungrounded, attempts, verifier}`.
7. **Eval** — `python -m app.services.grounding_eval` re-verifies every stored card (doesn't trust
   stored status) and writes to the Actions step summary. Pre-gate cards have no citations → 0%; that
   baseline is honest, don't "fix" it by loosening the definition.

## Adding a paper source

Current sources (`settings.ingest_sources`): `huggingface` (Daily Papers, upvotes + code links),
`hackernews` (arXiv links on HN via the Algolia API, HN points as upvotes, metadata from the arXiv
Atom API, 7-day lookback), `arxiv` (OAI-PMH, everything in `settings.arxiv_categories`).
Semantic Scholar is used for citation counts (`sources/citations.py`), not discovery.

A source is a class with `async fetch(days_back: int) -> list[HarvestedPaper]`, living in
`app/services/sources/<name>.py`:

- Records are **keyed by canonical arXiv ID** (`normalize_arxiv_id`). The reader/LLM pipeline needs
  arXiv full text, so a source without arXiv IDs must map to them or be skipped.
- Set `source="<name>"`; put community signal (points, upvotes) in `upvotes` — it drives selection.
- If the upstream lacks categories/metadata, enrich via `sources/arxiv_api.py` (arXiv Atom API).
- Inject an `httpx.AsyncClient` for tests; keep a pure `parse_*()` function and test it with fixture
  JSON plus `httpx.MockTransport`. **Tests never hit the network.**
- Register it in `sources/__init__.py::fetch_from_sources`, add the name to `settings.ingest_sources`
  in `app/config.py`, document it in the module docstring there and in the landing copy if public.

## Auth (Google sign-in)

`app/routers/auth.py` runs the OAuth authorization-code flow **on the API** and mints a Lekt session
JWT (HS256, `JWT_SECRET`, 30 days). Clients never hold a Google secret:
`GET /v1/auth/google/start?redirect_uri=<allow-listed>` → Google → `/v1/auth/google/callback`
(code exchange, iss/aud/exp/nonce/email_verified checks, user upsert by email, id = uuid5 of the
Google `sub`) → `302 <redirect_uri>#token=…`. `GET /v1/auth/me` returns the session user.

- Signing in is optional: no token → shared anonymous user (`allow_anonymous`); a token that is
  sent must be valid (401 otherwise). `X-User-Id` is only honoured when `JWT_SECRET` is unset (dev).
- Redirect targets must be in `settings.auth_redirect_allowlist` (web `/auth/callback` prod + local,
  `lekt://auth` for Android).
- Web: `src/lib/auth.ts` (localStorage `lekt-session`, `authHeaders()` on user-scoped calls),
  `src/app/auth/callback/page.tsx`, `src/components/AccountButton.tsx` in the sidebar.
- The SSE `/v1/sync/stream` can't send headers, so it is still anonymous; `/v1/sync/delta` is authed.
- Google Cloud OAuth client (type "Web application") authorised redirect URI:
  `https://lekt.onrender.com/v1/auth/google/callback` (+ `http://127.0.0.1:8001/...` for local).
- Don't use `pkill -f <pattern>` from a shell whose own command line contains the pattern: it
  kills itself (exit 144). Kill by PID.

## Deploying

- **Push**: the owner's fine-grained token is in `GH_TOKEN` (env); push through the gh helper so it
  is never printed: `git -c credential.helper= -c credential.helper='!gh auth git-credential' push origin master`.
  Pushing to `master` redeploys Render + Vercel. The repo is **public**: pushing = publishing. Get the
  owner's explicit OK first.
- **Android APK**: not built on push. Bump `expo.version` + `android.versionCode` in
  `apps/mobile/app.json`, push, then `gh workflow run android-apk.yml --ref master -f release_tag=vX.Y.Z`
  (or push a `v*` tag). ~20 min; release signing key lives in CI secrets, so the APK updates the
  installed app in place. `apps/mobile/android/` is local prebuild output — never commit it.
- **Migrations**: add an Alembic revision; Render applies it at boot. Prefer storing new per-card data
  inside the `full_document` JSONB when it doesn't need querying (no migration needed).
- **Secrets** (names only): `DATABASE_URL`, `FIREWORKS_API_KEY`, `SEMANTIC_SCHOLAR_API_KEY`, `JWT_SECRET`,
  `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (Render env), `OPENALEX_API_KEY` (optional, Actions),
  `ANDROID_KEYSTORE_*`, `ANDROID_KEY_*`. Never write values into the repo, logs or MCP args. No
  Fireworks key exists locally — LLM paths are tested with monkeypatched fakes.

## Pitfalls already paid for

- **Render free tier sleeps** after ~15 min idle; cold start 25–50 s. `keep-alive.yml` cron is set to
  every 10 min but GitHub runs it every 5–9 h — it does not keep the API warm. Real fix: an external
  5-min pinger (UptimeRobot / cron-job.org) or a paid instance. Clients must tolerate cold starts:
  web/mobile render cached data immediately and fetch in the background.
- **Figures are often SVG**. RN `Image` can't render SVG on Android → mobile uses `expo-image`.
- **Web `/feed` gets `items=[]`** by design; anything that counts or looks up papers must use the
  `knownItems` pool / `/v1/stats`, not the prop (this bug once made every sidebar count 0).
- **`/v1/feed` filter param is `categories`** (comma-separated), not `category`. `limit` max 50.
- **Local CORS**: API allows `localhost:3000` + prod origins; set `CORS_ORIGINS` for other ports.
- **ar5iv** is not current; don't reintroduce it as the primary full-text source.
- Mobile splash is dark (`#121110`) in both themes because the mark is cream — `tests/mobile.test.mjs`
  pins this.

## Conventions

- TDD: write the failing test first, then the smallest change. API tests: `apps/api/tests/test_*.py`.
- Verify for real before claiming done: test output, a curl against the API, a Playwright screenshot
  for web UI. Report what was and wasn't verified.
- Keep changes inside existing architecture; no speculative abstractions.
- Commit messages: `feat(api): …`, `fix(web): …`, `chore(mobile): …` (scope = app).
- Brand: obsidian `#121110`, paper `#F4F1EA`/`#FAF8F4`, amber `#E5A93C`; serif display + sans body.
