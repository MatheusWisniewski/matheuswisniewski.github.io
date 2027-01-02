import {
  calcTopologyMetrics,
  generateTopologyVariant,
  calcClos3Stage,
  generateQ3Variant,
  fmtNumber
} from '../js/units.js';
import {
  el,
  svgEl,
  clearNode,
  createSegmentedControl,
  createRangeControl,
  createMetricBox,
  createWorkingPanel,
  createCompareTable
} from '../js/ui.js';

/* ==========================================================================
   Graph Builders for Interactive SVG Topology Playground
   Returns { nodes: [{id, x, y, label, half}], edges: [{u, v, curved?, dx?, dy?}], diameterPair: [u, v] }
   ========================================================================== */

function buildTopologyGraph(topology, sizeOpt, wrapAround) {
  const nodes = [];
  const edges = [];

  if (topology === 'linear') {
    const N = sizeOpt; // 4, 6, 8
    const padX = 70;
    const span = 760 - padX * 2;
    for (let i = 0; i < N; i++) {
      nodes.push({
        id: i,
        x: padX + (span * i) / (N - 1),
        y: 155,
        label: String(i),
        half: i < N / 2 ? 0 : 1
      });
      if (i > 0) edges.push({ u: i - 1, v: i });
    }
    return { nodes, edges, diameterPair: [0, N - 1], cutLine: { x1: 380, y1: 60, x2: 380, y2: 250 } };
  }

  if (topology === 'ring') {
    const N = sizeOpt; // 6, 8, 12
    const cx = 380;
    const cy = 155;
    const r = 112;
    for (let i = 0; i < N; i++) {
      const ang = -Math.PI / 2 + (2 * Math.PI * i) / N;
      const x = cx + r * Math.cos(ang);
      const y = cy + r * Math.sin(ang);
      nodes.push({
        id: i,
        x,
        y,
        label: String(i),
        half: i < N / 2 ? 0 : 1
      });
      edges.push({ u: i, v: (i + 1) % N });
    }
    return { nodes, edges, diameterPair: [0, Math.floor(N / 2)], cutLine: { x1: 380, y1: 22, x2: 380, y2: 288 } };
  }

  if (topology === 'mesh2d' || topology === 'torus2d' || topology === 'kary-dcube') {
    const side = topology === 'kary-dcube' ? 4 : sizeOpt; // 3 (9), 4 (16), 5 (25)
    const isWrap = topology === 'torus2d' || (topology === 'kary-dcube' && wrapAround);
    const gridW = 360;
    const gridH = 220;
    const startX = 200;
    const startY = 48;
    const stepX = gridW / (side - 1);
    const stepY = gridH / (side - 1);

    for (let r = 0; r < side; r++) {
      for (let c = 0; c < side; c++) {
        const id = r * side + c;
        const label = topology === 'kary-dcube' ? `${c},${r}` : String(id);
        nodes.push({
          id,
          x: startX + c * stepX,
          y: startY + r * stepY,
          label,
          half: c < Math.floor(side / 2) ? 0 : 1
        });
      }
    }
    for (let r = 0; r < side; r++) {
      for (let c = 0; c < side; c++) {
        const u = r * side + c;
        if (c + 1 < side) edges.push({ u, v: r * side + (c + 1) });
        else if (isWrap) edges.push({ u, v: r * side + 0, curved: 'horiz', row: r, side });

        if (r + 1 < side) edges.push({ u, v: (r + 1) * side + c });
        else if (isWrap) edges.push({ u, v: 0 * side + c, curved: 'vert', col: c, side });
      }
    }

    const farCorner = isWrap
      ? Math.floor(side / 2) * side + Math.floor(side / 2)
      : side * side - 1;
    const cutX = startX + (Math.floor(side / 2) - 0.5) * stepX;
    return { nodes, edges, diameterPair: [0, farCorner], cutLine: { x1: cutX, y1: 18, x2: cutX, y2: 294 } };
  }

  if (topology === 'hypercube') {
    const dim = sizeOpt; // 3 (8 nodes) or 4 (16 nodes)
    const N = Math.pow(2, dim);
    if (dim === 3) {
      // Classic 3D cube projection (inner + outer square)
      const coords = [
        [250, 235], [470, 235], [250, 75], [470, 75],
        [315, 195], [535, 195], [315, 35], [535, 35]
      ];
      for (let i = 0; i < 8; i++) {
        const bin = i.toString(2).padStart(3, '0');
        nodes.push({
          id: i,
          x: coords[i][0],
          y: coords[i][1],
          label: bin,
          half: (i & 1) === 0 ? 0 : 1 // split by LSB bit 0 -> 4 crossing edges
        });
      }
    } else {
      // 4D Hypercube: two 3D cubes side by side (bit 3 = 0 on left, bit 3 = 1 on right)
      const leftCoords = [
        [95, 245], [245, 245], [95, 105], [245, 105],
        [150, 195], [300, 195], [150, 55], [300, 55]
      ];
      for (let i = 0; i < 16; i++) {
        const isRight = i >= 8;
        const base = leftCoords[i % 8];
        nodes.push({
          id: i,
          x: base[0] + (isRight ? 360 : 0),
          y: base[1],
          label: i.toString(2).padStart(4, '0'),
          half: isRight ? 1 : 0
        });
      }
    }
    for (let u = 0; u < N; u++) {
      for (let bit = 0; bit < dim; bit++) {
        const v = u ^ (1 << bit);
        if (u < v) edges.push({ u, v });
      }
    }
    return {
      nodes,
      edges,
      diameterPair: [0, N - 1],
      cutLine: dim === 3 ? { x1: 392, y1: 18, x2: 392, y2: 280 } : { x1: 380, y1: 24, x2: 380, y2: 280 }
    };
  }

  if (topology === 'fully-connected') {
    const N = sizeOpt; // 6 or 8
    const cx = 380;
    const cy = 155;
    const r = 112;
    for (let i = 0; i < N; i++) {
      const ang = -Math.PI / 2 + (2 * Math.PI * i) / N;
      nodes.push({
        id: i,
        x: cx + r * Math.cos(ang),
        y: cy + r * Math.sin(ang),
        label: String(i),
        half: i < N / 2 ? 0 : 1
      });
    }
    for (let u = 0; u < N; u++) {
      for (let v = u + 1; v < N; v++) edges.push({ u, v });
    }
    return { nodes, edges, diameterPair: [0, Math.floor(N / 2)], cutLine: { x1: 380, y1: 22, x2: 380, y2: 288 } };
  }

  // Binary Tree (H = 3 -> 7 nodes, H = 4 -> 15 nodes)
  const height = sizeOpt;
  const N = Math.pow(2, height) - 1;
  const yStep = height === 3 ? 85 : 64;
  for (let i = 0; i < N; i++) {
    const level = Math.floor(Math.log2(i + 1));
    const idxInLevel = i - (Math.pow(2, level) - 1);
    const countInLevel = Math.pow(2, level);
    const x = 40 + ((760 - 80) * (idxInLevel + 0.5)) / countInLevel;
    const y = 42 + level * yStep;
    const half = i === 0 ? 0 : idxInLevel < countInLevel / 2 ? 0 : 1;
    nodes.push({ id: i, x, y, label: String(i), half });
    if (i > 0) {
      edges.push({ u: Math.floor((i - 1) / 2), v: i });
    }
  }
  const leftmostLeaf = Math.pow(2, height - 1) - 1;
  const rightmostLeaf = N - 1;
  return {
    nodes,
    edges,
    diameterPair: [leftmostLeaf, rightmostLeaf],
    cutLine: { x1: 425, y1: 20, x2: 380, y2: 280 }
  };
}

function bfsShortestPath(nodeCount, edges, startId, endId) {
  if (startId === endId) return [startId];
  const adj = Array.from({ length: nodeCount }, () => []);
  edges.forEach((e) => {
    adj[e.u].push(e.v);
    adj[e.v].push(e.u);
  });
  const parent = new Map([[startId, null]]);
  const queue = [startId];
  while (queue.length > 0) {
    const curr = queue.shift();
    for (const nxt of adj[curr]) {
      if (!parent.has(nxt)) {
        parent.set(nxt, curr);
        if (nxt === endId) {
          const path = [];
          let cur = endId;
          while (cur !== null) {
            path.push(cur);
            cur = parent.get(cur);
          }
          return path.reverse();
        }
        queue.push(nxt);
      }
    }
  }
  return [];
}

