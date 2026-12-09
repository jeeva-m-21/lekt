"""Honest read time and audio length, derived from the paper and the spoken script."""

from typing import Any

WORDS_PER_MINUTE_READ = 230  # adult silent reading of technical prose
WORDS_PER_SECOND_SPOKEN = 2.5  # ~150 words per minute for the TTS brief
MIN_AUDIO_SECONDS = 5


def full_text_word_count(full_document: dict[str, Any] | None) -> int | None:
    """Words in the parsed paper's paragraphs (equations and figures excluded). None if unknown."""
    if not full_document:
        return None
    words = 0
    for section in full_document.get("sections") or []:
        for block in section.get("original_blocks") or []:
            if block.get("type") == "paragraph":
                words += len(str(block.get("text") or "").split())
    return words or None


def read_time_minutes(word_count: int | None) -> int | None:
    """Minutes to read the full paper, or None when the full text was never parsed."""
    if not word_count or word_count <= 0:
        return None
    return max(1, round(word_count / WORDS_PER_MINUTE_READ))


def audio_seconds(script: str | None) -> int:
    """Estimated length of the spoken brief. Clients replace it with the real MP3 length once loaded."""
    words = len((script or "").split())
    return max(MIN_AUDIO_SECONDS, round(words / WORDS_PER_SECOND_SPOKEN))
