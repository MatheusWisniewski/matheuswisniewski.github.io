/**
 * Safe, zero-dependency, DOM-only Markdown parser & renderer (strict CSP, zero innerHTML).
 * Supports headings, paragraphs, bold/italic/strikethrough, inline code, fenced code blocks
 * (including unclosed fences while streaming), ordered/unordered/nested lists, blockquotes,
 * GitHub-style tables, horizontal rules, and safe http(s) links.
 */

import { el } from './ui.js';

function isSafeHref(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '`') {
      inCode = !inCode;
      cur += ch;
    } else if (ch === '\\' && i + 1 < s.length && s[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableSeparator(line) {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !/^:?-{3,}:?$/.test(trimmed)) return null;
  const cells = splitTableRow(trimmed);
  if (cells.length === 0) return null;
  const aligns = [];
  for (const c of cells) {
    if (!/^:?-{3,}:?$/.test(c)) return null;
    const left = c.startsWith(':');
    const right = c.endsWith(':');
    aligns.push(left && right ? 'center' : right ? 'right' : left ? 'left' : null);
  }
  return aligns;
}

function isFenceOpen(line) {
  return /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
}

function isHeading(line) {
  return /^\s*(#{1,6})\s+(.+?)\s*#*$/.exec(line);
}

function isHr(line) {
  return /^\s*(?:[-*_]\s*){3,}$/.test(line);
}

function isBlockquote(line) {
  return /^\s*>\s?(.*)$/.exec(line);
}

function matchListLine(line) {
  const ul = /^(\s*)([-*+•])\s+(.*)$/.exec(line);
  if (ul) {
    return { indent: ul[1].replace(/\t/g, '  ').length, ordered: false, start: 1, text: ul[3] };
  }
  const ol = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line);
  if (ol) {
    return { indent: ol[1].replace(/\t/g, '  ').length, ordered: true, start: Number(ol[2]), text: ol[3] };
  }
  return null;
}

function isMathBlockOpen(line) {
  const t = line.trim();
  return t.startsWith('$$') || t.startsWith('\\[');
}

function isBlockStart(lines, i) {
  const line = lines[i];
  if (!line || !line.trim()) return true;
  if (isFenceOpen(line) || isMathBlockOpen(line) || isHeading(line) || isHr(line) || isBlockquote(line) || matchListLine(line)) {
    return true;
  }
  if (line.includes('|') && i + 1 < lines.length && parseTableSeparator(lines[i + 1])) {
    return true;
  }
  return false;
}

function parseList(lines, startIdx, baseIndent) {
  const first = matchListLine(lines[startIdx]);
  const ordered = first.ordered;
  const start = first.start;
  const items = [];
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      // Blank line: continue list only if next non-empty line is another item at this level
      let next = i + 1;
      while (next < lines.length && !lines[next].trim()) next += 1;
      const nextMatch = next < lines.length ? matchListLine(lines[next]) : null;
      if (nextMatch && nextMatch.indent === baseIndent && nextMatch.ordered === ordered) {
        i = next;
        continue;
      }
      break;
    }

    const m = matchListLine(line);
    if (m && m.indent === baseIndent && m.ordered === ordered) {
      items.push({ text: m.text, children: [] });
      i += 1;
      continue;
    }

    if (m && m.indent > baseIndent && items.length > 0) {
      const sub = parseList(lines, i, m.indent);
      items[items.length - 1].children.push(sub.block);
      i = sub.nextIdx;
      continue;
    }

    // Indented continuation line for current list item
    if (!m && items.length > 0 && /^\s{2,}\S/.test(line) && !isFenceOpen(line)) {
      items[items.length - 1].text += ` ${line.trim()}`;
      i += 1;
      continue;
    }

    break;
  }

  return { block: { type: 'list', ordered, start, items }, nextIdx: i };
}

/**
 * Parse a Markdown string into an array of structured block nodes.
 */
