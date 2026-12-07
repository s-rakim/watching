// Reads a LaTeX document into blocks (paragraphs, headings, lists, displayed equations,
// tables...) made of inline atoms (styled text, inline math, references). Layout turns that
// into pages. It never throws on bad input: anything it can't follow becomes a warning with a
// line number, and the rest of the document still comes out.
import { tokenize, untokenize, tokensText } from './lexer.js';

/* ------------------------------------------------------------------ tables */

const SYMBOLS = {
  ldots: '…', dots: '…', textellipsis: '…', textbackslash: '\\', textasciitilde: '~', textasciicircum: '^', textbar: '|',
  textless: '<', textgreater: '>', textendash: '–', textemdash: '—', textquoteleft: '‘', textquoteright: '’',
  textquotedblleft: '“', textquotedblright: '”', textbullet: '•', textdagger: '†', dag: '†', ddag: '‡', textdaggerdbl: '‡',
  S: '§', P: '¶', textsection: '§', textparagraph: '¶', copyright: '©', textcopyright: '©', textregistered: '®', texttrademark: '™',
  pounds: '£', textsterling: '£', euro: '€', texteuro: '€', textdegree: '°', ss: 'ß', SS: 'SS', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ',
  o: 'ø', O: 'Ø', aa: 'å', AA: 'Å', l: 'ł', L: 'Ł', i: 'ı', j: 'ȷ', textperiodcentered: '·', textasteriskcentered: '∗',
  guillemotleft: '«', guillemotright: '»', guillemetleft: '«', guillemetright: '»', quotedblbase: '„', quotesinglbase: '‚',
  textexclamdown: '¡', textquestiondown: '¿', textyen: '¥', textcent: '¢', textmu: 'µ', textonehalf: '½', textonequarter: '¼',
  textthreequarters: '¾', texttimes: '×', textdiv: '÷', textpm: '±', textminus: '−', slash: '/', textunderscore: '_',
  textbraceleft: '{', textbraceright: '}', textdollar: '$', textpercent: '%', textampersand: '&', textnumero: '№',
  textregistered: '®', textordfeminine: 'ª', textordmasculine: 'º', textcelsius: '℃', textohm: 'Ω', checkmark: '✓',
  textasciigrave: '`', textquotesingle: "'", textquotedbl: '"', NG: 'Ŋ', ng: 'ŋ', DH: 'Ð', dh: 'ð', TH: 'Þ', th: 'þ', DJ: 'Đ', dj: 'đ',
};
const CONTROL_SYMBOLS = { '%': '%', '&': '&', $: '$', '#': '#', _: '_', '{': '{', '}': '}', '|': '‖' };
const ACCENTS = { "'": '́', '`': '̀', '^': '̂', '"': '̈', '~': '̃', '=': '̄', '.': '̇',
  u: '̆', v: '̌', H: '̋', c: '̧', d: '̣', b: '̱', r: '̊', k: '̨', t: '͡' };
const SIZES = ['tiny', 'scriptsize', 'footnotesize', 'small', 'normalsize', 'large', 'Large', 'LARGE', 'huge', 'Huge'];

// Paper sizes in PDF points.
const PAPERS = {
  letterpaper: [612, 792], a4paper: [595.28, 841.89], a5paper: [419.53, 595.28], b5paper: [498.9, 708.66],
  legalpaper: [612, 1008], executivepaper: [522, 756], a3paper: [841.89, 1190.55],
};

export const COLORS = {
  black: [0, 0, 0], white: [1, 1, 1], red: [1, 0, 0], green: [0, 1, 0], blue: [0, 0, 1], cyan: [0, 1, 1], magenta: [1, 0, 1],
  yellow: [1, 1, 0], gray: [0.5, 0.5, 0.5], grey: [0.5, 0.5, 0.5], darkgray: [0.25, 0.25, 0.25], lightgray: [0.75, 0.75, 0.75],
  brown: [0.75, 0.5, 0.25], lime: [0.75, 1, 0], olive: [0.5, 0.5, 0], orange: [1, 0.5, 0], pink: [1, 0.75, 0.75],
  purple: [0.75, 0, 0.25], teal: [0, 0.5, 0.5], violet: [0.5, 0, 0.5], darkblue: [0, 0, 0.55], darkred: [0.55, 0, 0], darkgreen: [0, 0.39, 0],
  navy: [0, 0, 0.5], maroon: [0.5, 0, 0],
};

const INLINE_STYLE_CMDS = {
  textbf: { b: true }, textit: { i: true }, textsl: { i: true }, texttt: { fam: 'mono' }, textsf: { fam: 'sans' },
  textrm: { fam: 'serif' }, textsc: { sc: true }, textup: { i: false, sc: false }, textmd: { b: false }, textnormal: { fam: 'serif', b: false, i: false, sc: false },
  underline: { ul: true }, uline: { ul: true }, emph: 'emph', mbox: {}, hbox: {}, makebox: {}, text: {}, textnormalfont: {},
};
const DECLARATIONS = {
  bfseries: { b: true }, bf: { b: true }, itshape: { i: true }, it: { i: true }, slshape: { i: true }, sl: { i: true }, em: 'emph',
  ttfamily: { fam: 'mono' }, tt: { fam: 'mono' }, sffamily: { fam: 'sans' }, sf: { fam: 'sans' }, rmfamily: { fam: 'serif' }, rm: { fam: 'serif' },
  scshape: { sc: true }, sc: { sc: true }, upshape: { i: false, sc: false }, mdseries: { b: false }, normalfont: { fam: 'serif', b: false, i: false, sc: false },
};
// Commands that are fine to drop without a word: layout hints that don't change what is printed.
const SILENT = new Set(['protect', 'relax', 'nobreak', 'allowbreak', 'smallbreak', 'medbreak', 'bigbreak', 'goodbreak', 'nopagebreak', 'sloppy', 'fussy',
  'frenchspacing', 'nonfrenchspacing', 'normalsize', 'selectfont', 'leavevmode', 'null', 'strut', 'ignorespaces', 'unskip', 'phantomsection',
  'raggedbottom', 'flushbottom', 'onecolumn', 'balance', 'FloatBarrier', 'hypersetup', 'graphicspath', 'bibliographystyle', 'linespread', 'renewcommand',
  'urlstyle', 'pagenumbering', 'markboth', 'markright', 'addcontentsline', 'index', 'makeindex', 'printindex', 'centerline', 'frenchspacing',
  'itemsep', 'parsep', 'topsep', 'tightlist', 'sffamily', 'noindent', 'maketitle', 'clearpage', 'hss', 'xspace', '@', '/', '-', 'kern', 'ignorespacesafterend',
  'captionsetup', 'setlist', 'onehalfspacing', 'doublespacing', 'singlespacing', 'restoregeometry', 'newgeometry', 'listoffigures', 'listoftables']);

const DISPLAY_ENVS = {
  equation: { numbered: true, wrap: null }, 'equation*': { numbered: false, wrap: null }, displaymath: { numbered: false, wrap: null },
  align: { numbered: true, wrap: 'align*', rows: true }, 'align*': { numbered: false, wrap: 'align*', rows: true },
  gather: { numbered: true, wrap: 'gather*', rows: true }, 'gather*': { numbered: false, wrap: 'gather*', rows: true },
  flalign: { numbered: true, wrap: 'flalign*', rows: true }, 'flalign*': { numbered: false, wrap: 'flalign*', rows: true },
  alignat: { numbered: true, wrap: 'alignat*', rows: true, arg: true }, 'alignat*': { numbered: false, wrap: 'alignat*', rows: true, arg: true },
  eqnarray: { numbered: true, wrap: 'eqnarray*', rows: true }, 'eqnarray*': { numbered: false, wrap: 'eqnarray*', rows: true },
  multline: { numbered: true, wrap: 'multline*', last: true }, 'multline*': { numbered: false, wrap: 'multline*' },
  math: { inline: true },
};
const LIST_ENVS = new Set(['itemize', 'enumerate', 'description', 'compactitem', 'compactenum', 'inparaenum', 'asparaenum', 'asparaitem']);
const ALIGN_ENVS = { center: 'center', flushleft: 'left', flushright: 'right', centering: 'center' };
const QUOTE_ENVS = new Set(['quote', 'quotation', 'verse']);
const TABULAR_ENVS = new Set(['tabular', 'tabular*', 'tabularx', 'longtable', 'tabu', 'array']);

/* ------------------------------------------------------------------ helpers */

/** Lengths come back as { pt, tw }: points plus a share of the text width, known at layout. */
export function parseLength(text, em = 10) {
  const s = String(text || '').replace(/\s+/g, '');
  if (!s) return null;
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)?)\\?(pt|bp|cm|mm|in|pc|em|ex|px|sp|dd|cc|textwidth|linewidth|columnwidth|hsize|paperwidth|textheight|baselineskip|fill|stretch)?/.exec(s);
  if (!m || (!m[1] && !m[2])) return null;
  const f = m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : Number(m[1]);
  if (!Number.isFinite(f)) return null;
  const unit = m[2] || 'pt';
  const per = { pt: 1, bp: 1, cm: 28.3465, mm: 2.83465, in: 72, pc: 12, em, ex: em * 0.43, px: 0.75, sp: 1 / 65536, dd: 1.07, cc: 12.84, baselineskip: em * 1.2 };
  if (unit in per) return { pt: f * per[unit], tw: 0 };
  if (unit === 'textheight') return { pt: 0, tw: 0, th: f };
  if (unit === 'paperwidth') return { pt: 0, tw: f * 1.4 };
  if (unit === 'fill' || unit === 'stretch') return { pt: 0, tw: 0, fill: true };
  return { pt: 0, tw: f };
}

