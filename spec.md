# Lekt — Product & Technical Specification (`spec.md`)

> **Version:** 1.0 (Draft)  
> **Product:** Mobile-First, Cross-Platform Scrollable Research Feed for Domain Experts & Low-Focus / ADHD Readers  
> **Platforms:** iOS / Android Mobile App (Primary Power-User Surface) + Responsive Web Companion  

---

## 1. Product Vision & Core Problem

### 1.1 The Problem
Domain experts, researchers, and engineers need to stay current with fast-moving literature, but the existing workflow is broken:
- **Discovery Friction:** Keeping up requires manually searching multiple databases and opening dozens of dense, two-column PDFs.
- **Wall-of-Text Paralysis:** Traditional abstracts and PDFs trigger immediate cognitive fatigue—especially for readers with ADHD or short attention spans—leading to tab hoarding, aimless reading, and abandoned papers.
- **Mobile Neglect:** Existing tools either dump raw PDFs onto a phone screen or act as heavy desktop literature-review dashboards rather than a fast, thumb-friendly daily habit.

### 1.2 The Solution
**Lekt** delivers a **high-signal, scrollable research feed** tailored to a user's exact domain and queries. Instead of raw PDFs, every paper is pre-distilled into an **ADHD-first, progressive-disclosure card**: a 30-second hook, an extracted hero figure, bite-sized structured layers (*Problem → Method → Results → Caveats*), and a 60-second audio brief—synced seamlessly between the mobile power-user app and the web companion.

### 1.3 Competitive Wedge (v1)
- **Win on Context Delivery, Not Just Aggregation:** Competing head-on with broad 300M-paper aggregators (e.g., R Discovery) on day one is a trap. Lekt wins by starting narrow with open-access preprints (**arXiv** + **OpenAlex** + **Semantic Scholar**) and delivering unmatched **inside-out visual and structural clarity**.
- **Pre-Computed Cost Control:** Trending and domain-relevant papers are parsed and summarized once into a shared canonical card store, keeping per-user LLM costs near zero.
- **Expert Trust:** Every metric, claim, and caveat is strictly anchored to extracted paper sections and figures to prevent hallucinations.

---

## 2. Brand Identity, Logo & Visual System

### 2.1 Product Name: **Lekt**
- *Origin:* Derived from *lecture / read* with sharp editorial brevity.
- *Rationale:* One syllable, four characters, domain-agnostic (CS, Bio, Physics, Econ), and positions the app as a **precision editorial instrument** rather than a noisy social feed or patronizing "focus" app.

### 2.2 Logo Mark & App Icon Concept
- **Concept — "The Stacked Prism / Folded Abstract":** Two crisp horizontal slabs (a dense paper distilled into scannable layers) anchored by a vertical margin spine and topped by a Signal Amber hook bar.
- **Icon Colors:** Deep Obsidian `#0B0D11` container, Signal Amber `#F59E0B` top hook bar, Paper Alabaster `#F3F1EC` middle slab, Muted Slate `#9CA3AF` bottom slab, Electric Sky `#38BDF8` vertical spine.
- **Minimal SVG Mark (`viewBox="0 0 32 32"`):**
  ```xml
  <svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
    <rect width="32" height="32" rx="8" fill="#0B0D11"/>
    <path d="M7 8.5C7 7.67157 7.67157 7 8.5 7H23.5C24.3284 7 25 7.67157 25 8.5C25 9.32843 24.3284 10 23.5 10H8.5C7.67157 10 7 9.32843 7 8.5Z" fill="#F59E0B"/>
    <rect x="7" y="13.5" width="14" height="3.2" rx="1.6" fill="#F3F1EC"/>
    <rect x="7" y="20" width="10" height="3.2" rx="1.6" fill="#9CA3AF"/>
    <rect x="22.5" y="13.5" width="2.5" height="9.7" rx="1.25" fill="#38BDF8"/>
  </svg>
  ```

### 2.3 Typography & Editorial System

