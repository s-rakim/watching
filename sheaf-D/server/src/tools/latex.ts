import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Output, Tool, UserError, ext, needFiles, python, run, stem } from '../lib.js';

/**
 * Which TeX engine a document needs. fontspec, polyglossia and friends only work on the
 * Unicode engines, and so do letters pdfLaTeX has no fonts for (Greek and Cyrillic need
 * extra packages there, Chinese, Arabic, Hindi and the like can't be done at all).
 */
export function pickEngine(source: string, wanted?: string): 'pdf' | 'xelatex' | 'lualatex' {
  if (wanted === 'pdflatex') return 'pdf';
  if (wanted === 'xelatex' || wanted === 'lualatex') return wanted;
  const code = source.replace(/(^|[^\\])%.*$/gm, '$1');
  if (/\\usepackage(\[[^\]]*\])?\{[^}]*\b(fontspec|polyglossia|xeCJK|unicode-math|luatexja|xunicode|xltxtra)\b/.test(code)) {
    return /luatexja|\\directlua/.test(code) ? 'lualatex' : 'xelatex';
  }
  if (/\\directlua/.test(code)) return 'lualatex';
  if (/[Ͱ-ϿЀ-ӿ֐-ࣿऀ-෿฀-໿ᄀ-ᇿ぀-ヿ㐀-鿿가-힯]/.test(code)) return 'xelatex';
  return 'pdf';
}

/** The first error in a LaTeX log, said plainly enough to act on. */
export function latexError(log: string, main: string): string {
  const missing = log.match(/! LaTeX Error: File `([^']+)' not found/);
  if (missing) {
    return `LaTeX couldn't find ${missing[1]}. If it's your own file, put it in a .zip with ${main}; if it's a package, it isn't installed on this server.`;
  }
  const m = log.match(/^! (.+)$/m);
  if (!m) return `${main} didn't compile. Check it builds on your own machine.`;
  const after = log.slice(log.indexOf(m[0]));
  const line = after.match(/^l\.(\d+)/m);
  return `LaTeX stopped${line ? ` at line ${line[1]}` : ''}: ${m[1].replace(/\.$/, '')}.`;
}

export const latexToPdf: Tool = async (job) => {
  needFiles(job, 1, '.tex or .zip');
  const outs: Output[] = [];
  for (const [i, file] of job.files.entries()) {
    const dir = path.join(job.dir, `tex-${i}`);
    await fs.mkdir(dir, { recursive: true });
    let main: string;
    if (ext(file.name) === 'zip') {
      try {
        main = (await python('unzip_safe.py', [file.path, dir])).stdout.trim();
      } catch (err: any) {
        if (err?.code === 2) throw new UserError(`${file.name} has no .tex file with \\documentclass in it.`);
        throw new UserError(`${file.name} could not be unpacked.`);
      }
    } else {
      main = `${stem(file.name).replace(/[^\w.-]+/g, '_') || 'document'}.tex`;
      await fs.copyFile(file.path, path.join(dir, main));
    }
    const source = await fs.readFile(path.join(dir, main), 'utf8');
    if (!/\\documentclass|\\begin\{document\}/.test(source)) throw new UserError(`${file.name} doesn't look like a LaTeX document.`);
    const engine = pickEngine(source, job.opts.engine);
    const workDir = path.dirname(path.join(dir, main));
    try {
      await run(
        'latexmk',
        [`-${engine}`, '-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', '-f-', path.basename(main)],
        {
          cwd: workDir,
          timeout: 4 * 60 * 1000,
          // No shell escape, no reading files outside the project, no writing outside it.
          env: { ...process.env, openin_any: 'p', openout_any: 'p', shell_escape: 'f', TEXMFOUTPUT: workDir, max_print_line: '1000' },
        },
      );
    } catch (err: any) {
      if (err instanceof UserError) throw err;
      let log = '';
      try {
        log = await fs.readFile(path.join(workDir, `${path.basename(main, '.tex')}.log`), 'utf8');
      } catch {
        /* no log */
      }
      throw new UserError(latexError(log, path.basename(main)));
    }
    const pdf = path.join(workDir, `${path.basename(main, '.tex')}.pdf`);
    const name = `${stem(ext(file.name) === 'zip' ? file.name : main)}.pdf`;
    const out = job.out(`${outs.length}-${name}`);
    await fs.copyFile(pdf, out);
    outs.push({ path: out, name });
  }
  return outs;
};

export const pdfToLatex: Tool = async (job) => {
  needFiles(job, 1, 'PDF');
  const outs: Output[] = [];
  for (const file of job.files) {
    const name = `${stem(file.name)}.tex`;
    const out = job.out(`${outs.length}-${name}`);
    try {
      await python('pdf_to_latex.py', [file.path, out, stem(file.name)]);
    } catch (err: any) {
      if (/notext/.test(String(err?.stderr ?? err?.message))) throw new UserError(`${file.name} has no text layer to read. Run OCR on it first.`);
      if (/password|encrypt/i.test(String(err?.stderr ?? err?.message))) throw new UserError('This PDF is password protected. Unlock it first, then try again.');
      throw err;
    }
    outs.push({ path: out, name });
  }
  return outs;
};
