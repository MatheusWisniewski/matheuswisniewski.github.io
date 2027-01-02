import {
  calcTimeSyncTwoWay,
  calcUnixEpochToTai,
  calcIpv4Cidr,
  runDijkstra,
  fmtNumber
} from '../js/units.js';
import {
  el,
  svgEl,
  clearNode,
  createSegmentedControl,
  createRangeControl,
  createMetricBox,
  createWorkingPanel
} from '../js/ui.js';

/* ==========================================================================
   Lab 1 — One-Way / Two-Way Time Sync & Unix Epoch UTC→TAI (W4 Q1 & Q2)
   ========================================================================== */

function mountLab1TimeSync(container) {
  const state = {
    mode: 'twoway', // 'oneway' | 'twoway'
    distanceKm: 5800,
    trueOffsetMs: 12,
    asymmetryMs: 0
  };

  const svgHost = el('div', { class: 'svg-stage' });
  const metricsHost = el('div', { class: 'metrics-strip' });
  const workingHost = el('div');

  const modeCtrl = createSegmentedControl({
    label: 'Timestamping Scheme',
    value: 'twoway',
    options: [
      { label: 'One-Way (Uncompensated)', value: 'oneway' },
      { label: 'Two-Way (PTP / NTP)', value: 'twoway' }
    ],
    onChange: (val) => {
      state.mode = val;
      render();
    }
  });

  const distCtrl = createRangeControl({
    label: 'Optical Fiber Distance (L)',
    min: 100,
    max: 10000,
    step: 100,
    value: 5800,
    formatValue: (v) => `${v.toLocaleString()} km`,
    onInput: (v) => {
      state.distanceKm = v;
      render();
    }
  });

  const asymCtrl = createRangeControl({
    label: 'Path Asymmetry (Fwd − Rev)',
    min: 0,
    max: 10,
    step: 1,
    value: 0,
    formatValue: (v) => `${v} ms`,
    onInput: (v) => {
      state.asymmetryMs = v;
      render();
    }
  });

  function render() {
    const res = calcTimeSyncTwoWay(state);
    clearNode(svgHost);
    const svg = svgEl('svg', { viewBox: '0 0 760 225', role: 'img', 'aria-label': 'Master and subordinate timestamping ladder diagram' });

    // Master & Subordinate vertical timelines
    svg.appendChild(svgEl('rect', { x: 80, y: 14, width: 170, height: 34, rx: 6, fill: 'var(--surface-tint)', stroke: 'var(--accent)', 'stroke-width': 1.5 }));
    svg.appendChild(svgEl('text', { x: 165, y: 35, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12, 'font-weight': 700, text: 'Master Clock (NPL)' }));
    svg.appendChild(svgEl('line', { x1: 165, y1: 48, x2: 165, y2: 205, stroke: 'var(--ink-muted)', 'stroke-width': 2 }));

    svg.appendChild(svgEl('rect', { x: 510, y: 14, width: 170, height: 34, rx: 6, fill: 'var(--surface-amber)', stroke: 'var(--amber)', 'stroke-width': 1.5 }));
    svg.appendChild(svgEl('text', { x: 595, y: 35, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12, 'font-weight': 700, text: 'Subordinate (NYC)' }));
    svg.appendChild(svgEl('line', { x1: 595, y1: 48, x2: 595, y2: 205, stroke: 'var(--ink-muted)', 'stroke-width': 2 }));

    asymCtrl.setDisabled(state.mode === 'oneway');

    // Sync message: t1 -> t2
    svg.appendChild(svgEl('line', { x1: 165, y1: 72, x2: 588, y2: 112, stroke: 'var(--accent)', 'stroke-width': 2.5 }));
    svg.appendChild(svgEl('polygon', { points: '594,113 583,106 582,118', fill: 'var(--accent)' }));
    svg.appendChild(svgEl('text', { x: 152, y: 76, 'text-anchor': 'end', fill: 'var(--ink)', 'font-size': 12, 'font-family': 'var(--font-mono)', 'font-weight': 700, text: `t₁ = ${fmtNumber(res.t1, 1)} ms` }));
    svg.appendChild(svgEl('text', { x: 608, y: 116, 'text-anchor': 'start', fill: 'var(--ink)', 'font-size': 12, 'font-family': 'var(--font-mono)', 'font-weight': 700, text: `t₂ = ${fmtNumber(res.t2, 1)} ms` }));
    svg.appendChild(svgEl('text', { x: 380, y: 70, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11.5, 'font-weight': 600, text: `Sync (d_fwd = ${fmtNumber(res.fwdDelayMs, 1)} ms)` }));

    if (state.mode === 'twoway') {
      svg.appendChild(svgEl('line', { x1: 595, y1: 146, x2: 172, y2: 186, stroke: 'var(--teal)', 'stroke-width': 2.5 }));
      svg.appendChild(svgEl('polygon', { points: '166,187 177,180 178,192', fill: 'var(--teal)' }));
      svg.appendChild(svgEl('text', { x: 608, y: 150, 'text-anchor': 'start', fill: 'var(--ink)', 'font-size': 12, 'font-family': 'var(--font-mono)', 'font-weight': 700, text: `t₃ = ${fmtNumber(res.t3, 1)} ms` }));
      svg.appendChild(svgEl('text', { x: 152, y: 190, 'text-anchor': 'end', fill: 'var(--ink)', 'font-size': 12, 'font-family': 'var(--font-mono)', 'font-weight': 700, text: `t₄ = ${fmtNumber(res.t4, 1)} ms` }));
      svg.appendChild(svgEl('text', { x: 380, y: 144, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11.5, 'font-weight': 600, text: `Delay_Req (d_rev = ${fmtNumber(res.revDelayMs, 1)} ms)` }));
    } else {
      svg.appendChild(svgEl('text', { x: 380, y: 156, 'text-anchor': 'middle', fill: 'var(--ink-muted)', 'font-size': 12, text: 'One-way mode: No return timestamp' }));
      svg.appendChild(svgEl('text', { x: 380, y: 174, 'text-anchor': 'middle', fill: 'var(--ink-muted)', 'font-size': 12, text: '→ flight delay d directly corrupts offset!' }));
    }

    svgHost.appendChild(svg);

    const estOffset = state.mode === 'oneway' ? res.oneWayMeasuredOffsetMs : res.twoWayOffsetMs;
    const errMs = state.mode === 'oneway' ? res.fwdDelayMs : res.residualErrorMs;

    clearNode(metricsHost);
    metricsHost.appendChild(createMetricBox('Fiber Time-of-Flight', `${fmtNumber(res.oneWayDelayMs, 2)} ms`, `${res.distanceKm.toLocaleString()} km / (2×10⁸ m/s)`));
    metricsHost.appendChild(createMetricBox('Estimated Offset θ̂', `${fmtNumber(estOffset, 2)} ms`, `True offset θ = ${res.trueOffsetMs} ms`, 'is-primary'));
    metricsHost.appendChild(createMetricBox('Timing Error', `${fmtNumber(errMs, 2)} ms`, state.mode === 'oneway' ? 'Full flight delay!' : 'Asymmetry / 2', 'is-amber'));

    clearNode(workingHost);
    workingHost.appendChild(
      createWorkingPanel(
        'Time Sync Equations (Slides 11–15, W4 Q1)',
        state.mode === 'oneway'
          ? [
              `1. Optical time of flight: d = L / v = (${res.distanceKm} × 10³ m) / (2.00 × 10⁸ m/s) = ${fmtNumber(res.oneWayDelayMs, 2)} ms`,
              `2. One-way measured offset: θ̂ = t₂ − t₁ = θ + d = ${res.trueOffsetMs} + ${fmtNumber(res.fwdDelayMs, 2)} = ${fmtNumber(res.oneWayMeasuredOffsetMs, 2)} ms`,
              `3. Impact: Uncompensated flight delay (${fmtNumber(res.fwdDelayMs, 2)} ms) directly degrades time accuracy!`,
              `4. Frequency drift (one-way, constant d): Δf/f ≈ [(t₂' − t₂) − (t₁' − t₁)] / (t₁' − t₁) (d cancels!).`
            ]
          : [
              `1. Symmetric path delay: d̂ = [(t₄ − t₁) − (t₃ − t₂)] / 2 = [(t₂ − t₁) + (t₄ − t₃)] / 2 = ${fmtNumber(res.twoWayDelayMs, 2)} ms`,
              `2. Compensated clock offset: θ̂ = (t₂ − t₁) − d̂ = [(t₂ − t₁) − (t₄ − t₃)] / 2 = ${fmtNumber(res.twoWayOffsetMs, 2)} ms`,
              `3. Residual error = (d_fwd − d_rev) / 2 = ${fmtNumber(res.residualErrorMs, 2)} ms (zero when fiber paths are symmetric!)`
            ],
        'Exam Note (W4 Q1): NTP is typical over a general WAN, while NPLTime uses PTP over dedicated fiber for bank-grade sub-µs accuracy.'
      )
    );
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 1: Time Synchronization (W4 Q1)' }),
      el('h3', { class: 'lab-title', text: 'One-Way vs. Two-Way Timestamping & Delay Cancellation' })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [modeCtrl.element, distCtrl.element, asymCtrl.element]);
  container.appendChild(el('section', { class: 'lab-card', id: 'lab-time-sync' }, [header, controls, svgHost, metricsHost, workingHost]));
  render();
}