/* ==========================================================================
   Lab 1 — Interactive Network Topologies & Metrics Playground
   ========================================================================== */

function mountLab1TopologyPlayground(container) {
  const TOPO_CONFIG = {
    linear: { label: 'Linear Array', sizes: [{ label: 'N = 6', val: 6 }, { label: 'N = 8', val: 8 }], defaultSize: 6 },
    ring: { label: 'Ring', sizes: [{ label: 'N = 6', val: 6 }, { label: 'N = 8', val: 8 }, { label: 'N = 12', val: 12 }], defaultSize: 8 },
    mesh2d: { label: '2D Mesh', sizes: [{ label: '3×3 (9)', val: 3 }, { label: '4×4 (16)', val: 4 }, { label: '5×5 (25)', val: 5 }], defaultSize: 4 },
    torus2d: { label: '2D Torus', sizes: [{ label: '3×3 (9)', val: 3 }, { label: '4×4 (16)', val: 4 }], defaultSize: 4 },
    'kary-dcube': { label: '4-ary 2-Cube', sizes: [{ label: '4-ary 2-Cube (16)', val: 4 }], defaultSize: 4 },
    hypercube: { label: 'Hypercube', sizes: [{ label: '3D (8 nodes)', val: 3 }, { label: '4D (16 nodes)', val: 4 }], defaultSize: 3 },
    'fully-connected': { label: 'Fully Connected', sizes: [{ label: 'N = 6', val: 6 }, { label: 'N = 8', val: 8 }], defaultSize: 6 },
    'binary-tree': { label: 'Binary Tree', sizes: [{ label: 'H = 3 (7)', val: 3 }, { label: 'H = 4 (15)', val: 4 }], defaultSize: 3 }
  };

  const state = {
    topology: 'mesh2d',
    sizeOpt: 4,
    wrapAround: false,
    showBisection: false,
    srcId: 0,
    dstId: 15
  };

  const sizeCtrlHost = el('div');
  const wrapCtrlHost = el('div');
  const svgHost = el('div', { class: 'svg-stage' });
  const interactionBar = el('div', { class: 'callout-box callout-flush' });
  const metricsHost = el('div', { class: 'metrics-strip' });
  const workingHost = el('div');

  const topoCtrl = createSegmentedControl({
    label: 'Choose Network Topology',
    value: 'mesh2d',
    options: [
      { label: 'Linear', value: 'linear' },
      { label: 'Ring', value: 'ring' },
      { label: '2D Mesh', value: 'mesh2d' },
      { label: '2D Torus', value: 'torus2d' },
      { label: '4-ary 2-Cube', value: 'kary-dcube' },
      { label: 'Hypercube', value: 'hypercube' },
      { label: 'Full', value: 'fully-connected' },
      { label: 'Tree', value: 'binary-tree' }
    ],
    onChange: (val) => {
      state.topology = val;
      state.sizeOpt = TOPO_CONFIG[val].defaultSize;
      const g = buildTopologyGraph(state.topology, state.sizeOpt, state.wrapAround);
      state.srcId = g.diameterPair[0];
      state.dstId = g.diameterPair[1];
      rebuildDynamicControls();
      render();
    }
  });

  const bisectionCtrl = createSegmentedControl({
    label: 'Visual Overlay',
    value: false,
    options: [
      { label: 'Shortest Path (Click 2 Nodes)', value: false },
      { label: 'Show Bisection Cut (Slice in Half)', value: true }
    ],
    onChange: (val) => {
      state.showBisection = val;
      render();
    }
  });

  function rebuildDynamicControls() {
    clearNode(sizeCtrlHost);
    const cfg = TOPO_CONFIG[state.topology];
    if (cfg.sizes.length > 1) {
      sizeCtrlHost.hidden = false;
      const ctrl = createSegmentedControl({
        label: 'Network Size',
        value: state.sizeOpt,
        options: cfg.sizes.map((s) => ({ label: s.label, value: s.val })),
        onChange: (val) => {
          state.sizeOpt = val;
          const g = buildTopologyGraph(state.topology, state.sizeOpt, state.wrapAround);
          state.srcId = g.diameterPair[0];
          state.dstId = g.diameterPair[1];
          render();
        }
      });
      sizeCtrlHost.appendChild(ctrl.element);
    } else {
      sizeCtrlHost.hidden = true;
    }

    clearNode(wrapCtrlHost);
    if (state.topology === 'kary-dcube') {
      wrapCtrlHost.hidden = false;
      const wCtrl = createSegmentedControl({
        label: 'k-ary d-cube Wrap-Around Convention',
        value: state.wrapAround,
        options: [
          { label: 'No Wrap (Slide 19 Mesh)', value: false },
          { label: 'Wrap-Around (Torus mod k)', value: true }
        ],
        onChange: (val) => {
          state.wrapAround = val;
          const g = buildTopologyGraph(state.topology, state.sizeOpt, state.wrapAround);
          state.srcId = g.diameterPair[0];
          state.dstId = g.diameterPair[1];
          render();
        }
      });
      wrapCtrlHost.appendChild(wCtrl.element);
    } else {
      wrapCtrlHost.hidden = true;
    }
  }

  function getMetricsForState() {
    if (state.topology === 'mesh2d' || state.topology === 'torus2d') {
      return calcTopologyMetrics({ topology: state.topology, N: state.sizeOpt * state.sizeOpt });
    }
    if (state.topology === 'kary-dcube') {
      return calcTopologyMetrics({ topology: 'kary-dcube', k: 4, d: 2, wrapAround: state.wrapAround });
    }
    if (state.topology === 'hypercube') {
      return calcTopologyMetrics({ topology: 'hypercube', N: Math.pow(2, state.sizeOpt) });
    }
    if (state.topology === 'binary-tree') {
      return calcTopologyMetrics({ topology: 'binary-tree', N: Math.pow(2, state.sizeOpt) });
    }
    return calcTopologyMetrics({ topology: state.topology, N: state.sizeOpt });
  }

  function handleNodeClick(clickedId, restoreFocus = false) {
    if (state.showBisection) {
      state.showBisection = false;
      bisectionCtrl.setValue(false);
    }
    if (clickedId === state.srcId || clickedId === state.dstId) return;
    state.srcId = state.dstId;
    state.dstId = clickedId;
    render(restoreFocus ? clickedId : null);
  }

  function render(focusNodeId = null) {
    const graph = buildTopologyGraph(state.topology, state.sizeOpt, state.wrapAround);
    const metrics = getMetricsForState();
    const path = bfsShortestPath(graph.nodes.length, graph.edges, state.srcId, state.dstId);
    const pathEdgeKeys = new Set();
    for (let i = 0; i < path.length - 1; i++) {
      const a = Math.min(path[i], path[i + 1]);
      const b = Math.max(path[i], path[i + 1]);
      pathEdgeKeys.add(`${a}-${b}`);
    }
    const pathNodeSet = new Set(path);

    let cutCount = 0;
    const cutEdgeKeys = new Set();
    graph.edges.forEach((e) => {
      const n1 = graph.nodes[e.u];
      const n2 = graph.nodes[e.v];
      if (n1.half !== n2.half) {
        cutCount += 1;
        cutEdgeKeys.add(`${Math.min(e.u, e.v)}-${Math.max(e.u, e.v)}`);
      }
    });

    clearNode(svgHost);
    const svg = svgEl('svg', {
      viewBox: '0 0 760 320',
      role: 'group',
      'aria-label': `${metrics.label} interactive topology graph`
    });

    graph.edges.forEach((e) => {
      const n1 = graph.nodes[e.u];
      const n2 = graph.nodes[e.v];
      const key = `${Math.min(e.u, e.v)}-${Math.max(e.u, e.v)}`;
      const isPath = !state.showBisection && pathEdgeKeys.has(key);
      const isCut = state.showBisection && cutEdgeKeys.has(key);

      const stroke = isCut ? 'var(--amber)' : isPath ? 'var(--accent)' : 'var(--border-strong)';
      const strokeWidth = isCut || isPath ? 3.8 : 1.75;
      const opacity = state.showBisection ? (isCut ? 1 : 0.65) : 1;

      if (e.curved === 'horiz') {
        const arcY = e.row < e.side / 2 ? n1.y - 56 : n1.y + 56;
        svg.appendChild(
          svgEl('path', {
            d: `M ${n1.x} ${n1.y} Q 380 ${arcY} ${n2.x} ${n2.y}`,
            fill: 'none',
            stroke,
            'stroke-width': strokeWidth,
            'stroke-dasharray': isCut || isPath ? null : '5 3',
            opacity
          })
        );
      } else if (e.curved === 'vert') {
        const arcX = e.col < e.side / 2 ? n1.x - 58 : n1.x + 58;
        svg.appendChild(
          svgEl('path', {
            d: `M ${n1.x} ${n1.y} Q ${arcX} 158 ${n2.x} ${n2.y}`,
            fill: 'none',
            stroke,
            'stroke-width': strokeWidth,
            'stroke-dasharray': isCut || isPath ? null : '5 3',
            opacity
          })
        );
      } else {
        svg.appendChild(
          svgEl('line', {
            x1: n1.x,
            y1: n1.y,
            x2: n2.x,
            y2: n2.y,
            stroke,
            'stroke-width': strokeWidth,
            opacity
          })
        );
      }
    });

    if (state.showBisection && graph.cutLine) {
      const cutY1 = Math.max(26, graph.cutLine.y1);
      svg.appendChild(
        svgEl('line', {
          x1: graph.cutLine.x1,
          y1: cutY1,
          x2: graph.cutLine.x2,
          y2: graph.cutLine.y2,
          stroke: 'var(--amber)',
          'stroke-width': 2.5,
          'stroke-dasharray': '8 5'
        })
      );
      const cutLabel = `Bisection Cut = ${cutCount} links`;
      svg.appendChild(
        svgEl('rect', {
          x: graph.cutLine.x1 - 92,
          y: 2,
          width: 184,
          height: 20,
          rx: 4,
          fill: 'var(--bg)'
        })
      );
      svg.appendChild(
        svgEl('text', {
          x: graph.cutLine.x1,
          y: 16,
          'text-anchor': 'middle',
          fill: 'var(--amber)',
          'font-size': 11.5,
          'font-weight': 600,
          'font-family': 'var(--font-mono)',
          text: cutLabel
        })
      );
    }

    const radius = state.topology === 'hypercube' && state.sizeOpt === 4 ? 17 : 18;
    graph.nodes.forEach((n) => {
      const isSrc = !state.showBisection && n.id === state.srcId;
      const isDst = !state.showBisection && n.id === state.dstId;
      const onPath = !state.showBisection && pathNodeSet.has(n.id);

      let fill = 'var(--surface)';
      let stroke = 'var(--border-strong)';
      let textFill = 'var(--ink)';

      if (state.showBisection) {
        fill = n.half === 0 ? 'var(--accent)' : 'var(--teal)';
        stroke = fill;
        textFill = 'var(--accent-ink)';
      } else if (isSrc) {
        fill = 'var(--accent)';
        stroke = 'var(--accent)';
        textFill = 'var(--accent-ink)';
      } else if (isDst) {
        fill = 'var(--teal)';
        stroke = 'var(--teal)';
        textFill = 'var(--accent-ink)';
      } else if (onPath) {
        fill = 'var(--surface-tint)';
        stroke = 'var(--accent)';
      }

      const gNode = svgEl('g', {
        class: 'topo-node',
        role: 'button',
        tabindex: '0',
        'data-node-id': String(n.id),
        'aria-label': `Node ${n.label}`
      });
      gNode.addEventListener('click', () => handleNodeClick(n.id, false));
      gNode.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          handleNodeClick(n.id, true);
        }
      });

      // Invisible 52px-diameter touch target for iPad ergonomics
      gNode.appendChild(svgEl('circle', { cx: n.x, cy: n.y, r: 26, fill: 'transparent' }));
      if (state.showBisection && n.half === 1) {
        gNode.appendChild(
          svgEl('circle', {
            cx: n.x,
            cy: n.y,
            r: radius + 4,
            fill: 'none',
            stroke: 'var(--teal)',
            'stroke-width': 1.5,
            'stroke-dasharray': '3 2'
          })
        );
      } else if (isSrc || isDst) {
        gNode.appendChild(
          svgEl('circle', {
            cx: n.x,
            cy: n.y,
            r: radius + 4,
            fill: 'none',
            stroke,
            'stroke-width': 1.75,
            'stroke-dasharray': isDst ? '4 2' : null
          })
        );
      }
      gNode.appendChild(
        svgEl('circle', {
          cx: n.x,
          cy: n.y,
          r: radius,
          fill,
          stroke,
          'stroke-width': isSrc || isDst ? 2.5 : 1.75
        })
      );
      gNode.appendChild(
        svgEl('text', {
          x: n.x,
          y: n.y + 4,
          'text-anchor': 'middle',
          fill: textFill,
          'font-size': n.label.length >= 4 ? 10 : 11.5,
          'font-weight': 700,
          'font-family': 'var(--font-mono)',
          text: n.label
        })
      );
      if (isSrc || isDst) {
        const bx = n.x + radius - 1;
        const by = n.y - radius + 1;
        gNode.appendChild(
          svgEl('circle', {
            cx: bx,
            cy: by,
            r: 7,
            fill: 'var(--surface)',
            stroke,
            'stroke-width': 1.5
          })
        );
        gNode.appendChild(
          svgEl('text', {
            x: bx,
            y: by + 3.2,
            'text-anchor': 'middle',
            fill: stroke,
            'font-size': 9,
            'font-weight': 700,
            'font-family': 'var(--font-mono)',
            text: isSrc ? 'S' : 'D'
          })
        );
      }
      svg.appendChild(gNode);
    });

    svgHost.appendChild(svg);
    if (focusNodeId !== null) {
      svgHost.querySelector(`[data-node-id="${focusNodeId}"]`)?.focus();
    }

    const srcNode = graph.nodes[state.srcId];
    const dstNode = graph.nodes[state.dstId];
    const hops = Math.max(0, path.length - 1);

    if (state.showBisection) {
      const leftN = graph.nodes.filter((n) => n.half === 0).length;
      const rightN = graph.nodes.filter((n) => n.half === 1).length;
      const splitNote = leftN === rightN ? `equal halves (${leftN} vs. ${rightN})` : `near-equal halves (${leftN} vs. ${rightN}; odd N has no exact 50/50 split)`;
      interactionBar.textContent = `Bisection Cut View: Split into ${splitNote}. Exactly ${cutCount} link${cutCount === 1 ? '' : 's'} cross the cut → Bisection Bandwidth = ${metrics.bisectionBw} × link BW (${metrics.formulas.bisectionBw}).`;
    } else if (state.topology === 'hypercube') {
      const xorVal = (state.srcId ^ state.dstId).toString(2).padStart(state.sizeOpt, '0');
      const isDiam = hops === metrics.diameter;
      interactionBar.textContent = `Tap any two nodes: Path ${srcNode.label} → ${dstNode.label} takes ${hops} hop${hops === 1 ? '' : 's'}${isDiam ? ' (= Diameter!)' : ''}. Hamming Distance: ${srcNode.label} ⊕ ${dstNode.label} = ${xorVal} (${hops} bit${hops === 1 ? '' : 's'} differ).`;
    } else {
      const isDiam = hops === metrics.diameter;
      interactionBar.textContent = `Tap any two nodes on the graph: Shortest path from Node ${srcNode.label} (Blue) to Node ${dstNode.label} (Teal) = ${hops} hop${hops === 1 ? '' : 's'}${isDiam ? ' — Worst-Case Diameter path!' : ` (max possible = ${metrics.diameter} hops)`}.`;
    }

    clearNode(metricsHost);
    metricsHost.appendChild(createMetricBox('Nodes (N)', String(metrics.nodes), metrics.formulas.nodes));
    metricsHost.appendChild(createMetricBox('Diameter (Worst Hops)', String(metrics.diameter), metrics.formulas.diameter, 'is-primary'));
    metricsHost.appendChild(createMetricBox('Bisection BW', `${metrics.bisectionBw} × BW`, metrics.formulas.bisectionBw, 'is-amber'));
    metricsHost.appendChild(createMetricBox('Max Degree', String(metrics.degree), metrics.formulas.degree));
    metricsHost.appendChild(createMetricBox('Total Links (Cost)', String(metrics.links), metrics.formulas.links));

    clearNode(workingHost);
    const notes = {
      linear: 'Simple 1D chain (N−1 links), avg distance ~N/3, but terrible diameter (N−1) and a single link bottleneck (Bisection BW = 1).',
      ring: 'Adding 1 wrap-around link cuts Diameter in half (⌊N/2⌋), avg distance ~N/4, and doubles Bisection BW to 2 — still poor at large N.',
      mesh2d: 'Planar grid with constant degree ≤ 4. Diameter = 2(√N−1), avg hops ~2√N/3, Bisection BW = √N.',
      torus2d: 'Adding wrap-around links to a 2D Mesh halves Diameter (√N), doubles Bisection BW (2√N), and makes every node degree 4.',
      'kary-dcube': state.wrapAround
        ? 'With wrap-around (mod k): a 4-ary 2-cube is identical to a 16-node 2D Torus (Diameter = d⌊k/2⌋ = 4, Bisection BW = 2kᵈ⁻¹ = 8).'
        : 'Without wrap-around (Slide 19): a 4-ary 2-cube matches a 16-node 2D Mesh (N=16, Diameter=d(k−1)=6, Bisection BW=kᵈ⁻¹=4, Links=24).',
      hypercube: 'Every node has log₂N neighbors differing in 1 bit. Shortest path = Hamming distance (XOR bit count). High Bisection BW (N/2), but degree grows with log₂N.',
      'fully-connected': 'Best latency (Diameter = 1) and Bisection BW (N²/4), but O(N²) links and degree N−1 cannot scale to large DCs.',
      'binary-tree': 'Logarithmic diameter (2(H−1) leaf-to-leaf for H levels; Slide 20 writes 2H−1 with H=log₂n), but Bisection BW = 1 at the root → motivates Fat-Trees.'
    }[state.topology];
    workingHost.appendChild(el('div', { class: 'callout-box', text: `${metrics.label} (${metrics.slideRef}): ${notes}` }));
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 1: Week 2 Topologies (Q4 & Q7)' }),
      el('h3', { class: 'lab-title', text: 'Interactive Network Topologies & Metrics Playground' })
    ]),
    el('div', { class: 'lab-actions' }, [
      el('button', {
        type: 'button',
        class: 'btn',
        text: 'Show Diameter Path',
        onClick: () => {
          state.showBisection = false;
          bisectionCtrl.setValue(false);
          const g = buildTopologyGraph(state.topology, state.sizeOpt, state.wrapAround);
          state.srcId = g.diameterPair[0];
          state.dstId = g.diameterPair[1];
          render();
        }
      })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [
    topoCtrl.element,
    sizeCtrlHost,
    wrapCtrlHost,
    bisectionCtrl.element
  ]);

  rebuildDynamicControls();
  container.appendChild(
    el('section', { class: 'lab-card', id: 'lab-topology-playground' }, [
      header,
      controls,
      svgHost,
      interactionBar,
      metricsHost,
      workingHost
    ])
  );
  render();
}

