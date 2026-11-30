#!/usr/bin/env python3
"""
Generates the PDF test corpus used by tests/pdf.integration.test.ts.

Every body paragraph carries a unique marker "(c<chapter>p<paragraph>)" so the tests can
prove that no paragraph is lost, duplicated or reordered by the parsing pipeline.

  python3 tests/fixtures/make_pdfs.py   ->  tests/fixtures/pdf/*.pdf + *.json (expected data)
"""
import json
import os
import random

from reportlab.lib.pagesizes import A5
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

OUT = os.path.join(os.path.dirname(__file__), "pdf")
os.makedirs(OUT, exist_ok=True)

pdfmetrics.registerFont(TTFont("Serif", "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf"))
pdfmetrics.registerFont(TTFont("SerifBold", "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"))
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
# Predefined-CMap CID font (UniGB-UCS2-H): exercises pdf.js CMap loading.
pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
HAS_CJK = True

VI_WORDS = (
    "gió núi thổi qua rặng tre xanh mướt mặt hồ phẳng lặng như gương trời chiều nhuộm "
    "màu đỏ thẫm lão nhân chống gậy bước chậm rãi trên con đường đá cũ thiếu niên ngẩng "
    "đầu nhìn về phía xa nơi mây trắng vờn quanh đỉnh núi tiếng chuông chùa vọng lại "
    "trong sương sớm hắn nắm chặt thanh kiếm gỗ lòng dâng lên một cảm giác khó tả ánh "
    "trăng rọi xuống sân viện cỏ dại mọc đầy bậc thềm đời người như giấc mộng thoáng qua"
).split()
EN_WORDS = (
    "the old road wound between silent hills while rain gathered over distant valleys "
    "travellers spoke softly about forgotten kingdoms extraordinary lanterns flickered "
    "beside the river and a young apprentice considered everything his master had said "
    "about patience courage responsibility and the unexpected nature of friendship"
).split()


def sentence(words, rnd, n):
    w = [rnd.choice(words) for _ in range(n)]
    w[0] = w[0].capitalize()
    return " ".join(w)


def make_paragraph(words, rnd, marker, min_s=2, max_s=5):
    parts = []
    for i in range(rnd.randint(min_s, max_s)):
        s = sentence(words, rnd, rnd.randint(6, 16))
        if i == 0:
            s += f" ({marker})"
        parts.append(s + rnd.choice([".", ".", ".", "!", "?", "…"]))
    return " ".join(parts)


class Writer:
    """Minimal typesetter: wraps paragraphs, indents first lines, adds running header/footer."""

    def __init__(self, path, header=None, footer=True, font="Serif", size=10.5, hyphenate=False,
                 page=A5, columns=1):
        self.c = canvas.Canvas(path, pagesize=page)
        self.w, self.h = page
        self.margin = 42
        self.header = header
        self.footer = footer
        self.font = font
        self.size = size
        self.leading = size * 1.45
        self.hyphenate = hyphenate
        self.columns = columns
        self.page_no = 0
        self.col = 0
        self.new_page()

    def col_bounds(self):
        if self.columns == 1:
            return self.margin, self.w - self.margin
        gutter = 24
        width = (self.w - 2 * self.margin - gutter) / 2
        left = self.margin + self.col * (width + gutter)
        return left, left + width

    def new_page(self):
        if self.page_no > 0:
            self.c.showPage()
        self.page_no += 1
        self.col = 0
        if self.header:
            self.c.setFont(self.font, 8)
            self.c.drawCentredString(self.w / 2, self.h - 26, self.header)
        if self.footer:
            self.c.setFont(self.font, 8)
            self.c.drawCentredString(self.w / 2, 22, f"Trang {self.page_no}")
        self.y = self.h - self.margin - 8

    def ensure(self, needed):
        if self.y - needed < self.margin:
            if self.columns == 2 and self.col == 0:
                self.col = 1
                self.y = self.top_of_columns
            else:
                self.new_page()
                self.top_of_columns = self.h - self.margin - 8

    def heading(self, text, size=15, new_page=True, bookmark=None):
        if new_page and self.y < self.h - self.margin - 10:
            self.new_page()
        if bookmark:
            key = f"b{self.page_no}_{abs(hash(text))}"
            self.c.bookmarkPage(key)
            self.c.addOutlineEntry(bookmark, key, level=0)
        self.c.setFont("SerifBold" if self.font == "Serif" else self.font, size)
        self.y -= size
        self.c.drawCentredString(self.w / 2, self.y, text)
        self.y -= size * 1.6
        self.top_of_columns = self.y

    def wrap(self, text, width, indent):
        words = text.split(" ")
        lines, cur, first = [], "", True
        for word in words:
            avail = width - (indent if first else 0)
            trial = (cur + " " + word).strip()
            if pdfmetrics.stringWidth(trial, self.font, self.size) <= avail:
                cur = trial
                continue
            if self.hyphenate and len(word) > 7 and word.isalpha():
                # split long word with a hyphen to exercise de-hyphenation
                for cut in range(len(word) - 3, 3, -1):
                    head = (cur + " " + word[:cut] + "-").strip()
                    if pdfmetrics.stringWidth(head, self.font, self.size) <= avail:
                        lines.append(head)
                        first = False
                        cur = word[cut:]
                        break
                else:
                    lines.append(cur)
                    first = False
                    cur = word
                continue
            lines.append(cur)
            first = False
            cur = word
        if cur:
            lines.append(cur)
        return lines

    def paragraph(self, text, indent=18, space_after=0.0):
        left, right = self.col_bounds()
        lines = self.wrap(text, right - left, indent)
        for i, line in enumerate(lines):
            self.ensure(self.leading)
            left, right = self.col_bounds()
            self.c.setFont(self.font, self.size)
            self.c.drawString(left + (indent if i == 0 else 0), self.y, line)
            self.y -= self.leading
        self.y -= space_after

    def blank_page(self):
        self.new_page()

    def save(self):
        self.c.showPage()
        self.c.save()