export function parseMarkdownBlocks(src) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block (also handles unclosed fences while streaming)
    const fence = isFenceOpen(line);
    if (fence) {
      const fenceChar = fence[1][0];
      const fenceLen = fence[1].length;
      const lang = fence[2].trim().split(/\s+/)[0] || '';
      const codeLines = [];
      let open = true;
      i += 1;
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      while (i < lines.length) {
        if (closeRe.test(lines[i])) {
          open = false;
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({ type: 'code', lang, code: codeLines.join('\n'), open });
      continue;
    }

    // Display math block: $$...$$ or \[...\] (single-line, multi-line, or unclosed while streaming)
    const trimmedLine = line.trim();
    if (trimmedLine.startsWith('$$') || trimmedLine.startsWith('\\[')) {
      const closeDelim = trimmedLine.startsWith('$$') ? '$$' : '\\]';
      const rest = trimmedLine.slice(2);
      const sameLineClose = rest.indexOf(closeDelim);
      if (sameLineClose !== -1 && rest.slice(sameLineClose + 2).trim() === '') {
        blocks.push({ type: 'math', tex: rest.slice(0, sameLineClose).trim(), open: false });
        i += 1;
        continue;
      }
      if (sameLineClose === -1) {
        const mathLines = [];
        if (rest.trim()) mathLines.push(rest);
        let open = true;
        i += 1;
        while (i < lines.length) {
          const cur = lines[i];
          const closeIdx = cur.indexOf(closeDelim);
          if (closeIdx !== -1) {
            const before = cur.slice(0, closeIdx).trim();
            if (before) mathLines.push(before);
            open = false;
            i += 1;
            break;
          }
          mathLines.push(cur);
          i += 1;
        }
        blocks.push({ type: 'math', tex: mathLines.join('\n').trim(), open });
        continue;
      }
    }

    // Heading
    const heading = isHeading(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() });
      i += 1;
      continue;
    }

    // Horizontal rule
    if (isHr(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Blockquote
    if (isBlockquote(line)) {
      const quoteLines = [];
      while (i < lines.length) {
        const qm = isBlockquote(lines[i]);
        if (!qm) break;
        quoteLines.push(qm[1]);
        i += 1;
      }
      blocks.push({ type: 'blockquote', blocks: parseMarkdownBlocks(quoteLines.join('\n')) });
      continue;
    }

    // Table (header + separator + 0..N rows)
    if (line.includes('|') && i + 1 < lines.length) {
      const alignments = parseTableSeparator(lines[i + 1]);
      if (alignments) {
        const headers = splitTableRow(line);
        const rows = [];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(splitTableRow(lines[i]));
          i += 1;
        }
        blocks.push({ type: 'table', headers, alignments, rows });
        continue;
      }
    }

    // Ordered or unordered list
    const listMatch = matchListLine(line);
    if (listMatch) {
      const parsed = parseList(lines, i, listMatch.indent);
      blocks.push(parsed.block);
      i = parsed.nextIdx;
      continue;
    }

    // Paragraph (consumes consecutive lines until blank line or next block start)
    const paraLines = [line.trimEnd()];
    i += 1;
    while (i < lines.length && !isBlockStart(lines, i)) {
      paraLines.push(lines[i].trimEnd());
      i += 1;
    }
    blocks.push({ type: 'paragraph', lines: paraLines });
  }

  return blocks;
}

