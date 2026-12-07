// Math through MathJax: TeX in, SVG out, read back as outlines so it can be drawn straight
// into a PDF as vector shapes. No fonts to embed, and it prints as sharp as LaTeX's own.
//
// Everything here is in MathJax units: 1000 to the em, y pointing down, baseline at y = 0.
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';

let jax = null;
let lastErrors = [];

function setup() {
  if (jax) return jax;
  const adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  // Packages that load more code at run time can't work offline, and aren't needed: every
  // package is already here.
  const packages = AllPackages.filter((p) => !['autoload', 'require', 'colorv2', 'setoptions', 'noundefined'].includes(p));
  const make = (pk) => {
    const tex = new TeX({ packages: pk, formatError: (input, err) => { lastErrors.push(err.message); return input.formatError(err); } });
    return { tex, doc: mathjax.document('', { InputJax: tex, OutputJax: new SVG({ fontCache: 'none' }) }) };
  };
  // The first stops at an unknown command so it can be reported; the second then draws the
  // formula anyway, with the unknown command's name in red where it was.
  const strict = make(packages);
  const lenient = make([...packages, 'noundefined']);
  jax = { adaptor, strict, lenient };
  return jax;
}

const cache = new Map();

/**
 * Typesets one formula. Returns { w, h, d, prims, error, rows } in MathJax units, where h is
 * the height above the baseline, d the depth below it, prims the shapes to draw, and rows the
 * baselines of the rows of a top-level aligned table (for equation numbers).
 */
