import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MOCK_TEMPLATES,
  buildFullMockPaper,
  gradeCheckpoint,
  parseNumericWithUnit
} from '../js/mocks.js';

test('Full Mock Paper sums to exactly 100 marks across 10 deterministic W1-W7 questions', () => {
  const p1 = buildFullMockPaper(2027);
  const p2 = buildFullMockPaper(2027);
  assert.equal(p1.totalMarks, 100);
  assert.equal(p1.questions.length, 10);
  assert.deepEqual(
    p1.questions.map((q) => q.prompt),
    p2.questions.map((q) => q.prompt)
  );
  p1.questions.forEach((q) => {
    const cpSum = q.checkpoints.reduce((s, c) => s + c.marks, 0);
    assert.equal(cpSum, q.marks, `Checkpoints sum must equal question marks for ${q.id}`);
    assert.ok(q.steps.length >= 2);
    assert.ok(q.rubric.length >= 2);
  });
});

test('Unit-tolerant Scribble parser converts time, power, rate & resistance prefixes accurately', () => {
  const cpUs = { key: 't', type: 'number', unit: 'us', expected: 16.414, tolerancePct: 1.5, marks: 4, formatExpected: '16.414 µs' };
  assert.equal(gradeCheckpoint(cpUs, '16.414').status, 'correct');
  assert.equal(gradeCheckpoint(cpUs, '16.414 µs').status, 'correct');
  assert.equal(gradeCheckpoint(cpUs, '0.016414 ms').status, 'correct');
  assert.equal(gradeCheckpoint(cpUs, '16414 ns').status, 'correct');
  assert.equal(gradeCheckpoint(cpUs, '99 us').status, 'incorrect');
  assert.equal(gradeCheckpoint(cpUs, '').status, 'blank');

  const cpPath = { key: 'p', type: 'path', expected: 'R1 → R3 → R5 → R4', marks: 5, formatExpected: 'R1 → R3 → R5 → R4' };
  assert.equal(gradeCheckpoint(cpPath, 'r1 -> r3 -> r5 -> r4').status, 'correct');
  assert.equal(gradeCheckpoint(cpPath, 'R1-R3-R5-R4').status, 'correct');
  assert.equal(gradeCheckpoint(cpPath, 'R1 R3 R5 R4').status, 'correct');
  assert.equal(gradeCheckpoint(cpPath, 'R1 -> R2 -> R4').status, 'incorrect');

  const cpText = { key: 'i', type: 'text', expected: 'POPF', accepted: ['popf', 'popfl'], marks: 4, formatExpected: 'POPF' };
  assert.equal(gradeCheckpoint(cpText, 'popf').status, 'correct');
  assert.equal(gradeCheckpoint(cpText, 'CLI').status, 'incorrect');

  assert.equal(parseNumericWithUnit('1.225 mW').value, 1.225);
});

test('Every mock template grades its own exact expected answers to 100%', () => {
  MOCK_TEMPLATES.forEach((tpl) => {
    const q = tpl.generate(1337);
    q.checkpoints.forEach((cp) => {
      const res = gradeCheckpoint(cp, String(cp.expected));
      assert.equal(res.status, 'correct', `${tpl.id}:${cp.key} failed self-check`);
      assert.equal(res.earnedMarks, cp.marks);
    });
  });
});