const LATEX_SYMBOLS = {
  // Operators & relations (note: \cdot maps to × to avoid middle-dot separators)
  times: '×',
  cdot: '×',
  div: '÷',
  pm: '±',
  mp: '∓',
  approx: '≈',
  neq: '≠',
  ne: '≠',
  leq: '≤',
  le: '≤',
  geq: '≥',
  ge: '≥',
  ll: '≪',
  gg: '≫',
  equiv: '≡',
  sim: '∼',
  simeq: '≃',
  propto: '∝',
  infty: '∞',
  sum: '∑',
  prod: '∏',
  int: '∫',
  partial: '∂',
  nabla: '∇',
  forall: '∀',
  exists: '∃',
  in: '∈',
  notin: '∉',
  subset: '⊂',
  subseteq: '⊆',
  cup: '∪',
  cap: '∩',
  land: '∧',
  lor: '∨',
  neg: '¬',
  oplus: '⊕',
  otimes: '⊗',
  // Arrows
  rightarrow: '→',
  to: '→',
  leftarrow: '←',
  leftrightarrow: '↔',
  Rightarrow: '⇒',
  Leftarrow: '⇐',
  Leftrightarrow: '⇔',
  implies: '⇒',
  iff: '⇔',
  // Delimiters & punctuation
  lfloor: '⌊',
  rfloor: '⌋',
  lceil: '⌈',
  rceil: '⌉',
  langle: '⟨',
  rangle: '⟩',
  ldots: '…',
  dots: '…',
  cdots: '…',
  // Greek lowercase
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  epsilon: 'ε',
  varepsilon: 'ε',
  zeta: 'ζ',
  eta: 'η',
  theta: 'θ',
  vartheta: 'ϑ',
  iota: 'ι',
  kappa: 'κ',
  lambda: 'λ',
  mu: 'μ',
  nu: 'ν',
  xi: 'ξ',
  pi: 'π',
  rho: 'ρ',
  sigma: 'σ',
  tau: 'τ',
  upsilon: 'υ',
  phi: 'φ',
  varphi: 'φ',
  chi: 'χ',
  psi: 'ψ',
  omega: 'ω',
  // Greek uppercase
  Gamma: 'Γ',
  Delta: 'Δ',
  Theta: 'Θ',
  Lambda: 'Λ',
  Xi: 'Ξ',
  Pi: 'Π',
  Sigma: 'Σ',
  Phi: 'Φ',
  Psi: 'Ψ',
  Omega: 'Ω'
};

const LATEX_FUNCTIONS = new Set([
  'log', 'ln', 'exp', 'sin', 'cos', 'tan', 'sec', 'csc', 'cot',
  'min', 'max', 'sup', 'inf', 'lim', 'mod', 'bmod', 'gcd', 'det', 'arg', 'deg'
]);

const LATEX_STYLE_CMDS = {
  text: 'text',
  textrm: 'text',
  mathrm: 'text',
  operatorname: 'text',
  mathbf: 'bf',
  textbf: 'bf',
  boldsymbol: 'bf',
  bm: 'bf',
  mathit: 'it',
  textit: 'it',
  texttt: 'tt',
  mathtt: 'tt',
  mathcal: 'cal',
  mathbb: 'bb'
};

const LATEX_SPACES = {
  ',': '\u2009',
  ';': '\u2005',
  ':': '\u2005',
  ' ': ' ',
  quad: '\u2003',
  qquad: '\u2003\u2003',
  '!': ''
};

const LATEX_IGNORED_SIZING = new Set([
  'left', 'right', 'big', 'Big', 'bigg', 'Bigg',
  'bigl', 'bigr', 'Bigl', 'Bigr', 'biggl', 'biggr', 'Biggl', 'Biggr',
  'displaystyle', 'textstyle', 'scriptstyle', 'limits', 'nolimits'
]);

/**
 * Recursive-descent LaTeX math AST parser (zero dependencies, handles nested braces,
 * fractions, roots, sub/superscripts, styled text, Greek letters, and operators).
 */