#### Font Pairing
1. **Display / Paper Titles:** `Newsreader` (Google Font, optical size `opsz` 14–72; fallback `Georgia, serif`) — High x-height editorial serif that makes 2-line titles immediately scannable from body text.
2. **Scannable Body / Summaries / UI:** `Plus Jakarta Sans` (fallback `-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`) — Open counters and generous apertures prevent letter crowding during fast vertical skimming.
3. **Mono / Metrics / Equations / IDs:** `JetBrains Mono` (fallback `ui-monospace, SFMono-Regular, monospace`) — Tabular numerals (`font-variant-numeric: tabular-nums`) keep deltas, p-values, and arXiv IDs aligned.

#### Type Scale & Measure
| Role | Font | Size (Mobile / Web) | Weight | Line-Height | Letter-Spacing | Max Measure |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Paper Title (Card)** | `Newsreader` | `20px` / `24px` | `600` (SemiBold) | `1.25` | `-0.015em` | `52ch` |
| **30s Hook (Lead)** | `Plus Jakarta Sans` | `16px` / `17px` | `500` (Medium) | `1.45` | `-0.005em` | `55ch` |
| **Layer Body (PMRC)** | `Plus Jakarta Sans` | `15px` / `15.5px` | `400` (Regular) | `1.55` | `0em` | `58ch` *(strict cap)* |
| **Section Eyebrow / Pill** | `Plus Jakarta Sans` | `11px` / `11px` | `700` (Bold) | `1.2` | `+0.08em` (uppercase) | — |
| **Metrics / Delta / arXiv ID** | `JetBrains Mono` | `12px` / `12.5px` | `500` (Medium) | `1.3` | `0em` | — |

> **Anti-Fatigue Measure Rule:** Summary text must never exceed `58ch`. On wide desktop screens, constrain the center feed reading column to `600px` max-width.

### 2.4 Color System (WCAG AA/AAA)

#### Dark Mode (Default — Low-Glare Scrolling)
*Avoids pure `#000000` OLED smearing and harsh `#FFFFFF` halation.*
- **Canvas Background (`--bg-canvas`):** `#0B0D11` (Deep Obsidian)
- **Card Surface (`--bg-surface`):** `#131720` (Elevated Slate)
- **Elevated / Drawer (`--bg-elevated`):** `#1B212E`
- **Hairline Border (`--border-subtle`):** `#262E3D`
- **Primary Text (`--text-primary`):** `#EDEBE6` (Warm Alabaster — 15.1:1 contrast on `#131720`, AAA)
- **Secondary Text (`--text-secondary`):** `#9BA3B4` (6.8:1 contrast, AA+)
- **Muted / Metadata (`--text-muted`):** `#6B7487`
- **Hook Signal Accent (`--accent-signal`):** `#F59E0B` (Signal Amber — 8.4:1 contrast)
- **Focus / Active Action (`--accent-focus`):** `#38BDF8` (Electric Sky — 8.9:1 contrast)
- **Positive Delta (`--semantic-pass`):** `#34D399` (Emerald)
- **Caveat / Limitation (`--semantic-warn`):** `#FB7185` (Coral Rose)

#### Warm Paper Light Mode (Daytime Reading)
- **Canvas Background (`--bg-canvas`):** `#F5F2EB` (Warm Parchment)
- **Card Surface (`--bg-surface`):** `#FFFDF9` (Soft Cream)
- **Elevated / Drawer (`--bg-elevated`):** `#EFECE4`
- **Hairline Border (`--border-subtle`):** `#E0DBD0`
- **Primary Text (`--text-primary`):** `#181A1F` (Warm Charcoal — 16.4:1 contrast, AAA)
- **Secondary Text (`--text-secondary`):** `#4B5262` (7.6:1 contrast)
- **Muted / Metadata (`--text-muted`):** `#6E7687` (4.5:1 contrast)
- **Hook Signal Accent (`--accent-signal`):** `#B45309` (Burnt Ochre)
- **Focus / Active Action (`--accent-focus`):** `#0369A1` (Deep Cerulean)
- **Positive Delta (`--semantic-pass`):** `#047857`
- **Caveat / Limitation (`--semantic-warn`):** `#BE123C`

