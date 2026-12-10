"""One OpenAI-compatible chat call for card generation and the grounded overlay.

Provider comes from settings.llm_* (default: Meta Muse Spark 1.3 contributor). Fireworks is
deliberately not a fallback: it is budgeted for embeddings and reranking only."""

from __future__ import annotations

import httpx

from app.config import settings


class LLMNotConfigured(RuntimeError):
    pass


def llm_configured() -> bool:
    return bool(settings.llm_api_key)


async def chat_completion(
    messages: list[dict[str, str]],
    *,
    max_tokens: int,
    client: httpx.AsyncClient | None = None,
) -> tuple[str, str | None]:
    """Return (content, finish_reason). Raises LLMNotConfigured or httpx errors."""
    if not settings.llm_api_key:
        raise LLMNotConfigured("LLM_API_KEY is not configured")
    body: dict = {
        "model": settings.llm_model,
        "messages": messages,
        "max_completion_tokens": max_tokens,
        "reasoning_effort": settings.llm_reasoning_effort,
    }
    if settings.llm_json_object:
        body["response_format"] = {"type": "json_object"}
    own = client is None
    http = client or httpx.AsyncClient(timeout=httpx.Timeout(settings.llm_timeout_seconds, connect=15.0))
    try:
        resp = await http.post(
            f"{settings.llm_base_url.rstrip('/')}/chat/completions",
            headers={"Authorization": f"Bearer {settings.llm_api_key}", "Content-Type": "application/json"},
            json=body,
        )
        resp.raise_for_status()
        choice = (resp.json().get("choices") or [{}])[0]
    finally:
        if own:
            await http.aclose()
    return (choice.get("message") or {}).get("content") or "", choice.get("finish_reason")
