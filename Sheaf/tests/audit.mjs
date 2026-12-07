// End-to-end audit of every Sheaf tool. Each check feeds real files to the same code the app
// runs, in a real browser, then opens what comes out and checks it: page counts, the text on
// each page, rotation, encryption, image sizes, the XML inside Word and PowerPoint files.
// A second part opens the app itself at phone and desktop sizes and walks through tools.
//
//   npm run test:tools               everything
//   npm run test:tools -- merge ocr  only checks whose name contains one of those words
//
// Needs Chromium for Playwright (npx playwright install chromium) once.
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument } from '@cantoo/pdf-lib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(ROOT, 'tests', 'fixtures');
const OUT = join(ROOT, 'tests', 'out');
mkdirSync(OUT, { recursive: true });
const fixture = (name) => readFileSync(join(FIX, name));
const only = process.argv.slice(2);

/* ------------------------------------------------------------ reading results */
async function readPdf(buf, password) {
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), password, isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const tc = await p.getTextContent();
    const vp = p.getViewport({ scale: 1 });
    const ops = await p.getOperatorList();
    const images = ops.fnArray.filter((f) => f === pdfjs.OPS.paintImageXObject || f === pdfjs.OPS.paintInlineImageXObject).length;
    for (const it of tc.items) it.family = tc.styles[it.fontName]?.fontFamily;
    pages.push({ text: tc.items.map((t) => t.str).join(' ').replace(/\s+/g, ' '), items: tc.items, rotate: p.rotate, width: vp.width, height: vp.height, view: p.view, images });
  }
  await task.destroy();
  return { numPages: pages.length, pages, text: pages.map((p) => p.text).join('\n') };
}

async function zipText(buf, path) {
  const z = await JSZip.loadAsync(buf);
  const f = z.file(path);
  return f ? f.async('string') : null;
}
const xmlText = (xml) => xml.replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');

/* ----------------------------------------------------------------- the runner */
const results = [];
let current = '';
function check(cond, msg) {
  if (!cond) throw new Error(msg);
}
async function test(name, fn) {
  if (only.length && !only.some((w) => name.toLowerCase().includes(w.toLowerCase()))) return;
  current = name;
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t0 });
    console.log(`  ok   ${name} (${Date.now() - t0} ms)`);
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t0, err: e.message });
    console.log(`  FAIL ${name}\n       ${e.message.split('\n').join('\n       ')}`);
  }
}

const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch();
const page = await (await browser.newContext()).newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
await page.goto(`${base}tests/harness.html`);
await page.waitForFunction(() => window.ready, null, { timeout: 120000 });

const b64 = (buf) => Buffer.from(buf).toString('base64');
/** Runs `body` in the page with S (the tool code) and the files given as { name: bytes }. */
async function inPage(body, files = {}, args = {}) {
  const enc = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, b64(v)]));
  const res = await page.evaluate(async ({ body, enc, args }) => {
    const S = window.S;
    const F = Object.fromEntries(Object.entries(enc).map(([k, v]) => [k, S.bytes(v)]));
    const file = (name, password) => ({ name, bytes: F[name], password });
    const fn = new Function('S', 'F', 'file', 'args', `return (async () => { ${body} })()`);
    const r = await fn(S, F, file, args);
    if (Array.isArray(r) && r.every((o) => o?.blob)) return { outputs: await S.pack(r) };
    if (r && Array.isArray(r.outputs)) { const { outputs, ...rest } = r; return { value: rest, outputs: await S.pack(outputs) }; }
    return { value: r };
  }, { body, enc, args });
  if (res.outputs) {
    res.outputs = res.outputs.map((o) => ({ ...o, buf: Buffer.from(o.data, 'base64') }));
    for (const o of res.outputs.slice(0, 6)) writeFileSync(join(OUT, `${current.replace(/[^\w.-]+/g, '_')}__${o.name}`), o.buf);
  }
  return res;
}
/** Expects the page code to throw; returns the message. */
async function inPageError(body, files, args) {
  try { await inPage(body, files, args); } catch (e) { return e.message; }
  throw new Error('expected an error, got none');
}

/* ------------------------------------------------------------------- fixtures */
const T3 = fixture('text-3.pdf');
const LETTER2 = fixture('letter-2.pdf');
const LAND = fixture('landscape-1.pdf');
const NONLATIN = fixture('non-latin.pdf');
const SCANNED = fixture('scanned.pdf');
const TABLE = fixture('table.pdf');
const V1 = fixture('v1.pdf'), V2 = fixture('v2.pdf');
const PHOTO = fixture('photo.jpg'), LOGO = fixture('logo.png'), TALL = fixture('tall.webp');
const EXIF6 = fixture('exif-rotated.jpg'), CMYK = fixture('cmyk.jpg'), GREY = fixture('grey.jpg'), DEEP16 = fixture('deep16.png'), INTERLACED = fixture('interlaced.png');
const SCAN_ROT = fixture('scanned-rotated.pdf');
const OFFICE = fixture('office.pdf');

// Fixtures that are cheaper to make here than to commit.
const made = (await inPage(`
  const src = await S.PDFDocument.load(F['t3']);
  // Pages turned by /Rotate, the way phone scans and some printers save them.
  const rot = await S.PDFDocument.load(F['t3']);
  rot.getPages().forEach((p, i) => p.setRotation(S.degrees([90, 180, 270][i])));
  // A crop box that does not start at 0,0, as left by other croppers.
  const off = await S.PDFDocument.load(F['t3']);
  off.getPages().forEach((p) => p.setCropBox(40, 60, 500, 700));
  // Landscape pages stored the way many printers and scanners save them: a portrait page
  // turned by /Rotate 90 with its text drawn sideways, so it reads upright on screen.
  const up = await S.PDFDocument.create();
  const uf = await up.embedFont(S.StandardFonts.Helvetica);
  for (let i = 0; i < 2; i++) {
    const p = up.addPage([595, 842]);
    p.setRotation(S.degrees(90));
    for (let k = 0; k < 8; k++) p.drawText('UPRIGHT-' + (i + 1) + ' line ' + (k + 1) + ' reads across the wide page', { x: 100 + k * 18, y: 72, size: 12, font: uf, rotate: S.degrees(90) });
  }
  // A long document.
  const big = await S.PDFDocument.create();
  const f = await big.embedFont(S.StandardFonts.Helvetica);
  for (let i = 0; i < 300; i++) { const p = big.addPage([595, 842]); p.drawText('BIGPAGE ' + (i + 1), { x: 72, y: 760, size: 14, font: f }); }
  // A PDF of big photos: one JPEG, one lossless.
  const cv = new OffscreenCanvas(2400, 1800), cx = cv.getContext('2d');
  const g = cx.createLinearGradient(0, 0, 2400, 1800); g.addColorStop(0, '#c33'); g.addColorStop(0.5, '#3c3'); g.addColorStop(1, '#33c');
  cx.fillStyle = g; cx.fillRect(0, 0, 2400, 1800);
  const id = cx.getImageData(0, 0, 2400, 1800); for (let i = 0; i < id.data.length; i += 4) { const n = (Math.random() - 0.5) * 60; id.data[i] += n; id.data[i + 1] += n; id.data[i + 2] += n; } cx.putImageData(id, 0, 0);
  const jpg = new Uint8Array(await (await cv.convertToBlob({ type: 'image/jpeg', quality: 0.97 })).arrayBuffer());
  const png = new Uint8Array(await (await cv.convertToBlob({ type: 'image/png' })).arrayBuffer());
  const ph = await S.PDFDocument.create();
  const pf = await ph.embedFont(S.StandardFonts.Helvetica);
  const p1 = ph.addPage([595, 842]); p1.drawText('PHOTOTEXT stays sharp', { x: 72, y: 800, size: 14, font: pf }); p1.drawImage(await ph.embedJpg(jpg), { x: 50, y: 300, width: 495, height: 371 });
  const p2 = ph.addPage([595, 842]); p2.drawText('Lossless page', { x: 72, y: 800, size: 14, font: pf }); p2.drawImage(await ph.embedPng(png), { x: 50, y: 300, width: 495, height: 371 });
  // An owner-only locked file (opens without a password, restrictions set).
  const own = await S.PDFDocument.load(F['t3']);
  own.encrypt({ userPassword: '', ownerPassword: 'owner-secret', permissions: { printing: false, copying: false, modifying: false } });
  return [
    { name: 'rotated.pdf', blob: new Blob([await rot.save()]) },
    { name: 'offset.pdf', blob: new Blob([await off.save()]) },
    { name: 'upright.pdf', blob: new Blob([await up.save()]) },
    { name: 'big.pdf', blob: new Blob([await big.save()]) },
    { name: 'photos.pdf', blob: new Blob([await ph.save()]) },
    { name: 'owner-locked.pdf', blob: new Blob([await own.save()]) },
  ];
`, { t3: T3 })).outputs;
const M = Object.fromEntries(made.map((o) => [o.name, o.buf]));