export function parseLatexNodes(tex) {
  const src = String(tex || '');
  let pos = 0;

  function skipWs() {
    while (pos < src.length && /\s/.test(src[pos])) pos += 1;
  }

  function readBraced() {
    if (src[pos] !== '{') return '';
    pos += 1;
    let depth = 1;
    const start = pos;
    while (pos < src.length && depth > 0) {
      if (src[pos] === '\\' && pos + 1 < src.length) {
        pos += 2;
        continue;
      }
      if (src[pos] === '{') depth += 1;
      else if (src[pos] === '}') depth -= 1;
      if (depth > 0) pos += 1;
    }
    const inner = src.slice(start, pos);
    if (src[pos] === '}') pos += 1;
    return inner;
  }

  function readOptionalBracket() {
    skipWs();
    if (src[pos] !== '[') return null;
    pos += 1;
    let depth = 1;
    const start = pos;
    while (pos < src.length && depth > 0) {
      if (src[pos] === '[') depth += 1;
      else if (src[pos] === ']') depth -= 1;
      if (depth > 0) pos += 1;
    }
    const inner = src.slice(start, pos);
    if (src[pos] === ']') pos += 1;
    return inner;
  }

  function readArg() {
    skipWs();
    if (pos >= src.length) return [];
    if (src[pos] === '{') {
      return parseLatexNodes(readBraced());
    }
    const atom = readAtom();
    return atom ? [atom] : [];
  }

  function readAtom() {
    if (pos >= src.length) return null;
    const ch = src[pos];

    if (ch === '{') {
      return { type: 'group', children: parseLatexNodes(readBraced()) };
    }

    if (ch === '\\') {
      pos += 1;
      if (pos >= src.length) return { type: 'op', text: '\\' };
      const next = src[pos];

      if (next === '\\') {
        pos += 1;
        return { type: 'br' };
      }

      if (!/[a-zA-Z]/.test(next)) {
        pos += 1;
        if (next in LATEX_SPACES) return { type: 'space', text: LATEX_SPACES[next] };
        if ('{}%_$&#|'.includes(next)) return { type: 'op', text: next };
        return { type: 'op', text: next };
      }

      const start = pos;
      while (pos < src.length && /[a-zA-Z]/.test(src[pos])) pos += 1;
      const cmd = src.slice(start, pos);

      if (cmd in LATEX_SPACES) return { type: 'space', text: LATEX_SPACES[cmd] };
      if (LATEX_IGNORED_SIZING.has(cmd)) {
        // Consume `.` after \left. or \right.
        if ((cmd === 'left' || cmd === 'right') && src[pos] === '.') pos += 1;
        return { type: 'noop' };
      }
      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
        const num = readArg();
        const den = readArg();
        return { type: 'frac', num, den };
      }
      if (cmd === 'sqrt') {
        const root = readOptionalBracket();
        const body = readArg();
        return { type: 'sqrt', root: root ? parseLatexNodes(root) : null, body };
      }
      if (cmd in LATEX_STYLE_CMDS) {
        const style = LATEX_STYLE_CMDS[cmd];
        skipWs();
        if (src[pos] === '{') {
          const inner = readBraced();
          // \text{...} preserves literal spaces & prose; allow nested \mathbf etc. if backslash present
          if (style === 'text' && !inner.includes('\\') && !inner.includes('^') && !inner.includes('_')) {
            return { type: 'styled', style, children: [{ type: 'rawtext', text: inner }] };
          }
          return { type: 'styled', style, children: parseLatexNodes(inner) };
        }
        return { type: 'styled', style, children: readArg() };
      }
      if (cmd in LATEX_SYMBOLS) {
        return { type: 'sym', text: LATEX_SYMBOLS[cmd] };
      }
      if (LATEX_FUNCTIONS.has(cmd)) {
        return { type: 'fn', text: cmd };
      }
      return { type: 'fn', text: cmd };
    }

    if (/\s/.test(ch)) {
      while (pos < src.length && /\s/.test(src[pos])) pos += 1;
      return { type: 'space', text: ' ' };
    }

    if (/[0-9]/.test(ch)) {
      const start = pos;
      while (pos < src.length && /[0-9.,]/.test(src[pos])) pos += 1;
      return { type: 'num', text: src.slice(start, pos) };
    }

    if (/[a-zA-Z]/.test(ch)) {
      pos += 1;
      return { type: 'var', text: ch };
    }

    pos += 1;
    if (ch === '-') return { type: 'op', text: '−' };
    return { type: 'op', text: ch };
  }

  const nodes = [];
  while (pos < src.length) {
    if (src[pos] === '^' || src[pos] === '_') {
      const isSup = src[pos] === '^';
      pos += 1;
      const script = readArg();
      const prev = nodes[nodes.length - 1];
      if (prev && prev.type !== 'space' && prev.type !== 'br' && prev.type !== 'noop') {
        if (prev.type === 'script') {
          if (isSup) prev.sup = script;
          else prev.sub = script;
        } else {
          nodes[nodes.length - 1] = {
            type: 'script',
            base: prev,
            sup: isSup ? script : null,
            sub: isSup ? null : script
          };
        }
      } else {
        nodes.push({ type: 'script', base: null, sup: isSup ? script : null, sub: isSup ? null : script });
      }
      continue;
    }

    const atom = readAtom();
    if (!atom || atom.type === 'noop') continue;
    nodes.push(atom);
  }

  return nodes;
}

