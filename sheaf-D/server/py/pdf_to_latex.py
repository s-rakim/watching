"""PDF to LaTeX source: headings (by font size), paragraphs and lists, in reading order.

    python3 pdf_to_latex.py in.pdf out.tex TITLE
Mirrors Sheaf's in-browser PDF to LaTeX (Sheaf/src/lib/latex.js).
"""
import re
import sys
from collections import Counter

import pymupdf

SPECIAL = {'\\': r'\textbackslash{}', '{': r'\{', '}': r'\}', '$': r'\$', '&': r'\&', '#': r'\#', '%': r'\%',
           '_': r'\_', '^': r'\textasciicircum{}', '~': r'\textasciitilde{}'}
WIDE = re.compile('[֐-ࣿऀ-෿฀-໿ᄀ-ᇿ぀-ヿ㐀-鿿가-힯]')
BULLET = re.compile(r'^([•●▪◦‣\-*–]|\d+[.)])\s+(.*)$')


LIGATURES = {'\ufb00': 'ff', '\ufb01': 'fi', '\ufb02': 'fl', '\ufb03': 'ffi', '\ufb04': 'ffl', '\ufb05': 'st', '\ufb06': 'st'}


def esc(s: str) -> str:
    s = ''.join(LIGATURES.get(c, c) for c in s)
    s = re.sub(r'[\\{}$&#%_^~]', lambda m: SPECIAL[m.group(0)], s)
    s = s.replace('“', '``').replace('”', "''").replace('‘', '`').replace('’', "'")
    s = s.replace('—', '---').replace('–', '--').replace(' ', '~').replace('…', r'\ldots{}')
    return re.sub('[\x00-\x08\x0b-\x1f]', '', s)


def lines_of(page):
    out = []
    for b in page.get_text('dict', sort=True)['blocks']:
        for l in b.get('lines', []):
            spans = [s for s in l['spans'] if s['text'].strip()]
            if not spans:
                continue
            text = ''.join(s['text'] for s in l['spans']).strip()
            size = max(s['size'] for s in spans)
            out.append({'text': re.sub(r'\s+', ' ', text), 'size': size, 'y0': l['bbox'][1], 'y1': l['bbox'][3],
                        'x0': l['bbox'][0], 'x1': l['bbox'][2]})
    # Runs in another font can come back as their own "line"; join pieces that share a
    # baseline and sit next to each other, left to right.
    out.sort(key=lambda l: (l['y1'], l['x0']))
    merged = []
    for l in out:
        m = next((q for q in merged if abs(q['y1'] - l['y1']) < l['size'] * 0.4 and -l['size'] < l['x0'] - q['x1'] < l['size'] * 2), None)
        if m:
            m['text'] += ' ' + l['text']
            m['x1'] = max(m['x1'], l['x1']); m['size'] = max(m['size'], l['size']); m['y0'] = min(m['y0'], l['y0'])
        else:
            merged.append(dict(l))
    merged.sort(key=lambda l: (l['y0'], l['x0']))
    return merged


def main() -> None:
    src, dst, title = sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else ''
    doc = pymupdf.open(src)
    pages = [lines_of(p) for p in doc]
    if not any(pages):
        sys.exit('notext')
    body_size = Counter(round(l['size'] * 2) / 2 for p in pages for l in p).most_common(1)[0][0]
    w, h = sorted((doc[0].rect.width, doc[0].rect.height))
    paper = 'letterpaper' if abs(w - 612) < 6 and abs(h - 792) < 6 else 'a4paper'
    out, lst, para = [], None, []

    def flush():
        nonlocal para
        if para:
            text = ''
            for l in para:
                text = text[:-1] + l if re.search(r'[a-z]-$', text, re.I) and re.match('[a-z]', l) else (f'{text} {l}' if text else l)
            out.extend([esc(text), ''])
            para = []

    def close():
        nonlocal lst
        if lst:
            out.extend([f'\\end{{{lst}}}', ''])
            lst = None

    for n, lines in enumerate(pages, 1):
        right = max((l['x1'] for l in lines), default=0)
        prev = None
        for l in lines:
            ratio = l['size'] / body_size
            m = BULLET.match(l['text'])
            if ratio > 1.15 and len(l['text']) < 120:
                flush(); close()
                cmd = 'section' if ratio > 1.8 else 'subsection' if ratio > 1.4 else 'subsubsection'
                out.extend([f'\\{cmd}*{{{esc(l["text"])}}}', ''])
            elif m:
                flush()
                kind = 'enumerate' if m.group(1)[0].isdigit() else 'itemize'
                if lst != kind:
                    close(); out.append(f'\\begin{{{kind}}}'); lst = kind
                out.append(f'  \\item {esc(m.group(2))}')
            else:
                close()
                if prev and (l['y0'] - prev['y1'] > l['size'] * 0.9 or right - prev['x1'] > body_size * 8):
                    flush()
                para.append(l['text'])
            prev = l
        flush(); close()
        out.extend([f'% ---- end of page {n} ----', ''])
    while out and (not out[-1] or out[-1].startswith('% ----')):
        out.pop()
    alltext = ' '.join(l['text'] for p in pages for l in p)
    gc = bool(re.search('[Ͱ-ϿЀ-ӿ]', alltext))
    wide = bool(WIDE.search(alltext))
    head = [
        f'% Made from {title or "a PDF"} by Sheaf-D. The words, headings and lists are kept; pictures and',
        '% tables are not. Compiles with pdfLaTeX, XeLaTeX or LuaLaTeX.',
        '% This text has letters pdfLaTeX has no fonts for: compile it with XeLaTeX or LuaLaTeX.' if wide else
        '% Greek or Cyrillic text: compile with XeLaTeX or LuaLaTeX, or install the TeX Live greek/cyrillic packages for pdfLaTeX.' if gc else None,
        f'\\documentclass[11pt,{paper}]{{article}}',
        r'\usepackage{iftex}',
        r'\ifPDFTeX',
        r'  \usepackage[utf8]{inputenc}',
        f'  \\usepackage[{"T2A,LGR," if gc else ""}T1]{{fontenc}}',
        r'  \usepackage[greek,russian,english]{babel}' if gc else None,
        r'  \usepackage{lmodern}',
        r'\else',
        r'  \usepackage{fontspec}',
        r'  \IfFontExistsTF{Noto Serif}{\setmainfont{Noto Serif}}{\IfFontExistsTF{DejaVu Serif}{\setmainfont{DejaVu Serif}}{}}% a font with these letters' if wide or gc else None,
        r'\fi',
        r'\usepackage[margin=2.5cm]{geometry}',
        r'\usepackage{parskip}',
        r'\usepackage[hidelinks]{hyperref}',
        f'\\hypersetup{{pdftitle={{{esc(title)}}}}}' if title else None,
        '', r'\begin{document}', '', *out, '', r'\end{document}', '',
    ]
    with open(dst, 'w', encoding='utf-8') as f:
        f.write('\n'.join(x for x in head if x is not None))


if __name__ == '__main__':
    main()
