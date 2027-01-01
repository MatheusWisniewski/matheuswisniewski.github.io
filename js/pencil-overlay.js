/**
 * AI Handwriting Annotation Overlay — Normalization & Safe SVG Renderer
 * - Converts Gemini tool calls (draw_shape, draw_line, add_text, add_mark) into
 *   sanitized normalized [0..1000] annotations
 * - Renders crisp, theme-aware vector overlays onto an SVG layer aligned 1:1
 *   with the Apple Pencil Pro scratchpad's source pixel coordinates
 * - Zero innerHTML, strict CSP compliant, pointer-events: none so Apple Pencil
 *   inking stays completely uninterrupted
 */

import { svgEl, clearNode } from './ui.js';

export const MAX_OVERLAY_ANNOTATIONS = 20;

const VALID_TONES = new Set(['correct', 'error', 'hint', 'neutral']);
const VALID_SHAPES = new Set(['rect', 'circle', 'ellipse', 'highlight']);
const VALID_LINE_STYLES = new Set(['arrow', 'line', 'dashed_arrow', 'dashed_line', 'underline', 'strikethrough']);
const VALID_TEXT_KINDS = new Set(['callout', 'formula', 'next_step']);
const VALID_MARKS = new Set(['check', 'cross', 'question', 'star']);

