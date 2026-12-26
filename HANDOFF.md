# HANDOFF — state of work

**Last updated:** 2026-12-26 (Click-to-Verify, duplicate-collection fix, Compact/Original read time, README rewrite, and Grafana Panel 10 `last_over_time` fix ready locally — **not committed/pushed yet**). **Read [`AGENTS.md`](AGENTS.md) first**: its §1 rules apply to every session.

This file is the only place for in-flight state. Keep it short and current, and rewrite it at the end of every session using the template at the bottom:
- move finished items into "Recently shipped", with evidence;
- drop anything older than a few weeks (git history keeps it).

## Current state

| | |
| :-- | :-- |
| `master` | `8088a83` deployed on Render & Vercel (`deploy-smoke.yml` green). **Local working tree has unpushed changes** (see Ready locally below). |
| Prod DB | Supabase Postgres (`aws-1-us-east-2.pooler.supabase.com`), `35` cards checked (`0` unfit) in run `51365631661`. Upstash Redis active (`Cache generation: 25`). |
| Observability | **Grafana Cloud** (`lekt-api-prod`, 10 live panels) via zero-dependency OTLP/HTTP JSON exporter in `apps/api/app/metrics.py` (0 DB egress). Snapshot `15:19–15:24 UTC`: `p50 32.6 ms`, `p95 252.7 ms`, `p99 450.5 ms`, `0` DB errors, `33.3%` initial cache hit ratio, `217.7 B/s` hit vs `506.1 B/s` miss, `80,289` LLM tokens (`43,700` prompt + `36,589` completion). Sentry removed. |
| Web | Next.js 15 First Load JS `102 kB` (`/paper/[id]` `14.5 kB`, **−52.6%**, **−39** deps after removing `@sentry/nextjs`). |
| Tests | **284 passing**: API `235 passed, 6 skipped`, mobile `38/38`, web `11/11` (`node --test apps/web/tests/*.test.mjs`); `@lekt/shared`, web, and mobile typechecks clean; `VERCEL=1 next build` green (`4.4s`). |
| Android | **`v0.6.0` (`versionCode: 9`) published** on GitHub Releases (`android-apk.yml` run `513511...`, `9m56s`). |

## Ready locally (2026-12-26, not committed/pushed yet)

1. **Duplicate collections fixed (API + Web):**
   - `apps/api/app/routers/collections.py` (+ `tests/test_review_fixes.py::test_create_collection_rejects_duplicate_name`): rejects duplicate active collection names per user (case-insensitive, trimmed) with `409 Conflict` in both DB and in-memory paths (same-`id` rename/upsert still works).
   - `apps/web/src/components/FeedList.tsx`: deduplicates `storedCollections` and `remote` collections by normalized name (preferring server UUIDs over starter slug IDs like `speculative-decoding` / `kv-cache-attention`), and `materializeCollections` reuses an existing server UUID with the same name instead of creating a duplicate.
2. **Click-to-Verify in the web reader (zero migration, zero LLM calls):**
   - Added pure helper `apps/web/src/lib/evidence.ts` + `apps/web/tests/evidence.test.mjs` (4 tests).
   - Wired into `apps/web/src/components/FullPaperView.tsx`: verified numbers in **Core Contribution** and **Compact** bullets are amber-underlined and clickable; each compact bullet also has a quiet inline section source chip (`sec-N`). Clicking opens a **Source Quote** dialog with the verbatim quote (matched number highlighted) and a **"Jump to section in Original"** button that switches that section to verbatim mode and scrolls to it.
3. **Real Compact + Original read time:** `FullPaperView.tsx` now shows `Compact N min · Original M min` (computing `Compact` from the rendered compact word count at 220 wpm).
4. **Docs & Grafana dashboard:** rewrote `README.md` (all 27 local links verified) and updated `docs/grafana/lekt-dashboard.json` Panel 10 to `last_over_time(lekt_llm_tokens_total[24h])` for single-sample batch runs.

## Recently shipped

