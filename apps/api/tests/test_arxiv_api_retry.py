"""arXiv's export API answers 429 "Rate exceeded" under load. A silent failure left every Hugging
Face record uncategorised, so the admission gate rejected the whole trending set as off-scope."""
import httpx

from app.services.sources import arxiv_api

ATOM = """<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
<entry><id>http://arxiv.org/abs/2612.07890v1</id><title>T</title>
<arxiv:primary_category term="cs.CV"/><category term="cs.CV"/><category term="cs.AI"/></entry></feed>"""


async def test_categories_retry_after_rate_limit(monkeypatch) -> None:
    calls = {"n": 0}
    slept: list[float] = []

    async def fake_sleep(s: float) -> None:
        slept.append(s)

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(429, text="Rate exceeded.")
        return httpx.Response(200, text=ATOM)

    monkeypatch.setattr(arxiv_api.asyncio, "sleep", fake_sleep)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        cats = await arxiv_api.fetch_arxiv_categories(["2612.07890"], client)
    assert cats == {"2612.07890": ["cs.CV", "cs.AI"]}
    assert calls["n"] == 2 and slept and slept[0] >= 3


async def test_categories_give_up_after_retries(monkeypatch) -> None:
    async def fake_sleep(s: float) -> None:
        pass

    monkeypatch.setattr(arxiv_api.asyncio, "sleep", fake_sleep)
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(429))) as client:
        assert await arxiv_api.fetch_arxiv_categories(["2612.07890"], client) == {}
