// Turns the text lines of a PDF page into spreadsheet rows, for PDF to Excel.
//
// Most tables people convert have ruled cells: spreadsheets printed to PDF, reports, bank
// statements. When they do, the rules decide everything: a cell is whatever sits between two
// vertical lines, and a row is whatever sits between two horizontal ones, however tightly the
// figures are packed and however many lines a cell wraps onto. Without rules, cells are cut at
// wide gaps, and at narrower gaps that line up down the page like a column would.
import { pdfjs } from './pdf.js';
import { cleanText, readingOrder, gapBetween } from './textorder.js';

const { OPS, Util } = pdfjs;

const STROKES = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
const FILLS = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
// A filled box this thin is a rule drawn as a rectangle (Word, Excel and Chrome all do that).
const THIN = 2.5;

/**
 * Straight horizontal and vertical lines on a page, in the same coordinates pdf.js gives
 * text items (PDF user space, y going up): { v: [{ x, y0, y1 }], h: [{ y, x0, x1 }] }.
 * Stroked rectangles give their four sides.
 */
export async function readRules(page) {
  const list = await page.getOperatorList();
  const v = [], h = [];
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const pt = (x, y) => { const p = [x, y]; Util.applyTransform(p, m); return p; };
  const add = ([x1, y1], [x2, y2]) => {
    if (Math.abs(x1 - x2) < 0.8 && Math.abs(y1 - y2) > 2) v.push({ x: (x1 + x2) / 2, y0: Math.min(y1, y2), y1: Math.max(y1, y2) });
    else if (Math.abs(y1 - y2) < 0.8 && Math.abs(x1 - x2) > 2) h.push({ y: (y1 + y2) / 2, x0: Math.min(x1, x2), x1: Math.max(x1, x2) });
  };
  for (let k = 0; k < list.fnArray.length; k++) {
    const fn = list.fnArray[k], a = list.argsArray[k];
    if (fn === OPS.save) { stack.push(m); continue; }
    if (fn === OPS.restore) { m = stack.pop() || m; continue; }
    if (fn === OPS.transform) { m = Util.transform(m, a); continue; }
    if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (a?.[0]) m = Util.transform(m, a[0]); continue; }
    if (fn === OPS.paintFormXObjectEnd) { m = stack.pop() || m; continue; }
    if (fn !== OPS.constructPath) continue;
    const [op, data] = a;
    const stroke = STROKES.has(op), fill = FILLS.has(op);
    const path = data?.[0];
    if ((!stroke && !fill) || !path) continue;
    // Walk the path into subpaths of points.
    const subs = [];
    let cur = null;
    for (let i = 0; i < path.length;) {
      const o = path[i++];
      if (o === 0) { cur = { pts: [pt(path[i], path[i + 1])], closed: false, curved: false }; subs.push(cur); i += 2; }
      else if (o === 1) { cur?.pts.push(pt(path[i], path[i + 1])); i += 2; }
      else if (o === 2) { if (cur) { cur.curved = true; cur.pts.push(pt(path[i + 4], path[i + 5])); } i += 6; }
      else if (o === 3) { if (cur) { cur.curved = true; cur.pts.push(pt(path[i + 2], path[i + 3])); } i += 4; }
      else if (o === 4) { if (cur) cur.closed = true; }
      else break;
    }
    for (const s of subs) {
      if (s.curved || s.pts.length < 2) continue;
      const xs = s.pts.map((p) => p[0]), ys = s.pts.map((p) => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      if (fill && !stroke) {
        // Only thin filled boxes count: a shaded row is a background, not a rule.
        if (x1 - x0 <= THIN && y1 - y0 > 2) v.push({ x: (x0 + x1) / 2, y0, y1 });
        else if (y1 - y0 <= THIN && x1 - x0 > 2) h.push({ y: (y0 + y1) / 2, x0, x1 });
        continue;
      }
      const pts = s.closed || s.pts.length > 2 ? [...s.pts, s.pts[0]] : s.pts;
      for (let i = 1; i < pts.length; i++) add(pts[i - 1], pts[i]);
    }
  }
  return { v: mergeRules(v, 'x', 'y0', 'y1'), h: mergeRules(h, 'y', 'x0', 'x1') };
}

// Collinear pieces (a grid drawn cell by cell) become one long rule. Pieces a hair apart
// sideways are the same rule; pieces with a real gap between them stay apart.
function mergeRules(list, at, lo, hi) {
  const groups = [];
  for (const r of [...list].sort((a, b) => a[at] - b[at])) {
    const g = groups[groups.length - 1];
    if (g && r[at] - g.last < 1.2) { g.items.push(r); g.last = r[at]; } else groups.push({ items: [r], last: r[at] });
  }
  const out = [];
  for (const { items } of groups) {
    const pos = items.reduce((t, r) => t + r[at], 0) / items.length;
    let cur = null;
    for (const r of items.sort((a, b) => a[lo] - b[lo])) {
      if (cur && r[lo] <= cur[hi] + 1.5) cur[hi] = Math.max(cur[hi], r[hi]);
      else { cur = { [at]: pos, [lo]: r[lo], [hi]: r[hi] }; out.push(cur); }
    }
  }
  return out;
}