---

## 3. Captivating Feed & ADHD-First Card Anatomy

### 3.1 Feed Scrolling Mechanics
- **Magnetic Proximity Snap:** Smooth continuous scroll with optional `scroll-snap-type: y proximity` on mobile so cards rest cleanly centered without trapping users in rigid lockstep.
- **Above-the-Fold Guarantee:** Every collapsed card fits cleanly inside a `390×844` mobile viewport (`~580px–640px` height) with zero horizontal overflow.
- **Zero-CLS Preloading:** Next 2 cards pre-rendered with height-matched skeletons so fast flinging never causes layout shift.

### 3.2 Feed Card Anatomy (Top to Bottom)
1. **Metadata Header (`36px`):**
   - Left: Venue/Category pill (`arXiv cs.LG`, `NeurIPS '26`) + Year + **Impact/Delta Badge** in `JetBrains Mono` (e.g., `⚡ -42% VRAM` or `↑ +6.4% F1`).
   - Right: Full-paper read time (`14m paper`) + 1-tap Audio Duration badge (`🎧 0:58`).
2. **Title & Author Strip:**
   - `Newsreader` 2-line clamp (tappable to expand).
   - Single-line author + affiliation (`Chen et al. · Stanford / DeepMind`).
3. **The 30-Second Hook (Always Visible):**
   - `3px` left accent bar in `--accent-signal`.
   - **1–2 sentences max (≤ 35 words)** answering *"Why does this break the status quo?"* with the primary metric bolded inline.
4. **Hero Figure Preview (`16:9` / `16:10`, max `180px` height on mobile):**
   - Auto-extracted architecture diagram or benchmark chart with optional dark-mode contrast inversion toggle.
   - Tap to open **Pinch-to-Zoom Lightbox** with original caption.
5. **Progressive Disclosure Layers (`PMRC` Segmented Pills):**
   - Compact horizontal tabs: **`Problem`** | **`Method`** | **`Results`** | **`Caveats`** (user-configurable default: `Problem` or `Results-First`).
   - **Strict Anti-Wall-of-Text Rules:**
     - Max **3 bullet points** per tab.
     - Max **18 words** per bullet with a **bold lead-in phrase** (`**Bottleneck:** ...`).
     - Numeric claims styled as inline `JetBrains Mono` chips (`[94.2% acc]`, `[p < 0.001]`).
     - `Caveats` tab displays a `--semantic-warn` dot indicator to surface limitations and compute/data caveats upfront.
6. **60-Second Audio / TTS Mini-Bar (`44px`):**
   - `[ ▶ Play 60s Brief ]` + animated waveform scrubber + speed toggle (`1x` / `1.25x` / `1.5x` / `2x`).
   - Persists as a floating mini-player above the bottom nav when scrolling to subsequent cards.
7. **Action Dock (`48px`):**
   - Left: **Like / Signal** (`♡ 1.2k`) | **Inside-Out Deep Dive** (`↗ Deep Dive`)
   - Right: **Bookmark** (Queue) | **Save to Library** (Collections/Export)

### 3.3 Micro-Interactions & Gestures
- **Horizontal Swipe on PMRC Area:** Switches smoothly between `Problem → Method → Results → Caveats` with an `8ms` light haptic tick.
- **Double-Tap on Card Hook:** Triggers **Like / Signal** with an amber pulse ring.
- **Swipe Left on Card (Optional Power-User Gesture):** Quick-adds to **Bookmark Reading Queue** with a spring-back undo toast.

---

## 4. Core Interactive Mechanics

### 4.1 Like (Relevance & Quality Signal)
- **UI:** Outline spark/heart → filled `--accent-signal` (`#F59E0B`) with spring pop (`scale(1.2 → 1.0)`) and optimistic update.
- **Behavior:** Immediately boosts similar topics/embeddings in the user's feed. **Long-press** reveals a 1-tap **"Less like this / Mute topic"** escape hatch to prevent unwanted rabbit holes.

