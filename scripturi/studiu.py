"""Editează articol/README.md, apoi rulează python scripturi/studiu.py."""
from html import escape
import json
from pathlib import Path
import os
import re
from urllib.parse import urljoin

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics as fm
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import Paragraph

ROOT = Path(__file__).resolve().parents[1]
FONTS = Path(os.environ.get("STUDIU_FONTS", "C:/Windows/Fonts"))
BASE = "https://github.com/Andreisecret/studiu-cote-live"
DOC = ROOT / "articol"
W, H = A4
L = 47
R = W - L
WIDTH = R - L
INK, MUTED, ACCENT, LINE, FILL = map(colors.HexColor,
    ["#172124", "#4A595C", "#215758", "#C9D0CE", "#EEF2F1"])
HEADINGS = ["Sinteză", "Eșantion", "Strategia directă", "Lichiditate",
            "Ieșirea la țintă", "Stopuri și limite", "Strategia inversă",
            "Polymarket  /  Maker", "Polymarket  /  Taker", "Concluzii și surse"]
for name, font in [("Body", "calibri"), ("Strong", "calibrib"), ("Serif", "georgia")]:
    fm.registerFont(TTFont(name, str(FONTS / (font + ".ttf"))))
fm.registerFontFamily("Body", normal="Body", bold="Strong")
data = json.loads((ROOT / "rezultate/nisa-500.json").read_text(encoding="utf-8-sig"))
main = data["main"]["primary"]


def line(c, y, x=L, end=R, color=LINE, weight=0.6):
    c.setStrokeColor(color)
    c.setLineWidth(weight)
    c.line(x, y, end, y)


def label(c, x, y, text, size=10, font="Body", col=INK, right=False):
    c.setFont(font, size)
    c.setFillColor(col)
    (c.drawRightString if right else c.drawString)(x, y, text)


def inline(text):
    def link(m):
        url = m[2]
        if not url.startswith("https://"):
            url = urljoin(BASE + "/blob/main/articol/", url)
            if url.endswith("/"):
                url = url.replace("/blob/", "/tree/")
        return f'<link href="{url}" color="#215758"><u>{m[1]}</u></link>'
    safe = re.sub(r"\*\*(.*?)\*\*", r"<b>\1</b>", escape(text))
    safe = re.sub(r"\[([^]]+)\]\(([^)]+)\)", link, safe)
    return re.sub(r"(?<=\d) (USD|ms|s)\b", r"&#160;\1", safe)


def textblock(c, y, text, size, leading, font="Body", col=INK):
    p = Paragraph(inline(text), ParagraphStyle("P", fontName=font, fontSize=size,
                  textColor=col, leading=leading, splitLongWords=False))
    h = p.wrap(WIDTH, H)[1]
    if c:
        p.drawOn(c, L, y-h)
    return y-h


def table(c, y, block, scale):
    rows = [[s.strip() for s in row.strip("|").split("|")] for row in block.splitlines()]
    rows.pop(1)
    n = len(rows[0])
    assert all(len(row) == n for row in rows)
    size = 11 * scale
    def widths():
        return [max(fm.stringWidth(row[i], "Strong", size) for row in rows)+13 for i in range(n)]
    while sum(widths()) > WIDTH:
        size -= .1
    assert size >= 8.5
    cols = widths()
    left = WIDTH-sum(cols)
    cols = [w + left * (.48 if i == 0 else .52/(n-1)) for i, w in enumerate(cols)]
    step = 21.3 * scale
    if not c:
        return y - step*len(rows)
    for k, row in enumerate(rows):
        total = row[0] == "Total"
        if k == 0 or total:
            c.setFillColor(FILL)
            c.rect(L, y-step, WIDTH, step, fill=1, stroke=0)
        x = L
        for i, cell in enumerate(row):
            label(c, x+6 if not i else x+cols[i]-6, y-step/2-size*.32,
                  cell, size, "Strong" if not k or total else "Body",
                  ACCENT if not k else INK, i != 0)
            x += cols[i]
        y -= step
        line(c, y, weight=.45)
    return y


def pct(v, decimals=2):
    return f"{100*v:.{decimals}f}%".replace(".", ",").replace("-", "−")


