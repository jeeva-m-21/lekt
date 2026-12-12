# Subsystems: sources, LLM eval, auth, Redis, observability

(Moved out of AGENTS.md to keep always-loaded context small.)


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