### 4.2 Bookmark (Frictionless Reading Queue)
- **UI:** Outline ribbon → filled `--accent-focus` (`#38BDF8`) + badge increment on the `Queue` tab.
- **Behavior:** Zero-organization staging queue for commutes or offline reading. Automatically caches card text, hero figure, and 60s TTS audio locally on mobile. Prompts `"Move to Library or Archive?"` once read to 100% in Deep Dive.

### 4.3 Save to Library (Structured Knowledge Base)
- **UI:** Tap immediately saves to `All Saved` and opens a **non-blocking Bottom Sheet (Mobile) / Popover (Web)** for optional enrichment:
  1. **Collections:** Multi-select chips (`+ New Collection`, e.g., `KV-Cache`, `RLHF`).
  2. **Tags:** Autocomplete `#tag` chips.
  3. **Quick Note:** Auto-expanding Markdown note input (with voice-to-text on mobile).
  4. **1-Tap Export:** `Copy BibTeX` and `Copy Markdown Summary` (formatted for Obsidian/Notion).

### 4.4 Focus / Filter Controls & "Inside-Out" Deep Dive
- **Top Sticky Query Switcher:** `For You` | `Following` | `Focus: [Active Query]` | `+ Focus Filter`.
- **Focus Mode:** Locks the feed to a specific query/time window (e.g., `Speculative Decoding · 30d`), dims non-essential chrome, and shows a `Session Progress` bar (`4 / 12 reviewed`) to curb aimless doomscrolling.
- **"Inside-Out" Deep Dive Drawer:** Slide-up sheet (Mobile) / Right Inspector Pane (Web) preserving feed scroll position, with 4 tabs:
  1. **Full Synthesis:** Expanded PMRC, KaTeX equations, and **All Figures Gallery**.
  2. **Citation Lineage:** *"Builds On"* and *"Cited By"* mini-cards.
  3. **Original PDF / HTML:** Clean reader-mode PDF/ar5iv viewer with highlight-to-note.
  4. **Ask / Interrogate:** Context-locked Q&A strictly grounded in the paper's text with section citations.

---

## 5. Cross-Platform UI Architecture (Mobile ↔ Web Sync)

**Design Principle:** Single mental model, adapted ergonomics. Every mobile bottom sheet maps 1:1 to a persistent pane on Web, with real-time state sync across devices.

| Surface / Feature | Mobile Power-User App (iOS / Android) | Responsive Web Companion (`≥ 1024px`) |
| :--- | :--- | :--- |
| **Primary Layout** | Single-column vertical feed (`100%` width, `16px` padding). | **3-Pane Layout:** Left Nav (`240px`) + Center Feed (`600px` max) + Right Context/Library Inspector (`360px–420px`). |
| **Navigation** | **Thumb-Zone Bottom Nav (`56px`):** `Feed` · `Focus` · `Queue` · `Library`. | **Left Sidebar:** Feed views, Active Focus Queries, Collections tree, Queue count, Keyboard shortcuts (`J/K`, `B`, `S`, `Space`). |
| **PMRC Layers** | Segmented pills + horizontal swipe. | Segmented pills + `1–4` number-key shortcuts. |
| **Deep Dive** | Full-screen slide-up Bottom Sheet. | Right Inspector Pane (expands to `70%` split-view for PDF reader). |
| **Save & Export** | Bottom sheet with thumb-reachable chips & voice note. | Inline popover + bulk `.bib` / Obsidian Markdown zip export. |
| **60s Audio / TTS** | Floating Mini-Player pill above Bottom Nav. | Persistent Footer/Sidebar Audio Dock (`Space` to play/pause). |
| **Offline Mode** | Auto-caches bookmarked cards, figures, and MP3s on Wi-Fi (`Offline Ready ✓`). | Real-time sync + multi-tab paper comparison. |

---

