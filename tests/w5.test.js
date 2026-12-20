import test from 'node:test';
import assert from 'node:assert/strict';
import { week5 } from '../weeks/w5.js';

test('Week 5 module exports valid structure, lab, tutorial, and stable card IDs', () => {
  assert.equal(week5.id, 'w5');
  assert.equal(week5.ready, true);
  assert.ok(week5.labs.length >= 1);
  assert.ok(week5.tutorials.length >= 1);
  assert.ok(week5.cards.length >= 5);
  const ids = new Set(week5.cards.map((c) => c.id));
  assert.equal(ids.size, week5.cards.length);
  week5.cards.forEach((c) => assert.ok(c.id.startsWith('w5.')));
});
