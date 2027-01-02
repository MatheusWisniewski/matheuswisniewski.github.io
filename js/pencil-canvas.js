/**
 * Apple Pencil Pro Interactive Engineering Scratchpad
 * - Low-latency desynchronized 2D canvas with offscreen committed-stroke caching & rAF batching
 * - WebKit Safari 18.2+ getCoalescedEvents() + ephemeral getPredictedEvents() ink prediction
 * - Pressure + altitudeAngle/azimuthAngle tilt-responsive pen & highlighter nibs
 * - Apple Pencil Pro hover reticle preview (pointermove with buttons === 0)
 * - Strict palm/hand rejection by default (pencilOnly ON + isPrimary + pointercancel discard)
 * - Optional Fullscreen iPad Pro canvas mode with a 1-tap Question Peek drawer
 * - Live data-theme MutationObserver + bounded localStorage stroke persistence
 */

import { el, svgEl, showToast } from './ui.js';
import { renderOverlaySvg } from './pencil-overlay.js';
import {
  HALF_PI,
  shouldAcceptPointerDown,
  computeStrokeWidth,
  eventToSamplePoint,
  extractMoveSamples,
  packStrokes,
  unpackStrokes
} from './pencil-math.js';

const STROKE_STORAGE_KEY = 'elec0137.strokes.v1';
const MAX_STORED_SESSIONS = 12;
const strokeStore = new Map();

