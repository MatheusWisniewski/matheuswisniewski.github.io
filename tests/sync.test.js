import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeCardMaps, mergeMockState, isAllowedStaticPath } from '../worker/index.js';

test('mergeCardMaps merges disjoint cards and keeps newer lastReviewedUtc or higher reviews on conflict', () => {
  const existing = {
    'w1.card.a': { box: 2, dueDay: '2027-01-04', reviews: 2, lastReviewedUtc: '2027-01-02T08:00:00Z' },
    'w1.card.b': { box: 1, dueDay: '2027-01-02', reviews: 1, lastReviewedUtc: '2027-01-02T07:00:00Z' }
  };
  const incoming = {
    'w1.card.a': { box: 1, dueDay: '2027-01-02', reviews: 1, lastReviewedUtc: '2027-01-01T10:00:00Z' },
    'w1.card.b': { box: 3, dueDay: '2027-01-07', reviews: 3, lastReviewedUtc: '2027-01-02T09:00:00Z' },
    'w2.card.c': { box: 2, dueDay: '2027-01-04', reviews: 1, lastReviewedUtc: '2027-01-02T09:15:00Z' },
    'bad.card': { box: 99, dueDay: '2027-01-02', reviews: -1 }
  };

  const merged = mergeCardMaps(existing, incoming);
  assert.equal(merged['w1.card.a'].box, 2); // existing was newer
  assert.equal(merged['w1.card.b'].box, 3); // incoming was newer
  assert.equal(merged['w2.card.c'].box, 2); // disjoint added
  assert.equal('bad.card' in merged, false); // invalid rejected
});

test('mergeMockState merges answers/checked/revealed across devices without losing keys', () => {
  const existing = {
    updatedMs: 1000,
    answers: { q1: { a: '8.0' } },
    checked: { q1: true },
    revealed: { q1: true }
  };
  const incoming = {
    updatedMs: 2000,
    answers: { q2: { a: '40 B' } },
    checked: { q2: true },
    revealed: {}
  };
  const merged = mergeMockState(existing, incoming);
  assert.equal(merged.answers.q1.a, '8.0');
  assert.equal(merged.answers.q2.a, '40 B');
  assert.equal(merged.checked.q1, true);
  assert.equal(merged.checked.q2, true);
  assert.equal(merged.revealed.q1, true);
});

test('isAllowedStaticPath blocks internal repo files, dotfiles, and traversal', () => {
  assert.equal(isAllowedStaticPath('/'), true);
  assert.equal(isAllowedStaticPath('/index.html'), true);
  assert.equal(isAllowedStaticPath('/js/app.js'), true);
  assert.equal(isAllowedStaticPath('/images/cards/w1-ib-packet.webp'), true);
  assert.equal(isAllowedStaticPath('/worker/index.js'), false);
  assert.equal(isAllowedStaticPath('/worker/schema.sql'), false);
  assert.equal(isAllowedStaticPath('/tests/sync.test.js'), false);
  assert.equal(isAllowedStaticPath('/wrangler.jsonc'), false);
  assert.equal(isAllowedStaticPath('/.git/config'), false);
  assert.equal(isAllowedStaticPath('/js/../worker/index.js'), false);
});

test('mergeCardMaps and mergeMockState strip prototype pollution and unknown keys', () => {
  const polluted = JSON.parse('{"__proto__":{"box":3,"reviews":1},"constructor":{"box":3,"reviews":1},"w1.ok":{"box":2,"reviews":1,"dueDay":"2027-01-03"}}');
  const merged = mergeCardMaps({}, polluted);
  assert.equal(Object.prototype.hasOwnProperty.call(merged, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(merged, 'constructor'), false);
  assert.equal(merged['w1.ok'].box, 2);

  const mockMerged = mergeMockState({}, JSON.parse('{"updatedMs":500,"evilKey":"x","answers":{"__proto__":"bad","q1":"ok"}}'));
  assert.equal('evilKey' in mockMerged, false);
  assert.equal(Object.prototype.hasOwnProperty.call(mockMerged.answers, '__proto__'), false);
  assert.equal(mockMerged.answers.q1, 'ok');
});