function mix(a, b, f) { return a.map((v, i) => v * f + b[i] * (1 - f)); }

/** xcolor names, including mixes like red!50 and red!30!blue. */
export function parseColor(spec, custom = {}) {
  const parts = String(spec).trim().split('!');
  const base = (n) => custom[n.trim()] || COLORS[n.trim()];
  let col = base(parts[0]);
  if (!col) return null;
  for (let k = 1; k < parts.length; k += 2) {
    const pct = Number(parts[k]);
    if (!Number.isFinite(pct)) break;
    const other = parts[k + 1] !== undefined ? base(parts[k + 1]) : COLORS.white;
    if (!other) break;
    col = mix(col, other, Math.max(0, Math.min(100, pct)) / 100);
  }
  return col;
}

function colorFromModel(model, values) {
  const v = String(values).split(/[\s,]+/).filter(Boolean).map(Number);
  switch (model.trim()) {
    case 'rgb': return v.length === 3 && v.every(Number.isFinite) ? v.map((x) => Math.max(0, Math.min(1, x))) : null;
    case 'RGB': return v.length === 3 && v.every(Number.isFinite) ? v.map((x) => Math.max(0, Math.min(255, x)) / 255) : null;
    case 'gray': return v.length === 1 && Number.isFinite(v[0]) ? [v[0], v[0], v[0]] : null;
    case 'HTML': {
      const h = String(values).trim().replace(/^#/, '');
      if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
      const n = parseInt(h, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((x) => x / 255);
    }
    case 'cmyk': {
      if (v.length !== 4 || !v.every(Number.isFinite)) return null;
      const [c, m, y, k] = v;
      return [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
    }
    default: return null;
  }
}

const roman = (n) => {
  let s = '';
  for (const [v, r] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]) {
    while (n >= v) { s += r; n -= v; }
  }
  return s;
};
const alph = (n) => (n >= 1 && n <= 26 ? String.fromCharCode(96 + n) : String(n));
export const formatters = { arabic: String, roman, Roman: (n) => roman(n).toUpperCase(), alph, Alph: (n) => alph(n).toUpperCase() };

function textReplace(s) {
  return s.replace(/---/g, '—').replace(/--/g, '–').replace(/``/g, '“').replace(/''/g, '”').replace(/`/g, '‘').replace(/'/g, '’')
    .replace(/!‘/g, '¡').replace(/\?‘/g, '¿').replace(/<</g, '«').replace(/>>/g, '»');
}

const SENTINEL_KIND = 'sentinel';

/* ------------------------------------------------------------------- parser */

class Parser {
  constructor(src) {
    this.toks = tokenize(src);
    this.pos = 0;
    this.buf = []; // pushed-back tokens, last one is next
    this.macros = new Map();
    this.envs = new Map();
    this.colors = {};
    this.warnings = [];
    this.warned = new Set();
    this.expansions = 0;
    this.line = 1;
    this.settings = { cls: 'article', size: 10, paper: PAPERS.letterpaper, landscape: false, margins: {}, parindent: null, parskip: null,
      pagestyle: 'plain', twocolumn: false, titlepage: false, fullpage: false, linespread: 1 };
    this.meta = { title: null, author: null, date: null, dateSet: false };
    this.counters = { part: 0, chapter: 0, section: 0, subsection: 0, subsubsection: 0, paragraph: 0, equation: 0, figure: 0, table: 0, footnote: 0 };
    this.within = {}; // counter -> parent counter, from \numberwithin and \newtheorem[...]
    this.appendix = false;
    this.labels = {}; // key -> { text, kind }
    this.current = ''; // what \label refers to right now
    this.theorems = {}; // env -> { name, counter, style, star }
    this.theoremStyle = 'plain';
    this.st = { fam: 'serif', b: false, i: false, sc: false, sz: null, col: null, ul: false };
    this.stateStack = [];
    this.align = null;
    this.noindentNext = false;
    this.headings = [];
    this.hasToc = false;
    this.listDepth = { itemize: 0, enumerate: 0 };
    this.thispagestyle = {};
    this.endHooks = []; // \end code for user environments
  }

  warn(msg, line = this.line, key = msg) {
    if (this.warned.has(key) || this.warnings.length > 200) return;
    this.warned.add(key);
    this.warnings.push({ line, msg });
  }

  /* ---- token stream ---- */
  next() {
    const t = this.buf.length ? this.buf.pop() : this.toks[this.pos++];
    if (t && t.line) this.line = t.line;
    return t;
  }
  peek() { return this.buf.length ? this.buf[this.buf.length - 1] : this.toks[this.pos]; }
  pushTokens(list) { for (let i = list.length - 1; i >= 0; i--) this.buf.push(list[i]); }
  skipSpaces() { let t; while ((t = this.peek()) && (t.k === 'space')) this.next(); }
  skipSpacesAndPars() { let t; while ((t = this.peek()) && (t.k === 'space' || t.k === 'par')) this.next(); }

  /** One argument: a {group} or a single token. Returns its tokens without the braces. */
  readArg() {
    this.skipSpaces();
    const t = this.peek();
    if (!t || t.k === 'egroup' || t.k === SENTINEL_KIND) return [];
    this.next();
    if (t.k !== 'bgroup') return [t];
    const out = [];
    let depth = 1;
    for (;;) {
      const u = this.next();
      if (!u) { this.warn('A { has no matching }', t.line); break; }
      if (u.k === SENTINEL_KIND) { this.buf.push(u); this.warn('A { has no matching }', t.line); break; }
      if (u.k === 'bgroup') depth++;
      else if (u.k === 'egroup' && --depth === 0) break;
      out.push(u);
    }
    return out;
  }
  readArgText() { return tokensText(this.readArg()); }

  /** An optional [argument], or null. */
  readOpt() {
    const save = this.peek();
    if (!save) return null;
    // Optional arguments may follow spaces, but not a blank line.
    const spaces = [];
    while (this.peek()?.k === 'space') spaces.push(this.next());
    const t = this.peek();
    if (!t || t.k !== 'char' || t.v !== '[') { this.pushTokens(spaces); return null; }
    this.next();
    const out = [];
    let depth = 0;
    for (;;) {
      const u = this.next();
      if (!u || u.k === SENTINEL_KIND) { if (u) this.buf.push(u); break; }
      if (u.k === 'bgroup') depth++;
      if (u.k === 'egroup') depth--;
      if (depth === 0 && u.k === 'char' && u.v === ']') break;
      out.push(u);
    }
    return out;
  }
  star() { const t = this.peek(); if (t && t.k === 'char' && t.v === '*') { this.next(); return true; } return false; }

  /** Reads a control-sequence name given as \foo or {\foo}. */
  readCsName() {
    this.skipSpaces();
    let t = this.next();
    if (t && t.k === 'bgroup') {
      const inner = t;
      t = this.next();
      let u;
      while ((u = this.next()) && u.k !== 'egroup') { /* skip the rest */ }
      if (!t) this.warn('A command name is missing', inner.line);
    }
    return t && t.k === 'cs' ? t.v : null;
  }

  /* ---- macros ---- */
  defineMacro(kind) {
    const isDef = kind === 'def' || kind === 'gdef' || kind === 'edef' || kind === 'xdef';
    if (!isDef) this.star();
    const name = this.readCsName();
    if (!name) { this.warn(`\\${kind} needs a command name`); return; }
    let nargs = 0;
    let deflt = null;
    if (isDef) {
      // \def\foo#1#2{...}: count the parameters. Delimited parameters aren't supported.
      let t;
      while ((t = this.peek()) && t.k !== 'bgroup') {
        this.next();
        if (t.k === 'param') nargs++;
      }
    } else {
      const n = this.readOpt();
      if (n) nargs = Math.max(0, Math.min(9, parseInt(tokensText(n), 10) || 0));
      const d = this.readOpt();
      if (d) deflt = d;
    }
    const body = this.readArg();
    if (kind === 'providecommand' && this.macros.has(name)) return;
    this.macros.set(name, { nargs, deflt, body });
  }

  defineEnv(renew) {
    this.star();
    const name = this.readArgText();
    const n = this.readOpt();
    const nargs = n ? Math.max(0, Math.min(9, parseInt(tokensText(n), 10) || 0)) : 0;
    const d = this.readOpt();
    const begin = this.readArg();
    const end = this.readArg();
    if (!name) return;
    if (!renew && this.envs.has(name)) this.warn(`Environment ${name} is defined twice`);
    this.envs.set(name, { nargs, deflt: d, begin, end });
  }

  substitute(body, args) {
    const out = [];
    for (let i = 0; i < body.length; i++) {
      const t = body[i];
      if (t.k === 'param') {
        const nx = body[i + 1];
        if (nx && nx.k === 'char' && /[1-9]/.test(nx.v)) { out.push(...(args[Number(nx.v) - 1] || [])); i++; continue; }
        if (nx && nx.k === 'param') { out.push(nx); i++; continue; }
      }
      out.push(t);
    }
    return out;
  }

  /** If t is a user macro, replace it with its expansion and return true. */
  expand(t) {
    if (!t || t.k !== 'cs') return false;
    const m = this.macros.get(t.v);
    if (!m) return false;
    if (++this.expansions > 50000) {
      this.warn(`\\${t.v} keeps expanding into itself, so it was stopped`, t.line, 'loop');
      return 'stop';
    }
    const args = [];
    let first = 0;
    if (m.deflt) { const o = this.readOpt(); args.push(o || m.deflt); first = 1; }
    for (let k = first; k < m.nargs; k++) args.push(this.readArg());
    this.pushTokens(this.substitute(m.body, args).map((u) => ({ ...u, line: t.line })));
    return true;
  }

  /* ---- style state ---- */
  pushState() { this.stateStack.push({ st: this.st, align: this.align }); }
  popState() {
    const s = this.stateStack.pop();
    if (s) { this.st = s.st; this.align = s.align; }
  }
  withStyle(change) {
    if (change === 'emph') this.st = { ...this.st, i: !this.st.i };
    else this.st = { ...this.st, ...change };
  }

  /* ---- document ---- */
  parse() {
    const hasDoc = this.toks.some((t, i) => t.k === 'cs' && t.v === 'begin' && this.toks[i + 1]?.k === 'bgroup' && tokensText(this.toks.slice(i + 2, i + 10)).startsWith('document'));
    if (hasDoc) this.preamble();
    const { blocks } = this.blocks({ top: true });
    // whatever follows \end{document} is ignored, as in LaTeX
    return blocks;
  }

  preamble() {
    for (;;) {
      const t = this.next();
      if (!t) return;
      if (t.k !== 'cs') continue;
      if (t.v === 'begin') {
        const env = this.readArgText();
        if (env === 'document') return;
        continue;
      }
      if (this.expand(t)) continue;
      this.command(t, null, true);
    }
  }

  /** Commands that work the same in the preamble and the body. Returns true when handled. */
  command(t, ctx, inPreamble = false) {
    const v = t.v;
    switch (v) {
      case 'documentclass': {
        const opts = (tokensText(this.readOpt() || []) || '').split(',').map((s) => s.trim());
        this.settings.cls = this.readArgText() || 'article';
        for (const o of opts) {
          if (/^(10|11|12)pt$/.test(o)) this.settings.size = parseInt(o, 10);
          else if (PAPERS[o]) this.settings.paper = PAPERS[o];
          else if (o === 'landscape') this.settings.landscape = true;
          else if (o === 'twocolumn') { this.settings.twocolumn = true; this.warn('Two-column layout is printed as one column'); }
          else if (o === 'titlepage') this.settings.titlepage = true;
        }
        if (!['article', 'report', 'book', 'amsart', 'scrartcl', 'scrreprt', 'memoir', 'letter', 'minimal', 'extarticle'].includes(this.settings.cls)) {
          this.warn(`Document class ${this.settings.cls} is laid out like article`);
        }
        return true;
      }
      case 'usepackage': case 'RequirePackage': {
        const opts = tokensText(this.readOpt() || []);
        const pkgs = this.readArgText().split(',').map((s) => s.trim());
        for (const p of pkgs) {
          if (p === 'geometry' && opts) this.geometry(opts);
          if (p === 'fullpage') this.settings.fullpage = true;
          if (p === 'parskip') { this.settings.parindent = 0; this.settings.parskip = 6; }
          if (p === 'setspace') { /* spacing commands are read when used */ }
        }
        return true;
      }
      case 'geometry': this.geometry(this.readArgText()); return true;
      case 'title': this.readOpt(); this.meta.title = this.argInlines(); return true;
      case 'author': this.readOpt(); this.meta.author = this.argInlines(); return true;
      case 'date': this.meta.date = this.argInlines(); this.meta.dateSet = true; return true;
      case 'newcommand': case 'renewcommand': case 'providecommand': case 'def': case 'gdef': case 'edef': case 'xdef':
      case 'DeclareRobustCommand': case 'newrobustcmd':
        this.defineMacro(v);
        return true;
      case 'let': {
        const a = this.readCsName();
        const eq = this.peek(); if (eq && eq.k === 'char' && eq.v === '=') this.next();
        const b = this.readCsName();
        if (a && b) this.macros.set(a, this.macros.get(b) || { nargs: 0, body: [{ k: 'cs', v: b, line: t.line }] });
        return true;
      }
      case 'newenvironment': case 'renewenvironment': this.defineEnv(v === 'renewenvironment'); return true;
      case 'DeclareMathOperator': {
        const star = this.star();
        const name = this.readCsName();
        const text = untokenize(this.readArg());
        if (name) this.macros.set(name, { nargs: 0, body: tokenize(`\\operatorname${star ? '*' : ''}{${text}}`) });
        return true;
      }
      case 'definecolor': case 'providecolor': {
        const name = this.readArgText(), model = this.readArgText(), vals = this.readArgText();
        const c = colorFromModel(model, vals);
        if (c) this.colors[name] = c; else this.warn(`Colour ${name} could not be read`);
        return true;
      }
      case 'colorlet': { const name = this.readArgText(); const c = parseColor(this.readArgText(), this.colors); if (c) this.colors[name] = c; return true; }
      case 'setlength': case 'addtolength': {
        const name = this.readCsName();
        const len = parseLength(this.readArgText(), this.settings.size);
        if (!len) return true;
        if (name === 'parindent') this.settings.parindent = (v === 'addtolength' ? (this.settings.parindent ?? 15) : 0) + len.pt;
        else if (name === 'parskip') this.settings.parskip = (v === 'addtolength' ? (this.settings.parskip ?? 0) : 0) + len.pt;
        return true;
      }
      case 'setcounter': case 'addtocounter': {
        const name = this.readArgText();
        const n = parseInt(this.readArgText(), 10);
        if (name in this.counters && Number.isFinite(n)) this.counters[name] = (v === 'addtocounter' ? this.counters[name] : 0) + n;
        return true;
      }
      case 'numberwithin': { this.readOpt(); const a = this.readArgText(); const b = this.readArgText(); if (a && b) this.within[a] = b; return true; }
      case 'pagestyle': this.settings.pagestyle = this.readArgText(); return true;
      case 'thispagestyle': { const s = this.readArgText(); if (ctx) ctx.out.push({ type: 'pagestyle', style: s }); return true; }
      case 'theoremstyle': this.theoremStyle = this.readArgText(); return true;
      case 'newtheorem': {
        const star = this.star();
        const env = this.readArgText();
        const shared = this.readOpt();
        const nameTokens = this.readArg();
        const name = this.inlineFromTokens(nameTokens);
        const within = this.readOpt();
        if (!env) return true;
        const counter = shared ? tokensText(shared) : env;
        if (!(counter in this.counters)) this.counters[counter] = 0;
        if (within) this.within[counter] = tokensText(within);
        this.theorems[env] = { name, nameTokens, counter, style: this.theoremStyle, star };
        return true;
      }
      case 'linespread': { const f = Number(this.readArgText()); if (f > 0.5 && f < 4) this.settings.linespread = f; return true; }
      case 'onehalfspacing': this.settings.linespread = 1.25; return true;
      case 'doublespacing': this.settings.linespread = 1.667; return true;
      case 'singlespacing': this.settings.linespread = 1; return true;
      case 'renewcommandbaselinestretch': return true;
      case 'input': case 'include': case 'includeonly': case 'bibliography': case 'addbibresource': {
        const f = this.readArgText();
        if (v !== 'includeonly') this.warn(`\\${v}{${f}} needs another file, which can't be read here. Paste its contents in instead${v.startsWith('bib') || v === 'addbibresource' ? ', or use thebibliography' : ''}.`);
        return true;
      }
      default:
        if (inPreamble) {
          // Anything else in the preamble is set-up we don't need; skip its arguments.
          return true;
        }
        return false;
    }
  }

  geometry(opts) {
    const m = this.settings.margins;
    for (const part of opts.split(',')) {
      const [k, val] = part.split('=').map((s) => s && s.trim());
      if (!k) continue;
      if (PAPERS[k]) { this.settings.paper = PAPERS[k]; continue; }
      if (k === 'landscape') { this.settings.landscape = true; continue; }
      if (k === 'paper' && PAPERS[val]) { this.settings.paper = PAPERS[val]; continue; }
      if (k === 'paperwidth' || k === 'paperheight') { const l = parseLength(val); if (l) this.settings.paper = k === 'paperwidth' ? [l.pt, this.settings.paper[1]] : [this.settings.paper[0], l.pt]; continue; }
      const vals = val ? val.replace(/[{}]/g, '').split(/\s*[,;]\s*/) : [];
      const len = parseLength(vals[0]);
      if (!len) continue;
      const pt = len.pt;
      switch (k) {
        case 'margin': m.l = m.r = m.t = m.b = pt; break;
        case 'hmargin': case 'lrmargin': m.l = m.r = pt; break;
        case 'vmargin': case 'tbmargin': m.t = m.b = pt; break;
        case 'left': case 'lmargin': case 'inner': m.l = pt; break;
        case 'right': case 'rmargin': case 'outer': m.r = pt; break;
        case 'top': case 'tmargin': m.t = pt; break;
        case 'bottom': case 'bmargin': m.b = pt; break;
        case 'textwidth': case 'width': m.tw = pt; break;
        case 'textheight': case 'height': m.th = pt; break;
        default: break;
      }
    }
  }

  /* ---- counters and labels ---- */
  counterText(name) {
    const n = this.counters[name] || 0;
    const parent = this.within[name];
    if (name === 'section' && this.appendix) return formatters.Alph(n);
    if (parent && parent in this.counters) return `${this.counterText(parent)}.${n}`;
    if (name === 'subsection') return `${this.counterText('section')}.${n}`;
    if (name === 'subsubsection') return `${this.counterText('subsection')}.${n}`;
    if (name === 'section' && this.hasChapters()) return `${this.counters.chapter}.${n}`;
    if ((name === 'equation' || name === 'figure' || name === 'table') && this.hasChapters() && this.counters.chapter) return `${this.counters.chapter}.${n}`;
    return String(n);
  }
  hasChapters() { return ['report', 'book', 'scrreprt', 'scrbook', 'memoir'].includes(this.settings.cls); }
  step(name) {
    this.counters[name] = (this.counters[name] || 0) + 1;
    // Counters numbered within this one start again.
    const resets = { chapter: ['section', 'equation', 'figure', 'table'], section: ['subsection'], subsection: ['subsubsection'], subsubsection: ['paragraph'] };
    for (const c of resets[name] || []) this.counters[c] = 0;
    for (const [c, parent] of Object.entries(this.within)) if (parent === name) this.counters[c] = 0;
    this.current = this.counterText(name);
    this.currentKind = name;
    return this.current;
  }
  label(key, kind) {
    if (!key) return;
    if (this.labels[key]) this.warn(`Label ${key} is used more than once`);
    const k = kind === 'eq' ? 'equation' : this.currentKind || 'ref';
    const thm = Object.values(this.theorems).find((x) => x.counter === k);
    this.labels[key] = { text: this.current || '??', kind: k, name: thm ? tokensText(thm.nameTokens || []) : null };
  }

  /* ---- inline content ---- */

  /** Parses a {group} argument as inline content. */
  argInlines() {
    const toks = this.readArg();
    return this.inlineFromTokens(toks);
  }
  inlineFromTokens(toks) {
    const sentinel = { k: SENTINEL_KIND, line: this.line };
    this.pushTokens([...toks, sentinel]);
    this.pushState();
    const inl = [];
    this.inlines(inl, (t) => t.k === SENTINEL_KIND);
    this.popState();
    const t = this.next();
    if (t && t.k !== SENTINEL_KIND) this.buf.push(t);
    return inl;
  }

  /** Reads inline material into inl until stop(token) says so (the token is left unread). */
  inlines(inl, stop, ctx = null) {
    for (;;) {
      const t = this.peek();
      if (!t) return null;
      if (stop(t)) return t;
      if (t.k === SENTINEL_KIND) return t;
      this.next();
      if (t.k === 'egroup') {
        if (this.stateStack.length) this.popState();
        continue;
      }
      if (t.k === 'par') { pushBreak(inl); continue; }
      const ex = this.expand(t);
      if (ex === 'stop') return null;
      if (ex) continue;
      this.inline(t, inl, ctx);
    }
  }

  text(inl, s) {
    const last = inl[inl.length - 1];
    if (last && last.t === 'text' && last.st === this.st) last.s += s;
    else inl.push({ t: 'text', s, st: this.st });
  }

  /** One inline token. Block-level commands met inside inline content are handled loosely. */
  inline(t, inl, ctx) {
    switch (t.k) {
      case 'char': this.text(inl, t.v); return;
      case 'space': if (inl.length && inl[inl.length - 1].t !== 'sp') inl.push({ t: 'sp', st: this.st }); return;
      case 'nbsp': this.text(inl, ' '); return;
      case 'bgroup': this.pushState(); return;
      case 'math': this.inlineMath(t, inl); return;
      case 'verbin': inl.push({ t: 'text', s: t.v, st: { ...this.st, fam: 'mono' }, raw: true }); return;
      case 'verb': inl.push({ t: 'verbatim', text: t.v }); return;
      case 'tab': this.warn('A stray & outside a table was ignored', t.line, 'tab'); return;
      case 'sup': case 'sub': this.warn(`${t.k === 'sup' ? '^' : '_'} only works in math. Put it between $ signs`, t.line, `script${t.line}`); this.text(inl, t.k === 'sup' ? '^' : '_'); return;
      case 'param': this.text(inl, '#'); return;
      case 'cs': this.inlineCommand(t, inl, ctx); return;
      default: return;
    }
  }

  inlineMath(t, inl) {
    // $$ ... $$ in the middle of inline material
    if (this.peek()?.k === 'math') {
      this.next();
      const tex = this.collectMath((u) => u.k === 'math', true);
      inl.push({ t: 'display', block: this.displayBlock(tex, null, t.line) });
      return;
    }
    const tex = this.collectMath((u) => u.k === 'math');
    inl.push({ t: 'math', tex: tex.tex, st: this.st, line: t.line });
  }

  /** Gathers math source up to the closing delimiter, expanding user macros. */
  collectMath(isEnd, doubleDollar = false, envName = null) {
    const out = [];
    const labels = [];
    const rows = [{ nonumber: false, tag: null, labels: [] }];
    let depth = 0, envDepth = 0;
    const startLine = this.line;
    for (;;) {
      const u = this.next();
      if (!u || u.k === SENTINEL_KIND) {
        if (u) this.buf.push(u);
        this.warn(envName ? `\\begin{${envName}} has no \\end{${envName}}` : 'Math is missing its closing delimiter', startLine);
        break;
      }
      if (depth === 0 && envDepth === 0 && isEnd(u)) {
        if (doubleDollar) { const v = this.peek(); if (v && v.k === 'math') this.next(); }
        break;
      }
      if (u.k === 'par') { this.warn('A blank line inside math was ignored', u.line, `par${u.line}`); continue; }
      if (u.k === 'cs') {
        if (this.macros.has(u.v)) { if (this.expand(u) === 'stop') break; continue; }
        if (u.v === 'label') { const key = this.readArgText(); rows[rows.length - 1].labels.push(key); labels.push(key); continue; }
        if (u.v === 'tag') { const st = this.star(); const tag = untokenize(this.readArg()); rows[rows.length - 1].tag = st ? tag : `(${tag})`; continue; }
        if (u.v === 'nonumber' || u.v === 'notag') { rows[rows.length - 1].nonumber = true; continue; }
        if (u.v === 'begin') { envDepth++; out.push(u); continue; }
        if (u.v === 'end') { envDepth = Math.max(0, envDepth - 1); out.push(u); continue; }
        if (u.v === '\\' && depth === 0 && envDepth === 0) { rows.push({ nonumber: false, tag: null, labels: [] }); }
        if (u.v === 'intertext' || u.v === 'shortintertext') { this.warn('\\intertext is shown as math text', u.line); out.push({ k: 'cs', v: 'text', line: u.line }); continue; }
      }
      if (u.k === 'bgroup') depth++;
      if (u.k === 'egroup') depth--;
      out.push(u);
    }
    // a trailing \\ doesn't start a row
    let tex = untokenize(out).trim();
    if (/\\\\\s*$/.test(tex)) {
      tex = tex.replace(/(\\\\\s*)+$/, '');
      const last = rows.pop();
      if (rows.length) { const r = rows[rows.length - 1]; r.labels.push(...last.labels); r.tag ||= last.tag; r.nonumber ||= last.nonumber; }
      else rows.push(last);
    }
    return { tex, rows, labels };
  }

  /** A displayed equation block, numbered the way the environment asks. */
  displayBlock(m, env, line, argTex = '') {
    const spec = env ? DISPLAY_ENVS[env] : { numbered: false };
    let tex = m.tex;
    if (spec.wrap) tex = `\\begin{${spec.wrap}}${argTex}${tex}\\end{${spec.wrap}}`;
    const rows = [];
    const rowed = spec.rows;
    const list = rowed ? m.rows : [m.rows.reduce((a, r) => ({ nonumber: a.nonumber || r.nonumber, tag: a.tag || r.tag, labels: [...a.labels, ...r.labels] }), { nonumber: false, tag: null, labels: [] })];
    for (const r of list) {
      let num = null;
      if (r.tag) { num = r.tag; this.current = r.tag.replace(/^\((.*)\)$/, '$1'); this.currentKind = 'equation'; }
      else if (spec.numbered && !r.nonumber) { num = `(${this.step('equation')})`; }
      for (const key of r.labels) this.label(key, 'eq');
      rows.push(num);
    }
    return { type: 'display', tex, nums: rows, rowed: !!rowed, last: !!spec.last, line, labels: m.labels };
  }

  inlineCommand(t, inl, ctx) {
    const v = t.v;
    if (v in CONTROL_SYMBOLS) { this.text(inl, CONTROL_SYMBOLS[v]); return; }
    if (v in ACCENTS) {
      const arg = this.readArg();
      const base = tokensText(arg) || (arg[0]?.k === 'cs' && SYMBOLS[arg[0].v]) || ' ';
      const s = (base[0] === 'i' && arg[0]?.k === 'cs') ? 'ı' : base;
      this.text(inl, (s.slice(0, [...s][0].length) + ACCENTS[v]).normalize('NFC') + s.slice([...s][0].length));
      return;
    }
    if (v in SYMBOLS) {
      // \i, \o and friends are both symbols and, before a {, nothing else.
      this.text(inl, SYMBOLS[v]);
      return;
    }
    if (v in INLINE_STYLE_CMDS) {
      if (v === 'makebox') { this.readOpt(); this.readOpt(); }
      const change = INLINE_STYLE_CMDS[v];
      const toks = this.readArg();
      this.pushState();
      this.withStyle(change);
      const inner = this.inlineFromTokens(toks);
      this.popState();
      const nb = v === 'mbox' || v === 'hbox' || v === 'makebox' || v === 'text';
      for (const a of inner) if (nb && a.t === 'sp') a.nb = true;
      inl.push(...inner);
      return;
    }
    if (v in DECLARATIONS) { this.withStyle(DECLARATIONS[v]); return; }
    if (SIZES.includes(v)) { this.st = { ...this.st, sz: v }; return; }
    switch (v) {
      case ' ': inl.push({ t: 'sp', st: this.st }); return;
      case ',': case 'thinspace': inl.push({ t: 'hspace', w: { pt: this.settings.size / 6, tw: 0 }, st: this.st }); return;
      case ';': case ':': case '>': case 'enspace': inl.push({ t: 'hspace', w: { pt: this.settings.size * (v === 'enspace' ? 0.5 : 0.25), tw: 0 }, st: this.st }); return;
      case '!': case 'negthinspace': return;
      case 'quad': inl.push({ t: 'hspace', w: { pt: this.settings.size, tw: 0 }, st: this.st, br: true }); return;
      case 'qquad': inl.push({ t: 'hspace', w: { pt: this.settings.size * 2, tw: 0 }, st: this.st, br: true }); return;
      case 'hspace': {
        this.star();
        const len = parseLength(this.readArgText(), this.settings.size);
        if (len) inl.push(len.fill ? { t: 'hfill', st: this.st } : { t: 'hspace', w: len, st: this.st, br: true });
        return;
      }
      case 'hfill': case 'hfil': case 'hfilll': case 'dotfill': case 'hrulefill': inl.push({ t: 'hfill', st: this.st, kind: v }); return;
      case '\\': case 'newline': case 'linebreak': case 'tabularnewline': case 'cr': {
        if (v === '\\') { this.star(); this.readOpt(); }
        if (v === 'linebreak') this.readOpt();
        pushBreak(inl);
        return;
      }
      case 'par': pushBreak(inl, true); return;
      case 'color': {
        const model = this.readOpt();
        const spec = this.readArgText();
        const c = model ? colorFromModel(tokensText(model), spec) : parseColor(spec, this.colors);
        if (c) this.st = { ...this.st, col: c }; else this.warn(`Unknown colour ${spec}`);
        return;
      }
      case 'textcolor': {
        const model = this.readOpt();
        const spec = this.readArgText();
        const c = model ? colorFromModel(tokensText(model), spec) : parseColor(spec, this.colors);
        if (!c) this.warn(`Unknown colour ${spec}`);
        const toks = this.readArg();
        this.pushState();
        if (c) this.st = { ...this.st, col: c };
        inl.push(...this.inlineFromTokens(toks));
        this.popState();
        return;
      }
      case 'colorbox': case 'fcolorbox': case 'fbox': case 'framebox': case 'boxed': case 'parbox': case 'raisebox': {
        if (v === 'fcolorbox') { this.readArg(); this.readArg(); }
        else if (v === 'colorbox') this.readArg();
        else if (v === 'framebox') { this.readOpt(); this.readOpt(); }
        else if (v === 'parbox') { this.readOpt(); this.readArg(); }
        else if (v === 'raisebox') { this.readArg(); this.readOpt(); this.readOpt(); }
        const inner = this.argInlines();
        if (v === 'fbox' || v === 'framebox' || v === 'boxed') inl.push({ t: 'framed', inl: inner, st: this.st });
        else inl.push(...inner);
        return;
      }
      case 'textsuperscript': case 'textsubscript': {
        const inner = this.argInlines();
        const rise = v === 'textsuperscript' ? 0.35 : -0.15;
        for (const a of inner) if (a.st) a.st = { ...a.st, sz: a.st.sz === null ? 'scriptsize' : a.st.sz, rise };
        inl.push(...inner);
        return;
      }
      case 'ensuremath': { const tex = untokenize(this.readArg()); inl.push({ t: 'math', tex, st: this.st, line: t.line }); return; }
      case '(': {
        const tex = this.collectMath((u) => u.k === 'cs' && u.v === ')');
        inl.push({ t: 'math', tex: tex.tex, st: this.st, line: t.line });
        return;
      }
      case '[': {
        const tex = this.collectMath((u) => u.k === 'cs' && u.v === ']');
        inl.push({ t: 'display', block: this.displayBlock(tex, null, t.line) });
        return;
      }
      case 'LaTeX': case 'TeX': case 'LaTeXe': case 'BibTeX': case 'XeLaTeX': case 'LuaLaTeX': case 'pdfLaTeX': case 'AmS': case 'AmSTeX':
        inl.push({ t: 'logo', which: v, st: this.st });
        return;
      case 'today': this.text(inl, today()); return;
      case 'ref': case 'eqref': case 'pageref': case 'autoref': case 'cref': case 'Cref': case 'vref': case 'nameref': {
        this.star();
        inl.push({ t: 'ref', key: this.readArgText(), kind: v, st: this.st, line: t.line });
        return;
      }
      case 'cite': case 'citep': case 'citet': case 'parencite': case 'textcite': case 'autocite': case 'nocite': {
        this.star();
        const note = this.readOpt(); this.readOpt();
        const keys = this.readArgText().split(',').map((s) => s.trim()).filter(Boolean);
        if (v !== 'nocite') inl.push({ t: 'cite', keys, note: note ? tokensText(note) : null, st: this.st, line: t.line, kind: v });
        return;
      }
      case 'label': { const key = this.readArgText(); this.label(key); if (key) inl.push({ t: 'anchor', key }); return; }
      case 'footnote': case 'footnotetext': {
        const opt = this.readOpt();
        let num;
        if (opt) num = tokensText(opt);
        else if (v === 'footnote') num = String(++this.counters.footnote);
        else num = String(this.counters.footnote);
        const saved = this.st;
        this.st = { fam: 'serif', b: false, i: false, sc: false, sz: null, col: null, ul: false };
        const body = this.argInlines();
        this.st = saved;
        inl.push({ t: 'fn', num, inl: body, st: this.st, mark: v === 'footnote' });
        return;
      }
      case 'thanks': {
        const body = this.argInlines();
        const n = (this.thanks = (this.thanks || 0) + 1);
        inl.push({ t: 'fn', num: ['*', '†', '‡', '§', '¶'][n - 1] || String(n), inl: body, st: this.st, mark: true });
        return;
      }
      case 'footnotemark': { const o = this.readOpt(); const num = o ? tokensText(o) : String(++this.counters.footnote); inl.push({ t: 'fn', num, inl: null, st: this.st, mark: true }); return; }
      case 'url': case 'nolinkurl': {
        const s = tokensText(this.readArg().map((u) => (u.k === 'cs' && u.v.length === 1 ? { ...u, k: 'char' } : u)));
        inl.push({ t: 'text', s, st: { ...this.st, fam: 'mono' }, link: v === 'url' ? s : null, raw: true, breakAnywhere: true });
        return;
      }
      case 'href': {
        const url = tokensText(this.readArg().map((u) => (u.k === 'cs' && u.v.length === 1 ? { ...u, k: 'char' } : u)));
        const inner = this.argInlines();
        for (const a of inner) a.link = url;
        inl.push(...inner);
        return;
      }
      case 'includegraphics': {
        this.star();
        const opt = this.readOpt();
        const name = this.readArgText();
        inl.push({ t: 'img', name, opts: parseKeyVals(opt ? tokensText(opt) : ''), st: this.st, line: t.line });
        return;
      }
      case 'item': this.warn('\\item outside a list was ignored', t.line); this.readOpt(); return;
      case 'vspace': case 'vspace*': case 'bigskip': case 'medskip': case 'smallskip': case 'vfill': case 'newpage': case 'clearpage':
      case 'section': case 'subsection': case 'subsubsection':
        // block commands inside inline material: end the line here
        if (v === 'vspace') { this.star(); this.readArg(); }
        if (v.endsWith('section')) { this.star(); this.readOpt(); inl.push(...this.argInlines()); }
        pushBreak(inl, true);
        return;
      case 'noindent': case 'indent': return;
      case 'centering': this.align = 'center'; if (ctx?.para) ctx.para.align = 'center'; return;
      case 'raggedright': this.align = 'left'; if (ctx?.para) ctx.para.align = 'left'; return;
      case 'raggedleft': this.align = 'right'; if (ctx?.para) ctx.para.align = 'right'; return;
      case 'and': inl.push({ t: 'and' }); return;
      case 'begin': {
        // An environment met in inline material (in a table cell, say).
        const name = this.readArgText();
        if (DISPLAY_ENVS[name] && !DISPLAY_ENVS[name].inline) { inl.push({ t: 'display', block: this.displayEnv(name, t.line) }); return; }
        if (name === 'math') { const m = this.collectMath((u) => u.k === 'cs' && u.v === 'end', false, 'math'); this.readArg(); inl.push({ t: 'math', tex: m.tex, st: this.st, line: t.line }); return; }
        if (TABULAR_ENVS.has(name)) { inl.push({ t: 'table', block: this.tabular(name, t.line) }); return; }
        if (this.envs.has(name)) { this.userEnvBegin(name, t); return; }
        this.pushState();
        this.envStack ||= [];
        this.envStack.push(name);
        return;
      }
      case 'end': {
        const name = this.readArgText();
        if (this.envs.has(name)) { this.userEnvEnd(name, t); return; }
        if (this.envStack?.length && this.envStack[this.envStack.length - 1] === name) { this.envStack.pop(); this.popState(); }
        return;
      }
      default:
        if (this.command(t, ctx)) return;
        if (SILENT.has(v)) return;
        if (v.length === 1 && !/[a-zA-Z]/.test(v)) return; // \@, \/, \- and similar
        this.warn(`Unknown command \\${v}`, t.line, `cs:${v}`);
        // Keep the text of its argument, if it has one.
        if (this.peek()?.k === 'bgroup') inl.push(...this.argInlines());
    }
  }

  userEnvBegin(name, t) {
    const e = this.envs.get(name);
    const args = [];
    let first = 0;
    if (e.deflt) { args.push(this.readOpt() || e.deflt); first = 1; }
    for (let k = first; k < e.nargs; k++) args.push(this.readArg());
    this.endHooks.push(this.substitute(e.end, args));
    this.pushTokens([{ k: 'bgroup', line: t.line }, ...this.substitute(e.begin, args).map((u) => ({ ...u, line: t.line }))]);
  }
  userEnvEnd(name, t) {
    const end = this.endHooks.pop() || [];
    this.pushTokens([...end.map((u) => ({ ...u, line: t.line })), { k: 'egroup', line: t.line }]);
  }

  /* ---- blocks ---- */

  /**
   * Reads blocks until \end{...}, an \item (inside lists), or the end of input.
   * Returns { blocks, stop } where stop is the token it stopped at (left unread).
   */
  blocks(opts = {}) {
    const out = [];
    let para = null;
    const ctx = { out, labelKind: 'ref', get para() { return para; } };
    const flush = () => {
      if (para && !para.inl.some((a) => a.t !== 'sp' && a.t !== 'br' && a.t !== 'anchor')) {
        const keys = para.inl.filter((a) => a.t === 'anchor').map((a) => a.key);
        if (keys.length) out.push({ type: 'anchor', keys });
      } else if (para) {
        trimSpaces(para.inl);
        // Displayed math inside a paragraph splits it in three.
        const parts = [];
        let cur = { ...para, inl: [] };
        for (const a of para.inl) {
          if (a.t === 'display' || a.t === 'table') {
            if (cur.inl.some((x) => x.t !== 'sp' && x.t !== 'br')) { trimSpaces(cur.inl); parts.push(cur); }
            if (a.t === 'display') parts.push(a.block);
            else parts.push({ ...a.block, align: a.block.align || para.align });
            cur = { ...para, inl: [], noindent: true };
          } else cur.inl.push(a);
        }
        if (cur.inl.some((x) => x.t !== 'sp' && x.t !== 'br')) { trimSpaces(cur.inl); parts.push(cur); }
        out.push(...parts);
      }
      para = null;
    };
    const ensurePara = (line) => {
      if (!para) {
        para = { type: 'par', inl: [], noindent: this.noindentNext, align: this.align, line };
        this.noindentNext = false;
      }
      return para;
    };
    let stop = null;
    for (;;) {
      const t = this.peek();
      if (!t) break;
      if (t.k === SENTINEL_KIND) { stop = t; break; }
      if (t.k === 'cs' && t.v === 'end') { stop = t; break; }
      if (t.k === 'cs' && t.v === 'item' && opts.items) { stop = t; break; }
      if (t.k === 'cs' && t.v === 'bibitem' && opts.bib) { stop = t; break; }
      if (opts.stopAt && opts.stopAt(t)) { stop = t; break; }
      this.next();
      if (t.k === 'par') { flush(); this.noindentNext = false; continue; }
      if (t.k === 'space' && !para) continue;
      if (t.k === 'egroup') { if (this.stateStack.length) this.popState(); else this.warn('A } has no matching {', t.line, `eg${t.line}`); continue; }
      if (t.k === 'verb') { flush(); out.push({ type: 'verbatim', text: t.v, line: t.line }); this.noindentNext = true; continue; }
      if (t.k === 'cs') {
        const ex = this.expand(t);
        if (ex === 'stop') break;
        if (ex) continue;
        const handled = this.blockCommand(t, out, flush, ctx);
        if (handled) continue;
      }
      if (t.k === 'math' && this.peek()?.k === 'math') {
        // $$ ... $$
        this.next();
        const m = this.collectMath((u) => u.k === 'math', true);
        ensurePara(t.line).inl.push({ t: 'display', block: this.displayBlock(m, null, t.line) });
        continue;
      }
      if (t.k === 'cs' && t.v === 'begin') {
        // handled in blockCommand; unreachable
      }
      this.inline(t, ensurePara(t.line).inl, ctx);
    }
    flush();
    return { blocks: out, stop };
  }

  /** Commands that start or end blocks. Returns true when it took the command. */
  blockCommand(t, out, flush, ctx) {
    const v = t.v;
    switch (v) {
      case 'part': case 'chapter': case 'section': case 'subsection': case 'subsubsection': case 'paragraph': case 'subparagraph': {
        flush();
        const star = this.star();
        const short = this.readOpt();
        const title = this.argInlines();
        const level = { part: -1, chapter: 0, section: 1, subsection: 2, subsubsection: 3, paragraph: 4, subparagraph: 5 }[v];
        const counter = v === 'subparagraph' ? 'paragraph' : v;
        let num = null;
        if (!star && level <= 3) num = this.step(counter);
        if (level >= 4) {
          // run-in heading: bold, then the paragraph carries on after it
          this.noindentNext = true;
          out.push({ type: 'runin', inl: title, line: t.line });
          return true;
        }
        const h = { type: 'heading', level, inl: title, num, star, line: t.line, id: this.headings.length, cls: this.settings.cls };
        if (!star || short) this.headings.push({ level, inl: short ? this.inlineFromTokens(short) : title, num, id: h.id });
        out.push(h);
        this.noindentNext = true;
        return true;
      }
      case 'maketitle': flush(); out.push({ type: 'title' }); this.noindentNext = true; return true;
      case 'tableofcontents': flush(); this.hasToc = true; out.push({ type: 'toc' }); return true;
      case 'newpage': case 'clearpage': case 'cleardoublepage': case 'pagebreak': case 'eject':
        if (v === 'pagebreak') this.readOpt();
        flush(); out.push({ type: 'pagebreak' }); return true;
      case 'vspace': case 'addvspace': {
        flush();
        this.star();
        const len = parseLength(this.readArgText(), this.settings.size);
        if (len) out.push({ type: 'vspace', len });
        return true;
      }
      case 'bigskip': case 'medskip': case 'smallskip': flush(); out.push({ type: 'vspace', len: { pt: { bigskip: 12, medskip: 6, smallskip: 3 }[v], tw: 0 } }); return true;
      case 'vfill': case 'vfil': flush(); out.push({ type: 'vspace', len: { pt: 0, tw: 0, fill: true } }); return true;
      case 'hrule': case 'hline': case 'rule': case 'toprule': case 'midrule': case 'bottomrule': {
        if (v === 'rule') {
          // \rule[raise]{width}{height}: inline box
          this.readOpt();
          const w = parseLength(this.readArgText(), this.settings.size);
          const h = parseLength(this.readArgText(), this.settings.size);
          if (ctx.para || true) {
            const p = ctx.para;
            const atom = { t: 'rule', w: w || { pt: 0, tw: 0 }, h: h || { pt: 0.4, tw: 0 }, st: this.st };
            if (p) p.inl.push(atom); else { out.push({ type: 'par', inl: [atom], noindent: true, align: this.align, line: t.line }); }
          }
          return true;
        }
        flush(); out.push({ type: 'hrule' }); return true;
      }
      case 'noindent': if (!ctx.para) this.noindentNext = true; return true;
      case 'indent': return true;
      case 'appendix': this.appendix = true; this.counters.section = 0; this.counters.chapter = 0; return true;
      case 'caption': {
        flush();
        this.star();
        this.readOpt();
        const kind = this.floatKind || 'figure';
        const num = this.step(kind);
        const text = this.argInlines();
        out.push({ type: 'caption', head: `${kind === 'table' ? 'Table' : 'Figure'} ${num}`, inl: text, line: t.line });
        return true;
      }
      case 'begin': {
        const name = this.readArgText();
        if (!name) return true;
        this.environment(name, t, out, flush, ctx);
        return true;
      }
      case 'item': this.readOpt(); this.warn('\\item outside a list was ignored', t.line); return true;
      case 'bibitem': this.readOpt(); this.readArg(); return true;
      case 'title': case 'author': case 'date': case 'newcommand': case 'renewcommand': case 'providecommand': case 'def':
      case 'newenvironment': case 'renewenvironment': case 'setlength': case 'addtolength': case 'setcounter': case 'pagestyle':
      case 'thispagestyle': case 'newtheorem': case 'theoremstyle': case 'definecolor': case 'DeclareMathOperator': case 'let':
      case 'numberwithin': case 'linespread': case 'input': case 'include': case 'bibliography': case 'geometry':
        return this.command(t, ctx);
      default: return false;
    }
  }

  environment(name, t, out, flush, ctx) {
    const line = t.line;
    if (name === 'document') return;
    if (this.envs.has(name)) { this.userEnvBegin(name, t); return; }
    if (DISPLAY_ENVS[name] && !DISPLAY_ENVS[name].inline) {
      const p = ctx.para;
      const block = this.displayEnv(name, line);
      if (p) p.inl.push({ t: 'display', block });
      else { flush(); out.push(block); }
      this.afterDisplay(ctx);
      return;
    }
    if (name === 'math') {
      const m = this.collectMath((u) => u.k === 'cs' && u.v === 'end', false, name);
      this.readArg();
      this.inline({ k: 'char', v: '' }, [], ctx);
      const p = ctx.para || null;
      const atom = { t: 'math', tex: m.tex, st: this.st, line };
      if (p) p.inl.push(atom); else out.push({ type: 'par', inl: [atom], noindent: this.noindentNext, align: this.align, line });
      return;
    }
    if (TABULAR_ENVS.has(name)) {
      const block = this.tabular(name, line);
      const p = ctx.para;
      if (p) p.inl.push({ t: 'table', block });
      else { flush(); out.push({ ...block, align: block.align || this.align }); }
      return;
    }
    flush();
    if (LIST_ENVS.has(name)) { out.push(this.list(name, line)); this.noindentNext = true; return; }
    if (name === 'thebibliography') { out.push(this.bibliography(line)); return; }
    if (ALIGN_ENVS[name] || QUOTE_ENVS.has(name) || ['minipage', 'titlepage', 'multicols', 'abstract', 'figure', 'figure*', 'table', 'table*',
      'proof', 'small', 'footnotesize', 'scriptsize', 'tiny', 'large', 'Large', 'LARGE', 'huge', 'Huge', 'normalsize', 'wrapfigure', 'subfigure', 'samepage',
      'singlespace', 'doublespace', 'onehalfspace', 'spacing', 'landscape', 'adjustbox', 'tcolorbox', 'mdframed', 'framed', 'sloppypar', 'otherlanguage', 'otherlanguage*',
      'english', 'center*', 'flushleft*', 'flushright*', 'letter'].includes(name) || this.theorems[name]) {
      this.groupEnv(name, line, out);
      return;
    }
    // Unknown environment: keep what's inside.
    this.warn(`Unknown environment ${name}`, line, `env:${name}`);
    this.groupEnv(name, line, out);
  }

  afterDisplay() {
    // Text right after a display carries on the same paragraph, so it isn't indented.
    const t = this.peek();
    if (t && t.k !== 'par') this.noindentNext = true;
  }

  groupEnv(name, line, out) {
    const saved = { align: this.align, floatKind: this.floatKind, st: this.st };
    this.pushState();
    let block = { type: 'group', blocks: null, line };
    const thm = this.theorems[name];
    if (ALIGN_ENVS[name.replace('*', '')]) this.align = ALIGN_ENVS[name.replace('*', '')];
    if (SIZES.includes(name)) this.st = { ...this.st, sz: name };
    if (QUOTE_ENVS.has(name)) block.indent = true;
    if (name === 'figure' || name === 'figure*' || name === 'wrapfigure' || name === 'table' || name === 'table*' || name === 'subfigure') {
      if (name !== 'subfigure') { this.readOpt(); }
      if (name === 'wrapfigure') { this.readOpt(); this.readArg(); this.readOpt(); }
      if (name === 'subfigure') { this.readOpt(); this.readArg(); }
      this.floatKind = name.startsWith('table') ? 'table' : 'figure';
      block.float = true;
    }
    if (name === 'minipage') { this.readOpt(); this.readOpt(); this.readOpt(); const w = parseLength(this.readArgText(), this.settings.size); block.width = w; }
    if (name === 'multicols') { this.readArg(); this.readOpt(); this.warn('multicols is printed as one column', line, 'multicols'); }
    if (name === 'abstract') { block.abstract = true; }
    if (name === 'titlepage') { block.titlepage = true; }
    if (name === 'adjustbox' || name === 'spacing' || name === 'otherlanguage' || name === 'otherlanguage*' || name === 'tcolorbox' || name === 'mdframed') {
      if (name === 'tcolorbox' || name === 'mdframed') this.readOpt(); else this.readArg();
      if (name === 'tcolorbox' || name === 'mdframed') block.framed = true;
    }
    if (name === 'framed') block.framed = true;
    if (name === 'letter') this.readArg();
    if (thm) {
      const note = this.readOpt();
      const num = thm.star ? null : this.step(thm.counter);
      block = { type: 'thm', head: thm.name, num, note: note ? this.inlineFromTokens(note) : null, style: thm.style, blocks: null, line };
      if (thm.style === 'plain') this.st = { ...this.st, i: true };
    }
    if (name === 'proof') {
      const note = this.readOpt();
      block = { type: 'proof', note: note ? this.inlineFromTokens(note) : null, blocks: null, line };
    }
    this.noindentNext = !!(thm || name === 'proof' || ALIGN_ENVS[name]);
    const { blocks } = this.blocks();
    block.blocks = blocks;
    this.closeEnv(name, line);
    this.popState();
    this.align = saved.align;
    this.floatKind = saved.floatKind;
    this.st = saved.st;
    out.push(block);
    if (block.titlepage) out.push({ type: 'pagebreak' });
    this.noindentNext = !block.float;
  }

  /** Reads the \end{name} that should come next. */
  closeEnv(name, line) {
    const t = this.peek();
    if (!t || t.k !== 'cs' || t.v !== 'end') {
      if (t?.k !== SENTINEL_KIND) this.warn(`\\begin{${name}} has no \\end{${name}}`, line);
      return;
    }
    this.next();
    const end = this.readArgText();
    if (this.envs.has(end) && end !== name) {
      // \end of a user environment inside this one: expand and keep going is too clever; just note it
      this.userEnvEnd(end, t);
      return;
    }
    if (end !== name) this.warn(`\\begin{${name}} on line ${line} ended by \\end{${end}}`, t.line);
  }

  list(name, line) {
    const kind = name.includes('enum') ? 'enumerate' : name === 'description' ? 'description' : 'itemize';
    const opt = this.readOpt();
    const depth = kind === 'description' ? 0 : ++this.listDepth[kind];
    const items = [];
    let n = 0;
    const style = opt ? enumStyle(tokensText(opt)) : null;
    this.skipSpacesAndPars();
    // anything before the first \item is dropped, as LaTeX does with a warning
    let t = this.peek();
    if (t && !(t.k === 'cs' && (t.v === 'item' || t.v === 'end'))) {
      const { blocks } = this.blocks({ items: true });
      if (blocks.length) this.warn(`Text before the first \\item in ${name} was dropped`, line);
    }
    for (;;) {
      t = this.peek();
      if (!t || t.k !== 'cs' || t.v !== 'item') break;
      this.next();
      const lab = this.readOpt();
      let label = null;
      if (lab) label = this.inlineFromTokens(lab);
      else if (kind === 'enumerate') {
        n++;
        this.current = enumLabel(depth, n, style, false);
        this.currentKind = 'item';
      }
      const num = kind === 'enumerate' && !lab ? enumLabel(depth, n, style, true) : null;
      this.noindentNext = true;
      const { blocks } = this.blocks({ items: true });
      items.push({ label, num, blocks });
    }
    if (kind !== 'description') this.listDepth[kind]--;
    this.closeEnv(name, line);
    return { type: 'list', kind, depth, items, line };
  }

  bibliography(line) {
    this.readArg(); // widest label
    const items = [];
    this.skipSpacesAndPars();
    let n = 0;
    let t = this.peek();
    if (t && !(t.k === 'cs' && (t.v === 'bibitem' || t.v === 'end'))) this.blocks({ bib: true });
    for (;;) {
      t = this.peek();
      if (!t || t.k !== 'cs' || t.v !== 'bibitem') break;
      this.next();
      const lab = this.readOpt();
      const key = this.readArgText();
      n++;
      const text = lab ? tokensText(lab) : String(n);
      if (key) this.labels[`cite:${key}`] = { text, kind: 'cite' };
      this.noindentNext = true;
      const { blocks } = this.blocks({ bib: true });
      items.push({ label: [{ t: 'text', s: `[${text}]`, st: this.st }], blocks });
    }
    this.closeEnv('thebibliography', line);
    return { type: 'bib', items, line, cls: this.settings.cls };
  }

  /** tabular and friends: column spec, then rows of cells split by & and \\. */
  tabular(name, line) {
    if (name === 'tabular*' || name === 'tabularx' || name === 'tabu') { if (name !== 'tabu') this.readArg(); }
    if (name === 'longtable' || name === 'tabular' || name === 'tabular*' || name === 'array') this.readOpt();
    const spec = parseColSpec(untokenize(this.readArg()), this.settings.size, (m) => this.warn(m, line));
    const rows = [];
    let row = { cells: [], rules: [] };
    const pending = [];
    const cellStop = (u) => u.k === 'tab' || (u.k === 'cs' && (u.v === '\\' || u.v === 'tabularnewline' || u.v === 'end' || u.v === 'cr'));
    let guard = 0;
    for (;;) {
      if (++guard > 20000) break;
      // rules and spaces at the start of a row
      for (;;) {
        const t = this.peek();
        if (!t) break;
        if (t.k === 'space' || t.k === 'par') { this.next(); continue; }
        if (t.k === 'cs' && ['hline', 'toprule', 'midrule', 'bottomrule', 'cline', 'cmidrule', 'specialrule', 'addlinespace', 'noalign'].includes(t.v)) {
          this.next();
          if (t.v === 'cline' || t.v === 'cmidrule') {
            if (t.v === 'cmidrule') { const o = this.peek(); if (o?.k === 'char' && o.v === '(') { while (this.peek() && this.next().v !== ')'); } this.readOpt(); }
            const r = /(\d+)\s*-\s*(\d+)/.exec(this.readArgText());
            if (r) pending.push({ w: t.v === 'cmidrule' ? 0.5 : 0.4, from: Number(r[1]) - 1, to: Number(r[2]) - 1 });
          } else if (t.v === 'addlinespace') { this.readOpt(); pending.push({ space: 3 }); }
          else if (t.v === 'specialrule') { const w = parseLength(this.readArgText()); this.readArg(); this.readArg(); pending.push({ w: w?.pt || 0.4 }); }
          else if (t.v === 'noalign') { this.readArg(); }
          else pending.push({ w: t.v === 'toprule' || t.v === 'bottomrule' ? 0.8 : t.v === 'midrule' ? 0.5 : 0.4, double: false });
          continue;
        }
        break;
      }
      const t = this.peek();
      if (!t || (t.k === 'cs' && t.v === 'end') || t.k === SENTINEL_KIND) break;
      // a cell
      let span = 1, cellSpec = null;
      const head = this.peek();
      let inl = [];
      this.pushState();
      if (head && head.k === 'cs' && head.v === 'multicolumn') {
        this.next();
        span = Math.max(1, parseInt(this.readArgText(), 10) || 1);
        cellSpec = parseColSpec(untokenize(this.readArg()), this.settings.size, () => {}).cols[0] || null;
        inl = this.argInlines();
        this.inlines(inl, cellStop);
      } else if (head && head.k === 'cs' && head.v === 'multirow') {
        this.next(); this.readOpt(); this.readArg(); this.readOpt(); this.readArg(); this.readOpt();
        inl = this.argInlines();
        this.warn('\\multirow is printed in its first row only', line, 'multirow');
        this.inlines(inl, cellStop);
      } else {
        this.inlines(inl, cellStop);
      }
      // close braces opened inside the cell
      while (this.stateStack.length && this.stateStack.at(-1).cell) this.popState();
      this.popState();
      trimSpaces(inl);
      row.cells.push({ inl, span, spec: cellSpec });
      const sep = this.peek();
      if (!sep) break;
      if (sep.k === 'tab') { this.next(); continue; }
      if (sep.k === 'cs' && (sep.v === '\\' || sep.v === 'tabularnewline' || sep.v === 'cr')) {
        this.next();
        if (sep.v === '\\') { this.star(); const sp = this.readOpt(); if (sp) row.after = parseLength(tokensText(sp), this.settings.size); }
        row.rules = pending.splice(0);
        rows.push(row);
        row = { cells: [], rules: [] };
        continue;
      }
      break;
    }
    if (row.cells.length && row.cells.some((c) => c.inl.length)) { row.rules = pending.splice(0); rows.push(row); }
    const tail = pending.splice(0);
    const t = this.peek();
    if (t && t.k === 'cs' && t.v === 'end') {
      this.next();
      const end = this.readArgText();
      if (end !== name) this.warn(`\\begin{${name}} ended by \\end{${end}}`, t.line);
    } else this.warn(`\\begin{${name}} has no \\end{${name}}`, line);
    return { type: 'tabular', spec, rows, tail, line, align: this.align };
  }
}

