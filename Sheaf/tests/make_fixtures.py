"""Builds the small sample files the tool audit runs against.

Run it again after changing it: python3 tests/make_fixtures.py
The output is committed so CI does not need Python or these fonts.
"""
import io, os, random
from reportlab.lib.pagesizes import A4, letter, landscape
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')
os.makedirs(HERE, exist_ok=True)
DEJAVU = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
pdfmetrics.registerFont(TTFont('DejaVu', DEJAVU))


def path(name):
    return os.path.join(HERE, name)


def text_pdf(name, pages, size=A4, rotate=None, crop=None):
    c = canvas.Canvas(path(name), pagesize=size, invariant=1)
    w, h = size
    for i in range(pages):
        c.setFont('Helvetica-Bold', 20)
        c.drawString(72, h - 90, f'Chapter {i + 1}')
        c.setFont('Helvetica', 11)
        c.drawString(72, h - 130, f'PAGEMARK-{i + 1:03d} The quick brown fox jumps over the lazy dog.')
        for k in range(12):
            c.drawString(72, h - 160 - k * 16, f'Line {k + 1} of page {i + 1}: steady sample text for checks.')
        if rotate:
            c._doc.Pages  # noqa: keep reportlab happy
        c.showPage()
    c.save()


def non_latin_pdf():
    c = canvas.Canvas(path('non-latin.pdf'), pagesize=A4, invariant=1)
    w, h = A4
    c.setFont('DejaVu', 14)
    lines = [
        'Привет, мир. Это проверка кириллицы.',
        'Καλημέρα κόσμε, ελληνικό κείμενο.',
        'Ünïcödé façade naïve café — “quotes” – dash',
        'Zażółć gęślą jaźń. Příliš žluťoučký kůň.',
    ]
    for k, line in enumerate(lines):
        c.drawString(72, h - 100 - k * 24, line)
    c.showPage()
    c.save()


def scanned_pdf():
    """A page that is only a picture of text, like a phone scan."""
    img = Image.new('L', (1240, 1754), 245)
    d = ImageDraw.Draw(img)
    font = ImageFont.truetype(DEJAVU, 40)
    for k, line in enumerate(['INVOICE NUMBER 4471', 'Scanned page for OCR testing.', 'Total due: 1250 dollars']):
        d.text((120, 200 + k * 90), line, fill=10, font=font)
    random.seed(1)
    for _ in range(4000):  # a little paper noise
        x, y = random.randrange(img.width), random.randrange(img.height)
        img.putpixel((x, y), random.randrange(180, 240))
    buf = io.BytesIO()
    img.save(buf, 'JPEG', quality=80)
    buf.seek(0)
    from reportlab.lib.utils import ImageReader
    c = canvas.Canvas(path('scanned.pdf'), pagesize=A4, invariant=1)
    c.drawImage(ImageReader(buf), 0, 0, *A4)
    c.showPage()
    c.save()


