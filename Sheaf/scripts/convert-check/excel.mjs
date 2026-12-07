// One PDF through PDF to Excel, for poking at a single file:
// node --import ./scripts/convert-check/register.mjs scripts/convert-check/excel.mjs in.pdf [tables|pages|one] out.xlsx
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
const { pdfToExcel } = await import('../../src/lib/convert.js');
const [file, layout = 'tables', out] = process.argv.slice(2);
const [res] = await pdfToExcel({ name: basename(file), bytes: new Uint8Array(readFileSync(file)) }, { layout });
const buf = Buffer.from(await res.blob.arrayBuffer());
if (out) writeFileSync(out, buf); else process.stdout.write(buf);