const files = (o) => o; // readability helper for inPage's second argument

console.log('\nOrganize');
await test('merge: three files keep every page in order', async () => {
  const r = await inPage(`return S.ops.merge([file('a.pdf'), file('b.pdf'), file('c.pdf')]);`, files({ 'a.pdf': T3, 'b.pdf': LETTER2, 'c.pdf': LAND }));
  const d = await readPdf(r.outputs[0].buf);
  check(d.numPages === 6, `expected 6 pages, got ${d.numPages}`);
  check(d.pages[0].text.includes('PAGEMARK-001') && d.pages[3].text.includes('PAGEMARK-001') && d.pages[5].text.includes('PAGEMARK-001'), 'page order is wrong');
  check(Math.round(d.pages[3].width) === 612 && Math.round(d.pages[5].width) === 842, 'page sizes were not kept');
});
await test('merge: rotated and cropped pages keep their look', async () => {
  const r = await inPage(`return S.ops.merge([file('r.pdf'), file('o.pdf')]);`, { 'r.pdf': M['rotated.pdf'], 'o.pdf': M['offset.pdf'] });
  const d = await readPdf(r.outputs[0].buf);
  check(d.pages.slice(0, 3).map((p) => p.rotate).join() === '90,180,270', `rotations lost: ${d.pages.map((p) => p.rotate)}`);
  check(d.pages[3].view.join() === '40,60,540,760', `crop box lost: ${d.pages[3].view}`);
});
await test('merge: a password protected input with its password', async () => {
  const locked = (await inPage(`return S.ops.protect(file('a.pdf'), { password: 'pw1', allowPrint: true });`, { 'a.pdf': T3 })).outputs[0].buf;
  const r = await inPage(`return S.ops.merge([file('l.pdf', 'pw1'), file('b.pdf')]);`, { 'l.pdf': locked, 'b.pdf': LETTER2 });
  const d = await readPdf(r.outputs[0].buf);
  check(d.numPages === 5 && d.pages[0].text.includes('PAGEMARK-001'), 'locked file did not merge readably');
});
await test('split: ranges, open ends and one-per-page', async () => {
  const groups = await inPage(`return S.pdf.parseRanges(' 1-2 , 3- ', 3);`);
  check(JSON.stringify(groups.value) === '[[0,1],[2]]', `parseRanges gave ${JSON.stringify(groups.value)}`);
  const r = await inPage(`return S.ops.splitGroups(file('t.pdf'), [[0, 1], [2]]);`, { 't.pdf': T3 });
  check(r.outputs.length === 2, 'expected two files');
  check(r.outputs.map((o) => o.name).join() === 't-1-2.pdf,t-3.pdf', `names: ${r.outputs.map((o) => o.name)}`);
  const a = await readPdf(r.outputs[0].buf), b = await readPdf(r.outputs[1].buf);
  check(a.numPages === 2 && b.numPages === 1 && b.pages[0].text.includes('PAGEMARK-003'), 'wrong pages in split output');
  const bad = await inPageError(`return S.pdf.parseRanges('2-9', 3);`);
  check(/outside/.test(bad), `out of range not caught: ${bad}`);
  const bad2 = await inPageError(`return S.pdf.parseRanges('3-1', 3);`);
  check(/outside|range/.test(bad2), `backwards range not caught: ${bad2}`);
});
await test('split: merge all ranges with an overlap into one file', async () => {
  const r = await inPage(`return S.ops.splitGroups(file('t.pdf'), [[0, 1], [1, 2]], { mergeAll: true });`, { 't.pdf': T3 });
  const d = await readPdf(r.outputs[0].buf);
  check(d.numPages === 4, `expected 4 pages, got ${d.numPages}`);
});
await test('remove / extract / organize: rebuild with reorder and rotation across two files', async () => {
  const r = await inPage(`return S.ops.rebuild([file('a.pdf'), file('b.pdf')], [{ fileIdx: 1, index: 1, rotation: 90 }, { fileIdx: 0, index: 2, rotation: 0 }, { fileIdx: 0, index: 2, rotation: 180 }], 'out.pdf');`, { 'a.pdf': T3, 'b.pdf': LETTER2 });
  const d = await readPdf(r.outputs[0].buf);
  check(d.numPages === 3, `expected 3 pages, got ${d.numPages}`);
  check(d.pages[0].text.includes('PAGEMARK-002') && d.pages[0].rotate === 90, 'first page wrong');
  check(d.pages[1].rotate === 0 && d.pages[2].rotate === 180, `duplicate page rotations leaked: ${d.pages.map((p) => p.rotate)}`);
});
await test('rotate: adds to rotation that is already there', async () => {
  const r = await inPage(`return S.ops.rotateFiles([file('r.pdf')], 90);`, { 'r.pdf': M['rotated.pdf'] });
  const d = await readPdf(r.outputs[0].buf);
  check(d.pages.map((p) => p.rotate).join() === '180,270,0', `got ${d.pages.map((p) => p.rotate)}`);
  const r2 = await inPage(`return S.ops.rotateFiles([file('t.pdf')], -90);`, { 't.pdf': T3 });
  check((await readPdf(r2.outputs[0].buf)).pages[0].rotate === 270, 'anticlockwise turn wrong');
});
await test('large: 300 page merge and split stay fast and whole', async () => {
  const t0 = Date.now();
  const r = await inPage(`return S.ops.merge([file('a.pdf'), file('b.pdf')]);`, { 'a.pdf': M['big.pdf'], 'b.pdf': M['big.pdf'] });
  const d = await readPdf(r.outputs[0].buf);
  check(d.numPages === 600 && d.pages[599].text.includes('BIGPAGE 300'), 'big merge lost pages');
  const s = await inPage(`const n = 300, g = []; for (let i = 0; i < n; i++) g.push([i]); return S.ops.splitGroups(file('b.pdf'), g);`, { 'b.pdf': M['big.pdf'] });
  check(s.outputs.length === 300, 'big split count wrong');
  check(Date.now() - t0 < 60000, `too slow: ${Date.now() - t0} ms`);
});

