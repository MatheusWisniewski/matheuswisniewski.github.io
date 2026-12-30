import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HALF_PI,
  shouldAcceptPointerDown,
  computeStrokeWidth,
  eventToSamplePoint,
  extractMoveSamples,
  packStrokes,
  unpackStrokes
} from '../js/pencil-math.js';

test('shouldAcceptPointerDown enforces Apple Pencil Pro palm & non-primary rejection', () => {
  // Default pencilOnly ON rejects hand/finger touch
  assert.equal(
    shouldAcceptPointerDown({ pointerType: 'touch', isPrimary: true, button: 0, pencilOnly: true }),
    false
  );
  // Allowing finger drawing accepts primary touch
  assert.equal(
    shouldAcceptPointerDown({ pointerType: 'touch', isPrimary: true, button: 0, pencilOnly: false }),
    true
  );
  // Non-primary pointer (second finger / resting palm) always rejected
  assert.equal(
    shouldAcceptPointerDown({ pointerType: 'touch', isPrimary: false, button: 0, pencilOnly: false }),
    false
  );
  assert.equal(
    shouldAcceptPointerDown({ pointerType: 'pen', isPrimary: false, button: 0, pencilOnly: true }),
    false
  );
  // Active stroke prevents mid-stroke palm takeover
  assert.equal(
    shouldAcceptPointerDown({ pointerType: 'pen', isPrimary: true, hasActiveStroke: true }),
    false
  );
  assert.equal(
    shouldAcceptPointerDown({ pointerType: 'touch', isPrimary: true, pencilOnly: false, activePointerType: 'pen' }),
    false
  );
  // Apple Pencil ('pen') and desktop left-click mouse accepted
  assert.equal(
    shouldAcceptPointerDown({ pointerType: 'pen', isPrimary: true, button: 0, pencilOnly: true }),
    true
  );
  assert.equal(
    shouldAcceptPointerDown({ pointerType: 'mouse', isPrimary: true, button: 0, pencilOnly: true }),
    true
  );
  // Right-click mouse rejected
  assert.equal(
    shouldAcceptPointerDown({ pointerType: 'mouse', isPrimary: true, button: 2, pencilOnly: true }),
    false
  );
});

test('computeStrokeWidth scales smoothly with pressure and WebKit altitudeAngle tilt', () => {
  // Pen pressure scaling when vertical
  const light = computeStrokeWidth({ tool: 'pen', pressure: 0.1, altitudeAngle: HALF_PI });
  const medium = computeStrokeWidth({ tool: 'pen', pressure: 0.5, altitudeAngle: HALF_PI });
  const heavy = computeStrokeWidth({ tool: 'pen', pressure: 1.0, altitudeAngle: HALF_PI });
  assert.ok(light < medium && medium < heavy, `expected ${light} < ${medium} < ${heavy}`);

  // Pen tilt shading widens stroke when Apple Pencil Pro is tilted flat
  const verticalPen = computeStrokeWidth({ tool: 'pen', pressure: 0.5, altitudeAngle: HALF_PI });
  const flatPen = computeStrokeWidth({ tool: 'pen', pressure: 0.5, altitudeAngle: 0.35 });
  assert.ok(flatPen > verticalPen, `expected flat tilt (${flatPen}) > vertical (${verticalPen})`);

  // Highlighter chisel widens significantly when tilted
  const verticalHi = computeStrokeWidth({ tool: 'highlight', pressure: 0.5, altitudeAngle: HALF_PI });
  const flatHi = computeStrokeWidth({ tool: 'highlight', pressure: 0.5, altitudeAngle: 0.3 });
  assert.equal(verticalHi, 14);
  assert.equal(flatHi, 24);

  // Eraser stays constant width
  assert.equal(computeStrokeWidth({ tool: 'eraser', pressure: 0.2, altitudeAngle: 0.4 }), 18);
});

test('extractMoveSamples separates coalesced committed points from capped ephemeral predicted points', () => {
  const rect = { left: 100, top: 50 };
  const fakeEvent = {
    clientX: 150,
    clientY: 80,
    pointerType: 'pen',
    pressure: 0.6,
    altitudeAngle: 1.1,
    azimuthAngle: 0.5,
    getCoalescedEvents: () => [
      { clientX: 110, clientY: 60, pointerType: 'pen', pressure: 0.4, altitudeAngle: 1.2, azimuthAngle: 0.4 },
      { clientX: 120, clientY: 65, pointerType: 'pen', pressure: 0.5, altitudeAngle: 1.1, azimuthAngle: 0.5 }
    ],
    getPredictedEvents: () => [
      { clientX: 130, clientY: 70, pointerType: 'pen', pressure: 0.5, altitudeAngle: 1.1, azimuthAngle: 0.5 },
      { clientX: 140, clientY: 75, pointerType: 'pen', pressure: 0.5, altitudeAngle: 1.1, azimuthAngle: 0.5 },
      { clientX: 150, clientY: 80, pointerType: 'pen', pressure: 0.5, altitudeAngle: 1.1, azimuthAngle: 0.5 },
      { clientX: 160, clientY: 85, pointerType: 'pen', pressure: 0.5, altitudeAngle: 1.1, azimuthAngle: 0.5 },
      { clientX: 170, clientY: 90, pointerType: 'pen', pressure: 0.5, altitudeAngle: 1.1, azimuthAngle: 0.5 }
    ]
  };

  const { committed, predicted } = extractMoveSamples(fakeEvent, rect);
  assert.equal(committed.length, 2);
  assert.equal(committed[0].x, 10);
  assert.equal(committed[0].y, 10);
  assert.equal(committed[1].x, 20);
  assert.equal(committed[1].y, 15);
  // Predicted points capped at 4 so jittery far-future predictions are never drawn
  assert.equal(predicted.length, 4);
  assert.equal(predicted[0].x, 30);
  assert.equal(predicted[3].x, 60);

  // Fallback when getCoalescedEvents / getPredictedEvents are unavailable
  const fallback = extractMoveSamples({ clientX: 125, clientY: 75, pointerType: 'mouse' }, rect);
  assert.equal(fallback.committed.length, 1);
  assert.deepEqual(fallback.committed[0], eventToSamplePoint({ clientX: 125, clientY: 75, pointerType: 'mouse' }, rect));
  assert.equal(fallback.predicted.length, 0);
});

test('packStrokes and unpackStrokes round-trip tool, color, coordinates, pressure, and tilt altitude', () => {
  const original = [
    {
      tool: 'pen',
      color: 'accent',
      points: [
        { x: 12.34, y: 56.78, p: 0.64, a: 1.05 },
        { x: 24.51, y: 60.02, p: 0.82, a: 0.72 }
      ]
    },
    {
      tool: 'highlight',
      color: 'ink',
      points: [{ x: 100, y: 200, p: 0.5, a: 0.45 }]
    }
  ];

  const packed = packStrokes(original);
  const unpacked = unpackStrokes(packed);

  assert.equal(unpacked.length, 2);
  assert.equal(unpacked[0].tool, 'pen');
  assert.equal(unpacked[0].color, 'accent');
  assert.equal(unpacked[0].points[0].x, 12.3);
  assert.equal(unpacked[0].points[0].y, 56.8);
  assert.equal(unpacked[0].points[0].p, 0.64);
  assert.equal(unpacked[0].points[0].a, 1.05);
  assert.equal(unpacked[1].points[0].a, 0.45);
});