function clampNum(v, min = 0, max = 1000, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function cleanText(v, maxLen = 110) {
  return String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizeTone(v, fallback = 'hint') {
  const t = String(v || '').toLowerCase().trim();
  return VALID_TONES.has(t) ? t : fallback;
}

/**
 * Convert an array of raw Gemini functionCall objects ({ name, args }) into
 * sanitized overlay annotation descriptors.
 */
export function normalizeAnnotationCalls(functionCalls = []) {
  if (!Array.isArray(functionCalls)) return [];
  const out = [];

  for (const call of functionCalls) {
    if (out.length >= MAX_OVERLAY_ANNOTATIONS) break;
    if (!call || typeof call !== 'object') continue;
    const name = String(call.name || '');
    const args = call.args && typeof call.args === 'object' ? call.args : {};

    if (name === 'draw_shape') {
      const shape = VALID_SHAPES.has(args.shape) ? args.shape : 'rect';
      const x = clampNum(args.x, 0, 980, 100);
      const y = clampNum(args.y, 0, 980, 100);
      const width = clampNum(args.width, 20, 1000 - x, 160);
      const height = clampNum(args.height, 20, 1000 - y, 90);
      out.push({
        type: 'shape',
        shape,
        x,
        y,
        width,
        height,
        tone: normalizeTone(args.tone, shape === 'highlight' ? 'hint' : 'neutral'),
        dashed: Boolean(args.dashed),
        label: cleanText(args.label, 48)
      });
    } else if (name === 'draw_line') {
      const style = VALID_LINE_STYLES.has(args.style) ? args.style : 'arrow';
      const x1 = clampNum(args.x1, 0, 1000, 100);
      const y1 = clampNum(args.y1, 0, 1000, 100);
      const x2 = clampNum(args.x2, 0, 1000, 300);
      const y2 = clampNum(args.y2, 0, 1000, 100);
      if (Math.hypot(x2 - x1, y2 - y1) < 4) continue;
      const defaultTone = style === 'strikethrough' ? 'error' : style === 'underline' ? 'correct' : 'hint';
      out.push({
        type: 'line',
        style,
        x1,
        y1,
        x2,
        y2,
        tone: normalizeTone(args.tone, defaultTone),
        label: cleanText(args.label, 48)
      });
    } else if (name === 'add_text') {
      const text = cleanText(args.text, 110);
      if (!text) continue;
      const kind = VALID_TEXT_KINDS.has(args.kind) ? args.kind : 'callout';
      const defaultTone = kind === 'next_step' ? 'hint' : kind === 'formula' ? 'neutral' : 'hint';
      out.push({
        type: 'text',
        x: clampNum(args.x, 10, 990, 500),
        y: clampNum(args.y, 10, 990, 500),
        text,
        kind,
        tone: normalizeTone(args.tone, defaultTone)
      });
    } else if (name === 'add_mark') {
      const mark = VALID_MARKS.has(args.mark) ? args.mark : 'check';
      const defaultTone = mark === 'check' || mark === 'star' ? 'correct' : mark === 'cross' ? 'error' : 'hint';
      out.push({
        type: 'mark',
        x: clampNum(args.x, 15, 985, 500),
        y: clampNum(args.y, 15, 985, 500),
        mark,
        tone: normalizeTone(args.tone, defaultTone),
        label: cleanText(args.label, 36)
      });
    }
  }

  return out;
}

/**
 * Map a normalized [0..1000] coordinate to canvas CSS pixels using the exported image dimensions.
 */
export function mapNormalizedPoint(nx, ny, sourceWidth, sourceHeight) {
  const sw = Math.max(1, Number(sourceWidth) || 720);
  const sh = Math.max(1, Number(sourceHeight) || 460);
  return {
    x: (clampNum(nx, 0, 1000) / 1000) * sw,
    y: (clampNum(ny, 0, 1000) / 1000) * sh
  };
}

function wrapLines(text, maxChars = 34) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if ((cur + ' ' + w).length <= maxChars) {
      cur += ' ' + w;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  lines.push(cur);
  return lines.slice(0, 4);
}

function buildPillGroup(x, y, text, tone, stageW, stageH, { kind = 'callout', maxChars = 34, compact = false, preferLeftOf = null } = {}) {
  const lines = wrapLines(text, maxChars);
  if (lines.length === 0) return null;

  const fontSize = compact ? 11 : 12.5;
  const lineH = compact ? 14 : 16;
  const charW = kind === 'formula' ? 8.2 : compact ? 7.4 : 7.8;
  const padX = compact ? 10 : 12;
  const padY = compact ? 4 : 6;
  const accentOffset = kind === 'next_step' ? 6 : 0;
  const maxLineLen = Math.max(...lines.map((l) => l.length));
  const estW = Math.min(Math.max(44, Math.round(maxLineLen * charW + padX * 2 + accentOffset)), Math.max(160, stageW - 16));
  const pillH = Math.round(lines.length * lineH + padY * 2);

  let targetX = x;
  if (preferLeftOf !== null && targetX + estW > stageW - 8) {
    targetX = preferLeftOf - estW;
  }
  const clampedX = Math.max(8, Math.min(targetX, Math.max(8, stageW - estW - 8)));
  const clampedY = Math.max(8, Math.min(y, Math.max(8, stageH - pillH - 8)));

  const g = svgEl('g', {
    class: `overlay-pill overlay-tone-${tone}${kind === 'formula' ? ' is-formula' : ''}${kind === 'next_step' ? ' is-next-step' : ''}`
  });

  const bgRect = svgEl('rect', {
    x: clampedX,
    y: clampedY,
    width: estW,
    height: pillH,
    rx: compact ? 6 : 8,
    class: 'overlay-pill-bg'
  });
  g.appendChild(bgRect);

  let accentBar = null;
  if (kind === 'next_step') {
    accentBar = svgEl('rect', {
      x: clampedX,
      y: clampedY,
      width: 4,
      height: pillH,
      rx: 2,
      class: 'overlay-pill-accent'
    });
    g.appendChild(accentBar);
  }

  const textX = clampedX + padX + (kind === 'next_step' ? 4 : 0);
  const textEl = svgEl('text', {
    x: textX,
    y: clampedY + padY + fontSize - 1,
    'font-size': fontSize,
    class: 'overlay-pill-text'
  });

  lines.forEach((line, idx) => {
    textEl.appendChild(
      svgEl('tspan', {
        x: textX,
        dy: idx === 0 ? 0 : lineH,
        text: line
      })
    );
  });
  g.appendChild(textEl);

  // Store layout metadata so renderOverlaySvg can tighten/expand rect to exact getBBox() once mounted
  g._pillMeta = { bgRect, accentBar, textEl, padX, padY, accentOffset, desiredX: x, preferLeftOf, stageW, stageH };
  return g;
}

function fitMountedPills(svgRoot) {
  const pills = svgRoot.querySelectorAll('.overlay-pill');
  pills.forEach((g) => {
    const meta = g._pillMeta;
    if (!meta || typeof meta.textEl.getBBox !== 'function') return;
    try {
      const box = meta.textEl.getBBox();
      if (!box || box.width <= 0) return;
      const exactW = Math.min(Math.ceil(box.width + meta.padX * 2 + meta.accentOffset), Math.max(120, meta.stageW - 16));
      const exactH = Math.ceil(box.height + meta.padY * 2);
      let nextX = meta.desiredX;
      if (meta.preferLeftOf !== null && nextX + exactW > meta.stageW - 8) {
        nextX = meta.preferLeftOf - exactW;
      }
      const finalX = Math.max(8, Math.min(nextX, Math.max(8, meta.stageW - exactW - 8)));
      const curY = Number(meta.bgRect.getAttribute('y')) || 8;
      const finalY = Math.max(8, Math.min(curY, Math.max(8, meta.stageH - exactH - 8)));
      const textX = finalX + meta.padX + (meta.accentOffset ? 4 : 0);

      meta.bgRect.setAttribute('x', finalX.toFixed(1));
      meta.bgRect.setAttribute('y', finalY.toFixed(1));
      meta.bgRect.setAttribute('width', exactW.toFixed(1));
      meta.bgRect.setAttribute('height', exactH.toFixed(1));
      if (meta.accentBar) {
        meta.accentBar.setAttribute('x', finalX.toFixed(1));
        meta.accentBar.setAttribute('y', finalY.toFixed(1));
        meta.accentBar.setAttribute('height', exactH.toFixed(1));
      }
      meta.textEl.setAttribute('x', textX.toFixed(1));
      const dyShift = finalY - curY;
      if (dyShift !== 0) {
        const curTextY = Number(meta.textEl.getAttribute('y')) || finalY + 14;
        meta.textEl.setAttribute('y', (curTextY + dyShift).toFixed(1));
      }
      meta.textEl.querySelectorAll('tspan').forEach((ts) => ts.setAttribute('x', textX.toFixed(1)));
    } catch {
      /* getBBox throws if SVG is hidden/detached; heuristic width stays active */
    }
  });
}

function buildArrowHead(x1, y1, x2, y2, size = 10) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const spread = Math.PI / 6.5;
  const ax = x2 - size * Math.cos(angle - spread);
  const ay = y2 - size * Math.sin(angle - spread);
  const bx = x2 - size * Math.cos(angle + spread);
  const by = y2 - size * Math.sin(angle + spread);
  return `${x2.toFixed(1)},${y2.toFixed(1)} ${ax.toFixed(1)},${ay.toFixed(1)} ${bx.toFixed(1)},${by.toFixed(1)}`;
}

/**
 * Render an overlay dataset ({ sourceWidth, sourceHeight, annotations }) into an SVG element.
 */
export function renderOverlaySvg(svgRoot, overlayData, stageWidth, stageHeight) {
  if (!svgRoot) return;
  clearNode(svgRoot);

  const annotations = overlayData?.annotations;
  if (!Array.isArray(annotations) || annotations.length === 0) {
    svgRoot.setAttribute('hidden', '');
    return;
  }

  const sw = Math.max(1, Number(overlayData.sourceWidth) || stageWidth || 720);
  const sh = Math.max(1, Number(overlayData.sourceHeight) || stageHeight || 460);
  const vw = Math.max(1, Math.round(stageWidth || sw));
  const vh = Math.max(1, Math.round(stageHeight || sh));

  svgRoot.removeAttribute('hidden');
  svgRoot.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
  svgRoot.setAttribute('width', String(vw));
  svgRoot.setAttribute('height', String(vh));

  // Render shapes/highlights first, then lines, then marks & text pills on top for legibility
  const ordered = [
    ...annotations.filter((a) => a.type === 'shape'),
    ...annotations.filter((a) => a.type === 'line'),
    ...annotations.filter((a) => a.type === 'mark'),
    ...annotations.filter((a) => a.type === 'text')
  ];

  ordered.forEach((ann) => {
    const itemGroup = svgEl('g', { class: `overlay-item overlay-tone-${ann.tone}` });

    if (ann.type === 'shape') {
      const tl = mapNormalizedPoint(ann.x, ann.y, sw, sh);
      const pw = Math.max(18, (ann.width / 1000) * sw);
      const ph = Math.max(18, (ann.height / 1000) * sh);
      const dash = ann.dashed ? '6 4' : null;
      const cls = ann.shape === 'highlight' ? 'overlay-highlight' : 'overlay-shape';

      if (ann.shape === 'circle') {
        const r = Math.max(12, Math.min(pw, ph) / 2);
        itemGroup.appendChild(
          svgEl('circle', {
            cx: (tl.x + pw / 2).toFixed(1),
            cy: (tl.y + ph / 2).toFixed(1),
            r: r.toFixed(1),
            class: cls,
            'stroke-dasharray': dash
          })
        );
      } else if (ann.shape === 'ellipse') {
        itemGroup.appendChild(
          svgEl('ellipse', {
            cx: (tl.x + pw / 2).toFixed(1),
            cy: (tl.y + ph / 2).toFixed(1),
            rx: Math.max(14, pw / 2).toFixed(1),
            ry: Math.max(10, ph / 2).toFixed(1),
            class: cls,
            'stroke-dasharray': dash
          })
        );
      } else {
        itemGroup.appendChild(
          svgEl('rect', {
            x: tl.x.toFixed(1),
            y: tl.y.toFixed(1),
            width: pw.toFixed(1),
            height: ph.toFixed(1),
            rx: ann.shape === 'highlight' ? 6 : 10,
            class: cls,
            'stroke-dasharray': dash
          })
        );
      }

      if (ann.label) {
        const labelY = tl.y >= 28 ? tl.y - 24 : tl.y + 6;
        const pill = buildPillGroup(tl.x, labelY, ann.label, ann.tone, vw, vh, { compact: true, maxChars: 28 });
        if (pill) itemGroup.appendChild(pill);
      }
    } else if (ann.type === 'line') {
      const p1 = mapNormalizedPoint(ann.x1, ann.y1, sw, sh);
      const p2 = mapNormalizedPoint(ann.x2, ann.y2, sw, sh);
      const isDashed = ann.style === 'dashed_arrow' || ann.style === 'dashed_line';
      const hasArrow = ann.style === 'arrow' || ann.style === 'dashed_arrow';
      const isStrike = ann.style === 'strikethrough';

      // Shorten arrow shaft slightly so it meets the base of the arrowhead cleanly
      let endX = p2.x;
      let endY = p2.y;
      if (hasArrow) {
        const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (len > 12) {
          const trim = 7 / len;
          endX = p2.x - (p2.x - p1.x) * trim;
          endY = p2.y - (p2.y - p1.y) * trim;
        }
      }

      itemGroup.appendChild(
        svgEl('line', {
          x1: p1.x.toFixed(1),
          y1: p1.y.toFixed(1),
          x2: endX.toFixed(1),
          y2: endY.toFixed(1),
          class: isStrike ? 'overlay-line is-strike' : 'overlay-line',
          'stroke-dasharray': isDashed ? '6 4' : null
        })
      );

      if (hasArrow) {
        itemGroup.appendChild(
          svgEl('polygon', {
            points: buildArrowHead(p1.x, p1.y, p2.x, p2.y, 10),
            class: 'overlay-arrowhead'
          })
        );
      }

      if (ann.label) {
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2 - 22;
        const pill = buildPillGroup(mx - 40, my, ann.label, ann.tone, vw, vh, { compact: true, maxChars: 28 });
        if (pill) itemGroup.appendChild(pill);
      }
    } else if (ann.type === 'mark') {
      const pt = mapNormalizedPoint(ann.x, ann.y, sw, sh);
      const cx = Math.max(16, Math.min(pt.x, Math.max(16, vw - 16)));
      const cy = Math.max(16, Math.min(pt.y, Math.max(16, vh - 16)));

      itemGroup.appendChild(svgEl('circle', { cx: cx.toFixed(1), cy: cy.toFixed(1), r: '13', class: 'overlay-mark-bg' }));

      if (ann.mark === 'check') {
        itemGroup.appendChild(
          svgEl('path', {
            d: `M ${(cx - 5.5).toFixed(1)} ${(cy + 0.5).toFixed(1)} l 3.8 4 l 7.5 -8.5`,
            class: 'overlay-mark-glyph'
          })
        );
      } else if (ann.mark === 'cross') {
        itemGroup.appendChild(
          svgEl('path', {
            d: `M ${(cx - 4.5).toFixed(1)} ${(cy - 4.5).toFixed(1)} l 9 9 M ${(cx + 4.5).toFixed(1)} ${(cy - 4.5).toFixed(1)} l -9 9`,
            class: 'overlay-mark-glyph'
          })
        );
      } else if (ann.mark === 'question') {
        itemGroup.appendChild(
          svgEl('text', {
            x: cx.toFixed(1),
            y: (cy + 5).toFixed(1),
            'text-anchor': 'middle',
            class: 'overlay-mark-text',
            text: '?'
          })
        );
      } else if (ann.mark === 'star') {
        itemGroup.appendChild(
          svgEl('text', {
            x: cx.toFixed(1),
            y: (cy + 5).toFixed(1),
            'text-anchor': 'middle',
            class: 'overlay-mark-text',
            text: '★'
          })
        );
      }

      if (ann.label) {
        const pill = buildPillGroup(cx + 17, cy - 11, ann.label, ann.tone, vw, vh, {
          compact: true,
          maxChars: 24,
          preferLeftOf: cx - 17
        });
        if (pill) itemGroup.appendChild(pill);
      }
    } else if (ann.type === 'text') {
      const pt = mapNormalizedPoint(ann.x, ann.y, sw, sh);
      const pill = buildPillGroup(pt.x, pt.y, ann.text, ann.tone, vw, vh, {
        kind: ann.kind,
        maxChars: 34,
        compact: false
      });
      if (pill) itemGroup.appendChild(pill);
    }

    svgRoot.appendChild(itemGroup);
  });

  fitMountedPills(svgRoot);
}