## 6. Recommended Tech Stack

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Monorepo & Shared Types** | Turborepo + `pnpm` (`packages/shared` Zod schemas + OpenAPI-generated TS client) | Single source of truth for API contracts, interaction enums, and sync payloads across Web & Mobile. |
| **Mobile Client (Primary)** | **React Native (Expo SDK 52+)** + Expo Router + `FlashList` + `expo-sqlite` (Drizzle) | 60fps vertical scrollable feed, offline-first local SQLite cache for bookmarks/collections/outbox, native background audio (`expo-av` / `react-native-track-player`). |
| **Web Companion** | **Next.js 15 (App Router)** + Tailwind CSS + TanStack Query + IndexedDB (Dexie.js) | SSR/SEO for shareable paper cards, keyboard-navigable 3-pane workspace, IndexedDB mirror for offline/optimistic sync parity. |
| **API & Sync Backend** | **FastAPI (Python 3.12)** + Pydantic v2 + SQLAlchemy 2.0 (async) | Native fit for ML/scientific pipelines (`PyMuPDF`, `specter2`, `httpx`, `rapidfuzz`), async I/O, auto-generated OpenAPI specs. |
| **Database & Vector Store** | **PostgreSQL 16 + `pgvector` (HNSW) + `pg_trgm`** | Hybrid SQL filtering (categories, dates, OA status) + 768-dim SPECTER2 cosine similarity + FTS/trigram search in one ACID store. |
| **Cache, Queue & Pub/Sub** | **Redis 7 + ARQ** | Lightweight async Python workers for ingestion/LLM extraction, hot feed caches, and Redis Pub/Sub → SSE/WebSocket for cross-device sync. |
| **Object Storage & CDN** | **Cloudflare R2 (or S3) + CDN** | Zero-egress storage for extracted hero figures (WebP), PDF/ar5iv caches, and 60s MP3/Opus audio briefings. |
| **Auth** | **Supabase Auth or Clerk** (JWT with `sub` UUID) | Drop-in OAuth (Google/Apple/GitHub) + magic links for Web & Expo, stateless JWT verification in FastAPI. |
| **LLM & TTS** | **Tiered LLM Routing** (e.g., Gemini 2.5 Flash / GPT-4o-mini for extraction; Sonnet/GPT-4o repair fallback) + **OpenAI `tts-1` / Kokoro-82M** | Low-cost structured JSON extraction + affordable audio synthesis for `audio_script`. |

---

## 7. Open-Access Ingestion & Pre-Computation Pipeline

### 7.1 Incremental Harvesting & Entity Resolution

```
[arXiv OAI-PMH] ──┐
[OpenAlex API]  ──┼─► [Ingest Normalizer] ─► [Dedup / Canonical Paper] ─► [Asset & Text Extractor] ─► [Embedding + LLM Queue]
[S2 Graph API]  ──┘     (DOI / arXiv_id)            (Postgres)              (ar5iv / LaTeX / PDF)         (ARQ Workers)
```

1. **arXiv (Primary Preprint Source — Daily Incremental):**
   - Poll `https://export.arxiv.org/oai2` (`verb=ListRecords`, `metadataPrefix=arXiv`, `from=<watermark>`) respecting the 3-second crawl delay.
   - **Tiered Full-Text & Figure Extraction:**
     - *Tier 1 (Preferred):* `ar5iv` HTML (`ar5iv.labs.arxiv.org/html/{arxiv_id}`) for clean `<section>` hierarchy, `<figure>` + `<figcaption>`, and high-res images.
     - *Tier 2 (Fallback):* LaTeX source tarball (`arxiv.org/e-print/{arxiv_id}`) for `\section` and `\begin{figure}`.
     - *Tier 3 (PDF Fallback):* `PyMuPDF` (`fitz`) / `pymupdf4llm` + `PDFFigures2` for layout-aware text and figure bounding boxes.
   - **Figure Scoring:** Rank figures by caption keywords (`architecture`, `overview`, `pipeline`, `results`, `comparison`, `fig. 1`), convert to WebP (`max_width=1200px`), upload to `r2://papers/{paper_id}/fig_{idx}.webp`.
2. **OpenAlex (Concepts, Venues & OA Links — Batch):**
   - Query `api.openalex.org/works?filter=from_updated_date:{watermark},is_oa:true` (polite pool `mailto` header, 10 req/s) to enrich `openalex_id`, `doi`, `concepts`, venue display name, and `best_oa_location.pdf_url`.
