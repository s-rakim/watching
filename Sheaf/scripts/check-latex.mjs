// Compiles scripts/latex/sample.tex and every template, then a few hundred broken copies of
// them (stray braces, unclosed math, runaway macros...). Fails if any run throws, takes too
// long, or gives no PDF, and if the sample loses a feature it used to have.
// Run with `npm run test:latex`.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { compileLatex } from '../src/lib/latex/index.js';
import { TEMPLATES } from '../src/lib/latex/templates.js';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const loadFont = async (k) => readFileSync(here(`../src/lib/latex/fonts/${k}.ttf`));
const failures = [];
const fail = (m) => { failures.push(m); console.log(`  ✗ ${m}`); };

const sample = readFileSync(here('./latex/sample.tex'), 'utf8');
const r = await compileLatex(sample, { loadFont });
if (r.pages !== 3) fail(`sample.tex: expected 3 pages, got ${r.pages}`);
if (r.warnings.length) fail(`sample.tex: unexpected notes: ${r.warnings.map((w) => w.msg).join('; ')}`);
const doc = await PDFDocument.load(r.pdf);
const links = doc.getPages().reduce((n, p) => n + (p.node.lookup(PDFName.of('Annots'))?.size() || 0), 0);
// the long URL wraps onto a second line, so it is two link areas; \href is one
if (links !== 3) fail(`sample.tex: expected 3 links, found ${links}`);
console.log(`  ✓ sample.tex: ${r.pages} pages, ${r.pdf.length} bytes`);

for (const [k, t] of Object.entries(TEMPLATES)) {
  const out = await compileLatex(t.src, { loadFont });
  if (out.warnings.length) fail(`${k} template: ${out.warnings.map((w) => w.msg).join('; ')}`);
  else console.log(`  ✓ ${k} template`);
}

const bits = ['{', '}', '$', '$$', '\\', '\\\\', '&', '#', '^', '_', '%', '~', '\\begin{itemize}', '\\end{itemize}', '\\item', '\\[', '\\]',
  '\\begin{tabular}{l', '\\end{tabular}', '\\begin{align}', '\\newcommand{\\a}{\\a}', '\\def\\b#1{#1#1\\b{#1}}\\b{x}', '\n\n', '\\section',
  '\\footnote{', '\\verb', '\\begin{verbatim}', '\\multicolumn{3}{c}{x}', '\\caption{', '\\label{', '\\ref{', 'ç日本🙂', '\\includegraphics{a.png}',
  '\\begin{figure}', '\\end{document}', '\\begin{document}', '\\hfill', '\\\\[3pt]', '\\begin{thebibliography}{9}\\bibitem{a}', '\\cite{a}',
  '\\textbf{', '\\rule{1cm}{2cm}', '\\vspace{-50cm}', '\\hspace{20cm}', '\\fbox{', '\\begin{enumerate}[label=(\\alph*)]', '\\tableofcontents',
  '\\pageref{x}', '\\maketitle', '\\title{', '\\begin{proof}', '\\newenvironment{z}{\\begin{z}}{}\\begin{z}'];
const seeds = [sample, ...Object.values(TEMPLATES).map((t) => t.src)];
let seed = 12345;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
const N = Number(process.env.LATEX_FUZZ || 300);
let slow = 0;
for (let i = 0; i < N; i++) {
  let s = seeds[rnd(seeds.length)];
  for (let j = 1 + rnd(6); j > 0; j--) {
    const at = rnd(s.length + 1);
    s = rnd(3) === 0 ? s.slice(0, at) + s.slice(at + 1 + rnd(20)) : s.slice(0, at) + bits[rnd(bits.length)] + s.slice(at);
  }
  const t0 = Date.now();
  try {
    const out = await compileLatex(s, { loadFont });
    if (Date.now() - t0 > 5000) { slow++; fail(`broken copy ${i} took ${Date.now() - t0} ms`); }
    if (!out.pdf || out.pdf.length < 200) fail(`broken copy ${i} gave no PDF`);
  } catch (e) {
    fail(`broken copy ${i} crashed: ${e.message}`);
  }
}
console.log(`  ✓ ${N} broken copies compiled${slow ? `, ${slow} slow` : ''}`);

if (failures.length) { console.log(`\n${failures.length} problem(s)`); process.exit(1); }
console.log('\nLaTeX compiles cleanly.');