/* ==========================================================================
   Lab 2 — IPv4 CIDR & Subnet Slicer (W4 Q4)
   ========================================================================== */

function mountLab2CidrSlicer(container) {
  const state = {
    baseIp: '192.168.1.128',
    prefixLen: 25
  };

  const svgHost = el('div', { class: 'svg-stage' });
  const metricsHost = el('div', { class: 'metrics-strip' });
  const workingHost = el('div');

  const prefixCtrl = createRangeControl({
    label: 'CIDR Prefix Length (/N)',
    min: 16,
    max: 30,
    step: 1,
    value: 25,
    formatValue: (v) => `/${v} (${32 - v} host bits)`,
    onInput: (v) => {
      state.prefixLen = v;
      presetCtrl.setValue(`${state.baseIp}/${v}`);
      render();
    }
  });

  const presetCtrl = createSegmentedControl({
    label: 'Quick Exam Presets',
    value: '192.168.1.128/25',
    options: [
      { label: 'W4 Q4 (192.168.1.128/25)', value: '192.168.1.128/25' },
      { label: 'W4 Q5 (10.0.4.0/24)', value: '10.0.4.0/24' },
      { label: 'Small Rack (/26, 64 IPs)', value: '10.0.1.64/26' }
    ],
    onChange: (val) => {
      const [ip, p] = val.split('/');
      state.baseIp = ip;
      state.prefixLen = Number(p);
      prefixCtrl.setValue(state.prefixLen);
      render();
    }
  });

  function render() {
    const res = calcIpv4Cidr(state);

    clearNode(svgHost);
    const svg = svgEl('svg', { viewBox: '0 0 760 120', role: 'img', 'aria-label': `32-bit IPv4 subnet mask split for ${res.cidr}` });

    svg.appendChild(svgEl('text', { x: 20, y: 20, fill: 'var(--ink-muted)', 'font-size': 12, 'font-family': 'var(--font-mono)', text: `32-bit IPv4 Address Split: ${res.prefixLen} Network Bits (1s) + ${res.hostBits} Host Bits (0s)` }));

    const startX = 20;
    const bitW = 22.5;
    for (let i = 0; i < 32; i++) {
      const isNet = i < res.prefixLen;
      const x = startX + i * bitW;
      svg.appendChild(
        svgEl('rect', {
          x,
          y: 34,
          width: bitW - 2,
          height: 34,
          rx: 3,
          fill: isNet ? 'var(--accent)' : 'var(--surface)',
          stroke: isNet ? 'var(--accent)' : 'var(--border-strong)'
        })
      );
      svg.appendChild(
        svgEl('text', {
          x: x + (bitW - 2) / 2,
          y: 55,
          'text-anchor': 'middle',
          fill: isNet ? 'var(--accent-ink)' : 'var(--ink-muted)',
          'font-size': 11,
          'font-family': 'var(--font-mono)',
          'font-weight': 700,
          text: isNet ? '1' : '0'
        })
      );
      if (i > 0 && i % 8 === 0) {
        svg.appendChild(svgEl('line', { x1: x - 1, y1: 28, x2: x - 1, y2: 74, stroke: 'var(--ink)', 'stroke-width': 2 }));
      }
    }

    const octets = res.subnetMask.split('.');
    octets.forEach((oct, idx) => {
      svg.appendChild(svgEl('text', { x: startX + (idx * 8 + 4) * bitW, y: 98, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12, 'font-family': 'var(--font-mono)', 'font-weight': 700, text: oct }));
    });
    svgHost.appendChild(svg);

    clearNode(metricsHost);
    metricsHost.appendChild(createMetricBox('CIDR Notation', res.cidr, 'Network / prefix', 'is-primary'));
    metricsHost.appendChild(createMetricBox('Subnet Mask', res.subnetMask, `/${res.prefixLen} mask`));
    metricsHost.appendChild(createMetricBox('Total Addresses', res.totalAddresses.toLocaleString(), `2^${res.hostBits} (${res.usableHosts.toLocaleString()} usable)`, 'is-amber'));
    metricsHost.appendChild(createMetricBox('Address Range', `${res.networkAddress}`, `to ${res.broadcastAddress}`));

    clearNode(workingHost);
    workingHost.appendChild(
      createWorkingPanel(
        'Step-by-Step CIDR Math (W4 Q4)',
        [
          `1. Address count = 2^(32 − ${res.prefixLen}) = 2^${res.hostBits} = ${res.totalAddresses} addresses (${res.networkAddress} – ${res.broadcastAddress})`,
          `2. CIDR prefix = 32 − log₂(${res.totalAddresses}) = 32 − ${res.hostBits} = /${res.prefixLen}`,
          `3. Subnet mask = ${res.prefixLen} leading 1-bits followed by ${res.hostBits} 0-bits = ${res.subnetMask}`
        ]
      )
    );
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 2: IPv4 Subnetting (W4 Q4)' }),
      el('h3', { class: 'lab-title', text: 'IPv4 CIDR Prefix & 32-Bit Subnet Mask Slicer' })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [presetCtrl.element, prefixCtrl.element]);
  container.appendChild(el('section', { class: 'lab-card', id: 'lab-cidr-slicer' }, [header, controls, svgHost, metricsHost, workingHost]));
  render();
}

