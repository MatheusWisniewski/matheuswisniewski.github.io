import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calcInfiniBandGoodput,
  calcIntraRackLatency,
  generateQ1Variant,
  generateQ2Variant
} from '../js/units.js';
import {
  createEmptyState,
  gradeCard,
  isCardDue,
  advanceReviewSessionQueue,
  validateAndMergeImport
} from '../js/storage.js';

test('Tutorial Q1: 4x SDR 10 Gb/s IB goodput (same-subnet vs cross-subnet)', () => {
  const same = calcInfiniBandGoodput({
    signallingRateGbps: 10,
    encodingKey: '8b/10b',
    payloadBytes: 4096,
    crossSubnet: false
  });
  assert.equal(same.effectiveDataRateGbps, 8);
  assert.equal(same.overheadBytes, 26);
  assert.equal(same.totalBytes, 4122);
  assert.ok(Math.abs(same.goodputGbps - 7.949539) < 1e-4, `Expected ~7.95, got ${same.goodputGbps}`);

  const cross = calcInfiniBandGoodput({
    signallingRateGbps: 10,
    encodingKey: '8b/10b',
    payloadBytes: 4096,
    crossSubnet: true
  });
  assert.equal(cross.overheadBytes, 66);
  assert.equal(cross.totalBytes, 4162);
  assert.ok(Math.abs(cross.goodputGbps - 7.873138) < 1e-4, `Expected ~7.87, got ${cross.goodputGbps}`);
});

test('Tutorial Q2: 10 KB intra-rack transfer via 3m optical ToR & 64b @ 156.25 MHz', () => {
  const sf = calcIntraRackLatency({
    payloadKB: 10,
    byteUnit: 'decimal',
    nicBusBits: 64,
    nicClockMHz: 156.25,
    linkLengthMeters: 3,
    switchMode: 'store-and-forward'
  });
  assert.equal(sf.linkRateGbps, 10);
  assert.equal(sf.payloadBits, 80000);
  assert.ok(Math.abs(sf.singleSerializationSec - 8e-6) < 1e-12);
  assert.ok(Math.abs(sf.totalSerializationSec - 16e-6) < 1e-12);
  assert.equal(sf.totalFiberMeters, 6);
  assert.ok(Math.abs(sf.propagationSec - 30e-9) < 1e-12);
  assert.ok(Math.abs(sf.totalSec - 16.03e-6) < 1e-12);

  const cut = calcIntraRackLatency({
    payloadKB: 10,
    byteUnit: 'decimal',
    nicBusBits: 64,
    nicClockMHz: 156.25,
    linkLengthMeters: 3,
    switchMode: 'cut-through'
  });
  assert.ok(Math.abs(cut.totalSec - 8.03e-6) < 1e-12);

  const bin = calcIntraRackLatency({
    payloadKB: 10,
    byteUnit: 'binary',
    nicBusBits: 64,
    nicClockMHz: 156.25,
    linkLengthMeters: 3,
    switchMode: 'store-and-forward'
  });
  assert.equal(bin.payloadBits, 81920);
  assert.ok(Math.abs(bin.totalSec - 16.414e-6) < 1e-12);
});

test('Seeded calculation variants are deterministic', () => {
  const a1 = generateQ1Variant(1337);
  const a2 = generateQ1Variant(1337);
  assert.deepEqual(a1, a2);

  const b1 = generateQ2Variant(2027);
  const b2 = generateQ2Variant(2027);
  assert.deepEqual(b1, b2);
});

test('3-box Leitner grading & UTC-safe local-day due calculation', () => {
  const base = createEmptyState();
  const day1 = new Date(2026, 11, 20, 12, 0, 0); // Dec 20, 2026 local
  const afterGood = gradeCard(base, 'w1.fact.vls.01', 'good', day1);
  assert.equal(afterGood.cards['w1.fact.vls.01'].box, 2);
  assert.equal(afterGood.cards['w1.fact.vls.01'].dueDay, '2026-12-22');
  assert.equal(isCardDue(afterGood.cards['w1.fact.vls.01'], new Date(2026, 11, 21, 23, 0, 0)), false);
  assert.equal(isCardDue(afterGood.cards['w1.fact.vls.01'], new Date(2026, 11, 22, 8, 0, 0)), true);
});

test('JSON backup import rejects unknown IDs, future dates & malformed payloads and merges safely', () => {
  const base = createEmptyState();
  const known = new Set(['w1.fact.vls.01', 'w1.fact.vls.02']);
  const now = new Date('2026-12-24T00:00:00.000Z');

  const badJson = validateAndMergeImport(base, '{not json', known, now);
  assert.equal(badJson.ok, false);

  const payload = JSON.stringify({
    schemaVersion: 1,
    cards: {
      'w1.fact.vls.01': { box: 3, dueDay: '2026-12-28', lastReviewedUtc: '2026-12-23T10:00:00.000Z', reviews: 2 },
      'w1.fact.vls.02': { box: 2, dueDay: '9999-12-31', lastReviewedUtc: '2026-12-23T10:00:00.000Z', reviews: 1 },
      '<img src=x onerror=alert(1)>': { box: 2, dueDay: '2026-12-25', lastReviewedUtc: '2026-12-23T10:00:00.000Z', reviews: 1 }
    }
  });
  const res = validateAndMergeImport(base, payload, known, now);
  assert.equal(res.ok, true);
  assert.equal(res.importedCount, 1);
  assert.equal(res.skippedCount, 2);
  assert.equal(res.state.cards['w1.fact.vls.01'].box, 3);
  assert.equal(res.state.cards['w1.fact.vls.02'], undefined);
  assert.equal(res.state.cards['<img src=x onerror=alert(1)>'], undefined);
});

test('Review session queue advances on Good/Easy and rotates Again to back', () => {
  const q0 = ['c1', 'c2', 'c3'];
  const afterAgain = advanceReviewSessionQueue(q0, 'c1', 'again');
  assert.deepEqual(afterAgain, ['c2', 'c3', 'c1']);

  const afterGood = advanceReviewSessionQueue(afterAgain, 'c2', 'good');
  assert.deepEqual(afterGood, ['c3', 'c1']);

  const afterEasy = advanceReviewSessionQueue(afterGood, 'c3', 'easy');
  assert.deepEqual(afterEasy, ['c1']);
});