/* ==========================================================================
   Lab 2 — Topology Scaling Trade-Off Explorer (N = 16 → 1024)
   ========================================================================== */

function mountLab2ScalingRace(container) {
  const N_STEPS = [16, 64, 256, 1024];
  const state = {
    nIdx: 1, // default N = 64 (matches Tutorial Q7!)
    metric: 'diameter'
  };

  const svgHost = el('div', { class: 'svg-stage' });
  const calloutHost = el('div');

  const nCtrl = createRangeControl({
    label: 'Network Scale (Number of Nodes N)',
    min: 0,
    max: N_STEPS.length - 1,
    step: 1,
    value: 1,
    formatValue: (idx) => `N = ${N_STEPS[idx]} nodes`,
    onInput: (idx) => {
      state.nIdx = idx;
      render();
    }
  });

  const metricCtrl = createSegmentedControl({
    label: 'Metric to Compare Across Topologies',
    value: 'diameter',
    options: [
      { label: 'Diameter (Lower = Better)', value: 'diameter' },
      { label: 'Bisection BW (Higher = Better)', value: 'bisectionBw' },
      { label: 'Total Links / Cost (Lower = Cheaper)', value: 'links' },
      { label: 'Max Degree (Ports / Switch)', value: 'degree' }
    ],
    onChange: (val) => {
      state.metric = val;
      render();
    }
  });

  function render() {
    const N = N_STEPS[state.nIdx];
    const list = [
      { key: 'ring', color: 'var(--ink-subtle)', data: calcTopologyMetrics({ topology: 'ring', N }) },
      { key: 'mesh2d', color: 'var(--accent)', data: calcTopologyMetrics({ topology: 'mesh2d', N }) },
      { key: 'torus2d', color: 'var(--teal)', data: calcTopologyMetrics({ topology: 'torus2d', N }) },
      { key: 'hypercube', color: 'var(--accent)', data: calcTopologyMetrics({ topology: 'hypercube', N }) },
      { key: 'fully-connected', color: 'var(--amber)', data: calcTopologyMetrics({ topology: 'fully-connected', N }) }
    ];

    const values = list.map((item) => item.data[state.metric]);
    const maxVal = Math.max(...values, 1);
    const useLog = maxVal / Math.max(1, Math.min(...values)) > 30;

    clearNode(svgHost);
    const svg = svgEl('svg', {
      viewBox: '0 0 760 235',
      role: 'img',
      'aria-label': `Topology scaling comparison at N=${N} for ${state.metric}`
    });

    svg.appendChild(
      svgEl('text', {
        x: 16,
        y: 22,
        fill: 'var(--ink-muted)',
        'font-size': 12,
        'font-family': 'var(--font-mono)',
        text: `Comparing N = ${N} nodes (${useLog ? 'log-scaled bar widths' : 'linear bar widths'})`
      })
    );

    const barStartX = 165;
    const maxBarW = 345;

    list.forEach((item, idx) => {
      const y = 38 + idx * 38;
      const val = item.data[state.metric];
      const frac = useLog
        ? Math.log10(val + 1) / Math.log10(maxVal + 1)
        : val / maxVal;
      const w = Math.max(12, frac * maxBarW);

      svg.appendChild(
        svgEl('text', {
          x: 16,
          y: y + 19,
          fill: 'var(--ink)',
          'font-size': 12.5,
          'font-weight': 700,
          text: item.data.label.replace(/\s*\(\d+D\)/, '')
        })
      );

      svg.appendChild(
        svgEl('rect', {
          x: barStartX,
          y: y + 2,
          width: maxBarW,
          height: 24,
          rx: 5,
          fill: 'var(--surface-alt)'
        })
      );

      svg.appendChild(
        svgEl('rect', {
          x: barStartX,
          y: y + 2,
          width: w,
          height: 24,
          rx: 5,
          fill: item.color
        })
      );

      svg.appendChild(
        svgEl('text', {
          x: barStartX + maxBarW + 12,
          y: y + 19,
          fill: 'var(--ink)',
          'font-size': 11.5,
          'font-family': 'var(--font-mono)',
          'font-weight': 700,
          text: `${val.toLocaleString()} (${item.data.formulas[state.metric]})`
        })
      );
    });

    svgHost.appendChild(svg);

    const insights = {
      diameter: `At N = ${N}: 2D Mesh diameter is ${list[1].data.diameter} hops${N === 64 ? ' (Tutorial Q7: max 14 hops, min 1 hop!)' : ''}, 2D Torus halves it to ${list[2].data.diameter}, and Hypercube shrinks it to just ${list[3].data.diameter} hops.`,
      bisectionBw: `At N = ${N}: For all-to-all random traffic, ideal Bisection BW is N/2 = ${N / 2}. Hypercube hits N/2 exactly (${list[3].data.bisectionBw}), 2D Torus reaches ${list[2].data.bisectionBw}, while Ring stays stuck at 2!`,
      links: `At N = ${N}: Fully Connected explodes to ${list[4].data.links.toLocaleString()} links (O(N²)), whereas 2D Mesh (${list[1].data.links.toLocaleString()}) and 2D Torus (${list[2].data.links.toLocaleString()}) stay linear O(N).`,
      degree: `At N = ${N}: Ring (2), 2D Mesh (4), and 2D Torus (4) have CONSTANT switch port degree regardless of N — critical for building huge systems with fixed-radix switches!`
    }[state.metric];

    clearNode(calloutHost);
    calloutHost.appendChild(el('div', { class: 'callout-box', text: insights }));
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 2: Scaling Trade-Offs' }),
      el('h3', { class: 'lab-title', text: 'Topology Scaling Race (N = 4 to 1,024 Nodes)' })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [nCtrl.element, metricCtrl.element]);
  container.appendChild(el('section', { class: 'lab-card', id: 'lab-topology-scaling' }, [header, controls, svgHost, calloutHost]));
  render();
}

