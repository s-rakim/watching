// Turns LaTeX source into tokens, the way TeX reads it: control sequences, braces, math
// shifts, spaces and blank lines. Comments go here, and verbatim text is cut out whole so
// nothing inside it is read as a command.
//
// Token kinds:
//   cs      control sequence, v = name without the backslash
//   char    one character of text
//   space   one or more blanks or a single line break
//   par     a blank line
//   bgroup  {      egroup  }
//   math    $      tab     &      param  #
//   sup ^   sub _  nbsp ~
//   verb    a verbatim environment, v = its text, env = its name
//   verbin  \verb|...|, v = its text
// Every token carries its source line, for messages.

const VERBATIM_ENVS = ['verbatim', 'verbatim*', 'Verbatim', 'lstlisting', 'minted', 'comment'];
const isLetter = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '@';

export function tokenize(src) {
  const out = [];
  const n = src.length;
  let i = 0;
  let line = 1;
  const push = (k, v, extra) => out.push(extra ? { k, v, line, ...extra } : { k, v, line });
  const countLines = (a, b) => { for (let j = a; j < b; j++) if (src.charCodeAt(j) === 10) line++; };

  // After a line break: a blank line ends the paragraph. Returns the index past what was eaten.
  const afterNewline = (j) => {
    let k = j;
    let blank = false;
    for (;;) {
      let m = k;
      while (m < n && (src[m] === ' ' || src[m] === '\t' || src[m] === '\r')) m++;
      if (m < n && src[m] === '\n') { blank = true; k = m + 1; continue; }
      k = m;
      break;
    }
    return { k, blank };
  };

  while (i < n) {
    const c = src[i];
    if (c === '\\') {
      const d = src[i + 1];
      if (d === undefined) { push('char', '\\'); i++; continue; }
      if (isLetter(d)) {
        let j = i + 1;
        while (j < n && isLetter(src[j])) j++;
        const name = src.slice(i + 1, j);
        // Verbatim: \begin{verbatim} ... \end{verbatim} and \verb|...|
        if (name === 'begin') {
          const m = /^\s*\{([^}]*)\}/.exec(src.slice(j, j + 40));
          const env = m && m[1].trim();
          if (env && VERBATIM_ENVS.includes(env)) {
            let start = j + m[0].length;
            if (env === 'minted') { const lang = /^\s*(\[[^\]]*\])?\s*\{[^}]*\}/.exec(src.slice(start, start + 200)); if (lang) start += lang[0].length; }
            if (env === 'lstlisting' || env === 'Verbatim') { const opt = /^[ \t]*\[[^\]]*\]/.exec(src.slice(start, start + 400)); if (opt) start += opt[0].length; }
            const endTag = `\\end{${env}}`;
            let stop = src.indexOf(endTag, start);
            if (stop < 0) stop = n;
            let text = src.slice(start, stop);
            text = text.replace(/^[ \t]*\r?\n/, '').replace(/\r?\n[ \t]*$/, '');
            push('verb', text, { env });
            countLines(i, Math.min(n, stop + endTag.length));
            i = Math.min(n, stop + endTag.length);
            continue;
          }
        }
        if (name === 'verb') {
          let j2 = j;
          if (src[j2] === '*') j2++;
          const delim = src[j2];
          if (delim && delim !== '\n') {
            const stop = src.indexOf(delim, j2 + 1);
            const nl = src.indexOf('\n', j2 + 1);
            if (stop > 0 && (nl < 0 || stop < nl)) {
              push('verbin', src.slice(j2 + 1, stop));
              i = stop + 1;
              continue;
            }
          }
        }
        push('cs', name);
        i = j;
        // Spaces after a control word are skipped, and so is one line break.
        while (i < n && (src[i] === ' ' || src[i] === '\t' || src[i] === '\r')) i++;
        if (src[i] === '\n') {
          const { k, blank } = afterNewline(i + 1);
          line++;
          if (blank) { countLines(i + 1, k); push('par'); }
          i = k;
        }
        continue;
      }
      // control symbol: \\ \, \% \{ and so on
      push('cs', d);
      i += 2;
      if (d === '\n') line++;
      continue;
    }
    if (c === '%') {
      while (i < n && src[i] !== '\n') i++;
      // The comment eats its line break and the blanks that start the next line.
      if (i < n) {
        line++;
        i++;
        const { k, blank } = afterNewline(i);
        if (blank) { countLines(i, k); push('par'); }
        i = k;
      }
      continue;
    }
    if (c === '\n' || c === ' ' || c === '\t' || c === '\r') {
      let j = i;
      let nl = false;
      while (j < n && (src[j] === ' ' || src[j] === '\t' || src[j] === '\r')) j++;
      if (src[j] === '\n') {
        nl = true;
        const { k, blank } = afterNewline(j + 1);
        countLines(j, k);
        if (blank) { push('par'); i = k; continue; }
        j = k;
      }
      push('space', nl ? '\n' : ' ');
      i = j;
      continue;
    }
    switch (c) {
      case '{': push('bgroup'); break;
      case '}': push('egroup'); break;
      case '$': push('math', '$'); break;
      case '&': push('tab'); break;
      case '#': push('param'); break;
      case '^': push('sup'); break;
      case '_': push('sub'); break;
      case '~': push('nbsp'); break;
      default: {
        // Characters outside the BMP come in two halves; keep them together.
        const code = src.codePointAt(i);
        const ch = String.fromCodePoint(code);
        push('char', ch);
        i += ch.length;
        continue;
      }
    }
    i++;
  }
  return out;
}

/** Writes tokens back as TeX source, for MathJax. */
export function untokenize(tokens) {
  let s = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    switch (t.k) {
      case 'cs':
        s += `\\${t.v}`;
        if (isLetter(t.v[0])) {
          const nx = tokens[i + 1];
          if (nx && (nx.k === 'char' && isLetter(nx.v[0]))) s += ' ';
        }
        break;
      case 'char': s += t.v; break;
      case 'space': case 'par': s += ' '; break;
      case 'bgroup': s += '{'; break;
      case 'egroup': s += '}'; break;
      case 'math': s += '$'; break;
      case 'tab': s += '&'; break;
      case 'param': s += '#'; break;
      case 'sup': s += '^'; break;
      case 'sub': s += '_'; break;
      case 'nbsp': s += '~'; break;
      case 'verb': case 'verbin': s += `\\text{${t.v.replace(/[{}\\]/g, '')}}`; break;
      default: break;
    }
  }
  return s;
}

/** Plain text of tokens, for things like labels and file names. */
export function tokensText(tokens) {
  return tokens.map((t) => (t.k === 'char' ? t.v : t.k === 'space' ? ' ' : t.k === 'cs' ? (t.v.length === 1 && !isLetter(t.v) ? t.v : '') : t.k === 'nbsp' ? ' ' : t.k === 'sub' ? '_' : '')).join('').trim();
}