### 2026-12-23 — Grafana Cloud OTLP, Sentry removal, Android `v0.6.0`
1. **Zero-dependency Grafana Cloud observability (`d4264f8`, `8088a83`):** `apps/api/app/metrics.py` + `tests/test_metrics.py` exposing `GET /metrics` (guarded by `METRICS_TOKEN`) and pushing OTLP/HTTP JSON every 60s from `lekt-api` and at end-of-run from `lekt-ingest`. Dropped OTLP `"unit": "ms"` so Grafana preserves `lekt_http_request_duration_ms_bucket`. Tracks RPS, latency histograms, Redis cache hit/miss, scraper/rate-limit blocks, DB errors, `lekt_response_bytes_total`, and `lekt_llm_tokens_total`.
2. **Removed Sentry (`d4264f8`):** removed `sentry-sdk`, `@sentry/nextjs`, `observability.py`, web Sentry configs, and `sentry-tunnel/route.ts` (−39 packages, First Load JS `215 kB → 102 kB`).
3. **Android `v0.6.0` (`591128d`, `624afae`):** pure-JS SHA-256 + RFC 7636 PKCE (`S256`) Google sign-in (`POST /v1/auth/app/exchange`), per-device guest tokens (`POST /v1/auth/guest` + `/merge-guest`), empty-section/tab hiding, source-aware upvote labels, quiet `· Abstract only` meta label on `summary` cards, non-empty feed cache guards. Published signed APK in `9m56s`.
4. **Live ingest verification (`51365631661`):** `Upgraded 2612.35593` (`grounding=1.0`, 29 claims, 3 attempts), `Cache generation: 25`, `LLM token usage: {('muse-ember-1.1', 'prompt'): 43700, ('muse-ember-1.1', 'completion'): 36589}`, `OTLP metrics pushed: True`.
5. **Google OAuth verified live:** both Android PKCE (`lekt://auth`) and web (`/auth/callback`) returned `302` to `accounts.google.com`; `POST /v1/auth/guest` returned `200`.

### 2026-12-19 — Reader, figure URL, and stream cache fixes
1. **Web `sessionStorage` sticky 0-card fix (`0cc1aa7`):** `apps/web/src/lib/streamCache.ts` + `tests/streamCache.test.mjs`, wired into `FeedList.tsx` to evict/refuse empty snapshots and revalidate after 60s.
2. **Web reader empty-section hiding (`d295f1c`):** `apps/web/src/lib/paperViewAdapter.ts` (+ `tests/paperViewAdapter.test.mjs`) drops empty sections in both `full_document` and fallback modes and renumbers sequentially.
3. **API figure extraction & URL resolution (`2b1c4c8`):** `section_extractor.py` (+ `tests/test_sprint2_pipeline.py`) skips URL-less `<figure>` entries and preserves the arXiv ID segment when `base_url` lacks a trailing slash.
4. **Targeted HN regeneration (`50490907971`):** `2612.23815`, `2612.26424`, and `2612.28743` upgraded to `repaired` (`3/3` grounded, `grounding=1.0`), `94.1%` card pass rate, `99.5%` claim faithfulness (`398/400`).

## Open: needs the owner

- [ ] **Push permission (R1):** commit & push the pending local changes (`collections.py`, `FeedList.tsx`, `evidence.ts`, `FullPaperView.tsx`, tests, `README.md`, `HANDOFF.md`, `docs/grafana/lekt-dashboard.json`).
- [ ] **Rotate Grafana Cloud OTLP token** (pasted in chat during setup) and update `OTEL_EXPORTER_OTLP_HEADERS` in **Render** and **GitHub Actions Secrets**.
- [ ] **Re-import `docs/grafana/lekt-dashboard.json`** in Grafana Cloud so Panel 10 uses `last_over_time`.
- [ ] **Clean up any existing duplicate collection rows in prod DB** (if already created before the `409` guard shipped — confirm scope first per R4).
- [ ] **On-device smoke test for Android `v0.6.0`:** verify Google PKCE sign-in round-trip, guest save/merge, and empty-section hiding on a physical phone.
- [ ] **Optional housekeeping:** pause/delete the old suspended Tokyo Supabase project (`koiaopozholldkmknwda`).

## Next steps (in priority order)

1. **Commit & push** the ready local changes (once owner approves) and visually verify Click-to-Verify + collection deduplication on `lekt.jeeva.website`.
2. **Semantic meaning checks in the verifier/repair prompt:** catch wording errors (e.g. `"rebuilt"` vs `"passed"`) and ambiguous metrics (e.g. `"scores drop 9.09 points"` without naming which score).
3. **Feed polish from review:** make **"For You"** visibly personal (e.g. `"because you saved X"`), replace repeated orange metric with date or code link, lift contrast on dim grey labels/body text.
4. **Infra durability:** weekly `pg_dump` backup → Cloudflare R2, move audio MP3s → R2, `expo-secure-store` on Android, product retention analytics (PostHog or `user_interactions` rollup).
5. **Earlier backlog:** split `FeedList.tsx` (Q4), Redis pub/sub for multi-instance SSE (R4), `ruff` in CI.

---

## Template for the next update

```
**Last updated:** YYYY-MM-DD
## Current state        — master SHA, what's deployed, test counts, anything broken
## Ready locally        — unpushed changes and verification results
## Recently shipped     — what changed, and the evidence (run IDs, curl output, test counts)
## Open: needs the owner — decisions, secrets, paid runs, destructive actions
## Next steps           — ordered, each small enough for one session
```
