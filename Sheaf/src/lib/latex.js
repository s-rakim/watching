// PDF to LaTeX: the same reading-order blocks that PDF to Markdown and flowing Word use
// (headings by font size, lists, paragraphs), written out as a .tex file that compiles
// with pdfLaTeX, XeLaTeX or LuaLaTeX.

const SPECIAL = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', $: '\\$', '&': '\\&', '#': '\\#', '%': '\\%', _: '\\_', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}' };

/** Escapes text so LaTeX prints it as it reads. */
export function texEscape(s) {
  return String(s)
    .replace(/[\ufb00-\ufb06]/g, (c) => ['ff', 'fi', 'fl', 'ffi', 'ffl', 'st', 'st'][c.charCodeAt(0) - 0xfb00])
    .replace(/[\\{}$&#%_^~]/g, (c) => SPECIAL[c])
    // Typographic quotes and dashes have LaTeX spellings every engine understands.
    .replace(/[“”]/g, (c) => (c === '“' ? '``' : "''"))
    .replace(/‘/g, '`').replace(/’/g, "'")
    .replace(/—/g, '---').replace(/–/g, '--')
    .replace(/ /g, '~').replace(/…/g, '\\ldots{}')
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, '');
}

// Letters outside Latin, Greek and Cyrillic need a Unicode engine and a font that has them.
const WIDE = /[֐-ࣿऀ-෿฀-໿ᄀ-ᇿ぀-ヿ㐀-鿿가-힯]/;

export function blocksToLatex(blocks, { title = '', paper = 'a4paper' } = {}) {
  const text = blocks.filter((b) => b.text).map((b) => b.text).join(' ');
  const greekOrCyrillic = /[Ͱ-ϿЀ-ӿ]/.test(text);
  const body = [];
  let list = null;
  const close = () => { if (list) { body.push(`\\end{${list}}`, ''); list = null; } };
  let page = 1;
  for (const b of blocks) {
    if (b.t === 'li') {
      const kind = b.marker ? 'enumerate' : 'itemize';
      if (list !== kind) { close(); body.push(`\\begin{${kind}}`); list = kind; }
      body.push(`  \\item ${texEscape(b.text)}`);
      continue;
    }
    close();
    if (b.t === 'h') body.push(`\\${['section', 'subsection', 'subsubsection'][b.level - 1] || 'paragraph'}*{${texEscape(b.text)}}`, '');
    else if (b.t === 'p') body.push(texEscape(b.text), '');
    else if (b.t === 'page') body.push(`% ---- end of page ${page++} ----`, '');
  }
  close();
  while (body.length && (body[body.length - 1] === '' || body[body.length - 1].startsWith('% ----'))) body.pop();
  const head = [
    `% Made from ${title || 'a PDF'} by Sheaf. The words, headings and lists are kept; pictures and`,
    '% tables are not. Compiles with pdfLaTeX, XeLaTeX or LuaLaTeX.',
    WIDE.test(text) ? '% This text has letters pdfLaTeX has no fonts for: compile it with XeLaTeX or LuaLaTeX.'
      : greekOrCyrillic ? '% Greek or Cyrillic text: compile with XeLaTeX or LuaLaTeX, or install the TeX Live greek/cyrillic packages for pdfLaTeX.' : null,
    `\\documentclass[11pt,${paper}]{article}`,
    '\\usepackage{iftex}',
    '\\ifPDFTeX',
    '  \\usepackage[utf8]{inputenc}',
    `  \\usepackage[${greekOrCyrillic ? 'T2A,LGR,' : ''}T1]{fontenc}`,
    greekOrCyrillic ? '  \\usepackage[greek,russian,english]{babel}' : null,
    '  \\usepackage{lmodern}',
    '\\else',
    '  \\usepackage{fontspec}',
    WIDE.test(text) || greekOrCyrillic ? String.raw`  \IfFontExistsTF{Noto Serif}{\setmainfont{Noto Serif}}{\IfFontExistsTF{DejaVu Serif}{\setmainfont{DejaVu Serif}}{}}% a font with these letters` : null,
    '\\fi',
    '\\usepackage[margin=2.5cm]{geometry}',
    '\\usepackage{parskip}',
    '\\usepackage[hidelinks]{hyperref}',
    title ? `\\hypersetup{pdftitle={${texEscape(title)}}}` : null,
    '',
    '\\begin{document}',
    '',
    ...body,
    '',
    '\\end{document}',
    '',
  ];
  return head.filter((l) => l !== null).join('\n');
}
