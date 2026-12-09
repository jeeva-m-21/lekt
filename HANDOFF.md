# HANDOFF — state of work

**Last updated:** 2026-12-09. **Read [`AGENTS.md`](AGENTS.md) first**: its §1 rules apply to every session.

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
7. **Android v0.5.0**: streams, source chips, sort, infinite scroll, clean cards. Not yet opened on a device.

## Open: needs the owner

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

## Template for the next update

```
**Last updated:** YYYY-MM-DD
## Current state        — master SHA, what's deployed, test counts, anything broken
## Recently shipped     — what changed, and the evidence (run IDs, curl output, test counts)
## Open: needs the owner — decisions, secrets, paid runs, destructive actions
## Next steps           — ordered, each small enough for one session
```
