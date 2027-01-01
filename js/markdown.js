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

function isBlockStart(lines, i) {
  const line = lines[i];
  if (!line || !line.trim()) return true;
  if (isFenceOpen(line) || isHeading(line) || isHr(line) || isBlockquote(line) || matchListLine(line)) {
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

/**
 * Tokenize inline Markdown formatting into a safe AST.
 */
export function parseInlineTokens(text) {
  const src = String(text || '');
  const tokens = [];
  const pattern = /(`+)([^`]+?)\1|\[([^\]]+)\]\(([^)\s]+)\)|\*\*\*([^*\n]+?)\*\*\*|\*\*([^*\n]+?)\*\*|(?<![\w])__([^_\n]+?)__(?![\w])|~~([^~\n]+?)~~|\*([^*\n]+?)\*|(?<![\w])_([^_\n]+?)_(?![\w])/g;
  let lastIdx = 0;
  let m;

  while ((m = pattern.exec(src)) !== null) {
    if (m.index > lastIdx) {
      tokens.push({ type: 'text', text: src.slice(lastIdx, m.index) });
    }
    if (m[2] !== undefined) {
      tokens.push({ type: 'code', text: m[2] });
    } else if (m[3] !== undefined && m[4] !== undefined) {
      if (isSafeHref(m[4])) {
        tokens.push({ type: 'link', label: m[3], href: m[4] });
      } else {
        tokens.push({ type: 'text', text: m[0] });
      }
    } else if (m[5] !== undefined) {
      tokens.push({ type: 'bolditalic', children: parseInlineTokens(m[5]) });
    } else if (m[6] !== undefined || m[7] !== undefined) {
      tokens.push({ type: 'bold', children: parseInlineTokens(m[6] ?? m[7]) });
    } else if (m[8] !== undefined) {
      tokens.push({ type: 'strike', children: parseInlineTokens(m[8]) });
    } else if (m[9] !== undefined || m[10] !== undefined) {
      tokens.push({ type: 'italic', children: parseInlineTokens(m[9] ?? m[10]) });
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