3. **Semantic Scholar (Citations, Influence & SPECTER2 — Batch):**
   - Batch-lookup via `POST api.semanticscholar.org/graph/v1/paper/batch` (up to 500 IDs/call) for `citationCount`, `influentialCitationCount`, `embedding.specter_v2`, and `openAccessPdf`.
   - For brand-new preprints (<48h) lacking S2 embeddings, compute 768-dim `specter2` vectors locally on `title + [SEP] + abstract`.
4. **Canonical Deduplication:**
   - Deterministic key priority: `normalized_doi` → `arxiv_id` (version-stripped) → `openalex_id` → `s2_paper_id` → fuzzy title (`pg_trgm > 0.92` + first author last name).

### 7.2 LLM Pre-Computation & Hallucination Guardrails

Cards are generated **only** for papers entering an active user's candidate pool or hitting a daily category salience threshold, then cached globally across all users.

#### Claim-Anchored Card Schema
Every claim (`hook`, `problem`, `method`, `results`, `limitations`) pairs `text` with `citations` (`section` + verbatim `quote` from source text):
```json
{
  "hook": {
    "text": "Cuts LLM KV-cache memory by 4.2x with <0.3% perplexity loss on Llama-3-8B.",
    "citations": [{"section": "Section 1", "quote": "reduces KV-cache footprint by 4.2x while maintaining perplexity within 0.3%"}]
  },
  "problem": { "bullets": [...], "citations": [...] },
  "method": { "bullets": [...], "citations": [...] },
  "results": {
    "bullets": [...],
    "metrics": [{"dataset": "PG-19", "metric": "PPL", "value": "11.42", "baseline": "11.39"}],
    "citations": [...]
  },
  "limitations": { "bullets": [...], "citations": [...] },
  "key_figure_caption": "Fig 2: Throughput vs. batch size showing 3.1x speedup at 32k context.",
  "audio_script": "60-second conversational summary (~140 words) referencing only verified claims."
}
```

#### 3-Stage Grounding Verification
1. **Context-Bounded Prompting:** Pass numbered section chunks (`[S1]`, `[S2]`, `[FIG1]`), requiring a verbatim `quote` for every number, dataset, and causal claim.
2. **Deterministic Verification (<5ms, Zero-LLM):** Fuzzy-match every `quote` against its cited chunk (`rapidfuzz.fuzz.partial_ratio >= 88`) and verify all extracted numeric tokens (`\d+(\.\d+)?%?`) appear in the source chunk.
3. **Repair / Quarantine:** On failure, run 1 targeted repair pass flagging the ungrounded claim; if it fails twice, fall back to `verification_status = 'abstract_only_fallback'`.

#### Cost Control
- **Demand-Driven Generation:** Ingest metadata + embeddings cheaply; run LLM extraction only when a paper surfaces in a top-50 pool or trending tier.
- **Section Pruning & Prompt Caching:** Strip references/appendices (cap at ~4k–6k tokens) and cache static system prompt + JSON schema.
- **On-Demand TTS:** Synthesize `audio_url` on first play (or pre-warm top-10 daily items per active cluster) and cache in R2.

---

## 8. Query-Focused Search & Behavioral Curation Loop

### 8.1 Query Onboarding & Hybrid Retrieval
- Each `FeedQuery` stores `query_text`, `filters` (categories, min year, OA-only), `query_embedding` (768-dim SPECTER2), and an EMA-updated `taste_vector`.
- **Two-Stage Hybrid Retrieval (300 candidates):**
  - *Lexical/Filter Leg (Top 150):* Postgres `tsvector` (`websearch_to_tsquery`) + category/concept overlap + date window.
  - *Dense Vector Leg (Top 150):* `pgvector` HNSW cosine similarity against `effective_query_vec = normalize(0.7 * query_embedding + 0.3 * taste_vector)`.
  - Merge via **Reciprocal Rank Fusion (RRF, `k = 60`)**.

