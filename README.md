<div align="center">
  <img src="apps/web/src/app/icon.svg" alt="Lekt logo" width="64" height="64" />
  <h1>Lekt</h1>
  <p><strong>A daily research-paper feed whose AI summaries are checked against the paper before you see them.</strong></p>
  <p>
    <a href="https://github.com/jeeva-m-21/lekt/actions/workflows/ci.yml"><img src="https://github.com/jeeva-m-21/lekt/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/jeeva-m-21/lekt/actions/workflows/codeql.yml"><img src="https://github.com/jeeva-m-21/lekt/actions/workflows/codeql.yml/badge.svg" alt="CodeQL" /></a>
    <a href="https://github.com/jeeva-m-21/lekt/actions/workflows/deploy-smoke.yml"><img src="https://github.com/jeeva-m-21/lekt/actions/workflows/deploy-smoke.yml/badge.svg" alt="Live smoke test" /></a>
    <a href="https://github.com/jeeva-m-21/lekt/actions/workflows/daily-ingest.yml"><img src="https://github.com/jeeva-m-21/lekt/actions/workflows/daily-ingest.yml/badge.svg" alt="Daily ingest" /></a>
    <a href="https://github.com/jeeva-m-21/lekt/releases/latest"><img src="https://img.shields.io/github/v/release/jeeva-m-21/lekt?label=android" alt="Android release" /></a>
  </p>
  <p>
    <a href="https://lekt.jeeva.website/"><b>Live app</b></a> ·
    <a href="https://lekt.jeeva.website/feed">Feed</a> ·
    <a href="https://github.com/jeeva-m-21/lekt/releases/latest">Android APK</a> ·
    <a href="https://lekt.onrender.com/docs">API docs</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#design-decisions">Design decisions</a>
  </p>
</div>

<p align="center">
  <img src="docs/screenshots/feed.png" alt="Lekt feed" width="49%" />
  <img src="docs/screenshots/reader.png" alt="Lekt two-layer paper reader" width="49%" />
</p>

Thousands of ML papers land on arXiv every week. Lekt picks the ones worth your time, turns each
into a 30-second card (**Problem · Method · Results · Caveats**) and lets you go from that card to
the full paper — with the original math and figures intact — in one tap.

The hard part is not summarising; it's **trusting the summary**. Every LLM claim in Lekt must cite
a quote from the paper, and a verifier checks the quote and every number before the card ships.

## In numbers

Measured on the live system, December 2026. Method and raw tables are linked in each section.

<p align="center">
  <img src="docs/diagrams/metrics.png" alt="Lekt in numbers: grounding gate raises fully grounded cards from 58% to 95%; Redis cache hits cut server time 4.0x (papers) and 5.2x (search); the card quality gate cut malformed cards from 34% to 0%; moving the database next to the API cut DB round trips 150 to 19 ms and page loads from 1.4-1.6 s to 0.35 s." width="100%" />
</p>

- **Grounding gate:** card-level grounding **58% → 95%** (claim faithfulness 97% → 100% over 499
  claims, 0% numbers missing from the paper) on a 20-paper eval.
- **Plain-English prompt:** reading ease **Flesch 20 → 31**, first-draft sentences 30 → 21 words,
  schema-valid JSON 89% → 100%, 11% fewer LLM calls per paper.
- **Feed quality:** a card quality gate cut malformed cards (raw PDF text: author blocks, section
  headings, repeated sentences) from **34% of the live feed to 0%**.
- **Redis cache (Upstash):** server time **4–5× lower** on a cache hit: paper 32 → 8 ms p50,
  search 50 → 9.5 ms p50.
- **Region co-location:** moving Postgres next to the API cut each DB round trip **~150 ms → 19 ms**
  and end-to-end page loads **1.4–1.6 s → ~0.35 s** (measured from India).
- **Admission gate:** 1,363 papers harvested per run → ~960 admitted on significance + reader interest.
- **165 API tests** (pytest, no network), migration round-trip in CI, post-deploy smoke test.

## What it does