export function typesetMath(tex, display = false) {
  const key = `${display ? 'D' : 'I'}${tex}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const { adaptor, strict, lenient } = setup();
  lastErrors = [];
  const opts = { display, em: 16, ex: 8, containerWidth: 80 * 16 };
  let node;
  try {
    node = strict.doc.convert(tex, opts);
    if (lastErrors.some((m) => /^Undefined control sequence/.test(m))) {
      const keep = lastErrors;
      lastErrors = [];
      node = lenient.doc.convert(tex, opts);
      lastErrors = [...keep, ...lastErrors];
    }
    // A broken formula shows its source in an error box. Keep that box short: an unclosed
    // brace can take the rest of the document with it.
    if (lastErrors.length && !lastErrors.every((m) => /^Undefined control sequence/.test(m)) && tex.length > 60) {
      const keep = lastErrors;
      node = lenient.doc.convert(`${tex.slice(0, 60)}{`, opts);
      lastErrors = keep;
    }
  } catch (e) {
    lastErrors.push(e.message || String(e));
    node = lenient.doc.convert(`\\text{${tex.slice(0, 60).replace(/[\\{}$&#^_%~]/g, '')}}`, opts);
  }
  const svg = findSvg(adaptor, node);
  const out = readSvg(adaptor, svg);
  out.error = lastErrors.length ? [...new Set(lastErrors)].join('; ') : findError(adaptor, svg);
  out.svg = adaptor.outerHTML(svg);
  if (cache.size > 4000) cache.clear();
  cache.set(key, out);
  return out;
}

function findSvg(adaptor, node) {
  if (adaptor.kind(node) === 'svg') return node;
  for (const c of adaptor.childNodes(node) || []) {
    if (adaptor.kind(c) === '#text') continue;
    const f = findSvg(adaptor, c);
    if (f) return f;
  }
  return null;
}

function findError(adaptor, node) {
  if (!node || adaptor.kind(node) === '#text') return null;
  if (adaptor.getAttribute(node, 'data-mml-node') === 'merror') {
    return adaptor.getAttribute(node, 'data-mjx-error') || 'This formula has an error';
  }
  for (const c of adaptor.childNodes(node) || []) {
    const e = findError(adaptor, c);
    if (e) return e;
  }
  return null;
}

/* ---- reading the SVG ---- */

const ID = [1, 0, 0, 1, 0, 0];
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

function parseTransform(s) {
  let m = ID;
  if (!s) return m;
  const re = /(translate|scale|matrix|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let r;
  while ((r = re.exec(s))) {
    const v = r[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let t = ID;
    switch (r[1]) {
      case 'translate': t = [1, 0, 0, 1, v[0] || 0, v[1] || 0]; break;
      case 'scale': t = [v[0], 0, 0, v[1] ?? v[0], 0, 0]; break;
      case 'matrix': if (v.length === 6) t = v; break;
      case 'rotate': {
        const a = ((v[0] || 0) * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
        t = [c, sn, -sn, c, 0, 0];
        if (v.length === 3) t = mul(mul([1, 0, 0, 1, v[1], v[2]], t), [1, 0, 0, 1, -v[1], -v[2]]);
        break;
      }
      case 'skewX': t = [1, 0, Math.tan(((v[0] || 0) * Math.PI) / 180), 1, 0, 0]; break;
      case 'skewY': t = [1, Math.tan(((v[0] || 0) * Math.PI) / 180), 0, 1, 0, 0]; break;
      default: break;
    }
    m = mul(m, t);
  }
  return m;
}

const NAMED = { red: [1, 0, 0], blue: [0, 0, 1], green: [0, 0.5, 0], black: [0, 0, 0], white: [1, 1, 1], gray: [0.5, 0.5, 0.5], grey: [0.5, 0.5, 0.5],
  orange: [1, 0.65, 0], purple: [0.5, 0, 0.5], yellow: [1, 1, 0], cyan: [0, 1, 1], magenta: [1, 0, 1], brown: [0.65, 0.16, 0.16], pink: [1, 0.75, 0.8],
  teal: [0, 0.5, 0.5], violet: [0.93, 0.51, 0.93], lime: [0, 1, 0], olive: [0.5, 0.5, 0], navy: [0, 0, 0.5], maroon: [0.5, 0, 0], darkgray: [0.66, 0.66, 0.66], lightgray: [0.83, 0.83, 0.83] };

/** CSS colour to [r, g, b] in 0..1, null for currentColor / none, undefined when absent. */
function parseCssColor(s) {
  if (s == null) return undefined;
  s = String(s).trim();
  if (s === 'currentColor' || s === 'inherit') return undefined;
  if (s === 'none' || s === 'transparent') return null;
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return [...m[1]].map((c) => parseInt(c + c, 16) / 255);
  m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) { const n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255); }
  m = /^rgba?\(([^)]*)\)$/i.exec(s);
  if (m) {
    const v = m[1].split(/[\s,/]+/).filter(Boolean).slice(0, 3).map((x) => (x.endsWith('%') ? parseFloat(x) * 2.55 : parseFloat(x)) / 255);
    if (v.length === 3 && v.every(Number.isFinite)) return v;
  }
  return NAMED[s.toLowerCase()];
}

function readSvg(adaptor, svg) {
  const vb = (adaptor.getAttribute(svg, 'viewBox') || '0 0 0 0').split(/[\s,]+/).map(Number);
  const prims = [];
  const rows = [];
  let inError = false;
  const walk = (node, m, fill, stroke, strokeWidth, inTable) => {
    const kind = adaptor.kind(node);
    if (kind === '#text' || kind === '#comment') return;
    const attr = (n) => adaptor.getAttribute(node, n);
    let mm = mul(m, parseTransform(attr('transform')));
    const f = parseCssColor(attr('fill'));
    const s = parseCssColor(attr('stroke'));
    const nf = f === undefined ? fill : f;
    const ns = s === undefined ? stroke : s;
    const sw = attr('stroke-width') != null ? Number(attr('stroke-width')) : strokeWidth;
    const mml = attr('data-mml-node');
    switch (kind) {
      case 'svg': {
        if (node !== svg) {
          const x = Number(attr('x')) || 0, y = Number(attr('y')) || 0;
          mm = mul(mm, [1, 0, 0, 1, x, y]);
        }
        break;
      }
      case 'path': {
        const d = attr('d');
        if (d && d.trim()) prims.push({ k: 'path', d, m: mm, fill: nf, stroke: f === null || nf === null ? ns : null, sw });
        return;
      }
      case 'rect': {
        // MathJax colours error boxes with a stylesheet; give them the same pale yellow.
        if (attr('data-background') === 'true' && inError) {
          const x = Number(attr('x')) || 0, y = Number(attr('y')) || 0, w = Number(attr('width')) || 0, h = Number(attr('height')) || 0;
          prims.push({ k: 'rect', x, y, w, h, m: mm, fill: [1, 0.96, 0.75], stroke: null, sw: 0 });
          return;
        }
        if (attr('data-background') === 'true') return;
        const x = Number(attr('x')) || 0, y = Number(attr('y')) || 0, w = Number(attr('width')) || 0, h = Number(attr('height')) || 0;
        if (w > 0 && h > 0) prims.push({ k: 'rect', x, y, w, h, m: mm, fill: nf, stroke: nf === null ? ns : null, sw: sw || 0 });
        return;
      }
      case 'line': {
        prims.push({ k: 'line', x1: Number(attr('x1')) || 0, y1: Number(attr('y1')) || 0, x2: Number(attr('x2')) || 0, y2: Number(attr('y2')) || 0, m: mm, stroke: ns || nf || [0, 0, 0], sw: sw || 0 });
        return;
      }
      case 'polygon': case 'polyline': {
        const pts = (attr('points') || '').split(/[\s,]+/).filter(Boolean).map(Number);
        if (pts.length >= 4) {
          let d = `M${pts[0]} ${pts[1]}`;
          for (let i = 2; i + 1 < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`;
          if (kind === 'polygon') d += 'Z';
          prims.push({ k: 'path', d, m: mm, fill: kind === 'polygon' ? nf : null, stroke: kind === 'polyline' || nf === null ? (ns || [0, 0, 0]) : null, sw });
        }
        return;
      }
      case 'ellipse': case 'circle': {
        const cx = Number(attr('cx')) || 0, cy = Number(attr('cy')) || 0;
        const rx = Number(attr(kind === 'circle' ? 'r' : 'rx')) || 0, ry = Number(attr(kind === 'circle' ? 'r' : 'ry')) || 0;
        const k = 0.5523;
        const d = `M${cx + rx} ${cy}C${cx + rx} ${cy + ry * k} ${cx + rx * k} ${cy + ry} ${cx} ${cy + ry}C${cx - rx * k} ${cy + ry} ${cx - rx} ${cy + ry * k} ${cx - rx} ${cy}`
          + `C${cx - rx} ${cy - ry * k} ${cx - rx * k} ${cy - ry} ${cx} ${cy - ry}C${cx + rx * k} ${cy - ry} ${cx + rx} ${cy - ry * k} ${cx + rx} ${cy}Z`;
        prims.push({ k: 'path', d, m: mm, fill: nf, stroke: nf === null ? ns : null, sw });
        return;
      }
      case 'text': {
        let str = '';
        for (const c of adaptor.childNodes(node) || []) if (adaptor.kind(c) === '#text') str += adaptor.value(c);
        const size = parseFloat(attr('font-size')) || 1000;
        prims.push({ k: 'text', str, m: mm, size, fill: nf, bold: /bold/.test(attr('font-weight') || ''), italic: /italic/.test(attr('font-style') || ''), family: attr('font-family') || '' });
        return;
      }
      default: break;
    }
    // Row baselines of the outermost table, for equation numbers on align and friends.
    if (mml === 'mtr' || mml === 'mlabeledtr') { if (!inTable) rows.push(mm[5]); inTable = true; }
    const wasError = inError;
    if (mml === 'merror') inError = true;
    const kidsFill = mml === 'merror' ? [0.75, 0, 0] : nf;
    for (const c of adaptor.childNodes(node) || []) walk(c, mm, kidsFill, ns, sw, inTable || mml === 'mtd');
    inError = wasError;
  };
  // 'cur' is the colour of the surrounding text, filled in when the formula is drawn.
  walk(svg, ID, 'cur', null, 0, false);
  // viewBox is "minX minY width height": height above the baseline is -minY.
  const [minX, minY, w, hgt] = vb;
  return { w, h: -minY, d: hgt + minY, x0: minX, prims, rows };
}

/* ---- path data ---- */

/**
 * Parses SVG path data into absolute segments: ['M', x, y], ['L', x, y], ['C', x1, y1, x2, y2, x, y], ['Z'].
 * Quadratic curves become cubics, since PDF has only cubics.
 */
export function pathSegments(d) {
  const toks = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  const out = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0, prevQ = false, prevC = false;
  const num = () => Number(toks[i++]);
  const isNum = () => i < toks.length && !/[a-zA-Z]/.test(toks[i]);
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    switch (C) {
      case 'M': { x = ox + num(); y = oy + num(); sx = x; sy = y; out.push(['M', x, y]); cmd = rel ? 'l' : 'L'; prevQ = prevC = false; break; }
      case 'L': { x = ox + num(); y = oy + num(); out.push(['L', x, y]); prevQ = prevC = false; break; }
      case 'H': { x = (rel ? x : 0) + num(); out.push(['L', x, y]); prevQ = prevC = false; break; }
      case 'V': { y = (rel ? y : 0) + num(); out.push(['L', x, y]); prevQ = prevC = false; break; }
      case 'C': {
        const x1 = ox + num(), y1 = oy + num(), x2 = ox + num(), y2 = oy + num(), x3 = ox + num(), y3 = oy + num();
        out.push(['C', x1, y1, x2, y2, x3, y3]); cx = x2; cy = y2; x = x3; y = y3; prevC = true; prevQ = false; break;
      }
      case 'S': {
        const x1 = prevC ? 2 * x - cx : x, y1 = prevC ? 2 * y - cy : y;
        const x2 = ox + num(), y2 = oy + num(), x3 = ox + num(), y3 = oy + num();
        out.push(['C', x1, y1, x2, y2, x3, y3]); cx = x2; cy = y2; x = x3; y = y3; prevC = true; prevQ = false; break;
      }
      case 'Q': {
        const qx = ox + num(), qy = oy + num(), x3 = ox + num(), y3 = oy + num();
        out.push(['C', x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x3 + (2 / 3) * (qx - x3), y3 + (2 / 3) * (qy - y3), x3, y3]);
        cx = qx; cy = qy; x = x3; y = y3; prevQ = true; prevC = false; break;
      }
      case 'T': {
        const qx = prevQ ? 2 * x - cx : x, qy = prevQ ? 2 * y - cy : y;
        const x3 = ox + num(), y3 = oy + num();
        out.push(['C', x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x3 + (2 / 3) * (qx - x3), y3 + (2 / 3) * (qy - y3), x3, y3]);
        cx = qx; cy = qy; x = x3; y = y3; prevQ = true; prevC = false; break;
      }
      case 'A': {
        // Arcs don't appear in MathJax glyphs; draw a straight line so nothing breaks.
        num(); num(); num(); num(); num();
        x = ox + num(); y = oy + num(); out.push(['L', x, y]); prevQ = prevC = false; break;
      }
      case 'Z': { out.push(['Z']); x = sx; y = sy; prevQ = prevC = false; if (isNum()) cmd = rel ? 'l' : 'L'; else cmd = ''; break; }
      default: i++; break;
    }
    if (!cmd) continue;
  }
  return out;
}

export { mul as mulMatrix };
