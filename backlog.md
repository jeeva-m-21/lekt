# Lekt — Agile Product Backlog & Parallel Sprint Plan (`backlog.md`)

> **Role:** Agile Scrum Master Plan  
> **Source Spec:** [spec.md](./spec.md)  
> **Strategy:** Contract-First, Parallelized Backend & Frontend Tracks  
> **Prioritization Framework:** `P0` (Must-Have MVP) · `P1` (Core Differentiation) · `P2` (Power-User & Retention) · `P3` (Scale & Polish)

---

## 1. Epics Overview

| Epic ID | Epic Name | Priority | Target Sprint |
| :--- | :--- | :---: | :--- |
| **E0** | Monorepo, Shared Contracts & Local Infra | `P0` | Sprint 0 (Day 0) |
| **E1** | Scrollable Feed UI & Lekt Design System (Mobile + Web) | `P0` | Sprint 1–2 |
| **E2** | Open-Access Ingestion & Claim-Anchored Card Pipeline | `P0` | Sprint 1–2 |
| **E3** | Core Interactions (Like, Bookmark Queue, Save to Library) | `P1` | Sprint 2–3 |
| **E4** | Query-Focused Search, Hybrid Ranking & Behavioral Loop | `P1` | Sprint 3–4 |
| **E5** | Cross-Platform Real-Time & Offline Sync | `P2` | Sprint 4 |
| **E6** | ADHD Deep-Dive Features (60s Audio, Focus Mode, PDF/Q&A) | `P2–P3` | Sprint 5–6 |

---

## 2. Sprint 0: Shared Contract & Infra Setup (Unblocks Parallel Work)
**Goal:** Establish shared TypeScript/OpenAPI schemas, a realistic 10-paper mock fixture, and local Docker infrastructure so Frontend (Track A) and Backend (Track B) can run independently.

| ID | Story | Track | Priority | Pts | Acceptance Criteria / DoD |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **LEKT-001** | Initialize `pnpm` + Turborepo monorepo (`apps/web`, `apps/mobile`, `apps/api`, `packages/shared`) | Shared | `P0` | 2 | Workspace builds cleanly; shared lint/TS config active. |
| **LEKT-002** | Define `PaperCard`, `FeedResponse`, `FeedQuery`, and `InteractionEvent` schemas in `packages/shared` + `mock_cards.json` (10 real arXiv papers) | Shared | `P0` | 3 | Zod schemas validated; `mock_cards.json` covers Hook, Hero Figure URL, and PMRC bullets. |
| **LEKT-003** | Create `docker-compose.yml` (`pgvector/pgvector:pg16`, `redis:7-alpine`, local MinIO/storage) | Backend | `P0` | 2 | `docker compose up` starts healthy Postgres (`pgvector` + `pg_trgm` enabled) and Redis. |

---

## 3. Sprint 1: Streamlined Visual Feed & Ingestion Skeleton (Parallel)
**Goal:** Keep scope tight. Track A delivers the captivating scrollable feed card UI on mock data; Track B delivers the DB schema, arXiv harvester, and `GET /v1/feed`.

### Track A — Frontend (Visual Feed MVP)
| ID | Story | Priority | Pts | Acceptance Criteria / DoD |
| :--- | :--- | :---: | :---: | :--- |
| **LEKT-101** | Implement **Lekt** Design Tokens (`Newsreader`, `Plus Jakarta Sans`, `JetBrains Mono`, Deep Obsidian Dark & Warm Paper Light themes) | `P0` | 2 | Strict `58ch` max measure enforced; WCAG AA/AAA contrast verified. |
| **LEKT-102** | Build Mobile (`FlashList`) & Web (`600px` center column) vertical scrollable feed shell | `P0` | 3 | Smooth 60fps scroll on `mock_cards.json`; zero layout shift (CLS = 0). |
| **LEKT-103** | Build ADHD-First **Paper Card** (Header + Impact badge, 30s Hook, Hero Figure preview, `Problem / Method / Results / Caveats` segmented pills) | `P0` | 5 | Fits above-the-fold (`390×844`); horizontal swipe/click switches PMRC tabs; tap figure opens zoom lightbox. |

