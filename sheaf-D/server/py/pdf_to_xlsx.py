"""Pulls tables out of a PDF into a spreadsheet.

Ruled tables keep their rows and columns. Text around them (titles, labels, notes) goes in
the rows above, between and below, split into columns wherever words sit apart, so nothing on
the page is dropped and everything stays in page order. Each page gets a sheet, except that a
table running on from one page to the next stays on one sheet (without the header row again,
if the table repeats it, or the running head and foot of the page).
"""
import re
import sys

import pdfplumber
from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

from textfix import fix


NUMBER = re.compile(r"[-+(]?[$€£¥]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?\)?")


def as_number(text):
    """The number a cell shows, when it plainly is one: "1,234.50", "-7", "(42)", "$9.99",
    "12 345". Codes with leading zeros and numbers longer than Excel can hold stay text."""
    text = ILLEGAL_CHARACTERS_RE.sub("", fix(text or "")).strip()
    t = re.sub("[\u00a0\u2009\u202f]", " ", text)
    if " " in t:
        # spaces may only group thousands: "12 345 678" yes, "635856 275278" no
        if not re.fullmatch(r"[-+(]?[$€£¥]?\d{1,3}( \d{3})+(\.\d+)?\)?", t):
            return text
        t = t.replace(" ", "")
    if not NUMBER.fullmatch(t) or t.startswith("(") != t.endswith(")"):
        return text
    digits = re.sub(r"\D", "", t).lstrip("0") or "0"
    if len(digits) > 15 or re.match(r"0\d", t.lstrip("-+($€£¥")):
        return text
    negative = t.startswith("-") or t.startswith("(")
    body = re.sub(r"[^\d.]", "", t)
    value = float(body) if "." in body else int(body)
    return -value if negative else value


def put(sheet, row, column, text):
    """A cell with the value as a number where it is one, shown the way the PDF shows it."""
    value = as_number(text)
    cell = sheet.cell(row=row, column=column, value=value)
    if isinstance(value, (int, float)):
        raw = (text or "").strip()
        decimals = len(raw.rsplit(".", 1)[1]) if "." in raw else 0
        if "," in raw or decimals:
            cell.number_format = ("#,##0" if "," in raw else "0") + ("." + "0" * decimals if decimals else "")
    return cell


def text_rows(words):
    """Words -> rows of cells. A cell ends at a wide gap, or at a narrower one that lines up with
    gaps on the lines around it (a "river" between two columns). Cells are then put in columns
    by where they sit, so a row with an empty cell keeps the rest in place."""
    lines = []
    for word in sorted(words, key=lambda w: (w["top"], w["x0"])):
        line = next((l for l in lines if abs(l["top"] - word["top"]) < max(2.0, (word["bottom"] - word["top"]) * 0.4)), None)
        if line is None:
            lines.append(line := {"top": word["top"], "words": []})
        line["words"].append(word)
    for line in lines:
        line["words"].sort(key=lambda w: w["x0"])
    spans = [[(w["x0"], w["x1"]) for w in l["words"]] for l in lines]

    def river(i, a, b):
        mid = (a + b) / 2
        open_, shut = 0, 0
        for s in spans[max(0, i - 8):i + 9]:
            if len(s) < 2 or mid < s[0][0] or mid > s[-1][1]:
                continue
            if any(x0 < mid < x1 for x0, x1 in s):
                shut += 1
            else:
                open_ += 1
        return open_ >= 4 and shut <= open_ * 0.25

    split = []
    for i, line in enumerate(lines):
        cells = []
        for word in line["words"]:
            size = word["bottom"] - word["top"]
            if cells:
                gap = word["x0"] - cells[-1]["x1"]
                if gap >= size * 0.9 or (gap >= size * 0.4 and river(i, cells[-1]["x1"], word["x0"])):
                    cells.append({"x0": word["x0"], "x1": word["x1"], "text": word["text"]})
                    continue
                cells[-1]["text"] += " " + word["text"]
                cells[-1]["x1"] = word["x1"]
            else:
                cells.append({"x0": word["x0"], "x1": word["x1"], "text": word["text"]})
        # a right-to-left line was read from the left, so its columns go the other way round
        if sum(bool(re.search("[֐-ࣿיִ-﷿ﹰ-ﻼ]", c["text"])) for c in cells) * 2 > len(cells):
            texts = [c["text"] for c in cells][::-1]
            for c, t in zip(cells, texts):
                c["text"] = t
        split.append((line["top"], cells))

    # Columns from the lines with the most common number of cells, which in a table is a full
    # row. Matching by extent, not left edge, keeps right-aligned figures in one column.
    counts = {}
    for _, cells in split:
        if len(cells) > 1:
            counts[len(cells)] = counts.get(len(cells), 0) + 1
    cols = []
    if counts:
        n = max(counts.items(), key=lambda kv: (kv[1], kv[0]))[0]
        cols = [[float("inf"), float("-inf")] for _ in range(n)]
        for _, cells in split:
            if len(cells) == n:
                for k, c in enumerate(cells):
                    cols[k][0] = min(cols[k][0], c["x0"])
                    cols[k][1] = max(cols[k][1], c["x1"])

    def column(c, alone):
        if not cols:
            return 0
        if alone:
            # a title or note goes where it starts, or in the first column if it runs across several
            for k, (a, b) in enumerate(cols):
                if a - 2 <= c["x0"] <= b:
                    return 0 if c["x1"] > b + 4 else k
        def score(col):
            o = min(c["x1"], col[1]) - max(c["x0"], col[0])
            return o if o > 0 else -min(abs(c["x0"] - col[0]), abs(c["x1"] - col[1]))
        return max(range(len(cols)), key=lambda k: score(cols[k]))

    rows = []
    for top, cells in split:
        row = []
        for c in cells:
            k = column(c, len(cells) == 1)
            while k < len(row) and row[k] is not None:
                k += 1
            row.extend([None] * (k + 1 - len(row)))
            row[k] = c["text"]
        rows.append((top, row))
    return rows


