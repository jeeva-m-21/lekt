"""2-speaker dialogue (stored script or card template, no LLM) + fast parallel edge-tts MP3 synthesizer."""

from __future__ import annotations

import asyncio
import os
import re
from pathlib import Path

import edge_tts

AUDIO_CACHE_DIR = Path(__file__).resolve().parents[2] / "audio_cache"
VOICE_HOST = "en-US-AvaNeural"
VOICE_EXPERT = "en-US-AndrewNeural"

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
    """Stored audio_script when available, else a card-based template. Never calls an LLM: this runs
    on the public audio endpoint, so an LLM call here would be a paid call per request. Better
    scripts belong in the ingest (stored as audio_script)."""
    cached_turns = parse_dialogue_script(existing_script)
    if cached_turns:
        return cached_turns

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
    """Synthesize all dialogue turns via edge-tts (bounded concurrency) and return (path, duration_sec)."""
    safe_id = "".join(ch for ch in paper_id if ch.isalnum() or ch in "-_")
    if not safe_id:
        raise ValueError("Invalid paper_id for audio cache")
    AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    out_path = AUDIO_CACHE_DIR / f"{safe_id}.mp3"

    total_words = sum(len(t["text"].split()) for t in turns)
    sem = asyncio.Semaphore(4)

    async def _run_turn(text: str, voice: str) -> bytes:
        async with sem:
            return await _synthesize_single_turn(text, voice)

    tasks = [
        _run_turn(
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

    audio = b"".join(audio_parts)
    if not audio:
        raise RuntimeError("TTS produced no audio")
    # Write to a temp file and rename: a concurrent request never serves a half-written mp3.
    tmp_path = out_path.with_suffix(f".{os.getpid()}.{id(audio)}.tmp")
    try:
        tmp_path.write_bytes(audio)
        os.replace(tmp_path, out_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise
    duration_sec = max(15, round((total_words / 155.0) * 60))
    return out_path, duration_sec


def format_dialogue_script(turns: list[dict[str, str]]) -> str:
    return "\n".join(
        f"{'Host' if t['speaker'] == 'host' else 'Researcher'}: {t['text']}"
        for t in turns
    )
