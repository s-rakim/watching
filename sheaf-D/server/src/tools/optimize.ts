import { promises as fs } from 'node:fs';
import { Output, Tool, UserError, needFiles, python, qpdf, run, stem } from '../lib.js';

const LEVELS: Record<string, { preset: string; dpi: number; quality: number }> = {
  extreme: { preset: '/screen', dpi: 72, quality: 50 },
  recommended: { preset: '/ebook', dpi: 150, quality: 72 },
  light: { preset: '/printer', dpi: 300, quality: 85 },
};

/** The words of a PDF as pdftotext reads them, with spacing ignored. Null if it can't tell. */
async function textOf(file: string): Promise<string | null> {
  try {
    const { stdout } = await run('pdftotext', ['-enc', 'UTF-8', file, '-'], { timeout: 120_000 });
    return stdout.replace(/\s+/g, '');
  } catch {
    return null;
  }
}

export const compress: Tool = async (job) => {
  needFiles(job, 1, 'PDF');
  const level = LEVELS[job.opts.level] ?? LEVELS.recommended;
  const outs: Output[] = [];
  for (const file of job.files) {
    const name = `${stem(file.name)}-compressed.pdf`;
    const out = job.out(`${outs.length}-${name}`);
    await run('gs', [
      '-sDEVICE=pdfwrite',
      '-dCompatibilityLevel=1.6',
      `-dPDFSETTINGS=${level.preset}`,
      '-dNOPAUSE',
      '-dQUIET',
      '-dBATCH',
      '-dSAFER',
      '-dDetectDuplicateImages=true',
      '-dCompressFonts=true',
      '-dSubsetFonts=true',
      '-dDownsampleColorImages=true',
      '-dDownsampleGrayImages=true',
      '-dDownsampleMonoImages=true',
      `-dColorImageResolution=${level.dpi}`,
      `-dGrayImageResolution=${level.dpi}`,
      `-dMonoImageResolution=${Math.max(level.dpi, 300)}`,
      // gs leaves pictures alone until they are 1.5 times the target, so a 200 dpi scan
      // was never touched at 150 dpi and came out bigger after re-encoding
      '-dColorImageDownsampleThreshold=1.1',
      '-dGrayImageDownsampleThreshold=1.1',
      '-dMonoImageDownsampleThreshold=1.1',
      '-dColorImageDownsampleType=/Bicubic',
      '-dGrayImageDownsampleType=/Bicubic',
      `-sOutputFile=${out}`,
      file.path,
    ]).catch((err) => {
      if (/password/i.test(String(err?.stderr ?? err?.message))) {
        throw new UserError('This PDF is password protected. Unlock it first, then try again.');
      }
      throw err;
    });
    // Ghostscript rewrites every font, and with some it loses which glyph is which letter:
    // "fi" ligatures turn into other characters, or a whole font stops copying as text. If
    // the words read differently afterwards, shrink only the pictures instead.
    const [textBefore, textAfter] = await Promise.all([textOf(file.path), textOf(out)]);
    if (textBefore !== null && textBefore !== textAfter) {
      const safe = job.out(`${outs.length}-images-only.pdf`);
      try {
        await python('compress_images.py', [file.path, safe, String(level.dpi), String(level.quality)]);
        await fs.copyFile(safe, out);
      } catch {
        await fs.copyFile(file.path, out);
      }
    }
    // Already-tight files can come out bigger. Hand back the original then.
    const [before, after] = await Promise.all([fs.stat(file.path), fs.stat(out)]);
    if (after.size >= before.size) await fs.copyFile(file.path, out);
    outs.push({ path: out, name });
  }
  return outs;
};

export const repair: Tool = async (job) => {
  needFiles(job, 1, 'PDF');
  const outs: Output[] = [];
  for (const file of job.files) {
    const name = `${stem(file.name)}-repaired.pdf`;
    const out = job.out(`${outs.length}-${name}`);
    const attempts: Array<() => Promise<unknown>> = [
      () => qpdf([file.path, out]),
      () => run('gs', ['-o', out, '-sDEVICE=pdfwrite', '-dPDFSETTINGS=/prepress', '-dQUIET', '-dSAFER', file.path]),
      () => run('pdftocairo', ['-pdf', file.path, out]),
    ];
    let fixed = false;
    for (const attempt of attempts) {
      try {
        await attempt();
        const stat = await fs.stat(out);
        if (stat.size > 0) {
          fixed = true;
          break;
        }
      } catch (err) {
        if (err instanceof UserError) throw err;
      }
    }
    if (!fixed) throw new UserError(`${file.name} is too damaged to recover.`);
    outs.push({ path: out, name });
  }
  return outs;
};

export const ocr: Tool = async (job) => {
  needFiles(job, 1, 'PDF');
  const langs = (Array.isArray(job.opts.languages) ? job.opts.languages : [job.opts.languages || 'eng'])
    .map((l: string) => String(l).replace(/[^a-z_]/gi, ''))
    .filter(Boolean);
  const outs: Output[] = [];
  for (const file of job.files) {
    const name = `${stem(file.name)}-ocr.pdf`;
    const out = job.out(`${outs.length}-${name}`);
    const args = ['-l', langs.join('+') || 'eng', '--output-type', 'pdf', '--optimize', '1'];
    args.push(job.opts.redo ? '--force-ocr' : '--skip-text');
    if (job.opts.deskew) args.push('--deskew');
    if (job.opts.rotate) args.push('--rotate-pages');
    args.push(file.path, out);
    await ocrmypdf(args);
    outs.push({ path: out, name });
  }
  return outs;
};

export const pdfa: Tool = async (job) => {
  needFiles(job, 1, 'PDF');
  const level = ['1', '2', '3'].includes(String(job.opts.level)) ? String(job.opts.level) : '2';
  const outs: Output[] = [];
  for (const file of job.files) {
    const name = `${stem(file.name)}-pdfa.pdf`;
    const out = job.out(`${outs.length}-${name}`);
    // No recognition pass here, only the archival conversion.
    await ocrmypdf(['--skip-text', '--tesseract-timeout', '0', '--output-type', `pdfa-${level}`, file.path, out]);
    outs.push({ path: out, name });
  }
  return outs;
};

async function ocrmypdf(args: string[]) {
  try {
    await run(process.env.OCRMYPDF_BIN || 'ocrmypdf', ['--quiet', ...args], { okCodes: [0, 10], timeout: 30 * 60 * 1000 });
  } catch (err: any) {
    const text = String(err?.stderr ?? err?.message ?? '');
    if (/EncryptedPdfError|encrypted/i.test(text)) {
      throw new UserError('This PDF is password protected. Unlock it first, then try again.');
    }
    if (/does not have language data|MissingDependency.*lang/i.test(text)) {
      throw new UserError('That language pack is not installed for Tesseract.');
    }
    throw err;
  }
}
