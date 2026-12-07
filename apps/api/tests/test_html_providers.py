"""Full-text providers: arxiv.org/html (current papers) first, ar5iv (lags weeks) second.

ar5iv redirects brand-new papers to arxiv.org/abs with no LaTeXML document, which used to leave
the freshest papers without a full reader.
"""
import httpx

from app.services import paper_parser
from app.services.section_extractor import extract_from_arxiv_id
from tests.test_sprint2_pipeline import SAMPLE_AR5IV_HTML

ABS_PAGE = "<html><body>arXiv abstract page</body></html>"


def _client(arxiv_html: bool, ar5iv_html: bool) -> httpx.AsyncClient:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url.startswith("https://arxiv.org/html/"):
            return httpx.Response(200, text=SAMPLE_AR5IV_HTML) if arxiv_html else httpx.Response(404)
        if url.startswith("https://ar5iv.labs.arxiv.org/html/"):
            # real ar5iv behaviour for papers it has not converted yet: redirect to the abs page
            return httpx.Response(200, text=SAMPLE_AR5IV_HTML if ar5iv_html else ABS_PAGE)
        return httpx.Response(404)

    return httpx.AsyncClient(transport=httpx.MockTransport(handler), follow_redirects=True)


async def test_reader_prefers_native_arxiv_html() -> None:
    async with _client(arxiv_html=True, ar5iv_html=True) as c:
        doc = await paper_parser.fetch_and_parse_paper("2612.01000", client=c)
    assert doc is not None and doc.sections
    assert doc.source == "arxiv_html"
    assert doc.source_url.startswith("https://arxiv.org/html/2612.01000")


async def test_reader_falls_back_to_ar5iv() -> None:
    async with _client(arxiv_html=False, ar5iv_html=True) as c:
        doc = await paper_parser.fetch_and_parse_paper("2407.08608", client=c)
    assert doc is not None and doc.source == "ar5iv"


async def test_reader_returns_none_when_no_provider_has_full_text() -> None:
    async with _client(arxiv_html=False, ar5iv_html=False) as c:
        assert await paper_parser.fetch_and_parse_paper("2612.09999", client=c) is None


async def test_card_extractor_uses_arxiv_html_for_new_papers() -> None:
    async with _client(arxiv_html=True, ar5iv_html=False) as c:
        out = await extract_from_arxiv_id("2612.01000", abstract="abs", client=c)
    assert out["source"] == "arxiv_html"
    assert out["sections"]
