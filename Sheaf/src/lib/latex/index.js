// LaTeX to PDF, entirely on this device: parse, typeset, write. Text is set in Computer
// Modern (the CMU fonts, embedded and subset), math is drawn as vector outlines from MathJax.
import { PDFDocument, PDFName, PDFString, rgb } from '@cantoo/pdf-lib';
import fontkit from '@cantoo/fontkit';
import { parseLatex } from './parse.js';
import { Typesetter } from './layout.js';
import { drawMath, colorOf } from './draw.js';

export const FONT_KEYS = ['serif-regular', 'serif-italic', 'serif-bold', 'serif-bolditalic', 'mono-regular', 'sans-regular', 'sans-bold'];

/* ---- fonts: measured with fontkit, embedded only when a page uses them ---- */

const parsed = new Map(); // key -> fontkit font
const widthCache = new Map();

async function loadFonts(loadFont) {
  await Promise.all(FONT_KEYS.map(async (k) => {
    if (parsed.has(k)) return;
    const bytes = await loadFont(k);
    parsed.set(k, { font: fontkit.create(bytes), bytes });
  }));
}

const measurer = {
  width(key, text, size) {
    const id = `${key}\u0000${text}`;
    let w = widthCache.get(id);
    if (w === undefined) {
      const f = parsed.get(key).font;
      w = f.layout(text).advanceWidth / f.unitsPerEm;
      if (widthCache.size > 50000) widthCache.clear();
      widthCache.set(id, w);
    }
    return w * size;
  },
  has(key, cp) { return parsed.get(key).font.hasGlyphForCodePoint(cp); },
};

/* ---- drawing ---- */

function addLink(doc, page, { x, y, w, h, url }) {
  if (!/^(https?:|mailto:|ftp:)/i.test(url)) url = /^[\w.-]+@[\w.-]+$/.test(url) ? `mailto:${url}` : `https://${url}`;
  const annot = doc.context.obj({
    Type: 'Annot', Subtype: 'Link', Rect: [x, y, x + w, y + h], Border: [0, 0, 0],
    A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
  });
  const ref = doc.context.register(annot);
  const annots = page.node.lookup(PDFName.of('Annots'));
  if (annots) annots.push(ref); else page.node.set(PDFName.of('Annots'), doc.context.obj([ref]));
}

async function writePdf(layout, doc, images, title) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const embedded = new Map();
  const fontFor = (key) => {
    if (!embedded.has(key)) embedded.set(key, pdf.embedFont(parsed.get(key).bytes, { subset: true }));
    return embedded.get(key);
  };
  // embedFont is async; resolve every font the pages use up front
  const used = new Set();
  const scan = (ops) => { for (const o of ops) { if (o.op === 'text') used.add(o.font); if (o.op === 'math') for (const p of o.prims) if (p.k === 'text') used.add(p.font || 'serif-regular'); } };
  for (const pg of layout.pages) scan(pg.ops);
  const fonts = {};
  for (const k of used) fonts[k] = await fontFor(k);
  const imgs = {};
  for (const [key, img] of Object.entries(images)) {
    try {
      if (img.type === 'pdf') { const [e] = await pdf.embedPdf(img.bytes, [0]); imgs[img.key || key] = { pdf: e }; }
      else imgs[img.key || key] = { img: img.type === 'png' ? await pdf.embedPng(img.bytes) : await pdf.embedJpg(img.bytes) };
    } catch { /* drawn as an empty frame below */ }
  }
  const { pw, ph } = layout.page;
  for (const pg of layout.pages) {
    const page = pdf.addPage([pw, ph]);
    for (const o of pg.ops) {
      switch (o.op) {
        case 'text':
          if (o.s) page.drawText(o.s, { x: o.x, y: o.y, size: o.size, font: fonts[o.font], color: colorOf(o.color) });
          break;
        case 'math': drawMath(page, o.prims, [o.scale, 0, 0, -o.scale, o.x, o.y], o.color, (k) => fonts[k]); break;
        case 'rect': page.drawRectangle({ x: o.x, y: o.y, width: o.w, height: o.h, color: colorOf(o.color) }); break;
        case 'frame': page.drawRectangle({ x: o.x, y: o.y, width: o.w, height: o.h, borderColor: colorOf(o.color), borderWidth: o.lw || 0.4 }); break;
        case 'img': {
          const im = imgs[o.name];
          if (im?.img) page.drawImage(im.img, { x: o.x, y: o.y, width: o.w, height: o.h });
          else if (im?.pdf) page.drawPage(im.pdf, { x: o.x, y: o.y, width: o.w, height: o.h });
          else page.drawRectangle({ x: o.x, y: o.y, width: o.w, height: o.h, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 0.6 });
          break;
        }
        case 'link': addLink(pdf, page, o); break;
        default: break;
      }
    }
  }
  if (title) pdf.setTitle(title);
  pdf.setCreator('Sheaf');
  pdf.setProducer('Sheaf');
  return pdf.save();
}

const plainText = (inl) => (inl || []).map((a) => (a.t === 'text' ? a.s : a.t === 'sp' ? ' ' : '')).join('').replace(/\s+/g, ' ').trim();

/**
 * Compiles LaTeX source to a PDF.
 *   loadFont(key) -> Uint8Array of one of FONT_KEYS
 *   images: { name: { bytes, type: 'png' | 'jpg' | 'pdf', w, h } } with w and h in points
 * Returns { pdf: Uint8Array, warnings: [{ line, msg }], pages }.
 */
export async function compileLatex(src, { loadFont, images = {} } = {}) {
  await loadFonts(loadFont);
  const doc = parseLatex(src);
  const imgs = {};
  for (const [name, img] of Object.entries(images)) imgs[name] = { ...img, key: name };
  let ts = new Typesetter(doc, measurer, { images: imgs });
  let layout = ts.run();
  // The contents and \pageref need page numbers, which only exist after a first run.
  if (/\\(tableofcontents|pageref|vpageref)\b/.test(src)) {
    ts = new Typesetter(doc, measurer, { images: imgs, pageMap: { headings: layout.headingPages, labels: layout.labelPages } });
    layout = ts.run();
  }
  const pdf = await writePdf(layout, doc, imgs, plainText(doc.meta.title));
  const warnings = [...doc.warnings, ...ts.warnings].sort((a, b) => (a.line || 0) - (b.line || 0));
  return { pdf, warnings, pages: layout.pages.length };
}

