import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_OVERLAY_ANNOTATIONS,
  normalizeAnnotationCalls,
  mapNormalizedPoint
} from '../js/pencil-overlay.js';

test('normalizeAnnotationCalls sanitizes shapes, lines, text, and marks with coordinate clamping', () => {
  const raw = [
    {
      name: 'draw_shape',
      args: { shape: 'rect', x: -50, y: 120, width: 300, height: 150, tone: 'hint', dashed: true, label: 'Next step' }
    },
    {
      name: 'draw_line',
      args: { style: 'arrow', x1: 100, y1: 200, x2: 450, y2: 320, tone: 'error', label: 'Use 8/10' }
    },
    {
      name: 'draw_line',
      // Degenerate zero-length line should be filtered out
      args: { style: 'line', x1: 200, y1: 200, x2: 201, y2: 200, tone: 'neutral' }
    },
    {
      name: 'add_text',
      args: { x: 600, y: 400, text: 'Step 2: multiply by 8/10 for 8b/10b', tone: 'hint', kind: 'next_step' }
    },
    {
      name: 'add_mark',
      args: { x: 850, y: 140, mark: 'check', tone: 'correct', label: '+3m' }
    },
    {
      name: 'submit_assessment',
      args: { verdict: 'partial' }
    }
  ];

  const anns = normalizeAnnotationCalls(raw);
  assert.equal(anns.length, 4);
  assert.equal(anns[0].type, 'shape');
  assert.equal(anns[0].x, 0);
  assert.equal(anns[0].dashed, true);
  assert.equal(anns[1].type, 'line');
  assert.equal(anns[1].style, 'arrow');
  assert.equal(anns[2].type, 'text');
  assert.equal(anns[2].kind, 'next_step');
  assert.equal(anns[3].type, 'mark');
  assert.equal(anns[3].mark, 'check');
  assert.equal(anns[3].label, '+3m');
});

test('normalizeAnnotationCalls enforces MAX_OVERLAY_ANNOTATIONS cap', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({
    name: 'add_mark',
    args: { x: 100 + i * 20, y: 200, mark: 'check', tone: 'correct' }
  }));
  const anns = normalizeAnnotationCalls(many);
  assert.equal(anns.length, MAX_OVERLAY_ANNOTATIONS);
});

test('mapNormalizedPoint maps 0..1000 coordinates to source canvas CSS pixels', () => {
  const pt = mapNormalizedPoint(500, 250, 800, 400);
  assert.deepEqual(pt, { x: 400, y: 100 });
});
