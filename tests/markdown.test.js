import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdownBlocks, parseInlineTokens, parseLatexNodes } from '../js/markdown.js';

test('parseMarkdownBlocks handles headings, lists, nested lists, code blocks, quotes, hr, and tables', () => {
  const md = [
    '## Packet Overhead',
    '',
    'Here is a **short** explanation with `GRH = 40 B`.',
    '',
    '1. First item',
    '   - Nested bullet A',
    '   - Nested bullet B',
    '2. Second item',
    '',
    '> Key formula: `Eff = Payload / (Payload + Overhead)`',
    '',
    '---',
    '',
    '| Field | Size |',
    '| :--- | ---: |',
    '| LRH | 8 B |',
    '| GRH | 40 B |',
    '',
    '```text',
    'LRH -> GRH -> BTH -> Payload -> ICRC -> VCRC',
    '```'
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.deepEqual(
    blocks.map((b) => b.type),
    ['heading', 'paragraph', 'list', 'blockquote', 'hr', 'table', 'code']
  );

  assert.equal(blocks[0].level, 2);
  assert.equal(blocks[0].text, 'Packet Overhead');
  assert.equal(blocks[2].ordered, true);
  assert.equal(blocks[2].items.length, 2);
  assert.equal(blocks[2].items[0].children.length, 1);
  assert.equal(blocks[2].items[0].children[0].items.length, 2);
  assert.equal(blocks[3].blocks[0].type, 'paragraph');
  assert.deepEqual(blocks[5].headers, ['Field', 'Size']);
  assert.deepEqual(blocks[5].alignments, ['left', 'right']);
  assert.equal(blocks[5].rows.length, 2);
  assert.equal(blocks[6].lang, 'text');
  assert.equal(blocks[6].open, false);
  assert.ok(blocks[6].code.includes('LRH -> GRH'));
});

test('parseMarkdownBlocks handles unclosed code fence gracefully during streaming', () => {
  const md = 'Formula:\n```python\nrate = 10e9 * 0.8';
  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, 'paragraph');
  assert.equal(blocks[1].type, 'code');
  assert.equal(blocks[1].lang, 'python');
  assert.equal(blocks[1].open, true);
  assert.equal(blocks[1].code, 'rate = 10e9 * 0.8');
});

test('parseMarkdownBlocks parses single-line, multi-line, and streaming display math blocks', () => {
  const md = [
    'It brings total overhead to:',
    '',
    '$$\\text{Cross-subnet overhead} = 26\\text{ B} + 40\\text{ B} = \\mathbf{66\\text{ B}}$$',
    '',
    '\\[',
    '\\text{Goodput} = R_{\\text{eff}} \\times \\frac{2048}{2114}',
    '\\]'
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.deepEqual(blocks.map((b) => b.type), ['paragraph', 'math', 'math']);
  assert.equal(blocks[1].open, false);
  assert.ok(blocks[1].tex.includes('\\mathbf{66\\text{ B}}'));
  assert.ok(blocks[2].tex.includes('\\frac{2048}{2114}'));
});

test('parseLatexNodes parses nested text/mathbf, fractions, subscripts, superscripts, and Greek symbols', () => {
  const nodes1 = parseLatexNodes('\\text{Cross-subnet overhead} = 26\\text{ B} + 40\\text{ B} = \\mathbf{66\\text{ B}}');
  assert.equal(nodes1[0].type, 'styled');
  assert.equal(nodes1[0].style, 'text');
  assert.equal(nodes1[0].children[0].text, 'Cross-subnet overhead');
  const boldNode = nodes1.find((n) => n.type === 'styled' && n.style === 'bf');
  assert.ok(boldNode);
  assert.equal(boldNode.children[0].text, '66');
  assert.equal(boldNode.children[1].style, 'text');
  assert.equal(boldNode.children[1].children[0].text, ' B');

  const nodes2 = parseLatexNodes('D = \\frac{r_l \\cdot c_l L^2}{2} + \\alpha');
  const frac = nodes2.find((n) => n.type === 'frac');
  assert.ok(frac);
  assert.equal(frac.num.some((n) => n.type === 'script' && n.sub), true);
  assert.equal(frac.num.some((n) => n.type === 'sym' && n.text === '×'), true);
  assert.equal(nodes2.some((n) => n.type === 'sym' && n.text === 'α'), true);
});

test('parseInlineTokens formats inline LaTeX math ($...$ and \\(...\\)) alongside markdown and preserves snake_case', () => {
  const tokens = parseInlineTokens('Use **bold**, *italic*, `code_var`, ~~old~~, $O(N \\log_2 N)$, \\(2^k\\), and t_prop_ms with [docs](https://example.com) and [bad](javascript:alert(1)).');
  const types = tokens.map((t) => t.type);
  assert.ok(types.includes('bold'));
  assert.ok(types.includes('italic'));
  assert.ok(types.includes('code'));
  assert.ok(types.includes('strike'));
  const mathToks = tokens.filter((t) => t.type === 'math');
  assert.equal(mathToks.length, 2);
  assert.equal(mathToks[0].tex, 'O(N \\log_2 N)');
  assert.equal(mathToks[1].tex, '2^k');
  const links = tokens.filter((t) => t.type === 'link');
  assert.equal(links.length, 1);
  assert.equal(links[0].href, 'https://example.com');
  const plainJoined = tokens.filter((t) => t.type === 'text').map((t) => t.text).join('');
  assert.ok(plainJoined.includes('t_prop_ms'));
  assert.ok(plainJoined.includes('[bad](javascript:alert(1))'));
});
