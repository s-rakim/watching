// Draws MathJax outlines (from math.js) onto a pdf-lib page as filled and stroked paths.
import { rgb, pushGraphicsState, popGraphicsState, moveTo, lineTo, appendBezierCurve, closePath, fill, stroke,
  setFillingRgbColor, setStrokingRgbColor, setLineWidth } from '@cantoo/pdf-lib';
import { pathSegments, mulMatrix } from './math.js';

export const colorOf = (c) => (c ? rgb(c[0], c[1], c[2]) : rgb(0, 0, 0));

/**
 * frame maps MathJax units (y down, baseline at 0) to PDF points, as [a b c d e f].
 * color is the text colour, used where the formula doesn't set its own.
 * fontFor(key) gives an embedded font for the odd character MathJax sets as text.
 */
export function drawMath(page, prims, frame, color, fontFor = () => null) {
  const cur = color || [0, 0, 0];
  for (const p of prims) {
    const m = mulMatrix(frame, p.m);
    const pt = (px, py) => [m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]];
    const fillC = p.fill === 'cur' ? cur : p.fill;
    const strokeC = p.stroke === 'cur' ? cur : p.stroke;
    const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    if (p.k === 'text') {
      const [tx, ty] = pt(0, 0);
      const font = fontFor(p.font || 'serif-regular');
      const text = p.s ?? p.str;
      if (font && text) {
        try { page.drawText(text, { x: tx, y: ty, size: p.size * scale, font, color: colorOf(fillC === null ? cur : fillC) }); } catch { /* a character the font can't encode */ }
      }
      continue;
    }
    const ops = [pushGraphicsState()];
    const pathOps = (segs) => {
      for (const s of segs) {
        if (s[0] === 'M') ops.push(moveTo(...pt(s[1], s[2])));
        else if (s[0] === 'L') ops.push(lineTo(...pt(s[1], s[2])));
        else if (s[0] === 'C') ops.push(appendBezierCurve(...pt(s[1], s[2]), ...pt(s[3], s[4]), ...pt(s[5], s[6])));
        else if (s[0] === 'Z') ops.push(closePath());
      }
    };
    if (p.k === 'path') pathOps(pathSegments(p.d));
    else if (p.k === 'rect') pathOps([['M', p.x, p.y], ['L', p.x + p.w, p.y], ['L', p.x + p.w, p.y + p.h], ['L', p.x, p.y + p.h], ['Z']]);
    else if (p.k === 'line') pathOps([['M', p.x1, p.y1], ['L', p.x2, p.y2]]);
    if (p.k === 'line' || (fillC === null && strokeC)) {
      const c = strokeC || fillC || cur;
      ops.push(setStrokingRgbColor(c[0], c[1], c[2]), setLineWidth(Math.max(0.2, (p.sw || 0) * scale)), stroke());
    } else if (fillC) {
      ops.push(setFillingRgbColor(fillC[0], fillC[1], fillC[2]), fill());
    } else continue;
    ops.push(popGraphicsState());
    page.pushOperators(...ops);
  }
}