### 8.2 Explicit Ranking Formula
$$\text{Score}(p, q, u, t) = 0.55 \cdot S_{\text{rel}}(p, q, u) + 0.25 \cdot V_{\text{impact}}(p, t) + 0.20 \cdot R_{\text{decay}}(p, t)$$

- **Semantic Relevance ($S_{\text{rel}} \in [0, 1]$):** $0.75 \cdot \cos(\mathbf{e}_p, \mathbf{e}_{\text{eff}}) + 0.25 \cdot \text{BM25}_{\text{norm}}(p, q)$.
- **Impact Velocity ($V_{\text{impact}} \in [0, 1]$):** Age-normalized citation momentum $v_p = \frac{\text{citations}_p + 3 \cdot \text{influential\_citations}_p}{\max(1, \text{months})^{0.8}}$, log-scaled (with author/venue prior for preprints <14 days old).
- **Recency Decay ($R_{\text{decay}} \in (0, 1]$):** $\exp(-\lambda \cdot \Delta\text{days})$, configurable by mode (`Trending`: $\lambda = 0.05/\text{day}$; `Deep Research`: $\lambda = 0.004/\text{day}$).

### 8.3 Behavioral Feedback & Exploration
Interactions update both **immediate session reranking** and the long-term `taste_vector` ($\eta = 0.08$):

| Signal | Trigger | Weight ($w$) | Effect |
| :--- | :--- | :---: | :--- |
| **Save (Collection)** | Added to a `Collection` | `+1.00` | Strongest positive taste shift + permanent sync. |
| **Bookmark** | Tap bookmark icon | `+0.80` | Strong positive shift + offline queue cache. |
| **Like** | Tap heart/spark | `+0.60` | Positive shift + boosts similar concepts in session. |
| **Card Expansion** | Open PMRC / Figure / Deep Dive | `+0.35` | Moderate interest + triggers lazy audio prefetch. |
| **Dwell Time** | Visible $\ge 4\text{s}$: $0.25 \cdot \min(1, \frac{d - 4\text{s}}{26\text{s}})$ | `+0.00` to `+0.25` | Continuous passive positive signal. |
| **Quick Skip** | Scrolled past in $< 1.5\text{s}$ | `-0.30` | Suppresses near-duplicates ($\cos > 0.88$) in session & nudges taste vector away. |

- **Diversity & Anti-Bubble:** Apply **MMR ($\lambda = 0.80$)** on the top-50 list to avoid consecutive near-identical papers, and reserve **15% of feed slots** (positions 5, 12, 19...) for high-velocity adjacent papers ($\cos \in [0.45, 0.70]$).

---

## 9. Core Data Model & API Contracts

### 9.1 PostgreSQL Schema (`pgvector` + `pg_trgm`)

