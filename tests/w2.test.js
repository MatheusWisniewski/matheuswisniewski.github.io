import test from 'node:test';
import assert from 'node:assert/strict';
import { calcTopologyMetrics, generateTopologyVariant, calcClos3Stage, generateQ3Variant } from '../js/units.js';

test('Tutorial Q3: 3-stage 1000x1000 Clos cross-connect (10:1 conc) & Lee blocking', () => {
  const q3a = calcClos3Stage({ N: 1000, n: 100, k: 10, occupancyP: 0.5 });
  assert.equal(q3a.r, 10);
  assert.equal(q3a.totalXpts, 21000);
  assert.ok(Math.abs(q3a.leeApproxBlockingProb - 0.0563135) < 1e-5);

  const q3b = calcClos3Stage({ N: 1000, n: 100, k: 100, occupancyP: 0.5 });
  assert.equal(q3b.totalXpts, 210000);
  assert.ok(q3b.leeApproxBlockingProb < 1e-12);
  assert.equal(q3b.nonBlockingClass, 'Rearrangeably Non-Blocking (n ≤ k < 2n − 1)');

  const strict = calcClos3Stage({ N: 1000, n: 100, k: 199, occupancyP: 0.5 });
  assert.equal(strict.blockingProb, 0);
  assert.equal(strict.nonBlockingClass, 'Strictly Non-Blocking (k ≥ 2n − 1)');

  assert.deepEqual(generateQ3Variant(999), generateQ3Variant(999));
});

test('Tutorial Q4: 16-node 2D Mesh vs 4-ary 2-Cube (Slide 19 mesh & torus wrap)', () => {
  const mesh = calcTopologyMetrics({ topology: 'mesh2d', N: 16 });
  assert.equal(mesh.nodes, 16);
  assert.equal(mesh.diameter, 6);
  assert.equal(mesh.bisectionBw, 4);
  assert.equal(mesh.degree, 4);
  assert.equal(mesh.links, 24);

  const cubeNoWrap = calcTopologyMetrics({ topology: 'kary-dcube', k: 4, d: 2, wrapAround: false });
  assert.equal(cubeNoWrap.nodes, 16);
  assert.equal(cubeNoWrap.diameter, 6);
  assert.equal(cubeNoWrap.bisectionBw, 4);
  assert.equal(cubeNoWrap.links, 24);

  const cubeWrap = calcTopologyMetrics({ topology: 'kary-dcube', k: 4, d: 2, wrapAround: true });
  assert.equal(cubeWrap.nodes, 16);
  assert.equal(cubeWrap.diameter, 4);
  assert.equal(cubeWrap.bisectionBw, 8);
  assert.equal(cubeWrap.links, 32);
});

test('Tutorial Q7: 64-node 2D Mesh diameter is 14 hops', () => {
  const mesh64 = calcTopologyMetrics({ topology: 'mesh2d', N: 64 });
  assert.equal(mesh64.nodes, 64);
  assert.equal(mesh64.diameter, 14);
  assert.equal(mesh64.bisectionBw, 8);
});

test('2D Torus, Hypercube, Ring, Linear, Fully Connected, Binary Tree match Slides 12–20', () => {
  const torus16 = calcTopologyMetrics({ topology: 'torus2d', N: 16 });
  assert.equal(torus16.diameter, 4);
  assert.equal(torus16.bisectionBw, 8);
  assert.equal(torus16.links, 32);

  const hc16 = calcTopologyMetrics({ topology: 'hypercube', N: 16 });
  assert.equal(hc16.diameter, 4);
  assert.equal(hc16.bisectionBw, 8);
  assert.equal(hc16.degree, 4);
  assert.equal(hc16.links, 32);

  const ring8 = calcTopologyMetrics({ topology: 'ring', N: 8 });
  assert.equal(ring8.diameter, 4);
  assert.equal(ring8.bisectionBw, 2);
  assert.equal(ring8.links, 8);

  const full8 = calcTopologyMetrics({ topology: 'fully-connected', N: 8 });
  assert.equal(full8.diameter, 1);
  assert.equal(full8.bisectionBw, 16);
  assert.equal(full8.degree, 7);
  assert.equal(full8.links, 28);

  const tree = calcTopologyMetrics({ topology: 'binary-tree', N: 16 });
  assert.equal(tree.bisectionBw, 1);
  assert.equal(tree.nodes, 15);
});

test('Seeded topology variant generator is deterministic', () => {
  assert.deepEqual(generateTopologyVariant(777), generateTopologyVariant(777));
});
