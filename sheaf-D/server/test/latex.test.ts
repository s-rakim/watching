import assert from 'node:assert/strict';
import { test } from 'node:test';
import { latexError, pickEngine } from '../src/tools/latex.js';

test('plain documents use pdfLaTeX, fontspec and non-Latin text use XeLaTeX', () => {
  assert.equal(pickEngine('\\documentclass{article}\\begin{document}Hi\\end{document}'), 'pdf');
  assert.equal(pickEngine('\\usepackage{fontspec}'), 'xelatex');
  assert.equal(pickEngine('\\usepackage[no-math]{fontspec,xunicode}'), 'xelatex');
  assert.equal(pickEngine('Привет'), 'xelatex');
  assert.equal(pickEngine('\\usepackage{luatexja}'), 'lualatex');
  // a commented-out package doesn't count
  assert.equal(pickEngine('% \\usepackage{fontspec}\nHi'), 'pdf');
  assert.equal(pickEngine('Привет', 'pdflatex'), 'pdf');
});

test('the first error in the log is reported with its line', () => {
  const log = 'stuff\n! Undefined control sequence.\nl.12 \\foo\n               bar\n';
  assert.equal(latexError(log, 'a.tex'), 'LaTeX stopped at line 12: Undefined control sequence.');
  assert.match(latexError("! LaTeX Error: File `fig.png' not found.", 'a.tex'), /couldn't find fig\.png/);
  assert.match(latexError('', 'a.tex'), /didn't compile/);
});
