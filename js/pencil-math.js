/**
 * Pure Apple Pencil Pro input filtering, tilt/pressure dynamics,
 * coalesced/predicted point extraction, and compact stroke serialization.
 * Kept DOM-free so every edge case can be rigorously unit-tested.
 */

export const HALF_PI = Math.PI / 2;

/**
 * Decide whether a pointerdown event should start a stroke.
 * Follows iPadOS Safari + Apple Pencil Pro palm-rejection best practices:
 * - Rejects touch when pencilOnly is enabled (default ON)
 * - Rejects non-primary pointers (!isPrimary)
 * - Rejects any new pointer while a stroke is already active (mid-stroke palm guard)
 * - Allows Apple Pencil ('pen') and desktop primary mouse button
 */
export function shouldAcceptPointerDown({
  pointerType = 'pen',
  isPrimary = true,
  button = 0,
  pencilOnly = true,
  hasActiveStroke = false,
  activePointerType = null
} = {}) {
  if (hasActiveStroke) return false;
  if (isPrimary === false) return false;
  if (activePointerType === 'pen' && pointerType === 'touch') return false;
  if (pencilOnly && pointerType === 'touch') return false;
  if (pointerType === 'mouse' && button !== 0) return false;
  return true;
}

/**
 * Compute natural stroke width from tool, pressure (0..1), and WebKit Safari 18.2+
 * altitudeAngle (radians: 0 = flat against glass, pi/2 = perpendicular).
 */
export function computeStrokeWidth({
  tool = 'pen',
  pressure = 0.5,
  altitudeAngle = HALF_PI
} = {}) {
  const p = Number.isFinite(pressure) && pressure > 0 ? Math.min(1, pressure) : 0.5;
  const alt = Number.isFinite(altitudeAngle)
    ? Math.max(0.15, Math.min(HALF_PI, altitudeAngle))
    : HALF_PI;
  // tiltFactor = 0 when vertical (pi/2), rises smoothly up to 1 when tilted flat
  const tiltFactor = Math.max(0, Math.min(1, (HALF_PI - alt) / (HALF_PI - 0.3)));

  if (tool === 'eraser') return 18;
  if (tool === 'highlight') {
    return Math.round((14 + tiltFactor * 10) * 100) / 100;
  }
  // Pen: crisp engineering nib modulated by pressure + gentle tilt shading
  const base = 1.35 + p * 2.45;
  const tiltBonus = tiltFactor > 0.45 ? (tiltFactor - 0.45) * 2.2 : 0;
  return Math.round((base + tiltBonus) * 100) / 100;
}

/**
 * Convert a single PointerEvent into a normalized canvas sample point.
 */
export function eventToSamplePoint(ev, rect) {
  const alt = typeof ev.altitudeAngle === 'number' && Number.isFinite(ev.altitudeAngle)
    ? ev.altitudeAngle
    : HALF_PI;
  const az = typeof ev.azimuthAngle === 'number' && Number.isFinite(ev.azimuthAngle)
    ? ev.azimuthAngle
    : 0;
  return {
    x: ev.clientX - rect.left,
    y: ev.clientY - rect.top,
    p: ev.pointerType === 'pen' ? (ev.pressure > 0 ? ev.pressure : 0.5) : 0.5,
    a: alt,
    z: az
  };
}

/**
 * Extract high-frequency coalesced points (committed) and ephemeral predicted points
 * (WebKit Safari 18.2+ getPredictedEvents) separately so predicted points never
 * pollute committed stroke history.
 */
export function extractMoveSamples(ev, rect) {
  const rawCoalesced = typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : null;
  const coalescedList = rawCoalesced && rawCoalesced.length > 0 ? rawCoalesced : [ev];
  const committed = coalescedList.map((ce) => eventToSamplePoint(ce, rect));

  const rawPredicted = typeof ev.getPredictedEvents === 'function' ? ev.getPredictedEvents() : null;
  const predicted = rawPredicted && rawPredicted.length > 0
    ? rawPredicted.slice(0, 4).map((pe) => eventToSamplePoint(pe, rect))
    : [];

  return { committed, predicted };
}

/**
 * Compact quantized serialization for bounded localStorage persistence.
 */
export function packStrokes(strokes) {
  return strokes.map((s) => ({
    t: s.tool,
    c: s.color || 'ink',
    pts: s.points.map((pt) => [
      Math.round(pt.x * 10) / 10,
      Math.round(pt.y * 10) / 10,
      Math.round((pt.p || 0.5) * 100),
      Math.round((typeof pt.a === 'number' ? pt.a : HALF_PI) * 100)
    ])
  }));
}

export function unpackStrokes(packed) {
  if (!Array.isArray(packed)) return [];
  return packed.map((s) => ({
    tool: s.t || 'pen',
    color: s.c || 'ink',
    points: Array.isArray(s.pts)
      ? s.pts.map((pt) => ({
          x: pt[0],
          y: pt[1],
          p: (pt[2] ?? 50) / 100,
          a: (pt[3] ?? Math.round(HALF_PI * 100)) / 100
        }))
      : []
  }));
}
