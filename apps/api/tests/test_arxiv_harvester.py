from datetime import date
from unittest.mock import AsyncMock, patch

import httpx

from app.services.arxiv_harvester import (
    ArxivHarvester,
    normalize_arxiv_id,
    parse_oai_pmh_xml,
)

SAMPLE_OAI_PAGE_1 = """<?xml version="1.0" encoding="UTF-8"?>
<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <responseDate>2026-11-25T08:00:00Z</responseDate>
  <request verb="ListRecords" metadataPrefix="arXiv" set="cs">https://export.arxiv.org/oai2</request>
  <ListRecords>
    <record>
      <header>
        <identifier>oai:arXiv.org:2407.08608</identifier>
        <datestamp>2024-07-12</datestamp>
        <setSpec>cs:cs:LG</setSpec>
      </header>
      <metadata>
        <arXiv xmlns="http://arxiv.org/OAI/arXiv/">
          <id>2407.08608v2</id>
          <created>2024-07-11</created>
          <authors>
            <author>
              <keyname>Shah</keyname>
              <forenames>Jay</forenames>
              <affiliation>Colfax Research</affiliation>
            </author>
            <author>
              <keyname>Dao</keyname>
              <forenames>Tri</forenames>
            </author>
          </authors>
          <title>FlashAttention-3: Fast and Accurate Attention
            with Asynchrony</title>
          <categories>cs.LG cs.AR</categories>
          <doi>10.1234/fa3</doi>
          <abstract>We present FlashAttention-3 for Hopper GPUs.</abstract>
        </arXiv>
      </metadata>
    </record>
    <record>
      <header status="deleted">
        <identifier>oai:arXiv.org:2407.00001</identifier>
        <datestamp>2024-07-12</datestamp>
      </header>
    </record>
    <record>
      <header>
        <identifier>oai:arXiv.org:2407.99999</identifier>
        <datestamp>2024-07-12</datestamp>
      </header>
      <metadata>
        <arXiv xmlns="http://arxiv.org/OAI/arXiv/">
          <id>2407.99999</id>
          <created>2024-07-10</created>
          <authors>
            <author><keyname>Euler</keyname><forenames>Leonhard</forenames></author>
          </authors>
          <title>Pure Optimization Paper</title>
          <categories>math.OC</categories>
          <abstract>Not in cs.AI, cs.LG, or cs.CL.</abstract>
        </arXiv>
      </metadata>
    </record>
    <resumptionToken>token-page-2</resumptionToken>
  </ListRecords>
</OAI-PMH>
"""

SAMPLE_OAI_PAGE_2 = """<?xml version="1.0" encoding="UTF-8"?>
<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/">
  <ListRecords>
    <record>
      <header>
        <identifier>oai:arXiv.org:2407.08608</identifier>
        <datestamp>2024-07-13</datestamp>
      </header>
      <metadata>
        <arXiv xmlns="http://arxiv.org/OAI/arXiv/">
          <id>arXiv:2407.08608v3</id>
          <created>2024-07-11</created>
          <authors>
            <author><keyname>Shah</keyname><forenames>Jay</forenames></author>
          </authors>
          <title>FlashAttention-3: Fast and Accurate Attention with Asynchrony</title>
          <categories>cs.LG cs.AR</categories>
          <abstract>Updated abstract for duplicate canonical ID test.</abstract>
        </arXiv>
      </metadata>
    </record>
    <record>
      <header>
        <identifier>oai:arXiv.org:2401.08541</identifier>
        <datestamp>2024-01-17</datestamp>
      </header>
      <metadata>
        <arXiv xmlns="http://arxiv.org/OAI/arXiv/">
          <id>2401.08541</id>
          <created>2024-01-16</created>
          <authors>
            <author><keyname>Cai</keyname><forenames>Tianle</forenames></author>
          </authors>
          <title>Medusa: Simple LLM Inference Acceleration</title>
          <categories>cs.CL cs.AI</categories>
          <abstract>Multiple decoding heads for speculative decoding.</abstract>
        </arXiv>
      </metadata>
    </record>
    <resumptionToken/>
  </ListRecords>
</OAI-PMH>
"""

NO_RECORDS_XML = """<?xml version="1.0" encoding="UTF-8"?>
<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/">
  <error code="noRecordsMatch">No records match the request.</error>
</OAI-PMH>
"""


def test_normalize_arxiv_id() -> None:
    assert normalize_arxiv_id("2407.08608v1") == "2407.08608"
    assert normalize_arxiv_id("arXiv:2401.08541v12") == "2401.08541"
    assert normalize_arxiv_id("hep-th/9901001v3") == "hep-th/9901001"
    assert normalize_arxiv_id("2407.08608") == "2407.08608"


