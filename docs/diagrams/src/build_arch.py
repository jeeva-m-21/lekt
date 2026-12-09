"""Generate docs/architecture.svg: an animated (SMIL) architecture diagram with official
Simple Icons brand marks and the Lekt brand fonts embedded, so it renders the same on GitHub."""
import base64, json, re, sys
from pathlib import Path

HERE = Path(__file__).parent
REPO = Path(__file__).resolve().parents[3]
FONTS = REPO / "apps/mobile/assets/fonts"
COLORS = json.loads((HERE / "colors.json").read_text())

W, H = 1800, 1060
BG, TILE, TILE2, LINE = "#121110", "#1B1916", "#221F1B", "#34302A"
PAPER, MUTED, DIM, AMBER = "#F4F1EA", "#A8A196", "#6F695F", "#E5A93C"
DARK_BRANDS = {"nextdotjs", "vercel", "render", "expo"}


def icon_path(slug):
    svg = (HERE / "icons" / f"{slug}.svg").read_text()
    return re.search(r' d="([^"]+)"', svg).group(1)


def icon(slug, x, y, size=26, color=None):
    c = color or (PAPER if slug in DARK_BRANDS else "#" + COLORS[slug])
    s = size / 24
    return f'<path transform="translate({x},{y}) scale({s:.4f})" d="{icon_path(slug)}" fill="{c}"/>'


def spark(x, y, size=26, color="#8B5CF6"):
    """Generic glyph for services without an official Simple Icons mark (Fireworks AI, OpenAlex)."""
    s = size / 24
    return (f'<g transform="translate({x},{y}) scale({s:.4f})" fill="none" stroke="{color}" stroke-width="2" '
            f'stroke-linecap="round"><path d="M12 2v6M12 16v6M2 12h6M16 12h6M5 5l4 4M15 15l4 4M19 5l-4 4M9 15l-4 4"/></g>')


def glyph_book(x, y, size=26, color="#E0B24A"):
    s = size / 24
    return (f'<g transform="translate({x},{y}) scale({s:.4f})" fill="none" stroke="{color}" stroke-width="2" '
            f'stroke-linejoin="round"><path d="M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4z"/><path d="M20 4h-4a2 2 0 0 0-2 2"/>'
            f'<path d="M14 20a2 2 0 0 1 2-2h4V4"/></g>')


def text(x, y, s, size=14, weight=500, color=PAPER, anchor="start", family="Jakarta", extra=""):
    s = s.replace("&", "&amp;").replace("<", "&lt;")
    return (f'<text x="{x}" y="{y}" font-family="{family}" font-size="{size}" font-weight="{weight}" '
            f'fill="{color}" text-anchor="{anchor}" {extra}>{s}</text>')


def rect(x, y, w, h, fill=TILE, stroke=LINE, r=14, extra=""):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" {extra}/>'


def node(x, y, w, h, icons, title, subs, accent=None):
    out = [rect(x, y, w, h, extra=f'filter="url(#shadow)"')]
    if accent:
        out.append(f'<rect x="{x}" y="{y + 14}" width="3" height="{h - 28}" rx="1.5" fill="{accent}"/>')
    ix = x + 16
    for ic in icons:
        out.append(f'<rect x="{ix - 6}" y="{y + 14}" width="38" height="38" rx="10" fill="{TILE2}" stroke="{LINE}"/>')
        out.append(ic(ix + 1, y + 21) if callable(ic) else icon(ic, ix + 1, y + 21, 24))
        ix += 44
    out.append(text(ix + 4, y + 31, title, 15, 700))
    out.append(text(ix + 4, y + 49, subs[0], 12, 500, MUTED))
    for i, sline in enumerate(subs[1:]):
        out.append(text(x + 16, y + 74 + 18 * i, sline, 12, 500, MUTED))
    return "\n".join(out)


