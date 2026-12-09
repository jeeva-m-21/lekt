"""Read time and audio length come from the paper, not placeholders (every card said 12 min / 58 s)."""

import uuid
from datetime import date

from app.services.reading_time import audio_seconds, full_text_word_count, read_time_minutes


def test_full_text_word_count_counts_paragraph_text_only() -> None:
    doc = {
        "sections": [
            {"original_blocks": [
                {"type": "paragraph", "text": "one two three"},
                {"type": "equation", "latex": "a + b = c"},
                {"type": "figure", "figureId": "f1"},
            ]},
            {"original_blocks": [{"type": "paragraph", "text": "  four   five "}]},
        ]
    }
    assert full_text_word_count(doc) == 5
    assert full_text_word_count(None) is None
    assert full_text_word_count({"sections": []}) is None


def test_read_time_minutes_is_unknown_without_full_text() -> None:
    assert read_time_minutes(None) is None
    assert read_time_minutes(0) is None
    assert read_time_minutes(100) == 1
    assert read_time_minutes(2300) == 10  # 230 words per minute
    assert read_time_minutes(9000) == 39


def test_audio_seconds_follows_the_script_length() -> None:
    assert audio_seconds("") == 5  # never zero (the schema requires > 0)
    assert audio_seconds(" ".join(["word"] * 150)) == 60  # ~150 spoken words per minute
    assert audio_seconds(" ".join(["word"] * 75)) == 30


def test_feed_item_uses_real_read_time_and_audio_length() -> None:
    from app.models import Paper, PaperCard
    from app.routers.feed import _row_to_feed_item

    layer = {"lead": "x", "bullets": []}
    paper = Paper(
        id=uuid.uuid4(), arxiv_id="2612.00001", title="T", abstract="a", authors=[], categories=["cs.LG"],
        published_at=date(2026, 12, 1), citation_count=0, influential_citation_count=0,
        community_upvotes=0, sources=["arxiv"], word_count=4600,
    )
    card = PaperCard(
        id=uuid.uuid4(), paper_id=paper.id, hook={"text": "A full sentence hook here."},
        problem=layer, method=layer, results={**layer, "metrics": []}, limitations=layer,
        audio_script=" ".join(["word"] * 150), verification_status="summary", model_version="x",
    )
    item = _row_to_feed_item(paper, card)
    assert item.paper.read_time_minutes == 20
    assert item.card.audio_duration_sec == 60

    paper.word_count = None
    assert _row_to_feed_item(paper, card).paper.read_time_minutes is None


def test_card_without_audio_length_gets_an_estimate_not_a_placeholder() -> None:
    from app.schemas import PaperCardContent

    layer = {"bullets": []}
    card = PaperCardContent.model_validate({
        "id": str(uuid.uuid4()), "paper_id": str(uuid.uuid4()), "hook": {"text": "h"},
        "problem": layer, "method": layer, "results": layer, "limitations": layer,
        "audio_script": " ".join(["word"] * 75), "verification_status": "summary",
    })
    assert card.audio_duration_sec == 30
