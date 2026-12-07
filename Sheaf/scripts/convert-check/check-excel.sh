#!/bin/sh
# PDF to Excel round trip: builds PDFs of known tables, converts them with the real code, and
# scores every cell. Needs python3 with reportlab and openpyxl; LibreOffice and Playwright's
# Chromium add more cases when they are there. Pass --sheaf-d to score Sheaf-D's converter
# (needs pdfplumber) as well.
set -e
here=$(cd "$(dirname "$0")" && pwd)
dir=$(mktemp -d)
python3 "$here/make_cases.py" "$dir" >/dev/null
node "$here/make_chrome.mjs" "$dir" 2>/dev/null || echo "(no Chromium: skipping the Chrome cases)"
cd "$here/../.."
node --import ./scripts/convert-check/register.mjs scripts/convert-check/run.mjs "$dir" 2>/dev/null
echo "Sheaf:"
python3 "$here/check.py" "$dir"
if [ "$1" = "--sheaf-d" ]; then
  rm -f "$dir"/*.xlsx
  for f in "$dir"/*.pdf; do python3 "$here/../../../sheaf-D/server/py/pdf_to_xlsx.py" "$f" "${f%.pdf}.xlsx"; done
  echo "Sheaf-D:"
  python3 "$here/check.py" "$dir"
fi
rm -rf "$dir"