/* ==========================================================================
   Lab 3 — 3-Stage Clos Digital Cross-Connect & Blocking Probability (Q3)
   ========================================================================== */

function mountLab3ClosSwitch(container) {
  const state = {
    N: 1000,
    n: 100,
    k: 10,
    occupancyP: 0.5,
    variantSeed: null
  };

  const svgHost = el('div', { class: 'svg-stage' });
  const metricsHost = el('div', { class: 'metrics-strip' });
  const workingHost = el('div');

  const kCtrl = createSegmentedControl({
    label: 'Center-Stage Switches (k)',
    value: 10,
    options: [
      { label: 'k = 10 (10:1, Q3a)', value: 10 },
      { label: 'k = 50 (2:1)', value: 50 },
      { label: 'k = 100 (Rearr., Q3b)', value: 100 },
      { label: 'k = 199 (Strict NB)', value: 199 }
    ],
    onChange: (val) => {
      state.k = val;
      state.variantSeed = null;
      render();
    }
  });

  const occCtrl = createRangeControl({
    label: 'Internal Link Occupancy (p)',
    min: 0.1,
    max: 0.9,
    step: 0.1,
    value: 0.5,
    formatValue: (v) => `p = ${v.toFixed(1)}`,
    onInput: (v) => {
      state.occupancyP = Number(v.toFixed(1));
      state.variantSeed = null;
      render();
    }
  });

  function applyReset() {
    state.N = 1000;
    state.n = 100;
    state.k = 10;
    state.occupancyP = 0.5;
    state.variantSeed = null;
    kCtrl.setValue(10);
    occCtrl.setValue(0.5);
    render();
  }

  function applyVariant() {
    const seed = Math.floor(Math.random() * 9000) + 1000;
    const v = generateQ3Variant(seed);
    state.N = v.result.N;
    state.n = v.result.n;
    state.k = v.result.k;
    state.occupancyP = v.result.occupancyP;
    state.variantSeed = seed;
    if ([10, 50, 100, 199].includes(state.k)) kCtrl.setValue(state.k);
    occCtrl.setValue(state.occupancyP);
    render();
  }

  function fmtProb(p) {
    if (p === 0) return '0 (Strictly NB)';
    if (p < 1e-4) return p.toExponential(2);
    return `${(p * 100).toFixed(2)}% (${p.toExponential(2)})`;
  }

  function render() {
    const res = calcClos3Stage(state);

    clearNode(svgHost);
    const svg = svgEl('svg', {
      viewBox: '0 0 760 230',
      role: 'img',
      'aria-label': `Three-stage ${res.N}x${res.N} Clos switch diagram with ${res.k} center switches`
    });

    svg.appendChild(
      svgEl('text', {
        x: 20,
        y: 20,
        fill: 'var(--ink-muted)',
        'font-size': 12,
        'font-family': 'var(--font-mono)',
        text: `${res.N}×${res.N} 3-Stage Clos, r = ${res.r} blocks, ${res.nonBlockingClass}${state.variantSeed ? `, Variant #${state.variantSeed}` : ''}`
      })
    );

    // Draw representative 3 blocks per stage (top, middle, bottom)
    const stageCols = [
      { x: 55, w: 145, title: `Stage 1 (Primary)`, sub: `${res.r} × (${res.n}×${res.k})`, fill: 'var(--surface-tint)', stroke: 'var(--accent)' },
      { x: 305, w: 150, title: `Stage 2 (Center)`, sub: `${res.k} × (${res.r}×${res.r})`, fill: 'var(--surface-amber)', stroke: 'var(--amber)' },
      { x: 560, w: 145, title: `Stage 3 (Tertiary)`, sub: `${res.r} × (${res.k}×${res.n})`, fill: 'var(--surface-tint)', stroke: 'var(--teal)' }
    ];
    const rowY = [46, 102, 158];

    // Mesh interconnections between Stage 1 <-> Stage 2 <-> Stage 3
    rowY.forEach((y1) => {
      rowY.forEach((y2) => {
        svg.appendChild(svgEl('line', { x1: 200, y1: y1 + 18, x2: 305, y2: y2 + 18, stroke: 'var(--border-strong)', 'stroke-width': 1.4 }));
        svg.appendChild(svgEl('line', { x1: 455, y1: y1 + 18, x2: 560, y2: y2 + 18, stroke: 'var(--border-strong)', 'stroke-width': 1.4 }));
      });
    });

    // Highlight 1 active path across center stage
    svg.appendChild(svgEl('line', { x1: 200, y1: 64, x2: 305, y2: 120, stroke: 'var(--accent)', 'stroke-width': 3 }));
    svg.appendChild(svgEl('line', { x1: 455, y1: 120, x2: 560, y2: 176, stroke: 'var(--teal)', 'stroke-width': 3 }));

    stageCols.forEach((col, cIdx) => {
      svg.appendChild(svgEl('text', { x: col.x + col.w / 2, y: 38, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11.5, 'font-weight': 700, text: col.title }));
      rowY.forEach((y, rIdx) => {
        const label =
          rIdx === 1
            ? `⋮ (${cIdx === 1 ? res.k : res.r} total)`
            : cIdx === 0
              ? `P${rIdx === 0 ? '1' : res.r}: ${res.n}×${res.k}`
              : cIdx === 1
                ? `C${rIdx === 0 ? '1' : res.k}: ${res.r}×${res.r}`
                : `T${rIdx === 0 ? '1' : res.r}: ${res.k}×${res.n}`;
        svg.appendChild(svgEl('rect', { x: col.x, y, width: col.w, height: 36, rx: 6, fill: col.fill, stroke: col.stroke, 'stroke-width': 1.5 }));
        svg.appendChild(svgEl('text', { x: col.x + col.w / 2, y: y + 22, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11.5, 'font-family': 'var(--font-mono)', 'font-weight': 700, text: label }));
      });
      svg.appendChild(svgEl('text', { x: col.x + col.w / 2, y: 215, 'text-anchor': 'middle', fill: 'var(--ink-muted)', 'font-size': 11, 'font-family': 'var(--font-mono)', text: col.sub }));
    });

    svgHost.appendChild(svg);

    clearNode(metricsHost);
    metricsHost.appendChild(createMetricBox('3-Stage Cross-Points', res.totalXpts.toLocaleString(), `${fmtNumber(res.savingsFactor, 1)}× fewer than N² (${res.singleStageXpts.toLocaleString()})`, 'is-primary'));
    metricsHost.appendChild(createMetricBox('Concentration / Expansion', res.n >= res.k ? `${fmtNumber(res.concentrationRatio, 1)}:1 conc.` : `1:${fmtNumber(res.k / res.n, 2)} exp.`, `n = ${res.n}, k = ${res.k}`));
    metricsHost.appendChild(createMetricBox('Blocking Prob P_B', fmtProb(res.blockingProb), `Lee approx: ${res.leeApproxBlockingProb.toExponential(2)} @ p=${res.occupancyP}`, 'is-amber'));
    metricsHost.appendChild(createMetricBox('Clos Class', res.k >= res.strictlyNonBlockingMinK ? 'Strictly NB' : res.k >= res.rearrangeableMinK ? 'Rearrangeable' : 'Blocking', `Strict NB needs k ≥ ${res.strictlyNonBlockingMinK}`));

    clearNode(workingHost);
    workingHost.appendChild(
      createWorkingPanel(
        'Step-by-Step Clos & Blocking Arithmetic (Tutorial Q3)',
        [
          `1. Blocks per outer stage: r = N / n = ${res.N} / ${res.n} = ${res.r}`,
          `2. Cross-points = 2Nk + k(N/n)² = ${res.r}(${res.n}×${res.k}) + ${res.k}(${res.r}×${res.r}) + ${res.r}(${res.k}×${res.n}) = ${res.stage1Xpts.toLocaleString()} + ${res.stage2Xpts.toLocaleString()} + ${res.stage3Xpts.toLocaleString()} = ${res.totalXpts.toLocaleString()}`,
          `3. Single path free probability: (1 − p)² = (1 − ${res.occupancyP})² = ${fmtNumber(res.pathFreeProb, 4)} → path busy = ${fmtNumber(res.pathBusyProb, 4)}`,
          `4. Lee blocking probability (all k = ${res.k} center paths busy): P_B = (1 − (1 − p)²)ᵏ = (${fmtNumber(res.pathBusyProb, 4)})^${res.k} = ${res.leeApproxBlockingProb.toExponential(3)}`
        ],
        `Clos Theorem [Slides 11–13]: Strictly non-blocking requires k ≥ 2n − 1 (= ${res.strictlyNonBlockingMinK}). Optimal n minimizing cross-points is n = √(N/2) ≈ ${fmtNumber(res.optimalN, 1)}.`
      )
    );
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 3: Digital Circuit Switching (Q3)' }),
      el('h3', { class: 'lab-title', text: '3-Stage Clos Digital Cross-Connect & Blocking Calculator' })
    ]),
    el('div', { class: 'lab-actions' }, [
      el('button', { type: 'button', class: 'btn', text: 'Practice Variant', onClick: applyVariant }),
      el('button', { type: 'button', class: 'btn', text: 'Reset Q3', onClick: applyReset })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [kCtrl.element, occCtrl.element]);
  container.appendChild(el('section', { class: 'lab-card', id: 'lab-clos-switch' }, [header, controls, svgHost, metricsHost, workingHost]));
  render();
}