def pill(cx, y, s, color=MUTED):
    w = 7.2 * len(s) + 16
    return (f'<rect x="{cx - w / 2:.1f}" y="{y - 14}" width="{w:.1f}" height="20" rx="10" fill="{BG}" stroke="{LINE}"/>'
            + text(cx, y, s, 11, 600, color, "middle"))


def section_label(x, y, s):
    return text(x, y, s.upper(), 11, 700, DIM, extra='letter-spacing="1.6"')


def flow(pid, d, dur=2.6, begin=0.0, color=AMBER, dashed=False, dots=2):
    out = [f'<path id="{pid}" d="{d}" fill="none" stroke="{LINE}" stroke-width="2"/>']
    dash = "6 8" if dashed else "2 10"
    out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-opacity="0.55" stroke-width="2" '
               f'stroke-dasharray="{dash}" stroke-linecap="round">'
               f'<animate attributeName="stroke-dashoffset" from="0" to="-48" dur="1.6s" repeatCount="indefinite"/></path>')
    for k in range(dots):
        b = begin + k * dur / dots
        out.append(f'<circle r="4" fill="{color}" filter="url(#glow)"><animateMotion dur="{dur}s" begin="{-b:.2f}s" '
                   f'repeatCount="indefinite" rotate="auto"><mpath href="#{pid}"/></animateMotion></circle>')
    return "\n".join(out)


def font_face(name, file, weight, style="normal"):
    b64 = base64.b64encode((FONTS / file).read_bytes()).decode()
    return (f"@font-face{{font-family:'{name}';src:url(data:font/ttf;base64,{b64}) format('truetype');"
            f"font-weight:{weight};font-style:{style};}}")


parts = []
A = parts.append

# ---------- header ----------
# the official Lekt mark (apps/web/src/app/icon.svg)
A('<g transform="translate(48,38) scale(0.046875)"><rect width="1024" height="1024" rx="232" fill="#1F1C18" stroke="#3A352E" stroke-width="20"/>'
  '<path d="M332 268h112v372H332z" fill="#F4F1EA"/><path d="M332 640h360a52 52 0 0 1 0 104H332z" fill="#E5A93C"/>'
  '<circle cx="640" cy="320" r="52" fill="#F4F1EA"/></g>')
A(text(108, 62, "Lekt — system architecture", 30, 600, PAPER, family="Newsreader"))
A(text(108, 86, "A daily research-paper feed whose AI summaries are checked against the paper before readers see them.",
       14, 500, MUTED))
# live badge
A(rect(1530, 44, 222, 36, fill="#16231B", stroke="#2D5A3D", r=18))
A('<circle cx="1552" cy="62" r="5" fill="#3FCF8E"><animate attributeName="opacity" values="1;0.25;1" dur="1.8s" repeatCount="indefinite"/></circle>')
A(text(1566, 67, "Live · Render + Vercel", 13, 600, "#9BE3BC"))

# ---------- column labels ----------
TOP = 140
COLS = {"src": 48, "ing": 372, "sto": 882, "api": 1192, "cli": 1500}
A(section_label(COLS["src"], TOP, "01 · Sources"))
A(section_label(COLS["ing"], TOP, "02 · Daily ingest · GitHub Actions 06:00 UTC"))
A(section_label(COLS["sto"], TOP, "03 · Data"))
A(section_label(COLS["api"], TOP, "04 · API"))
A(section_label(COLS["cli"], TOP, "05 · Clients"))

# ---------- sources ----------
SW = 272
src = [
    ("hf", ["huggingface"], "Hugging Face", ["Daily Papers · upvotes"]),
    ("hn", ["ycombinator"], "Hacker News", ["arXiv links · points"]),
    ("ax", ["arxiv"], "arXiv", ["OAI-PMH · full-text HTML"]),
]
src_y = {}
for i, (k, ics, t, s) in enumerate(src):
    y = TOP + 18 + i * 92
    src_y[k] = y
    A(node(COLS["src"], y, SW, 76, ics, t, s))
