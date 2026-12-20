import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calcTimeSyncTwoWay,
  calcUnixEpochToTai,
  calcIpv4Cidr,
  runDijkstra
} from '../js/units.js';

test('W4 Q1: 5800 km optical fiber WAN delay = 29 ms & two-way cancels symmetric delay', () => {
  const res = calcTimeSyncTwoWay({ distanceKm: 5800, trueOffsetMs: 12, asymmetryMs: 0 });
  assert.ok(Math.abs(res.oneWayDelayMs - 29) < 1e-9);
  assert.ok(Math.abs(res.oneWayMeasuredOffsetMs - 41) < 1e-9);
  assert.ok(Math.abs(res.twoWayDelayMs - 29) < 1e-9);
  assert.ok(Math.abs(res.twoWayOffsetMs - 12) < 1e-9);
  assert.ok(Math.abs(res.residualErrorMs) < 1e-9);
});

test('W4 Q2: 2024-01-01 00:10:00.050 Unix Epoch UTC -> TAI (+27 leap seconds)', () => {
  const res = calcUnixEpochToTai();
  assert.equal(res.leapYears, 13);
  assert.equal(res.regularYears, 41);
  assert.equal(res.totalDays, 19723);
  assert.equal(res.utcSeconds, 1704067800);
  assert.equal(res.nanoseconds, 50000000);
  assert.equal(res.taiSeconds, 1704067827);
});

test('W4 Q4: 192.168.1.128 to 192.168.1.255 -> 128 IPs, /25, 255.255.255.128', () => {
  const res = calcIpv4Cidr({ baseIp: '192.168.1.128', prefixLen: 25 });
  assert.equal(res.totalAddresses, 128);
  assert.equal(res.subnetMask, '255.255.255.128');
  assert.equal(res.cidr, '192.168.1.128/25');
  assert.equal(res.broadcastAddress, '192.168.1.255');
});

test('W4 Q5: OSPF Dijkstra shortest paths on exact Tutorial W4 5-router mesh', () => {
  const edges = [
    { u: 'R1', v: 'R2', cost: 6 },
    { u: 'R1', v: 'R3', cost: 6 },
    { u: 'R2', v: 'R3', cost: 6 },
    { u: 'R2', v: 'R4', cost: 5 },
    { u: 'R3', v: 'R4', cost: 5 },
    { u: 'R3', v: 'R5', cost: 2 },
    { u: 'R4', v: 'R5', cost: 2 }
  ];
  const { dist, prev } = runDijkstra(['R1', 'R2', 'R3', 'R4', 'R5'], edges, 'R1');
  assert.equal(dist.R1, 0);
  assert.equal(dist.R2, 6);
  assert.equal(dist.R3, 6);
  assert.equal(dist.R5, 8);
  assert.equal(dist.R4, 10);
  assert.equal(prev.R4, 'R5');

  const fromR3 = runDijkstra(['R1', 'R2', 'R3', 'R4', 'R5'], edges, 'R3');
  assert.equal(fromR3.dist.R4, 4);
  assert.equal(fromR3.prev.R4, 'R5');
});