function appendLatexNodes(parent, nodes, inTextMode = false) {
  for (const node of nodes) {
    if (!node || node.type === 'noop') continue;
    if (node.type === 'rawtext') {
      parent.appendChild(document.createTextNode(node.text));
    } else if (node.type === 'space') {
      parent.appendChild(document.createTextNode(node.text));
    } else if (node.type === 'br') {
      parent.appendChild(document.createElement('br'));
    } else if (node.type === 'num') {
      parent.appendChild(document.createTextNode(node.text));
    } else if (node.type === 'var') {
      if (inTextMode) {
        parent.appendChild(document.createTextNode(node.text));
      } else {
        parent.appendChild(el('var', { class: 'math-var', text: node.text }));
      }
    } else if (node.type === 'sym' || node.type === 'op') {
      const spaced = ['=', '+', '−', '×', '÷', '≈', '≠', '≤', '≥', '→', '←', '↔', '⇒', '⇔'].includes(node.text);
      if (spaced && !inTextMode) {
        parent.appendChild(el('span', { class: 'math-op', text: node.text }));
      } else {
        parent.appendChild(document.createTextNode(node.text));
      }
    } else if (node.type === 'fn') {
      parent.appendChild(el('span', { class: 'math-fn', text: node.text }));
    } else if (node.type === 'group') {
      appendLatexNodes(parent, node.children, inTextMode);
    } else if (node.type === 'styled') {
      const tag = node.style === 'bf' ? 'strong' : node.style === 'it' ? 'em' : 'span';
      const span = el(tag, { class: `math-${node.style}` });
      appendLatexNodes(span, node.children, node.style === 'text' || inTextMode);
      parent.appendChild(span);
    } else if (node.type === 'script') {
      if (node.base) appendLatexNodes(parent, [node.base], inTextMode);
      if (node.sub) {
        const sub = el('sub', { class: 'math-sub' });
        appendLatexNodes(sub, node.sub, inTextMode);
        parent.appendChild(sub);
      }
      if (node.sup) {
        const sup = el('sup', { class: 'math-sup' });
        appendLatexNodes(sup, node.sup, inTextMode);
        parent.appendChild(sup);
      }
    } else if (node.type === 'frac') {
      const num = el('span', { class: 'math-num' });
      const den = el('span', { class: 'math-den' });
      appendLatexNodes(num, node.num, false);
      appendLatexNodes(den, node.den, false);
      parent.appendChild(el('span', { class: 'math-frac' }, [num, den]));
    } else if (node.type === 'sqrt') {
      const wrap = el('span', { class: 'math-sqrt' });
      if (node.root) {
        const root = el('sup', { class: 'math-sqrt-root' });
        appendLatexNodes(root, node.root, false);
        wrap.appendChild(root);
      }
      wrap.appendChild(el('span', { class: 'math-sqrt-sign', 'aria-hidden': 'true', text: '√' }));
      const body = el('span', { class: 'math-sqrt-body' });
      appendLatexNodes(body, node.body, false);
      wrap.appendChild(body);
      parent.appendChild(wrap);
    }
  }
}

/**
 * Tokenize inline Markdown formatting (including inline LaTeX math $...$, \(...\), $$...$$) into a safe AST.
 */
