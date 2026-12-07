// Takes lines of text out of a page's content stream. Edit PDF uses it when a line of the
// page's own text is changed: the old words are removed from the file, not just hidden under
// a white box, so they no longer turn up when the text is searched, selected or copied.
//
// Only text-showing operators whose starting point falls inside one of the given boxes are
// dropped. Anything this code is not sure about leaves the stream exactly as it was.
import { PDFName, PDFArray, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib';

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));
const mul = (a, b) => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const ID = [1, 0, 0, 1, 0, 0];

/**
 * Splits a content stream (as a latin1 string) into operators, each with its operands and
 * the span of source it covers. Returns null on anything it can't read.
 */
function* operators(s) {
  let i = 0, start = -1;
  const n = s.length;
  let operands = [];
  const skipWs = () => {
    while (i < n) {
      const c = s.charCodeAt(i);
      if (WS.has(c)) i++;
      else if (c === 37) { while (i < n && s[i] !== '\n' && s[i] !== '\r') i++; } // comment
      else break;
    }
  };
  const readString = () => {
    let depth = 0;
    for (; i < n; i++) {
      const c = s[i];
      if (c === '\\') { i++; continue; }
      if (c === '(') depth++;
      else if (c === ')' && --depth === 0) { i++; return true; }
    }
    return false;
  };
  const value = () => {
    skipWs();
    const c = s[i];
    if (c === '(') { if (!readString()) throw new Error('string'); return { str: true }; }
    if (c === '<' && s[i + 1] === '<') {
      i += 2; const d = [];
      for (;;) { skipWs(); if (s[i] === '>' && s[i + 1] === '>') { i += 2; return { dict: d }; } if (i >= n) throw new Error('dict'); d.push(value()); }
    }
    if (c === '<') { const j = s.indexOf('>', i); if (j < 0) throw new Error('hex'); i = j + 1; return { str: true }; }
    if (c === '[') {
      i++; const a = [];
      for (;;) { skipWs(); if (s[i] === ']') { i++; return { arr: a }; } if (i >= n) throw new Error('array'); a.push(value()); }
    }
    if (c === '/') { const j0 = ++i; while (i < n && !WS.has(s.charCodeAt(i)) && !DELIM.has(s.charCodeAt(i))) i++; return { name: s.slice(j0, i) }; }
    const j0 = i;
    while (i < n && !WS.has(s.charCodeAt(i)) && !DELIM.has(s.charCodeAt(i))) i++;
    if (i === j0) throw new Error(`unexpected ${JSON.stringify(c)}`);
    const word = s.slice(j0, i);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return { num: Number(word) };
    return { op: word };
  };
  for (;;) {
    skipWs();
    if (i >= n) return;
    if (start < 0) start = i;
    const v = value();
    if (!v.op) { operands.push(v); continue; }
    if (v.op === 'true' || v.op === 'false' || v.op === 'null') { operands.push(v); continue; }
    if (v.op === 'BI') {
      // Inline image: skip its dictionary and binary data up to EI.
      const id = s.indexOf('ID', i);
      if (id < 0) throw new Error('inline image');
      const m = /\sEI(?=[\s]|$)/g; m.lastIndex = id + 3;
      const end = m.exec(s);
      if (!end) throw new Error('inline image');
      i = end.index + 3;
      yield { op: 'BI', operands: [], from: start, to: i };
    } else {
      yield { op: v.op, operands, from: start, to: i };
    }
    operands = []; start = -1;
  }
}

/**
 * Removes the text drawn inside `boxes` (page user-space rectangles {x0, y0, x1, y1}) from
 * one content stream. Returns the new stream text, or null when nothing changed or the
 * stream could not be read.
 */
export function eraseTextInStream(src, boxes) {
  let ops;
  try { ops = [...operators(src)]; } catch { return null; }
  let ctm = ID.slice();
  const stack = [];
  let tm = ID.slice(), tlm = ID.slice(), tl = 0, rise = 0, size = 1;
  const num = (o, k) => o.operands[k]?.num ?? 0;
  const inside = (x, y) => boxes.some((b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1);
  // Each show operator, and the operators that move the text position, in order.
  const events = [];
  const nextLine = () => { tlm = mul([1, 0, 0, 1, 0, -tl], tlm); tm = tlm.slice(); };
  for (const o of ops) {
    switch (o.op) {
      case 'q': stack.push(ctm.slice()); break;
      case 'Q': ctm = stack.pop() || ID.slice(); break;
      case 'cm': ctm = mul([0, 1, 2, 3, 4, 5].map((k) => num(o, k)), ctm); break;
      case 'BT': tm = ID.slice(); tlm = ID.slice(); events.push({ pos: true }); break;
      case 'ET': events.push({ pos: true }); break;
      case 'Tf': size = num(o, 1); break;
      case 'TL': tl = num(o, 0); break;
      case 'Ts': rise = num(o, 0); break;
      case 'Td': tlm = mul([1, 0, 0, 1, num(o, 0), num(o, 1)], tlm); tm = tlm.slice(); events.push({ pos: true }); break;
      case 'TD': tl = -num(o, 1); tlm = mul([1, 0, 0, 1, num(o, 0), num(o, 1)], tlm); tm = tlm.slice(); events.push({ pos: true }); break;
      case 'Tm': tlm = [0, 1, 2, 3, 4, 5].map((k) => num(o, k)); tm = tlm.slice(); events.push({ pos: true }); break;
      case 'T*': nextLine(); events.push({ pos: true }); break;
      case "'": case '"': case 'Tj': case 'TJ': {
        if (o.op === "'" || o.op === '"') { nextLine(); events.push({ pos: true }); }
        const m = mul(tm, ctm);
        // A point a little above the baseline, so a box drawn from the line's top edge to just
        // below its baseline always holds it.
        const [x, y] = apply(m, 0, rise + size * 0.3);
        events.push({ show: o, drop: inside(x, y) });
        break;
      }
      default: break;
    }
  }
  // A kept show operator straight after a dropped one (with nothing moving the text position
  // in between) would slide into the gap, so in that case keep the earlier one too.
  let keepAfter = false;
  for (let k = events.length - 1; k >= 0; k--) {
    const e = events[k];
    if (e.pos) { keepAfter = false; continue; }
    if (!e.drop) keepAfter = true;
    else if (keepAfter) e.drop = false;
  }
  const cut = events.filter((e) => e.show && e.drop).map((e) => e.show);
  if (!cut.length) return null;
  let out = '', at = 0;
  for (const o of cut) { out += src.slice(at, o.from); at = o.to; }
  return out + src.slice(at);
}

const latin1 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return s; };

/** Removes text inside `boxes` from a pdf-lib page. Returns true if the page changed. */
export function eraseTextOnPage(doc, page, boxes) {
  if (!boxes.length) return false;
  const ctx = doc.context;
  const contents = page.node.get(PDFName.of('Contents'));
  const target = ctx.lookup(contents);
  const refs = target instanceof PDFArray ? target.asArray() : [contents];
  const parts = [];
  for (const ref of refs) {
    const stream = ctx.lookup(ref);
    if (!(stream instanceof PDFRawStream)) return false;
    try { parts.push(latin1(decodePDFRawStream(stream).decode())); } catch { return false; }
  }
  // Separate streams of one page are read as one, with whitespace between.
  const edited = eraseTextInStream(parts.join('\n'), boxes);
  if (edited == null) return false;
  const bytes = Uint8Array.from(edited, (c) => c.charCodeAt(0));
  page.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(bytes)));
  return true;
}