def photo_pdf():
    """Small pictures for the image tools. The big PDF for Compress is built by the audit itself."""
    random.seed(2)
    w, h = 800, 600
    img = Image.new('RGB', (w, h))
    px = img.load()
    for y in range(h):
        for x in range(0, w):
            px[x, y] = ((x * 255) // w, (y * 255) // h, ((x + y) * 3) % 256)
    noise = Image.effect_noise((w, h), 40).convert('RGB')
    img = Image.blend(img, noise, 0.25)
    img.save(path('photo.jpg'), 'JPEG', quality=85)
    Image.new('RGBA', (300, 120), (20, 90, 200, 160)).save(path('logo.png'))
    img.resize((300, 450)).save(path('tall.webp'), 'WEBP', quality=80)


def odd_images():
    """Pictures the way phones and other programs really save them."""
    base = Image.open(path('photo.jpg'))  # 800 x 600
    # A phone photo held upright: stored sideways with EXIF orientation 6 (turn 90 clockwise).
    exif = Image.Exif(); exif[0x0112] = 6
    base.save(path('exif-rotated.jpg'), 'JPEG', quality=80, exif=exif.tobytes())
    base.convert('CMYK').resize((400, 300)).save(path('cmyk.jpg'), 'JPEG', quality=80)
    base.convert('L').resize((400, 300)).save(path('grey.jpg'), 'JPEG', quality=80)
    # Pillow can't write Adam7 PNGs, ImageMagick can.
    base.resize((200, 150)).save(path('interlaced.png'), 'PNG')
    import subprocess
    subprocess.run(['convert', path('interlaced.png'), '-interlace', 'PNG', path('interlaced.png')], check=True)
    import numpy as np
    arr = (np.linspace(0, 65535, 160 * 120).reshape(120, 160)).astype('uint16')
    Image.fromarray(arr).save(path('deep16.png'))


def rotated_scan_pdf():
    """A scan saved sideways with /Rotate 90 so it reads upright, like many phone scanners."""
    img = Image.new('L', (1754, 1240), 245)  # landscape picture of a portrait page, turned
    d = ImageDraw.Draw(img)
    font = ImageFont.truetype(DEJAVU, 44)
    page = Image.new('L', (1240, 1754), 245)
    pd = ImageDraw.Draw(page)
    for k, line in enumerate(['RECEIPT NUMBER 9031', 'Turned page for OCR testing.']):
        pd.text((120, 200 + k * 90), line, fill=10, font=font)
    img = page.rotate(90, expand=True)  # stored turned anticlockwise; /Rotate 90 turns it back
    buf = io.BytesIO(); img.save(buf, 'JPEG', quality=80); buf.seek(0)
    from reportlab.lib.utils import ImageReader
    w, h = A4[1], A4[0]
    c = canvas.Canvas(path('scanned-rotated.pdf'), pagesize=(w, h), invariant=1)
    c.drawImage(ImageReader(buf), 0, 0, w, h)
    c.showPage()
    c.save()
    from pypdf import PdfReader, PdfWriter
    r = PdfReader(path('scanned-rotated.pdf')); wr = PdfWriter()
    for p in r.pages:
        p.rotate(90); wr.add_page(p)
    with open(path('scanned-rotated.pdf'), 'wb') as f:
        wr.write(f)


def office_pdf():
    """A PDF the way Word-like programs write it (LibreOffice here): subset fonts, kerned TJ
    arrays, justified text, a table and a picture. Needs soffice."""
    import docx, subprocess, tempfile
    from docx.shared import Pt, Inches
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    d = docx.Document()
    d.add_heading('Office Letter Heading', 1)
    p = d.add_paragraph('Dear customer, your invoice ')
    p.add_run('INV-2207').bold = True
    p.add_run(' is attached. Please pay by Friday.')
    j = d.add_paragraph('Justified text keeps spreading words across the whole width of the line so that both edges are straight, which makes PDF writers add word spacing or kerning arrays. ' * 2)
    j.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    t = d.add_table(rows=2, cols=2)
    for r, row in enumerate([('Item', 'Price'), ('Widget', '12.50')]):
        for c, v in enumerate(row):
            t.cell(r, c).text = v
    d.add_picture(path('logo.png'), width=Inches(1.5))
    d.add_paragraph('Привет from the last line.')
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, 'office.docx')
        d.save(src)
        subprocess.run(['soffice', '--headless', '--convert-to', 'pdf', '--outdir', tmp, src], check=True, capture_output=True)
        with open(os.path.join(tmp, 'office.pdf'), 'rb') as f, open(path('office.pdf'), 'wb') as o:
            o.write(f.read())


def table_pdf():
    c = canvas.Canvas(path('table.pdf'), pagesize=A4, invariant=1)
    c.setFont('Helvetica-Bold', 16)
    c.drawString(72, 780, 'Quarterly report')
    c.setFont('Helvetica', 11)
    c.drawString(72, 750, 'Revenue grew in every region this quarter.')
    rows = [('Region', 'Q1', 'Q2'), ('North', '1,200', '1,350'), ('South', '980', '1,105')]
    for r, row in enumerate(rows):
        for k, cell in enumerate(row):
            c.rect(72 + k * 120, 700 - r * 24, 120, 24)
            c.drawString(78 + k * 120, 708 - r * 24, cell)
    c.showPage()
    c.save()


def versions():
    for name, word in (('v1.pdf', 'apples'), ('v2.pdf', 'oranges')):
        c = canvas.Canvas(path(name), pagesize=A4, invariant=1)
        c.setFont('Helvetica', 12)
        c.drawString(72, 780, f'We sell fresh {word} every morning at the market.')
        c.showPage()
        c.save()


if __name__ == '__main__':
    text_pdf('text-3.pdf', 3)
    text_pdf('letter-2.pdf', 2, size=letter)
    text_pdf('landscape-1.pdf', 1, size=landscape(A4))
    non_latin_pdf()
    scanned_pdf()
    photo_pdf()
    table_pdf()
    versions()
    odd_images()
    office_pdf()
    rotated_scan_pdf()
    for f in sorted(os.listdir(HERE)):
        print(f, os.path.getsize(path(f)))
