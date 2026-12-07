// Typesetting: blocks from the parser become lines, lines become pages. Paragraphs are set
// justified with LaTeX's default spacing, sizes and margins, so a plain article looks the way
// pdflatex would print it. Coordinates are PDF points with y going up.
import { typesetMath } from './math.js';
import { parseLength, textReplace } from './parse.js';

/* ------------------------------------------------------------------ sizes */

// [font size, baselineskip] for each size command, per document class option.
const SIZE_TABLE = {
  10: { tiny: [5, 6], scriptsize: [7, 8], footnotesize: [8, 9.5], small: [9, 11], normalsize: [10, 12], large: [12, 14], Large: [14.4, 18], LARGE: [17.28, 22], huge: [20.74, 25], Huge: [24.88, 30] },
  11: { tiny: [6, 7], scriptsize: [8, 9.5], footnotesize: [9, 11], small: [10, 12], normalsize: [10.95, 13.6], large: [12, 14], Large: [14.4, 18], LARGE: [17.28, 22], huge: [20.74, 25], Huge: [24.88, 30] },
  12: { tiny: [6, 7], scriptsize: [8, 9.5], footnotesize: [10, 12], small: [10.95, 13.6], normalsize: [12, 14.5], large: [14.4, 18], Large: [17.28, 22], LARGE: [20.74, 25], huge: [24.88, 30], Huge: [24.88, 30] },
};
// LaTeX's text block for article without the geometry package.
const DEFAULT_TEXTWIDTH = { 10: 345, 11: 360, 12: 390 };

const UNSUPPORTED_GLYPH = '?';

export function pageSetup(settings) {
  let [pw, ph] = settings.paper;
  if (settings.landscape) [pw, ph] = [Math.max(pw, ph), Math.min(pw, ph)];
  const m = settings.margins || {};
  let tw, l, t, th;
  if (settings.fullpage) { m.l ??= 72; m.r ??= 72; m.t ??= 72; m.b ??= 72; }
  if (m.tw) { tw = m.tw; l = m.l ?? (m.r != null ? pw - m.r - tw : (pw - tw) / 2); }
  else if (m.l != null || m.r != null) { l = m.l ?? m.r; tw = pw - l - (m.r ?? m.l); }
  else { tw = Math.min(DEFAULT_TEXTWIDTH[settings.size] || 345, pw - 108); l = (pw - tw) / 2; }
  if (m.th) { th = m.th; t = m.t ?? (ph - th) / 2; }
  else if (m.t != null || m.b != null) { t = m.t ?? m.b; th = ph - t - (m.b ?? m.t); }
  else { t = Math.min(ph * 0.17, 126); th = ph - t - Math.min(ph * 0.17, 126) - 10; }
  tw = Math.max(72, tw); th = Math.max(144, th);
  return { pw, ph, l, t, tw, th };
}

/* -------------------------------------------------------------- fonts */

const fontKey = (st) => {
  if (st.fam === 'mono') return 'mono-regular';
  if (st.fam === 'sans') return st.b ? 'sans-bold' : 'sans-regular';
  return `serif-${st.b && st.i ? 'bolditalic' : st.b ? 'bold' : st.i ? 'italic' : 'regular'}`;
};

/* ------------------------------------------------------------ the engine */

export class Typesetter {
  constructor(doc, fonts, { images = {}, pageMap = null } = {}) {
    this.doc = doc;
    this.F = fonts; // { width(key, text, size), has(key, codePoint) }
    this.images = images;
    this.pageMap = pageMap; // heading id / label -> page, from an earlier pass
    this.warnings = [];
    this.warned = new Set();
    this.base = doc.settings.size;
    this.sizes = SIZE_TABLE[this.base] || SIZE_TABLE[10];
    this.spread = doc.settings.linespread || 1;
    this.page = pageSetup(doc.settings);
    this.parindent = doc.settings.parindent ?? { 10: 15, 11: 17, 12: 18 }[this.base] ?? 15;
    this.parskip = doc.settings.parskip ?? 0;
    this.headingPages = {}; // filled while paging
    this.labelPages = {};
    this.missingChars = new Set();
  }

  warn(msg, line, key = msg) {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.warnings.push({ line: line || 0, msg });
  }

  size(st, ctxSize = 'normalsize') { return this.sizes[st?.sz || ctxSize] || this.sizes.normalsize; }

  /* ---- text pieces ---- */

  /** Text that the fonts can draw: characters they lack become '?' and are reported. */
  clean(key, s) {
    let out = '';
    for (const ch of s) {
      const cp = ch.codePointAt(0);
      if (cp === 0xa0) { out += ' '; continue; }
      if (cp < 32 || cp === 0xad) continue;
      if (this.F.has(key, cp)) out += ch;
      else {
        // An accented letter missing as one glyph can often be drawn decomposed.
        const dec = ch.normalize('NFD');
        if (dec !== ch && [...dec].every((c) => this.F.has(key, c.codePointAt(0)))) out += dec;
        else { this.missingChars.add(ch); out += UNSUPPORTED_GLYPH; }
      }
    }
    return out;
  }

  /** A box of text in one style: { w, h, d, ops } with ops relative to (left, baseline). */
  textBox(s, st, ctxSize) {
    const [size] = this.size(st, ctxSize);
    const key = fontKey(st);
    const color = st.col || null;
    const rise = (st.rise || 0) * size;
    const ops = [];
    let w = 0;
    const draw = (str, sz) => {
      const clean = this.clean(key, str);
      if (!clean) return;
      const width = this.F.width(key, clean, sz);
      ops.push({ op: 'text', x: w, y: rise, s: clean, font: key, size: sz, color });
      w += width;
    };
    if (st.sc) {
      // Small capitals: lower-case letters set as smaller capitals.
      for (const run of s.match(/[a-zà-ÿ]+|[^a-zà-ÿ]+/g) || []) {
        if (/^[a-zà-ÿ]/.test(run)) draw(run.toUpperCase(), size * 0.8);
        else draw(run, size);
      }
    } else draw(s, size);
    if (st.ul) ops.push({ op: 'rect', x: 0, y: rise - size * 0.15, w, h: Math.max(0.4, size * 0.04), color });
    return { w, h: size * 0.72 + Math.max(0, rise), d: size * 0.22 + Math.max(0, -rise), ops };
  }

  mathBox(tex, display, st, ctxSize, line) {
    const [size] = this.size(st, ctxSize);
    const m = typesetMath(this.resolveMathRefs(tex), display);
    if (m.error) this.warn(`Math: ${m.error}`, line, `math:${line}:${m.error}`);
    const k = size / 1000;
    for (const p of m.prims) if (p.k === 'text') { const key = p.bold ? 'serif-bold' : p.italic ? 'serif-italic' : 'serif-regular'; p.s ??= this.clean(key, p.str); p.font = key; }
    return { w: m.w * k, h: m.h * k, d: m.d * k, ops: [{ op: 'math', x: -m.x0 * k, y: 0, scale: k, prims: m.prims, color: st?.col || null }], rows: m.rows.map((r) => -r * k) };
  }

  resolveMathRefs(tex) {
    if (!/\\(eq)?ref\s*\{/.test(tex)) return tex;
    return tex.replace(/\\(eqref|ref)\s*\{([^}]*)\}/g, (_, kind, key) => {
      const l = this.doc.labels[key.trim()];
      if (!l) this.warn(`Reference ${key} isn't defined`, 0, `ref:${key}`);
      const t = l ? l.text : '??';
      return `\\text{${kind === 'eqref' ? `(${t})` : t}}`;
    });
  }