def test_parse_oai_pmh_xml_filters_categories_and_skips_deleted() -> None:
    result = parse_oai_pmh_xml(
        SAMPLE_OAI_PAGE_1, target_categories=["cs.AI", "cs.LG", "cs.CL"]
    )
    assert result.resumption_token == "token-page-2"
    assert len(result.records) == 1

    paper = result.records[0]
    assert paper.arxiv_id == "2407.08608"
    assert paper.title == "FlashAttention-3: Fast and Accurate Attention with Asynchrony"
    assert paper.authors == [
        {"name": "Jay Shah", "affiliation": "Colfax Research"},
        {"name": "Tri Dao"},
    ]
    assert paper.categories == ["cs.LG", "cs.AR"]
    assert paper.published_at == date(2024, 7, 11)
    assert paper.doi == "10.1234/fa3"
    assert paper.oa_pdf_url == "https://arxiv.org/pdf/2407.08608"
    assert paper.ar5iv_url == "https://ar5iv.labs.arxiv.org/html/2407.08608"


def test_parse_oai_pmh_no_records_match() -> None:
    result = parse_oai_pmh_xml(NO_RECORDS_XML, target_categories=["cs.AI"])
    assert result.records == []
    assert result.resumption_token is None


async def test_harvester_fetch_records_pagination_and_crawl_delay() -> None:
    seen_urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        if "resumptionToken=token-page-2" in str(request.url):
            return httpx.Response(200, text=SAMPLE_OAI_PAGE_2)
        return httpx.Response(200, text=SAMPLE_OAI_PAGE_1)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as mock_client:
        harvester = ArxivHarvester(
            categories=["cs.AI", "cs.LG", "cs.CL"],
            crawl_delay_seconds=3.0,
            client=mock_client,
        )
        with patch("app.services.arxiv_harvester.asyncio.sleep", new_callable=AsyncMock) as sleep_mock:
            records = await harvester.fetch_records(from_date=date(2024, 7, 1))

    assert len(seen_urls) == 2
    assert "verb=ListRecords" in seen_urls[0]
    assert "metadataPrefix=arXiv" in seen_urls[0]
    assert "from=2024-07-01" in seen_urls[0]
    assert "resumptionToken=token-page-2" in seen_urls[1]
    sleep_mock.assert_awaited_once_with(3.0)

    # Deduplicated across pages by canonical arxiv_id: 2407.08608 and 2401.08541
    ids = {r.arxiv_id for r in records}
    assert ids == {"2407.08608", "2401.08541"}


async def test_harvester_upsert_papers_executes_pg_insert() -> None:
    parsed = parse_oai_pmh_xml(
        SAMPLE_OAI_PAGE_1, target_categories=["cs.AI", "cs.LG", "cs.CL"]
    )
    fake_session = AsyncMock()
    harvester = ArxivHarvester()

    count = await harvester.upsert_papers(fake_session, parsed.records)
    assert count == 1
    fake_session.execute.assert_awaited_once()
    fake_session.commit.assert_awaited_once()


# Real record (fetched 2026-12-09): arXiv's OAI feed reports created=2026-11-20 for a paper first
# submitted in June 2019. The feed showed it as "2026", and it ranked as brand new.
REAL_REINGESTED_RECORD = """<?xml version="1.0" encoding="UTF-8"?>
<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/">
  <ListRecords>
    <record>
      <header>
        <identifier>oai:arXiv.org:1906.07774</identifier>
        <datestamp>2026-11-23</datestamp>
      </header>
      <metadata>
        <arXiv xmlns="http://arxiv.org/OAI/arXiv/">
          <id>1906.07774</id>
          <created>2026-11-20</created>
          <updated>2026-11-23</updated>
          <authors><author><keyname>Thomas</keyname><forenames>Valentin</forenames></author></authors>
          <title>On the interplay between noise and curvature</title>
          <categories>cs.LG stat.ML</categories>
          <abstract>We study SGD.</abstract>
        </arXiv>
      </metadata>
    </record>
  </ListRecords>
</OAI-PMH>"""


def test_parse_oai_pmh_never_dates_a_paper_after_its_arxiv_id_month() -> None:
    result = parse_oai_pmh_xml(REAL_REINGESTED_RECORD, target_categories=["cs.LG"])
    assert result.records[0].published_at == date(2019, 6, 1)


def test_arxiv_id_month() -> None:
    from app.services.arxiv_harvester import arxiv_id_month

    assert arxiv_id_month("1906.07774") == date(2019, 6, 1)
    assert arxiv_id_month("2512.01234v3") == date(2025, 12, 1)
    assert arxiv_id_month("cs/0601001") == date(2006, 1, 1)
    assert arxiv_id_month("hep-th/9901001") == date(1999, 1, 1)
    assert arxiv_id_month("not-an-id") is None


def test_plausible_published_at_keeps_good_dates_and_clamps_impossible_ones() -> None:
    from app.services.arxiv_harvester import plausible_published_at

    # Same month as the ID: trust the exact day.
    assert plausible_published_at("2612.04567", date(2026, 12, 7)) == date(2026, 12, 7)
    # Submitted on the last day of the month, announced the next day: still plausible.
    assert plausible_published_at("2611.30001", date(2026, 12, 1)) == date(2026, 12, 1)
    # Years after the ID month: impossible for v1, clamp to the ID month.
    assert plausible_published_at("1906.07774", date(2026, 11, 20)) == date(2019, 6, 1)
    # Unknown ID format: leave the date alone.
    assert plausible_published_at("weird", date(2026, 11, 20)) == date(2026, 11, 20)