Parser.prototype.displayEnv = function displayEnv(name, line) {
  const spec = DISPLAY_ENVS[name];
  const argTex = spec.arg ? `{${this.readArgText()}}` : '';
  const m = this.collectMath((u) => u.k === 'cs' && u.v === 'end', false, name);
  const endName = this.readArgText();
  if (endName !== name) this.warn(`\\begin{${name}} ended by \\end{${endName}}`, line);
  return this.displayBlock(m, name, line, argTex);
};

function pushBreak(inl, par = false) {
  while (inl.length && inl[inl.length - 1].t === 'sp') inl.pop();
  inl.push({ t: 'br', par });
}

function trimSpaces(inl) {
  // leading spaces go, even when a \label sits in front of them
  for (let i = 0; i < inl.length;) {
    if (inl[i].t === 'sp') { inl.splice(i, 1); continue; }
    if (inl[i].t === 'anchor') { i++; continue; }
    break;
  }
  while (inl.length && (inl[inl.length - 1].t === 'sp' || inl[inl.length - 1].t === 'br')) inl.pop();
}

export function parseKeyVals(s) {
  const o = {};
  for (const part of s.split(',')) {
    const [k, ...rest] = part.split('=');
    if (k && k.trim()) o[k.trim()] = rest.join('=').trim() || true;
  }
  return o;
}

