"""Hacker News source: arXiv papers engineers are discussing, ranked by HN points."""
from datetime import date

import httpx

from app.services.sources import fetch_from_sources
from app.services.sources.arxiv_api import parse_arxiv_atom_entries
from app.services.sources.hackernews import HackerNewsSource, extract_arxiv_id, parse_hn_hits

TODAY = date(2026, 12, 7)

HN_PAYLOAD = {
    "hits": [
        {"url": "https://arxiv.org/abs/2612.07426", "points": 76, "objectID": "1"},
        {"url": "https://arxiv.org/pdf/2612.07426v2", "points": 120, "objectID": "2"},  # same paper, keep max
        {"url": "https://www.arxiv.org/html/2612.00568v1#S3", "points": 80, "objectID": "3"},
        {"url": "https://arxiv.org/abs/2612.03914", "points": 4, "objectID": "4"},  # below min points
        {"url": "https://example.com/blog", "points": 300, "objectID": "5"},  # not arXiv
        {"url": None, "points": 50, "objectID": "6"},
    ]
}

ATOM = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <entry>
    <id>http://arxiv.org/abs/2612.07426v2</id>
    <published>2026-12-04T18:00:00Z</published>
    <title>Sparse   Attention
      at Scale</title>
    <summary>  We show sparse attention scales.  </summary>
    <author><name>Ada Lovelace</name></author>
    <author><name>Alan Turing</name></author>
    <arxiv:primary_category term="cs.LG"/>
    <category term="cs.CL"/><category term="cs.LG"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2612.00568v1</id>
    <published>2026-12-01T09:00:00Z</published>
    <title>Robots That Read</title>
    <summary>Robots read papers.</summary>
    <author><name>Grace Hopper</name></author>
    <category term="cs.RO"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/1907.01470v1</id>
    <published>2019-07-02T00:00:00Z</published>
    <title>An Old Classic</title>
    <summary>Old but discussed.</summary>
    <author><name>Old Author</name></author>
    <category term="cs.LG"/>
  </entry>
</feed>"""


def test_extract_arxiv_id_handles_abs_pdf_html_and_versions() -> None:
    assert extract_arxiv_id("https://arxiv.org/abs/2612.07426") == "2612.07426"
    assert extract_arxiv_id("https://arxiv.org/pdf/2612.07426v2.pdf") == "2612.07426"
    assert extract_arxiv_id("https://www.arxiv.org/html/2612.00568v1#S3") == "2612.00568"
    assert extract_arxiv_id("https://export.arxiv.org/abs/2401.1234") == "2401.1234"
    assert extract_arxiv_id("https://example.com/2612.07426") is None
    assert extract_arxiv_id(None) is None


def test_parse_hn_hits_keeps_max_points_per_paper_and_drops_noise() -> None:
    points = parse_hn_hits(HN_PAYLOAD, min_points=10)
    assert points == {"2612.07426": 120, "2612.00568": 80}


def test_parse_atom_entries_reads_full_metadata() -> None:
    entries = parse_arxiv_atom_entries(ATOM)
    rec = entries["2612.07426"]
    assert rec["title"] == "Sparse Attention at Scale"
    assert rec["abstract"] == "We show sparse attention scales."
    assert rec["authors"] == [{"name": "Ada Lovelace"}, {"name": "Alan Turing"}]
    assert rec["categories"] == ["cs.LG", "cs.CL"]  # primary first
    assert rec["published_at"] == date(2026, 12, 4)


async def test_source_builds_records_with_points_and_skips_stale_papers() -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(str(request.url))
        if request.url.host == "hn.algolia.com":
            return httpx.Response(200, json={**HN_PAYLOAD, "hits": HN_PAYLOAD["hits"] + [
                {"url": "https://arxiv.org/abs/1907.01470", "points": 50, "objectID": "7"}
            ]})
        if request.url.host == "export.arxiv.org":
            return httpx.Response(200, text=ATOM)
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        records = await HackerNewsSource(client=client, max_age_days=365).fetch(days_back=3, today=TODAY)

    by_id = {r.arxiv_id: r for r in records}
    assert set(by_id) == {"2612.07426", "2612.00568"}  # 2019 paper is too old for a daily feed
    top = by_id["2612.07426"]
    assert top.source == "hackernews"
    assert top.upvotes == 120
    assert top.categories[0] == "cs.LG"
    assert top.oa_pdf_url == "https://arxiv.org/pdf/2612.07426"
    hn_call = next(u for u in seen if "hn.algolia.com" in u)
    assert "created_at_i" in hn_call  # time-windowed query


async def test_source_survives_hn_outage() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(503)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        assert await HackerNewsSource(client=client).fetch(days_back=3, today=TODAY) == []


async def test_registered_in_fetch_from_sources(monkeypatch) -> None:
    async def fake_fetch(self, days_back: int = 3, today=None):
        return ["sentinel"]

    monkeypatch.setattr(HackerNewsSource, "fetch", fake_fetch)
    out = await fetch_from_sources(["hackernews"])
    assert out == {"hackernews": ["sentinel"]}


def test_hn_fallback_date_comes_from_the_arxiv_id_not_today() -> None:
    from app.services.arxiv_harvester import plausible_published_at

    # HN used `published_at or today`; an old paper with no arXiv date looked brand new.
    assert plausible_published_at("2104.02754", date(2026, 12, 9)) == date(2021, 4, 1)