### Track B — Backend (Database, arXiv Harvester & Feed API)
| ID | Story | Priority | Pts | Acceptance Criteria / DoD |
| :--- | :--- | :---: | :---: | :--- |
| **LEKT-104** | Set up FastAPI app + SQLAlchemy 2.0 async models + Alembic migrations (`papers`, `paper_cards`, `users`, `feed_queries`, `user_interactions`, `collections`, `sync_states`) | `P0` | 3 | Migrations run cleanly against `pgvector`; OpenAPI JSON exported. |
| **LEKT-105** | Build arXiv OAI-PMH incremental harvester (`cs.AI`, `cs.LG`, `cs.CL` initial categories) + canonical deduplication | `P0` | 5 | Harvests & stores paper metadata + abstracts idempotently respecting 3s crawl delay. |
| **LEKT-106** | Implement `GET /v1/feed` (paginated) & `POST /v1/interactions/batch` (idempotent by UUIDv7) | `P0` | 3 | Contract matches `packages/shared`; pytest integration tests pass. |

**Sprint 1 Integration Gate:** Frontend switches data source from `mock_cards.json` to `GET /v1/feed` served by FastAPI.

---

## 4. Sprint 2: Core Interactions & Claim-Anchored Card Generation (Parallel)
**Goal:** Make the feed interactive (Like, Bookmark, Save) and replace raw abstracts with real LLM-distilled, figure-extracted, claim-anchored cards.

### Track A — Frontend (Interactions & Library UX)
| ID | Story | Priority | Pts | Acceptance Criteria / DoD |
| :--- | :--- | :---: | :---: | :--- |
| **LEKT-201** | Implement **Like** (double-tap Hook + spark pop + long-press "Mute topic") | `P1` | 2 | Optimistic UI update + `POST /v1/interactions/batch` event queued. |
| **LEKT-202** | Implement **Bookmark** (1-tap + swipe-left gesture) & `Queue` tab view | `P1` | 3 | Badge count updates; bookmarked papers appear in Queue. |
| **LEKT-203** | Implement **Save to Library** bottom sheet/popover (Collections, `#tags`, Markdown note, 1-tap `Copy BibTeX` & `Copy Markdown`) | `P1` | 5 | Instant clipboard export for Obsidian/Notion; collections persist to backend. |
| **LEKT-204** | Web Companion **3-Pane Layout** (Left Nav + Center Feed + Right Library/Inspector Pane) + `J/K/B/S/1-4` keyboard shortcuts | `P1` | 3 | Responsive at `≥1024px`; full keyboard navigation works. |

### Track B — Backend (Figure Extraction & LLM Card Pipeline)
| ID | Story | Priority | Pts | Acceptance Criteria / DoD |
| :--- | :--- | :---: | :---: | :--- |
| **LEKT-205** | Build tiered figure & section extractor (`ar5iv` HTML → LaTeX → `PyMuPDF`) + WebP upload to R2/MinIO | `P0` | 5 | Extracts clean sections + top-ranked Hero Figure with caption. |
| **LEKT-206** | Build ARQ worker for **Claim-Anchored LLM Card Generation** (`hook`, `PMRC`, `metrics`, `audio_script`) | `P0` | 5 | Strict JSON output with verbatim source `quote` citations per claim. |
| **LEKT-207** | Implement **Deterministic Grounding Verifier** (`rapidfuzz >= 88` quote check + numeric token check + repair/abstract fallback) | `P1` | 3 | Ungrounded numbers/claims are repaired or quarantined; unit-tested. |

---

## 5. Sprint 3: Query-Focused Search, Ranking & Enrichment (Parallel)
**Goal:** Deliver personalized, high-signal feeds driven by user queries, citation impact, and OpenAlex/Semantic Scholar enrichment.