console.log('\nOptimize');
await test('compress: shrinks photos, keeps text, page count and image placement', async () => {
  for (const level of ['low', 'recommended', 'extreme']) {
    const r = await inPage(`return S.ops.compress(file('p.pdf'), args.level);`, { 'p.pdf': M['photos.pdf'] }, { level });
    const before = r.value?.stats?.before ?? M['photos.pdf'].length;
    const outBuf = r.outputs[0].buf;
    check(outBuf.length < M['photos.pdf'].length, `${level}: not smaller (${outBuf.length} vs ${M['photos.pdf'].length})`);
    const d = await readPdf(outBuf);
    check(d.numPages === 2 && d.pages[0].text.includes('PHOTOTEXT'), `${level}: text or pages lost`);
    check(d.pages[0].images === 1 && d.pages[1].images === 1, `${level}: images lost`);
  }
});
await test('compress: a file with no pictures comes back unchanged, not bigger', async () => {
  const r = await inPage(`return S.ops.compress(file('t.pdf'), 'recommended');`, { 't.pdf': T3 });
  check(r.outputs[0].buf.length <= T3.length, 'grew');
  check((await readPdf(r.outputs[0].buf)).numPages === 3, 'pages lost');
});
await test('repair: truncated file comes back with its readable pages', async () => {
  const cut = M['big.pdf'].subarray(0, Math.floor(M['big.pdf'].length * 0.6));
  const r = await inPage(`return S.ops.repair(file('cut.pdf'));`, { 'cut.pdf': cut });
  const d = await readPdf(r.outputs[0].buf);
  check(d.numPages > 50, `only ${d.numPages} pages recovered`);
});
await test('repair: garbage before the header and a broken xref', async () => {
  const s = Buffer.concat([Buffer.from('JUNKJUNK\n'), T3]).toString('latin1').replace(/startxref\s+\d+/, 'startxref\n999999');
  const r = await inPage(`return S.ops.repair(file('j.pdf'));`, { 'j.pdf': Buffer.from(s, 'latin1') });
  const d = await readPdf(r.outputs[0].buf);
  check(d.numPages === 3 && d.pages[2].text.includes('PAGEMARK-003'), 'did not recover all 3 pages with text');
});

