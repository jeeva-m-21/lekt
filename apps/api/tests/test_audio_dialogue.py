"""Audio on Render must never call a paid LLM: GET /v1/audio/{id}.mp3 is public, so each request
would be a paid call. Dialogue comes from the stored audio_script, else a card-based template."""
import httpx
import pytest

from app.config import settings
from app.services import tts_generator


@pytest.fixture
def no_network(monkeypatch: pytest.MonkeyPatch):
    calls: list = []

    async def record(*a, **kw):  # recorded, not raised: the code under test may swallow exceptions
        calls.append(a)
        raise httpx.ConnectError("blocked")

    monkeypatch.setattr(httpx.AsyncClient, "post", record)
    monkeypatch.setattr(settings, "fireworks_api_key", "set-but-must-not-be-used")
    yield
    assert calls == [], "audio must not make network/LLM calls"


async def test_no_llm_call_without_stored_script(no_network) -> None:
    turns = await tts_generator.generate_dialogue_turns(
        title="Fast Serving",
        hook_text="Serving gets 3x cheaper.",
        problem_bullets=[],
        method_bullets=[{"lead": "Batching", "text": "groups requests."}],
        results_bullets=[],
        limitations_bullets=[{"lead": "Memory", "text": "needs more VRAM."}],
    )
    assert turns[0]["speaker"] == "host" and "Fast Serving" in turns[0]["text"]
    assert any("VRAM" in t["text"] for t in turns)


async def test_stored_script_is_used(no_network) -> None:
    script = "Host: What changed in this paper today?\nResearcher: They batch requests so serving is cheaper."
    turns = await tts_generator.generate_dialogue_turns("T", "h", [], [], [], [], existing_script=script)
    assert [t["speaker"] for t in turns] == ["host", "expert"]
