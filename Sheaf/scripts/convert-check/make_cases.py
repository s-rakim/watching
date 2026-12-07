"""Builds PDFs of known tables for the PDF to Excel round-trip check.

Each case is written as <name>.pdf next to <name>.json, which holds the cells the converter
should give back (a list of sheets, each a list of rows). Needs reportlab; LibreOffice and
Playwright cases are made too when soffice / playwright are installed.

    python3 make_cases.py OUT_DIR
"""
import json, os, random, shutil, subprocess, sys

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, A3, landscape
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph, Spacer

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
rnd = random.Random(7)
styles = getSampleStyleSheet()


def save(name, sheets, story=None, size=A4, build=None):
    path = os.path.join(out, name)
    if build:
        build(path + '.pdf')
    else:
        SimpleDocTemplate(path + '.pdf', pagesize=size, leftMargin=20, rightMargin=20, topMargin=20, bottomMargin=20).build(story)
    with open(path + '.json', 'w') as f:
        json.dump(sheets, f)


def table(data, grid=True, font=6, repeat=0, pad=1, widths=None):
    t = Table(data, repeatRows=repeat, colWidths=widths)
    st = [('FONTSIZE', (0, 0), (-1, -1), font), ('LEADING', (0, 0), (-1, -1), font + 1),
          ('LEFTPADDING', (0, 0), (-1, -1), pad), ('RIGHTPADDING', (0, 0), (-1, -1), pad),
          ('TOPPADDING', (0, 0), (-1, -1), 1), ('BOTTOMPADDING', (0, 0), (-1, -1), 1)]
    if grid:
        st.append(('GRID', (0, 0), (-1, -1), 0.4, colors.black))
    t.setStyle(TableStyle(st))
    return t


# 1. The shape Malcolm tested: a big ruled grid of six-digit numbers, packed tight.
for name, rows, cols, size, font in [('grid_50x50_a3', 50, 50, landscape(A3), 5.8), ('grid_50x50_a4', 50, 50, landscape(A4), 3.8),
                                     ('grid_5x50', 5, 50, landscape(A4), 5), ('grid_80x12_pages', 80, 12, A4, 9)]:
    data = [[rnd.randint(10000, 999999) for _ in range(cols)] for _ in range(rows)]
    pad = 1 if cols > 20 else 4
    if rows == 5: data = [[r * 50 + c + 1 for c in range(cols)] for r in range(rows)]
    widths = [(size[0] - 40) / cols] * cols
    save(name, [data], [table([[str(v) for v in r] for r in data], font=font, pad=pad, widths=widths)], size)

# 2. No rules at all, columns only a little more than a space apart.
data = [[rnd.randint(1000, 99999) for _ in range(14)] for _ in range(40)]
save('borderless_tight', [data], [table([[str(v) for v in r] for r in data], grid=False, font=8, pad=2)])

# 3. A report: title, header repeated on every page, text, codes with leading zeros, money,
#    negatives in brackets, empty cells, and a note under the table.
header = ['Ref', 'Customer', 'Region', 'Amount', 'Change', 'Note']
body = []
for i in range(90):
    amt = round(rnd.uniform(-5000, 250000), 2)
    chg = rnd.choice([None, rnd.randint(-900, 900)])
    body.append([f'{i + 1:05d}', rnd.choice(['Acme Ltd', 'Blue River Co', 'Kibo Traders', 'Nyota & Sons']),
                 rnd.choice(['East', 'West', 'North', '']), amt, chg, rnd.choice(['', 'paid', 'late fee'])])
def money(v):
    return f'({abs(v):,.2f})' if v < 0 else f'{v:,.2f}'
cells = [header] + [[r[0], r[1], r[2], money(r[3]), '' if r[4] is None else str(r[4]), r[5]] for r in body]
expect = [header] + [[r[0], r[1], r[2] or None, r[3], r[4], r[5] or None] for r in body]
story = [Paragraph('Quarterly sales', styles['Title']), table(cells, font=9, repeat=1, pad=4)]
save('report_repeat_header', [expect], story)

# 4. Wrapped text inside ruled cells: each cell must stay one cell, not one per line.
P = lambda t: Paragraph(t, styles['BodyText'])
rows = [['Item', 'Description', 'Qty']] + [[f'Item {i}', 'A fairly long description that has to wrap onto a second and maybe a third line inside its cell', str(i * 3)] for i in range(1, 9)]
cells = [[r[0], P(r[1]) if i else r[1], r[2]] for i, r in enumerate(rows)]
expect = [[r[0], r[1], int(r[2]) if i else r[2]] for i, r in enumerate(rows)]
save('wrapped_cells', [expect], [table(cells, font=10, pad=4, widths=[60, 220, 40])])

