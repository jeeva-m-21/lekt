import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager as fm
from pathlib import Path
HERE = Path(__file__).resolve().parent
F = HERE.parents[2] / "apps/mobile/assets/fonts"
for f in ["PlusJakartaSans_500Medium.ttf","PlusJakartaSans_700Bold.ttf","Newsreader_600SemiBold.ttf"]:
    fm.fontManager.addfont(str(F/f))
plt.rcParams.update({"font.family":"Plus Jakarta Sans","font.size":12})
BG, PANEL, GRID, PAPER, MUTED, BEFORE, AFTER = "#121110","#1B1916","#2A2620","#F4F1EA","#A8A196","#6B665E","#E5A93C"

panels = [
  ("Grounding gate", "20-paper LLM eval · higher is better", "%",
   [("Cards fully grounded", 58, 95), ("Claims faithful to the paper", 97, 100)], ("first LLM draft", "after the gate")),
  ("Redis cache (Upstash)", "server time, p50 · lower is better", " ms",
   [("GET /v1/papers/{id}", 31.9, 7.9), ("Search  /v1/feed?q=", 49.5, 9.5)], ("cache miss", "cache hit")),
  ("Card quality gate", "share of live feed · lower is better", "%",
   [("Malformed cards in feed", 34, 0)], ("before the gate", "after")),
  ("Database co-location", "end-to-end, measured from India · lower is better", " ms",
   [("DB round trip", 150, 19), ("Page load", 1500, 350)], ("Tokyo DB", "Ohio DB, next to API")),
]
fig, axes = plt.subplots(2, 2, figsize=(16, 9.4), dpi=200, facecolor=BG)
fig.subplots_adjust(left=0.05, right=0.95, top=0.75, bottom=0.06, hspace=0.75, wspace=0.22)
fig.text(0.035, 0.925, "Lekt in numbers", fontsize=26, color=PAPER, family="Newsreader", weight=600)
fig.text(0.035, 0.885, "Measured on the live system and the LLM eval, December 2026", fontsize=12.5, color=MUTED)
fig.patches.append(matplotlib.patches.FancyBboxPatch((0,0),1,1,transform=fig.transFigure,boxstyle="round,pad=0,rounding_size=0.02",fc=BG,ec="none",zorder=-10))
for ax, (title, sub, unit, rows, (lb, la)) in zip(axes.flat, panels):
    ax.set_facecolor(BG)
    for sp in ax.spines.values(): sp.set_visible(False)
    vmax = max(max(b, a) for _, b, a in rows)
    n = len(rows)
    h = 0.32
    for i, (lab, b, a) in enumerate(rows):
        y = (n - 1 - i) * 1.25
        for yy, v, c, txtc in ((y + h/2 + 0.03, b, BEFORE, MUTED), (y - h/2 - 0.03, a, AFTER, PAPER)):
            w = max(v, vmax * 0.004)
            ax.barh(yy, w, height=h, color=c, left=0, zorder=2)
            s = (f"{v:g}{unit}" if unit != " ms" or v < 1000 else f"{v/1000:g} s")
            if unit == " ms" and v >= 1000: s = "1.4–1.6 s"
            if unit == " ms" and v == 350: s = "~0.35 s"
            ax.text(w + vmax * 0.012, yy, s, va="center", ha="left", color=txtc, fontsize=12, weight=700 if c == AFTER else 500)
        ax.text(0, y + h + 0.2, lab, color=PAPER, fontsize=12.5, weight=500, va="bottom")
        if b and a:
            fac = (a / b) if a > b else (b / a)
            tag = f"{fac:.1f}× {'higher' if a > b else 'lower'}" if fac >= 1.2 else f"+{a - b:g} pts"
        else:
            tag = "eliminated"
        ax.text(vmax * 1.5, y, tag, color=AFTER, fontsize=13, weight=700, va="center", ha="right")
    ax.set_xlim(0, vmax * 1.5); ax.set_ylim(-0.75 - (2 - n) * 1.25, (n - 1) * 1.25 + 0.85)
    pos = ax.get_position()
    fig.patches.append(matplotlib.patches.FancyBboxPatch((pos.x0 - 0.02, pos.y0 - 0.03), pos.width + 0.04, pos.height + 0.15, transform=fig.transFigure, boxstyle="round,pad=0,rounding_size=0.012", fc=PANEL, ec="#2E2A25", lw=1.2, zorder=-5))
    ax.set_facecolor(PANEL)
    ax.set_xticks([]); ax.set_yticks([])
    ax.set_title(title, loc="left", color=PAPER, fontsize=16, weight=700, family="Plus Jakarta Sans", pad=26)
    ax.text(0, 1.04, sub, transform=ax.transAxes, color=MUTED, fontsize=11)
    # legend (2 series)
    ax.text(1.0, 1.13, f"■ {lb}", transform=ax.transAxes, color=MUTED, fontsize=10.5, ha="right")
    ax.text(1.0, 1.04, f"■ {la}", transform=ax.transAxes, color=AFTER, fontsize=10.5, ha="right")
fig.savefig(HERE.parent / "metrics.png", facecolor=BG)
print("ok")