A(section_label(COLS["src"], TOP + 316, "Enrichment"))
A(node(COLS["src"], TOP + 332, SW, 76, [glyph_book], "OpenAlex", ["author h-index · citations"]))
A(node(COLS["src"], TOP + 424, SW, 76, ["semanticscholar"], "Semantic Scholar", ["citation counts"]))

# ---------- ingest pipeline ----------
IX, IY, IW, IH = COLS["ing"], TOP + 18, 450, 690
A(rect(IX, IY, IW, IH, fill="#161412", stroke="#2E2A25", r=18, extra='stroke-dasharray="4 5"'))
A(f'<rect x="{IX + 18}" y="{IY + 16}" width="38" height="38" rx="10" fill="{TILE2}" stroke="{LINE}"/>')
A(icon("githubactions", IX + 25, IY + 23, 24))
A(f'<rect x="{IX + 62}" y="{IY + 16}" width="38" height="38" rx="10" fill="{TILE2}" stroke="{LINE}"/>')
A(icon("python", IX + 69, IY + 23, 24))
A(text(IX + 114, IY + 33, "Ingest & card pipeline", 15, 700))
A(text(IX + 114, IY + 51, "Python 3.13 · async SQLAlchemy · Pydantic", 12, 500, MUTED))

steps = [
    ("Harvest + merge", "dedupe by canonical arXiv ID, union of sources", None),
    ("Admission gate", "OpenAlex track record + reader interest", "reranker"),
    ("Parse full paper", "arxiv.org/html → LaTeXML sections, math, figures", None),
    ("LLM card · PMRC", "Problem · Method · Results · Caveats", "llm"),
    ("Grounding gate", "every quote + number found in the paper · ≤3 tries", "gate"),
    ("Quality gate + repair", "no headings, author blocks or repeats ship", "gate"),
    ("Eval + cache bump", "re-verify stored cards · invalidate cache", None),
]
step_y = []
for i, (t, s, kind) in enumerate(steps):
    y = IY + 76 + i * 86
    step_y.append(y)
    gate = kind == "gate"
    A(rect(IX + 18, y, IW - 36, 70, fill=TILE if not gate else "#211B10", stroke=LINE if not gate else "#5C4518", r=12))
    A(f'<circle cx="{IX + 46}" cy="{y + 35}" r="14" fill="{AMBER if gate else TILE2}" stroke="{AMBER if gate else LINE}"/>')
    A(text(IX + 46, y + 40, str(i + 1), 13, 700, BG if gate else PAPER, "middle"))
    A(text(IX + 72, y + 30, t, 14, 700))
    A(text(IX + 72, y + 49, s, 12, 500, MUTED))
    if kind in ("llm", "reranker"):
        A(spark(IX + IW - 62, y + 22, 22, "#A78BFA"))
        A(text(IX + IW - 66, y + 62, "Fireworks AI", 10, 600, "#A78BFA", "end"))
    if i < len(steps) - 1:
        A(f'<path d="M{IX + 46} {y + 49} V{y + 86 + 21}" stroke="{LINE}" stroke-width="2"/>')
# pulse travelling down the pipeline
A(f'<path id="pipe" d="M{IX + 46} {step_y[0] + 35} V{step_y[-1] + 35}" fill="none"/>')
A(f'<circle r="5" fill="{AMBER}" filter="url(#glow)"><animateMotion dur="5.2s" repeatCount="indefinite"><mpath href="#pipe"/></animateMotion></circle>')

# ---------- data ----------
DX, DW = COLS["sto"], 250
SUP_Y, RED_Y = TOP + 120, TOP + 470
A(node(DX, SUP_Y, DW, 132, ["supabase", "postgresql"], "Supabase",
       ["Postgres 17 + pgvector", "papers · cards · full documents", "embeddings · full-text search", "Ohio · us-east-2"], accent="#3FCF8E"))
A(node(DX, RED_Y, DW, 132, ["redis", "upstash"], "Upstash Redis",
       ["REST cache · generations", "per-IP rate limits", "fails open · circuit breaker", "Ohio primary"], accent="#FF4438"))