function enumStyle(opt) {
  // enumitem label=(\alph*) or the enumerate package's (a), i., A)
  const lab = /label\s*=\s*\{?([^,}]*)\}?/.exec(opt);
  const s = lab ? lab[1] : opt;
  const m = /\\(arabic|alph|Alph|roman|Roman)\*/.exec(s);
  if (m) return { fmt: m[1], before: s.slice(0, m.index).replace(/[{}]/g, ''), after: s.slice(m.index + m[0].length).replace(/[{}]/g, '') };
  const p = /^([^aAiI1]*)([aAiI1])(.*)$/.exec(s.trim());
  if (p && !lab) return { fmt: { a: 'alph', A: 'Alph', i: 'roman', I: 'Roman', 1: 'arabic' }[p[2]], before: p[1], after: p[3] };
  return null;
}

function enumLabel(depth, n, style, full) {
  const d = Math.max(1, Math.min(4, depth));
  const def = [null, { fmt: 'arabic', before: '', after: '.' }, { fmt: 'alph', before: '(', after: ')' }, { fmt: 'roman', before: '', after: '.' }, { fmt: 'Alph', before: '', after: '.' }][d];
  const s = style || def;
  const core = formatters[s.fmt](n);
  if (!full) return d === 2 && !style ? core : core;
  return `${s.before}${core}${s.after}`;
}

