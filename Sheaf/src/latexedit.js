// The LaTeX workspace: source on the left, the typeset PDF on the right, rebuilt as you type.
// Compiling happens in a worker (lib/latex/worker.js) and needs no network, so it works in
// the installed app with the server off. Drafts are kept in this browser between visits.
import { PDFDocument } from '@cantoo/pdf-lib';
import { openForRender, renderPage, baseName } from './lib/pdf.js';
import { releaseCanvas } from './lib/device.js';
import { TEMPLATES, SNIPPETS } from './lib/latex/templates.js';
import { TEX_ACCEPT } from './tools.js';
import LatexWorker from './lib/latex/worker.js?worker';
import serifRegular from './lib/latex/fonts/serif-regular.ttf?url';
import serifItalic from './lib/latex/fonts/serif-italic.ttf?url';
import serifBold from './lib/latex/fonts/serif-bold.ttf?url';
import serifBoldItalic from './lib/latex/fonts/serif-bolditalic.ttf?url';
import monoRegular from './lib/latex/fonts/mono-regular.ttf?url';
import sansRegular from './lib/latex/fonts/sans-regular.ttf?url';
import sansBold from './lib/latex/fonts/sans-bold.ttf?url';

const FONT_URLS = {
  'serif-regular': serifRegular, 'serif-italic': serifItalic, 'serif-bold': serifBold, 'serif-bolditalic': serifBoldItalic,
  'mono-regular': monoRegular, 'sans-regular': sansRegular, 'sans-bold': sansBold,
};
const DRAFT = 'sheaf-latex-draft';
const IMAGE_TYPES = /\.(png|jpe?g|gif|webp|bmp|svg|pdf)$/i;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let fontBytes = null;
async function loadFonts() {
  fontBytes ||= Promise.all(Object.entries(FONT_URLS).map(async ([k, url]) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Could not load the ${k} font`);
    return [k, new Uint8Array(await r.arrayBuffer())];
  })).then(Object.fromEntries).catch((e) => { fontBytes = null; throw e; });
  return fontBytes;
}

export const isTexFile = (f) => /\.(tex|ltx|latex|txt)$/i.test(f.name) || /^text\/(x-)?(la)?tex/.test(f.type);

/**
 * A .tex file, or null. Android file apps often hand files back as "document" with no
 * extension, so anything that reads as text with a backslash command in it counts too.
 */
export async function asTexFile(f) {
  if (isTexFile(f)) return f;
  if (isImageFile(f) || f.size > 20 * 1024 * 1024) return null;
  const head = new Uint8Array(await f.slice(0, 8192).arrayBuffer());
  if (head.includes(0)) return null;
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(head.length === 8192 ? head.slice(0, 8000) : head); } catch { return null; }
  if (!/\\[a-zA-Z]+/.test(text)) return null;
  return new File([f], `${(f.name || 'document').replace(/\.[^.]*$/, '')}.tex`, { type: 'text/x-tex' });
}
export const isImageFile = (f) => IMAGE_TYPES.test(f.name) || /^image\//.test(f.type) || f.type === 'application/pdf';

function readDraft() {
  try { return JSON.parse(localStorage.getItem(DRAFT) || 'null'); } catch { return null; }
}
function saveDraft(d) {
  try { localStorage.setItem(DRAFT, JSON.stringify(d)); } catch { /* storage full or off: nothing to do */ }
}

/** Images in \includegraphics: PNG and JPEG go in as they are, PDFs as vector pages, the rest as PNG. */
async function prepareImage(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = file.name;
  if (/\.pdf$/i.test(name) || file.type === 'application/pdf') {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const { width, height } = doc.getPage(0).getSize();
    return { name, bytes, type: 'pdf', w: width, h: height };
  }
  const bmp = await createImageBitmap(new Blob([bytes], { type: file.type || 'image/png' }));
  // Pixels at 96 per inch, the way browsers size images, so a screenshot comes out the size it looked.
  const w = (bmp.width * 72) / 96, h = (bmp.height * 72) / 96;
  if (/\.(png)$/i.test(name) || file.type === 'image/png') { bmp.close?.(); return { name, bytes, type: 'png', w, h }; }
  if (/\.(jpe?g)$/i.test(name) || file.type === 'image/jpeg') { bmp.close?.(); return { name, bytes, type: 'jpg', w, h }; }
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0);
  bmp.close?.();
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  releaseCanvas(c);
  return { name, bytes: new Uint8Array(await blob.arrayBuffer()), type: 'png', w, h };
}

export function mountLatexEditor(root, session, { icon, toast, deliver }) {
  const file = session.files[0]?.file || null;
  const draft = readDraft();
  let name = 'document.tex';
  let src = '';
  const images = {}; // name -> prepared image
  const narrow = () => matchMedia('(max-width: 900px)').matches;

  root.innerHTML = `
    <div class="word-bar tex-bar">
      <a class="back" href="#/" aria-label="All tools">${icon('arrowLeft', 18)}<span class="word-bar-label">All tools</span></a>
      <span class="word-name" title=""><span class="tex-mark">${icon('sigma', 18)}</span><b></b><i class="tex-status" role="status" aria-live="polite"></i></span>
      <span class="word-actions">
        <label class="btn btn-ghost has-pick" title="Open a .tex file">${icon('upload', 18)}<span class="word-bar-label">Open</span><input type="file" class="pick" id="tx-open" accept="${TEX_ACCEPT}"/></label>
        <button class="btn btn-ghost" id="tx-save" type="button" title="Save the source as .tex">${icon('save', 18)}<span class="word-bar-label">.tex</span></button>
        <button class="btn btn-cta" id="tx-pdf" type="button" disabled>${icon('download', 18)}<span>PDF</span></button>
      </span>
    </div>
    <div class="tex-tabs" role="tablist" aria-label="View">
      <button role="tab" type="button" data-view="src" aria-selected="true">Source</button>
      <button role="tab" type="button" data-view="out" aria-selected="false">Preview</button>
    </div>
    <div class="tex-work" data-view="src">
      <section class="tex-src" aria-label="LaTeX source">
        <div class="tex-tools" role="toolbar" aria-label="Insert">
          ${SNIPPETS.map((s) => `<button type="button" class="tex-chip" data-snip="${s.id}">${esc(s.label)}</button>`).join('')}
          <label class="tex-chip has-pick" title="Add an image for \\includegraphics">${icon('image', 15)} Add image<input type="file" class="pick" id="tx-img" accept="image/*,.pdf" multiple/></label>
          <select class="tex-chip tex-template" aria-label="Start from a template">
            <option value="">New from template…</option>
            ${Object.entries(TEMPLATES).map(([k, t]) => `<option value="${k}">${esc(t.label)}</option>`).join('')}
          </select>
        </div>
        <div class="tex-editor">
          <div class="tex-gutter" aria-hidden="true"></div>
          <textarea class="tex-input" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" aria-label="LaTeX source"></textarea>
        </div>
        <div class="tex-images" hidden></div>
        <details class="tex-log" hidden><summary></summary><ul></ul></details>
      </section>
      <section class="tex-out" aria-label="Preview">
        <div class="tex-pages"><div class="word-wait"><div class="spinner"></div><p>Typesetting…</p></div></div>
      </section>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const ta = $('.tex-input');
  const gutter = $('.tex-gutter');
  const status = $('.tex-status');
  const pagesEl = $('.tex-pages');
  const log = $('.tex-log');
  const nameEl = $('.word-name b');
  const pdfBtn = $('#tx-pdf');
  const imgList = $('.tex-images');

  const setName = (n) => { name = n; nameEl.textContent = n; nameEl.parentElement.title = n; };

  /* ---- worker ---- */
  let worker = null;
  let seq = 0;
  let want = 0; // newest request
  let busy = false;
  let lastPdf = null;
  let lastWarnings = [];
  let version = 0; // bumped on every change to the source or the images
  let doneVersion = -1; // the version the preview shows
  let sentVersion = -1;
  let waitingDownload = false;
  let renderToken = 0;
  let destroyed = false;

  function startWorker() {
    worker = new LatexWorker();
    worker.onmessage = ({ data }) => onResult(data);
    worker.onerror = (e) => {
      e.preventDefault?.();
      busy = false;
      showStatus('The typesetter stopped. Edit to try again.', 'err');
      worker.terminate();
      worker = null;
    };
    return loadFonts().then((fonts) => { worker?.postMessage({ fonts }); });
  }

  let ready = null;
  async function compile() {
    if (destroyed) return;
    if (busy) return; // the result handler starts the next run
    busy = true;
    const id = ++seq;
    want = id;
    showStatus('Typesetting…');
    try {
      if (!worker) ready = startWorker();
      await ready;
    } catch (e) {
      busy = false;
      showStatus('Fonts could not load', 'err');
      toast(`${e.message}. Open Sheaf once with the server running so it can store them.`);
      return;
    }
    const imgs = {};
    for (const [k, v] of Object.entries(images)) imgs[k] = { bytes: v.bytes, type: v.type, w: v.w, h: v.h };
    sentVersion = version;
    worker.postMessage({ id, src, images: imgs });
  }

  let dirtySince = 0; // the source changed while a run was going
  async function onResult(data) {
    busy = false;
    if (destroyed) return;
    if (dirtySince) { dirtySince = 0; compile(); }
    if (!data.ok) {
      showStatus('Could not typeset', 'err');
      showLog([{ line: 0, msg: data.error }]);
      if (waitingDownload) { waitingDownload = false; toast('The PDF could not be made. See the note under the editor.'); }
      return;
    }
    lastPdf = data.pdf;
    lastWarnings = data.warnings;
    doneVersion = sentVersion;
    if (waitingDownload && doneVersion === version) { waitingDownload = false; downloadPdf(); }
    pdfBtn.disabled = false;
    showLog(data.warnings);
    showStatus(`${data.pages} page${data.pages === 1 ? '' : 's'}${data.warnings.length ? ` · ${data.warnings.length} note${data.warnings.length === 1 ? '' : 's'}` : ''}`, data.warnings.length ? 'warn' : 'ok');
    await showPdf(data.pdf);
  }

  function showStatus(text, kind = '') { status.textContent = text; status.dataset.kind = kind; }

  function showLog(list) {
    log.hidden = !list.length;
    if (!list.length) return;
    log.querySelector('summary').textContent = `${list.length} thing${list.length === 1 ? '' : 's'} to check`;
    log.querySelector('ul').innerHTML = list.map((w) => `<li>${w.line ? `<button type="button" data-line="${w.line}">Line ${w.line}</button>` : ''}<span>${esc(w.msg)}</span></li>`).join('');
  }

  /** Draws the PDF with pdf.js, swapping pages in place so the preview doesn't jump. */
  async function showPdf(bytes) {
    const token = ++renderToken;
    let pdf;
    try { pdf = await openForRender(bytes); } catch { return; }
    const scroller = $('.tex-out');
    const width = Math.max(240, Math.min(scroller.clientWidth - 32, 900));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const holders = [...pagesEl.querySelectorAll('.tex-page')];
    pagesEl.querySelector('.word-wait')?.remove();
    for (let n = 1; n <= pdf.numPages; n++) {
      if (token !== renderToken) break;
      const c = await renderPage(pdf, n, { maxWidth: width * dpr });
      if (token !== renderToken) { releaseCanvas(c); break; }
      c.style.width = `${c.width / dpr}px`;
      c.setAttribute('aria-label', `Page ${n}`);
      const holder = holders[n - 1] || pagesEl.appendChild(Object.assign(document.createElement('div'), { className: 'tex-page' }));
      const old = holder.querySelector('canvas');
      holder.replaceChildren(c);
      if (old) releaseCanvas(old);
    }
    if (token === renderToken) {
      for (const h of holders.slice(pdf.numPages)) { const old = h.querySelector('canvas'); if (old) releaseCanvas(old); h.remove(); }
    }
    pdf.destroy?.();
  }

  /* ---- editing ---- */
  let timer = 0;
  function changed(immediate = false) {
    src = ta.value;
    version++;
    saveDraft({ name, src });
    numberLines();
    clearTimeout(timer);
    if (busy) { dirtySince = Date.now(); return; }
    timer = setTimeout(compile, immediate ? 0 : 450);
  }

  let shownLines = 0;
  function numberLines() {
    const n = (ta.value.match(/\n/g) || []).length + 1;
    if (n === shownLines) return;
    shownLines = n;
    let s = '';
    for (let i = 1; i <= n; i++) s += `${i}\n`;
    gutter.textContent = s;
  }
  ta.addEventListener('input', () => changed());
  ta.addEventListener('scroll', () => { gutter.scrollTop = ta.scrollTop; });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      insert(e.shiftKey ? '' : '  ');
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveTex(); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); compile(); }
  });

  /** Puts text at the cursor in a way the browser's undo understands. */
  function insert(text, caret = text.length) {
    ta.focus();
    const start = ta.selectionStart;
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch { ok = false; }
    if (!ok) { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); }
    ta.setSelectionRange(start + caret, start + caret);
    changed();
  }

  root.querySelector('.tex-tools').addEventListener('click', (e) => {
    const b = e.target.closest('[data-snip]');
    if (!b) return;
    const sn = SNIPPETS.find((s) => s.id === b.dataset.snip);
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    const [before, after] = sn.text.split('|');
    insert(before + sel + after, before.length + sel.length);
  });

  root.querySelector('.tex-template').addEventListener('change', (e) => {
    const t = TEMPLATES[e.target.value];
    e.target.value = '';
    if (!t) return;
    if (ta.value.trim() && !confirm('Replace what is in the editor with this template? Save it as .tex first if you want to keep it.')) return;
    setName(t.name);
    ta.value = t.src;
    ta.setSelectionRange(0, 0);
    ta.scrollTop = 0;
    changed(true);
  });

  log.addEventListener('click', (e) => {
    const b = e.target.closest('[data-line]');
    if (b) goToLine(Number(b.dataset.line));
  });

  function goToLine(line) {
    if (narrow()) setView('src');
    const lines = ta.value.split('\n');
    let pos = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i++) pos += lines[i].length + 1;
    const end = pos + (lines[line - 1]?.length || 0);
    ta.focus();
    ta.setSelectionRange(pos, end);
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
    ta.scrollTop = Math.max(0, (line - 4) * lh);
  }

  /* ---- files ---- */
  async function openTex(f) {
    const text = await f.text();
    if (ta.value.trim() && ta.value !== text && !confirm(`Open ${f.name}? What is in the editor now will be replaced. Save it as .tex first if you want to keep it.`)) return;
    setName(/\.(tex|ltx|latex)$/i.test(f.name) ? f.name : `${baseName(f.name)}.tex`);
    ta.value = text.replace(/\r\n?/g, '\n');
    ta.setSelectionRange(0, 0);
    ta.scrollTop = 0;
    changed(true);
  }

  async function addImages(list) {
    let added = 0;
    for (const f of list) {
      try {
        const img = await prepareImage(f);
        images[img.name] = img;
        added++;
      } catch { toast(`${f.name} could not be read as an image.`); }
    }
    if (!added) return;
    showImages();
    changed(true);
    const used = new Set([...src.matchAll(/\\includegraphics\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)].map((m) => m[1].trim()));
    const fresh = list.filter((f) => images[f.name] && !used.has(f.name) && !used.has(f.name.replace(/\.[^.]+$/, '')));
    if (fresh.length) toast(`Added. Put \\includegraphics[width=0.8\\textwidth]{${fresh[0].name}} where it should appear.`, 'info');
  }

  function showImages() {
    const names = Object.keys(images);
    imgList.hidden = !names.length;
    imgList.innerHTML = `<span>Images:</span>${names.map((n) => `<span class="tex-img"><code>${esc(n)}</code><button type="button" data-drop="${esc(n)}" aria-label="Remove ${esc(n)}">${icon('x', 12)}</button></span>`).join('')}`;
  }
  imgList.addEventListener('click', (e) => {
    const b = e.target.closest('[data-drop]');
    if (!b) return;
    delete images[b.dataset.drop];
    showImages();
    changed(true);
  });

  $('#tx-open').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) openTex(f); });
  $('#tx-img').addEventListener('change', (e) => { const l = [...e.target.files]; e.target.value = ''; addImages(l); });

  function saveTex() {
    deliver({ name, blob: new Blob([ta.value], { type: 'text/x-tex' }) });
  }
  $('#tx-save').addEventListener('click', saveTex);
  function downloadPdf() {
    deliver({ name: `${baseName(name)}.pdf`, blob: new Blob([lastPdf], { type: 'application/pdf' }) });
  }
  pdfBtn.addEventListener('click', () => {
    if (!lastPdf && doneVersion < 0) return;
    // The PDF has to match what's in the editor now; if a run is still going, wait for it.
    if (doneVersion === version) return downloadPdf();
    waitingDownload = true;
    showStatus('Typesetting, the PDF follows…');
    if (!busy) { clearTimeout(timer); compile(); }
  });

  /* ---- phone layout: one pane at a time ---- */
  function setView(v) {
    $('.tex-work').dataset.view = v;
    root.querySelectorAll('.tex-tabs [data-view]').forEach((b) => b.setAttribute('aria-selected', b.dataset.view === v));
    if (v === 'out' && lastPdf) showPdf(lastPdf);
  }
  $('.tex-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });

  let lastWidth = 0;
  const ro = new ResizeObserver(() => {
    const w = $('.tex-out').clientWidth;
    if (!lastPdf || !w || Math.abs(w - lastWidth) < 40) return;
    lastWidth = w;
    showPdf(lastPdf);
  });
  ro.observe($('.tex-out'));

  /* ---- start ---- */
  (async () => {
    if (file) {
      setName(file.name);
      ta.value = (await file.text()).replace(/\r\n?/g, '\n');
    } else if (draft?.src) {
      setName(draft.name || 'document.tex');
      ta.value = draft.src;
    } else {
      setName(TEMPLATES.article.name);
      ta.value = TEMPLATES.article.src;
    }
    ta.setSelectionRange(0, 0);
    ta.scrollTop = 0;
    changed(true);
    if (!narrow()) ta.focus({ preventScroll: true });
  })();

  return {
    addFiles(list) {
      const tex = list.find(isTexFile);
      const imgs = list.filter((f) => !isTexFile(f) && isImageFile(f));
      if (tex) openTex(tex);
      if (imgs.length) addImages(imgs);
      if (!tex && !imgs.length) toast('Drop a .tex file, or images and PDFs to use with \\includegraphics.');
    },
    dirty: () => false, // every keystroke is kept as a draft
    destroy() {
      destroyed = true;
      clearTimeout(timer);
      ro.disconnect();
      worker?.terminate();
      worker = null;
      renderToken++;
      root.querySelectorAll('canvas').forEach(releaseCanvas);
    },
    get warnings() { return lastWarnings; },
  };
}
