"""Lossless ar5iv HTML parser extracting verbatim sections, equations, and figures."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from urllib.parse import urljoin

import httpx
from bs4 import BeautifulSoup, Tag


def _clean_ws(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


@dataclass
class ParsedFigure:
    id: str
    label: str
    url: str
    caption: str


@dataclass
class ParsedSection:
    id: str
    number: str
    heading: str
    original_blocks: list[dict] = field(default_factory=list)


@dataclass
class ParsedPaperDocument:
    arxiv_id: str
    source_url: str
    abstract_original: str
    figures: list[ParsedFigure] = field(default_factory=list)
    sections: list[ParsedSection] = field(default_factory=list)
    source: str = "ar5iv"


# Full-text HTML providers, best first. Both serve LaTeXML markup, so one parser handles both.
# arxiv.org/html has papers from the day they are announced; ar5iv lags by weeks and redirects
# not-yet-converted papers to the abs page.
HTML_PROVIDERS: tuple[tuple[str, str], ...] = (
    ("arxiv_html", "https://arxiv.org/html/{id}"),
    ("ar5iv", "https://ar5iv.labs.arxiv.org/html/{id}"),
)


def _extract_heading_parts(h_tag: Tag | None, fallback_idx: int) -> tuple[str, str]:
    if not h_tag:
        return str(fallback_idx), f"Section {fallback_idx}"
    tag_el = h_tag.select_one(".ltx_tag_section")
    number = _clean_ws(tag_el.get_text(" ", strip=True)) if tag_el else ""
    raw_text = _clean_ws(h_tag.get_text(" ", strip=True))
    if number and raw_text.startswith(number):
        heading = raw_text[len(number) :].strip(" .:-")
    else:
        heading = raw_text
    if not number:
        number = str(fallback_idx)
    return number, heading or f"Section {fallback_idx}"


def _extract_paragraph_text(p_tag: Tag) -> str:
    # Preserve math alttext inline when LaTeXML renders MathML
    clone = BeautifulSoup(str(p_tag), "html.parser")
    for math in clone.select("math[alttext]"):
        alt = math.get("alttext", "").strip()
        math.replace_with(f" ${alt}$ " if alt else "")
    return _clean_ws(clone.get_text(" ", strip=True))


async def fetch_and_parse_paper(
    arxiv_id: str, timeout: float = 20.0, client: httpx.AsyncClient | None = None
) -> ParsedPaperDocument | None:
    """Try each full-text provider in order; return the first lossless parse with sections."""
    clean_id = arxiv_id.strip()
    owns_client = client is None
    http = client or httpx.AsyncClient(follow_redirects=True, timeout=timeout)
    try:
        for source, template in HTML_PROVIDERS:
            try:
                resp = await http.get(template.format(id=clean_id))
            except Exception:
                continue
            if resp.status_code != 200 or not resp.text.strip():
                continue
            doc = parse_latexml_document(resp.text, str(resp.url), clean_id, source)
            if doc.sections:
                return doc
        return None
    finally:
        if owns_client:
            await http.aclose()


async def fetch_and_parse_ar5iv(
    arxiv_id: str, timeout: float = 20.0
) -> ParsedPaperDocument | None:
    """Backward-compatible name; now walks every full-text provider."""
    return await fetch_and_parse_paper(arxiv_id, timeout=timeout)


def parse_latexml_document(
    html: str, final_url: str, clean_id: str, source: str = "ar5iv"
) -> ParsedPaperDocument:
    """Parse LaTeXML HTML (arxiv.org/html or ar5iv) into verbatim sections and figures."""
    soup = BeautifulSoup(html, "html.parser")

    # 1. Verbatim Abstract
    abstract_parts = [
        _extract_paragraph_text(p)
        for p in soup.select("div.ltx_abstract p.ltx_p")
        if _clean_ws(p.get_text())
    ]
    abstract_original = " ".join(abstract_parts).strip()

    # 2. Figures (index by DOM element id or generated fig-N)
    # Match both <img src="..."> and <object data="..."> (used by ar5iv for SVGs)
    figures: list[ParsedFigure] = []
    fig_id_by_dom_id: dict[str, str] = {}
    for idx, fig_el in enumerate(soup.select("figure.ltx_figure"), start=1):
        # Skip nested subfigures (handled by their parent figure.ltx_figure)
        if fig_el.find_parent("figure", class_="ltx_figure"):
            continue
        media_url: str | None = None
        img = fig_el.select_one("img[src]")
        if img and img.get("src"):
            media_url = urljoin(final_url, str(img["src"]))
        else:
            obj = fig_el.select_one("object[data]")
            if obj and obj.get("data"):
                media_url = urljoin(final_url, str(obj["data"]))
        if not media_url or not media_url.startswith(("http://", "https://")):
            continue
        cap_el = fig_el.select_one("figcaption.ltx_caption")
        caption = _clean_ws(cap_el.get_text(" ", strip=True)) if cap_el else f"Figure {idx}"
        fig_id = f"fig-{len(figures) + 1}"
        label_match = re.match(r"^(Figure\s+\d+)", caption, re.IGNORECASE)
        label = label_match.group(1) if label_match else f"Figure {len(figures) + 1}"
        figures.append(
            ParsedFigure(id=fig_id, label=label, url=media_url, caption=caption)
        )
        if fig_el.get("id"):
            fig_id_by_dom_id[str(fig_el["id"])] = fig_id

    # 3. Verbatim Sections (preserve every paragraph, equation, and figure order)
    sections: list[ParsedSection] = []
    for s_idx, sec_el in enumerate(soup.select("section.ltx_section"), start=1):
        if sec_el.find_parent("section", class_="ltx_section"):
            continue
        h_tag = sec_el.find(["h2", "h3"], class_="ltx_title_section", recursive=False)
        number, heading = _extract_heading_parts(h_tag, s_idx)
        sec_id = f"sec-{s_idx}"
        blocks: list[dict] = []
        b_idx = 0

        # Walk direct and subsection paragraphs, equations, and figures in document order
        for node in sec_el.descendants:
            if not isinstance(node, Tag):
                continue
            classes = node.get("class") or []

            if node.name == "p" and "ltx_p" in classes:
                # Skip captions or table cell paragraphs to avoid duplicates
                if node.find_parent("figcaption") or node.find_parent("table", class_="ltx_tabular"):
                    continue
                text = _extract_paragraph_text(node)
                if text:
                    b_idx += 1
                    blocks.append({"id": f"b-{s_idx}-{b_idx}", "type": "paragraph", "text": text})
            elif node.name == "table" and "ltx_equation" in classes:
                math = node.select_one("math[alttext]")
                latex = str(math.get("alttext", "")).strip() if math else _clean_ws(node.get_text(" ", strip=True))
                if latex:
                    b_idx += 1
                    blocks.append({"id": f"b-{s_idx}-{b_idx}", "type": "equation", "latex": latex})
            elif node.name == "figure" and "ltx_figure" in classes:
                dom_id = str(node.get("id") or "")
                mapped_fig = fig_id_by_dom_id.get(dom_id)
                if mapped_fig:
                    b_idx += 1
                    blocks.append({"id": f"b-{s_idx}-{b_idx}", "type": "figure", "figureId": mapped_fig})

        if blocks:
            sections.append(
                ParsedSection(
                    id=sec_id,
                    number=number,
                    heading=heading,
                    original_blocks=blocks,
                )
            )

    return ParsedPaperDocument(
        arxiv_id=clean_id,
        source_url=final_url,
        abstract_original=abstract_original,
        figures=figures,
        sections=sections,
        source=source,
    )
