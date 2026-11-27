"""Curated 2-speaker researcher dialogue (Fireworks minimax) + fast parallel edge-tts MP3 synthesizer."""

from __future__ import annotations

import asyncio
import json
import re
from pathlib import Path

import edge_tts
import httpx

from app.config import settings

AUDIO_CACHE_DIR = Path(__file__).resolve().parents[2] / "audio_cache"
VOICE_HOST = "en-US-AvaNeural"
VOICE_EXPERT = "en-US-AndrewNeural"

DIALOGUE_SYSTEM_PROMPT = """You write a sharp, natural 60-second spoken dialogue between two researchers:
- "host": curious technical interviewer who asks pointed questions (including "what's the catch or limitation?")
- "expert": calm domain researcher explaining the mechanism and evidence clearly

STRICT SPEECH RULES:
1. Total length: 6 to 8 short turns, ~140 to 180 words total.
2. Write ONLY for the ear:
   - Spell out math/symbols in plain words (e.g. "O of n squared", "L-P norm", "K-V cache").
   - NEVER include bracketed citations like [1] or LaTeX $...$ syntax.
   - NEVER use marketing hype ("groundbreaking", "paves the way", "novel framework").
3. Cover: (a) what changed, (b) the actual mechanism, (c) one concrete result or number, (d) the real limitation.
Return ONLY valid JSON: {"turns": [{"speaker": "host" | "expert", "text": "..."}]}"""


def parse_dialogue_script(script: str | None) -> list[dict[str, str]]:
    """Parse stored 'Host: ...\\nResearcher: ...' script into dialogue turns without calling an LLM."""
    if not script or len(script.split()) < 12:
        return []
    turns: list[dict[str, str]] = []
    for raw_line in script.splitlines():
        line = re.sub(r"\s+", " ", raw_line).strip()
        if not line:
            continue
        lower = line.lower()
        if lower.startswith("host:"):
            text = line[5:].strip()
            speaker = "host"
        elif lower.startswith("researcher:"):
            text = line[11:].strip()
            speaker = "expert"
        elif lower.startswith("expert:"):
            text = line[7:].strip()
            speaker = "expert"
        else:
            text = line
            speaker = "expert" if len(turns) % 2 == 1 else "host"
        # Strip any stray LaTeX delimiters for clean speech
        text = re.sub(r"\$[^$]+\$", "the equation", text)
        if text:
            turns.append({"speaker": speaker, "text": text})
    return turns


def _build_instant_turns(
    title: str,
    hook_text: str,
    method_bullets: list[dict],
    limitations_bullets: list[dict],
) -> list[dict[str, str]]:
    turns = [
        {"speaker": "host", "text": f"Let's unpack {title}. What changed here?"},
        {"speaker": "expert", "text": hook_text},
    ]
    if method_bullets:
        b = method_bullets[0]
        turns.append(
            {
                "speaker": "expert",
                "text": f"Here is how it works: {b.get('lead', '')} {b.get('text', '')}".strip(),
            }
        )
    if limitations_bullets:
        lim = limitations_bullets[0]
        turns.append(
            {
                "speaker": "host",
                "text": f"And what is the catch? {lim.get('lead', '')} {lim.get('text', '')}".strip(),
            }
        )
    return turns


async def generate_dialogue_turns(
    title: str,
    hook_text: str,
    problem_bullets: list[dict],
    method_bullets: list[dict],
    results_bullets: list[dict],
    limitations_bullets: list[dict],
    existing_script: str | None = None,
) -> list[dict[str, str]]:
    """Use stored audio_script when available; otherwise generate via Fireworks with a tight 10s timeout."""
    cached_turns = parse_dialogue_script(existing_script)
    if cached_turns:
        return cached_turns

    if not settings.fireworks_api_key:
        return _build_instant_turns(title, hook_text, method_bullets, limitations_bullets)

    payload_context = {
        "title": title,
        "hook": hook_text,
        "problem": problem_bullets[:2],
        "method": method_bullets[:2],
        "results": results_bullets[:2],
        "limitations": limitations_bullets[:2],
    }

    url = f"{settings.fireworks_base_url.rstrip('/')}/chat/completions"
    headers = {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Authorization": f"Bearer {settings.fireworks_api_key}",
    }
    body = {
        "model": settings.fireworks_llm_model,
        "max_tokens": 1024,
        "temperature": 0.4,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": DIALOGUE_SYSTEM_PROMPT},
            {"role": "user", "content": json.dumps(payload_context, ensure_ascii=False)},
        ],
    }

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(url, headers=headers, json=body)
            resp.raise_for_status()
            msg = resp.json()["choices"][0]["message"]
            raw = msg.get("content") or ""
        if not raw.strip():
            raise ValueError("Empty content from Fireworks")
        cleaned = re.sub(r"^```json\s*|\s*```$", "", raw.strip())
        parsed = json.loads(cleaned)
        turns = parsed.get("turns", [])
        valid = [
            {
                "speaker": "host" if t.get("speaker") == "host" else "expert",
                "text": re.sub(r"\s+", " ", str(t.get("text", ""))).strip(),
            }
            for t in turns
            if isinstance(t, dict) and str(t.get("text", "")).strip()
        ]
        if valid:
            return valid
    except Exception:
        pass

    return _build_instant_turns(title, hook_text, method_bullets, limitations_bullets)


async def _synthesize_single_turn(text: str, voice: str) -> bytes:
    """Synthesize one turn with a 12s timeout."""
    chunks: list[bytes] = []
    communicate = edge_tts.Communicate(text, voice)

    async def _collect() -> bytes:
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                chunks.append(chunk["data"])
        return b"".join(chunks)

    return await asyncio.wait_for(_collect(), timeout=12.0)


async def synthesize_dialogue_mp3(
    paper_id: str, turns: list[dict[str, str]]
) -> tuple[Path, int]:
    """Synthesize all dialogue turns concurrently via edge-tts and return (path, duration_sec)."""
    AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    out_path = AUDIO_CACHE_DIR / f"{paper_id}.mp3"

    total_words = sum(len(t["text"].split()) for t in turns)
    tasks = [
        _synthesize_single_turn(
            t["text"],
            VOICE_HOST if t["speaker"] == "host" else VOICE_EXPERT,
        )
        for t in turns
    ]
    results = await asyncio.gather(*tasks, return_exceptions=True)

    audio_parts = [res for res in results if isinstance(res, bytes) and res]
    if not audio_parts and turns:
        # Fallback: synthesize concise single-turn summary
        fallback_bytes = await _synthesize_single_turn(turns[0]["text"], VOICE_EXPERT)
        if fallback_bytes:
            audio_parts = [fallback_bytes]

    out_path.write_bytes(b"".join(audio_parts))
    duration_sec = max(15, round((total_words / 155.0) * 60))
    return out_path, duration_sec


def format_dialogue_script(turns: list[dict[str, str]]) -> str:
    return "\n".join(
        f"{'Host' if t['speaker'] == 'host' else 'Researcher'}: {t['text']}"
        for t in turns
    )
