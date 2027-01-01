import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdownBlocks, parseInlineTokens } from '../js/markdown.js';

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

test('parseInlineTokens formats bold, italic, code, strikethrough, safe links, and preserves snake_case', () => {
  const tokens = parseInlineTokens('Use **bold**, *italic*, `code_var`, ~~old~~, and t_prop_ms with [docs](https://example.com) and [bad](javascript:alert(1)).');
  const types = tokens.map((t) => t.type);
  assert.ok(types.includes('bold'));
  assert.ok(types.includes('italic'));
  assert.ok(types.includes('code'));
  assert.ok(types.includes('strike'));
  const links = tokens.filter((t) => t.type === 'link');
  assert.equal(links.length, 1);
  assert.equal(links[0].href, 'https://example.com');
  const plainJoined = tokens.filter((t) => t.type === 'text').map((t) => t.text).join('');
  assert.ok(plainJoined.includes('t_prop_ms'));
  assert.ok(plainJoined.includes('[bad](javascript:alert(1))'));
});