# ---------- api ----------
AX, AW, AY, AH = COLS["api"], 252, TOP + 250, 206
A(node(AX, AY, AW, AH, ["fastapi", "render"], "FastAPI",
       ["Render · Docker · Ohio", "/v1/streams/{id}/papers", "/v1/papers/{id} · /v1/stats", "/v1/feed?q= full-text search",
        "Google OAuth → session JWT", "SSE live sync · Server-Timing", "Alembic migrations at boot"], accent=AMBER))

# ---------- clients ----------
CX, CW = COLS["cli"], 252
WEB_Y, AND_Y = TOP + 150, TOP + 420
A(node(CX, WEB_Y, CW, 132, ["nextdotjs", "vercel"], "Web app",
       ["Next.js 15 on Vercel", "streams · sources · sort", "infinite scroll · KaTeX reader", "lekt.jeeva.website"], accent=PAPER))
A(node(CX, AND_Y, CW, 132, ["android", "expo"], "Android app",
       ["Expo 52 · React Native", "offline SQLite cache", "signed APK · GitHub Releases", "shared Zod types"], accent="#3DDC84"))

# ---------- flows ----------
ing_in_x = IX
for i, k in enumerate(["hf", "hn", "ax"]):
    y0 = src_y[k] + 38
    y1 = step_y[0] + 35
    A(flow(f"s{i}", f"M{COLS['src'] + SW} {y0} C{COLS['src'] + SW + 40} {y0} {IX - 20} {y1} {IX + 18} {y1}", 2.4, i * 0.5, dots=1))
for i, yy in enumerate([TOP + 370, TOP + 462]):
    y1 = step_y[1] + 35
    A(flow(f"e{i}", f"M{COLS['src'] + SW} {yy} C{COLS['src'] + SW + 40} {yy} {IX - 20} {y1} {IX + 18} {y1}", 2.8, i * 0.7,
           color="#8FA8FF", dashed=True, dots=1))
# ingest -> supabase (upsert), ingest -> redis (bump)
A(flow("i2s", f"M{IX + IW} {step_y[5] + 35} C{IX + IW + 30} {step_y[5] + 35} {DX - 30} {SUP_Y + 66} {DX} {SUP_Y + 66}", 2.6))
A(flow("i2r", f"M{IX + IW} {step_y[6] + 35} C{IX + IW + 30} {step_y[6] + 35} {DX - 30} {RED_Y + 66} {DX} {RED_Y + 66}", 2.6,
       color="#FF6B5E", dashed=True, dots=1))
# api <-> data
A(flow("a2s", f"M{AX} {AY + 80} C{AX - 30} {AY + 80} {DX + DW + 30} {SUP_Y + 80} {DX + DW} {SUP_Y + 80}", 1.8))
A(flow("s2a", f"M{DX + DW} {SUP_Y + 104} C{DX + DW + 30} {SUP_Y + 104} {AX - 30} {AY + 104} {AX} {AY + 104}", 1.8, 0.4))
A(flow("a2r", f"M{AX} {AY + 150} C{AX - 30} {AY + 190} {DX + DW + 30} {RED_Y + 50} {DX + DW} {RED_Y + 50}", 1.4, color="#FF6B5E"))
A(flow("r2a", f"M{DX + DW} {RED_Y + 80} C{DX + DW + 30} {RED_Y + 80} {AX - 30} {AY + 176} {AX} {AY + 176}", 1.4, 0.3, color="#FF6B5E"))
# api -> clients
A(flow("a2w", f"M{AX + AW} {AY + 100} C{AX + AW + 30} {AY + 100} {CX - 30} {WEB_Y + 66} {CX} {WEB_Y + 66}", 2.0))
A(flow("a2m", f"M{AX + AW} {AY + 160} C{AX + AW + 30} {AY + 160} {CX - 30} {AND_Y + 66} {CX} {AND_Y + 66}", 2.0, 0.6))