function loadPersistedStrokes() {
  if (strokeStore.size > 0) return;
  try {
    const raw = localStorage.getItem(STROKE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    for (const [k, list] of Object.entries(parsed)) {
      if (Array.isArray(list)) {
        strokeStore.set(k, unpackStrokes(list));
      }
    }
  } catch {
    // Ignore storage errors
  }
}

function persistStrokeStore() {
  try {
    while (strokeStore.size > MAX_STORED_SESSIONS) {
      const oldestKey = strokeStore.keys().next().value;
      strokeStore.delete(oldestKey);
    }
    const serialized = {};
    for (const [k, list] of strokeStore.entries()) {
      serialized[k] = packStrokes(list);
    }
    localStorage.setItem(STROKE_STORAGE_KEY, JSON.stringify(serialized));
  } catch {
    // QuotaExceeded: silently keep in-memory store
  }
}

function makeIcon(paths) {
  const svg = svgEl('svg', {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.75,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  });
  paths.forEach((d) => svg.appendChild(svgEl('path', { d })));
  return svg;
}

export function createPencilCanvas({
  sessionKey,
  hintText = 'Apple Pencil Pro active (hand touches ignored).',
  question = null,
  initialOverlay = null,
  initialOverlayVisible = true,
  onOverlayToggle = null
}) {
  loadPersistedStrokes();

  let tool = 'pen'; // 'pen' | 'highlight' | 'eraser'
  let inkColor = 'ink'; // 'ink' | 'accent' | 'amber'
  let pencilOnly = true; // Reject hand/palm touches by default on iPad!
  let isFullscreen = false;
  let showQuestionPeek = false;
  let overlayData = initialOverlay;
  let overlayVisible = Boolean(initialOverlayVisible);
  let strokes = strokeStore.get(sessionKey) ? [...strokeStore.get(sessionKey)] : [];
  let redoStack = [];
  let activeStroke = null;
  let predictedPoints = [];
  let hoverState = null;
  let activePointerId = null;
  let activePointerType = null;
  let rafPending = false;
  let cssW = 0;
  let cssH = 0;

  const canvas = el('canvas', {
    class: 'pencil-canvas',
    'aria-label': 'Apple Pencil Pro handwriting and diagram scratchpad'
  });
  const overlaySvg = svgEl('svg', {
    class: 'pencil-ai-overlay',
    'aria-hidden': 'true',
    hidden: 'true'
  });
  // desynchronized: true bypasses the DOM compositor queue on iPadOS Safari & Chromium for lower ink latency;
  // alpha: false avoids blending overhead because we always blit an opaque warm-paper offscreen buffer.
  const ctx = canvas.getContext('2d', { desynchronized: true, alpha: false }) || canvas.getContext('2d');
  const offscreen = document.createElement('canvas');
  const offCtx = offscreen.getContext('2d', { alpha: false }) || offscreen.getContext('2d');

  function getThemeColors() {
    const cs = getComputedStyle(document.documentElement);
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    return {
      paper: cs.getPropertyValue('--surface').trim() || (isDark ? '#1B1A18' : '#FFFEFB'),
      dot: isDark ? 'rgba(242, 239, 234, 0.16)' : 'rgba(23, 21, 19, 0.14)',
      ink: cs.getPropertyValue('--ink').trim() || (isDark ? '#F2EFEA' : '#171513'),
      accent: cs.getPropertyValue('--accent-text').trim() || cs.getPropertyValue('--accent').trim() || '#1E4FD6',
      amber: cs.getPropertyValue('--amber').trim() || '#A34808',
      highlight: isDark ? 'rgba(229, 154, 56, 0.34)' : 'rgba(229, 154, 56, 0.30)'
    };
  }

  function saveToSession() {
    strokeStore.delete(sessionKey);
    strokeStore.set(sessionKey, [...strokes]);
    persistStrokeStore();
  }

  function drawDotGrid(targetCtx, w, h, colors) {
    targetCtx.fillStyle = colors.paper;
    targetCtx.fillRect(0, 0, w, h);
    targetCtx.fillStyle = colors.dot;
    const spacing = 22;
    for (let y = spacing; y < h; y += spacing) {
      for (let x = spacing; x < w; x += spacing) {
        targetCtx.fillRect(x, y, 1.5, 1.5);
      }
    }
  }

  function drawSingleStroke(targetCtx, s, colors, alpha = 1) {
    if (!s.points || s.points.length === 0) return;
    targetCtx.save();
    if (alpha < 1) targetCtx.globalAlpha = alpha;
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';

    if (s.tool === 'eraser') {
      targetCtx.strokeStyle = colors.paper;
    } else if (s.tool === 'highlight') {
      targetCtx.strokeStyle = colors.highlight;
    } else {
      targetCtx.strokeStyle = colors[s.color] || colors.ink;
    }

    if (s.points.length === 1) {
      const p = s.points[0];
      const r = Math.max(1.2, computeStrokeWidth({ tool: s.tool, pressure: p.p, altitudeAngle: p.a }) / 2);
      targetCtx.fillStyle = targetCtx.strokeStyle;
      targetCtx.beginPath();
      targetCtx.arc(p.x, p.y, r, 0, Math.PI * 2);
      targetCtx.fill();
      targetCtx.restore();
      return;
    }

    for (let i = 1; i < s.points.length; i++) {
      const p0 = s.points[i - 1];
      const p1 = s.points[i];
      targetCtx.lineWidth = computeStrokeWidth({ tool: s.tool, pressure: p1.p, altitudeAngle: p1.a });
      targetCtx.beginPath();
      targetCtx.moveTo(p0.x, p0.y);
      const midX = (p0.x + p1.x) / 2;
      const midY = (p0.y + p1.y) / 2;
      targetCtx.quadraticCurveTo(p0.x, p0.y, midX, midY);
      targetCtx.lineTo(p1.x, p1.y);
      targetCtx.stroke();
    }
    targetCtx.restore();
  }

  function drawHoverReticle(targetCtx, h, colors) {
    targetCtx.save();
    const previewW = computeStrokeWidth({ tool, pressure: 0.5, altitudeAngle: h.a });
    const radius = Math.max(3, previewW / 2 + 1.5);
    targetCtx.strokeStyle = tool === 'eraser' ? colors.ink : tool === 'highlight' ? colors.amber : colors[inkColor] || colors.ink;
    targetCtx.globalAlpha = tool === 'eraser' ? 0.55 : 0.72;
    targetCtx.lineWidth = 1.25;
    targetCtx.beginPath();
    targetCtx.arc(h.x, h.y, radius, 0, Math.PI * 2);
    targetCtx.stroke();

    // Subtle tilt orientation indicator when Apple Pencil Pro is angled
    const alt = typeof h.a === 'number' ? h.a : HALF_PI;
    if (alt < HALF_PI - 0.15) {
      const az = typeof h.z === 'number' ? h.z : 0;
      const len = radius + 6;
      targetCtx.beginPath();
      targetCtx.moveTo(h.x + Math.cos(az) * radius, h.y + Math.sin(az) * radius);
      targetCtx.lineTo(h.x + Math.cos(az) * len, h.y + Math.sin(az) * len);
      targetCtx.stroke();
    }
    targetCtx.restore();
  }

  function syncOverlayLayer() {
    const hasAnnotations = Boolean(overlayData?.annotations?.length);
    if (!hasAnnotations || !overlayVisible) {
      overlaySvg.setAttribute('hidden', '');
      return;
    }
    renderOverlaySvg(overlaySvg, overlayData, cssW || overlayData.sourceWidth, cssH || overlayData.sourceHeight);
  }

  function rebuildCommittedLayer() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    cssW = rect.width;
    cssH = rect.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    if (offscreen.width !== targetW || offscreen.height !== targetH) {
      offscreen.width = targetW;
      offscreen.height = targetH;
    }
    offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = getThemeColors();
    drawDotGrid(offCtx, cssW, cssH, colors);
    for (const s of strokes) {
      drawSingleStroke(offCtx, s, colors);
    }
    presentFrame();
    syncOverlayLayer();
  }

  function presentFrame() {
    if (canvas.width === 0 || canvas.height === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(offscreen, 0, 0);
    if (activeStroke || hoverState) {
      const colors = getThemeColors();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (activeStroke) {
        drawSingleStroke(ctx, activeStroke, colors);
        // Ephemeral predicted ink: drawn on top of the active stroke to cut perceived latency, never committed
        if (predictedPoints.length > 0 && activeStroke.points.length > 0) {
          const anchor = activeStroke.points[activeStroke.points.length - 1];
          drawSingleStroke(
            ctx,
            { tool: activeStroke.tool, color: activeStroke.color, points: [anchor, ...predictedPoints] },
            colors,
            0.78
          );
        }
      } else if (hoverState) {
        drawHoverReticle(ctx, hoverState, colors);
      }
    }
  }

  function schedulePresent() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      presentFrame();
    });
  }

  // Prevent iPadOS Safari palm touches from triggering stray scroll/loupe while writing with Apple Pencil
  canvas.addEventListener(
    'touchstart',
    (e) => {
      if (!pencilOnly) return;
      const allDirect = Array.from(e.touches).every((t) => t.touchType !== 'stylus');
      if (allDirect) e.preventDefault();
    },
    { passive: false }
  );

  canvas.addEventListener('pointerdown', (e) => {
    const accept = shouldAcceptPointerDown({
      pointerType: e.pointerType,
      isPrimary: e.isPrimary,
      button: e.button,
      pencilOnly,
      hasActiveStroke: Boolean(activeStroke),
      activePointerType
    });
    if (!accept) return;

    e.preventDefault();
    hoverState = null;
    predictedPoints = [];
    try {
      canvas.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore InvalidStateError/NotFoundError on synthetic or interrupted pointers
    }
    activePointerId = e.pointerId;
    activePointerType = e.pointerType;
    const rect = canvas.getBoundingClientRect();
    const effectiveTool = e.pointerType === 'pen' && e.button === 5 ? 'eraser' : tool;
    activeStroke = { tool: effectiveTool, color: inkColor, points: [eventToSamplePoint(e, rect)] };
    redoStack = [];
    schedulePresent();
  });

  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    if (!activeStroke) {
      // Apple Pencil Pro hover preview (stylus hovering above display with no contact)
      if (e.pointerType === 'pen' && e.buttons === 0) {
        hoverState = eventToSamplePoint(e, rect);
        schedulePresent();
      }
      return;
    }
    if (e.pointerId !== activePointerId) return;
    e.preventDefault();
    const { committed, predicted } = extractMoveSamples(e, rect);
    for (const pt of committed) {
      activeStroke.points.push(pt);
    }
    predictedPoints = predicted;
    schedulePresent();
  });

  canvas.addEventListener('pointerleave', () => {
    if (hoverState) {
      hoverState = null;
      schedulePresent();
    }
  });

  function commitStroke(e) {
    if (!activeStroke || (e && e.pointerId !== activePointerId)) return;
    const committed = activeStroke;
    strokes.push(committed);
    activeStroke = null;
    predictedPoints = [];
    activePointerId = null;
    activePointerType = null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawSingleStroke(offCtx, committed, getThemeColors());
    presentFrame();
    saveToSession();
    syncToolbarState();
  }

  // On iPadOS, pointercancel fires when palm rejection, OS gestures, or Scribble interrupt a stroke.
  // Best practice: discard the cancelled stroke rather than committing stray marks.
  function cancelStroke(e) {
    if (!activeStroke || (e && e.pointerId !== activePointerId)) return;
    activeStroke = null;
    predictedPoints = [];
    activePointerId = null;
    activePointerType = null;
    presentFrame();
  }

  canvas.addEventListener('pointerup', commitStroke);
  canvas.addEventListener('pointercancel', cancelStroke);

  // Single-row 44x44px SVG icon toolbar
  const penBtn = el('button', { type: 'button', class: 'pencil-tool-btn', 'aria-pressed': 'true', 'aria-label': 'Pen', title: 'Pen' }, [
    makeIcon(['M12 20h9', 'M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z'])
  ]);
  const hiBtn = el('button', { type: 'button', class: 'pencil-tool-btn', 'aria-pressed': 'false', 'aria-label': 'Highlighter', title: 'Highlighter' }, [
    makeIcon(['m9 11-6 6v3h9l3-3', 'm22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4'])
  ]);
  const eraseBtn = el('button', { type: 'button', class: 'pencil-tool-btn', 'aria-pressed': 'false', 'aria-label': 'Eraser', title: 'Eraser' }, [
    makeIcon(['m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21', 'M22 21H7', 'm5 11 9 9'])
  ]);

  const swatches = [
    { id: 'ink', label: 'Ink color: Stone', cls: 'swatch-ink' },
    { id: 'accent', label: 'Ink color: Blue', cls: 'swatch-accent' },
    { id: 'amber', label: 'Ink color: Amber', cls: 'swatch-amber' }
  ].map((sw) => {
    const b = el(
      'button',
      {
        type: 'button',
        class: 'pencil-swatch-btn',
        'aria-pressed': String(sw.id === inkColor),
        'aria-label': sw.label,
        title: sw.label,
        onClick: () => {
          inkColor = sw.id;
          tool = 'pen';
          syncToolbarState();
        }
      },
      [el('span', { class: `swatch-dot ${sw.cls}` })]
    );
    return { id: sw.id, btn: b };
  });

  const undoBtn = el('button', { type: 'button', class: 'pencil-tool-btn', 'aria-label': 'Undo', title: 'Undo', disabled: true }, [
    makeIcon(['M3 7v6h6', 'M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13'])
  ]);
  const redoBtn = el('button', { type: 'button', class: 'pencil-tool-btn', 'aria-label': 'Redo', title: 'Redo', disabled: true }, [
    makeIcon(['M21 7v6h-6', 'M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3L21 13'])
  ]);
  const clearBtn = el('button', { type: 'button', class: 'pencil-tool-btn', 'aria-label': 'Clear scratchpad', title: 'Clear scratchpad' }, [
    makeIcon(['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'])
  ]);
  const palmBtn = el('button', { type: 'button', class: 'pencil-tool-btn', 'aria-pressed': 'true', 'aria-label': 'Pencil only (hand touches rejected)', title: 'Pencil only: ON (hand touches rejected — tap to allow finger drawing)' }, [
    makeIcon(['M18 11V6a2 2 0 0 0-4 0', 'M14 10V4a2 2 0 0 0-4 0v2', 'M10 10.5V6a2 2 0 0 0-4 0v8', 'M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15'])
  ]);

  // AI Overlay toggle button (compact 44x44px icon + count badge so toolbar never clips Fullscreen)
  const overlayBtnBadge = el('span', { class: 'pencil-overlay-badge', text: '0' });
  const overlayBtn = el('button', {
    type: 'button',
    class: 'pencil-tool-btn pencil-overlay-toggle',
    'aria-pressed': 'true',
    'aria-label': 'Toggle AI annotation overlay',
    title: 'Dismiss or reapply AI grading overlay',
    hidden: true
  }, [
    makeIcon(['M12 3 3 7.5 12 12l9-4.5L12 3Z', 'M3 12l9 4.5 9-4.5', 'M3 16.5 12 21l9-4.5']),
    overlayBtnBadge
  ]);

  // Question Peek button (visible when fullscreen so user can glance at the prompt anytime with 1 tap)
  const questionBtn = el('button', {
    type: 'button',
    class: 'pencil-label-btn pencil-q-toggle',
    'aria-expanded': 'false',
    'aria-label': 'View question prompt',
    title: 'Show or hide the question prompt',
    hidden: true
  }, [
    makeIcon(['M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z']),
    el('span', { text: 'Question' })
  ]);

  // Fullscreen toggle button
  const fsBtn = el('button', {
    type: 'button',
    class: 'pencil-tool-btn',
    'aria-pressed': 'false',
    'aria-label': 'Fullscreen scratchpad',
    title: 'Toggle fullscreen Apple Pencil Pro canvas'
  }, [
    makeIcon(['M15 3h6v6', 'M9 21H3v-6', 'M21 3l-7 7', 'M3 21l7-7'])
  ]);

  // Collapsible Question Peek Drawer inside fullscreen mode
  const peekDrawer = el('div', { class: 'pencil-question-peek', hidden: true });
  if (question) {
    peekDrawer.appendChild(
      el('div', { class: 'pencil-peek-head' }, [
        el('span', { class: 'lab-badge', text: `${question.code.replace(/\s*·\s*/g, ': ')} (${question.marks} marks)` }),
        el('button', {
          type: 'button',
          class: 'text-btn pencil-peek-close',
          text: 'Hide',
          onClick: () => {
            showQuestionPeek = false;
            syncToolbarState();
          }
        })
      ])
    );
    peekDrawer.appendChild(el('p', { class: 'pencil-peek-prompt', text: question.prompt }));
    if (question.checkpoints?.length) {
      peekDrawer.appendChild(
        el(
          'ul',
          { class: 'pencil-peek-cps' },
          question.checkpoints.map((cp) => el('li', { text: `${cp.label} (${cp.marks}m)` }))
        )
      );
    }
  }

  const hintBar = el('p', { class: 'pencil-hint', text: hintText });
  const stage = el('div', { class: 'pencil-stage' }, [canvas, overlaySvg]);

  function syncToolbarState() {
    penBtn.setAttribute('aria-pressed', String(tool === 'pen'));
    hiBtn.setAttribute('aria-pressed', String(tool === 'highlight'));
    eraseBtn.setAttribute('aria-pressed', String(tool === 'eraser'));
    swatches.forEach((s) => s.btn.setAttribute('aria-pressed', String(tool === 'pen' && inkColor === s.id)));
    palmBtn.setAttribute('aria-pressed', String(pencilOnly));
    palmBtn.title = pencilOnly
      ? 'Pencil only: ON (hand touches rejected — tap to allow finger drawing)'
      : 'Pencil only: OFF (finger drawing allowed — tap to reject hand touches)';
    fsBtn.setAttribute('aria-pressed', String(isFullscreen));
    fsBtn.setAttribute('aria-label', isFullscreen ? 'Exit fullscreen scratchpad' : 'Fullscreen scratchpad');
    fsBtn.title = isFullscreen ? 'Exit fullscreen (Esc)' : 'Toggle fullscreen Apple Pencil Pro canvas';

    const annCount = overlayData?.annotations?.length || 0;
    overlayBtn.hidden = annCount === 0;
    overlayBtn.setAttribute('aria-pressed', String(overlayVisible));
    overlayBtn.setAttribute('aria-label', overlayVisible ? `Dismiss AI overlay (${annCount} marks)` : `Reapply AI overlay (${annCount} marks)`);
    overlayBtn.title = overlayVisible ? 'Dismiss AI annotation overlay' : 'Reapply AI annotation overlay';
    overlayBtnBadge.textContent = String(annCount);

    questionBtn.hidden = !isFullscreen || !question;
    questionBtn.setAttribute('aria-expanded', String(showQuestionPeek));
    peekDrawer.hidden = !isFullscreen || !showQuestionPeek || !question;

    undoBtn.disabled = strokes.length === 0;
    redoBtn.disabled = redoStack.length === 0;
    hintBar.textContent = pencilOnly
      ? `${hintText}  (Palm rejection ON)`
      : `${hintText}  (Finger drawing allowed)`;
  }

  penBtn.addEventListener('click', () => { tool = 'pen'; syncToolbarState(); });
  hiBtn.addEventListener('click', () => { tool = 'highlight'; syncToolbarState(); });
  eraseBtn.addEventListener('click', () => { tool = 'eraser'; syncToolbarState(); });

  undoBtn.addEventListener('click', () => {
    if (strokes.length === 0) return;
    redoStack.push(strokes.pop());
    saveToSession();
    syncToolbarState();
    rebuildCommittedLayer();
  });

  redoBtn.addEventListener('click', () => {
    if (redoStack.length === 0) return;
    strokes.push(redoStack.pop());
    saveToSession();
    syncToolbarState();
    rebuildCommittedLayer();
  });

  clearBtn.addEventListener('click', () => {
    if (strokes.length === 0) return;
    const backup = [...strokes];
    strokes = [];
    redoStack = [];
    saveToSession();
    syncToolbarState();
    rebuildCommittedLayer();
    showToast('Scratchpad cleared.', {
      durationMs: 6000,
      actionLabel: 'Undo',
      onAction: () => {
        strokes = backup;
        saveToSession();
        syncToolbarState();
        rebuildCommittedLayer();
      }
    });
  });

  palmBtn.addEventListener('click', () => {
    pencilOnly = !pencilOnly;
    syncToolbarState();
    showToast(pencilOnly ? 'Pencil only ON — hand touches ignored.' : 'Finger drawing enabled.');
  });

  function setOverlayVisible(nextVisible, notify = true) {
    overlayVisible = Boolean(nextVisible);
    syncToolbarState();
    syncOverlayLayer();
    if (notify) onOverlayToggle?.(overlayVisible);
  }

  overlayBtn.addEventListener('click', () => {
    setOverlayVisible(!overlayVisible, true);
  });

  questionBtn.addEventListener('click', () => {
    showQuestionPeek = !showQuestionPeek;
    syncToolbarState();
    requestAnimationFrame(rebuildCommittedLayer);
  });

  const toolbar = el('div', { class: 'pencil-toolbar', role: 'toolbar', 'aria-label': 'Apple Pencil tools' }, [
    el('div', { class: 'pencil-tool-group' }, [penBtn, hiBtn, eraseBtn]),
    el('div', { class: 'pencil-tool-group pencil-swatch-group' }, swatches.map((s) => s.btn)),
    el('div', { class: 'pencil-tool-group' }, [undoBtn, redoBtn, clearBtn, palmBtn, overlayBtn, questionBtn, fsBtn])
  ]);

  const wrapper = el('div', { class: 'pencil-pad' }, [
    toolbar,
    peekDrawer,
    hintBar,
    stage
  ]);

  function setFullscreen(next) {
    isFullscreen = Boolean(next);
    if (!isFullscreen) showQuestionPeek = false;
    wrapper.classList.toggle('is-fullscreen', isFullscreen);
    document.body.classList.toggle('pencil-fullscreen-open', isFullscreen);
    syncToolbarState();
    requestAnimationFrame(rebuildCommittedLayer);
  }

  fsBtn.addEventListener('click', () => setFullscreen(!isFullscreen));

  // Escape closes Question Peek first, then exits Fullscreen ([IA-12])
  const onKeyDown = (e) => {
    if (e.key === 'Escape' && isFullscreen) {
      e.preventDefault();
      if (showQuestionPeek) {
        showQuestionPeek = false;
        syncToolbarState();
        requestAnimationFrame(rebuildCommittedLayer);
      } else {
        setFullscreen(false);
        fsBtn.focus();
      }
    }
  };
  window.addEventListener('keydown', onKeyDown);

  const allToolbarButtons = [penBtn, hiBtn, eraseBtn, ...swatches.map((s) => s.btn), undoBtn, redoBtn, clearBtn, palmBtn, overlayBtn, questionBtn, fsBtn];
  allToolbarButtons.forEach((b, idx) => {
    b.setAttribute('tabindex', idx === 0 ? '0' : '-1');
    b.addEventListener('keydown', (e) => {
      const visible = allToolbarButtons.filter((btn) => !btn.hidden);
      const curIdx = visible.indexOf(b);
      if (curIdx < 0) return;
      let next = null;
      if (e.key === 'ArrowRight') next = (curIdx + 1) % visible.length;
      else if (e.key === 'ArrowLeft') next = (curIdx - 1 + visible.length) % visible.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = visible.length - 1;
      if (next !== null) {
        e.preventDefault();
        allToolbarButtons.forEach((btn) => btn.setAttribute('tabindex', '-1'));
        visible[next].setAttribute('tabindex', '0');
        visible[next].focus();
      }
    });
  });

  let resizeObs = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObs = new ResizeObserver(() => rebuildCommittedLayer());
    resizeObs.observe(stage);
  }

  let themeObs = null;
  if (typeof MutationObserver !== 'undefined') {
    themeObs = new MutationObserver(() => rebuildCommittedLayer());
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  requestAnimationFrame(() => {
    syncToolbarState();
    rebuildCommittedLayer();
  });

  function toPngExport() {
    let maxX = Math.max(600, Math.round(cssW || 720));
    let maxY = Math.max(420, Math.round(cssH || 460));
    for (const s of strokes) {
      for (const pt of s.points) {
        if (pt.x + 24 > maxX) maxX = Math.ceil(pt.x + 24);
        if (pt.y + 24 > maxY) maxY = Math.ceil(pt.y + 24);
      }
    }
    const MAX_DIM = 1200;
    const scale = Math.min(1, MAX_DIM / Math.max(maxX, maxY));
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(maxX * scale));
    out.height = Math.max(1, Math.round(maxY * scale));
    const octx = out.getContext('2d');
    const lightColors = {
      paper: '#FFFEFB',
      dot: 'rgba(23, 21, 19, 0.12)',
      ink: '#171513',
      accent: '#1E4FD6',
      amber: '#A34808',
      highlight: 'rgba(229, 154, 56, 0.30)'
    };
    octx.save();
    octx.scale(scale, scale);
    drawDotGrid(octx, maxX, maxY, lightColors);
    for (const s of strokes) {
      drawSingleStroke(octx, s, lightColors);
    }
    octx.restore();
    // JPEG on crisp paper background is 4-6x smaller than PNG for fast 5G/iOS uploads
    let dataUrl = '';
    try {
      dataUrl = out.toDataURL('image/jpeg', 0.88);
    } catch {
      dataUrl = out.toDataURL('image/png');
    }
    if (!dataUrl || !dataUrl.startsWith('data:image/')) {
      dataUrl = out.toDataURL('image/png');
    }
    return {
      pngDataUrl: dataUrl,
      width: maxX,
      height: maxY
    };
  }

  return {
    element: wrapper,
    hasInk() {
      return strokes.length > 0;
    },
    destroy() {
      resizeObs?.disconnect();
      themeObs?.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      document.body.classList.remove('pencil-fullscreen-open');
    },
    redraw: rebuildCommittedLayer,
    setOverlay(nextOverlay, visible = true) {
      overlayData = nextOverlay || null;
      overlayVisible = Boolean(visible);
      syncToolbarState();
      syncOverlayLayer();
    },
    setOverlayVisible(nextVisible) {
      setOverlayVisible(nextVisible, false);
    },
    isOverlayVisible() {
      return overlayVisible && Boolean(overlayData?.annotations?.length);
    },
    toPngExport,
    toPngDataUrl() {
      return toPngExport().pngDataUrl;
    }
  };
}