/* ==========================================================================
   Lab 3 — Interactive OSPF Dijkstra & BGP Hop-Count Lab (Exact W4 Q5 Graph)
   ========================================================================== */

function mountLab3OspfDijkstra(container) {
  const ROUTERS = [
    { id: 'R1', x: 95, y: 122, label: 'R1 (Origin)', ip: '10.0.1.1' },
    { id: 'R2', x: 290, y: 48, label: 'R2', ip: '10.0.2.1' },
    { id: 'R3', x: 290, y: 196, label: 'R3', ip: '10.0.3.1' },
    { id: 'R4', x: 500, y: 196, label: 'R4 (10.0.4.1)', ip: '10.0.4.1' },
    { id: 'R5', x: 650, y: 122, label: 'R5 (10.0.5.1)', ip: '10.0.5.1' }
  ];
  const rMap = Object.fromEntries(ROUTERS.map((r) => [r.id, r]));
  const ids = ROUTERS.map((r) => r.id);

  const state = {
    protocol: 'ospf', // 'ospf' | 'bgp'
    costR3R4: 5,
    costR3R5: 2
  };

  const svgHost = el('div', { class: 'svg-stage' });
  const workingHost = el('div');

  const protoCtrl = createSegmentedControl({
    label: 'Routing Protocol (W4 Q5a vs Q5c)',
    value: 'ospf',
    options: [
      { label: 'OSPF (Link Cost, Q5a/b)', value: 'ospf' },
      { label: 'BGP (AS-Hop Count, Q5c)', value: 'bgp' }
    ],
    onChange: (v) => {
      state.protocol = v;
      render();
    }
  });

  const c1Ctrl = createRangeControl({
    label: 'Link Cost (R3 — R4 direct)',
    min: 1,
    max: 10,
    step: 1,
    value: 5,
    formatValue: (v) => `cost = ${v}`,
    onInput: (v) => {
      state.costR3R4 = v;
      render();
    }
  });

  const c2Ctrl = createRangeControl({
    label: 'Link Cost (R3 — R5)',
    min: 1,
    max: 10,
    step: 1,
    value: 2,
    formatValue: (v) => `cost = ${v}`,
    onInput: (v) => {
      state.costR3R5 = v;
      render();
    }
  });

  function render() {
    const isBgp = state.protocol === 'bgp';
    c1Ctrl.setDisabled(isBgp);
    c2Ctrl.setDisabled(isBgp);

    const rawEdges = [
      { u: 'R1', v: 'R2', cost: 6 },
      { u: 'R1', v: 'R3', cost: 6 },
      { u: 'R2', v: 'R3', cost: 6 },
      { u: 'R2', v: 'R4', cost: 5 },
      { u: 'R3', v: 'R4', cost: state.costR3R4 },
      { u: 'R3', v: 'R5', cost: state.costR3R5 },
      { u: 'R4', v: 'R5', cost: 2 }
    ];
    const edges =
      isBgp
        ? rawEdges.map((e) => ({ ...e, cost: 1 }))
        : rawEdges;

    const { dist, prev } = runDijkstra(ids, edges, 'R1');
    const treeEdges = new Set();
    Object.entries(prev).forEach(([node, p]) => {
      if (p) treeEdges.add([node, p].sort().join('-'));
    });

    const dstPath = [];
    let cur = 'R4';
    while (cur) {
      dstPath.push(cur);
      cur = prev[cur];
    }
    dstPath.reverse();

    clearNode(svgHost);
    const svg = svgEl('svg', { viewBox: '0 0 760 250', role: 'img', 'aria-label': '5-router W4 Q5 OSPF and BGP shortest-path tree' });

    edges.forEach((e) => {
      const a = rMap[e.u];
      const b = rMap[e.v];
      const inTree = treeEdges.has([e.u, e.v].sort().join('-'));
      let mx = (a.x + b.x) / 2;
      let my = (a.y + b.y) / 2;

      if ((e.u === 'R3' && e.v === 'R5') || (e.u === 'R5' && e.v === 'R3')) {
        // Gentle quadratic arc arching cleanly above R4 so it never grazes the R4 box
        const cx = 458;
        const cy = 92;
        svg.appendChild(
          svgEl('path', {
            d: `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`,
            fill: 'none',
            stroke: inTree ? 'var(--accent)' : 'var(--ink-subtle)',
            'stroke-width': inTree ? 3.5 : 1.75,
            'stroke-dasharray': inTree ? null : '5 4'
          })
        );
        mx = 0.25 * a.x + 0.5 * cx + 0.25 * b.x;
        my = 0.25 * a.y + 0.5 * cy + 0.25 * b.y;
      } else {
        svg.appendChild(
          svgEl('line', {
            x1: a.x,
            y1: a.y,
            x2: b.x,
            y2: b.y,
            stroke: inTree ? 'var(--accent)' : 'var(--ink-subtle)',
            'stroke-width': inTree ? 3.5 : 1.75,
            'stroke-dasharray': inTree ? null : '5 4'
          })
        );
      }
      svg.appendChild(svgEl('rect', { x: mx - 13, y: my - 11, width: 26, height: 20, rx: 4, fill: 'var(--surface)', stroke: inTree ? 'var(--accent)' : 'var(--ink-subtle)' }));
      svg.appendChild(svgEl('text', { x: mx, y: my + 4, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12, 'font-family': 'var(--font-mono)', 'font-weight': 700, text: String(e.cost) }));
    });

    ROUTERS.forEach((r) => {
      const isOrigin = r.id === 'R1';
      svg.appendChild(svgEl('rect', { x: r.x - 58, y: r.y - 22, width: 116, height: 44, rx: 8, fill: isOrigin ? 'var(--accent)' : 'var(--surface)', stroke: isOrigin ? 'var(--accent)' : 'var(--ink-muted)', 'stroke-width': 1.75 }));
      svg.appendChild(svgEl('text', { x: r.x, y: r.y - 3, 'text-anchor': 'middle', fill: isOrigin ? 'var(--accent-ink)' : 'var(--ink)', 'font-size': 12, 'font-weight': 700, text: r.label }));
      svg.appendChild(svgEl('text', { x: r.x, y: r.y + 14, 'text-anchor': 'middle', fill: isOrigin ? 'var(--accent-ink)' : 'var(--ink-muted)', 'font-size': 11, 'font-family': 'var(--font-mono)', text: `${state.protocol === 'bgp' ? 'hops' : 'cost'}=${dist[r.id]}` }));
    });

    svgHost.appendChild(svg);

    // Compute R3's best next hop to 10.0.4.0/24 (attached to R4)
    const fromR3 = runDijkstra(ids, edges, 'R3');
    let step = 'R4';
    while (fromR3.prev[step] && fromR3.prev[step] !== 'R3') step = fromR3.prev[step];
    const nhIp = rMap[step]?.ip || step;

    clearNode(workingHost);
    workingHost.appendChild(
      createWorkingPanel(
        state.protocol === 'bgp'
          ? 'BGP AS-Hop Tree & Equal-Cost Tie Handling (W4 Q5c)'
          : 'OSPF Shortest-Path Tree & Router 3 Forwarding Entry (Exact W4 Q5a/b)',
        state.protocol === 'bgp'
          ? [
              'AS-hop counts from R1: R2 = 1, R3 = 1, R5 = 2 (via R3), R4 = 2 (TIE: R1→R2→R4 and R1→R3→R4!)',
              'Tie handling: Enable ECMP multipath (hash 5-tuple across both equal-cost paths), or apply BGP decision process (Local-Pref → shortest AS_PATH → MED → eBGP > iBGP → lowest IGP cost → lowest Router ID).',
              'Router 3 Entry to 10.0.4.0/24 under BGP: Next Hop = 10.0.4.1 (1 AS hop) vs. OSPF 10.0.5.1 (cost 4 < 5).'
            ]
          : [
              `Shortest costs from R1: R2=${dist.R2}, R3=${dist.R3}, R5=${dist.R5}, R4=${dist.R4}`,
              `Packet route R1 → 10.0.4.0/24 (on R4): ${dstPath.join(' → ')} (total cost = ${dist.R4})`,
              `Router 3 Routing Table Entry → Destination: 10.0.4.0/24 | Next Hop: ${nhIp} (${step}) | Metric: ${fromR3.dist.R4}`
            ],
        'Exam Trap (W4 Q5b): With default weights, direct R3→R4 costs 5, whereas R3→R5→R4 costs 2+2 = 4! So Router 3 forwards to 10.0.5.1 (R5) with metric 4, NOT directly to 10.0.4.1!'
      )
    );
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 3: OSPF Dijkstra & BGP (W4 Q5)' }),
      el('h3', { class: 'lab-title', text: 'Interactive OSPF Shortest-Path Tree & BGP Hop-Count Lab' })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [protoCtrl.element, c1Ctrl.element, c2Ctrl.element]);
  container.appendChild(el('section', { class: 'lab-card', id: 'lab-ospf-dijkstra' }, [header, controls, svgHost, workingHost]));
  render();
}