```sql
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  display_name TEXT,
  global_taste_vector vector(768),
  preferences JSONB NOT NULL DEFAULT '{"theme": "dark", "layer_default": "problem", "audio_autoplay": false, "recency_mode": "balanced"}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE feed_queries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  query_text TEXT NOT NULL,
  filters JSONB NOT NULL DEFAULT '{}',
  query_embedding vector(768) NOT NULL,
  taste_vector vector(768),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE papers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  arxiv_id TEXT UNIQUE,
  doi TEXT UNIQUE,
  openalex_id TEXT UNIQUE,
  s2_paper_id TEXT UNIQUE,
  title TEXT NOT NULL,
  abstract TEXT NOT NULL,
  authors JSONB NOT NULL,
  categories TEXT[] NOT NULL DEFAULT '{}',
  concepts JSONB NOT NULL DEFAULT '[]',
  venue TEXT,
  published_at DATE NOT NULL,
  oa_pdf_url TEXT,
  ar5iv_url TEXT,
  citation_count INT NOT NULL DEFAULT 0,
  influential_citation_count INT NOT NULL DEFAULT 0,
  embedding vector(768),
  search_tsv tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(abstract, '')), 'B')
  ) STORED,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_papers_embedding ON papers USING hnsw (embedding vector_cosine_ops);
CREATE INDEX idx_papers_tsv ON papers USING gin (search_tsv);
CREATE INDEX idx_papers_pub ON papers (published_at DESC);

CREATE TABLE paper_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  paper_id UUID NOT NULL UNIQUE REFERENCES papers(id) ON DELETE CASCADE,
  hook JSONB NOT NULL,
  problem JSONB NOT NULL,
  method JSONB NOT NULL,
  results JSONB NOT NULL,
  limitations JSONB NOT NULL,
  key_figure_url TEXT,
  key_figure_caption TEXT,
  audio_script TEXT NOT NULL,
  audio_url TEXT,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('verified', 'repaired', 'abstract_only_fallback')),
  model_version TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_interactions (
  id UUID PRIMARY KEY, -- Client UUIDv7 for offline idempotency
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  paper_id UUID NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  feed_query_id UUID REFERENCES feed_queries(id) ON DELETE SET NULL,
  interaction_type TEXT NOT NULL CHECK (
    interaction_type IN ('like', 'unlike', 'bookmark', 'unbookmark', 'save', 'unsave', 'expand', 'dwell', 'skip')
  ),
  dwell_ms INT,
  client_ts TIMESTAMPTZ NOT NULL,
  server_ts TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_interactions_user_paper ON user_interactions (user_id, paper_id, client_ts DESC);

CREATE TABLE collections (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  is_deleted BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE collection_items (
  collection_id UUID NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  paper_id UUID NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
  note_markdown TEXT,
  tags TEXT[] NOT NULL DEFAULT '{}',
  added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  is_deleted BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, paper_id)
);

CREATE TABLE sync_states (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  last_sync_ts TIMESTAMPTZ NOT NULL,
  last_feed_cursor TEXT,
  platform TEXT NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_id)
);
```

### 9.2 Key REST & Sync Endpoints
- **`POST /v1/queries`** — Create a query-focused feed (`title`, `query_text`, `filters`); computes initial SPECTER2 embedding and primes top candidates.
- **`GET /v1/feed?query_id=&cursor=&limit=15&mode=balanced`** — Returns ranked `Paper` + `PaperCard` + `user_state` (`liked`, `bookmarked`, `collection_ids`) + `ranking_meta` (`reason`, `is_exploration`) and opaque `next_cursor`.
- **`POST /v1/interactions/batch`** — Idempotent batch endpoint (by client UUIDv7 `id`) for live actions and offline mobile outbox flush; enqueues async taste-vector updates and publishes `delta_available` to Redis Pub/Sub.
- **`GET /v1/sync/delta?since={iso_ts}&device_id={id}`** — Last-Write-Wins (LWW) incremental sync for `collections`, `collection_items`, `feed_queries`, and `paper_states` (with soft-deletes).
- **`GET /v1/sync/stream`** — SSE/WebSocket stream notifying connected Mobile & Web clients when another device mutates state.

---

## 10. Phased Implementation Roadmap

1. **Phase 1 — Ingestion & Card Pipeline (Backend Core):**
   - Set up FastAPI + Postgres (`pgvector`) + Redis/ARQ.
   - Build arXiv OAI-PMH harvester + `ar5iv`/PDF figure extractor + OpenAlex/S2 enrichment + claim-anchored LLM card generator.
2. **Phase 2 — Web Companion MVP (Fast Validation):**
   - Scaffold Next.js 15 3-pane layout with **Lekt** branding (`Newsreader` + `Plus Jakarta Sans` + `JetBrains Mono`), Dark/Warm Paper themes, PMRC card interactions, Focus Mode, and BibTeX/Markdown export.
3. **Phase 3 — Mobile Power-User App (Expo / React Native):**
   - Build `FlashList` vertical feed, swipe gestures, persistent 60s Audio Mini-Player, and `expo-sqlite` offline bookmark queue + LWW delta sync.
4. **Phase 4 — Behavioral Loop & Deep Dive Polish:**
   - Enable real-time SSE sync, `user_taste_vector` EMA updates, MMR diversity + 15% exploration slots, and context-locked paper Q&A.
