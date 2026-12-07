// Converts every PDF in a folder with the real PDF to Excel code, writing <name>.xlsx beside it.
// node --import ./scripts/convert-check/register.mjs scripts/convert-check/run.mjs CASE_DIR [layout]
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const { pdfToExcel } = await import('../../src/lib/convert.js');
const [dir, layout = 'tables'] = process.argv.slice(2);
for (const f of readdirSync(dir).filter((n) => n.endsWith('.pdf'))) {
  try {
    const [res] = await pdfToExcel({ name: f, bytes: new Uint8Array(readFileSync(join(dir, f))) }, { layout });
    writeFileSync(join(dir, f.replace(/\.pdf$/, '.xlsx')), Buffer.from(await res.blob.arrayBuffer()));
  } catch (e) { console.error(f, e.message); }
}
