# Data pipeline and card quality gate

(Moved out of AGENTS.md to keep always-loaded context small.)

## Data pipeline (`daily-ingest.yml`)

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
