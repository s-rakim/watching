// Compiles LaTeX off the main thread, so typing stays smooth while the preview is rebuilt.
// The page sends the fonts once ({ fonts }), then sources to compile ({ id, src, images }).
import { compileLatex } from './index.js';

let fonts = null;

self.onmessage = async ({ data }) => {
  if (data.fonts) { fonts = data.fonts; return; }
  const { id, src, images } = data;
  try {
    if (!fonts) throw new Error('The fonts are not loaded yet');
    const r = await compileLatex(src, { loadFont: async (k) => fonts[k], images: images || {} });
    self.postMessage({ id, ok: true, pdf: r.pdf, warnings: r.warnings, pages: r.pages }, [r.pdf.buffer]);
  } catch (e) {
    self.postMessage({ id, ok: false, error: e?.message || String(e) });
  }
};
