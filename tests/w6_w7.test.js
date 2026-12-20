import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateCachePolicy, calcAmat } from '../js/units.js';
import { week6 } from '../weeks/w6.js';
import { week7 } from '../weeks/w7.js';

test('Week 7: FIFO exhibits Belady anomaly on classic 1,2,3,4,1,2,5,1,2,3,4,5 trace (3 slots -> 9 misses, 4 slots -> 10 misses)', () => {
  const trace = ['1', '2', '3', '4', '1', '2', '5', '1', '2', '3', '4', '5'];
  const cap3 = simulateCachePolicy({ trace, capacity: 3, policy: 'fifo' });
  const cap4 = simulateCachePolicy({ trace, capacity: 4, policy: 'fifo' });
  assert.equal(cap3.misses, 9);
  assert.equal(cap4.misses, 10);

  const lru3 = simulateCachePolicy({ trace, capacity: 3, policy: 'lru' });
  const lru4 = simulateCachePolicy({ trace, capacity: 4, policy: 'lru' });
  assert.ok(lru4.misses <= lru3.misses);
});

test('Week 7: Exam practice trace A,B,C,A,D,B,E matches FIFO=2 hits and LRU=1 hit', () => {
  const trace = ['A', 'B', 'C', 'A', 'D', 'B', 'E'];
  assert.equal(simulateCachePolicy({ trace, capacity: 3, policy: 'fifo' }).hits, 2);
  assert.equal(simulateCachePolicy({ trace, capacity: 3, policy: 'lru' }).hits, 1);
  assert.ok(Math.abs(calcAmat({ hitTimeNs: 1, missPenaltyNs: 50, missRate: 0.2 }) - 11) < 1e-9);
});

test('Week 7: Slide 42 trace (cap 4) gives LRU=3 hits, FIFO=2 hits, and Belady >= all policies', () => {
  const slide42 = ['D', 'B', 'C', 'A', 'D', 'E', 'F', 'B', 'D', 'E', 'C', 'A'];
  const lru = simulateCachePolicy({ trace: slide42, capacity: 4, policy: 'lru' });
  const fifo = simulateCachePolicy({ trace: slide42, capacity: 4, policy: 'fifo' });
  const lfu = simulateCachePolicy({ trace: slide42, capacity: 4, policy: 'lfu' });
  const belady = simulateCachePolicy({ trace: slide42, capacity: 4, policy: 'belady' });
  assert.equal(lru.hits, 3);
  assert.equal(fifo.hits, 2);
  assert.ok(belady.hits >= lru.hits && belady.hits >= fifo.hits && belady.hits >= lfu.hits);
});

test('Weeks 6 & 7 modules export valid ready state and unique card IDs', () => {
  assert.equal(week6.ready, true);
  assert.equal(week7.ready, true);
  const all = [...week6.cards, ...week7.cards];
  assert.equal(new Set(all.map((c) => c.id)).size, all.length);
});