  /* ---- inline atoms to a horizontal list ---- */

  /**
   * Horizontal list items:
   *   { k: 'box', w, h, d, ops, link?, fns? }
   *   { k: 'glue', w, stretch, shrink, nb? }
   *   { k: 'fill' }    \hfill
   *   { k: 'break' }   \\
   */
  hlist(inl, ctxSize = 'normalsize', width = this.page.tw) {
    const out = [];
    const sentenceEnd = (s) => /[.?!:]["”’)\]]*$/.test(s) && !/[A-Z][.?!:]["”’)\]]*$/.test(s);
    let lastText = '';
    for (let idx = 0; idx < inl.length; idx++) {
      const a = inl[idx];
      switch (a.t) {
        case 'text': {
          const mono = a.st.fam === 'mono' || a.raw;
          const s = mono ? a.s : textReplace(a.s);
          // Allowed breaks: after hyphens and dashes, and anywhere sensible in a URL.
          const parts = a.breakAnywhere ? s.split(/(?<=[/.\-_?&=#])/) : s.split(/(?<=[-–—\/](?=[A-Za-zÀ-ÿ]{2}))/);
          parts.forEach((p, i) => {
            if (i) out.push({ k: 'glue', w: 0, stretch: 0, shrink: 0, soft: true });
            const b = this.textBox(p, a.st, ctxSize);
            if (a.link) b.link = a.link;
            out.push({ k: 'box', ...b });
          });
          lastText = s;
          break;
        }
        case 'sp': {
          if (out.length && out[out.length - 1].k === 'glue' && !out[out.length - 1].soft) break;
          const [size] = this.size(a.st, ctxSize);
          const sp = this.F.width(fontKey(a.st), ' ', size);
          const extra = sentenceEnd(lastText) && a.st.fam !== 'mono' ? size * 0.111 : 0;
          out.push({ k: 'glue', w: sp + extra, stretch: sp * 0.5 + extra * 2, shrink: sp / 3, nb: a.nb });
          break;
        }
        case 'hspace': {
          const w = (a.w.pt || 0) + (a.w.tw || 0) * width;
          out.push({ k: 'glue', w, stretch: 0, shrink: 0, nb: !a.br, fixed: true });
          break;
        }
        case 'hfill': out.push({ k: 'fill', kind: a.kind, st: a.st }); break;
        case 'br': out.push({ k: 'break', par: a.par }); lastText = ''; break;
        case 'math': out.push({ k: 'box', ...this.mathBox(a.tex, false, a.st, ctxSize, a.line) }); lastText = 'x'; break;
        case 'display': {
          // Only reaches here inside table cells and titles.
          const b = a.block;
          out.push({ k: 'box', ...this.mathBox(b.tex, true, null, ctxSize, b.line) });
          break;
        }
        case 'logo': out.push({ k: 'box', ...this.logo(a.which, a.st, ctxSize) }); lastText = 'X'; break;
        case 'ref': {
          const s = this.refText(a);
          out.push({ k: 'box', ...this.textBox(s, a.st, ctxSize) });
          lastText = s;
          break;
        }
        case 'cite': {
          const nums = a.keys.map((k) => {
            const l = this.doc.labels[`cite:${k}`];
            if (!l) this.warn(`Citation ${k} isn't in thebibliography`, a.line, `cite:${k}`);
            return l ? l.text : '?';
          });
          out.push({ k: 'box', ...this.textBox(`[${nums.join(', ')}${a.note ? `, ${a.note}` : ''}]`, a.st, ctxSize) });
          lastText = ']';
          break;
        }
        case 'fn': {
          const markSt = { ...a.st, sz: null, rise: 0.35, b: false, i: false };
          const [size] = this.size(a.st, ctxSize);
          const mark = a.mark ? this.textBox(a.num, { ...markSt }, ctxSize) : { w: 0, h: 0, d: 0, ops: [] };
          if (a.mark) { for (const o of mark.ops) o.size = size * 0.7; mark.w *= 0.7; }
          const box = { k: 'box', ...mark };
          if (a.inl) box.fns = [{ num: a.num, inl: a.inl }];
          out.push(box);
          break;
        }
        case 'img': out.push({ k: 'box', ...this.imageBox(a, width) }); break;
        case 'framed': {
          const inner = this.hbox(this.hlist(a.inl, ctxSize, width));
          const pad = 3, lw = 0.4;
          const ops = [...inner.ops.map((o) => shift(o, pad + lw, 0)),
            { op: 'frame', x: lw / 2, y: -inner.d - pad, w: inner.w + 2 * pad + lw, h: inner.h + inner.d + 2 * pad, lw }];
          out.push({ k: 'box', w: inner.w + 2 * pad + 2 * lw, h: inner.h + pad + lw, d: inner.d + pad + lw, ops });
          break;
        }
        case 'rule': {
          const w = (a.w.pt || 0) + (a.w.tw || 0) * width;
          const h = (a.h.pt || 0) + (a.h.tw || 0) * width;
          out.push({ k: 'box', w, h, d: 0, ops: [{ op: 'rect', x: 0, y: 0, w, h, color: a.st?.col || null }] });
          break;
        }
        case 'table': out.push({ k: 'box', ...this.inlineTable(a.block, ctxSize) }); break;
        case 'verbatim': out.push({ k: 'box', ...this.textBox(a.text.replace(/\s+/g, ' '), { fam: 'mono', b: false, i: false, sc: false, sz: null, col: null }, ctxSize) }); break;
        case 'and': out.push({ k: 'break' }); break;
        case 'anchor': out.push({ k: 'box', w: 0, h: 0, d: 0, ops: [], anchors: [a.key] }); break;
        default: break;
      }
    }
    // Merge boxes that sit side by side with no glue into words, so breaking stays between words.
    return out;
  }

  /** All of a horizontal list on one line, no breaking. */
  hbox(items) {
    let w = 0, h = 0, d = 0;
    const ops = [];
    const fns = [];
    for (const it of items) {
      if (it.k === 'box') {
        for (const o of it.ops) ops.push(shift(o, w, 0));
        if (it.link) ops.push({ op: 'link', x: w, y: -it.d, w: it.w, h: it.h + it.d, url: it.link });
        if (it.fns) fns.push(...it.fns);
        w += it.w; h = Math.max(h, it.h); d = Math.max(d, it.d);
      } else if (it.k === 'glue') w += it.w;
    }
    return { w, h, d, ops, fns };
  }

  refText(a) {
    const l = this.doc.labels[a.key];
    if (a.kind === 'pageref') {
      const p = this.pageMap?.labels?.[a.key];
      if (!l) this.warn(`Reference ${a.key} isn't defined`, a.line, `ref:${a.key}`);
      return p ? String(p) : '??';
    }
    if (!l) { this.warn(`Reference ${a.key} isn't defined`, a.line, `ref:${a.key}`); return '??'; }
    if (a.kind === 'eqref') return `(${l.text})`;
    if (a.kind === 'autoref' || a.kind === 'cref' || a.kind === 'Cref') {
      const names = { section: 'Section', subsection: 'Section', subsubsection: 'Section', chapter: 'Chapter', equation: a.kind === 'cref' ? 'eq.' : 'Equation',
        figure: a.kind === 'cref' ? 'fig.' : 'Figure', table: a.kind === 'cref' ? 'table' : 'Table', item: 'item', part: 'Part' };
      let n = l.name || names[l.kind] || '';
      if (a.kind === 'Cref' && n) n = n[0].toUpperCase() + n.slice(1);
      const t = l.kind === 'equation' && a.kind !== 'autoref' ? `(${l.text})` : l.text;
      return n ? `${n} ${t}` : t;
    }
    return l.text;
  }

  logo(which, st, ctxSize) {
    const [size] = this.size(st, ctxSize);
    const em = size;
    const parts = [];
    const piece = (s, dx, dy, scale = 1) => parts.push({ s, dx, dy, scale });
    const tex = () => { piece('T', 0, 0); piece('E', -0.1667 * em, -0.215 * em); piece('X', -0.125 * em, 0); };
    if (which === 'TeX') tex();
    else if (which === 'LaTeX' || which === 'LaTeXe' || /LaTeX$/.test(which)) {
      if (which === 'XeLaTeX') piece('Xe', 0, 0);
      if (which === 'LuaLaTeX') piece('Lua', 0, 0);
      if (which === 'pdfLaTeX') piece('pdf', 0, 0);
      piece('L', 0, 0); piece('A', -0.36 * em, 0.21 * em, 0.75); piece('', -0.15 * em, 0); tex();
      if (which === 'LaTeXe') piece('2ε', 0.1 * em, 0);
    } else if (which === 'BibTeX') { piece('Bib', 0, 0); tex(); }
    else { piece(which.replace(/^AmS/, 'AMS'), 0, 0); }
    let x = 0;
    const ops = [];
    for (const p of parts) {
      x += p.dx;
      if (!p.s) continue;
      const b = this.textBox(p.s, st, ctxSize);
      for (const o of b.ops) { if (o.op === 'text') { o.size *= p.scale; } ops.push(shift(o, x, p.dy)); }
      x += b.w * p.scale;
    }
    return { w: x, h: size * 0.72, d: size * 0.22, ops };
  }

  imageBox(a, width) {
    const img = this.images[a.name] || this.images[a.name.replace(/\.[a-z]+$/i, '')] || Object.entries(this.images).find(([k]) => k.replace(/\.[a-z]+$/i, '') === a.name.replace(/\.[a-z]+$/i, ''))?.[1];
    const o = a.opts || {};
    const len = (v) => { const l = parseLength(v, this.base); return l ? (l.pt || 0) + (l.tw || 0) * width + (l.th ? l.th * this.page.th : 0) : null; };
    let w = o.width ? len(o.width) : null;
    let h = o.height ? len(o.height) : null;
    const scale = o.scale ? Number(o.scale) : null;
    const iw = img ? img.w : 216, ih = img ? img.h : 144; // points
    if (w == null && h == null) { w = iw * (scale || 1); h = ih * (scale || 1); }
    else if (w != null && h == null) h = (w * ih) / iw;
    else if (h != null && w == null) w = (h * iw) / ih;
    else if (o.keepaspectratio) { const f = Math.min(w / iw, h / ih); w = iw * f; h = ih * f; }
    if (w > width * 1.02) { h *= width / w; w = width; }
    if (!img) {
      this.warn(`Image ${a.name} isn't added. Use "Add image" to give it to this document`, a.line, `img:${a.name}`);
      return { w, h, d: 0, ops: [{ op: 'frame', x: 0, y: 0, w, h, lw: 0.6, color: [0.6, 0.6, 0.6] }, { op: 'text', x: 6, y: h / 2 - 3, s: this.clean('mono-regular', a.name).slice(0, Math.max(4, Math.floor(w / 5))), font: 'mono-regular', size: 8, color: [0.45, 0.45, 0.45] }] };
    }
    return { w, h, d: 0, ops: [{ op: 'img', x: 0, y: 0, w, h, name: img.key }] };
  }

  /* ---- breaking paragraphs into lines ---- */

  /**
   * Sets a horizontal list into lines of the given width. Returns vertical items
   * { k: 'line', x, h, d, ops, bskip, fns }.
   */
  lines(items, { width, x = 0, indent = 0, align = 'justify', bskip, firstOps = null }) {
    // Split into words (runs of boxes) and the breakable glue between them.
    const out = [];
    let line = [];
    let lineW = 0;
    const avail = (first) => width - (first ? indent : 0);
    let first = true;
    const emit = (forced, last) => {
      // trailing glue goes
      while (line.length && (line[line.length - 1].k === 'glue')) line.pop();
      const w = avail(first);
      const nat = line.reduce((s, it) => s + (it.k === 'box' || it.k === 'glue' ? it.w : 0), 0);
      const fills = line.filter((it) => it.k === 'fill');
      const glues = line.filter((it) => it.k === 'glue' && !it.fixed);
      let extra = w - nat;
      let per = 0, fillW = 0;
      let lead = first ? indent : 0;
      if (fills.length) fillW = Math.max(0, extra) / fills.length;
      else if (align === 'justify' && !forced && !last && glues.length) {
        const stretch = glues.reduce((s, g) => s + (extra >= 0 ? g.stretch : g.shrink), 0) || 1;
        per = extra / stretch;
        if (extra < 0) per = Math.max(per, -1);
      } else if (align === 'center') lead += Math.max(0, extra) / 2;
      else if (align === 'right') lead += Math.max(0, extra);
      let cx = lead, h = 0, d = 0;
      const ops = [];
      const fns = [];
      const anchors = [];
      for (const it of line) {
        if (it.k === 'box') {
          for (const o of it.ops) ops.push(shift(o, x + cx, 0));
          if (it.link) ops.push({ op: 'link', x: x + cx, y: -it.d, w: it.w, h: it.h + it.d, url: it.link });
          if (it.fns) fns.push(...it.fns);
          if (it.anchors) anchors.push(...it.anchors);
          cx += it.w; h = Math.max(h, it.h); d = Math.max(d, it.d);
        } else if (it.k === 'glue') {
          cx += it.w + (it.fixed ? 0 : per * (per >= 0 ? it.stretch : it.shrink));
        } else if (it.k === 'fill') {
          if (it.kind === 'dotfill' && fillW > 4) {
            const [size] = this.size(it.st);
            const dotW = this.F.width('serif-regular', '. ', size);
            const n = Math.floor(fillW / dotW);
            const start = cx + (fillW - n * dotW) / 2;
            for (let k = 0; k < n; k++) ops.push({ op: 'text', x: x + start + k * dotW, y: 0, s: '.', font: 'serif-regular', size, color: null });
          } else if (it.kind === 'hrulefill' && fillW > 0) ops.push({ op: 'rect', x: x + cx, y: 0, w: fillW, h: 0.4, color: null });
          cx += fillW;
        }
      }
      if (first && firstOps) for (const o of firstOps) ops.push(o);
      mergeLinks(ops);
      out.push({ k: 'line', h: Math.max(h, bskip * 0.7), d: Math.max(d, bskip * 0.3), ops, bskip, fns, anchors });
      line = []; lineW = 0; first = false;
    };
    // break overlong single boxes (long words, URLs) into pieces that fit
    const fit = [];
    for (const it of items) {
      if (it.k === 'box' && it.w > width && it.ops.length === 1 && it.ops[0].op === 'text') fit.push(...this.splitBox(it, width));
      else fit.push(it);
    }
    let i = 0;
    while (i < fit.length) {
      const it = fit[i];
      if (it.k === 'break') { emit(true, false); i++; continue; }
      if (it.k === 'glue' && !it.nb) {
        if (!line.length) { i++; continue; } // glue at the start of a line is dropped
        // look at the next word
        let j = i + 1, wordW = 0;
        while (j < fit.length && !(fit[j].k === 'glue' && !fit[j].nb) && fit[j].k !== 'break') { if (fit[j].k === 'box' || fit[j].k === 'glue') wordW += fit[j].w; j++; }
        const glues = line.filter((g) => g.k === 'glue' && !g.fixed);
        const shrink = glues.reduce((s, g) => s + g.shrink, 0) + it.shrink;
        if (lineW + it.w + wordW > avail(first) + shrink && line.some((x) => x.k === 'box')) {
          emit(false, false);
          i++;
          continue;
        }
        line.push(it); lineW += it.w; i++;
        continue;
      }
      line.push(it);
      if (it.k === 'box' || it.k === 'glue') lineW += it.w;
      i++;
    }
    if (line.length || !out.length) emit(false, true);
    return out;
  }

  splitBox(box, width) {
    const o = box.ops[0];
    const pieces = [];
    let cur = '';
    for (const ch of o.s) {
      if (cur && this.F.width(o.font, cur + ch, o.size) > width) { pieces.push(cur); cur = ''; }
      cur += ch;
    }
    if (cur) pieces.push(cur);
    const out = [];
    pieces.forEach((p, k) => {
      if (k) out.push({ k: 'glue', w: 0, stretch: 0, shrink: 0, soft: true });
      const w = this.F.width(o.font, p, o.size);
      out.push({ k: 'box', w, h: box.h, d: box.d, ops: [{ ...o, s: p }], link: box.link });
    });
    return out;
  }

  /* ---- blocks to a vertical list ---- */

  /**
   * Vertical items:
   *   { k: 'line', h, d, ops, bskip, fns }     a line of text or any box
   *   { k: 'glue', h }                         space, dropped at the top of a page
   *   { k: 'break' }                           \newpage
   *   { k: 'style', style }                    \thispagestyle
   *   { k: 'anchor', heading?, label? }        for page numbers in the contents
   */
  blocks(blocks, ctx) {
    const v = [];
    const bs = (sz = ctx.size) => this.sizes[sz][1] * this.spread;
    const em = (sz = ctx.size) => this.sizes[sz][0];
    let prev = null;
    for (let bi = 0; bi < blocks.length; bi++) {
      const b = blocks[bi];
      switch (b.type) {
        case 'par': {
          const items = this.hlist(b.inl, ctx.size, ctx.width);
          if (!items.some((x) => x.k === 'box')) break;
          if (prev === 'par' && this.parskip) v.push({ k: 'glue', h: this.parskip });
          const align = b.align || ctx.align || 'justify';
          const indent = (b.noindent || ctx.noindent || align === 'center' || align === 'right') ? 0 : this.parindent;
          v.push(...this.lines(items, { width: ctx.width, x: ctx.x, indent: ctx.hang ?? indent, align, bskip: bs() }));
          ctx.hang = undefined;
          break;
        }
        case 'runin': {
          // \paragraph{Title} Text...: the title in bold starts the next paragraph.
          v.push({ k: 'glue', h: em() * 0.8 });
          const next = blocks[bi + 1];
          const title = b.inl.map((a) => (a.st ? { ...a, st: { ...a.st, b: true } } : a));
          if (next && next.type === 'par') {
            blocks = [...blocks.slice(0, bi + 1), { ...next, inl: [...title, { t: 'hspace', w: { pt: em(), tw: 0 }, st: title[0]?.st || {}, br: false }, ...next.inl], noindent: true }, ...blocks.slice(bi + 2)];
          } else v.push(...this.lines(this.hlist(title, ctx.size, ctx.width), { width: ctx.width, x: ctx.x, align: 'left', bskip: bs() }));
          break;
        }
        case 'heading': v.push(...this.heading(b, ctx)); break;
        case 'display': v.push(...this.display(b, ctx)); break;
        case 'list': case 'bib': v.push(...this.list(b, ctx)); break;
        case 'verbatim': v.push(...this.verbatim(b, ctx)); break;
        case 'tabular': v.push(...this.table(b, ctx)); break;
        case 'caption': {
          v.push({ k: 'glue', h: em() * 0.8 });
          const head = { t: 'text', s: `${b.head}: `, st: { fam: 'serif', b: false, i: false, sc: false, sz: null, col: null, ul: false } };
          const items = this.hlist([head, ...b.inl], ctx.size, ctx.width);
          const one = this.hbox(items);
          v.push(...this.lines(items, { width: ctx.width, x: ctx.x, align: one.w <= ctx.width ? 'center' : 'justify', bskip: bs() }));
          v.push({ k: 'glue', h: em() * 0.8 });
          break;
        }
        case 'vspace': {
          if (b.len.fill) { v.push({ k: 'glue', h: 0, fill: true }); break; }
          v.push({ k: 'glue', h: (b.len.pt || 0) + (b.len.th || 0) * this.page.th, keep: true });
          break;
        }
        case 'pagebreak': v.push({ k: 'break' }); break;
        case 'pagestyle': v.push({ k: 'style', style: b.style }); break;
        case 'anchor': v.push({ k: 'anchor', labels: b.keys }); break;
        case 'hrule': v.push({ k: 'glue', h: 2 }, { k: 'line', h: 0.4, d: 0, ops: [{ op: 'rect', x: ctx.x, y: 0, w: ctx.width, h: 0.4, color: null }], bskip: 0 }, { k: 'glue', h: 2 }); break;
        case 'title': v.push(...this.title(ctx)); break;
        case 'toc': v.push(...this.toc(ctx)); break;
        case 'group': v.push(...this.group(b, ctx)); break;
        case 'thm': case 'proof': v.push(...this.theorem(b, ctx)); break;
        default: break;
      }
      prev = b.type === 'par' ? 'par' : b.type;
    }
    return v;
  }

  heading(b, ctx) {
    const v = [];
    const cls = b.cls;
    const chapters = ['report', 'book', 'scrreprt', 'memoir'].includes(cls);
    const sty = (sz) => ({ fam: 'serif', b: true, i: false, sc: false, sz, col: null, ul: false });
    const bold = (a, sz) => (a.st ? { ...a, st: { ...a.st, b: true, sz: a.st.sz || sz } } : a);
    v.push({ k: 'anchor', heading: b.id });
    if (b.level <= 0) {
      // \chapter and \part: a new page, a big number line, then the title.
      v.push({ k: 'break', soft: true });
      v.push({ k: 'glue', h: 50, keep: true });
      if (b.num) {
        v.push(...this.lines(this.hlist([{ t: 'text', s: `${b.level < 0 ? 'Part' : 'Chapter'} ${b.num}`, st: sty('huge') }]), { width: ctx.width, x: ctx.x, align: b.level < 0 ? 'center' : 'left', bskip: this.sizes.huge[1] }));
        v.push({ k: 'glue', h: 20 });
      }
      v.push(...this.lines(this.hlist(b.inl.map((a) => bold(a, 'Huge'))), { width: ctx.width, x: ctx.x, align: b.level < 0 ? 'center' : 'left', bskip: this.sizes.Huge[1] }).map((l) => ({ ...l, keep: true })));
      v.push({ k: 'glue', h: 40 });
      return v;
    }
    const sz = { 1: 'Large', 2: 'large', 3: 'normalsize' }[b.level] || 'normalsize';
    const [size, bskip] = this.sizes[sz];
    const before = { 1: 3.5, 2: 3.25, 3: 3.25 }[b.level] * this.sizes.normalsize[0] * 0.45;
    const after = { 1: 2.3, 2: 1.5, 3: 1.5 }[b.level] * this.sizes.normalsize[0] * 0.45;
    v.push({ k: 'glue', h: before });
    const num = b.num ? [{ t: 'text', s: b.num, st: sty(sz) }, { t: 'hspace', w: { pt: size, tw: 0 }, st: sty(sz), br: false }] : [];
    const lines = this.lines(this.hlist([...num, ...b.inl.map((a) => bold(a, sz))], 'normalsize', ctx.width), { width: ctx.width, x: ctx.x, align: 'left', bskip: bskip * this.spread });
    for (const l of lines) l.keep = true; // never the last thing on a page
    v.push(...lines);
    v.push({ k: 'glue', h: after });
    void chapters;
    return v;
  }

  display(b, ctx) {
    const v = [];
    const em = this.sizes[ctx.size][0];
    const m = this.mathBox(b.tex, true, null, ctx.size, b.line);
    const nums = b.nums || [];
    // A \tag can hold math, like \tag{$\star$}; MathJax sets that, plain numbers are text.
    const numBoxes = nums.map((n) => (!n ? null : /[\\$^_{}]/.test(n) ? this.mathBox(`\\text{${n}}`, false, null, ctx.size, b.line) : this.textBox(n, { fam: 'serif', b: false, i: false, sc: false, sz: null, col: null }, ctx.size)));
    const numW = Math.max(0, ...numBoxes.map((x) => (x ? x.w : 0)));
    const left = ctx.x + Math.max(0, (ctx.width - m.w) / 2);
    let x = left;
    if (numW && left + m.w > ctx.x + ctx.width - numW - em) x = Math.max(ctx.x, ctx.x + ctx.width - numW - em - m.w);
    const ops = m.ops.map((o) => shift(o, x, 0));
    const right = ctx.x + ctx.width;
    if (numW) {
      // Each numbered row gets its number on its own baseline; a single number sits on the
      // baseline of one-line equations and in the middle of taller ones.
      const rows = m.rows;
      numBoxes.forEach((nb, k) => {
        if (!nb) return;
        let y;
        if (b.rowed && rows.length >= numBoxes.length) y = rows[k];
        else if (b.last && rows.length) y = rows[rows.length - 1];
        else if (rows.length > 1 || m.h + m.d > em * 2.2) y = (m.h - m.d) / 2 - em * 0.25;
        else y = 0;
        for (const o of nb.ops) ops.push(shift(o, right - nb.w, y));
      });
    }
    v.push({ k: 'glue', h: em * 1.0 });
    v.push({ k: 'line', h: m.h, d: m.d, ops, bskip: 0, display: true, anchors: b.labels || [] });
    v.push({ k: 'glue', h: em * 1.0 });
    return v;
  }

  list(b, ctx) {
    const v = [];
    const em = this.sizes[ctx.size][0];
    const bskip = this.sizes[ctx.size][1] * this.spread;
    const desc = b.kind === 'description';
    const bib = b.type === 'bib';
    if (bib) {
      const h = { type: 'heading', level: b.cls === 'article' || !b.cls ? 1 : 0, inl: [{ t: 'text', s: b.cls && b.cls !== 'article' ? 'Bibliography' : 'References', st: { fam: 'serif', b: true, i: false, sc: false, sz: null, col: null } }], num: null, star: true, cls: b.cls };
      v.push(...this.heading(h, ctx));
    }
    let margin = desc ? em * 1.5 : bib ? em * 2.5 : em * 2.5;
    if (bib) {
      const widest = Math.max(0, ...b.items.map((it) => this.hbox(this.hlist(it.label, ctx.size)).w));
      margin = widest + em * 0.8;
    }
    const nested = ctx.inList;
    v.push({ k: 'glue', h: nested ? em * 0.2 : em * 0.8 });
    const bullets = ['•', '–', '*', '·'];
    b.items.forEach((item, k) => {
      if (k) v.push({ k: 'glue', h: em * 0.4 });
      const inner = { ...ctx, x: ctx.x + margin, width: ctx.width - margin, inList: true, noindent: true, align: ctx.align };
      let labelInl = item.label;
      if (!labelInl && b.kind === 'enumerate') labelInl = [{ t: 'text', s: item.num || `${k + 1}.`, st: plain() }];
      if (!labelInl && b.kind === 'itemize') labelInl = [{ t: 'text', s: bullets[Math.min(3, Math.max(0, b.depth - 1))], st: plain() }];
      let blocks = item.blocks;
      if (desc) {
        const lab = (labelInl || []).map((a) => (a.st ? { ...a, st: { ...a.st, b: true } } : a));
        if (blocks[0] && blocks[0].type === 'par') blocks = [{ ...blocks[0], inl: [...lab, { t: 'sp', st: plain() }, ...blocks[0].inl] }, ...blocks.slice(1)];
        else blocks = [{ type: 'par', inl: lab, noindent: true }, ...blocks];
        inner.hang = -margin;
        const body = this.blocks(blocks, inner);
        v.push(...(body.length ? body : []));
        return;
      }
      const body = this.blocks(blocks, inner);
      const label = this.hbox(this.hlist(labelInl || [], ctx.size));
      const lx = ctx.x + margin - em * 0.5 - label.w;
      const firstLine = body.find((x) => x.k === 'line');
      const labelOps = label.ops.map((o) => shift(o, lx, 0));
      if (firstLine) {
        firstLine.ops.push(...labelOps);
        firstLine.h = Math.max(firstLine.h, label.h);
        if (firstLine.display) {
          // An item that starts with a displayed equation: the label goes on its own line.
          body.unshift({ k: 'line', h: bskip * 0.7, d: bskip * 0.3, ops: labelOps, bskip });
          firstLine.ops = firstLine.ops.filter((o) => !labelOps.includes(o));
        }
      } else body.push({ k: 'line', h: bskip * 0.7, d: bskip * 0.3, ops: labelOps, bskip });
      v.push(...body);
    });
    v.push({ k: 'glue', h: nested ? em * 0.2 : em * 0.8 });
    return v;
  }

  verbatim(b, ctx) {
    const v = [];
    const [size, bskip] = this.sizes[ctx.size];
    const st = { fam: 'mono', b: false, i: false, sc: false, sz: null, col: null, ul: false };
    const cw = this.F.width('mono-regular', 'M', size) || size * 0.525;
    const per = Math.max(10, Math.floor(ctx.width / cw));
    v.push({ k: 'glue', h: size * 0.5 });
    for (const raw of b.text.replace(/\t/g, '        ').split(/\r?\n/)) {
      const chunks = raw.length ? raw.match(new RegExp(`.{1,${per}}`, 'g')) : [''];
      for (const c of chunks) {
        const box = this.textBox(c.replace(/ /g, ' '), st, ctx.size);
        v.push({ k: 'line', h: bskip * this.spread * 0.7, d: bskip * this.spread * 0.3, ops: box.ops.map((o) => shift(o, ctx.x, 0)), bskip: bskip * this.spread });
      }
    }
    v.push({ k: 'glue', h: size * 0.5 });
    return v;
  }

  group(b, ctx) {
    const v = [];
    const em = this.sizes[ctx.size][0];
    const inner = { ...ctx };
    if (b.indent) { inner.x = ctx.x + em * 2.5; inner.width = ctx.width - em * 5; inner.noindent = true; v.push({ k: 'glue', h: em * 0.6 }); }
    if (b.width) {
      const w = Math.min(ctx.width, (b.width.pt || 0) + (b.width.tw || 0) * ctx.width);
      if (w > 20) inner.width = w;
    }
    if (b.abstract) {
      const sz = ctx.size === 'normalsize' ? 'small' : ctx.size;
      v.push({ k: 'glue', h: em });
      v.push(...this.lines(this.hlist([{ t: 'text', s: 'Abstract', st: { ...plain(), b: true, sz } }]), { width: ctx.width, x: ctx.x, align: 'center', bskip: this.sizes[sz][1] }));
      v.push({ k: 'glue', h: em * 0.4 });
      Object.assign(inner, { x: ctx.x + em * 2.5, width: ctx.width - em * 5, size: sz });
    }
    if (b.float) v.push({ k: 'glue', h: em * 0.8 });
    if (b.framed) { inner.x += 6; inner.width -= 12; }
    const body = this.blocks(b.blocks, inner);
    if (b.framed && body.length) {
      const first = body.find((x) => x.k === 'line');
      if (first) first.frameStart = { x: ctx.x, w: ctx.width };
      const last = [...body].reverse().find((x) => x.k === 'line');
      if (last) last.frameEnd = true;
    }
    v.push(...body);
    if (b.indent || b.abstract) v.push({ k: 'glue', h: em * 0.6 });
    if (b.float) v.push({ k: 'glue', h: em * 0.8 });
    return v;
  }

  theorem(b, ctx) {
    const em = this.sizes[ctx.size][0];
    const v = [{ k: 'glue', h: em * 0.6 }];
    const head = [];
    if (b.type === 'proof') {
      head.push({ t: 'text', s: 'Proof', st: { ...plain(), i: true } });
      if (b.note) head.push({ t: 'sp', st: plain() }, { t: 'text', s: '(', st: { ...plain(), i: true } }, ...b.note.map((a) => (a.st ? { ...a, st: { ...a.st, i: true } } : a)), { t: 'text', s: ')', st: { ...plain(), i: true } });
      head.push({ t: 'text', s: '.', st: { ...plain(), i: true } });
    } else {
      const hs = b.style === 'remark' ? { ...plain(), i: true } : { ...plain(), b: true };
      head.push(...b.head.map((a) => (a.st ? { ...a, st: { ...a.st, ...hs } } : a)));
      if (b.num) head.push({ t: 'sp', st: hs }, { t: 'text', s: b.num, st: hs });
      if (b.note) head.push({ t: 'sp', st: plain() }, { t: 'text', s: '(', st: plain() }, ...b.note, { t: 'text', s: ')', st: plain() });
      head.push({ t: 'text', s: '.', st: hs });
    }
    let blocks = b.blocks.slice();
    const lead = [...head, { t: 'hspace', w: { pt: em * 0.5, tw: 0 }, st: plain(), br: true }];
    if (blocks[0] && blocks[0].type === 'par') blocks[0] = { ...blocks[0], inl: [...lead, ...blocks[0].inl], noindent: true };
    else blocks.unshift({ type: 'par', inl: head, noindent: true });
    if (b.type === 'proof') {
      const qed = [{ t: 'hfill', st: plain() }, { t: 'math', tex: '\\square', st: plain() }];
      const lastPar = [...blocks].reverse().find((x) => x.type === 'par');
      if (lastPar && blocks[blocks.length - 1] === lastPar) blocks[blocks.length - 1] = { ...lastPar, inl: [...lastPar.inl, { t: 'sp', st: plain() }, ...qed] };
      else blocks.push({ type: 'par', inl: qed, noindent: true });
    }
    v.push(...this.blocks(blocks, { ...ctx, noindent: false }));
    v.push({ k: 'glue', h: em * 0.6 });
    return v;
  }

  title(ctx) {
    const v = [];
    const { meta } = this.doc;
    const em = this.sizes.normalsize[0];
    v.push({ k: 'glue', h: em * 2, keep: true });
    const setSize = (inl, sz) => (inl || []).map((a) => (a.st ? { ...a, st: { ...a.st, sz: a.st.sz || sz } } : a));
    if (meta.title) v.push(...this.lines(this.hlist(setSize(meta.title, 'LARGE'), 'normalsize', ctx.width), { width: ctx.width, x: ctx.x, align: 'center', bskip: this.sizes.LARGE[1] }));
    else this.warn('\\maketitle has no \\title');
    v.push({ k: 'glue', h: em * 1.5 });
    if (meta.author) {
      // Authors split by \and sit side by side, each centred in its own column.
      const groups = [[]];
      for (const a of meta.author) { if (a.t === 'and') groups.push([]); else groups[groups.length - 1].push(a); }
      const cols = groups.filter((g) => g.some((a) => a.t !== 'sp'));
      const n = cols.length;
      const colW = ctx.width / Math.max(1, n);
      const laid = cols.map((g, k) => this.lines(this.hlist(setSize(g, 'large'), 'normalsize', colW), { width: colW - 6, x: ctx.x + k * colW + 3, align: 'center', bskip: this.sizes.large[1] }));
      const rows = Math.max(0, ...laid.map((l) => l.length));
      for (let r = 0; r < rows; r++) {
        const parts = laid.map((l) => l[r]).filter(Boolean);
        v.push({ k: 'line', h: Math.max(...parts.map((p) => p.h)), d: Math.max(...parts.map((p) => p.d)), ops: parts.flatMap((p) => p.ops), bskip: this.sizes.large[1], fns: parts.flatMap((p) => p.fns || []) });
      }
      v.push({ k: 'glue', h: em });
    }
    if (meta.date && meta.date.some((a) => a.t !== 'sp')) {
      v.push(...this.lines(this.hlist(setSize(meta.date, 'large'), 'normalsize', ctx.width), { width: ctx.width, x: ctx.x, align: 'center', bskip: this.sizes.large[1] }));
    }
    v.push({ k: 'glue', h: em * 1.5 });
    if (this.doc.settings.titlepage || ['report', 'book'].includes(this.doc.settings.cls)) v.push({ k: 'break' });
    return v;
  }

  toc(ctx) {
    const v = [];
    const h = { type: 'heading', level: ['report', 'book'].includes(this.doc.settings.cls) ? 0 : 1, inl: [{ t: 'text', s: 'Contents', st: plain() }], num: null, star: true, cls: this.doc.settings.cls };
    v.push(...this.heading(h, ctx));
    const em = this.sizes.normalsize[0];
    const bskip = this.sizes.normalsize[1] * this.spread;
    for (const e of this.doc.headings) {
      if (e.level > 2) continue;
      const indent = Math.max(0, e.level - 1) * em * 1.5 + (e.level === 0 ? 0 : 0);
      const top = e.level <= 1;
      if (top) v.push({ k: 'glue', h: em * 0.5 });
      const st = { ...plain(), b: top };
      const page = this.pageMap?.headings?.[e.id];
      const numW = e.level === 1 ? em * 1.5 : e.level === 2 ? em * 2.3 : em * 1.5;
      const inl = [...(e.num ? [{ t: 'text', s: e.num, st }, { t: 'hspace', w: { pt: Math.max(em * 0.5, numW - this.F.width(fontKey(st), e.num, em)), tw: 0 }, st, br: false }] : []),
        ...e.inl.map((a) => (a.st ? { ...a, st: { ...a.st, b: top } } : a)), { t: 'hfill', st, kind: top ? 'hfill' : 'dotfill' },
        { t: 'hspace', w: { pt: em * 0.5, tw: 0 }, st }, { t: 'text', s: page ? String(page) : '?', st }];
      v.push(...this.lines(this.hlist(inl, 'normalsize', ctx.width - indent), { width: ctx.width - indent, x: ctx.x + indent, align: 'left', bskip }));
    }
    v.push({ k: 'glue', h: em });
    return v;
  }

  /* ---- tables ---- */

  tableRows(b, ctxSize) {
    const { cols: specCols, rules: vrules } = b.spec;
    const [size, bskip0] = this.sizes[ctxSize];
    const bskip = bskip0 * this.spread;
    const pad = 6;
    const n = Math.max(specCols.length, ...b.rows.map((r) => r.cells.reduce((s, c) => s + c.span, 0)));
    const cols = Array.from({ length: n }, (_, i) => specCols[i] || { align: 'left' });
    if (n > specCols.length) this.warn('A table row has more cells than its column spec', b.line, `tab:${b.line}`);
    const xcols = cols.filter((c) => c.x);
    // Natural widths, fixed for p{} columns.
    const widths = cols.map((c) => (c.width ? (c.width.pt || 0) + (c.width.tw || 0) * this.page.tw : 0));
    const cellItems = b.rows.map((r) => r.cells.map((c) => this.hlist(c.inl, ctxSize)));
    b.rows.forEach((r, ri) => {
      let ci = 0;
      r.cells.forEach((c, k) => {
        if (c.span === 1 && ci < n && !cols[ci].width && !cols[ci].x) widths[ci] = Math.max(widths[ci], this.hbox(cellItems[ri][k]).w);
        ci += c.span;
      });
    });
    if (xcols.length) {
      const used = widths.reduce((s, w, i) => s + (cols[i].x ? 0 : w), 0) + n * 2 * pad;
      const share = Math.max(30, (this.page.tw - used) / xcols.length);
      cols.forEach((c, i) => { if (c.x) widths[i] = share; });
    }
    const vr = (i) => (vrules[i] || 0) * 0.4 + Math.max(0, (vrules[i] || 0) - 1) * 2;
    const xs = [];
    let x = 0;
    for (let i = 0; i < n; i++) {
      x += vr(i);
      xs.push(x);
      x += widths[i] + 2 * pad;
    }
    const total = x + vr(n);
    const rows = [];
    b.rows.forEach((r, ri) => {
      let ci = 0;
      const cells = [];
      let h = bskip * 0.7, d = bskip * 0.3;
      r.cells.forEach((c, k) => {
        if (ci >= n) return;
        const span = Math.min(c.span, n - ci);
        const spec = c.spec || cols[ci];
        const cx = xs[ci];
        const cw = xs[ci + span - 1] + widths[ci + span - 1] + 2 * pad - cx;
        const items = cellItems[ri][k];
        let laid;
        if (spec.width || spec.x) {
          laid = this.lines(items, { width: cw - 2 * pad, x: 0, align: spec.align === 'justify' ? 'left' : spec.align, bskip });
        } else {
          const box = this.hbox(items);
          const lead = spec.align === 'center' ? (cw - 2 * pad - box.w) / 2 : spec.align === 'right' ? cw - 2 * pad - box.w : 0;
          laid = [{ k: 'line', h: Math.max(box.h, bskip * 0.7), d: Math.max(box.d, bskip * 0.3), ops: box.ops.map((o) => shift(o, lead, 0)), fns: box.fns }];
        }
        // stack the cell's lines from its first baseline down
        let y = 0;
        const ops = [];
        laid.forEach((l, li) => {
          if (li) y -= Math.max(bskip, laid[li - 1].d + l.h + 1);
          for (const o of l.ops) ops.push(shift(o, cx + pad, y));
        });
        h = Math.max(h, laid[0]?.h || 0);
        d = Math.max(d, -y + (laid[laid.length - 1]?.d || 0));
        cells.push({ ops, x: cx, w: cw, fns: laid.flatMap((l) => l.fns || []) });
        ci += span;
      });
      const extra = r.after ? (r.after.pt || 0) : 0;
      rows.push({ h, d: d + extra, cells, rules: r.rules });
    });
    return { rows, total, xs, widths, vrules, n, pad, tail: b.tail || [] };
  }

  /** Rows of a table as lines, so a long table can run onto the next page. */
  table(b, ctx) {
    const t = this.tableRows(b, ctx.size);
    const align = b.align || ctx.align || 'left';
    const x0 = ctx.x + (align === 'center' ? Math.max(0, (ctx.width - t.total) / 2) : align === 'right' ? Math.max(0, ctx.width - t.total) : 0);
    const v = [{ k: 'glue', h: 4 }];
    const ruleLines = (rules) => {
      const out = [];
      for (const r of rules) {
        if (r.space) { out.push({ k: 'glue', h: r.space }); continue; }
        const from = r.from != null ? t.xs[r.from] ?? 0 : 0;
        const to = r.to != null ? (t.xs[r.to] ?? 0) + (t.widths[r.to] ?? 0) + 2 * t.pad : t.total;
        const booktabs = r.w !== 0.4;
        if (booktabs) out.push({ k: 'glue', h: 1.5 });
        out.push({ k: 'line', h: r.w, d: 0, ops: [{ op: 'rect', x: x0 + from, y: 0, w: to - from, h: r.w, color: null }], bskip: 0, rule: true });
        if (booktabs) out.push({ k: 'glue', h: 2 });
      }
      return out;
    };
    t.rows.forEach((r) => {
      v.push(...ruleLines(r.rules));
      const ops = [];
      for (const c of r.cells) for (const o of c.ops) ops.push(shift(o, x0, 0));
      // vertical rules run the full height of the row
      let vx = 0;
      for (let i = 0; i <= t.n; i++) {
        const count = t.vrules[i] || 0;
        const at = i < t.n ? t.xs[i] - (count ? count * 0.4 + (count - 1) * 2 : 0) : t.total - (count ? count * 0.4 + (count - 1) * 2 : 0);
        for (let k = 0; k < count; k++) ops.push({ op: 'rect', x: x0 + at + k * 2.4, y: -r.d, w: 0.4, h: r.h + r.d, color: null });
        vx = at;
      }
      void vx;
      v.push({ k: 'line', h: r.h, d: r.d, ops, bskip: 0, fns: r.cells.flatMap((c) => c.fns || []), tableRow: true });
    });
    v.push(...ruleLines(t.tail));
    v.push({ k: 'glue', h: 4 });
    return v;
  }

  /** A table that sits inside a paragraph: one box. */
  inlineTable(b, ctxSize) {
    const t = this.tableRows(b, ctxSize);
    const ops = [];
    let y = 0;
    let top = 0;
    const lines = [];
    const rulesAt = (rules) => { for (const r of rules) { if (r.space) { y -= r.space; continue; } lines.push({ y, w: r.w }); y -= r.w; } };
    t.rows.forEach((r, k) => {
      rulesAt(r.rules);
      if (k === 0) top = -y;
      y -= r.h;
      for (const c of r.cells) for (const o of c.ops) ops.push(shift(o, 0, y));
      y -= r.d;
    });
    rulesAt(t.tail);
    for (const l of lines) ops.push({ op: 'rect', x: 0, y: l.y - l.w, w: t.total, h: l.w, color: null });
    const height = -y;
    // centre on the math axis, like LaTeX
    const lift = height / 2 + this.sizes[ctxSize][0] * 0.25;
    void top;
    return { w: t.total, h: lift, d: height - lift, ops: ops.map((o) => shift(o, 0, lift)) };
  }

  /* ---- pages ---- */

  pages(vlist) {
    const P = this.page;
    const pages = [];
    let page = null;
    let y = 0; // baseline of the last item, measured down from the top of the text block
    let prevD = 0;
    let pending = 0; // glue waiting to be placed
    let fnH = 0;
    const fnSize = { normalsize: 'footnotesize' }.normalsize;
    const [fnFont, fnSkip] = this.sizes[fnSize];
    const newPage = () => {
      page = { ops: [], fns: [], style: this.doc.settings.pagestyle, frames: [] };
      pages.push(page);
      y = 0; prevD = 0; pending = 0; fnH = 0;
    };
    newPage();
    const footLines = (fn) => {
      const inl = [{ t: 'text', s: fn.num, st: { ...plain(), sz: 'scriptsize', rise: 0.35 } }, { t: 'hspace', w: { pt: 2, tw: 0 }, st: plain(), br: false }, ...fn.inl.map((a) => (a.st ? { ...a, st: { ...a.st, sz: a.st.sz || fnSize } } : a))];
      return this.lines(this.hlist(inl, fnSize, P.tw), { width: P.tw, x: 0, indent: this.parindent * 0.8, align: 'justify', bskip: fnSkip });
    };
    const fnHeight = (ls) => ls.reduce((s, l, k) => s + (k ? Math.max(fnSkip, l.h + ls[k - 1].d) : l.h) , 0) + (ls[ls.length - 1]?.d || 0);
    const place = (it, base) => {
      for (const o of it.ops) page.ops.push(shift(o, P.l, P.ph - P.t - base));
    };
    let frame = null;
    for (let i = 0; i < vlist.length; i++) {
      const it = vlist[i];
      if (it.k === 'glue') {
        if (it.fill) { pending += P.th; continue; }
        if (page.ops.length || it.keep || y > 0) pending += it.h;
        continue;
      }
      if (it.k === 'break') {
        if (it.soft && !page.ops.length && y === 0) continue;
        if (page.ops.length || y > 0) newPage();
        continue;
      }
      if (it.k === 'style') { page.style = it.style; continue; }
      if (it.k === 'anchor') {
        // where the next line lands
        const nextLine = vlist.slice(i + 1).find((x) => x.k === 'line');
        const lands = nextLine && y > 0 && y + pending + Math.max(nextLine.bskip || 0, prevD + nextLine.h) + nextLine.d > P.th - fnH ? pages.length + 1 : pages.length;
        if (it.heading != null) this.headingPages[it.heading] = lands;
        for (const key of it.labels || []) this.labelPages[key] = lands;
        continue;
      }
      // a line
      const fl = (it.fns || []).map(footLines);
      const addFn = fl.reduce((s, ls) => s + fnHeight(ls) + 2, 0) + (fl.length && !page.fns.length ? 12 : 0);
      const advance = (first) => (first ? Math.max(it.h, it.bskip ? it.bskip * 0.83 : it.h) : pending + (it.bskip ? Math.max(it.bskip, prevD + it.h + 1) : prevD + it.h));
      let base = y + advance(y === 0 && !page.ops.length);
      // Keep headings with what follows them.
      let need = base + it.d;
      if (it.keep) {
        let j = i + 1;
        let extra = 0;
        while (j < vlist.length && vlist[j].k !== 'line' && vlist[j].k !== 'break') { if (vlist[j].k === 'glue') extra += vlist[j].h || 0; j++; }
        const nx = vlist[j];
        if (nx && nx.k === 'line' && !nx.keep) need = base + it.d + extra + Math.max(nx.bskip || 0, it.d + nx.h) + nx.d;
      }
      if (need + addFn + fnH > P.th + 0.5 && (page.ops.length || y > 0)) {
        newPage();
        base = advance(true);
      }
      if (it.frameStart) frame = { top: base - it.h - 4, x: it.frameStart.x, w: it.frameStart.w, page };
      place(it, base);
      for (const key of it.anchors || []) this.labelPages[key] = pages.length;
      for (const ls of fl) {
        page.fns.push(ls);
      }
      fnH += addFn;
      if (it.frameEnd && frame) {
        const pg = frame.page === page ? frame : { top: 0, x: frame.x, w: frame.w };
        page.frames.push({ x: P.l + pg.x, y: P.ph - P.t - (base + it.d + 4), w: pg.w, h: base + it.d + 4 - pg.top });
        frame = null;
      }
      y = base; prevD = it.d; pending = 0;
    }
    // footnotes, frames and page numbers
    pages.forEach((pg, k) => {
      if (pg.fns.length) {
        const all = pg.fns.flat();
        const h = fnHeight(all);
        let fy = P.th - h; // top of the footnote block, from the top of the text area
        pg.ops.push({ op: 'rect', x: P.l, y: P.ph - P.t - (fy - fnFont * 0.8), w: Math.min(144, P.tw * 0.4), h: 0.4, color: null });
        let base = fy + (all[0]?.h || 0);
        all.forEach((l, li) => {
          if (li) base += Math.max(fnSkip, all[li - 1].d + l.h + 1);
          for (const o of l.ops) pg.ops.push(shift(o, P.l, P.ph - P.t - base));
        });
      }
      for (const f of pg.frames) pg.ops.push({ op: 'frame', x: f.x, y: f.y, w: f.w, h: f.h, lw: 0.4 });
      if (pg.style !== 'empty' && pg.style !== 'myheadings') {
        const s = String(k + 1);
        const [size] = this.sizes.normalsize;
        const w = this.F.width('serif-regular', s, size);
        pg.ops.push({ op: 'text', x: P.l + (P.tw - w) / 2, y: Math.max(18, P.ph - P.t - P.th - 30), s, font: 'serif-regular', size, color: null });
      }
    });
    return pages;
  }

  run() {
    const ctx = { x: 0, width: this.page.tw, size: 'normalsize', align: null, noindent: false };
    const v = this.blocks(this.doc.blocks, ctx);
    const pages = this.pages(v);
    if (this.missingChars.size) {
      this.warn(`These characters aren't in the built-in fonts and print as ?: ${[...this.missingChars].slice(0, 20).join(' ')}`, 0);
    }
    return { pages, page: this.page, headingPages: this.headingPages, labelPages: this.labelPages };
  }
}

/** One link area per run of a link on a line, not one per word. */
function mergeLinks(ops) {
  let prev = null;
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    if (o.op !== 'link') continue;
    if (prev && prev.url === o.url && o.x - (prev.x + prev.w) < 12) {
      const right = Math.max(prev.x + prev.w, o.x + o.w);
      const bottom = Math.min(prev.y, o.y), top = Math.max(prev.y + prev.h, o.y + o.h);
      Object.assign(prev, { w: right - prev.x, y: bottom, h: top - bottom });
      ops.splice(i--, 1);
    } else prev = o;
  }
}

function plain() { return { fam: 'serif', b: false, i: false, sc: false, sz: null, col: null, ul: false }; }

/** Moves a drawing op by dx, dy. */
export function shift(o, dx, dy) {
  return { ...o, x: o.x + dx, y: o.y + dy };
}
