// Single equations for Edit PDF: a picture for the screen, vector outlines for the saved file.
import { StandardFonts } from '@cantoo/pdf-lib';
import { typesetMath, mulMatrix } from './math.js';
import { drawMath } from './draw.js';

/** { svg, ar, error }: ar is height over width, for keeping the box in proportion. */
export function previewEquation(tex, color = '#000000') {
  const m = typesetMath(tex, true);
  const svg = m.svg
    .replace(/currentColor/g, color)
    .replace(/ style="[^"]*"/, '')
    .replace(/ width="[^"]*"/, ' width="100%"')
    .replace(/ height="[^"]*"/, ' height="100%"')
    .replace(/<rect data-background="true"/g, '<rect data-background="true" fill="#fff4bf"');
  // For the dialog: the natural size, so short formulas don't blow up to fill the box.
  const sized = m.svg.replace(/currentColor/g, color).replace(/ style="[^"]*"/, '')
    .replace(/ width="[^"]*"/, ` width="${((m.w / 1000) * 24).toFixed(1)}px"`).replace(/ height="[^"]*"/, ` height="${(((m.h + m.d) / 1000) * 24).toFixed(1)}px"`)
    .replace(/<rect data-background="true"/g, '<rect data-background="true" fill="#fff4bf"');
  const url = (x) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(x)}`;
  return { svg, url: url(svg), previewUrl: url(sized), ar: (m.h + m.d) / m.w, error: m.error };
}

const hex = (h) => { const n = parseInt(String(h || '#000000').slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

/**
 * Draws an equation into the PDF rectangle r from ops.toPdfRect, turned with the page so it
 * reads upright the way it was placed.
 */
export async function drawEquationInRect(doc, page, tex, r, origin, color) {
  const m = typesetMath(tex, true);
  const W = r.rot % 180 ? r.h : r.w;
  const H = r.rot % 180 ? r.w : r.h;
  const k = Math.min(W / m.w, H / (m.h + m.d));
  // MathJax units to the box, then the box turned by the page rotation about its origin.
  const local = [k, 0, 0, -k, -m.x0 * k + (W - m.w * k) / 2, H - m.h * k - (H - (m.h + m.d) * k) / 2];
  const a = (r.rot * Math.PI) / 180, c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a));
  const frame = mulMatrix([c, s, -s, c, origin.x, origin.y], local);
  let font = null;
  if (m.prims.some((p) => p.k === 'text')) font = await doc.embedFont(StandardFonts.TimesRoman);
  drawMath(page, m.prims, frame, hex(color), () => font);
}