/* ==========================================================================
   Week 2 Exported Module
   ========================================================================== */

export const week2 = {
  id: 'w2',
  number: 2,
  shortLabel: 'W2',
  ready: true,
  title: 'Network Topologies & Digital Circuit Switching',
  subtitle: 'Direct/indirect topologies, diameter & bisection bandwidth (Q4, Q7), plus 3-stage Clos digital cross-connects, blocking probability, Spine-Leaf & TDM switching (Q3).',

  summaryBlocks: [
    {
      heading: '1. Core Network Metrics (Topologies Slides 6–10)',
      bullets: [
        'Direct vs. Indirect Networks: Direct = every switch is also a network endpoint (Mesh, Torus, Hypercube). Indirect = not all switches are endpoints (Crossbar, Clos, Fat-Tree, Butterfly).',
        'Diameter: Maximum (over all pairs of nodes) of the shortest path length. Controls worst-case hardware latency (small messages).',
        'Link Bandwidth = w × (1/t), where w = spatial/spectral channels and t = time per bit (important for large messages).',
        'Bisection Bandwidth: Bandwidth across the smallest cut dividing the network into two equal halves (N/2 and N/2). Random all-to-all traffic needs ~N/2 link BW.',
        'Degree = maximum neighbors per node (switch radix). Cost = total links.'
      ]
    },
    {
      heading: '2. Master Topology Comparison (Topologies Slides 12–20)',
      bullets: [
        'Linear Array: N nodes, Diameter = N−1, Bisection BW = 1, Degree ≤ 2, Links = N−1.',
        'Ring (1D Torus): N nodes, Diameter = ⌊N/2⌋, Bisection BW = 2, Degree = 2, Links = N.',
        '2D Mesh (N = n²): Diameter = 2(√N − 1), Bisection BW = √N, Degree ≤ 4, Links = 2n(n−1).',
        '2D Torus (N = n²): Wrap-around links halve Diameter to √N, double Bisection BW to 2√N, uniform Degree = 4, Links = 2N.',
        'Hypercube (N = 2ᵈ): Diameter = d = log₂N, Bisection BW = 2ᵈ⁻¹ = N/2, Degree = d, Links = (N×d)/2. Adjacent iff Hamming distance D_H(x,y) = popcount(x ⊕ y) = 1.',
        'k-ary d-cube (N = kᵈ): Slide 19 (non-wraparound): Diameter = d(k−1), Bisection BW = kᵈ⁻¹, Degree ≤ 2d, Links = N×d − d×kᵈ⁻¹. With torus wrap-around (mod k): Diameter = d⌊k/2⌋, Bisection BW = 2kᵈ⁻¹.',
        'Binary Tree: Diameter = 2(log₂n)−1 (or 2H−1), Bisection BW = 1 at root → solved by Fat-Trees.'
      ]
    },
    {
      heading: '3. 3-Stage Clos, Spine-Leaf & TDM Switching (Switching Slides 10–25)',
      bullets: [
        'Single-stage N×N crossbar needs N² cross-points. A 3-stage Clos (r = N/n outer blocks of n×k and k center blocks of r×r) needs only 2Nk + k(N/n)² cross-points.',
        'Clos Non-Blocking Conditions: Strictly non-blocking when k ≥ 2n − 1 (optimal n = √(N/2) minimizes cross-points); Rearrangeably non-blocking when n ≤ k < 2n − 1.',
        'Lee Blocking Probability (for k < 2n − 1): P_B = [1 − (1 − p)²]ᵏ where p = internal link occupancy.',
        'Spine-Leaf = Folded 3-Stage Clos (rotated 90°): every Leaf (ToR) connects to every Spine; equidistant racks; oversubscription R = C_downlink : C_uplink (e.g. 48×10G : 4×40G = 3:1).',
        'TDM Space/Time Switches: S-T-S blocking = [1 − (1 − p)²]ᵏ (k center time switches); T-S-T blocking = [1 − (1 − p)²]ᵀ (T timeslots per frame).'
      ]
    }
  ],

  citedFacts: [
    { label: '3-Stage Clos Cross-Points', value: '2Nk + k(N/n)²', note: '1000×1000 w/ 10:1 conc. → 21,000 xpts vs 1,000,000 (Slide 10, Q3a)' },
    { label: 'Lee Blocking Probability', value: '(1 − (1 − p)²)ᵏ', note: 'p=0.5, k=10 → 5.63×10⁻²; k=100 → 3.21×10⁻¹³ (Slide 10, Q3b)' },
    { label: 'Clos Non-Blocking', value: 'k ≥ 2n − 1 (Strict)', note: 'Rearrangeable: n ≤ k < 2n − 1, Min xpts at n = √(N/2) (Slides 11, 13)' },
    { label: '2D Mesh vs 2D Torus (N=16)', value: 'Diam 6→4, Bisec 4→8', note: 'Wrap-around halves diameter & doubles bisection BW (Slide 14, Q4)' },
    { label: '2D Mesh (N = 64, Q7)', value: 'Min = 1, Max = 14', note: 'Adjacent = 1 hop, Corner-to-corner = 2(√64 − 1) = 14 hops' },
    { label: 'Hypercube (N = 2ᵈ)', value: 'Diam = d, Bisec = N/2', note: 'Gray-code XOR Hamming distance D_H(x,y) = popcount(x ⊕ y) (Slide 17)' }
  ],

  labs: [mountLab1TopologyPlayground, mountLab2ScalingRace, mountLab3ClosSwitch],

  tutorials: [
    {
      code: 'Tutorial W1–W3: Q3',
      title: '3-Stage 1000×1000 Digital Cross-Connect (10:1 Concentration) & Blocking',
      prompt: '(a) Explain, with the aid of a diagram, a three-stage 1000×1000 digital cross-connect with 10:1 concentration. Calculate the number of cross-points. (b) Assuming an internal link occupancy of 0.5, calculate the blocking probability. What happens if we increase center-stage switches to 100?',
      steps: [
        '1. Architecture (10:1 concentration): Split N = 1,000 inputs into r = 10 primary blocks of size n × k = 100 × 10 (each concentrates 100 inputs onto 10 outputs).',
        '2. Center stage: k = 10 switches of size r × r = 10 × 10 (each connects to all 10 primary and all 10 tertiary switches). Tertiary stage: 10 switches of size 10 × 100.',
        '3. Cross-points = 10(100×10) + 10(10×10) + 10(10×100) = 10,000 + 1,000 + 10,000 = 21,000 = 2.1 × 10⁴ (vs. 10⁶ for single-stage crossbar — 47.6× savings).',
        '4. Part (b) with p = 0.5, k = 10: Probability a single center path is free = (1 − p)² = (0.5)² = 0.25 → busy = 0.75.',
        '5. Blocking probability P_B = (1 − (1 − p)²)ᵏ = (0.75)¹⁰ = 0.0563 ≈ 5.63 × 10⁻² (5.63%).',
        '6. Increasing center switches to k = 100: P_B = (0.75)¹⁰⁰ = 3.21 × 10⁻¹³ (negligible blocking; switch is also rearrangeably non-blocking since k = n = 100; cross-points rise 10× to 2.1 × 10⁵).'
      ],
      trapWarning: 'Exam Trap: Make sure you use internal link occupancy p = 0.5 directly in (1 − (1 − p)²)ᵏ — don\'t multiply p by 10 again (p = 10a is already the concentrated internal occupancy!).'
    },
    {
      code: 'Tutorial W1–W3: Q4',
      title: '2D Mesh vs. 4-ary 2-Cube for 16 Nodes',
      prompt: 'With the aid of a diagram explain the two dimensional mesh topology and the 4-ary 2-cube topology for 16 nodes. Provide the formulas to measure the number of nodes, the diameter and bisection bandwidth of both architectures. Explain any differences or similarities.',
      steps: [
        '1. 2D Mesh (4 × 4 grid, 16 nodes): Nodes arranged in a 2D array with N, S, E, W neighbor links (no wrap-around).',
        '2. 2D Mesh formulas: N = n² = 4² = 16; Diameter = 2(√N − 1) = 2(4 − 1) = 6 hops; Bisection BW = √N = 4 × link BW.',
        '3. 4-ary 2-Cube (k = 4 elements per dimension, d = 2 dimensions): Nodes addressed by 2-digit base-4 coordinates (x, y) with links between nodes differing by 1 in one dimension.',
        '4. 4-ary 2-Cube formulas (Slide 19 non-wraparound): N = kᵈ = 4² = 16; Diameter = d(k − 1) = 2(3) = 6; Bisection BW = kᵈ⁻¹ = 4¹ = 4.',
        '5. If torus wrap-around (mod k) is included: Diameter halves to d⌊k/2⌋ = 4 hops, Bisection BW doubles to 2kᵈ⁻¹ = 8 × link BW, and every node has uniform degree 4 (same as 2D Torus).',
        '6. Similarities & Differences: Both have 16 nodes in 2 dimensions and identical formulas when the 4-ary 2-cube has no wrap-around; the k-ary d-cube generalizes meshes/tori to arbitrary dimension d and radix k, and with mod-k wrap-around eliminates edge bottlenecks (2× bisection BW, ½ diameter).'
      ],
      trapWarning: 'Exam Tip: State the Slide 19 non-wraparound k-ary d-cube formulas explicitly AND mention the mod-k wrap-around (torus) case—that covers both interpretations for full marks!'
    },
    {
      code: 'Tutorial W1–W3: Q7',
      title: 'Minimum & Maximum Hops in a 64-Node 2D Mesh',
      prompt: 'What is the minimum and maximum number of hops a packet must take in a 64-node 2D mesh network?',
      steps: [
        '1. A 64-node 2D mesh is an n × n grid with n = √64 = 8 nodes per dimension.',
        '2. Minimum hops (between two distinct nodes): 1 hop (any two directly adjacent N/S/E/W neighbors).',
        '3. Maximum hops (assuming shortest-path routing) = Diameter of a 2D mesh:',
        '4. Diameter = 2(√N − 1) = 2(8 − 1) = 2 × 7 = 14 hops (from one corner, e.g. (0,0), to the opposite corner (7,7)).'
      ],
      trapWarning: 'Don\'t forget √64 − 1 = 7 (not 8!): 7 horizontal hops + 7 vertical hops = 14 hops.'
    }
  ],

  cards: [
    {
      id: 'w2.draw.clos3stage.01',
      image: './images/cards/w2-clos-3stage.webp',
      imageAlt: '3-stage 1000x1000 Clos cross-connect with 10:1 concentration across Stage 1 (10x 100x10), Stage 2 (10x 10x10), and Stage 3 (10x 10x100).',
      weekId: 'w2',
      type: 'blank-page',
      tag: 'Blank-Page Draw: Q3',
      prompt: 'Draw a 3-stage 1000×1000 Clos cross-connect with 10:1 concentration and label each stage\'s block count & dimensions.',
      rubric: [
        'Stage 1: 10 primary blocks of size 100×10',
        'Stage 2: 10 center blocks of size 10×10',
        'Stage 3: 10 tertiary blocks of size 10×100 (full mesh between adjacent stages)'
      ]
    },
    {
      id: 'w2.fact.clos-xpts.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Formula: Q3 Clos',
      prompt: 'Write the total cross-point formula for a 3-stage N×N Clos switch (primary size n×k) and its value for N=1000, n=100, k=10.',
      answer: 'Cross-points = 2Nk + k(N/n)². For N=1000, n=100, k=10: 2(1000)(10) + 10(10)² = 21,000 cross-points.'
    },
    {
      id: 'w2.fact.clos-lee.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Formula: Q3 Clos',
      prompt: 'Write the Lee blocking probability formula for a 3-stage Clos switch with k center switches and link occupancy p.',
      answer: 'P_B = (1 − (1 − p)²)ᵏ. Example at p = 0.5: k = 10 gives 5.63%; k = 100 gives 3.21×10⁻¹³.'
    },
    {
      id: 'w2.calc.clos-variant.01',
      weekId: 'w2',
      type: 'calc-variant',
      tag: 'Calc Variant: Q3 Clos',
      generator: (seed) => {
        const v = generateQ3Variant(seed);
        const r = v.result;
        return {
          prompt: `3-stage ${r.N}×${r.N} Clos with n = ${r.n}, k = ${r.k}, occupancy p = ${r.occupancyP}. Find cross-points and Lee P_B.`,
          steps: [
            `Outer blocks r = N / n = ${r.N} / ${r.n} = ${r.r}`,
            `Cross-points = 2Nk + k(N/n)² = 2(${r.N})(${r.k}) + ${r.k}(${r.r})² = ${r.totalXpts.toLocaleString()}`,
            `Single path busy prob = 1 − (1 − ${r.occupancyP})² = ${fmtNumber(r.pathBusyProb, 4)}`,
            `P_B = (${fmtNumber(r.pathBusyProb, 4)})^${r.k} = ${r.leeApproxBlockingProb.toExponential(3)}`
          ]
        };
      }
    },
    {
      id: 'w2.fact.clos-nb.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Clos Theorem: Slide 11',
      prompt: 'What is the Clos condition for a strictly non-blocking 3-stage switch (and why)?',
      answer: 'k ≥ 2n − 1. Worst case: n−1 busy inlets and n−1 busy outlets occupy 2n−2 distinct center switches, so 1 extra guarantees a free path.'
    },
    {
      id: 'w2.fact.clos-rnb.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Clos Theorem: Slide 12',
      prompt: 'What is the Clos condition for a rearrangeably non-blocking 3-stage switch?',
      answer: 'n ≤ k < 2n − 1 (any permutation can be routed if existing connections may be rerouted).'
    },
    {
      id: 'w2.fact.clos-optn.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Clos Theorem: Slide 13',
      prompt: 'What optimal primary block size n minimizes cross-points in a strictly non-blocking N×N Clos switch?',
      answer: 'n = √(N / 2).'
    },
    {
      id: 'w2.fact.spine-leaf.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Spine-Leaf: Slide 14',
      prompt: 'How does a Spine-Leaf network relate to a 3-stage Clos topology?',
      answer: 'It is a 3-stage Clos network folded along the center stage and rotated 90°: Leaf = ToR switches, Spine = center switches, full bipartite mesh giving equidistant rack-to-rack hops.'
    },
    {
      id: 'w2.fact.oversub.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Spine-Leaf: Slide 15',
      prompt: 'How do you compute the oversubscription ratio R of a Spine-Leaf ToR switch?',
      answer: 'R = C_downlink : C_uplink (e.g., 48×10G = 480G server downlinks vs. 4×40G = 160G spine uplinks → R = 3:1).'
    },
    {
      id: 'w2.cmp.sts-tst.01',
      weekId: 'w2',
      type: 'compare',
      tag: 'Compare: TDM Slides 22–25',
      prompt: 'Compare S-T-S vs. T-S-T 3-stage TDM switches.',
      headers: ['Property', 'S-T-S Switch', 'T-S-T Switch'],
      rows: [
        ['Stages', 'Space (N×k) → k Time (T×T) → Space (k×N)', 'N Time (T×T) → Space (N×N) → N Time (T×T)'],
        ['Parallel Paths', 'k center time switches', 'T timeslots per TDM frame'],
        ['Blocking P_B', '(1 − (1 − p)²)ᵏ', '(1 − (1 − p)²)ᵀ']
      ]
    },
    {
      id: 'w2.fact.tsi.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'TDM: Slide 19',
      prompt: 'How does a Time Slot Interchanger (TSI / T-switch) work?',
      answer: 'It writes incoming TDM frame timeslots into buffer memory and reads them out in a remapped order (moving input slot x to output slot y).'
    },
    {
      id: 'w2.fact.ts-block.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'TDM: Slides 20–21',
      prompt: 'What is the blocking probability of a 2-stage TS or ST TDM switch with slot occupancy p?',
      answer: 'P_B = p (blocks whenever the single required output/internal timeslot is already busy).'
    },
    {
      id: 'w2.fact.benes.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Benes: Slide 16',
      prompt: 'What is a Benes network and how many stages does an N-port Benes network have?',
      answer: 'A recursive rearrangeably non-blocking Clos network built from 2×2 switches. For N = 2ᵐ ports, it has 2×log₂(N) − 1 stages (e.g., 5 stages for N = 8).'
    },
    {
      id: 'w2.draw.mesh-vs-4ary2cube.01',
      image: './images/cards/w2-mesh-torus.webp',
      imageAlt: 'Side-by-side comparison of a 16-node 2D Mesh (4x4 grid) and a 4-ary 2-Cube (2D Torus) with curved wrap-around links.',
      weekId: 'w2',
      type: 'blank-page',
      tag: 'Blank-Page Draw: Q4',
      prompt: 'Draw a 16-node 2D Mesh (4×4 grid) and indicate where wrap-around links turn it into a 4-ary 2-Cube (2D Torus).',
      rubric: [
        '4×4 grid of 16 nodes with N/S/E/W neighbor links',
        'Corner degree = 2, edge = 3, interior = 4 (Mesh)',
        'Adding row/column wrap-around links makes every node uniform degree 4 (Torus)'
      ]
    },
    {
      id: 'w2.fact.k-ary-d-cube.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Formula: Q4 / Slide 19',
      prompt: 'For a k-ary d-cube WITHOUT wrap-around (grid), what are N, Diameter, and Bisection Bandwidth?',
      answer: 'N = kᵈ, Diameter = d(k − 1), Bisection BW = kᵈ⁻¹. (For 4-ary 2-cube: N = 16, D = 6, B = 4.)'
    },
    {
      id: 'w2.fact.torus-wrap.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Formula: Q4 Torus',
      prompt: 'For a k-ary d-cube WITH wrap-around (torus), what are Diameter and Bisection Bandwidth?',
      answer: 'Diameter = d⌊k / 2⌋ (halved), Bisection BW = 2kᵈ⁻¹ (doubled). (For 4×4 Torus: D = 4, B = 8.)'
    },
    {
      id: 'w2.draw.hypercube3d.01',
      image: './images/cards/w2-hypercube-3d.webp',
      imageAlt: 'Isometric 3D Hypercube with 8 vertices labeled 000 to 111 where every edge flips exactly 1 bit.',
      weekId: 'w2',
      type: 'blank-page',
      tag: 'Blank-Page Draw: Slide 17',
      prompt: 'Draw a 3D Hypercube (8 nodes) labeled 000–111 so every adjacent pair differs in exactly 1 bit.',
      rubric: [
        '8 vertices labeled 000 through 111 with 12 edges (degree 3)',
        'Every edge connects two vertices differing in exactly 1 bit',
        'N = 2ᵈ, Diameter = d, Bisection BW = 2ᵈ⁻¹'
      ]
    },
    {
      id: 'w2.fact.hamming.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Hypercube: Slide 17',
      prompt: 'How do you find shortest-path hops in a Hypercube, and what is the distance between 1100 and 0111?',
      answer: 'Shortest hops = Hamming distance = popcount(A ⊕ B). For 1100 ⊕ 0111 = 1011 → 3 hops.'
    },
    {
      id: 'w2.calc.topo-variant.01',
      weekId: 'w2',
      type: 'calc-variant',
      tag: 'Calc Variant: W2 Topologies',
      generator: (seed) => {
        const v = generateTopologyVariant(seed);
        const m = v.metrics;
        return {
          prompt: `For a ${m.label} (N = ${m.nodes}), find Diameter, Bisection BW, Max Degree, and Total Links.`,
          steps: [
            `Nodes: ${m.formulas.nodes} = ${m.nodes}`,
            `Diameter: ${m.formulas.diameter} = ${m.diameter} hops`,
            `Bisection Bandwidth: ${m.formulas.bisectionBw} = ${m.bisectionBw} × link BW`,
            `Degree: ${m.formulas.degree} = ${m.degree}   |   Total Links: ${m.formulas.links} = ${m.links}`
          ]
        };
      }
    },
    {
      id: 'w2.cmp.mesh-torus.01',
      weekId: 'w2',
      type: 'compare',
      tag: 'Compare: Slides 14–15',
      prompt: 'Compare 2D Mesh vs. 2D Torus for N = n² nodes.',
      headers: ['Metric', '2D Mesh', '2D Torus'],
      rows: [
        ['Diameter', '2(√N − 1)', '√N (even n) — halved'],
        ['Bisection BW', '√N', '2√N — doubled'],
        ['Degree', '2 / 3 / 4', 'Uniform 4'],
        ['Total Links', '2n(n − 1)', '2N (+2n wrap links)']
      ]
    },
    {
      id: 'w2.cmp.direct-indirect.01',
      weekId: 'w2',
      type: 'compare',
      tag: 'Compare: Slide 6',
      prompt: 'Compare Direct vs. Indirect interconnection networks.',
      headers: ['Property', 'Direct Network', 'Indirect Network'],
      rows: [
        ['Structure', 'Every switch is also a compute endpoint', 'Dedicated switching fabric separate from endpoints'],
        ['Examples', 'Ring, Mesh, Torus, Hypercube', 'Crossbar, Clos, Fat-Tree, Butterfly']
      ]
    },
    {
      id: 'w2.cmp.ring-hypercube-full.01',
      weekId: 'w2',
      type: 'compare',
      tag: 'Compare: Slides 12–17',
      prompt: 'Compare Ring, Hypercube (N = 2ᵈ), and Fully Connected topologies.',
      headers: ['Metric', 'Ring', 'Hypercube', 'Fully Connected'],
      rows: [
        ['Diameter', '⌊N/2⌋', 'log₂ N', '1'],
        ['Bisection BW', '2', 'N/2', 'N²/4'],
        ['Degree', '2', 'log₂ N', 'N − 1'],
        ['Total Links', 'N', '(N×log₂ N)/2', 'N(N − 1)/2']
      ]
    },
    {
      id: 'w2.fact.metrics.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Definitions: Slide 7',
      prompt: 'Define Diameter, Degree, and Cost of a network topology.',
      answer: 'Diameter = max shortest-path hops between any pair of nodes. Degree = max neighbors per node. Cost = total number of links.'
    },
    {
      id: 'w2.fact.bisection.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Definitions: Slides 8–10',
      prompt: 'Define Bisection Bandwidth and explain why uniform random all-to-all traffic needs B = N/2.',
      answer: 'Bisection Bandwidth is the minimum bandwidth across any cut splitting the network into two equal N/2 halves. Under random all-to-all traffic, each node sends across the cut with probability 1/2, requiring N/2 total bisection BW.'
    },
    {
      id: 'w2.fact.q7-64mesh.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Tutorial Q7: 2D Mesh',
      prompt: 'What are the minimum and maximum hops in a 64-node 2D mesh?',
      answer: 'Min = 1 hop (adjacent neighbors). Max = Diameter = 2(√64 − 1) = 14 hops (opposite corners).'
    },
    {
      id: 'w2.fact.binary-tree.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Trees: Slide 20',
      prompt: 'What is the main weakness of a standard Binary Tree, and how does a Fat-Tree fix it?',
      answer: 'A Binary Tree has Bisection BW = 1 (root bottleneck). A Fat-Tree adds more or wider links toward upper tiers so bisection bandwidth scales with the number of leaves.'
    },
    {
      id: 'w2.fact.hw-sw-latency.01',
      weekId: 'w2',
      type: 'qa',
      tag: 'Latency: Slides 7 & 11',
      prompt: 'How do hardware wire latency and user-level software latency compare, and how do modern networks hide hop count?',
      answer: 'Software latency is 1–2 orders of magnitude larger (e.g., ~36 µs user-level vs. 0.5–1.5 µs wire). Networks hide hop count using cut-through or wormhole routing instead of store-and-forward.'
    }
  ]
};
