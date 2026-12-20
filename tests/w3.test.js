import test from 'node:test';
import assert from 'node:assert/strict';
import { calcOnChipWireResistance, calcLvdsPower, generateW3Variant } from '../js/units.js';

test('Tutorial Q5: 4 cm Intel 45nm M8 wire resistance at low frequency', () => {
  const res = calcOnChipWireResistance({ layerId: 'M8', lengthCm: 4, resistivityOhmM: 1.68e-8 });
  assert.equal(res.layer.tNm, 720);
  assert.equal(res.layer.wNm, 400);
  assert.ok(Math.abs(res.areaM2 - 2.88e-13) < 1e-18);
  assert.ok(Math.abs(res.resistanceOhm - 2333.3333) < 0.1);
});

test('Tutorial Q6: 5 cm PCB LVDS link power at 350 mV swing across 100 Ohm diff load', () => {
  const full = calcLvdsPower({ swingMv: 350, z0Ohm: 50, halfPeakMode: false });
  assert.equal(full.rDiffOhm, 100);
  assert.ok(Math.abs(full.powerMw - 1.225) < 1e-6);

  const half = calcLvdsPower({ swingMv: 350, z0Ohm: 50, halfPeakMode: true });
  assert.ok(Math.abs(half.powerMw - 0.30625) < 1e-6);
});

test('Week 3 seeded variant generator is deterministic', () => {
  assert.deepEqual(generateW3Variant(45), generateW3Variant(45));
});