# flow labels
A(pill((DX + DW + AX) / 2, SUP_Y + 150, "SQL · 19 ms"))
A(pill((DX + DW + AX) / 2, RED_Y + 20, "hit · 8 ms", "#FF8A80"))
A(pill((AX + AW + CX) / 2 + 2, AY + 130, "JSON · SSE"))
A(pill((IX + IW + DX) / 2 + 2, SUP_Y + 232, "upsert"))
A(pill((IX + IW + DX) / 2 + 2, RED_Y + 176, "INCR", "#FF8A80"))

# ---------- bottom: CI/CD strip + numbers ----------
BY = TOP + 734
A(rect(48, BY, 1704, 112, fill="#161412", stroke="#2E2A25", r=18))
A(section_label(72, BY + 30, "CI / CD"))
ci = [("githubactions", "CI", "tests · migrations"), ("githubactions", "CodeQL", "security scan"),
      ("docker", "Container build", "production image"), ("render", "Deploy smoke", "waits for live SHA"),
      ("android", "Signed APK", "GitHub Releases")]
for i, (ic, t, s) in enumerate(ci):
    x = 72 + i * 196
    A(f'<rect x="{x}" y="{BY + 46}" width="36" height="36" rx="9" fill="{TILE2}" stroke="{LINE}"/>')
    A(icon(ic, x + 7, BY + 53, 22))
    A(text(x + 46, BY + 62, t, 13, 700))
    A(text(x + 46, BY + 79, s, 11, 500, MUTED))
stats = [("95%", "cards grounded"), ("4–5×", "faster on cache hit"), ("0%", "malformed cards"), ("165", "API tests")]
for i, (v, l) in enumerate(stats):
    x = 1090 + i * 166
    A(f'<path d="M{x - 18} {BY + 28} V{BY + 86}" stroke="{LINE}"/>')
    A(text(x, BY + 64, v, 30, 600, AMBER, family="Newsreader"))
    A(text(x, BY + 86, l, 11, 600, MUTED))

A(text(1752, H - 22, "Brand marks: Simple Icons (CC0). Fireworks AI and OpenAlex shown with generic glyphs.", 10, 500, DIM, "end"))

fonts = (font_face("Newsreader", "Newsreader_600SemiBold.ttf", 600)
         + font_face("Jakarta", "PlusJakartaSans_500Medium.ttf", 500)
         + font_face("Jakarta", "PlusJakartaSans_600SemiBold.ttf", 600)
         + font_face("Jakarta", "PlusJakartaSans_700Bold.ttf", 700))

svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-labelledby="t d">
<title id="t">Lekt system architecture</title>
<desc id="d">Sources (Hugging Face, Hacker News, arXiv) feed a daily GitHub Actions pipeline with an admission gate, a Fireworks LLM card step, a grounding gate and a quality gate. Cards are stored in Supabase Postgres with pgvector; a FastAPI API on Render serves them with an Upstash Redis cache to a Next.js web app on Vercel and an Expo Android app.</desc>
<defs>
<style>{fonts} text{{font-kerning:normal}}</style>
<filter id="glow" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<filter id="shadow" x="-10%" y="-10%" width="120%" height="140%"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#000" flood-opacity="0.35"/></filter>
<radialGradient id="bgGlow" cx="0.5" cy="0" r="0.9"><stop offset="0" stop-color="#2A2117"/><stop offset="1" stop-color="{BG}"/></radialGradient>
<pattern id="dots" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#2A2620"/></pattern>
</defs>
<rect width="{W}" height="{H}" rx="24" fill="url(#bgGlow)"/>
<rect width="{W}" height="{H}" rx="24" fill="url(#dots)" opacity="0.6"/>
{chr(10).join(parts)}
</svg>'''
out = Path(sys.argv[1] if len(sys.argv) > 1 else HERE.parent / "architecture.svg")
out.write_text(svg)
print(out, f"{len(svg) / 1024:.0f} KB")