export function parseInlineTokens(text) {
  const src = String(text || '');
  const tokens = [];
  const pattern = /(`+)([^`]+?)\1|\$\$([^$\n]+?)\$\$|\\\((.+?)\\\)|(?<!\\)\$(?!\s)((?:\\.|[^$\\])+?)(?<!\s)\$|\[([^\]]+)\]\(([^)\s]+)\)|\*\*\*([^*\n]+?)\*\*\*|\*\*([^*\n]+?)\*\*|(?<![\w])__([^_\n]+?)__(?![\w])|~~([^~\n]+?)~~|\*([^*\n]+?)\*|(?<![\w])_([^_\n]+?)_(?![\w])/g;
  let lastIdx = 0;
  let m;

  while ((m = pattern.exec(src)) !== null) {
    if (m.index > lastIdx) {
      tokens.push({ type: 'text', text: src.slice(lastIdx, m.index) });
    }
    if (m[2] !== undefined) {
      tokens.push({ type: 'code', text: m[2] });
    } else if (m[3] !== undefined) {
      tokens.push({ type: 'math', tex: m[3].trim(), display: true });
    } else if (m[4] !== undefined) {
      tokens.push({ type: 'math', tex: m[4].trim(), display: false });
    } else if (m[5] !== undefined) {
      tokens.push({ type: 'math', tex: m[5].trim(), display: false });
    } else if (m[6] !== undefined && m[7] !== undefined) {
      if (isSafeHref(m[7])) {
        tokens.push({ type: 'link', label: m[6], href: m[7] });
      } else {
        tokens.push({ type: 'text', text: m[0] });
      }
    } else if (m[8] !== undefined) {
      tokens.push({ type: 'bolditalic', children: parseInlineTokens(m[8]) });
    } else if (m[9] !== undefined || m[10] !== undefined) {
      tokens.push({ type: 'bold', children: parseInlineTokens(m[9] ?? m[10]) });
    } else if (m[11] !== undefined) {
      tokens.push({ type: 'strike', children: parseInlineTokens(m[11]) });
    } else if (m[12] !== undefined || m[13] !== undefined) {
      tokens.push({ type: 'italic', children: parseInlineTokens(m[12] ?? m[13]) });
    }
    lastIdx = m.index + m[0].length;
  }

  if (lastIdx < src.length) {
    tokens.push({ type: 'text', text: src.slice(lastIdx) });
  }
  return tokens;
}

function appendTokens(parent, tokens) {
  for (const tok of tokens) {
    if (tok.type === 'text') {
      parent.appendChild(document.createTextNode(tok.text));
    } else if (tok.type === 'code') {
      parent.appendChild(el('code', { class: 'tutor-inline-code', text: tok.text }));
    } else if (tok.type === 'math') {
      const span = el('span', { class: tok.display ? 'tutor-math-inline is-display' : 'tutor-math-inline', role: 'math' });
      appendLatexNodes(span, parseLatexNodes(tok.tex));
      parent.appendChild(span);
    } else if (tok.type === 'bold') {
      const node = el('strong');
      appendTokens(node, tok.children);
      parent.appendChild(node);
    } else if (tok.type === 'italic') {
      const node = el('em');
      appendTokens(node, tok.children);
      parent.appendChild(node);
    } else if (tok.type === 'bolditalic') {
      const strong = el('strong');
      const em = el('em');
      appendTokens(em, tok.children);
      strong.appendChild(em);
      parent.appendChild(strong);
    } else if (tok.type === 'strike') {
      const node = el('del');
      appendTokens(node, tok.children);
      parent.appendChild(node);
    } else if (tok.type === 'link') {
      const a = el('a', {
        class: 'tutor-md-link',
        href: tok.href,
        target: tok.href.startsWith('#') ? null : '_blank',
        rel: tok.href.startsWith('#') ? null : 'noopener noreferrer'
      });
      appendTokens(a, parseInlineTokens(tok.label));
      parent.appendChild(a);
    }
  }
}