def table_cells(page, table):
    """The table's text, with words that fell outside every cell (a row whose outer borders
    are a rounded box, say) put back in the cell their row and column agree on."""
    data = [list(r) for r in table.extract()]
    cols = {}
    for row in table.rows:
        for c, cell in enumerate(row.cells):
            # the narrowest cell in a column, since a merged cell spans several
            if cell and (c not in cols or cell[2] - cell[0] < cols[c][2] - cols[c][0]):
                cols[c] = cell
    boxes = [cell for row in table.rows for cell in row.cells if cell]
    x0, top, x1, bottom = table.bbox
    for w in page.extract_words():
        cx, cy = (w["x0"] + w["x1"]) / 2, (w["top"] + w["bottom"]) / 2
        if not (x0 - 1 <= cx <= x1 + 1 and top - 1 <= cy <= bottom + 1):
            continue
        if any(b[0] <= cx <= b[2] and b[1] <= cy <= b[3] for b in boxes):
            continue
        r = next((i for i, row in enumerate(table.rows) if row.bbox[1] - 1 <= cy <= row.bbox[3] + 1), None)
        c = next((k for k, b in cols.items() if b[0] - 1 <= cx <= b[2] + 1), None)
        if r is None or c is None or c >= len(data[r]):
            continue
        data[r][c] = f"{data[r][c] or ''} {w['text']}".strip()
    # A cell's text wrapped because the column was narrow, not because it has lines.
    return [[re.sub(r"\s*\n\s*", " ", v) if isinstance(v, str) else v for v in row] for row in data]


def page_rows(page):
    """The page as rows: (cells, is_table_row, is_header)."""
    tables = [t for t in page.find_tables() if t.bbox]
    boxes = [t.bbox for t in tables]

    def outside(w):
        cx, cy = (w["x0"] + w["x1"]) / 2, (w["top"] + w["bottom"]) / 2
        return not any(x0 - 1 <= cx <= x1 + 1 and top - 1 <= cy <= bottom + 1 for x0, top, x1, bottom in boxes)

    words = [w for w in page.extract_words(keep_blank_chars=False, use_text_flow=False) if outside(w)]
    pieces = [(top, "text", cells) for top, cells in text_rows(words)]
    pieces += [(t.bbox[1], "table", table_cells(page, t)) for t in tables]
    pieces.sort(key=lambda p: p[0])
    rows, last = [], None
    for _, kind, data in pieces:
        if kind == "table":
            if last is not None:
                rows.append(([], False, False))  # a blank row before a table
            rows.extend((list(r), True, i == 0) for i, r in enumerate(data))
            rows.append(([], False, False))
        else:
            rows.append((data, False, False))
        last = kind
    while rows and not rows[-1][0]:
        rows.pop()
    return rows


def filled(row):
    return sum(v not in (None, "") for v in row[0])


def furniture(rows):
    """Running heads and feet: the same on every page but for the page number."""
    return "\n".join(re.sub(r"\d+", "#", " ".join(str(v) for v in r[0] if v not in (None, ""))) for r in rows)


def stitch(pages):
    """Pages -> sheets, joining a table that carries on from one page to the next."""
    sheets = []
    for number, rows in enumerate(pages, start=1):
        if not rows:
            continue
        first = next((i for i, r in enumerate(rows) if filled(r) > 1), None)
        last = sheets[-1] if sheets else None
        if last and last["end"] == number - 1 and first is not None:
            tail_i = max((i for i, r in enumerate(last["rows"]) if filled(r) > 1), default=None)
            if tail_i is not None:
                tail, head = last["rows"][tail_i], rows[first]
                width = lambda rs: max((len(r[0]) for r in rs), default=0)
                if width(last["rows"]) == width(rows) and tail[1] == head[1] and (first == 0 or furniture(rows[:first]) == last["head"]):
                    del last["rows"][tail_i + 1:]
                    header = next(r for r in last["rows"] if filled(r) > 1)
                    skip = first + 1 if [v or None for v in head[0]] == [v or None for v in header[0]] else first
                    last["rows"].extend((c, t, False) for c, t, _ in rows[skip:])
                    last["end"] = number
                    last["name"] = f"Pages {last['first']}-{number}"
                    continue
        sheets.append({"name": f"Page {number}", "rows": list(rows), "first": number, "end": number,
                       "head": furniture(rows[:first or 0])})
    return sheets


def main() -> None:
    src, dst = sys.argv[1], sys.argv[2]
    with pdfplumber.open(src) as pdf:
        pages = [page_rows(page) for page in pdf.pages]
    book = Workbook()
    book.remove(book.active)
    for s in stitch(pages):
        sheet = book.create_sheet(s["name"])
        for r, (cells, _, header) in enumerate(s["rows"], start=1):
            for c, value in enumerate(cells, start=1):
                if value in (None, ""):
                    continue
                cell = put(sheet, r, c, value)
                if header:
                    cell.font = Font(bold=True)
        for column in sheet.columns:
            width = max((len(str(cell.value)) for cell in column if cell.value is not None), default=8)
            sheet.column_dimensions[get_column_letter(column[0].column)].width = min(60, max(8, width + 2))
    if not book.sheetnames:
        book.create_sheet("Page 1")
    book.save(dst)


if __name__ == "__main__":
    main()
