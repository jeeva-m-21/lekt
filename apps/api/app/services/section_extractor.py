from html.parser import HTMLParser
import re
from typing import Any
from urllib.parse import urljoin

import httpx

from app.services.arxiv_harvester import normalize_arxiv_id

try:
    from bs4 import BeautifulSoup  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover - exercised when bs4 is absent
    BeautifulSoup = None  # type: ignore[assignment]

try:
    import fitz  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover - exercised when pymupdf is absent
    fitz = None  # type: ignore[assignment]


AR5IV_HTML_BASE = "https://ar5iv.labs.arxiv.org/html/"
ARXIV_HTML_BASE = "https://arxiv.org/html/"
ARXIV_PDF_BASE = "https://arxiv.org/pdf/"

_FIGURE_KEYWORD_WEIGHTS: tuple[tuple[str, float], ...] = (
    ("architecture", 3.0),
    ("overview", 3.0),
    ("pipeline", 2.5),
    ("results", 2.0),
    ("comparison", 2.0),
    ("fig. 1", 2.0),
    ("figure 1", 2.0),
    ("framework", 1.5),
)

_VOID_TAGS = frozenset(
    {
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    }
)


def _collapse_ws(text: str | None) -> str:
    if not text:
        return ""
    return " ".join(text.split())


_FIGURE_PENALTY_RE = re.compile(r"(?:^|[/._-])(logo|icon|badge|favicon)(?:[._-]|$)", re.IGNORECASE)


def score_figure_caption(caption: str, fig_id: str = "", url: str = "") -> float:
    """Score a figure by caption keywords to identify the best Hero Figure."""
    if not url:
        return 0.0

    lowered = caption.lower()
    score = 1.0 if caption.strip() else 0.2
    for keyword, weight in _FIGURE_KEYWORD_WEIGHTS:
        if keyword in lowered:
            score += weight

    if fig_id and re.search(r"(?:^|[._-])f1$", fig_id, re.IGNORECASE):
        score += 1.0
    if _FIGURE_PENALTY_RE.search(url) or _FIGURE_PENALTY_RE.search(lowered):
        score -= 2.0

    return round(score, 2)