/**
 * A cell's text as the number it shows, when it is plainly one: "1,234.50", "-7", "(42)",
 * "$9.99", "12 345" (a space as thousands separator). Anything else stays text, including
 * codes with leading zeros, numbers too long for Excel to hold exactly, and several numbers
 * that happen to share a cell.
 */
export function cellValue(s) {
  let t = s.replace(/[   ]/g, ' ').trim();
  // Spaces may only group thousands: "12 345 678" yes, "635856 275278" no.
  if (/\s/.test(t)) {
    if (!/^[-+(]?[$€£¥]?\d{1,3}( \d{3})+(\.\d+)?\)?$/.test(t)) return s;
    t = t.replace(/ /g, '');
  }
  if (!/^[-+(]?[$€£¥]?\d{1,3}(,\d{3})+(\.\d+)?\)?$|^[-+(]?[$€£¥]?\d+(\.\d+)?\)?$/.test(t)) return s;
  if (t.startsWith('(') !== t.endsWith(')')) return s;
  const digits = t.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (digits.length > 15) return s; // Excel keeps 15 significant digits; ID numbers would be mangled
  if (/^0\d/.test(t.replace(/^[-+($€£¥]+/, ''))) return s;
  const n = Number(t.replace(/[^\d.]/g, ''));
  if (!Number.isFinite(n)) return s;
  return /^\(.*\)$/.test(t) || t.startsWith('-') ? -n : n;
}

/** A cell for the sheet: numbers keep their thousands separators and decimal places. */
function cellOf(text) {
  const v = cellValue(text);
  if (typeof v !== 'number') return v;
  const grouped = /\d[, \u00a0]\d{3}/.test(text);
  const places = (text.match(/\.(\d+)/) || [, ''])[1].length;
  if (!grouped && !places) return v;
  const fmt = (grouped ? '#,##0' : '0') + (places ? `.${'0'.repeat(places)}` : '');
  return { value: v, format: /^\(.*\)$/.test(text.trim()) ? `${fmt};(${fmt})` : fmt };
}

/** The text of a group of runs from one line, in reading order with the spaces put back. */
function joinRuns(runs, size) {
  let text = '', prev = null;
  for (const r of readingOrder(runs)) {
    if (prev && (r.spaced || gapBetween(prev, r) > size * 0.15) && !text.endsWith(' ') && !r.str.startsWith(' ')) text += ' ';
    text += r.str; prev = r;
  }
  return cleanText(text).replace(/\s+/g, ' ').trim();
}

// Vertical rules that cross a line's baseline.
const crossing = (rules, y) => rules.v.filter((r) => r.y0 - 1 <= y && y <= r.y1 + 1);

/**
 * pdf.js glues text drawn a little apart into one item, with a single space standing for
 * the gap: a row of tightly packed figures can arrive as "36543 30776 76862". Such an item is
 * split back into words here, each placed where it most likely sits, judged by how wide a
 * character of this size is in items that weren't glued.
 */
// Helvetica's advance widths (thousandths of an em) for printable ASCII, to guess how wide a
// word is. Other fonts differ, so the guess is scaled to fit the page's own text first.
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722,
  667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556,
  333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const ems = (str) => { let t = 0; for (const ch of str) { const c = ch.charCodeAt(0); t += c >= 32 && c < 127 ? HELV[c - 32] : 556; } return t / 1000; };

function splitRuns(lines) {
  const ratios = [];
  for (const l of lines) for (const r of l.runs) if (r.str.length > 1 && !/\s/.test(r.str) && r.w > 0) ratios.push(r.w / (ems(r.str) * l.size));
  ratios.sort((a, b) => a - b);
  const fit = ratios.length ? ratios[ratios.length >> 1] : 1;
  for (const l of lines) {
    l.pieces = [];
    for (const r of l.runs) {
      const str = r.str;
      if (!str.trim()) continue;
      const words = [...str.matchAll(/\S+/g)];
      if (words.length < 2) { l.pieces.push({ ...r, str: str.trim(), spaced: false, glued: false }); continue; }
      let scale = fit * l.size;
      const ink = words.reduce((t, w) => t + ems(w[0]), 0) * scale;
      const spaces = str.length - words.reduce((t, w) => t + w[0].length, 0);
      let gap = (r.w - ink) / Math.max(1, spaces);
      if (gap < 0) { scale *= r.w / (ink + spaces * 0.278 * scale); gap = 0.278 * scale; } // narrower than guessed: share it out
      // A plain space is about a quarter of an em. Only a clearly wider gap can be a column break.
      const glued = gap >= Math.max(l.size * 0.4, 0.278 * scale * 1.4);
      let x = r.x;
      let at = 0;
      words.forEach((w, i) => {
        x += (w.index - at) * gap;
        const wide = ems(w[0]) * scale;
        l.pieces.push({ ...r, x, w: wide, str: w[0], spaced: i > 0, glued: glued && i > 0 });
        x += wide; at = w.index + w[0].length;
      });
    }
  }
}

/**
 * A test for whether a gap at x on line i is a column break: no text crosses it on most of
 * the lines nearby (a "river" running down the page between two columns).
 */
function riverTest(lines) {
  const spans = lines.map((l) => l.pieces.map((r) => [r.x, r.x + r.w]));
  return (i, a, b) => {
    const mid = (a + b) / 2;
    let open = 0, shut = 0;
    for (let j = Math.max(0, i - 8); j <= Math.min(spans.length - 1, i + 8); j++) {
      const s = spans[j];
      if (s.length < 2 || mid < s[0][0] || mid > s[s.length - 1][1]) continue; // line doesn't reach this far
      if (s.some(([x0, x1]) => x0 < mid && mid < x1)) shut++; else open++;
    }
    return open >= 4 && shut <= open * 0.25;
  };
}

/** Pieces of one line that belong in separate cells, each { x, end, text }. */
function lineCells(l, i, walls, river) {
  const cells = [];
  let cur = null;
  for (const r of l.pieces) {
    const gap = cur ? r.x - cur.end : 0;
    const wall = cur && walls.some((x) => cur.mid < x && x < r.x + r.w / 2);
    // A gap glued over by pdf.js has no real width to go by, so only a river can open it.
    const apart = cur && (r.glued ? river(i, cur.end, r.x) : !r.spaced && (gap >= l.size * 0.9 || (gap >= l.size * 0.4 && river(i, cur.end, r.x))));
    if (cur && !wall && !apart) {
      cur.runs.push(r); cur.end = Math.max(cur.end, r.x + r.w); cur.mid = r.x + r.w / 2;
    } else {
      cur = { x: r.x, end: r.x + r.w, mid: r.x + r.w / 2, runs: [r] };
      cells.push(cur);
    }
  }
  return cells.map((c) => ({ x: c.x, end: c.end, text: joinRuns(c.runs, l.size) })).filter((c) => c.text);
}

/**
 * Columns for text outside a ruled grid, as [x0, x1] spans. They come from the lines that
 * have the most common number of cells, which in a table is a full row: the k-th cell of each
 * of those lines widens the k-th column. Lining columns up by their extent, not their left
 * edge, keeps right-aligned figures of different lengths in one column.
 */
function looseColumns(rows) {
  const counts = new Map();
  for (const cells of rows) if (cells.length > 1) counts.set(cells.length, (counts.get(cells.length) || 0) + 1);
  if (!counts.size) return [];
  const n = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
  const cols = Array.from({ length: n }, () => [Infinity, -Infinity]);
  for (const cells of rows) if (cells.length === n) cells.forEach((c, k) => { cols[k][0] = Math.min(cols[k][0], c.x); cols[k][1] = Math.max(cols[k][1], c.end); });
  return cols;
}

/**
 * Rows of cell values for one page. Each row also carries `ruled` (it sits in a ruled grid) so
 * tables running over several pages can be joined back up.
 */
export function pageToRows(lines, rules = { v: [], h: [] }) {
  if (!lines.length) return [];
  splitRuns(lines);
  const river = riverTest(lines);
  const parsed = lines.map((l, i) => {
    const walls = crossing(rules, l.y).map((r) => r.x).sort((a, b) => a - b);
    return { l, walls, ruled: walls.length >= 2, cells: lineCells(l, i, walls, river) };
  }).filter((p) => p.cells.length);
  if (!parsed.length) return [];

  // Ruled columns are the gaps between the grid's vertical rules; text outside the grid
  // gets columns of its own, lined up with it.
  const gridX = [];
  for (const p of parsed) if (p.ruled) for (const x of p.walls) if (!gridX.some((g) => Math.abs(g - x) < 1.5)) gridX.push(x);
  gridX.sort((a, b) => a - b);
  const grid = gridX.length >= 2;
  const gridCol = (x) => { let k = 0; for (let i = 0; i < gridX.length - 1; i++) if (gridX[i] <= x + 0.5) k = i; return k; };
  const loose = looseColumns(parsed.filter((p) => !p.ruled).map((p) => p.cells));
  const overlap = (c, [a, b]) => Math.min(c.end, b) - Math.max(c.x, a);
  const looseCol = (c, alone) => {
    // Text around a ruled table with no table of its own (a title, a note) follows the grid.
    if (!loose.length) return grid ? gridCol(c.x + 1) : 0;
    // A lone line (a title, a note) goes where it starts, or in the first column if it runs
    // across several.
    if (alone) { const k = loose.findIndex(([a, b]) => c.x >= a - 2 && c.x <= b); if (k >= 0) return c.end > loose[k][1] + 4 ? 0 : k; }
    let k = 0, best = -Infinity;
    loose.forEach((col, i) => {
      const o = overlap(c, col);
      const score = o > 0 ? o : -Math.min(Math.abs(c.x - col[0]), Math.abs(c.end - col[1]));
      if (score > best) { best = score; k = i; }
    });
    return k;
  };

  // A cell's text can wrap onto several lines. In a grid, lines with no horizontal rule
  // between them belong to the same row.
  const ruleBetween = (a, b, x0, x1) => rules.h.some((r) => r.y < a.y && r.y > b.y && r.x0 < x1 && r.x1 > x0);
  const rows = [];
  let prev = null;
  for (const p of parsed) {
    const row = [];
    for (const c of p.cells) {
      let k = p.ruled ? gridCol((c.x + c.end) / 2) : looseCol(c, p.cells.length === 1);
      while (row[k] != null) k++; // two cells landed in one column: push the later one right
      row[k] = c.text;
    }
    if (p.ruled && prev?.ruled && !ruleBetween(prev.l, p.l, p.walls[0], p.walls[p.walls.length - 1])) {
      row.forEach((t, k) => { if (t != null) prev.row[k] = prev.row[k] != null ? `${prev.row[k]} ${t}` : t; });
      prev.l = p.l;
      continue;
    }
    prev = { row, ruled: p.ruled, l: p.l };
    rows.push(prev);
  }
  return rows.map(({ row, ruled }) => Object.assign(Array.from(row, (t) => (t == null ? null : cellOf(t))), { ruled }));
}

const width = (rows) => Math.max(0, ...rows.map((r) => r.length));
const filled = (r) => r.filter((v) => v != null).length;
const val = (v) => (v != null && typeof v === 'object' ? v.value : v);
const same = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => val(v) === val(b[i]));
// Running heads and footers repeat from page to page with only the page number changing.
const furniture = (rows) => rows.map((r) => r.filter((v) => v != null).map(val).join(' ').replace(/\d+/g, '#')).join('\n');