- **Multi-source harvest, every morning.** arXiv (OAI-PMH), Hugging Face Daily Papers (upvotes,
  code links) and Hacker News (arXiv links engineers are discussing, ranked by points), merged by
  arXiv ID.
- **An admission gate before storage.** Not every paper gets in: each is scored on
  *significance* (community signal, authors' h-index and citations from OpenAlex) and
  *interest* (what readers actually save and like, plus their focus topics).
- **Grounded AI cards.** The LLM must return evidence for every bullet; a verifier fuzzy-matches
  the quote against the section text and checks every number. Failures are re-prompted, then
  flagged — never silently shipped as "verified".
- **Two-layer reader.** *Compact* section guides or the *Original* verbatim text, with KaTeX math,
  figures and first-use glossary popovers, switchable per section.
- **Personal ranking.** Hybrid lexical + vector retrieval fused with Reciprocal Rank Fusion, taste
  vectors learned from saves/likes/skips, and MMR for diversity.
- **60-second audio briefs** — a two-voice researcher dialogue per paper.
- **Web + Android, in sync.** Next.js on Vercel, Expo app with an offline SQLite cache, live sync
  over SSE, optional Google sign-in.

## Architecture

<p align="center">
  <a href="docs/diagrams/architecture.png">
    <img src="docs/diagrams/architecture.svg" alt="Lekt system architecture: Hugging Face, Hacker News and arXiv feed a daily GitHub Actions pipeline (admission gate, Fireworks LLM card, grounding gate, quality gate) that writes to Supabase Postgres + pgvector; a FastAPI API on Render serves the web app (Next.js on Vercel) and the Android app (Expo) with an Upstash Redis cache." width="100%" />
  </a>
</p>
<p align="center"><sub>Animated SVG; click for the static PNG. Brand marks from <a href="https://simpleicons.org">Simple Icons</a>.</sub></p>

<details>
<summary>Text version (Mermaid)</summary>

```mermaid
flowchart LR
  subgraph Ingest["Daily ingest · GitHub Actions 06:00 UTC"]
    direction TB
    S1[arXiv OAI-PMH] --> H[Harvest + merge by arXiv ID]
    S2[Hugging Face Daily Papers] --> H
    S3[Hacker News · Algolia] --> H
    H --> G{Admission gate}
    OA[(OpenAlex\nh-index, citations)] -.-> G
    G -- defer --> P[(pending_papers)]
    P -. re-scored next run .-> G
    G -- admit --> FT[Full text\narxiv.org/html → ar5iv]
    FT --> LLM[LLM card\nwith evidence]
    LLM --> V{Grounding\nverifier}
    V -- fails --> LLM
  end
  V -- verified / flagged --> DB[(Supabase Postgres\n+ pgvector)]
  API[FastAPI · Render] --> DB
  Web[Next.js 15 · Vercel] --> API
  App[Expo Android\noffline SQLite] --> API
  API -->|OAuth code flow| Google[Google]
```

</details>

| Path | Stack | Responsibility |
| :-- | :-- | :-- |
| [`apps/api`](apps/api) | FastAPI, async SQLAlchemy, Alembic, pgvector | Feed ranking, paper sources, admission gate, grounding pipeline, auth, sync, audio |
| [`apps/web`](apps/web) | Next.js 15 (App Router), Tailwind, KaTeX | Landing, feed, two-layer reader |
| [`apps/mobile`](apps/mobile) | Expo SDK 52, React Native, expo-sqlite | Android app with offline reading |
| [`packages/shared`](packages/shared) | TypeScript, Zod | API contracts shared by web and mobile |
| [`.github/workflows`](.github/workflows) | GitHub Actions | CI, daily ingest, Android release builds |

## Design decisions

The choices an interviewer is likely to ask about, and why they were made.

**Verify, don't trust the LLM.** A summary that sounds right but invents a number is worse than no
summary. The model must return `{section_id, quote}` evidence for the hook and every bullet; the
output is validated with Pydantic, then [`grounding_verifier.py`](apps/api/app/services/grounding_verifier.py)
fuzzy-matches each quote against the *full* section and checks that every numeric token in the
card appears in the cited text. Failures are fed back as a repair prompt (up to 3 attempts). Cards
end up `verified`, `repaired` or `flagged`, and an offline eval
([`grounding_eval.py`](apps/api/app/services/grounding_eval.py)) re-checks every stored card on each
run instead of trusting the stored status.

**Decide before storing, and defer instead of guessing.** Storing everything makes the feed noisy
and the LLM bill linear in arXiv volume. The [admission gate](apps/api/app/services/sources/admission.py)
scores `0.5·significance + 0.5·interest`. OpenAlex indexes papers 4–8 days late, so a brand-new
paper has no track record yet; rather than reject it or admit it blindly, the gate **defers** it to
`pending_papers` and re-scores it on later runs (expiring after 14 days). One detail that mattered:
OpenAlex merges published papers under the venue DOI, so matching only on the arXiv DOI silently
dropped the most-cited papers. Works are matched on the arXiv DOI **or** an arxiv.org location.

**Pluggable sources keyed by arXiv ID.** Each source is a small class returning `HarvestedPaper`
records; a merge-upsert unions sources, keeps the max upvote count and the first non-empty
metadata. One failing source is logged and skipped, never fatal. Adding Hacker News took one file
plus tests.

**Full text: freshest provider first.** ar5iv lags arXiv by weeks, so new papers fell back to the
abstract. The pipeline now tries `arxiv.org/html` (same-day LaTeXML) first and ar5iv second, with a
PDF/abstract fallback.

**OAuth on the server.** The API runs Google's authorization-code flow and mints its own short
session JWT, returned in the URL *fragment* (never sent to servers or logs). One flow serves web
and Android (`lekt://auth`), clients never hold a Google secret, redirect targets are allow-listed,
and the `state` is a signed, expiring JWT carrying the nonce. Signing in is optional: anonymous
reading keeps working.

**Built for a free tier.** The API sleeps after 15 minutes idle (25–50 s cold start), so the web
feed renders from a persisted local pool immediately and refreshes in the background, and the
Android app reads from SQLite first.

## Quality

| Check | Where | Runs |
| :-- | :-- | :-- |
| API unit + API tests (no network — sources tested with `httpx.MockTransport` fixtures) | [`apps/api/tests`](apps/api/tests) | every push / PR |
| Alembic migrations up → down → up on a fresh pgvector Postgres | [`ci.yml`](.github/workflows/ci.yml) | every push / PR |
| Web typecheck + production build | [`ci.yml`](.github/workflows/ci.yml) | every push / PR |
| Mobile typecheck + tests | [`apps/mobile/tests`](apps/mobile/tests) | every push / PR |
| API container builds and serves `/health` (the image Render runs) | [`ci.yml`](.github/workflows/ci.yml) | every push / PR |
| CodeQL static analysis (Python, TypeScript, workflows) | [`codeql.yml`](.github/workflows/codeql.yml) | every push / PR + weekly |
| **Post-deploy smoke test**: waits until the live API reports the pushed commit, then checks DB readiness, the feed and the web pages, and records latency | [`deploy-smoke.yml`](.github/workflows/deploy-smoke.yml) | every push to `master` |
| Grounding eval of every stored card | [`daily-ingest.yml`](.github/workflows/daily-ingest.yml) step summary | daily |

### LLM eval: does the grounding gate earn its keep?

[`llm_eval.py`](apps/api/app/services/llm_eval.py) runs the real pipeline (full-text fetch → LLM →
verifier, no DB writes) on 20 production papers and compares the model's **first attempt** with the
card after the **grounding gate's repair loop**. Two prompts, same papers, same model
(`minimax-m3p1-flash`, reasoning effort `low`), 2026-12-08:

| Metric (19 papers with full text) | v1 terse prompt: first → gate | v2 plain-English prompt: first → gate |
| :-- | --: | --: |
| Card pass rate (every quote and number grounded) | 58% → **95%** | 79% → **89%** |
| Claim faithfulness | 97% → **100%** (499 claims) | 97% → **99%** (377 claims) |
| Numbers not found anywhere in the paper | 1% → **0%** | 5% → **1%** |
| Schema-valid JSON on first attempt | 89% | **100%** |
| Flesch reading ease (higher = easier) | 20 → 18 | 31 → **30** |
| Words per sentence | 30.4 → 26.6 | 21.4 → **22.5** |
| Cards passing the readability lint | 0% → 5% | 16% → **21%** |
| Verified / repaired / flagged | 11 / 7 / 1 | **15** / 2 / 2 |
| LLM calls per paper · p50 latency | 2.89 · 142 s | **2.58 · 109 s** |

What it shows: the gate takes card-level grounding from 58–79% to 89–95% and nothing unverified is
ever labelled verified (failures ship **flagged**). The plain-English prompt makes cards measurably
easier to read (Flesch 20 → 31, first-draft sentences 30 → 21 words) and needs fewer calls, at the cost of one more
flagged card. The readability lint is deliberately strict (any sentence over 32 words, any
undefined acronym), so most cards still have at least one issue. Full tables:
[`apps/api/evals/RESULTS.md`](apps/api/evals/RESULTS.md).

### Performance & caching

Redis (Upstash, REST over httpx) caches the non-personalised reads: single papers, stats and search.
Values carry a cache generation, so the daily ingest invalidates everything with one `INCR`. Every
call fails open behind a 30 s circuit breaker, and a `Server-Timing` header separates server time
from network time. Measured against production on 2026-12-09 (25 papers and 15 searches, each
requested twice: first a miss, then a hit):

| Endpoint | Cache miss (p50 / p95) | Cache hit (p50 / p95) | Speed-up (p50) |
| :-- | --: | --: | --: |
| `GET /v1/papers/{id}` | 31.9 / 60.6 ms | **7.9 / 23.5 ms** | 4.0× |
| `GET /v1/feed?q=` (search) | 49.5 / 124.7 ms | **9.5 / 11.7 ms** | 5.2× |
| `GET /v1/streams/all/papers` (ranked, not cached) | 39.2 / 70.2 ms | — | — |

Server time, from `Server-Timing`. Before the database moved from Tokyo to Ohio (where the API runs),
the same endpoints took 1.2–1.8 s end to end; they now take ~0.33–0.43 s from India, almost all of
it network distance.

Health probes: `GET /health` (liveness, reports the deployed commit) and `GET /health/ready`
(readiness, runs `SELECT 1` and reports DB latency; 503 if the database is down).

The codebase is developed test-first; see [`AGENTS.md`](AGENTS.md) for conventions and the
pitfalls already paid for.

## Quick start

Prerequisites: Node 22+, Python 3.12+, Docker. `make help` lists every task.

```bash
make setup        # API virtualenv + JS workspace
make db           # Postgres + pgvector on :55432
make migrate      # Alembic → head
make api          # FastAPI on :8001   (or `make api-docker` for the production image)
make web          # Next.js on :3000 against the local API
make check        # API + mobile tests, shared/web/mobile typechecks
```

Without a `FIREWORKS_API_KEY` the ingest falls back to deterministic cards, and the LLM paths are
exercised with fakes in tests. Google sign-in needs `JWT_SECRET`, `GOOGLE_CLIENT_ID` and
`GOOGLE_CLIENT_SECRET`. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## Deployment

| Piece | Host | How |
| :-- | :-- | :-- |
| Web | Vercel | auto-deploys `master` |
| API | Render | auto-deploys `master`, runs `alembic upgrade head` at boot |
| Database | Supabase Postgres + pgvector | Alembic migrations |
| Daily ingest | GitHub Actions | cron 06:00 UTC: migrations → harvest → admission → cards → eval |
| Android | GitHub Releases | `android-apk.yml`, signed release APK on a `v*` tag |

## Roadmap

- Tap a card bullet to jump to the highlighted source sentence in the paper
- A public quality page: grounding score, admission decisions and latency over time
- "Ask this paper" — answers grounded with the same verifier
- Google sign-in on Android and merging anonymous saves into the account
