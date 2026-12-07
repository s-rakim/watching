// Chrome printing HTML tables to PDF, ruled and bare, as more round-trip cases.
// node scripts/convert-check/make_chrome.mjs OUT_DIR
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const out = process.argv[2];
let seed = 11;
const rnd = (a, b) => { seed = (seed * 16807) % 2147483647; return a + (seed % (b - a + 1)); };
const browser = await chromium.launch();
for (const [name, ruled] of [['chrome_ruled', true], ['chrome_bare', false]]) {
  const data = [['City', 'Population', 'Area km2', 'Mayor']];
  for (let i = 1; i <= 70; i++) data.push([`Town ${i}`, rnd(1000, 9000000), rnd(50, 9000) / 10, ['A. Otieno', 'B. Wanjiru', 'C. Mutua'][i % 3]]);
  const td = ruled ? 'border:1px solid #333;padding:2px 6px' : 'padding:2px 8px';
  const cell = (c) => `<td style="${td}">${typeof c === 'number' ? c.toLocaleString('en-US') : c}</td>`;
  const html = `<html><body style="font:11px Arial"><h2>Towns</h2><table style="border-collapse:collapse">${data.map((r) => `<tr>${r.map(cell).join('')}</tr>`).join('')}</table></body></html>`;
  const page = await browser.newPage();
  await page.setContent(html);
  await page.pdf({ path: join(out, `${name}.pdf`), format: 'A4' });
  writeFileSync(join(out, `${name}.json`), JSON.stringify([[['Towns'], ...data]]));
}
await browser.close();