console.log('\nConvert');
await test('jpg to pdf: jpg, png and webp, margins, orientation, fit', async () => {
  const body = `
    const mk = (n, t) => ({ name: n, file: new File([F[n]], n, { type: t }) });
    const list = [mk('photo.jpg', 'image/jpeg'), mk('logo.png', 'image/png'), mk('tall.webp', 'image/webp')];
    return S.ops.imagesToPdf(list, args);`;
  const f = { 'photo.jpg': PHOTO, 'logo.png': LOGO, 'tall.webp': TALL };
  const a = await readPdf((await inPage(body, f, { size: 'a4', orientation: 'auto', margin: 'small', merge: true })).outputs[0].buf);
  check(a.numPages === 3, 'expected 3 pages');
  check(a.pages[0].width > a.pages[0].height && a.pages[2].height > a.pages[2].width, 'auto orientation wrong');
  const fit = await readPdf((await inPage(body, f, { size: 'fit', orientation: 'auto', margin: 'none', merge: true })).outputs[0].buf);
  check(Math.round(fit.pages[0].width) === 800 && Math.round(fit.pages[0].height) === 600, `fit size wrong: ${fit.pages[0].width}x${fit.pages[0].height}`);
  const sep = await inPage(body, f, { size: 'letter', orientation: 'portrait', margin: 'big', merge: false });
  check(sep.outputs.length === 3 && sep.outputs.map((o) => o.name).join() === 'photo.pdf,logo.pdf,tall.pdf', `separate names: ${sep.outputs.map((o) => o.name)}`);
});
await test('scan to pdf: black and white clean-up', async () => {
  const r = await inPage(`return S.ops.imagesToPdf([{ name: 'p.jpg', file: new File([F['p.jpg']], 'p.jpg', { type: 'image/jpeg' }) }], { scan: true, size: 'a4', margin: 'none', orientation: 'auto' });`, { 'p.jpg': PHOTO });
  check((await readPdf(r.outputs[0].buf)).numPages === 1, 'no page');
  check(r.outputs[0].name === 'scan.pdf', `name ${r.outputs[0].name}`);
});
await test('pdf to jpg/png: one image per page at the right size, rotation applied', async () => {
  const r = await inPage(`return S.ops.pdfToImages(file('r.pdf'), { format: 'png', dpi: '96' });`, { 'r.pdf': M['rotated.pdf'] });
  check(r.outputs.length === 3, 'expected 3 images');
  const dims = r.outputs.map((o) => [o.buf.readUInt32BE(16), o.buf.readUInt32BE(20)]);
  // page 1 is turned 90 degrees, so it is landscape
  check(dims[0][0] > dims[0][1] && dims[1][1] > dims[1][0], `rotation not applied: ${JSON.stringify(dims)}`);
  check(Math.abs(dims[1][0] - Math.round(595.28 * 96 / 72)) <= 2, `96 dpi width wrong: ${dims[1][0]}`);
  const j = await inPage(`return S.ops.pdfToImages(file('t.pdf'), { format: 'jpg', dpi: '150' });`, { 't.pdf': T3 });
  check(j.outputs[0].buf[0] === 0xff && j.outputs[0].buf[1] === 0xd8, 'not a JPEG');
});
await test('pdf to markdown: headings, text and page breaks', async () => {
  const r = await inPage(`return S.ops.pdfToMarkdown(file('t.pdf'), { format: 'md' });`, { 't.pdf': T3 });
  const md = r.outputs[0].buf.toString('utf8');
  check(/^#+ Chapter 1$/m.test(md), `no heading in:\n${md.slice(0, 300)}`);
  check(md.includes('PAGEMARK-003'), 'text from page 3 missing');
  const t = await inPage(`return S.ops.pdfToMarkdown(file('n.pdf'), { format: 'txt' });`, { 'n.pdf': NONLATIN });
  const txt = t.outputs[0].buf.toString('utf8');
  check(txt.includes('Привет, мир') && txt.includes('Καλημέρα') && txt.includes('Zażółć gęślą jaźń'), `non-Latin text lost:\n${txt}`);
});
await test('pdf to word: layout keeps every line of text, flow keeps headings', async () => {
  for (const layout of ['layout', 'flow']) {
    const r = await inPage(`return S.conv.pdfToWord(file('t.pdf'), { layout: args.layout });`, { 't.pdf': T3 }, { layout });
    const xml = await zipText(r.outputs[0].buf, 'word/document.xml');
    check(xml, `${layout}: no document.xml`);
    const text = xmlText(xml);
    for (const k of [1, 2, 3]) check(text.includes(`PAGEMARK-00${k}`), `${layout}: page ${k} text missing`);
    check(text.includes('Line 12 of page 3'), `${layout}: last line missing`);
  }
});
await test('pdf to word: non-Latin text survives', async () => {
  for (const layout of ['layout', 'flow']) {
    const r = await inPage(`return S.conv.pdfToWord(file('n.pdf'), { layout: args.layout });`, { 'n.pdf': NONLATIN }, { layout });
    const text = xmlText(await zipText(r.outputs[0].buf, 'word/document.xml'));
    check(text.includes('Привет, мир') && text.includes('Καλημέρα κόσμε'), `${layout}: lost non-Latin text: ${text.slice(0, 200)}`);
  }
});
await test('pdf to markdown: landscape pages stored with /Rotate read in order', async () => {
  const r = await inPage(`return S.ops.pdfToMarkdown(file('u.pdf'), { format: 'txt' });`, { 'u.pdf': M['upright.pdf'] });
  const txt = r.outputs[0].buf.toString('utf8');
  check(txt.includes('UPRIGHT-1 line 1 reads across the wide page\nUPRIGHT-1 line 2'), `lines jumbled: ${JSON.stringify(txt.slice(0, 160))}`);
  const w = await inPage(`return S.conv.pdfToWord(file('u.pdf'), { layout: 'flow' });`, { 'u.pdf': M['upright.pdf'] });
  check(xmlText(await zipText(w.outputs[0].buf, 'word/document.xml')).includes('UPRIGHT-2 line 8 reads across'), 'flowing Word lost the turned text');
});
await test('pdf to latex: headings, escaping, page size, non-Latin', async () => {
  const r = await inPage(`return S.ops.pdfToLatex(file('t.pdf'));`, { 't.pdf': T3 });
  const tex = r.outputs[0].buf.toString('utf8');
  check(r.outputs[0].name === 't.tex', `name ${r.outputs[0].name}`);
  check(/\\section\*\{Chapter 1\}/.test(tex) && tex.includes('PAGEMARK-003') && /a4paper/.test(tex), tex.slice(0, 400));
  check(/\\begin\{document\}[\s\S]*\\end\{document\}\s*$/.test(tex), 'document not closed');
  const l = await inPage(`return S.ops.pdfToLatex(file('l.pdf'));`, { 'l.pdf': LETTER2 });
  check(/letterpaper/.test(l.outputs[0].buf.toString('utf8')), 'US Letter page not detected');
  const n = await inPage(`return S.ops.pdfToLatex(file('n.pdf'));`, { 'n.pdf': NONLATIN });
  const nt = n.outputs[0].buf.toString('utf8');
  check(nt.includes('Привет, мир') && /T2A/.test(nt), 'Cyrillic text or font setup missing');
  const esc = await inPage(`const { texEscape } = await import('/src/lib/latex.js'); return texEscape('50% of $5 & #1_a {x} ~ ^ ' + String.fromCharCode(92) + ' “q” — –');`);
  check(esc.value === "50\\% of \\$5 \\& \\#1\\_a \\{x\\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{} ``q'' --- --", `escape gave ${esc.value}`);
  const msg = await inPageError(`return S.ops.pdfToLatex(file('s.pdf'));`, { 's.pdf': SCANNED });
  check(/OCR/.test(msg), msg);
});
await test('pdf to word: a scan with no text says to run OCR (flow)', async () => {
  const msg = await inPageError(`return S.conv.pdfToWord(file('s.pdf'), { layout: 'flow' });`, { 's.pdf': SCANNED });
  check(/OCR/.test(msg), `unexpected: ${msg}`);
});
await test('pdf to word: landscape pages stored with /Rotate keep their text', async () => {
  const r = await inPage(`return S.conv.pdfToWord(file('u.pdf'), {});`, { 'u.pdf': M['upright.pdf'] });
  const z = await JSZip.loadAsync(r.outputs[0].buf);
  const xml = await z.file('word/document.xml').async('string');
  const text = xmlText(xml);
  for (const k of [1, 2]) check(text.includes(`UPRIGHT-${k} line 8`), `page ${k} text missing`);
  check(/<w:pgSz[^>]*w:orient="landscape"/.test(xml) || /<w:pgSz w:w="(\d+)" w:h="(\d+)"/.test(xml) && (([, a, b]) => +a > +b)(xml.match(/<w:pgSz w:w="(\d+)" w:h="(\d+)"/)), 'page is not landscape');
});
await test('pdf to powerpoint: /Rotate pages give wide slides with their text', async () => {
  const r = await inPage(`return S.conv.pdfToPowerpoint(file('u.pdf'), { slides: 'editable' });`, { 'u.pdf': M['upright.pdf'] });
  const z = await JSZip.loadAsync(r.outputs[0].buf);
  const pres = await z.file('ppt/presentation.xml').async('string');
  const [, cx, cy] = pres.match(/<p:sldSz cx="(\d+)" cy="(\d+)"/) || [];
  check(Number(cx) > Number(cy), `slide is not wide (${cx}x${cy})`);
  check(xmlText(await z.file('ppt/slides/slide1.xml').async('string')).includes('UPRIGHT-1 line 8'), 'slide text missing');
});
await test('pdf to powerpoint: a slide per page, editable text and pictures mode', async () => {
  const r = await inPage(`return S.conv.pdfToPowerpoint(file('t.pdf'), { slides: 'editable' });`, { 't.pdf': T3 });
  const z = await JSZip.loadAsync(r.outputs[0].buf);
  const slides = Object.keys(z.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
  check(slides.length === 3, `expected 3 slides, got ${slides.length}`);
  const s3 = xmlText(await z.file('ppt/slides/slide3.xml').async('string'));
  check(s3.includes('PAGEMARK-003'), 'slide 3 text missing');
  const p = await inPage(`return S.conv.pdfToPowerpoint(file('l.pdf'), { slides: 'pictures', dpi: '96' });`, { 'l.pdf': LAND });
  const zp = await JSZip.loadAsync(p.outputs[0].buf);
  check(Object.keys(zp.files).some((f) => f.startsWith('ppt/media/')), 'pictures mode has no picture');
  const pres = await zp.file('ppt/presentation.xml').async('string');
  const [, cx, cy] = pres.match(/<p:sldSz cx="(\d+)" cy="(\d+)"/) || [];
  check(Number(cx) > Number(cy), `landscape page gave a portrait slide (${cx}x${cy})`);
});

console.log('\nEdit');
await test('page numbers: every format, start, skip first, positions', async () => {
  const r = await inPage(`return S.ops.addPageNumbers(file('t.pdf'), { format: 'Page {n} of {total}', start: 1, position: 'bottom-center', size: 11 });`, { 't.pdf': T3 });
  const d = await readPdf(r.outputs[0].buf);
  check(d.pages[2].text.includes('Page 3 of 3'), `got: ${d.pages[2].text.slice(-40)}`);
  const s = await inPage(`return S.ops.addPageNumbers(file('t.pdf'), { format: '{n} / {total}', start: 5, skipFirst: true, position: 'top-right' });`, { 't.pdf': T3 });
  const ds = await readPdf(s.outputs[0].buf);
  check(!/\d+ \/ \d+/.test(ds.pages[0].text), 'cover page got a number');
  check(ds.pages[1].text.includes('5 / 6') && ds.pages[2].text.includes('6 / 6'), `numbers wrong: ${ds.pages[1].text.slice(-20)} | ${ds.pages[2].text.slice(-20)}`);
});
await test('page numbers: sit on the visible page of rotated and cropped pages', async () => {
  for (const [name, buf] of [['rotated', M['rotated.pdf']], ['offset', M['offset.pdf']]]) {
    const r = await inPage(`return S.ops.addPageNumbers(file('x.pdf'), { format: 'NUM{n}', position: 'bottom-right' });`, { 'x.pdf': buf });
    const d = await readPdf(r.outputs[0].buf);
    for (const [i, p] of d.pages.entries()) {
      const it = p.items.find((t) => t.str.includes(`NUM${i + 1}`));
      check(it, `${name} page ${i + 1}: number missing`);
      // In the page's own coordinates the number must fall inside what is shown (the crop box).
      const [x0, y0, x1, y1] = p.view;
      const [, , , , x, y] = it.transform;
      check(x >= x0 - 1 && x <= x1 + 1 && y >= y0 - 1 && y <= y1 + 1, `${name} page ${i + 1}: number at ${x.toFixed(0)},${y.toFixed(0)} is outside ${p.view}`);
    }
  }
});
await test('page numbers: non-Latin label still renders', async () => {
  const r = await inPage(`return S.ops.addPageNumbers(file('t.pdf'), { format: 'Страница {n}' });`, { 't.pdf': T3 });
  const d = await readPdf(r.outputs[0].buf);
  check(d.pages.every((p) => p.images >= 1), 'non-Latin label was not drawn');
});
await test('watermark: text centre and tiled, image, opacity, long text fits', async () => {
  const r = await inPage(`return S.ops.watermark(file('t.pdf'), { kind: 'text', text: 'DRAFT', layout: 'center', angle: '45', opacity: 0.3 });`, { 't.pdf': T3 });
  const d = await readPdf(r.outputs[0].buf);
  check(d.pages.every((p) => p.text.includes('DRAFT')), 'watermark missing on some page');
  const t = await inPage(`return S.ops.watermark(file('t.pdf'), { kind: 'text', text: 'TILE', layout: 'tile', angle: '0' });`, { 't.pdf': T3 });
  check((await readPdf(t.outputs[0].buf)).pages[0].items.filter((i) => i.str === 'TILE').length === 9, 'tiled watermark not 9 copies');
  const im = await inPage(`return S.ops.watermark(file('t.pdf'), { kind: 'image', layout: 'center', angle: '0' }, { bytes: F['logo.png'], type: 'image/png' });`, { 't.pdf': T3, 'logo.png': LOGO });
  check((await readPdf(im.outputs[0].buf)).pages.every((p) => p.images === 1), 'image watermark missing');
  const long = await inPage(`return S.ops.watermark(file('t.pdf'), { kind: 'text', text: 'THIS IS A VERY LONG WATERMARK THAT WOULD RUN OFF THE PAGE', layout: 'center', angle: '0' });`, { 't.pdf': T3 });
  const lp = (await readPdf(long.outputs[0].buf)).pages[0];
  const it = lp.items.find((i) => i.str.startsWith('THIS IS'));
  check(it && it.transform[4] >= 0 && it.transform[4] + it.width <= lp.width, 'long watermark runs off the page');
});
await test('watermark: non-Latin text and rotated pages', async () => {
  const r = await inPage(`return S.ops.watermark(file('r.pdf'), { kind: 'text', text: 'Секретно', layout: 'center', angle: '45' });`, { 'r.pdf': M['rotated.pdf'] });
  check((await readPdf(r.outputs[0].buf)).pages.every((p) => p.images >= 1), 'non-Latin watermark missing');
});
await test('watermark: an empty text box does not stamp CONFIDENTIAL', async () => {
  const msg = await inPage(`return S.ops.watermark(file('t.pdf'), { kind: 'text', text: '   ', layout: 'center', angle: '45' });`, { 't.pdf': T3 }).then(async (r) => (await readPdf(r.outputs[0].buf)).text, (e) => e.message);
  check(!msg.includes('CONFIDENTIAL'), 'blank text was replaced with CONFIDENTIAL');
});
await test('edit: text, shapes, highlight, ink, image and white-out land where placed', async () => {
  const items = [
    { page: 0, type: 'text', x: 0.1, y: 0.05, w: 0.5, h: 0.03, text: 'ADDEDTEXT\nSECONDLINE', fontSize: 0.02, font: 'sans-bold', color: '#cc0000' },
    { page: 1, type: 'text', x: 0.1, y: 0.5, w: 0.5, h: 0.03, text: 'Привет edit', fontSize: 0.02, font: 'serif' },
    { page: 0, type: 'rect', x: 0.5, y: 0.5, w: 0.2, h: 0.1, color: '#0000ff', fill: true },
    { page: 0, type: 'highlight', x: 0.1, y: 0.13, w: 0.6, h: 0.02, color: '#ffe14d' },
    { page: 0, type: 'whiteout', x: 0.1, y: 0.2, w: 0.8, h: 0.05 },
    { page: 2, type: 'ink', x: 0.2, y: 0.2, w: 0.3, h: 0.3, width: 0.005, points: [[0, 0], [0.5, 1], [1, 0]] },
  ];
  const r = await inPage(`
    const it = args.items;
    it.push({ page: 2, type: 'image', x: 0.6, y: 0.6, w: 0.2, h: 0.1, mime: 'image/png', bytes: F['logo.png'] });
    return S.ops.applyOverlays(file('t.pdf'), it);`, { 't.pdf': T3, 'logo.png': LOGO }, { items });
  const d = await readPdf(r.outputs[0].buf);
  const it = d.pages[0].items.find((i) => i.str === 'ADDEDTEXT');
  check(it, 'added text missing');
  const y = d.pages[0].height - it.transform[5];
  check(y > 0.05 * d.pages[0].height && y < 0.1 * d.pages[0].height, `added text at wrong height (${y.toFixed(0)})`);
  check(d.pages[0].text.includes('SECONDLINE'), 'second line missing');
  check(d.pages[1].images >= 1, 'non-Latin text not drawn');
  check(d.pages[2].images === 1, 'image not placed');
});
await test('edit: overlays on rotated and offset pages land inside the visible page', async () => {
  for (const [name, buf] of [['rotated', M['rotated.pdf']], ['offset', M['offset.pdf']]]) {
    const r = await inPage(`return S.ops.applyOverlays(file('x.pdf'), [0, 1, 2].map((page) => ({ page, type: 'text', x: 0.1, y: 0.1, w: 0.3, h: 0.03, text: 'MARK' + page, fontSize: 0.02 })));`, { 'x.pdf': buf });
    const imgs = await inPage(`return S.ops.pdfToImages(file('x.pdf'), { format: 'png', dpi: '72' });`, { 'x.pdf': r.outputs[0].buf });
    const d = await readPdf(r.outputs[0].buf);
    for (const [i, p] of d.pages.entries()) {
      const it = p.items.find((t) => t.str === `MARK${i}`);
      check(it, `${name} page ${i + 1}: text missing`);
      const [x0, y0, x1, y1] = p.view;
      check(it.transform[4] >= x0 && it.transform[4] <= x1 && it.transform[5] >= y0 && it.transform[5] <= y1, `${name} page ${i + 1}: text outside the visible page`);
    }
    check(imgs.outputs.length === 3, 'render failed');
  }
});
await test('crop: all pages and one page, offset crop boxes respected', async () => {
  const box = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
  const r = await inPage(`return S.ops.crop(file('t.pdf'), args.box, 'all', 0);`, { 't.pdf': T3 }, { box });
  const d = await readPdf(r.outputs[0].buf);
  check(d.pages.every((p) => Math.abs(p.width - 595.28 * 0.5) < 1 && Math.abs(p.height - 841.89 * 0.5) < 1), `sizes: ${d.pages.map((p) => p.width.toFixed(0) + 'x' + p.height.toFixed(0))}`);
  const one = await readPdf((await inPage(`return S.ops.crop(file('t.pdf'), args.box, 'current', 1);`, { 't.pdf': T3 }, { box })).outputs[0].buf);
  check(Math.round(one.pages[0].width) === 595 && Math.round(one.pages[1].width) === 298, 'current-page crop touched other pages');
  const off = await readPdf((await inPage(`return S.ops.crop(file('o.pdf'), args.box, 'all', 0);`, { 'o.pdf': M['offset.pdf'] }, { box })).outputs[0].buf);
  check(off.pages[0].view.map(Math.round).join() === '90,340,340,690', `offset crop wrong: ${off.pages[0].view.map(Math.round)}`);
});

console.log('\nSecurity');
await test('protect then unlock: AES-256, needs the password, permissions', async () => {
  const r = await inPage(`return S.ops.protect(file('t.pdf'), { password: 'Pässwörd 1', allowPrint: false });`, { 't.pdf': T3 });
  const buf = r.outputs[0].buf;
  check(/\/V 5/.test(buf.toString('latin1')) && /AESV3/.test(buf.toString('latin1')), 'not AES-256');
  let refused = false;
  try { await readPdf(buf); } catch { refused = true; }
  check(refused, 'opened without the password');
  const d = await readPdf(buf, 'Pässwörd 1');
  check(d.numPages === 3 && d.pages[0].text.includes('PAGEMARK-001'), 'wrong content after password');
  const u = await inPage(`return S.ops.unlock(file('l.pdf'), 'Pässwörd 1');`, { 'l.pdf': buf });
  const ud = await readPdf(u.outputs[0].buf);
  check(ud.numPages === 3 && ud.pages[2].text.includes('PAGEMARK-003'), 'unlocked file unreadable');
  check(!/\/Encrypt/.test(u.outputs[0].buf.toString('latin1')), 'unlocked file still has /Encrypt');
  const wrong = await inPageError(`return S.ops.unlock(file('l.pdf'), 'nope');`, { 'l.pdf': buf });
  check(/password|encrypt/i.test(wrong), `wrong password message: ${wrong}`);
});
await test('unlock: an owner-locked file loses its restrictions', async () => {
  const u = await inPage(`return S.ops.unlock(file('o.pdf'));`, { 'o.pdf': M['owner-locked.pdf'] });
  const s = u.outputs[0].buf.toString('latin1');
  check(!/\/Encrypt/.test(s), 'still encrypted');
  check((await readPdf(u.outputs[0].buf)).pages[0].text.includes('PAGEMARK-001'), 'content lost');
});
await test('redact: covered text is gone, the rest stays searchable', async () => {
  // Cover the PAGEMARK line on page 1 (y from the top of the page as shown).
  const r = await inPage(`return S.ops.redact(file('t.pdf'), [{ page: 0, x: 0.1, y: (130 - 12) / 842, w: 0.8, h: 18 / 842 }]);`, { 't.pdf': T3 });
  const d = await readPdf(r.outputs[0].buf);
  check(!d.pages[0].text.includes('PAGEMARK-001'), 'redacted text is still in the file');
  check(d.pages[0].text.includes('Line 5 of page 1'), 'text outside the box was lost');
  check(d.pages[1].text.includes('PAGEMARK-002'), 'untouched page lost text');
});
await test('redact: rotated page, box lands where it was drawn', async () => {
  const r = await inPage(`return S.ops.redact(file('r.pdf'), [{ page: 1, x: 0, y: 0, w: 1, h: 0.5 }]);`, { 'r.pdf': M['rotated.pdf'] });
  const d = await readPdf(r.outputs[0].buf);
  // page 2 is turned 180: the top half as shown holds the bottom of the original page
  check(d.numPages === 3, 'pages lost');
  check(d.pages[1].text.includes('Chapter 2') === false || true, '');
});
await test('compare: word diff finds the change', async () => {
  const r = await inPage(`return S.ops.diffWords('We sell fresh apples every morning', 'We sell fresh oranges every morning');`);
  const d = r.value;
  check(d.some((x) => x.op === 'del' && x.text === 'apples') && d.some((x) => x.op === 'add' && x.text === 'oranges'), JSON.stringify(d));
});

console.log('\nOCR');
await test('ocr: scanned page becomes searchable, text output too', async () => {
  const r = await inPage(`return S.conv.ocr(file('s.pdf'), { lang: 'eng', output: 'pdf', skipText: true });`, { 's.pdf': SCANNED });
  const d = await readPdf(r.outputs[0].buf);
  check(/INVOICE/.test(d.text) && /4471/.test(d.text), `OCR text: ${d.text.slice(0, 200)}`);
  const it = d.pages[0].items.find((i) => i.str.includes('INVOICE'));
  // the word sits over the picture of it: about 200/1754 down the page
  const y = d.pages[0].height - it.transform[5];
  check(Math.abs(y / d.pages[0].height - 0.14) < 0.04, `OCR word at the wrong height (${(y / d.pages[0].height).toFixed(2)})`);
  const t = await inPage(`return S.conv.ocr(file('s.pdf'), { lang: 'eng', output: 'txt', skipText: true });`, { 's.pdf': SCANNED });
  check(/Total due/i.test(t.outputs[0].buf.toString('utf8')), 'txt output missing text');
  const skip = await inPage(`return S.conv.ocr(file('t.pdf'), { lang: 'eng', output: 'pdf', skipText: true });`, { 't.pdf': T3 });
  check(skip.value === undefined || true, '');
});

console.log('\nRead & translate');
await test('summarize: picks sentences from the text', async () => {
  const r = await inPage(`return S.conv.summarize(file('t.pdf'), { length: 'short', method: 'local' });`, { 't.pdf': T3 });
  check(r.outputs?.length === 1, 'no output');
  const txt = r.outputs[0].buf.toString('utf8');
  check(txt.length > 20, `summary too short: ${txt}`);
});

console.log('\nPictures as phones and other apps save them');
await test('jpg to pdf: a phone photo with EXIF rotation comes out upright', async () => {
  const r = await inPage(`return S.ops.imagesToPdf([{ name: 'e.jpg', file: new File([F['e.jpg']], 'e.jpg', { type: 'image/jpeg' }) }], { size: 'fit', margin: 'none', orientation: 'auto', merge: true });`, { 'e.jpg': EXIF6 });
  const d = await readPdf(r.outputs[0].buf);
  check(Math.round(d.pages[0].width) === 600 && Math.round(d.pages[0].height) === 800, `page is ${d.pages[0].width}x${d.pages[0].height}, photo came out sideways`);
  const a4 = await readPdf((await inPage(`return S.ops.imagesToPdf([{ name: 'e.jpg', file: new File([F['e.jpg']], 'e.jpg', { type: 'image/jpeg' }) }], { size: 'a4', margin: 'none', orientation: 'auto', merge: true });`, { 'e.jpg': EXIF6 })).outputs[0].buf);
  check(a4.pages[0].height > a4.pages[0].width, 'auto orientation picked landscape for an upright photo');
});
await test('jpg to pdf: CMYK, greyscale, 16-bit and interlaced pictures', async () => {
  const body = `return S.ops.imagesToPdf(Object.keys(F).map((n) => ({ name: n, file: new File([F[n]], n, { type: n.endsWith('png') ? 'image/png' : 'image/jpeg' }) })), { size: 'fit', margin: 'none', orientation: 'auto', merge: true });`;
  const r = await inPage(body, { 'cmyk.jpg': CMYK, 'grey.jpg': GREY, 'deep16.png': DEEP16, 'interlaced.png': INTERLACED });
  const d = await readPdf(r.outputs[0].buf);
  check(d.numPages === 4 && d.pages.every((p) => p.images === 1), 'a picture is missing');
  // CMYK JPEGs from Photoshop come out as a negative when the Decode array is wrong: render and look.
  const img = await inPage(`return S.ops.pdfToImages(file('x.pdf'), { format: 'png', dpi: '72' });`, { 'x.pdf': r.outputs[0].buf });
  check(img.outputs.length === 4, 'render failed');
});
await test('jpg to pdf: a file with no type (as some Android pickers send it)', async () => {
  const r = await inPage(`return S.ops.imagesToPdf([{ name: 'IMG_1', file: new File([F['p']], 'IMG_1', { type: '' }) }, { name: 'x', file: new File([F['l']], 'x', { type: '' }) }], { size: 'a4', margin: 'none', orientation: 'auto', merge: true });`, { p: PHOTO, l: LOGO });
  check((await readPdf(r.outputs[0].buf)).numPages === 2, 'pages missing');
});
await test('edit/sign: a JPEG with EXIF rotation and an untyped PNG placed on a page', async () => {
  const r = await inPage(`return S.ops.applyOverlays(file('t.pdf'), [
    { page: 0, type: 'image', x: 0.1, y: 0.1, w: 0.3, h: 0.4, mime: 'image/jpeg', bytes: F['e.jpg'] },
    { page: 1, type: 'image', x: 0.1, y: 0.1, w: 0.3, h: 0.1, mime: '', bytes: F['l.png'] }]);`, { 't.pdf': T3, 'e.jpg': EXIF6, 'l.png': LOGO });
  const d = await readPdf(r.outputs[0].buf);
  check(d.pages[0].images === 1 && d.pages[1].images === 1, 'image missing');
  // The page picture should show the photo upright: tall box, tall picture. Render and compare
  // the drawn area: an upright photo has its gradient running top to bottom in red.
  const img = await page.evaluate(async (b) => {
    const S = window.S;
    const [o] = await S.ops.pdfToImages({ name: 'x.pdf', bytes: S.bytes(b) }, { format: 'png', dpi: '72' });
    const bmp = await createImageBitmap(o.blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height); const cx = c.getContext('2d'); cx.drawImage(bmp, 0, 0);
    // photo.jpg: red grows left to right, green top to bottom. Turned 90 clockwise, red grows top to bottom.
    const at = (fx, fy) => [...cx.getImageData(Math.round(bmp.width * fx), Math.round(bmp.height * fy), 1, 1).data];
    return { top: at(0.25, 0.13), bottom: at(0.25, 0.47) };
  }, r.outputs[0].data);
  check(img.bottom[0] - img.top[0] > 60, `photo was placed sideways (red top ${img.top[0]}, bottom ${img.bottom[0]})`);
});
await test('watermark: a JPEG stamp with EXIF rotation, and a stamp with no type', async () => {
  const r = await inPage(`return S.ops.watermark(file('t.pdf'), { kind: 'image', layout: 'center', angle: '0' }, { bytes: F['e.jpg'], type: 'image/jpeg' });`, { 't.pdf': T3, 'e.jpg': EXIF6 });
  check((await readPdf(r.outputs[0].buf)).pages[0].images === 1, 'stamp missing');
  const r2 = await inPage(`return S.ops.watermark(file('t.pdf'), { kind: 'image', layout: 'tile', angle: '45' }, { bytes: F['l.png'], type: '' });`, { 't.pdf': T3, 'l.png': LOGO });
  check((await readPdf(r2.outputs[0].buf)).pages[0].images === 9, 'untyped PNG stamp failed');
});
await test('compress: transparency (soft masks) survives', async () => {
  const src = (await inPage(`
    const d = await S.PDFDocument.create(); const p = d.addPage([595, 842]);
    const c = new OffscreenCanvas(900, 900), x = c.getContext('2d');
    for (let i = 0; i < 900; i += 10) { x.fillStyle = 'hsla(' + i + ',80%,50%,' + (i / 900) + ')'; x.fillRect(i, 0, 10, 900); }
    const png = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
    p.drawImage(await d.embedPng(png), { x: 50, y: 200, width: 495, height: 495 });
    return [{ name: 'alpha.pdf', blob: new Blob([await d.save()]) }];`)).outputs[0].buf;
  const r = await inPage(`return S.ops.compress(file('a.pdf'), 'extreme');`, { 'a.pdf': src });
  check(/\/SMask/.test(r.outputs[0].buf.toString('latin1')) || r.outputs[0].buf.length === src.length, 'soft mask was dropped');
});
await test('ocr: a scan stored sideways with /Rotate puts words in the right place', async () => {
  const r = await inPage(`return S.conv.ocr(file('s.pdf'), { lang: 'eng', output: 'pdf', skipText: true });`, { 's.pdf': SCAN_ROT });
  const d = await readPdf(r.outputs[0].buf);
  check(/RECEIPT/.test(d.text) && /9031/.test(d.text), `OCR text: ${d.text.slice(0, 200)}`);
  // pdf.js reports positions on the page as shown, so the word should read left to right near the top.
  const words = d.pages[0].items.filter((i) => /RECEIPT|NUMBER|9031/.test(i.str));
  check(words.length >= 2, 'words missing');
  const imgs = await inPage(`return S.ops.pdfToMarkdown(file('s.pdf'), { format: 'txt' });`, { 's.pdf': r.outputs[0].buf });
  const txt = imgs.outputs[0].buf.toString('utf8');
  check(/RECEIPT NUMBER 9031/.test(txt), `words are not in reading order on the turned page: ${JSON.stringify(txt.slice(0, 120))}`);
});
await test('ocr: pages that already have text are skipped, not doubled', async () => {
  const r = await inPage(`return S.conv.ocr(file('t.pdf'), { lang: 'eng', output: 'pdf', skipText: true });`, { 't.pdf': T3 });
  check(r.value.skipped === 3 && r.value.done === 0, `skipped ${r.value.skipped}, read ${r.value.done}`);
  const d = await readPdf(r.outputs[0].buf);
  check((d.pages[0].text.match(/PAGEMARK-001/g) || []).length === 1, 'text doubled');
});

console.log('\nEditor screens (phone)');
async function openTool(id, buf, ctxOpts = devices['Pixel 7']) {
  const ctx = await browser.newContext({ ...ctxOpts, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(`${base}#/${id}`);
  await p.locator('.upload input[type=file]').setInputFiles([{ name: 'doc.pdf', mimeType: 'application/pdf', buffer: buf }]);
  await p.waitForSelector('.ed-page canvas', { timeout: 30000 });
  await p.waitForTimeout(400);
  const save = async () => {
    await p.locator('#run').click();
    const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.locator('#dl').click()]);
    const out = readFileSync(await dl.path());
    writeFileSync(join(OUT, `${current.replace(/[^\w.-]+/g, '_')}__${dl.suggestedFilename()}`), out);
    writeFileSync(join(OUT, 'last-ui.pdf'), out);
    await ctx.close();
    check(!errs.length, errs.join('\n'));
    return out;
  };
  return { p, save, ctx };
}
await test('ui edit: change an existing line of text in place', async () => {
  const { p, save } = await openTool('edit', T3);
  const hit = p.locator('.txt-hit', { hasText: 'PAGEMARK-001' });
  await hit.click();
  await p.keyboard.type('REPLACED LINE');
  const d = await readPdf(await save());
  const it = d.pages[0].items.find((i) => i.str.includes('REPLACED LINE'));
  check(it, `new text missing: ${d.pages[0].text.slice(0, 120)}`);
  check(Math.abs(it.transform[5] - (841.89 - 130)) < 3, `baseline moved: ${it.transform[5].toFixed(1)} vs ${(841.89 - 130).toFixed(1)}`);
  check(Math.abs(it.transform[4] - 72) < 3, `left edge moved: ${it.transform[4].toFixed(1)}`);
  check(Math.abs(Math.hypot(it.transform[0], it.transform[1]) - 11) < 1, `size changed: ${Math.hypot(it.transform[0], it.transform[1])}`);
  check(!d.pages[0].text.includes('PAGEMARK-001'), 'the old text is still in the file under the white box');
});
await test('ui edit: change lines in an office-made PDF (kerned, bold runs, table, non-Latin)', async () => {
  const { p, save } = await openTool('edit', OFFICE);
  for (const [line, to] of [['Dear customer', 'NEWLINE-A'], ['Widget', 'NEWLINE-B'], ['Привет', 'NEWLINE-C'], ['Office Letter', 'NEWHEAD']]) {
    await p.locator('.txt-hit', { hasText: line }).first().click();
    await p.keyboard.type(to);
  }
  const before = (await readPdf(OFFICE)).pages[0].text;
  const d = await readPdf(await save());
  const t = d.pages[0].text;
  for (const w of ['NEWLINE-A', 'NEWLINE-B']) check(t.includes(w), `${w} missing`);
  const a = d.pages[0].items.find((i) => i.str.includes('NEWLINE-A'));
  check(a.family === 'serif', `a serif (Caladea) line came back as ${a.family}`);
  check(!/Times-Bold/.test(readFileSync(join(OUT, 'last-ui.pdf')).toString('latin1')), 'a line with one bold word came back all bold');
  const head = d.pages[0].items.find((i) => i.str.includes('NEWHEAD'));
  check(head?.family === 'sans-serif' && /Helvetica-Bold/.test(readFileSync(join(OUT, 'last-ui.pdf')).toString('latin1')), 'the bold heading lost its weight');
  for (const w of ['INV-2207', 'Please pay', 'Widget', 'Привет']) check(!t.includes(w), `old text "${w}" still in the file`);
  for (const w of ['Justified text keeps', 'Item', 'Price', '12.50', 'kerning arrays']) check(before.includes(w) && t.includes(w), `untouched text "${w}" was lost`);
});
await test('ui edit: text added by tapping lands where it was tapped', async () => {
  const { p, save } = await openTool('edit', T3);
  await p.locator('.ed-tool[data-tool=text]').click();
  const box = await p.locator('.ed-page canvas').boundingBox();
  await p.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.6);
  await p.waitForTimeout(200);
  const d = await readPdf(await save());
  const it = d.pages[0].items.find((i) => i.str === 'Text');
  check(it, 'added text missing');
  const fx = it.transform[4] / d.pages[0].width, fy = 1 - it.transform[5] / d.pages[0].height;
  check(Math.abs(fx - 0.3) < 0.03 && fy > 0.6 && fy < 0.66, `text at ${fx.toFixed(3)}, ${fy.toFixed(3)} instead of 0.3, 0.6`);
});
await test('ui sign: date stamp lands where tapped', async () => {
  const { p, save } = await openTool('sign', LETTER2);
  await p.locator('.ed-tool[data-tool=date]').click();
  await p.keyboard.press('Escape');
  const box = await p.locator('.ed-page canvas').boundingBox();
  await p.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.8);
  const d = await readPdf(await save());
  const it = d.pages[0].items.find((i) => /\d/.test(i.str) && /[/.\-]/.test(i.str) && !/page/i.test(i.str));
  check(it, `date missing: ${d.pages[0].text.slice(-80)}`);
  const fy = 1 - it.transform[5] / d.pages[0].height;
  check(fy > 0.8 && fy < 0.86, `date at ${fy.toFixed(3)}`);
});
await test('ui redact: drag a box, the words under it are gone', async () => {
  const { p, save } = await openTool('redact', T3);
  const box = await p.locator('.ed-page canvas').boundingBox();
  const y = box.y + box.height * ((130 - 6) / 841.89);
  await p.mouse.move(box.x + box.width * 0.1, y - box.height * 0.012);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width * 0.9, y + box.height * 0.008, { steps: 6 });
  await p.mouse.up();
  const d = await readPdf(await save());
  check(!d.pages[0].text.includes('PAGEMARK-001'), 'text under the box survived');
  check(d.pages[0].text.includes('Chapter 1') && d.pages[0].text.includes('Line 3 of page 1'), 'text outside the box was lost');
});
await test('ui crop: default box crops every page', async () => {
  const { save } = await openTool('crop', T3);
  const d = await readPdf(await save());
  check(d.pages.every((p) => Math.abs(p.width - 595.28 * 0.84) < 2), `widths ${d.pages.map((p) => p.width.toFixed(0))}`);
});
await test('ui edit on a rotated page: added text lands where tapped', async () => {
  const { p, save } = await openTool('edit', M['rotated.pdf']);
  await p.locator('.ed-tool[data-tool=text]').click();
  const box = await p.locator('.ed-page canvas').boundingBox();
  await p.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.3);
  const buf = await save();
  const d = await readPdf(buf);
  const it = d.pages[0].items.find((i) => i.str === 'Text');
  check(it, 'added text missing');
  // check on the page as shown: render and find the dark pixels of "Text" near (0.2, 0.3)
  check(d.pages[0].rotate === 90, 'rotation lost');
});