/** Column spec like |l|c|p{3cm}| or *{3}{c} into columns and the rules between them. */
export function parseColSpec(spec, size, warn) {
  const cols = [];
  const rules = [0]; // vertical rules before column i (rules[i]); rules[n] after the last
  let s = spec.replace(/\s+/g, '');
  // expand *{n}{...}
  for (let guard = 0; /\*\{(\d+)\}\{/.test(s) && guard < 20; guard++) {
    s = s.replace(/\*\{(\d+)\}\{((?:[^{}]|\{[^{}]*\})*)\}/, (_, n, body) => body.repeat(Math.min(50, Number(n))));
  }
  let i = 0;
  const readBrace = () => {
    if (s[i] !== '{') return '';
    let depth = 0, j = i;
    for (; j < s.length; j++) { if (s[j] === '{') depth++; else if (s[j] === '}' && --depth === 0) break; }
    const out = s.slice(i + 1, j);
    i = j + 1;
    return out;
  };
  while (i < s.length) {
    const c = s[i++];
    if (c === '|') { rules[cols.length] = (rules[cols.length] || 0) + 1; continue; }
    if ('lcr'.includes(c)) { cols.push({ align: { l: 'left', c: 'center', r: 'right' }[c] }); rules[cols.length] = rules[cols.length] || 0; continue; }
    if ('pmbX'.includes(c)) {
      const w = c === 'X' ? null : parseLength(readBrace(), size);
      cols.push({ align: 'justify', width: w, x: c === 'X' });
      rules[cols.length] = rules[cols.length] || 0;
      continue;
    }
    if (c === '@' || c === '!') { readBrace(); if (c === '@') { if (cols.length) cols[cols.length - 1].tightRight = true; else s.tightLeft = true; } continue; }
    if (c === '>' || c === '<') { readBrace(); continue; }
    if (c === 'S' || c === 'L' || c === 'C' || c === 'R') { cols.push({ align: { S: 'center', L: 'left', C: 'center', R: 'right' }[c] }); rules[cols.length] = 0; continue; }
    if (c === '{' || c === '}') continue;
    warn(`Column type ${c} isn't known, so it is treated as l`);
    cols.push({ align: 'left' });
    rules[cols.length] = 0;
  }
  for (let k = 0; k <= cols.length; k++) rules[k] ||= 0;
  return { cols, rules };
}

function today() {
  const d = new Date();
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

/**
 * Reads a document. Returns the blocks, the settings from the preamble, title fields,
 * labels for \ref, headings for \tableofcontents, and warnings with line numbers.
 */
export function parseLatex(src) {
  const p = new Parser(String(src || ''));
  let blocks = [];
  try {
    blocks = p.parse();
  } catch (e) {
    p.warnings.push({ line: p.line, msg: `Stopped reading here: ${e.message}` });
  }
  if (!p.meta.dateSet) p.meta.date = [{ t: 'text', s: today(), st: { fam: 'serif', b: false, i: false, sc: false, sz: null, col: null, ul: false } }];
  return { blocks, settings: p.settings, meta: p.meta, labels: p.labels, headings: p.headings, warnings: p.warnings, colors: p.colors };
}

export { textReplace, SIZES };