/* ==========================================================================
   Week 4 Exported Module
   ========================================================================== */

const q2Default = calcUnixEpochToTai();

export const week4 = {
  id: 'w4',
  number: 4,
  shortLabel: 'W4',
  ready: true,
  title: 'Time Synchronization & Routing in Data Centre Networks',
  subtitle: 'One-way vs. two-way timestamping, UTC→TAI Unix Epoch, PTP clock roles (GM/BC/TC/OC), IPv4/CIDR subnetting, ECMP, BGP vs. OSPF Dijkstra (W4 Tutorial Q1–Q5).',

  summaryBlocks: [
    {
      heading: '1. Time Synchronization & PTP (Time Sync Slides 3–25)',
      bullets: [
        'Time sync calibrates time t (phase) of a subordinate to a master; frequency sync (syntonization) matches oscillator frequency f.',
        'Accuracy = mean error vs. reference; Precision = spread/jitter. Time Error (TE) and Maximum Time Interval Error (MTIE) bound drift.',
        'One-way timestamping: θ̂ = t₂ − t₁ = θ + d (corrupted by uncompensated time-of-flight d = L/v). Frequency sync still works one-way if d is constant: f_sub/f_master = (t₂\'−t₂)/(t₁\'−t₁).',
        'Two-way timestamping (PTP / NTP): d̂ = [(t₂−t₁)+(t₄−t₃)]/2, θ̂ = [(t₂−t₁)−(t₄−t₃)]/2. Eliminates symmetric propagation delay; only path asymmetry/2 remains.',
        'PTP (IEEE 1588) in a 3-tier Cloud DCN: Grandmaster (GM, GPS/atomic) → Core/Agg/ToR switches as Boundary Clocks (BC, terminate & regenerate PTP) or Transparent Clocks (TC, add residence time correction) → Servers as Ordinary Clocks (OC). Hardware MAC/PHY timestamping achieves ns–µs accuracy.'
      ]
    },
    {
      heading: '2. IPv4 CIDR, ECMP, OSPF & BGP in Data Centres (Routing Slides 3–25)',
      bullets: [
        'CIDR notation: <network>/<prefix> (e.g., 192.168.1.128/25 → 2⁷ = 128 addresses, mask 255.255.255.128).',
        'Delivery schemes: Unicast (1-to-1), Multicast (1-to-subscribed group), Anycast (1-to-nearest of group).',
        'ECMP (Equal-Cost Multi-Path): hashes packet headers (5-tuple) to load-balance flows across equal-cost Spine/Core paths without reordering packets within a flow.',
        'OSPF (Link-State IGP): floods LSAs so every router runs Dijkstra\'s shortest-path algorithm; good convergence, but LSA flooding limits hyperscale DCs.',
        'BGP (eBGP exterior / iBGP or eBGP-in-DC interior, e.g. Meta): exchanges only best routes (high scalability, fast convergence, easy policy control) in tiered confederations/plane ASes.'
      ]
    }
  ],

  citedFacts: [
    { label: '5,800 km Fiber Delay (Q1)', value: '29.0 ms', note: 'd = 5.8×10⁶ m / (2×10⁸ m/s) = 0.029 s (NTP over WAN)' },
    { label: 'Two-Way Offset & Delay', value: '[(t₂−t₁) ∓ (t₄−t₃)] / 2', note: 'Cancels symmetric delay; error = asymmetry / 2 (Slides 13–14)' },
    { label: '2024-01-01 00:10:00.050 (Q2)', value: '1,704,067,800 s + 50 ms', note: '19,723 days (13 leap yrs); +27 leap s → 1,704,067,827 s TAI' },
    { label: 'PTP 3-Tier Roles (Q3)', value: 'GM → BC/TC → OC', note: 'Hardware MAC/PHY timestamps → ns to µs relative accuracy' },
    { label: '192.168.1.128–255 (Q4)', value: '128 IPs, /25', note: 'Mask 255.255.255.128, CIDR 192.168.1.128/25' },
    { label: 'OSPF vs BGP in DCs', value: 'Dijkstra vs Best-Route', note: 'BGP avoids OSPF link-state flooding at hyperscale (Meta)' }
  ],

  labs: [mountLab1TimeSync, mountLab2CidrSlicer, mountLab3OspfDijkstra],

  tutorials: [
    {
      code: 'Tutorial W4: Q1',
      title: 'London–NYC 5,800 km One-Way Timestamping, Flight Delay & Frequency Sync',
      prompt: 'Master at NPL London syncs a subordinate in NYC over a 5,800 km optical fiber WAN (v = 2×10⁸ m/s). Explain one-way timestamping + likely standard, calculate fiber delay & impact, and explain if frequency sync is possible one-way.',
      steps: [
        '1. One-way timestamping: Master sends timestamp t₁; subordinate records arrival t₂. Measured offset θ̂ = t₂ − t₁ = θ + d. Likely WAN standard: NTP (Network Time Protocol).',
        '2. Optical fiber delay: d = L / v = (5,800 × 10³ m) / (2.00 × 10⁸ m/s) = 0.029 s = 29 ms.',
        '3. Impact: Because one-way sync cannot measure d, the subordinate clock is biased by 29 ms (unacceptable for µs/ns sync).',
        '4. Frequency sync (syntonization): YES! Send two packets (t₁, t₂) and (t₁\', t₂\'). Assuming constant delay d: (t₂\' − t₂) = (t₁\' + d + θ\') − (t₁ + d + θ) → d cancels, giving frequency ratio f_sub / f_master = (t₂\' − t₂) / (t₁\' − t₁).'
      ],
      trapWarning: 'Always draw the timeline with t₁, t₂, t₁\', t₂\' and explicitly show d cancelling out in (t₂\' − t₂)!'
    },
    {
      code: 'Tutorial W4: Q2',
      title: 'Unix Epoch UTC to TAI Conversion (2024-01-01 00:10:00.050)',
      prompt: 'Calculate UTC seconds and nanoseconds on 1st Jan 2024 at 00:10:00.050 using the Unix Epoch (1970-01-01), then convert to TAI given 27 leap seconds since 1970.',
      steps: [
        `1. Full years 1970–2023 = 54 years: ${q2Default.leapYears} leap years (1972, 1976, …, 2020) × 366 d + ${q2Default.regularYears} regular years × 365 d = ${q2Default.totalDays.toLocaleString()} days.`,
        `2. Seconds from days = ${q2Default.totalDays.toLocaleString()} × 86,400 = ${(q2Default.totalDays * 86400).toLocaleString()} s.`,
        `3. Add 00h:10m:00s (= 600 s) and 50 ms (= 50,000,000 ns) → UTC = ${q2Default.utcSeconds.toLocaleString()} s and ${q2Default.nanoseconds.toLocaleString()} ns.`,
        `4. Convert UTC → TAI (+27 leap seconds per prompt): TAI = ${q2Default.taiSeconds.toLocaleString()} s and ${q2Default.nanoseconds.toLocaleString()} ns.`
      ],
      trapWarning: 'Count leap years carefully (1972 through 2020 inclusive = 13, NOT 14 — 2024 hasn\'t passed Feb 29 on Jan 1!). Note: real-world TAI−UTC is 37 s (10 s initial 1972 offset + 27 leap seconds), while this question specifies adding 27 s.'
    },
    {
      code: 'Tutorial W4: Q3',
      title: 'PTP Synchronization in a 3-Tier Cloud Data Centre',
      prompt: 'Explain with a diagram how a 3-tier Cloud DCN is synchronized using PTP, indicating GM, BC, TC, and OC roles and achievable relative accuracy.',
      steps: [
        '1. Grandmaster (GM): GPS/GNSS-disciplined atomic clock at the top of the hierarchy provides authoritative time.',
        '2. Core, Aggregate & ToR switches: act as Boundary Clocks (BC — terminate PTP on uplink, regenerate on downlinks to isolate hops) or Transparent Clocks (TC — measure and add switch residence time into the correctionField).',
        '3. Servers: act as Ordinary Clocks (OC — subordinate endpoints syncing to their ToR BC/TC).',
        '4. Achievable relative accuracy between servers: nanoseconds to sub-microseconds (typically 10s–100s of ns) using hardware MAC/PHY timestamping.'
      ],
      trapWarning: 'Draw all 3 tiers (Core, Aggregate, ToR) + Servers + GPS GM and clearly label GM, BC/TC, and OC!'
    },
    {
      code: 'Tutorial W4: Q4',
      title: 'IPv4 Range 192.168.1.128 – 192.168.1.255 CIDR & Subnet Mask',
      prompt: 'For 192.168.1.128 to 192.168.1.255: (a) how many IP addresses, (b) CIDR prefix and subnet mask, (c) CIDR notation?',
      steps: [
        '1. Number of addresses = 255 − 128 + 1 = 128 = 2⁷ addresses (126 usable hosts excluding network & broadcast).',
        '2. Host bits = 7 → CIDR prefix = 32 − 7 = /25.',
        '3. Subnet mask = 25 leading 1s + 7 trailing 0s = 255.255.255.128.',
        '4. CIDR notation = 192.168.1.128/25.'
      ],
      trapWarning: 'Always add +1 when counting an inclusive IP range (255 − 128 + 1 = 128, not 127!).'
    },
    {
      code: 'Tutorial W4: Q5',
      title: 'OSPF Shortest Paths, Router 3 Forwarding Entry & BGP AS-Hop Ties',
      prompt: 'Given the 5-router mesh (R1–R2=6, R1–R3=6, R2–R3=6, R2–R4=5, R3–R4=5, R3–R5=2, R4–R5=2) with destination 10.0.4.0/24 on R4: (a) find OSPF shortest paths from R1, (b) write Router 3\'s routing table entry, (c) compare with BGP (AS-hop count) and tie handling.',
      steps: [
        '1. (a) OSPF Dijkstra from R1: R2 = 6 (R1→R2), R3 = 6 (R1→R3), R5 = 8 (R1→R3→R5), R4 = 10 (R1→R3→R5→R4, beating R1→R2→R4 = 11 and R1→R3→R4 = 11).',
        '2. (b) Router 3 to 10.0.4.0/24: Direct R3→R4 costs 5, whereas R3→R5→R4 costs 2 + 2 = 4. Entry → Destination: 10.0.4.0/24 | Next Hop: 10.0.5.1 (R5) | Metric: 4.',
        '3. (c) BGP (each router = AS, metric = AS-hop count): R2 = 1, R3 = 1, R5 = 2, R4 = 2 with an equal-cost TIE (R1→R2→R4 and R1→R3→R4).',
        '4. Tie handling: Use ECMP (hash flow 5-tuple across both equal-cost paths) or BGP tie-break order (Local-Pref → shortest AS_PATH → MED → eBGP > iBGP → lowest IGP cost → lowest Router ID).'
      ],
      trapWarning: 'Classic trap: Router 3\'s next hop to R4 under OSPF is 10.0.5.1 (R5, cost 4), NOT 10.0.4.1 (direct cost 5)!'
    }
  ],

  cards: [
    {
      id: 'w4.fact.lpm-qos.01',
      weekId: 'w4',
      type: 'qa',
      tag: 'Routing: W4 Q5 & Slide 8',
      prompt: 'How does a router choose between overlapping prefixes in its forwarding table?',
      answer: 'Longest-Prefix Match (LPM): the matching entry with the longest subnet mask (/N, most specific prefix) always wins.'
    },
    {
      id: 'w4.fact.table-fields.01',
      weekId: 'w4',
      type: 'qa',
      tag: 'Routing: Slide 9',
      prompt: 'What do the Interface, QoS, and Filter columns in a router forwarding table control?',
      answer: 'Interface selects the physical egress port; QoS maps packets to priority queues/DSCP classes; Filter applies ACL/firewall permit or drop rules.'
    },
    {
      id: 'w4.fact.ptp-msgs.01',
      weekId: 'w4',
      type: 'qa',
      tag: 'PTP: Slides 20–22',
      prompt: 'What are the 4 PTP two-way messages that collect timestamps t₁, t₂, t₃, t₄?',
      answer: 'Master sends Sync (t₁) → Subordinate records t₂ → Subordinate sends Delay_Req (t₃) → Master records t₄ and returns it in Delay_Resp.'
    },
    {
      id: 'w4.fact.ptp-followup.01',
      weekId: 'w4',
      type: 'qa',
      tag: 'PTP: Slide 21',
      prompt: 'Why do 2-step PTP clocks send a Follow_Up message after Sync?',
      answer: 'Hardware records the exact departure timestamp t₁ as Sync leaves the PHY, then sends t₁ in the separate Follow_Up packet instead of modifying Sync on the fly.'
    },
    {
      id: 'w4.draw.ptp-3tier.01',
      image: './images/cards/w4-ptp-3tier.webp',
      imageAlt: '3-tier Cloud Data Centre synchronized with PTP: Grandmaster Clock (GM), Core Boundary Clocks (BC), ToR Transparent Clocks (TC), and Server Ordinary Clocks (OC).',
      weekId: 'w4',
      type: 'blank-page',
      tag: 'Blank-Page Draw: W4 Q3',
      prompt: 'Draw a 3-tier Cloud Data Centre synchronized with PTP, labeling GM, BC/TC switches, and OC servers.',
      rubric: [
        'GPS/Atomic Grandmaster (GM) at Core tier',
        'Core, Aggregate, and ToR switches labeled as Boundary Clocks (BC) or Transparent Clocks (TC)',
        'Servers in racks labeled as Ordinary Clocks (OC)'
      ]
    },
    {
      id: 'w4.fact.ptp-accuracy.01',
      weekId: 'w4',
      type: 'qa',
      tag: 'PTP: W4 Q3',
      prompt: 'What clock synchronization accuracy does hardware-timestamped PTP achieve in a data centre?',
      answer: 'Nanosecond to sub-microsecond relative accuracy (by timestamping at the MAC/PHY layer to eliminate OS/software jitter).'
    },
    {
      id: 'w4.draw.twoway-sync.01',
      image: './images/cards/w4-ptp-ladder.webp',
      imageAlt: 'PTP IEEE 1588 two-way timestamping ladder diagram showing Sync, Follow_Up, Delay_Req, Delay_Resp, timestamps t1 to t4, and delay/offset formulas.',
      weekId: 'w4',
      type: 'blank-page',
      tag: 'Blank-Page Draw: W4 Q1',
      prompt: 'Draw the PTP two-way timestamping ladder diagram (t₁, t₂, t₃, t₄) between Master and Subordinate.',
      rubric: [
        'Downward Sync arrow from Master (t₁) to Subordinate (t₂)',
        'Upward Delay_Req arrow from Subordinate (t₃) to Master (t₄)',
        'Delay_Resp carries t₄ back to Subordinate'
      ]
    },
    {
      id: 'w4.fact.ptp-eqs.01',
      weekId: 'w4',
      type: 'qa',
      tag: 'Formula: W4 Q1',
      prompt: 'Write the PTP two-way propagation delay d̂ and clock offset θ̂ formulas from t₁, t₂, t₃, t₄.',
      answer: 'Delay d̂ = [(t₂ − t₁) + (t₄ − t₃)] / 2, Offset θ̂ = [(t₂ − t₁) − (t₄ − t₃)] / 2 (assumes symmetric path delay).'
    },
    {
      id: 'w4.fact.oneway-freq.01',
      weekId: 'w4',
      type: 'qa',
      tag: 'Formula: W4 Q1',
      prompt: 'How can a Subordinate synchronize clock frequency using only one-way Sync messages?',
      answer: 'Take two Sync timestamps: f_sub / f_master = (t₂\' − t₂) / (t₁\' − t₁). Constant propagation delay d cancels out in the difference.'
    },
    {
      id: 'w4.cmp.ospf-bgp.01',
      weekId: 'w4',
      type: 'compare',
      tag: 'Compare: Slides 19–25',
      prompt: 'Compare OSPF vs. BGP for routing inside large Cloud Data Centres.',
      headers: ['Dimension', 'OSPF (Link-State)', 'BGP (Path-Vector)'],
      rows: [
        ['Algorithm', 'Floods LSAs; runs Dijkstra', 'Exchanges only best routes'],
        ['Scalability', 'LSA flooding limits hyperscale', 'Scales via sub-AS confederations'],
        ['Control', 'Metric-based shortest paths', 'Rich policies & fast convergence']
      ]
    },
    {
      id: 'w4.cmp.bc-tc.01',
      weekId: 'w4',
      type: 'compare',
      tag: 'Compare: PTP Slide 23',
      prompt: 'Compare PTP Boundary Clocks (BC) vs. Transparent Clocks (TC).',
      headers: ['Clock Type', 'Mechanism', 'Key Benefit'],
      rows: [
        ['Boundary Clock (BC)', 'Syncs local clock on uplink; acts as master on downlinks', 'Isolates PTP domains; scales multicast'],
        ['Transparent Clock (TC)', 'Adds switch residence time to correctionField', 'No cascading servo loops; removes switch jitter']
      ]
    },
    {
      id: 'w4.fact.ecmp.01',
      weekId: 'w4',
      type: 'qa',
      tag: 'ECMP: Routing Slide 18',
      prompt: 'Why does ECMP hash packet 5-tuple headers instead of spraying packets round-robin across Spine switches?',
      answer: 'Per-flow hashing keeps all packets of a TCP flow on the same path, preventing out-of-order delivery and spurious TCP retransmissions.'
    },
    {
      id: 'w4.fact.q2-leap.01',
      weekId: 'w4',
      type: 'qa',
      tag: 'UTC vs TAI: W4 Q2',
      prompt: 'Why do UTC and TAI diverge over time?',
      answer: 'TAI (International Atomic Time) ticks continuously without leap seconds; UTC inserts leap seconds to stay aligned with Earth\'s irregular rotation (+27 leap seconds from 1972 to 2024).'
    },
    {
      id: 'w4.fact.leap-years.01',
      weekId: 'w4',
      type: 'qa',
      tag: 'Calendar: W4 Q2',
      prompt: 'How many leap years occurred between 1970-01-01 and 2024-01-01 (and total days)?',
      answer: '13 leap years (1972, 1976, …, 2020) → 54 × 365 + 13 = 19,723 days.'
    },
    {
      id: 'w4.fact.delivery-schemes.01',
      weekId: 'w4',
      type: 'qa',
      tag: 'Delivery: Slides 10–12',
      prompt: 'Distinguish Unicast, Multicast, and Anycast delivery in one line each.',
      answer: 'Unicast: 1 → 1 specific host. Multicast: 1 → all hosts in a subscribed group. Anycast: 1 → the single nearest host sharing an address (e.g., DNS/CDN).'
    },
    {
      id: 'w4.fact.cidr-slash25.01',
      weekId: 'w4',
      type: 'qa',
      tag: 'CIDR: W4 Q4',
      prompt: 'What CIDR prefix and subnet mask cover 192.168.1.128 to 192.168.1.255 (128 IPs)?',
      answer: '192.168.1.128/25 with subnet mask 255.255.255.128 (32 − log₂(128) = /25).'
    }
  ]
};