def chart(c, y, key):
    if key == "preturi":
        a = main[0]
        if c:
            label(c, L, y-12, "La 5 secunde după semnal", 12.5, "Strong")
            label(c, R, y-12, f"{a['wins']} poziții câștigătoare din {a['entries']}", 10.5, "Body", MUTED, True)
            for i, (name, value) in enumerate([("Unibet, fără marjă", a["meanRef"]),
                      ("Preț mediu pe bursă", a["meanPrice"]), ("Frecvența câștigurilor", a["winRate"])]):
                v = y-38-i*24
                label(c, L, v-3, name, 11)
                c.setFillColor([colors.HexColor("#9EADAF"), colors.HexColor("#667B7F"), ACCENT][i])
                c.rect(L+125, v-5, (WIDTH-180)*value/.30, 10, stroke=0, fill=1)
                label(c, R, v-3, pct(value), 11.6, "Strong", INK, True)
            line(c, y-105)
        return y-105
    assert key == "intervale"
    if c:
        label(c, L, y-11, "Randament net și interval de 95% pe meciuri", 12.5, "Strong")
        x0, x1 = L+57, R-61
        def pos(v):
            return x1 + (x1-x0)*v/.8
        for i in range(-4, 1):
            x = pos(i/5)
            c.setStrokeColor(MUTED if not i else LINE)
            c.setLineWidth(.5)
            c.line(x, y-28, x, y-93)
            label(c, x+7, y-106, pct(i/5, 0), 9, "Body", MUTED, True)
        for i, a in enumerate(main):
            v = y-38-22*i
            label(c, L, v-3.5, f"{a['seconds']} s", 11)
            lo, hi = a["interval"]
            line(c, v, pos(lo), pos(hi), ACCENT, 1.7)
            for val in [lo, hi]:
                c.line(pos(val), v-3, pos(val), v+3)
            c.setFillColor(ACCENT)
            c.circle(pos(a["roi"]), v, 3.8, fill=1, stroke=0)
            label(c, R, v-3.5, pct(a["roi"]), 11, "Strong", INK, True)
    return y-109


def content(c, blocks, page, scale):
    y = H-74
    for b in blocks:
        if b.startswith("# "):
            title = b[2:].replace(" față de ", " față\u00a0de\u00a0")
            y = textblock(c, y, title, 32, 38, "Serif") - 12
        elif b.startswith("## "):
            size = min(23.5, WIDTH / fm.stringWidth(b[3:], "Serif", 1) - .1)
            y = textblock(c, y, b[3:], size, size*1.22, "Serif") - 17*scale
        elif b.startswith("### "):
            y = textblock(c, y-5*scale, b[4:], 15*scale, 18*scale, "Strong", ACCENT) - 6*scale
        elif b.startswith("[Descarcă") or b.startswith("La intrare, media probabilităților"):
            continue  # Navigare pentru GitHub și echivalentul graficului în text.
        elif b.startswith("<!-- grafic:"):
            y = chart(c, y, b.split(":")[1].split()[0]) - 10*scale
        elif b.startswith("|"):
            y = table(c, y-1, b, scale) - 11*scale
        elif b.startswith("**Fotbal live"):
            y = textblock(c, y, b, 11.8, 15, col=MUTED) - 21
        else:
            intro = page == 1 and b.startswith("La 5 secunde")
            sz = 13.8 if intro else 12.3
            y = textblock(c, y, b, sz*scale, sz*1.32*scale) - 11*scale
    return y


def build():
    raw = (DOC / "README.md").read_text(encoding="utf-8-sig").strip()
    pages = raw.split("\n\n---\n\n")
    assert len(pages) == len(HEADINGS)
    c = Canvas(str(DOC / "studiu.pdf"), pagesize=A4, invariant=1, lang="ro-RO")
    c.setTitle(raw.splitlines()[0][2:])
    c.setAuthor("Studiu cote live")
    c.setSubject("Prețuri live, costuri și lichiditate în 500 de partide de fotbal")
    for number, (part, section) in enumerate(zip(pages, HEADINGS), 1):
        blocks = part.split("\n\n")
        c.bookmarkPage(str(number))
        c.addOutlineEntry(section, str(number))
        label(c, L, H-39, "COTE LIVE     /     FOTBAL   1X2", 10, "Strong", ACCENT)
        label(c, R, H-39, section.upper(), 10, "Strong", MUTED, True)
        line(c, H-50)
        scale = next((i/100 for i in range(104, 83, -1) if content(None, blocks, number, i/100) >= 55), None)
        if not scale:
            raise ValueError(f"Text prea lung la pagina {number}")
        y = content(c, blocks, number, scale)
        print(f"p. {number:2}  {scale:.2f}  y={y:.0f}")
        line(c, 48)
        label(c, L, 30, "Studiu retrospectiv    /    23 decembrie 2026", 9.6, "Body", MUTED)
        label(c, R-58, 30, "Date și cod pe GitHub", 9.6, "Body", ACCENT, True)
        c.linkURL(BASE, (R-160, 25, R-55, 42), relative=0)
        label(c, R, 30, f"{number}   /   {len(pages)}", 10, "Strong", INK, True)
        c.showPage()
    c.save()


if __name__ == "__main__":
    build()
