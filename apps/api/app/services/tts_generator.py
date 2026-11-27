"""Curated 2-speaker researcher dialogue (Fireworks minimax) + edge-tts MP3 synthesizer."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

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


async def generate_dialogue_turns(
    title: str,
    hook_text: str,
    problem_bullets: list[dict],
    method_bullets: list[dict],
    results_bullets: list[dict],
    limitations_bullets: list[dict],
) -> list[dict[str, str]]:
    """Generate a 2-speaker researcher dialogue script via Fireworks minimax-m3p1-flash."""
    if not settings.fireworks_api_key:
        return [
            {"speaker": "host", "text": f"Let's unpack {title}. What's the core idea?"},
            {"speaker": "expert", "text": hook_text},
        ]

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
        "max_tokens": 4096,
        "temperature": 0.4,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": DIALOGUE_SYSTEM_PROMPT},
            {"role": "user", "content": json.dumps(payload_context, ensure_ascii=False)},
        ],
    }

    try:
        async with httpx.AsyncClient(timeout=45.0) as client:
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

    fallback_turns = [
        {"speaker": "host", "text": f"Let's unpack {title}. What changed here?"},
        {"speaker": "expert", "text": hook_text},
    ]
    if method_bullets:
        b = method_bullets[0]
        fallback_turns.append(
            {"speaker": "expert", "text": f"Here is how it works: {b.get('lead', '')} {b.get('text', '')}"}
        )
    if limitations_bullets:
        l = limitations_bullets[0]
        fallback_turns.append(
            {"speaker": "host", "text": f"And what is the catch? {l.get('lead', '')} {l.get('text', '')}"}
        )
    return fallback_turns


async def synthesize_dialogue_mp3(
    paper_id: str, turns: list[dict[str, str]]
) -> tuple[Path, int]:
    """Synthesize a 2-voice MP3 using edge-tts and return (path, estimated_duration_sec)."""
    AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    out_path = AUDIO_CACHE_DIR / f"{paper_id}.mp3"

    audio_chunks: list[bytes] = []
    total_words = 0

    for turn in turns:
        text = turn["text"]
        total_words += len(text.split())
        voice = VOICE_HOST if turn["speaker"] == "host" else VOICE_EXPERT
        communicate = edge_tts.Communicate(text, voice)
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                audio_chunks.append(chunk["data"])

    out_path.write_bytes(b"".join(audio_chunks))
    duration_sec = max(15, round((total_words / 155.0) * 60))
    return out_path, duration_sec


def format_dialogue_script(turns: list[dict[str, str]]) -> str:
    return "\n".join(
        f"{'Host' if t['speaker'] == 'host' else 'Researcher'}: {t['text']}"
        for t in turns
    )
