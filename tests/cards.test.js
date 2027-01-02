import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WEEKS, getAllCards } from '../weeks/index.js';

test('All flashcards across W1-W7 have unique IDs, valid structure, and atomic prompt length', () => {
  const all = getAllCards();
  assert.ok(all.length >= 100, `expected >= 100 atomic flashcards, got ${all.length}`);

  const seen = new Set();
  for (const w of WEEKS) {
    assert.ok(Array.isArray(w.cards) && w.cards.length >= 8, `week ${w.id} should have >= 8 atomic cards`);
    for (const c of w.cards) {
      assert.ok(c.id && !seen.has(c.id), `duplicate or missing card id: ${c.id}`);
      seen.add(c.id);
      assert.equal(c.weekId, w.id, `card ${c.id} weekId mismatch`);
      assert.ok(c.tag && c.tag.length > 0, `card ${c.id} missing tag`);

      if (c.type === 'calc-variant') {
        assert.equal(typeof c.generator, 'function', `calc-variant ${c.id} missing generator`);
        const sample = c.generator(4201);
        assert.ok(sample.prompt && sample.prompt.length > 10, `calc-variant ${c.id} empty prompt`);
        assert.ok(Array.isArray(sample.steps) && sample.steps.length >= 2, `calc-variant ${c.id} missing steps`);
      } else {
        assert.ok(c.prompt && c.prompt.length > 10, `card ${c.id} missing prompt`);
        assert.ok(
          c.prompt.length <= 165,
          `card ${c.id} prompt too long (${c.prompt.length} chars > 165): ${c.prompt}`
        );
      }

      if (c.type === 'qa') {
        assert.ok(c.answer && c.answer.length > 5, `qa card ${c.id} missing answer`);
      } else if (c.type === 'blank-page') {
        assert.ok(Array.isArray(c.rubric) && c.rubric.length >= 2 && c.rubric.length <= 4, `blank-page ${c.id} rubric should have 2-4 focused items`);
      } else if (c.type === 'compare') {
        assert.ok(Array.isArray(c.headers) && c.headers.length >= 3, `compare ${c.id} missing headers`);
        assert.ok(Array.isArray(c.rows) && c.rows.length >= 2, `compare ${c.id} missing rows`);
      }
    }
  }
});

test('All flashcard answer images exist on disk as WebP files with descriptive alt text', () => {
  const withImages = getAllCards().filter((c) => c.image);
  assert.ok(withImages.length >= 10, `expected >= 10 visual flashcards, got ${withImages.length}`);
  for (const c of withImages) {
    assert.ok(c.image.endsWith('.webp'), `card ${c.id} image should be WebP: ${c.image}`);
    assert.ok(c.imageAlt && c.imageAlt.length >= 15, `card ${c.id} missing descriptive imageAlt`);
    const absPath = path.resolve(c.image.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(absPath), `missing image file for ${c.id}: ${absPath}`);
  }
});