def novel(path, title, chapters, paras_per, words, heading_fmt, rnd, header=True, toc=False,
          hyphenate=False, font="Serif", outline=False, heading_names=None, columns=1):
    w = Writer(path, header=title if header else None, font=font, hyphenate=hyphenate, columns=columns)
    w.heading(title, size=18, new_page=False)
    expected = {"title": title, "chapters": []}
    if toc:
        w.heading("Mục lục", size=13, new_page=True)
        for ci in range(1, chapters + 1):
            w.paragraph(heading_fmt(ci), indent=0)
    for ci in range(1, chapters + 1):
        head = heading_fmt(ci)
        w.heading(head, new_page=True, bookmark=head if outline else None)
        w.top_of_columns = w.y
        markers = []
        for pi in range(1, paras_per(ci) + 1):
            marker = f"c{ci}p{pi}"
            markers.append(marker)
            if pi % 4 == 0:
                text = "- " + make_paragraph(words, rnd, marker, 1, 2)
            else:
                text = make_paragraph(words, rnd, marker)
            w.paragraph(text)
        expected["chapters"].append({"title": head, "markers": markers})
    w.save()
    with open(path.replace(".pdf", ".json"), "w", encoding="utf-8") as f:
        json.dump(expected, f, ensure_ascii=False, indent=1)


def main():
    rnd = random.Random(42)
    names = ["Tiên Lộ", "Khởi Đầu", "Gió Núi", "Kiếm Gỗ", "Trăng Lạnh", "Sương Sớm", "Đỉnh Mây", "Cố Nhân"]

    # 1 + 7 + 8: Vietnamese text layer, header/footer, TOC page, dialogue, page-spanning paragraphs
    novel(os.path.join(OUT, "vi_text.pdf"), "Tiên Lộ Ký", 8, lambda c: 9 + c % 3, VI_WORDS,
          lambda c: f"Chương {c}: {names[(c - 1) % len(names)]}", rnd, toc=True)

    # 3: hundreds of pages
    novel(os.path.join(OUT, "hundreds.pdf"), "Trường Thiên", 60, lambda c: 30, VI_WORDS,
          lambda c: f"Chương {c:03d}", rnd)

    # 4: thousands of pages (≈1200) with English headings and hyphenation
    novel(os.path.join(OUT, "thousands.pdf"), "The Long Road", 400, lambda c: 16, EN_WORDS,
          lambda c: f"Chapter {c}", rnd, hyphenate=True)

    # 6: no clear chapter headings
    w = Writer(os.path.join(OUT, "no_headings.pdf"), header=None)
    markers = []
    for pi in range(1, 160):
        m = f"c0p{pi}"
        markers.append(m)
        w.paragraph(make_paragraph(VI_WORDS, rnd, m, 3, 6))
    w.save()
    with open(os.path.join(OUT, "no_headings.json"), "w", encoding="utf-8") as f:
        json.dump({"markers": markers}, f)

    # 9: two columns with a full-width title per chapter
    novel(os.path.join(OUT, "two_columns.pdf"), "Song Cột", 3, lambda c: 14, VI_WORDS,
          lambda c: f"Chương {c}", rnd, columns=2)

    # 10 + outline: headings that match no pattern; boundaries come from PDF bookmarks
    titles = ["Khởi đầu nơi sơn cốc", "Mưa trên phố cổ", "Người lữ khách", "Đêm trăng"]
    novel(os.path.join(OUT, "outline.pdf"), "Hồi Ức", 4, lambda c: 8, VI_WORDS,
          lambda c: titles[c - 1], rnd, outline=True)

    # Chinese headings 第001章
    if HAS_CJK:
        novel(os.path.join(OUT, "chinese.pdf"), "长路", 5, lambda c: 6, EN_WORDS,
              lambda c: f"第{c:03d}章 风起", rnd, font="STSong-Light")

    # 2: scanned PDF (image only, no text layer)
    from PIL import Image, ImageDraw, ImageFont

    pages = []
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf", 28)
    for i in range(3):
        img = Image.new("RGB", (1240, 1754), "white")
        d = ImageDraw.Draw(img)
        y = 120
        d.text((100, y), f"Chương {i + 1}: Trang quét", fill="black", font=font)
        for _ in range(20):
            y += 60
            d.text((100, y), sentence(VI_WORDS, rnd, 9) + ".", fill="black", font=font)
        pages.append(img)
    pages[0].save(os.path.join(OUT, "scanned.pdf"), save_all=True, append_images=pages[1:], resolution=150)
    print("done")


if __name__ == "__main__":
    main()