def select_hero_figure(figures: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Return the highest-scoring figure with a non-empty URL, if any."""
    candidates = [fig for fig in figures if fig.get("url")]
    if not candidates:
        return None
    return max(
        candidates,
        key=lambda fig: float(
            fig["score"]
            if "score" in fig
            else score_figure_caption(str(fig.get("caption") or ""), str(fig.get("id") or ""), str(fig.get("url") or ""))
        ),
    )


def _resolve_figure_url(src: str, base_url: str | None = None) -> str:
    cleaned = src.strip()
    if not cleaned:
        return ""
    if cleaned.startswith(("http://", "https://")):
        return cleaned
    if cleaned.lower().startswith(("data:", "javascript:", "vbscript:")):
        return ""
    if base_url:
        base = base_url if base_url.endswith("/") else f"{base_url}/"
        return urljoin(base, cleaned)
    return cleaned


class _FallbackAr5ivParser(HTMLParser):
    """Pure-Python HTMLParser fallback for ar5iv HTML when bs4 is unavailable."""

    def __init__(self, base_url: str | None = None) -> None:
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.sections: list[dict[str, str]] = []
        self.figures: list[dict[str, Any]] = []

        self._skip_depth = 0
        self._section_depth = 0
        self._current_section: dict[str, Any] | None = None
        self._in_heading = False
        self._heading_tag: str | None = None
        self._heading_buf: list[str] = []

        self._in_abstract_div = False
        self._abstract_div_depth = 0
        self._abstract_buf: list[str] = []

        self._in_figure = False
        self._figure_depth = 0
        self._current_figure: dict[str, Any] | None = None
        self._in_figcaption = False
        self._caption_buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_l = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        classes = attr_map.get("class", "").split()

        if tag_l in {"script", "style", "noscript"}:
            self._skip_depth += 1
            return

        if tag_l == "div" and "ltx_abstract" in classes and self._section_depth == 0:
            self._in_abstract_div = True
            self._abstract_div_depth = 1
            self._abstract_buf = []
            return
        if self._in_abstract_div and tag_l not in _VOID_TAGS:
            self._abstract_div_depth += 1

        if tag_l == "section":
            self._section_depth += 1
            if self._section_depth == 1:
                sec_id = attr_map.get("id") or f"sec-{len(self.sections) + 1}"
                self._current_section = {"id": sec_id, "heading": "", "text_parts": []}
            return

        if tag_l in {"h1", "h2", "h3", "h4"} and self._current_section is not None:
            if not self._current_section["heading"]:
                self._in_heading = True
                self._heading_tag = tag_l
                self._heading_buf = []
                return

        if tag_l == "figure":
            self._in_figure = True
            self._figure_depth = 1
            fig_id = attr_map.get("id") or f"fig-{len(self.figures) + 1}"
            self._current_figure = {"id": fig_id, "url": "", "caption": ""}
            return
        if self._in_figure and tag_l not in _VOID_TAGS:
            self._figure_depth += 1

        if self._in_figure and tag_l == "img" and self._current_figure is not None:
            if not self._current_figure["url"]:
                self._current_figure["url"] = _resolve_figure_url(
                    attr_map.get("src", ""), self.base_url
                )

        if self._in_figure and tag_l == "figcaption":
            self._in_figcaption = True
            self._caption_buf = []

    def handle_endtag(self, tag: str) -> None:
        tag_l = tag.lower()

        if tag_l in {"script", "style", "noscript"} and self._skip_depth > 0:
            self._skip_depth -= 1
            return

        if self._in_abstract_div:
            self._abstract_div_depth -= 1
            if self._abstract_div_depth <= 0:
                self._in_abstract_div = False
                abstract_text = _collapse_ws(" ".join(self._abstract_buf))
                if abstract_text:
                    # Strip leading "Abstract" label if present.
                    abstract_text = re.sub(r"^abstract[:.\s]*", "", abstract_text, flags=re.IGNORECASE)
                    if abstract_text:
                        self.sections.append(
                            {"id": "abstract", "heading": "Abstract", "text": abstract_text}
                        )
                self._abstract_buf = []
                return

        if self._in_heading and tag_l == self._heading_tag:
            if self._current_section is not None:
                self._current_section["heading"] = _collapse_ws(" ".join(self._heading_buf))
            self._in_heading = False
            self._heading_tag = None
            self._heading_buf = []
            return

        if self._in_figcaption and tag_l == "figcaption":
            if self._current_figure is not None:
                self._current_figure["caption"] = _collapse_ws(" ".join(self._caption_buf))
            self._in_figcaption = False
            self._caption_buf = []

        if self._in_figure and tag_l not in _VOID_TAGS:
            self._figure_depth -= 1
            if self._figure_depth <= 0 and tag_l == "figure":
                self._in_figure = False
                if self._current_figure is not None:
                    fig = self._current_figure
                    if fig["url"]:
                        fig["score"] = score_figure_caption(
                            fig["caption"], fig["id"], fig["url"]
                        )
                        self.figures.append(fig)
                self._current_figure = None
                return

        if tag_l == "section" and self._section_depth > 0:
            self._section_depth -= 1
            if self._section_depth == 0 and self._current_section is not None:
                text = _collapse_ws(" ".join(self._current_section["text_parts"]))
                heading = self._current_section["heading"] or self._current_section["id"]
                if text or heading:
                    self.sections.append(
                        {
                            "id": self._current_section["id"],
                            "heading": heading,
                            "text": text,
                        }
                    )
                self._current_section = None

    def handle_data(self, data: str) -> None:
        if self._skip_depth > 0:
            return
        if self._in_heading:
            self._heading_buf.append(data)
            return
        if self._in_figcaption:
            self._caption_buf.append(data)
            return
        if self._in_abstract_div:
            self._abstract_buf.append(data)
            return
        if self._current_section is not None and not self._in_figure:
            self._current_section["text_parts"].append(data)


def _parse_with_bs4(html: str, base_url: str | None = None) -> dict[str, Any]:
    soup = BeautifulSoup(html, "html.parser")
    for bad in soup(["script", "style", "noscript"]):
        bad.decompose()

    sections: list[dict[str, str]] = []
    abstract_div = soup.find("div", class_="ltx_abstract")
    if abstract_div is not None:
        abs_text = _collapse_ws(abstract_div.get_text(" "))
        abs_text = re.sub(r"^abstract[:.\s]*", "", abs_text, flags=re.IGNORECASE)
        if abs_text:
            sections.append({"id": "abstract", "heading": "Abstract", "text": abs_text})

    top_sections = [
        sec for sec in soup.find_all("section") if sec.find_parent("section") is None
    ]
    for idx, sec in enumerate(top_sections, start=1):
        sec_id = sec.get("id") or f"sec-{idx}"
        heading_el = sec.find(["h1", "h2", "h3", "h4"])
        heading = _collapse_ws(heading_el.get_text(" ")) if heading_el else sec_id

        # Extract prose without repeating the heading or figure captions.
        sec_copy = BeautifulSoup(str(sec), "html.parser")
        for tag in sec_copy(["h1", "h2", "h3", "h4", "figure"]):
            if tag.name == "figure" or tag.get_text(" ", strip=True) == (
                heading_el.get_text(" ", strip=True) if heading_el else ""
            ):
                tag.decompose()
        text = _collapse_ws(sec_copy.get_text(" "))
        if text or heading:
            sections.append({"id": str(sec_id), "heading": heading, "text": text})

    figures: list[dict[str, Any]] = []
    for idx, fig in enumerate(soup.find_all("figure"), start=1):
        fig_id = str(fig.get("id") or f"fig-{idx}")
        img = fig.find("img")
        url = _resolve_figure_url(img.get("src", "") if img else "", base_url)
        cap_el = fig.find("figcaption")
        caption = _collapse_ws(cap_el.get_text(" ")) if cap_el else ""
        if url:
            figures.append(
                {
                    "id": fig_id,
                    "url": url,
                    "caption": caption,
                    "score": score_figure_caption(caption, fig_id, url),
                }
            )

    figures.sort(key=lambda item: float(item["score"]), reverse=True)
    return {"sections": sections, "figures": figures}


def parse_ar5iv_html(html: str, base_url: str | None = None) -> dict[str, Any]:
    """Parse ar5iv HTML into ranked figures and structured text sections."""
    if not html or not html.strip():
        return {"sections": [], "figures": []}

    if BeautifulSoup is not None:
        return _parse_with_bs4(html, base_url=base_url)

    parser = _FallbackAr5ivParser(base_url=base_url)
    parser.feed(html)
    parser.close()
    parser.figures.sort(key=lambda item: float(item["score"]), reverse=True)
    return {"sections": parser.sections, "figures": parser.figures}


def extract_sections_from_pdf_bytes(pdf_bytes: bytes) -> list[dict[str, str]]:
    """Extract page-grouped text sections from PDF bytes when pymupdf (fitz) is installed."""
    if fitz is None or not pdf_bytes:
        return []

    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    try:
        full_text = "\n".join(page.get_text("text") for page in doc)
    finally:
        doc.close()

    cleaned = _collapse_ws(full_text)
    if not cleaned:
        return []
    return [{"id": "fulltext", "heading": "Full Text", "text": cleaned}]


async def extract_from_arxiv_id(
    arxiv_id: str,
    *,
    abstract: str | None = None,
    pdf_url: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Tiered extractor: arxiv.org/html, then ar5iv HTML, optional PyMuPDF PDF second, abstract fallback third."""
    norm_id = normalize_arxiv_id(arxiv_id)
    ar5iv_url = f"{AR5IV_HTML_BASE}{norm_id}"
    resolved_pdf_url = pdf_url or f"{ARXIV_PDF_BASE}{norm_id}.pdf"

    owns_client = client is None
    http = client or httpx.AsyncClient(timeout=15.0, follow_redirects=True)
    try:
        # arxiv.org/html has new papers immediately; ar5iv lags and redirects them to /abs
        for source, url in (("arxiv_html", f"{ARXIV_HTML_BASE}{norm_id}"), ("ar5iv", ar5iv_url)):
            try:
                resp = await http.get(url)
            except httpx.HTTPError:
                continue
            if resp.status_code != 200 or not resp.text.strip():
                continue
            parsed = parse_ar5iv_html(resp.text, base_url=str(resp.url) or url)
            if parsed["sections"]:
                return {
                    "source": source,
                    "sections": parsed["sections"],
                    "figures": parsed["figures"],
                    "hero_figure": select_hero_figure(parsed["figures"]),
                }

        if fitz is not None and resolved_pdf_url:
            try:
                pdf_resp = await http.get(resolved_pdf_url)
                if pdf_resp.status_code == 200 and pdf_resp.content:
                    pdf_sections = extract_sections_from_pdf_bytes(pdf_resp.content)
                    if pdf_sections:
                        return {
                            "source": "pdf",
                            "sections": pdf_sections,
                            "figures": [],
                            "hero_figure": None,
                        }
            except httpx.HTTPError:
                pass
    finally:
        if owns_client:
            await http.aclose()

    fallback_sections = (
        [{"id": "abstract", "heading": "Abstract", "text": _collapse_ws(abstract)}]
        if abstract and abstract.strip()
        else []
    )
    return {
        "source": "abstract_fallback",
        "sections": fallback_sections,
        "figures": [],
        "hero_figure": None,
    }
