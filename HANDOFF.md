# HANDOFF — state of work

**Last updated:** 2026-12-09 (observability + QA fixes committed locally, not yet pushed). **Read [`AGENTS.md`](AGENTS.md) first**: its §1 rules apply to every session.

This file is the only place for in-flight state. Keep it short and current, and rewrite it at the end of every session using the template at the bottom:
- move finished items into "Recently shipped", with evidence;
- drop anything older than a few weeks (git history keeps it).

---

## Current state

| | |
| :-- | :-- |
| `master` | in sync with `origin/master` and deployed. Working tree clean (`apps/mobile/android/` is ignored build output). |
| API (Render) | live. `/health` reported `0c5f1bc`; later commits touched only docs and the app version. DB is Supabase Ohio `koiaopozholldkmknwda`. |
| Web (Vercel) | live at https://lekt.jeeva.website |
| Android | **v0.5.0** (versionCode 5), signed release `lekt-v0.5.0.apk` published 2026-12-09 |
| Live feed | 90 papers with cards. 0 fail the card quality gate (checked against `card_quality_issues` on all 90) |
| Tests | API 165 passed (DB tests included with `LEKT_TEST_DATABASE_URL`), mobile 29/29, all typechecks clean |

## Recently shipped (2026-12-09, with evidence)

1. **Feed quality.** 28 of 82 prod cards were raw PDF text labelled "verified" (the LLM step had failed silently).
   - Built: the card quality gate (`card_quality.py`), the `summary` status (migration 0005), card repair (`card_repair.py`), and a grounded-rate check that fails the ingest.
   - Ingest run 48298820030: repaired 29 cards; 10 of 10 LLM upgrades grounded.
2. **Misformatted cards removed.**
   - Repair now deletes unfixable cards and LLM cards that fail the gate (the paper is re-queued).
   - The harvest never stores an unfit card.
   - New `repair-cards.yml` (no LLM). Run 48301255779 deleted 2 cards (TabPFN and STIED, hooks over 260 characters).
3. **Newest-first feed.** All Papers "relevance" is now a hot score (`stream_feed.hot_score`, mirrored in SQL). Live: the top 10 are all from 7–8 December, and the 2020 paper is last.
4. **README "In numbers" + "Performance & caching".** Measured against production:
   - paper reads: 31.9 → 7.9 ms p50, a miss vs a Redis hit;
   - search: 49.5 → 9.5 ms p50, miss vs hit;
   - ranked feed (not cached): 39.2 ms p50.
5. **Removed:** Dependabot (owner request) and the "Verified against the paper" UI line.
6. **Observability.** Sentry (projects `lekt-api`, `lekt-web`) with errors, tracing, logs and replay on error only, no user info collected, session-token scrubbing on web. Vercel Web Analytics + Speed Insights.
   - Verified locally against real Sentry: test errors from the API, a web route handler and a browser click all arrived (LEKT-API-1, LEKT-WEB-1, LEKT-WEB-2; since resolved, triggers removed). API frames readable; web client frames minified until source maps upload.
   - `make check` green (API 166 passed).
7. **QA-report fixes** (an external no-browser review of the live site):
   - Wrong years: arXiv OAI misdates re-ingested old papers. Clamp by arXiv-ID month in every source and the merge; migration 0006 fixes stored rows (local dry run: 440 of 1,346 papers, 120 of them pre-2026; 1906.07774 → 2019-06-01).
   - Fake "12 min / 58 s" on every card: real read time from `papers.word_count` (migration 0007 backfills from full_document; local: 30 papers, median ~5k words), hidden when unknown; audio length from the script.
   - Garbled compact abstract (lead labels glued into sentences) and a stray "." under display math, fixed.
   - Counts disagreed ("15 papers" was the page size): header and sidebar now show the real total, or "—" while loading. No "0 citations" or "2025" fallbacks.
   - Contrast: muted text #706A62 (light) / #908984 (dark), WCAG AA on every background (web + shared mobile tokens).
   - Touch: 44 px buttons on coarse pointers, hover-only controls always visible on touch.
   - Verified: API 179 tests with DB, `make check` green, Playwright screenshots of feed (desktop + 390 px) and reader ("2023 · 59 min read").
8. **Android v0.5.0**: streams, source chips, sort, infinite scroll, clean cards. Not yet opened on a device.

## Open: needs the owner

- [ ] **Push = migrations 0006/0007 run on prod at deploy (R4).** 0006 rewrites `published_at` on papers whose date is impossible for their arXiv ID; 0007 adds and backfills `word_count`. Locally 0006 touched 440 rows. The mobile app needs a new APK (v0.5.1) for the read-time/contrast changes.
- [ ] **Turn on telemetry in production** (the code is a no-op until these are set):
  - Render env: `SENTRY_DSN` (lekt-api DSN, `sentry dsn list jeeva-md/lekt-api`).
  - Vercel env (Production): `NEXT_PUBLIC_SENTRY_DSN` (lekt-web DSN) and `SENTRY_AUTH_TOKEN` (an org auth token with source-map upload scope); then redeploy.
  - Vercel dashboard → project → Analytics → Enable, and Speed Insights → Enable.
- [ ] **Add Upstash secrets to GitHub Actions** (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`). Runs still log `Cache generation: None`, so cached reads can be up to an hour stale after an ingest.
- [ ] **Pause the old Supabase project** `nzsjgmkbmjnssnnrgffv` (Tokyo). Ohio has been confirmed working by two runs.
- [ ] **Rotate credentials**: DB password, Upstash token. Update Render, GitHub Actions and `apps/api/.env`.
- [ ] **Old demo-fixture papers (2020–2024) in prod**: keep them (they now rank last) or delete them (R4: confirm the scope first).
- [ ] **LLM backfill**: 28 `summary` cards are waiting for grounded LLM versions. The daily cron does 10 a day; a manual `max_cards=30` run does them all at once (~75 LLM calls, costs money).
- [ ] Optional: a `ruff` lint step in CI; a `LICENSE` file.

## Next steps (in priority order)

1. **Keep Render warm**: an external 5-min pinger (UptimeRobot or cron-job.org) or a paid instance. `keep-alive.yml` doesn't work (AGENTS §9).
2. **Verify v0.5.0 on a device**: the feed, stream switching, infinite scroll, and the reader with figures.
3. **Audio**: add `reasoning_effort` and a timeout to `tts_generator.py`; move `audio_cache/` MP3s to object storage.
4. **Readability**: try two-stage generation (extract verified quotes → plain-English rewrite) and A/B it with `llm_eval --prompt` (costs money).
5. **Reader and sync**:
   - click-to-source citation highlighting;
   - authenticated `/v1/sync/stream`;
   - Redis pub/sub for `sync_bus`;
   - Android Google sign-in (`lekt://auth`).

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
