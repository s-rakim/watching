// Starting points for a new LaTeX document.
export const TEMPLATES = {
  article: {
    label: 'Article',
    name: 'article.tex',
    src: String.raw`\documentclass[11pt]{article}
\usepackage{amsmath, amssymb}
\usepackage[margin=1in]{geometry}

\title{Your Title}
\author{Your Name}
\date{\today}

\begin{document}
\maketitle

\begin{abstract}
A sentence or two on what this document is about.
\end{abstract}

\section{Introduction}
Write in plain text. Leave a blank line to start a new paragraph.
Use \textbf{bold}, \emph{emphasis} and inline math like $a^2 + b^2 = c^2$.

\section{Results}
A numbered equation you can refer to as Equation~\eqref{eq:gauss}:
\begin{equation}
  \int_{-\infty}^{\infty} e^{-x^2}\,dx = \sqrt{\pi}
  \label{eq:gauss}
\end{equation}

\begin{itemize}
  \item A point worth making
  \item Another one, with a formula $\sum_{k=1}^{n} k = \frac{n(n+1)}{2}$
\end{itemize}

\begin{table}[h]
  \centering
  \begin{tabular}{lcr}
    \hline
    Item & Count & Price \\
    \hline
    Apples & 3 & 1.20 \\
    Pears & 5 & 2.50 \\
    \hline
  \end{tabular}
  \caption{A small table}
\end{table}

\section{Conclusion}
Change anything on the left and the preview follows.

\end{document}
`,
  },
  homework: {
    label: 'Homework',
    name: 'homework.tex',
    src: String.raw`\documentclass[11pt]{article}
\usepackage{amsmath, amssymb, amsthm}
\usepackage[margin=1in]{geometry}

\newcommand{\R}{\mathbb{R}}

\title{Problem Set 1}
\author{Your Name}

\begin{document}
\maketitle

\begin{enumerate}
  \item Solve $x^2 - 5x + 6 = 0$.

  \textbf{Solution.} Factor the quadratic:
  \begin{align*}
    x^2 - 5x + 6 &= (x - 2)(x - 3) = 0, \\
    x &\in \{2, 3\}.
  \end{align*}

  \item Show that $f(x) = x^3$ is increasing on $\R$.

  \begin{proof}
    For $x < y$ we have $y^3 - x^3 = (y - x)(x^2 + xy + y^2) > 0$.
  \end{proof}

  \item Compute the determinant of
  \[
    A = \begin{pmatrix} 2 & 1 \\ 4 & 3 \end{pmatrix}.
  \]
  \textbf{Answer.} $\det A = 2 \cdot 3 - 1 \cdot 4 = 2$.
\end{enumerate}

\end{document}
`,
  },
  blank: {
    label: 'Blank',
    name: 'document.tex',
    src: String.raw`\documentclass{article}

\begin{document}

\end{document}
`,
  },
};

// Buttons above the editor. | marks where the selection, or the cursor, goes.
export const SNIPPETS = [
  { id: 'bold', label: 'Bold', text: '\\textbf{|}' },
  { id: 'italic', label: 'Italic', text: '\\emph{|}' },
  { id: 'section', label: 'Section', text: '\\section{|}\n' },
  { id: 'math', label: 'Inline math', text: '$|$' },
  { id: 'equation', label: 'Equation', text: '\\begin{equation}\n  |\n\\end{equation}\n' },
  { id: 'frac', label: 'Fraction', text: '\\frac{|}{}' },
  { id: 'list', label: 'List', text: '\\begin{itemize}\n  \\item |\n\\end{itemize}\n' },
  { id: 'numbered', label: 'Numbered list', text: '\\begin{enumerate}\n  \\item |\n\\end{enumerate}\n' },
  { id: 'table', label: 'Table', text: '\\begin{tabular}{|l|l|}\n  \\hline\n  | & \\\\\n  \\hline\n\\end{tabular}\n' },
  { id: 'matrix', label: 'Matrix', text: '\\begin{pmatrix} | & \\\\ & \\end{pmatrix}' },
];