| ID | Story | Track | Priority | Pts | Acceptance Criteria / DoD |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **LEKT-301** | OpenAlex + Semantic Scholar batch enrichment worker (concepts, OA PDF links, citation counts, SPECTER2 768-dim embeddings) | Backend | `P1` | 5 | Embeddings stored in `pgvector` HNSW index; local SPECTER2 fallback for <48h preprints. |
| **LEKT-302** | Implement `POST /v1/queries` + Two-Stage Hybrid Retrieval (FTS + `pgvector` via RRF) | Backend | `P1` | 5 | Returns 300-paper candidate pool ranked by Semantic Relevance + Impact Velocity + Recency Decay. |
| **LEKT-303** | Build **Query Onboarding & Top Sticky Switcher** (`For You` · `Following` · `Focus: [Query]`) on Mobile & Web | Frontend | `P1` | 3 | Users can create/switch custom query feeds and toggle `Trending` vs `Deep Research` recency. |
| **LEKT-304** | Implement **Behavioral Feedback Loop** (Dwell time tracker, Quick Skip `<1.5s`, EMA `taste_vector` updates, MMR diversity + 15% exploration slots) | Full-Stack | `P1` | 5 | Viewport dwell/skips log automatically; feed visibly adapts without duplicate sub-topic clusters. |

---

## 6. Sprint 4: Cross-Platform Sync, Offline Queue & Auth
**Goal:** Seamless Mobile ↔ Web continuity with offline-first mobile reading.

| ID | Story | Track | Priority | Pts | Acceptance Criteria / DoD |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **LEKT-401** | Integrate Auth (Supabase Auth / Clerk JWT) across Mobile, Web, and FastAPI | Full-Stack | `P1` | 3 | Google/GitHub/Magic Link sign-in; protected `/v1/*` routes. |
| **LEKT-402** | Mobile Offline-First Store (`expo-sqlite` + Drizzle): cache Bookmarked cards/figures + offline `interaction_outbox` | Mobile | `P2` | 5 | App works in Airplane Mode for queued papers; outbox flushes on reconnect. |
| **LEKT-403** | Backend `GET /v1/sync/delta` (LWW) + `GET /v1/sync/stream` (SSE via Redis Pub/Sub) | Backend | `P2` | 3 | Bookmark/Save on Mobile reflects on Web within <2s. |

---

## 7. Sprint 5–6: ADHD Deep-Dive & Audio Polish (`P2–P3`)
**Goal:** Complete the "Inside-Out" reading experience and hands-free audio consumption.

| ID | Story | Track | Priority | Pts | Acceptance Criteria / DoD |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **LEKT-501** | **60s Audio / TTS Pipeline** (on-demand TTS generation + R2 cache) & Persistent Floating Mini-Player (`1x–2x` speed) | Full-Stack | `P2` | 5 | Audio continues playing seamlessly while scrolling feed cards. |
| **LEKT-502** | **Focus Mode** (dims chrome, locks feed to single query, `X / Y reviewed` session progress bar) | Frontend | `P2` | 2 | Prevents aimless doomscrolling during focused research blocks. |
| **LEKT-503** | **Inside-Out Deep Dive Drawer** (Tab 1: Full Synthesis + KaTeX + All Figures; Tab 2: Citation Lineage; Tab 3: Clean PDF/ar5iv Reader) | Full-Stack | `P2` | 5 | Opens without losing feed scroll position; supports highlight-to-note. |
| **LEKT-504** | **Context-Locked Paper Q&A** (Tab 4: Ask questions strictly grounded in paper sections with inline citations) | Full-Stack | `P3` | 5 | Answers cite exact `[Section]` sources; refuses unsupported claims. |
| **LEKT-505** | **APK & Production Release** (EAS Build `.apk`, Next.js deploy, FastAPI/ARQ Docker deploy, Playwright E2E suite) | DevOps/QA | `P1` | 5 | Installable Android `.apk` tested; Playwright E2E green on Web. |

---

## 8. Scrum Master Cadence & Definition of Done (DoD)
- **Sprint Length:** 1-week micro-sprints (keeps scope tight and demoable).
- **Contract-First Rule:** Every new endpoint or card field starts in `packages/shared` before Track A or Track B codes against it.
- **Definition of Done:**
  1. Type-checks (`tsc` / `mypy` or `ruff`) pass with zero errors.
  2. Unit/contract tests pass (`pytest` for Backend, Vitest/Playwright for Web).
  3. UI verified at mobile (`390×844`) and desktop (`1280×800`) viewports in both Dark and Warm Paper modes.
