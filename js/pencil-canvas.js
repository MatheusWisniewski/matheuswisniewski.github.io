/**
 * Apple Pencil Pro Interactive Engineering Scratchpad
 * - Pressure-sensitive smooth vector strokes (120Hz coalesced pointer events)
 * - Palm rejection ("Pencil only" toggle ignores touch while pen writes freely)
 * - Vector Undo / Redo / Clear with undo recovery
 * - High-DPI dot-grid paper + crisp PNG export for optional AI Vision grading
 */

import { el, showToast } from './ui.js';

const strokeStore = new Map(); // sessionKey -> Array<Stroke>

export function createPencilCanvas({ sessionKey, hintText = 'Use Apple Pencil Pro to work out algebra or draw diagrams.' }) {
  let tool = 'pen'; // 'pen' | 'highlight' | 'eraser'
  let pencilOnly = false;
  let expanded = false;
  let strokes = strokeStore.get(sessionKey) ? [...strokeStore.get(sessionKey)] : [];
  let redoStack = [];
  let activeStroke = null;
  let activePointerId = null;

  const canvas = el('canvas', {
    class: 'pencil-canvas',
    'aria-label': 'Apple Pencil Pro handwriting and diagram scratchpad'
  });
  const ctx = canvas.getContext('2d');

  function getThemeColors() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    return isDark
      ? {
          paper: '#1B1A18',
          dot: 'rgba(242, 239, 234, 0.16)',
          ink: '#F2EFEA',
          highlight: 'rgba(229, 154, 56, 0.34)'
        }
      : {
          paper: '#FFFEFB',
          dot: 'rgba(23, 21, 19, 0.14)',
          ink: '#171513',
          highlight: 'rgba(229, 154, 56, 0.32)'
        };
  }

  function saveToSession() {
    strokeStore.set(sessionKey, [...strokes]);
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

  function drawSingleStroke(targetCtx, s, colors) {
    if (!s.points || s.points.length === 0) return;
    targetCtx.save();
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';

    if (s.tool === 'eraser') {
      targetCtx.strokeStyle = colors.paper;
      targetCtx.lineWidth = 18;
    } else if (s.tool === 'highlight') {
      targetCtx.strokeStyle = colors.highlight;
      targetCtx.lineWidth = 14;
    } else {
      targetCtx.strokeStyle = colors.ink;
    }

    if (s.points.length === 1) {
      const p = s.points[0];
      const r = s.tool === 'pen' ? Math.max(1.2, (p.p || 0.5) * 2.2) : targetCtx.lineWidth / 2;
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
      if (s.tool === 'pen') {
        const pressure = p1.p > 0 ? p1.p : 0.5;
        targetCtx.lineWidth = 1.4 + pressure * 2.8;
      }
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

  function redraw() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = getThemeColors();
    drawDotGrid(ctx, rect.width, rect.height, colors);
    for (const s of strokes) {
      drawSingleStroke(ctx, s, colors);
    }
    if (activeStroke) {
      drawSingleStroke(ctx, activeStroke, colors);
    }
  }

  function getPoint(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      p: e.pointerType === 'pen' ? e.pressure : 0.5
    };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (pencilOnly && e.pointerType === 'touch') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    canvas.setPointerCapture?.(e.pointerId);
    activePointerId = e.pointerId;
    // Support Apple Pencil eraser barrel button (button === 5) automatically
    const effectiveTool = e.pointerType === 'pen' && e.button === 5 ? 'eraser' : tool;
    activeStroke = { tool: effectiveTool, points: [getPoint(e)] };
    redoStack = [];
    redraw();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!activeStroke || e.pointerId !== activePointerId) return;
    e.preventDefault();
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
    for (const ev of events) {
      activeStroke.points.push(getPoint(ev));
    }
    redraw();
  });

  function finishStroke(e) {
    if (!activeStroke || (e && e.pointerId !== activePointerId)) return;
    strokes.push(activeStroke);
    activeStroke = null;
    activePointerId = null;
    saveToSession();
    syncToolbarState();
    redraw();
  }

  canvas.addEventListener('pointerup', finishStroke);
  canvas.addEventListener('pointercancel', finishStroke);

  // Build crisp 44px-tall Apple Pencil Pro tool strip
  const penBtn = el('button', { type: 'button', class: 'pencil-tool-btn', 'aria-pressed': 'true', text: 'Pen' });
  const hiBtn = el('button', { type: 'button', class: 'pencil-tool-btn', 'aria-pressed': 'false', text: 'Highlight' });
  const eraseBtn = el('button', { type: 'button', class: 'pencil-tool-btn', 'aria-pressed': 'false', text: 'Eraser' });
  const undoBtn = el('button', { type: 'button', class: 'pencil-tool-btn', text: 'Undo', disabled: true });
  const clearBtn = el('button', { type: 'button', class: 'pencil-tool-btn', text: 'Clear' });
  const palmBtn = el('button', { type: 'button', class: 'pencil-tool-btn', 'aria-pressed': 'false', text: 'Pencil only', title: 'Ignore finger touches for palm rejection' });
  const expandBtn = el('button', { type: 'button', class: 'pencil-tool-btn', 'aria-pressed': 'false', text: 'Tall' });

  function syncToolbarState() {
    penBtn.setAttribute('aria-pressed', String(tool === 'pen'));
    hiBtn.setAttribute('aria-pressed', String(tool === 'highlight'));
    eraseBtn.setAttribute('aria-pressed', String(tool === 'eraser'));
    palmBtn.setAttribute('aria-pressed', String(pencilOnly));
    expandBtn.setAttribute('aria-pressed', String(expanded));
    undoBtn.disabled = strokes.length === 0;
  }

  penBtn.addEventListener('click', () => { tool = 'pen'; syncToolbarState(); });
  hiBtn.addEventListener('click', () => { tool = 'highlight'; syncToolbarState(); });
  eraseBtn.addEventListener('click', () => { tool = 'eraser'; syncToolbarState(); });

  undoBtn.addEventListener('click', () => {
    if (strokes.length === 0) return;
    redoStack.push(strokes.pop());
    saveToSession();
    syncToolbarState();
    redraw();
  });

  clearBtn.addEventListener('click', () => {
    if (strokes.length === 0) return;
    const backup = [...strokes];
    strokes = [];
    saveToSession();
    syncToolbarState();
    redraw();
    showToast('Scratchpad cleared.', {
      durationMs: 6000,
      actionLabel: 'Undo',
      onAction: () => {
        strokes = backup;
        saveToSession();
        syncToolbarState();
        redraw();
      }
    });
  });

  palmBtn.addEventListener('click', () => {
    pencilOnly = !pencilOnly;
    syncToolbarState();
  });

  const stage = el('div', { class: 'pencil-stage' }, [canvas]);

  expandBtn.addEventListener('click', () => {
    expanded = !expanded;
    stage.classList.toggle('is-expanded', expanded);
    syncToolbarState();
    requestAnimationFrame(redraw);
  });

  const toolbar = el('div', { class: 'pencil-toolbar', role: 'toolbar', 'aria-label': 'Apple Pencil tools' }, [
    el('div', { class: 'pencil-tool-group' }, [penBtn, hiBtn, eraseBtn]),
    el('div', { class: 'pencil-tool-group' }, [undoBtn, clearBtn, palmBtn, expandBtn])
  ]);

  const wrapper = el('div', { class: 'pencil-pad' }, [
    toolbar,
    el('p', { class: 'pencil-hint', text: hintText }),
    stage
  ]);

  // ResizeObserver keeps dot-grid & strokes razor-sharp on iPad rotation
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => redraw());
    ro.observe(stage);
  }
  requestAnimationFrame(() => {
    syncToolbarState();
    redraw();
  });

  return {
    element: wrapper,
    hasInk() {
      return strokes.length > 0;
    },
    redraw,
    /**
     * Export high-contrast light-paper PNG (optimal for AI Vision handwriting reading)
     */
    toPngDataUrl() {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(600, Math.round(rect.width || 720));
      const h = Math.max(420, Math.round(rect.height || 460));
      const out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      const octx = out.getContext('2d');
      const lightColors = {
        paper: '#FFFEFB',
        dot: 'rgba(23, 21, 19, 0.12)',
        ink: '#171513',
        highlight: 'rgba(229, 154, 56, 0.32)'
      };
      drawDotGrid(octx, w, h, lightColors);
      for (const s of strokes) {
        drawSingleStroke(octx, s, lightColors);
      }
      return out.toDataURL('image/png');
    }
  };
}