/**
 * Pages to sheets. "tables" (the default) gives a page its own sheet unless it carries on the
 * table the page before ended with: same columns, both ruled or both not, and nothing but a
 * running head between. Then its rows join that sheet, minus the page's head and foot and the
 * header row if the table repeats it. "pages" keeps every page apart, "one" puts everything
 * on one sheet with a blank row between pages.
 */
export function pagesToSheets(perPage, layout, title) {
  const plain = (rows) => rows.map((r) => [...r]);
  if (layout === 'one') {
    return [{ name: title, rows: perPage.flatMap((rows, i) => (i && rows.length ? [[], ...plain(rows)] : plain(rows))) }];
  }
  if (layout === 'pages') return perPage.map((rows, i) => ({ name: `Page ${i + 1}`, rows: plain(rows) })).filter((s) => s.rows.length);
  const sheets = [];
  perPage.forEach((rows, i) => {
    if (!rows.length) return;
    const first = rows.findIndex((r) => filled(r) > 1);
    const last = sheets[sheets.length - 1];
    if (last && last.end === i && first >= 0) {
      const lastRow = last.rows.findLastIndex((r) => filled(r) > 1);
      const tail = last.rows[lastRow], head = rows[first];
      const carriesOn = tail && width(last.rows) === width(rows) && !!tail.ruled === !!head.ruled &&
        (first === 0 || furniture(rows.slice(0, first)) === last.head);
      if (carriesOn) {
        last.rows.splice(lastRow + 1); // the foot of the page before
        const header = last.rows.find((r) => filled(r) > 1);
        last.rows.push(...rows.slice(same(head, header) ? first + 1 : first));
        last.end = i + 1;
        last.name = `Pages ${last.first}-${i + 1}`;
        return;
      }
    }
    sheets.push({ name: `Page ${i + 1}`, rows: [...rows], first: i + 1, end: i + 1, head: furniture(rows.slice(0, Math.max(0, first))) });
  });
  return sheets.map(({ name, rows }) => ({ name, rows: plain(rows) }));
}
