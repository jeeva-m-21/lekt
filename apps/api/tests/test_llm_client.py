"""Card LLM provider is configurable (default: Meta Muse Spark 1.3 contributor, OpenAI-compatible).
Fireworks keeps only embeddings + reranking; its key must never be used for chat."""
import json

import httpx
import pytest

from app.config import settings
from app.services import llm_client


def _transport(seen: list, content: str = '{"ok": true}', finish: str = "stop") -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request, json.loads(request.content)))
        return httpx.Response(200, json={"choices": [{"message": {"content": content}, "finish_reason": finish}]})

    return httpx.MockTransport(handler)


@pytest.fixture
def meta(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "llm_api_key", "meta-key")
    monkeypatch.setattr(settings, "fireworks_api_key", "fw-key")


def test_defaults_point_at_muse_spark_contributor() -> None:
    assert settings.llm_base_url == "https://api.meta.ai/v1"
    assert settings.llm_model == "muse-spark-1.3-contributor"


async def test_chat_uses_llm_key_and_meta_safe_params(meta) -> None:
    seen: list = []
    async with httpx.AsyncClient(transport=_transport(seen)) as client:
        content, finish = await llm_client.chat_completion(
            [{"role": "system", "content": "s"}, {"role": "user", "content": "u"}], max_tokens=4096, client=client
        )
    assert (content, finish) == ('{"ok": true}', "stop")
    req, body = seen[0]
    assert str(req.url) == "https://api.meta.ai/v1/chat/completions"
    assert req.headers["authorization"] == "Bearer meta-key"
    assert body["model"] == "muse-spark-1.3-contributor"
    assert body["max_completion_tokens"] == 4096 and "max_tokens" not in body
    assert body["reasoning_effort"] == settings.llm_reasoning_effort
    # Meta: json_object isn't documented, and it asks to leave temperature at its default
    assert "response_format" not in body and "temperature" not in body


async def test_json_object_mode_is_opt_in(meta, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "llm_json_object", True)
    seen: list = []
    async with httpx.AsyncClient(transport=_transport(seen)) as client:
        await llm_client.chat_completion([{"role": "user", "content": "u"}], max_tokens=10, client=client)
    assert seen[0][1]["response_format"] == {"type": "json_object"}


async def test_unconfigured_never_falls_back_to_fireworks(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "llm_api_key", None)
    monkeypatch.setattr(settings, "fireworks_api_key", "fw-key")
    assert not llm_client.llm_configured()
    with pytest.raises(llm_client.LLMNotConfigured):
        await llm_client.chat_completion([{"role": "user", "content": "u"}], max_tokens=10)