function renderBlock(block) {
  if (block.type === 'math') {
    const inner = el('div', { class: 'tutor-math-expr', role: 'math' });
    appendLatexNodes(inner, parseLatexNodes(block.tex));
    const wrap = el('div', { class: 'tutor-math-block' }, [inner]);
    return { node: wrap, cursorHost: inner };
  }

  if (block.type === 'heading') {
    const tag = `h${Math.min(6, Math.max(3, block.level + 2))}`;
    const node = el(tag, { class: `tutor-md-h tutor-md-h${Math.min(4, block.level)}` });
    appendTokens(node, parseInlineTokens(block.text));
    return { node, cursorHost: node };
  }

  if (block.type === 'code') {
    const pre = el('pre', { class: 'tutor-code-block' }, [
      el('code', { text: block.code })
    ]);
    const wrap = el('div', { class: 'tutor-code-wrap' }, [
      block.lang ? el('div', { class: 'tutor-code-head', text: block.lang }) : null,
      pre
    ]);
    return { node: wrap, cursorHost: null };
  }

  if (block.type === 'hr') {
    return { node: el('hr', { class: 'tutor-md-hr' }), cursorHost: null };
  }

  if (block.type === 'blockquote') {
    const bq = el('blockquote', { class: 'tutor-md-quote' });
    let lastHost = null;
    for (const inner of block.blocks) {
      const rendered = renderBlock(inner);
      bq.appendChild(rendered.node);
      lastHost = rendered.cursorHost;
    }
    return { node: bq, cursorHost: lastHost };
  }

  if (block.type === 'table') {
    const thead = el('thead', {}, [
      el('tr', {}, block.headers.map((h, idx) => {
        const th = el('th', { class: block.alignments[idx] ? `align-${block.alignments[idx]}` : null });
        appendTokens(th, parseInlineTokens(h));
        return th;
      }))
    ]);
    const tbody = el('tbody', {}, block.rows.map((row) =>
      el('tr', {}, block.headers.map((_, idx) => {
        const td = el('td', { class: block.alignments[idx] ? `align-${block.alignments[idx]}` : null });
        appendTokens(td, parseInlineTokens(row[idx] ?? ''));
        return td;
      }))
    ));
    const wrap = el('div', { class: 'tutor-table-wrap' }, [
      el('table', { class: 'tutor-md-table' }, [thead, tbody])
    ]);
    return { node: wrap, cursorHost: null };
  }

  if (block.type === 'list') {
    const listEl = el(block.ordered ? 'ol' : 'ul', {
      class: block.ordered ? 'tutor-msg-list tutor-msg-ol' : 'tutor-msg-list',
      start: block.ordered && block.start !== 1 ? String(block.start) : null
    });
    let lastHost = null;
    for (const item of block.items) {
      const li = el('li');
      appendTokens(li, parseInlineTokens(item.text));
      lastHost = li;
      for (const childBlock of item.children) {
        const rendered = renderBlock(childBlock);
        li.appendChild(rendered.node);
        if (rendered.cursorHost) lastHost = rendered.cursorHost;
      }
      listEl.appendChild(li);
    }
    return { node: listEl, cursorHost: lastHost };
  }

  // Paragraph
  const p = el('p', { class: 'tutor-msg-p' });
  block.lines.forEach((line, idx) => {
    if (idx > 0) p.appendChild(document.createElement('br'));
    appendTokens(p, parseInlineTokens(line));
  });
  return { node: p, cursorHost: p };
}

/**
 * Render Markdown text into a DocumentFragment using safe DOM nodes only.
 */
export function renderMarkdownToFragment(text, { streaming = false } = {}) {
  const frag = document.createDocumentFragment();
  const blocks = parseMarkdownBlocks(text);
  let lastCursorHost = null;

  for (const block of blocks) {
    const { node, cursorHost } = renderBlock(block);
    frag.appendChild(node);
    lastCursorHost = cursorHost;
  }

  if (streaming) {
    const cursor = el('span', { class: 'tutor-stream-cursor', 'aria-hidden': 'true' });
    if (lastCursorHost) {
      lastCursorHost.appendChild(cursor);
    } else {
      frag.appendChild(cursor);
    }
  }

  return frag;
}