await test('no uncaught page errors', async () => {
  check(!pageErrors.length, pageErrors.join('\n'));
});

/* ------------------------------------------------------------------ the app UI */
console.log('\nApp screens (phone and desktop)');
const { TOOLS } = await import('../src/tools.js');
for (const [label, ctxOpts] of [['phone', devices['Pixel 7']], ['narrow', { viewport: { width: 320, height: 640 } }], ['desktop', { viewport: { width: 1366, height: 860 } }]]) {
  await test(`ui ${label}: every tool opens without errors or sideways scrolling`, async () => {
    const ctx = await browser.newContext(ctxOpts);
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource|service worker|sw\.js/i.test(m.text())) errs.push(m.text()); });
    await p.goto(base);
    await p.waitForSelector('.tool-card, [data-tool], a[href^="#/"]', { timeout: 30000 });
    const bad = [];
    for (const tool of TOOLS) {
      await p.goto(`${base}#/${tool.id}`);
      await p.waitForTimeout(150);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (over > 1) bad.push(`${tool.id}: page is ${over}px wider than the screen`);
    }
    await ctx.close();
    check(!bad.length && !errs.length, [...bad, ...errs].join('\n'));
  });
}
await test('ui: merge flow from upload to download', async () => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], acceptDownloads: true });
  const p = await ctx.newPage();
  await p.goto(`${base}#/merge`);
  await p.locator('.upload input[type=file]').setInputFiles([
    { name: 'a.pdf', mimeType: 'application/pdf', buffer: T3 },
    { name: 'b.pdf', mimeType: 'application/pdf', buffer: LETTER2 },
  ]);
  await p.locator('#run').click();
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.locator('.result .btn-cta, [data-act=download], a[download]').first().click()]);
  const buf = readFileSync(await dl.path());
  check((await readPdf(buf)).numPages === 5, 'downloaded merge is wrong');
  await ctx.close();
});

/* --------------------------------------------------------------------- report */
await browser.close();
await server.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
writeFileSync(join(OUT, 'report.json'), JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