# 5. Long ID numbers (more than Excel's 15 digits) and numbers with spaces as thousands.
rows = [['Account', 'Balance'], ['4000123412341234567', '12 345 678'], ['0012', '1 000'], ['9876543210', '-3.5']]
expect = [['Account', 'Balance'], ['4000123412341234567', 12345678], ['0012', 1000], [9876543210, -3.5]]
save('ids_and_spaces', [expect], [table(rows, font=10, pad=4)])


# 6. LibreOffice printing a spreadsheet: once with cell borders, once bare.
def office(name, borders):
    if not shutil.which('soffice'):
        return
    from openpyxl import Workbook
    from openpyxl.styles import Border, Side
    wb = Workbook(); ws = wb.active
    data = [['Name', 'Units', 'Price', 'Total']] + [[f'Product {i}', i * 7, round(i * 1.25, 2), round(i * 7 * i * 1.25, 2)] for i in range(1, 61)]
    thin = Side(style='thin')
    for r in data:
        ws.append(r)
    if borders:
        for row in ws.iter_rows():
            for c in row:
                c.border = Border(left=thin, right=thin, top=thin, bottom=thin)
    src = os.path.join(out, name + '.xlsx')
    wb.save(src)
    subprocess.run(['soffice', '--headless', '--convert-to', 'pdf', '--outdir', out, src], capture_output=True, timeout=180)
    os.remove(src)
    with open(os.path.join(out, name + '.json'), 'w') as f:
        json.dump([data], f)
office('libreoffice_borders', True)
office('libreoffice_bare', False)


# 7. Chrome printing an HTML table, ruled and not.
def chrome(name, ruled):
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return
    data = [['City', 'Population', 'Area km2']] + [[f'Town {i}', rnd.randint(1000, 9000000), round(rnd.uniform(5, 900), 1)] for i in range(70)]
    border = 'border:1px solid #333;' if ruled else ''
    rows = ''.join('<tr>' + ''.join(f'<td style="{border}padding:2px 6px">{c:,}</td>' if isinstance(c, int) else f'<td style="{border}padding:2px 6px">{c}</td>' for c in r) + '</tr>' for r in data)
    html = f'<html><body style="font:11px Arial"><h2>Towns</h2><table style="border-collapse:collapse">{rows}</table></body></html>'
    with sync_playwright() as p:
        b = p.chromium.launch(); pg = b.new_page(); pg.set_content(html); pg.pdf(path=os.path.join(out, name + '.pdf'), format='A4'); b.close()
    with open(os.path.join(out, name + '.json'), 'w') as f:
        json.dump([data], f)
chrome('chrome_ruled', True)
chrome('chrome_bare', False)
print('cases in', out)


# 8. Prose must stay whole lines, not be shredded into cells where word gaps happen to line up.
lines = ['The quarterly review covers sales in all four regions and the outlook for next year.',
         'Sales rose in the east and west, held steady in the north, and fell a little in the south.',
         'Most of the growth came from repeat customers, who now make up two thirds of revenue.',
         'The team expects the same pattern to hold, with a small lift from the new product line.',
         'Costs were kept under the budget agreed in January, mainly through cheaper shipping.',
         'Two new staff joined in March and the office moves to a larger space in the autumn.']
save('prose', [[[l] for l in lines]], [Paragraph('<br/>'.join(lines), styles['BodyText'])])

# 9. A page with a paragraph above a borderless table and a second, different table below.
t1 = [['Month', 'Visitors', 'Sign-ups']] + [[m, rnd.randint(1000, 90000), rnd.randint(10, 900)] for m in ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']]
t2 = [['Plan', 'Price', 'Seats', 'Support', 'Storage']] + [[p, pr, s, su, st] for p, pr, s, su, st in [('Free', 0, 1, 'Forum', '1 GB'), ('Team', 12.5, 10, 'Email', '100 GB'), ('Business', 30, 50, 'Phone', '1 TB')]]
story = [Paragraph('Visitors and sign-ups for the first half of the year.', styles['BodyText']), Spacer(1, 8),
         table([[str(c) for c in r] for r in t1], grid=False, font=10, pad=10), Spacer(1, 20),
         table([[str(c) for c in r] for r in t2], grid=True, font=10, pad=6)]
save('mixed_page', [[['Visitors and sign-ups for the first half of the year.']] + t1 + t2], story)
