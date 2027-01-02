import {
  IB_CONSTANTS,
  calcInfiniBandGoodput,
  calcIntraRackLatency,
  generateQ1Variant,
  generateQ2Variant,
  fmtDurationSec,
  fmtNumber,
  fmtPercent,
  fmtRateGbps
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
   Static Annotated SVGs (also reused in Blank-Page Recall model answers)
   ========================================================================== */

function buildRdmaBypassSvg() {
  const svg = svgEl('svg', { viewBox: '0 0 760 230', role: 'img', 'aria-label': 'TCP/IP kernel path versus InfiniBand RDMA kernel bypass' });

  // Left box: Traditional TCP/IP
  svg.appendChild(svgEl('rect', { x: 12, y: 12, width: 355, height: 206, rx: 10, fill: 'var(--surface)', stroke: 'var(--border-strong)', 'stroke-width': 1.5 }));
  svg.appendChild(svgEl('text', { x: 28, y: 36, fill: 'var(--crimson)', 'font-size': 13, 'font-weight': 700, text: 'Traditional TCP/IP (Kernel-Mediated)' }));

  const tcpSteps = [
    { y: 50, h: 34, fill: 'var(--surface-alt)', label: 'User App Buffer  (CPU copy #1 → syscall)' },
    { y: 98, h: 42, fill: 'var(--surface-amber)', label: 'OS Kernel TCP/IP Stack  (CPU copy #2 + interrupts)' },
    { y: 156, h: 42, fill: 'var(--surface-alt)', label: 'Ethernet NIC  →  Wire (high latency, high CPU load)' }
  ];
  tcpSteps.forEach((s) => {
    svg.appendChild(svgEl('rect', { x: 28, y: s.y, width: 323, height: s.h, rx: 6, fill: s.fill, stroke: 'var(--border-strong)' }));
    svg.appendChild(svgEl('text', { x: 40, y: s.y + s.h / 2 + 5, fill: 'var(--ink)', 'font-size': 12, text: s.label }));
  });
  svg.appendChild(svgEl('path', { d: 'M189 84 L189 94 M189 140 L189 152', stroke: 'var(--crimson)', 'stroke-width': 2 }));
  svg.appendChild(svgEl('polygon', { points: '189,98 184,91 194,91', fill: 'var(--crimson)' }));
  svg.appendChild(svgEl('polygon', { points: '189,156 184,149 194,149', fill: 'var(--crimson)' }));

  // Right box: InfiniBand RDMA
  svg.appendChild(svgEl('rect', { x: 393, y: 12, width: 355, height: 206, rx: 10, fill: 'var(--surface)', stroke: 'var(--accent)', 'stroke-width': 1.5 }));
  svg.appendChild(svgEl('text', { x: 409, y: 36, fill: 'var(--accent)', 'font-size': 13, 'font-weight': 700, text: 'InfiniBand RDMA (Zero-Copy Kernel Bypass)' }));

  svg.appendChild(svgEl('rect', { x: 409, y: 50, width: 323, height: 38, rx: 6, fill: 'var(--surface-tint)', stroke: 'var(--accent)' }));
  svg.appendChild(svgEl('text', { x: 421, y: 74, fill: 'var(--ink)', 'font-size': 12, 'font-weight': 600, text: 'User App Memory  ↔  Queue Pair (SQ / RQ)' }));

  svg.appendChild(svgEl('rect', { x: 409, y: 102, width: 158, height: 36, rx: 6, fill: 'var(--surface-alt)', stroke: 'var(--border)', 'stroke-dasharray': '4 3' }));
  svg.appendChild(svgEl('text', { x: 421, y: 124, fill: 'var(--ink-subtle)', 'font-size': 11.5, text: 'OS Kernel (bypassed)' }));

  svg.appendChild(svgEl('rect', { x: 409, y: 156, width: 323, height: 42, rx: 6, fill: 'var(--surface-tint)', stroke: 'var(--accent)' }));
  svg.appendChild(svgEl('text', { x: 421, y: 181, fill: 'var(--ink)', 'font-size': 12, 'font-weight': 600, text: 'HCA (Hardware Offload DMA)  →  IB Fabric' }));

  // Direct bypass arrow (label cleanly to the right of the arrow — zero collision)
  svg.appendChild(svgEl('path', { d: 'M602 88 L602 150', stroke: 'var(--teal)', 'stroke-width': 2.5 }));
  svg.appendChild(svgEl('polygon', { points: '602,156 596,146 608,146', fill: 'var(--teal)' }));
  svg.appendChild(svgEl('text', { x: 616, y: 124, fill: 'var(--teal)', 'font-size': 12, 'font-weight': 600, text: 'Direct DMA' }));

  return svg;
}

function buildIbCreditFlowSvg() {
  const svg = svgEl('svg', { viewBox: '0 0 760 180', role: 'img', 'aria-label': 'InfiniBand credit-based link-level flow control with Virtual Lanes' });

  // Sender
  svg.appendChild(svgEl('rect', { x: 14, y: 18, width: 222, height: 144, rx: 10, fill: 'var(--surface)', stroke: 'var(--border-strong)', 'stroke-width': 1.5 }));
  svg.appendChild(svgEl('text', { x: 125, y: 42, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12.5, 'font-weight': 700, text: 'Sender Port (HCA / Switch)' }));
  svg.appendChild(svgEl('rect', { x: 26, y: 54, width: 198, height: 28, rx: 5, fill: 'var(--surface-tint)', stroke: 'var(--accent)' }));
  svg.appendChild(svgEl('text', { x: 125, y: 72, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11, text: 'VL0–VL14: Data Buffers (QoS)' }));
  svg.appendChild(svgEl('rect', { x: 26, y: 90, width: 198, height: 28, rx: 5, fill: 'var(--surface-amber)', stroke: 'var(--amber)' }));
  svg.appendChild(svgEl('text', { x: 125, y: 108, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11, text: 'VL15: Subnet Mgmt (mandatory)' }));
  svg.appendChild(svgEl('text', { x: 125, y: 144, 'text-anchor': 'middle', fill: 'var(--ink-muted)', 'font-size': 10.5, text: 'Sends only while VL credits > 0' }));

  // Receiver
  svg.appendChild(svgEl('rect', { x: 524, y: 18, width: 222, height: 144, rx: 10, fill: 'var(--surface)', stroke: 'var(--border-strong)', 'stroke-width': 1.5 }));
  svg.appendChild(svgEl('text', { x: 635, y: 42, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12.5, 'font-weight': 700, text: 'Receiver Port (Per-VL)' }));
  svg.appendChild(svgEl('rect', { x: 536, y: 54, width: 198, height: 54, rx: 5, fill: 'var(--surface-alt)', stroke: 'var(--border-strong)' }));
  svg.appendChild(svgEl('text', { x: 635, y: 77, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11, 'font-weight': 600, text: 'Free Buffer Space = Credits' }));
  svg.appendChild(svgEl('text', { x: 635, y: 96, 'text-anchor': 'middle', fill: 'var(--ink-muted)', 'font-size': 10.5, text: 'Zero buffer-overflow drops' }));
  svg.appendChild(svgEl('text', { x: 635, y: 138, 'text-anchor': 'middle', fill: 'var(--teal)', 'font-size': 11, 'font-weight': 700, text: 'Checks VCRC (16-bit) per hop' }));

  // Forward Data Arrow
  svg.appendChild(svgEl('line', { x1: 240, y1: 68, x2: 514, y2: 68, stroke: 'var(--accent)', 'stroke-width': 2.5 }));
  svg.appendChild(svgEl('polygon', { points: '522,68 512,62 512,74', fill: 'var(--accent)' }));
  svg.appendChild(svgEl('text', { x: 380, y: 56, 'text-anchor': 'middle', fill: 'var(--accent)', 'font-size': 11.5, 'font-weight': 700, text: 'Data Packets (consume VL credits)' }));

  // Reverse Credit Return Arrow
  svg.appendChild(svgEl('line', { x1: 520, y1: 118, x2: 248, y2: 118, stroke: 'var(--teal)', 'stroke-width': 2.5, 'stroke-dasharray': '6 4' }));
  svg.appendChild(svgEl('polygon', { points: '239,118 249,112 249,124', fill: 'var(--teal)' }));
  svg.appendChild(svgEl('text', { x: 380, y: 138, 'text-anchor': 'middle', fill: 'var(--teal)', 'font-size': 11.5, 'font-weight': 700, text: 'Link Flow Control (return credits)' }));

  return svg;
}

/* ==========================================================================
   Lab 1 — InfiniBand Packet Framing & Goodput (Tutorial Q1)
   ========================================================================== */

function mountLab1IbGoodput(container) {
  const state = {
    profileId: '4x-sdr',
    signallingRateGbps: 10,
    encodingKey: '8b/10b',
    payloadBytes: 4096,
    crossSubnet: false,
    variantSeed: null
  };

  const svgHost = el('div', { class: 'svg-stage' });
  const metricsHost = el('div', { class: 'metrics-strip' });
  const workingHost = el('div');

  const subnetCtrl = createSegmentedControl({
    label: 'Routing Scope (GRH 40 B)',
    value: false,
    options: [
      { label: 'Same Subnet (No GRH)', value: false },
      { label: 'Cross-Subnet (+40 B GRH)', value: true }
    ],
    onChange: (val) => {
      state.crossSubnet = val;
      state.variantSeed = null;
      render();
    }
  });

  const encCtrl = createSegmentedControl({
    label: 'Physical Line Encoding',
    value: '8b/10b',
    options: [
      { label: '8b/10b (80%, SDR/DDR/QDR)', value: '8b/10b' },
      { label: '64b/66b (97%, FDR/EDR)', value: '64b/66b' }
    ],
    onChange: (val) => {
      state.encodingKey = val;
      state.variantSeed = null;
      render();
    }
  });

  const speedCtrl = createSegmentedControl({
    label: 'IB Link Profile (Signalling Rate)',
    value: '4x-sdr',
    options: [
      { label: '4× SDR (10G)', value: '4x-sdr' },
      { label: '4× DDR (20G)', value: '4x-ddr' },
      { label: '4× QDR (40G)', value: '4x-qdr' },
      { label: '4× EDR (100G)', value: '4x-edr' }
    ],
    onChange: (val) => {
      const prof = IB_CONSTANTS.LINK_PROFILES.find((p) => p.id === val);
      if (prof) {
        state.profileId = prof.id;
        state.signallingRateGbps = prof.signallingGbps;
        state.encodingKey = prof.defaultEncoding;
        encCtrl.setValue(prof.defaultEncoding);
        state.variantSeed = null;
        render();
      }
    }
  });

  const mtuIndexMap = IB_CONSTANTS.MTU_OPTIONS_BYTES;
  const mtuCtrl = createRangeControl({
    label: 'Packet Payload (MTU)',
    min: 0,
    max: mtuIndexMap.length - 1,
    step: 1,
    value: mtuIndexMap.indexOf(4096),
    formatValue: (idx) => `${mtuIndexMap[idx]} B`,
    onInput: (idx) => {
      state.payloadBytes = mtuIndexMap[idx];
      state.variantSeed = null;
      render();
    }
  });

  function applyReset() {
    state.profileId = '4x-sdr';
    state.signallingRateGbps = 10;
    state.encodingKey = '8b/10b';
    state.payloadBytes = 4096;
    state.crossSubnet = false;
    state.variantSeed = null;
    subnetCtrl.setValue(false);
    encCtrl.setValue('8b/10b');
    speedCtrl.setValue('4x-sdr');
    mtuCtrl.setValue(mtuIndexMap.indexOf(4096));
    render();
  }

  function applyVariant() {
    const seed = Math.floor(Math.random() * 9000) + 1000;
    const v = generateQ1Variant(seed);
    state.profileId = v.profile.id;
    state.signallingRateGbps = v.result.signallingRateGbps;
    state.encodingKey = v.result.encodingKey;
    state.payloadBytes = v.result.payloadBytes;
    state.crossSubnet = v.result.crossSubnet;
    state.variantSeed = seed;
    subnetCtrl.setValue(state.crossSubnet);
    encCtrl.setValue(state.encodingKey);
    if (['4x-sdr', '4x-ddr', '4x-qdr', '4x-edr'].includes(state.profileId)) {
      speedCtrl.setValue(state.profileId);
    }
    mtuCtrl.setValue(mtuIndexMap.indexOf(state.payloadBytes));
    render();
  }

  function render() {
    const res = calcInfiniBandGoodput({
      signallingRateGbps: state.signallingRateGbps,
      encodingKey: state.encodingKey,
      payloadBytes: state.payloadBytes,
      crossSubnet: state.crossSubnet
    });

    // 1. Declarative SVG Packet Byte Bar
    clearNode(svgHost);
    const svg = svgEl('svg', { viewBox: '0 0 760 155', role: 'img', 'aria-label': 'InfiniBand packet framing diagram' });

    const segments = [
      { key: 'LRH', bytes: res.lrhBytes, color: 'var(--accent)', note: '8B' },
      ...(res.crossSubnet ? [{ key: 'GRH', bytes: res.grhBytes, color: 'var(--amber)', note: '40B' }] : []),
      { key: 'BTH', bytes: res.bthBytes, color: 'var(--accent)', note: '12B' },
      { key: 'Payload (MTU)', bytes: res.payloadBytes, color: 'var(--teal)', note: `${res.payloadBytes}B` },
      { key: 'ICRC', bytes: res.icrcBytes, color: 'var(--ink-muted)', note: '4B' },
      { key: 'VCRC', bytes: res.vcrcBytes, color: 'var(--ink-subtle)', note: '2B' }
    ];

    // Visual widths: keep headers clearly legible (minimum visual width) while payload scales
    const totalW = 720;
    const minHeaderW = { LRH: 64, GRH: 96, BTH: 68, ICRC: 56, VCRC: 52 };
    const fixedOverheadW = segments
      .filter((s) => s.key !== 'Payload (MTU)')
      .reduce((acc, s) => acc + minHeaderW[s.key], 0);
    const payloadW = totalW - fixedOverheadW;

    svg.appendChild(
      svgEl('text', {
        x: 20,
        y: 22,
        fill: 'var(--ink-muted)',
        'font-size': 12,
        'font-family': 'var(--font-mono)',
        text: `Total Packet = ${res.totalBytes} B (${res.payloadBytes} B payload + ${res.overheadBytes} B headers/CRCs)${state.variantSeed ? `, Variant #${state.variantSeed}` : ''}`
      })
    );

    let x = 20;
    segments.forEach((seg) => {
      const w = seg.key === 'Payload (MTU)' ? payloadW : minHeaderW[seg.key];
      svg.appendChild(
        svgEl('rect', {
          x,
          y: 36,
          width: w - 2,
          height: 62,
          rx: 5,
          fill: seg.color
        })
      );
      svg.appendChild(
        svgEl('text', {
          x: x + (w - 2) / 2,
          y: 63,
          fill: 'var(--accent-ink)',
          'text-anchor': 'middle',
          'font-size': 12,
          'font-weight': 700,
          text: seg.key
        })
      );
      svg.appendChild(
        svgEl('text', {
          x: x + (w - 2) / 2,
          y: 82,
          fill: 'var(--accent-ink)',
          'text-anchor': 'middle',
          'font-size': 11,
          'font-family': 'var(--font-mono)',
          text: seg.note
        })
      );
      x += w;
    });

    // True proportional efficiency bar underneath
    const propPayloadW = totalW * res.framingEfficiency;
    svg.appendChild(svgEl('text', { x: 20, y: 120, fill: 'var(--ink-muted)', 'font-size': 11.5, text: 'True Proportional Framing Efficiency (to scale):' }));
    svg.appendChild(svgEl('rect', { x: 20, y: 128, width: totalW, height: 14, rx: 4, fill: 'var(--amber)' }));
    svg.appendChild(svgEl('rect', { x: 20, y: 128, width: propPayloadW, height: 14, rx: 4, fill: 'var(--teal)' }));
    svg.appendChild(
      svgEl('text', {
        x: 20 + totalW,
        y: 120,
        'text-anchor': 'end',
        fill: 'var(--ink)',
        'font-size': 11.5,
        'font-family': 'var(--font-mono)',
        'font-weight': 700,
        text: `Framing ${fmtPercent(res.framingEfficiency)} × Encoding ${fmtPercent(res.encodingRatio, 1)} = ${fmtPercent(res.totalEfficiency)} net`
      })
    );

    svgHost.appendChild(svg);

    // 2. Metrics
    clearNode(metricsHost);
    metricsHost.appendChild(createMetricBox('Raw Signalling Rate', fmtRateGbps(res.signallingRateGbps), `Line rate before ${res.encodingKey}`));
    metricsHost.appendChild(createMetricBox('Effective Data Rate', fmtRateGbps(res.effectiveDataRateGbps), `After ${res.encodingKey} (${fmtPercent(res.encodingRatio, 1)})`));
    metricsHost.appendChild(createMetricBox('Packet Overhead', `${res.overheadBytes} B`, res.crossSubnet ? 'LRH+GRH+BTH+ICRC+VCRC' : 'LRH+BTH+ICRC+VCRC'));
    metricsHost.appendChild(createMetricBox('Achievable Goodput', fmtRateGbps(res.goodputGbps), `${res.payloadBytes} / ${res.totalBytes} B`, 'is-primary'));

    // 3. Step-by-step working
    clearNode(workingHost);
    const encFrac = res.encodingKey === '8b/10b' ? '8 / 10 = 0.80' : '64 / 66 ≈ 0.9697';
    const overheadExpr = res.crossSubnet
      ? 'LRH(8) + GRH(40) + BTH(12) + ICRC(4) + VCRC(2) = 66 B'
      : 'LRH(8) + BTH(12) + ICRC(4) + VCRC(2) = 26 B';

    workingHost.appendChild(
      createWorkingPanel(
        'Step-by-Step Arithmetic (Exam Working)',
        [
          `1. Physical encoding (${res.encodingKey}): ${res.signallingRateGbps} Gb/s × (${encFrac}) = ${fmtNumber(res.effectiveDataRateGbps, 3)} Gb/s raw data rate`,
          `2. Packet overhead (${res.crossSubnet ? 'cross-subnet' : 'same-subnet'}): ${overheadExpr}`,
          `3. Total packet size: ${res.payloadBytes} B + ${res.overheadBytes} B = ${res.totalBytes} B`,
          `4. Goodput = ${fmtNumber(res.effectiveDataRateGbps, 3)} Gb/s × (${res.payloadBytes} / ${res.totalBytes}) = ${fmtNumber(res.goodputGbps, 4)} Gb/s ≈ ${fmtRateGbps(res.goodputGbps)}`
        ],
        'Exam Trap [Slide 30 & 32]: A "10 Gb/s" 4× SDR IB link is the signalling rate—you MUST apply 8b/10b (→ 8 Gb/s) BEFORE multiplying by payload/total. Crossing subnets adds the 40 B GRH and lowers goodput.'
      )
    );
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 1: Tutorial Q1' }),
      el('h3', { class: 'lab-title', text: 'InfiniBand Packet Framing & Goodput' })
    ]),
    el('div', { class: 'lab-actions' }, [
      el('button', { type: 'button', class: 'btn', text: 'Practice Variant', onClick: applyVariant }),
      el('button', { type: 'button', class: 'btn', text: 'Reset Q1', onClick: applyReset })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [
    subnetCtrl.element,
    encCtrl.element,
    speedCtrl.element,
    mtuCtrl.element
  ]);

  container.appendChild(el('section', { class: 'lab-card', id: 'lab-ib-goodput' }, [header, controls, svgHost, metricsHost, workingHost]));
  render();
}

/* ==========================================================================
   Lab 2 — Intra-Rack Transfer Latency Budget (Tutorial Q2)
   ========================================================================== */

function mountLab2LatencyBudget(container) {
  const state = {
    payloadKB: 10,
    byteUnit: 'decimal',
    nicClockMHz: 156.25,
    linkLengthMeters: 3,
    switchMode: 'store-and-forward',
    variantSeed: null
  };

  const svgHost = el('div', { class: 'svg-stage' });
  const metricsHost = el('div', { class: 'metrics-strip' });
  const workingHost = el('div');

  const unitCtrl = createSegmentedControl({
    label: 'KB Definition (Exam Assumption)',
    value: 'decimal',
    options: [
      { label: '10³ = 1,000 B (SI KB)', value: 'decimal' },
      { label: '2¹⁰ = 1,024 B (KiB)', value: 'binary' }
    ],
    onChange: (val) => {
      state.byteUnit = val;
      state.variantSeed = null;
      render();
    }
  });

  const switchCtrl = createSegmentedControl({
    label: 'ToR Switch Forwarding Mode',
    value: 'store-and-forward',
    options: [
      { label: 'Store & Forward (2× T_ser)', value: 'store-and-forward' },
      { label: 'Cut-Through (1× T_ser)', value: 'cut-through' }
    ],
    onChange: (val) => {
      state.switchMode = val;
      state.variantSeed = null;
      render();
    }
  });

  const sizeCtrl = createRangeControl({
    label: 'Transfer Size',
    min: 1,
    max: 64,
    step: 1,
    value: 10,
    formatValue: (v) => `${v} ${state.byteUnit === 'binary' ? 'KiB' : 'KB'}`,
    onInput: (v) => {
      state.payloadKB = v;
      state.variantSeed = null;
      render();
    }
  });

  const distCtrl = createRangeControl({
    label: 'Per-Link Optical Fiber Length',
    min: 1,
    max: 50,
    step: 1,
    value: 3,
    formatValue: (v) => `${v} m (2 links = ${v * 2} m)`,
    onInput: (v) => {
      state.linkLengthMeters = v;
      state.variantSeed = null;
      render();
    }
  });

  const clockCtrl = createSegmentedControl({
    label: '64-bit NIC Clock Frequency',
    value: 156.25,
    options: [
      { label: '156.25 MHz (10G)', value: 156.25 },
      { label: '312.5 MHz (20G)', value: 312.5 },
      { label: '625 MHz (40G)', value: 625 }
    ],
    onChange: (v) => {
      state.nicClockMHz = v;
      state.variantSeed = null;
      render();
    }
  });

  function applyReset() {
    state.payloadKB = 10;
    state.byteUnit = 'decimal';
    state.nicClockMHz = 156.25;
    state.linkLengthMeters = 3;
    state.switchMode = 'store-and-forward';
    state.variantSeed = null;
    unitCtrl.setValue('decimal');
    switchCtrl.setValue('store-and-forward');
    sizeCtrl.setValue(10);
    distCtrl.setValue(3);
    clockCtrl.setValue(156.25);
    render();
  }

  function applyVariant() {
    const seed = Math.floor(Math.random() * 9000) + 1000;
    const v = generateQ2Variant(seed);
    state.payloadKB = v.result.payloadKB;
    state.byteUnit = v.result.byteUnit;
    state.nicClockMHz = v.result.nicClockMHz;
    state.linkLengthMeters = v.result.linkLengthMeters;
    state.switchMode = v.result.switchMode;
    state.variantSeed = seed;
    unitCtrl.setValue(state.byteUnit);
    switchCtrl.setValue(state.switchMode);
    sizeCtrl.setValue(state.payloadKB);
    distCtrl.setValue(state.linkLengthMeters);
    clockCtrl.setValue(state.nicClockMHz);
    render();
  }

  function render() {
    const res = calcIntraRackLatency({
      payloadKB: state.payloadKB,
      byteUnit: state.byteUnit,
      nicBusBits: 64,
      nicClockMHz: state.nicClockMHz,
      linkLengthMeters: state.linkLengthMeters,
      switchMode: state.switchMode
    });

    clearNode(svgHost);
    const svg = svgEl('svg', { viewBox: '0 0 760 215', role: 'img', 'aria-label': 'Intra-rack optical transfer path and latency breakdown' });

    // Top row: Physical topology Server A -> ToR -> Server B
    const nodes = [
      { x: 20, label: 'Server A', sub: `64b @ ${res.nicClockMHz} MHz` },
      { x: 295, label: 'ToR Ethernet Switch', sub: res.switchMode === 'store-and-forward' ? 'Store & Forward' : 'Cut-Through' },
      { x: 570, label: 'Server B', sub: 'Destination NIC' }
    ];
    nodes.forEach((n) => {
      svg.appendChild(svgEl('rect', { x: n.x, y: 14, width: 170, height: 52, rx: 8, fill: 'var(--surface)', stroke: 'var(--border-strong)', 'stroke-width': 1.5 }));
      svg.appendChild(svgEl('text', { x: n.x + 85, y: 36, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12.5, 'font-weight': 700, text: n.label }));
      svg.appendChild(svgEl('text', { x: n.x + 85, y: 54, 'text-anchor': 'middle', fill: 'var(--ink-muted)', 'font-size': 11, text: n.sub }));
    });
    // Links
    svg.appendChild(svgEl('line', { x1: 190, y1: 40, x2: 295, y2: 40, stroke: 'var(--accent)', 'stroke-width': 3 }));
    svg.appendChild(svgEl('text', { x: 242, y: 31, 'text-anchor': 'middle', fill: 'var(--accent)', 'font-size': 11, 'font-family': 'var(--font-mono)', text: `${res.linkLengthMeters} m fiber` }));
    svg.appendChild(svgEl('line', { x1: 465, y1: 40, x2: 570, y2: 40, stroke: 'var(--accent)', 'stroke-width': 3 }));
    svg.appendChild(svgEl('text', { x: 517, y: 31, 'text-anchor': 'middle', fill: 'var(--accent)', 'font-size': 11, 'font-family': 'var(--font-mono)', text: `${res.linkLengthMeters} m fiber` }));

    // Middle: True proportional latency bar
    const barW = 720;
    const serFrac = res.totalSerializationSec / res.totalSec;
    const serW = Math.max(8, barW * serFrac);
    const propW = Math.max(4, barW - serW);

    svg.appendChild(
      svgEl('text', {
        x: 20,
        y: 94,
        fill: 'var(--ink-muted)',
        'font-size': 12,
        'font-family': 'var(--font-mono)',
        text: `Latency Budget (to scale): Serialization dominates Propagation by ${fmtNumber(res.dominanceRatio, 0)}×${state.variantSeed ? `, Variant #${state.variantSeed}` : ''}`
      })
    );

    if (res.serializationHops === 2) {
      const half = serW / 2;
      svg.appendChild(svgEl('rect', { x: 20, y: 104, width: half - 1, height: 42, rx: 4, fill: 'var(--accent)' }));
      svg.appendChild(svgEl('text', { x: 20 + half / 2, y: 129, 'text-anchor': 'middle', fill: 'var(--accent-ink)', 'font-size': 11.5, 'font-weight': 700, text: `Hop 1 Ser: ${fmtDurationSec(res.singleSerializationSec)}` }));
      svg.appendChild(svgEl('rect', { x: 20 + half + 1, y: 104, width: half - 1, height: 42, rx: 4, fill: 'var(--teal)' }));
      svg.appendChild(svgEl('text', { x: 20 + half + half / 2, y: 129, 'text-anchor': 'middle', fill: 'var(--accent-ink)', 'font-size': 11.5, 'font-weight': 700, text: `Hop 2 Ser (ToR→B): ${fmtDurationSec(res.singleSerializationSec)}` }));
    } else {
      svg.appendChild(svgEl('rect', { x: 20, y: 104, width: serW, height: 42, rx: 4, fill: 'var(--accent)' }));
      svg.appendChild(svgEl('text', { x: 20 + serW / 2, y: 129, 'text-anchor': 'middle', fill: 'var(--accent-ink)', 'font-size': 12, 'font-weight': 700, text: `Single Serialization: ${fmtDurationSec(res.totalSerializationSec)}` }));
    }

    svg.appendChild(svgEl('rect', { x: 20 + serW, y: 104, width: propW, height: 42, rx: 3, fill: 'var(--amber)' }));

    // Bottom callout for propagation sliver
    svg.appendChild(svgEl('rect', { x: 20, y: 162, width: 720, height: 38, rx: 6, fill: 'var(--surface-amber)', stroke: 'var(--amber)' }));
    svg.appendChild(
      svgEl('text', {
        x: 34,
        y: 185,
        fill: 'var(--ink)',
        'font-size': 12,
        'font-family': 'var(--font-mono)',
        text: `Optical Propagation (2 × ${res.linkLengthMeters} m = ${res.totalFiberMeters} m @ 2×10⁸ m/s): ${fmtDurationSec(res.propagationSec)}  (${fmtPercent(res.propagationSec / res.totalSec, 2)} of total)`
      })
    );

    svgHost.appendChild(svg);

    // Metrics
    clearNode(metricsHost);
    metricsHost.appendChild(createMetricBox('NIC Link Rate', fmtRateGbps(res.linkRateGbps), `${res.nicBusBits}b × ${res.nicClockMHz} MHz`));
    metricsHost.appendChild(createMetricBox('Serialization', fmtDurationSec(res.totalSerializationSec), `${res.serializationHops} × ${fmtDurationSec(res.singleSerializationSec)}`));
    metricsHost.appendChild(createMetricBox('Fiber Propagation', fmtDurationSec(res.propagationSec), `${res.totalFiberMeters} m @ 5 ns/m`, 'is-amber'));
    metricsHost.appendChild(createMetricBox('Minimum Total Time', fmtDurationSec(res.totalSec), `${res.payloadBits.toLocaleString()} bits`, 'is-primary'));

    // Working
    clearNode(workingHost);
    const unitTag = res.byteUnit === 'binary' ? 'KiB (1024 B)' : 'KB (1000 B)';
    workingHost.appendChild(
      createWorkingPanel(
        'Step-by-Step Arithmetic (Exam Working)',
        [
          `1. Link rate R = ${res.nicBusBits} bits × ${res.nicClockMHz} × 10⁶ Hz = ${fmtNumber(res.linkRateGbps, 2)} Gb/s (${res.wordsCount.toLocaleString()} words @ ${fmtNumber(res.clockPeriodNs, 2)} ns/word)`,
          `2. Payload bits L = ${res.payloadKB} ${unitTag} × 8 = ${res.payloadBits.toLocaleString()} bits`,
          `3. Single-link serialization T_ser = L / R = ${res.payloadBits.toLocaleString()} / (${res.linkRateGbps}×10⁹) = ${fmtDurationSec(res.singleSerializationSec)} → ×${res.serializationHops} (${res.switchMode}) = ${fmtDurationSec(res.totalSerializationSec)}`,
          `4. Optical propagation T_prop = (2 × ${res.linkLengthMeters} m) / (2.0 × 10⁸ m/s) = ${fmtDurationSec(res.propagationSec)}`,
          `5. Total minimum time T_min = ${fmtDurationSec(res.totalSerializationSec)} + ${fmtDurationSec(res.propagationSec)} = ${fmtDurationSec(res.totalSec)}`
        ],
        'Exam Insight: Always state your assumptions explicitly (10 KB = 80,000 b vs 10 KiB = 81,920 b; Store-and-Forward 2-hop vs Cut-Through 1-hop; 2 fiber links = 6 m). Serialization dominates intra-rack latency by >250×!'
      )
    );
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 2: Tutorial Q2' }),
      el('h3', { class: 'lab-title', text: 'Intra-Rack Transfer Latency Budget' })
    ]),
    el('div', { class: 'lab-actions' }, [
      el('button', { type: 'button', class: 'btn', text: 'Practice Variant', onClick: applyVariant }),
      el('button', { type: 'button', class: 'btn', text: 'Reset Q2', onClick: applyReset })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [
    unitCtrl.element,
    switchCtrl.element,
    sizeCtrl.element,
    distCtrl.element,
    clockCtrl.element
  ]);

  container.appendChild(el('section', { class: 'lab-card', id: 'lab-latency-budget' }, [header, controls, svgHost, metricsHost, workingHost]));
  render();
}

/* ==========================================================================
   Lab 3 — 2/3-Tier Fat-Tree & Data Center Locality Explorer
   ========================================================================== */

function mountLab3FatTreeExplorer(container) {
  const state = {
    tiers: '3-tier',
    flow: 'intra-rack',
    packaging: 'rsa'
  };

  const svgHost = el('div', { class: 'svg-stage' });
  const metricsHost = el('div', { class: 'metrics-strip' });
  const detailHost = el('div');

  const tierCtrl = createSegmentedControl({
    label: 'Tree Hierarchy',
    value: '3-tier',
    options: [
      { label: '2-Tier (ToR + Agg)', value: '2-tier' },
      { label: '3-Tier (ToR + Agg + Core)', value: '3-tier' }
    ],
    onChange: (val) => {
      state.tiers = val;
      if (val === '2-tier' && state.flow === 'inter-pod') {
        state.flow = 'inter-rack';
        flowCtrl.setValue('inter-rack');
      }
      render();
    }
  });

  const flowCtrl = createSegmentedControl({
    label: 'Active Traffic Flow Path',
    value: 'intra-rack',
    options: [
      { label: 'Intra-Rack (1 hop)', value: 'intra-rack' },
      { label: 'Inter-Rack (3 hops)', value: 'inter-rack' },
      { label: 'Cross-Pod / Core (5 hops)', value: 'inter-pod' }
    ],
    onChange: (val) => {
      state.flow = val;
      if (val === 'inter-pod' && state.tiers === '2-tier') {
        state.tiers = '3-tier';
        tierCtrl.setValue('3-tier');
      }
      render();
    }
  });

  const packCtrl = createSegmentedControl({
    label: 'Physical Packaging Paradigm',
    value: 'rsa',
    options: [
      { label: 'Rack Scale Arch (RSA / OCP)', value: 'rsa' },
      { label: 'Container PODs', value: 'pod' }
    ],
    onChange: (val) => {
      state.packaging = val;
      render();
    }
  });

  function render() {
    clearNode(svgHost);
    const svg = svgEl('svg', { viewBox: '0 0 760 275', role: 'img', 'aria-label': '2-tier and 3-tier Fat-Tree data center topology with highlighted traffic flows' });

    const is3Tier = state.tiers === '3-tier';
    const showCorePath = state.flow === 'inter-pod' && is3Tier;
    const showInterRack = state.flow === 'inter-rack';
    const showIntraRack = state.flow === 'intra-rack';

    // Coordinates
    const cores = [
      { id: 'c1', x: 255, y: 20, label: 'Core 1 (100G+)' },
      { id: 'c2', x: 425, y: 20, label: 'Core 2 (100G+)' }
    ];
    const aggs = [
      { id: 'a1', x: 110, y: 92, label: 'Agg A1' },
      { id: 'a2', x: 250, y: 92, label: 'Agg A2' },
      { id: 'a3', x: 430, y: 92, label: 'Agg B1' },
      { id: 'a4', x: 570, y: 92, label: 'Agg B2' }
    ];
    const tors = [
      { id: 't1', x: 65, y: 168, label: 'ToR 1' },
      { id: 't2', x: 215, y: 168, label: 'ToR 2' },
      { id: 't3', x: 455, y: 168, label: 'ToR 3' },
      { id: 't4', x: 605, y: 168, label: 'ToR 4' }
    ];

    // Helper to draw link
    const drawLink = (x1, y1, x2, y2, active) => {
      svg.appendChild(
        svgEl('line', {
          x1,
          y1,
          x2,
          y2,
          stroke: active ? 'var(--accent)' : 'var(--border-strong)',
          'stroke-width': active ? 3.5 : 1.4,
          opacity: active ? 1 : 0.65
        })
      );
    };

    // Core <-> Agg links
    if (is3Tier) {
      cores.forEach((c) => {
        aggs.forEach((a) => {
          const active = showCorePath && c.id === 'c1' && (a.id === 'a1' || a.id === 'a3');
          drawLink(c.x + 55, c.y + 32, a.x + 42, a.y, active);
        });
      });
    }

    // Agg <-> ToR links (Pod A: a1,a2 <-> t1,t2; Pod B: a3,a4 <-> t3,t4)
    const podLinks = [
      [aggs[0], tors[0]], [aggs[0], tors[1]], [aggs[1], tors[0]], [aggs[1], tors[1]],
      [aggs[2], tors[2]], [aggs[2], tors[3]], [aggs[3], tors[2]], [aggs[3], tors[3]]
    ];
    podLinks.forEach(([a, t]) => {
      const active =
        (showInterRack && a.id === 'a1' && (t.id === 't1' || t.id === 't2')) ||
        (showCorePath && ((a.id === 'a1' && t.id === 't1') || (a.id === 'a3' && t.id === 't3')));
      drawLink(a.x + 42, a.y + 32, t.x + 42, t.y, active);
    });

    // Draw nodes
    const drawSwitch = (x, y, w, label, active, tierColor) => {
      svg.appendChild(
        svgEl('rect', {
          x,
          y,
          width: w,
          height: 32,
          rx: 6,
          fill: active ? tierColor : 'var(--surface)',
          stroke: active ? tierColor : 'var(--border-strong)',
          'stroke-width': 1.5
        })
      );
      svg.appendChild(
        svgEl('text', {
          x: x + w / 2,
          y: y + 20,
          'text-anchor': 'middle',
          fill: active ? 'var(--accent-ink)' : 'var(--ink)',
          'font-size': 11.5,
          'font-weight': 700,
          text: label
        })
      );
    };

    if (is3Tier) {
      cores.forEach((c) => drawSwitch(c.x, c.y, 110, c.label, showCorePath && c.id === 'c1', 'var(--amber)'));
    } else {
      svg.appendChild(svgEl('text', { x: 380, y: 40, 'text-anchor': 'middle', fill: 'var(--ink-subtle)', 'font-size': 12, text: '2-Tier Mode: Core layer omitted (smaller DC, lower latency & power)' }));
    }

    aggs.forEach((a) => {
      const active = (showInterRack && a.id === 'a1') || (showCorePath && (a.id === 'a1' || a.id === 'a3'));
      drawSwitch(a.x, a.y, 84, a.label, active, 'var(--accent)');
    });

    tors.forEach((t) => {
      const active =
        (showIntraRack && t.id === 't1') ||
        (showInterRack && (t.id === 't1' || t.id === 't2')) ||
        (showCorePath && (t.id === 't1' || t.id === 't3'));
      drawSwitch(t.x, t.y, 84, t.label, active, 'var(--teal)');

      // Server blades under each ToR
      const rackActiveA = t.id === 't1';
      const rackActiveB = (showIntraRack && t.id === 't1') || (showInterRack && t.id === 't2') || (showCorePath && t.id === 't3');
      svg.appendChild(svgEl('line', { x1: t.x + 24, y1: t.y + 32, x2: t.x + 24, y2: 222, stroke: rackActiveA ? 'var(--accent)' : 'var(--border-strong)', 'stroke-width': rackActiveA ? 3 : 1.5 }));
      svg.appendChild(svgEl('line', { x1: t.x + 60, y1: t.y + 32, x2: t.x + 60, y2: 222, stroke: rackActiveB ? 'var(--accent)' : 'var(--border-strong)', 'stroke-width': rackActiveB ? 3 : 1.5 }));
      svg.appendChild(svgEl('rect', { x: t.x - 10, y: 222, width: 104, height: 34, rx: 6, fill: rackActiveA || rackActiveB ? 'var(--surface-tint)' : 'var(--surface-alt)', stroke: rackActiveA || rackActiveB ? 'var(--accent)' : 'var(--border)' }));
      svg.appendChild(svgEl('text', { x: t.x + 42, y: 243, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11, 'font-weight': 600, text: '≤48 Blade Servers' }));
    });

    svgHost.appendChild(svg);

    // Metrics
    const flowMeta = {
      'intra-rack': {
        hops: '1 switch (ToR)',
        oe: '2 optical links (4 transceivers)',
        share: 'Up to 80% in Cloud DCs',
        bottleneck: 'Low latency; no oversubscription penalty'
      },
      'inter-rack': {
        hops: '3 switches (ToR → Agg → ToR)',
        oe: '4 optical links (8 transceivers)',
        share: 'East-West Pod traffic',
        bottleneck: 'ToR uplink oversubscription & Agg queuing'
      },
      'inter-pod': {
        hops: '5 switches (ToR → Agg → Core → Agg → ToR)',
        oe: '6 optical links (12 transceivers)',
        share: 'Cross-Pod East-West',
        bottleneck: 'High O-E/E-O power, Core cost & tail latency'
      }
    }[state.flow];

    clearNode(metricsHost);
    metricsHost.appendChild(createMetricBox('Switch Hops', flowMeta.hops, state.tiers.toUpperCase()));
    metricsHost.appendChild(createMetricBox('O-E / E-O Conversions', flowMeta.oe, 'Power & latency tax'));
    metricsHost.appendChild(createMetricBox('Traffic Locality', flowMeta.share, '10–40% campus vs ≤80% cloud', 'is-primary'));
    metricsHost.appendChild(createMetricBox('Primary Bottleneck', flowMeta.bottleneck, 'Exam trade-off', 'is-amber'));

    clearNode(detailHost);
    const packText =
      state.packaging === 'rsa'
        ? 'Rack Scale Architecture (Intel RSA / Facebook OCP 21" rack): Basic building block is the rack itself. Shared cooling (no per-server fans), shared DC power, modular CPU sleds, pooled SSD/HDD storage (upgrade CPU without rebuilding drives), reduced cabling via backplane network aggregation.'
        : 'Container PODs: Pros — pre-built, repaired on site or swapped out by container truck. Cons — single-vendor lock-in prevents optimization; single rack failure forces replacing multiple operational racks in the POD.';
    detailHost.appendChild(el('div', { class: 'callout-box', text: packText }));
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 3: Week 1 Architecture' }),
      el('h3', { class: 'lab-title', text: '2/3-Tier Fat-Tree & Traffic Locality Explorer' })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [tierCtrl.element, flowCtrl.element, packCtrl.element]);
  container.appendChild(el('section', { class: 'lab-card', id: 'lab-fat-tree' }, [header, controls, svgHost, metricsHost, detailHost]));
  render();
}

/* ==========================================================================
   Week 1 Exported Module (Content-as-Data Contract)
   ========================================================================== */

export const week1 = {
  id: 'w1',
  number: 1,
  shortLabel: 'W1',
  ready: true,
  title: 'Data Centre Architecture, Traffic & InfiniBand',
  subtitle: '2/3-tier Fat-Tree networks, PODs vs. Rack Scale Architecture, Elephant/Mice traffic, and the InfiniBand RDMA protocol stack (Slides 1–48, Tutorial Q1 & Q2).',

  summaryBlocks: [
    {
      heading: '1. Data Centre Architecture & Packaging',
      bullets: [
        'Typical DCN: 2-tier or 3-tier Fat-Tree — up to 48 blade servers per rack connected to a Top-of-Rack (ToR) switch (10/40/100 Gbps), then Aggregate switches, then Core switches (100 Gbps+).',
        '3-Tier Pros: scalable, redundant paths, commodity switches. Cons: high power consumption (many O-E/E-O conversions), oversubscription at higher tiers, queuing latency.',
        'PODs vs. Rack Scale Architecture (RSA / OCP 21"): RSA makes the rack the unit of scale with shared cooling/DC power, modular CPU sleds, and pooled tiered storage (no single-vendor container lock-in).',
        'Virtualized DCs: multi-tenant isolation via VMs, tunneling protocols (virtual networks over one physical fabric), and storage virtualization.'
      ]
    },
    {
      heading: '2. Network Traffic & Switching History',
      bullets: [
        'Traffic locality: Intra-rack traffic is 10–40% in campus/enterprise DCs, but up to 80% in cloud/MapReduce DCs.',
        'Elephant vs. Mice flows: >80% of flows are short "mice" (<10 KB, latency-sensitive), while <10% of flows are long "elephants" carrying >80% of total bytes (bandwidth-hungry).',
        'Packet sizes are bimodal: concentrated near ~200 B (control/ACKs) and ~1,400 B (bulk data).',
        'Circuit Switching (dedicated path, setup delay, predictable QoS, wasted idle capacity) vs. Packet Switching (statistical multiplexing, high utilization, variable queuing latency/loss).'
      ]
    },
    {
      heading: '3. InfiniBand (IB) Protocol Stack — High-Yield Facts',
      bullets: [
        'Switch-based, high-bandwidth, low-latency HPC/DC interconnect (IBTA, 1999) supporting RDMA (Remote Direct Memory Access) with kernel bypass and zero-copy DMA.',
        'Physical Layer: 1×/4×/12× lanes. SDR (2.5 Gb/s/lane), DDR (5), QDR (10) use 8b/10b encoding (80% data efficiency); FDR (14.0625) & EDR (25) use 64b/66b (~97%).',
        'Addressing: 16-bit LID (Local Identifier, assigned by Subnet Manager for L2 switching: Unicast 0x0001–0xBFFF, Multicast 0xC001–0xFFFE, Reserved 0x0000, Permissive 0xFFFF); 64-bit factory GUID + 64-bit subnet prefix = 128-bit GID (L3 GRH).',
        'Link Layer: Up to 15 data Virtual Lanes (VL0–VL14) + VL15 management (VL0 & VL15 mandatory). Credit-based link-level flow control prevents buffer-overflow packet drops.',
        'Integrity & Transport: 16-bit VCRC (hop-by-hop, recalculated every switch) + 32-bit ICRC (end-to-end invariant). Transport endpoints are Queue Pairs (Send + Receive Queue) with 15-bit Partition Keys (PKEY) and centralized Subnet Manager (SM).'
      ]
    }
  ],

  citedFacts: [
    { label: 'IB Packet Overhead', value: '26 B (same) / 66 B (cross)', note: 'LRH 8 + [GRH 40] + BTH 12 + ICRC 4 + VCRC 2 (Slides 28–29, 36, 45)' },
    { label: 'Max IB Payload (MTU)', value: '4,096 Bytes', note: 'Supported MTUs: 256, 512, 1024, 2048, 4096 B (Slides 17, 34)' },
    { label: 'Virtual Lanes (QoS)', value: '15 Data + VL15 Mgmt', note: 'VL0–VL14 data, VL15 management; VL0 & VL15 mandatory (Slide 35)' },
    { label: 'LID Address Space', value: '16-bit (L2 Local)', note: 'Unicast 0x0001–0xBFFF, Multicast 0xC001–0xFFFE (Slide 38)' },
    { label: 'CRCs (Integrity)', value: 'VCRC 16b, ICRC 32b', note: 'VCRC hop-by-hop (0x100B), ICRC end-to-end (0x04C11DB7) (Slide 45)' },
    { label: 'Optical Fiber Speed', value: '2.0 × 10⁸ m/s', note: 'Propagation delay = 5 ns/m (n ≈ 1.5); 2 links × 3 m = 30 ns' }
  ],

  staticDiagrams: [
    {
      title: 'RDMA Kernel Bypass vs. Traditional TCP/IP (Slide 23)',
      caption: 'IB offloads transport to the Host Channel Adapter (HCA), eliminating OS kernel copies and CPU interrupts.',
      buildSvg: buildRdmaBypassSvg
    },
    {
      title: 'IB Credit-Based Flow Control & Virtual Lanes (Slides 35–36)',
      caption: 'Lossless link-level flow control: sender tracks receiver buffer credits per VL and pauses at 0.',
      buildSvg: buildIbCreditFlowSvg
    }
  ],

  labs: [mountLab1IbGoodput, mountLab2LatencyBudget, mountLab3FatTreeExplorer],

  tutorials: [
    {
      code: 'Tutorial W1–W3: Q1',
      title: 'InfiniBand 10 Gb/s HCA Maximum Goodput (Same vs. Cross-Subnet)',
      prompt: 'What is the highest achievable goodput of an InfiniBand host channel adapter operating at 10 Gb/s and communicating information within the same subnet? Is the goodput the same when sending information across multiple subnets?',
      steps: [
        '1. Identify link profile: 10 Gb/s IB HCA = 4× SDR (4 × 2.5 Gb/s signalling rate) using 8b/10b line encoding.',
        '2. Apply 8b/10b encoding efficiency: Raw data rate = 10 Gb/s × (8 / 10) = 8.0 Gb/s.',
        '3. Maximize payload to maximize goodput: Max IB MTU = 4,096 B.',
        '4. Same-subnet overhead: LRH (8 B) + BTH (12 B) + ICRC (4 B) + VCRC (2 B) = 26 B → Total = 4,122 B.',
        '5. Same-subnet goodput = 8.0 Gb/s × (4,096 / 4,122) = 7.9495 Gb/s ≈ 7.95 Gb/s.',
        '6. Cross-subnet: No, goodput drops because a 40 B Global Routing Header (GRH) is added → Overhead = 66 B, Total = 4,162 B.',
        '7. Cross-subnet goodput = 8.0 Gb/s × (4,096 / 4,162) = 7.8731 Gb/s ≈ 7.87 Gb/s.'
      ],
      trapWarning: 'Common mistake: multiplying 4096/4122 by 10 Gb/s instead of 8 Gb/s (forgetting 8b/10b), or omitting the 6 B of CRCs (ICRC 4 B + VCRC 2 B).'
    },
    {
      code: 'Tutorial W1–W3: Q2',
      title: 'Minimum Time to Transfer 10 KB Between Two Servers in Same Rack',
      prompt: 'What is the minimum time required to transfer 10 KB of data between two servers in the same rack via a single ToR Ethernet switch, using 3 m optical fiber links and 64-bit NICs operating at 156.25 MHz?',
      steps: [
        '1. Calculate NIC / link bitrate: R = 64 bits × 156.25 MHz = 10,000 Mb/s = 10 Gb/s.',
        '2. Convert payload to bits (state assumption): 10 KB = 10 × 1,000 × 8 = 80,000 bits (or 81,920 bits if 10 KiB = 10 × 1,024 B).',
        '3. Single-link serialization time: T_ser = 80,000 bits / 10¹⁰ b/s = 8.0 µs (8,000 ns).',
        '4. Store-and-Forward ToR switch serializes twice (Server A → ToR, then ToR → Server B): T_ser_total = 2 × 8.0 µs = 16.0 µs (note: 8.0 µs if ideal cut-through).',
        '5. Optical propagation across TWO 3 m fiber links (6 m total) at v = 2.0 × 10⁸ m/s: T_prop = 6 m / (2×10⁸ m/s) = 30 ns = 0.030 µs.',
        '6. Total minimum time = 16.0 µs + 0.030 µs = 16.03 µs (or 8.03 µs cut-through; 16.414 µs for 10 KiB S&F).'
      ],
      trapWarning: 'Remember there are TWO 3 m links (6 m total = 30 ns), and explicitly state whether you assume Store-and-Forward (2× serialization) and decimal KB (10³).'
    }
  ],

  cards: [
    /* --- Blank-Page Draw Recall Cards (1 focused diagram each) --- */
    {
      id: 'w1.draw.ib-packet.01',
      image: './images/cards/w1-ib-packet.webp',
      imageAlt: 'InfiniBand data packet structure showing LRH (8 B), optional GRH (40 B), BTH (12 B), Payload (up to 4096 B), ICRC (4 B), and VCRC (2 B).',
      weekId: 'w1',
      type: 'blank-page',
      tag: 'Blank-Page Draw: Q1',
      prompt: 'Draw the InfiniBand data packet field order from left to right (including the optional cross-subnet header).',
      rubric: [
        'LRH → [GRH if cross-subnet] → BTH → Payload → ICRC → VCRC',
        'GRH sits between LRH (L2) and BTH (L4) for cross-subnet routing only',
        'ICRC comes before VCRC at the packet trailer'
      ]
    },
    {
      id: 'w1.fact.ib-bytes.01',
      weekId: 'w1',
      type: 'qa',
      tag: 'Packet Sizes: Q1',
      prompt: 'What are the exact byte sizes of LRH, BTH, ICRC, and VCRC in a same-subnet InfiniBand packet (and total overhead)?',
      answer: 'LRH = 8 B, BTH = 12 B, ICRC = 4 B, VCRC = 2 B → Total same-subnet overhead = 26 B (with max MTU 4,096 B → 4,122 B total).'
    },
    {
      id: 'w1.fact.ib-grh.01',
      weekId: 'w1',
      type: 'qa',
      tag: 'Packet Sizes: Q1',
      prompt: 'What extra header is added for cross-subnet InfiniBand packets, how big is it, and what is the new total overhead?',
      answer: 'GRH (Global Routing Header, L3 IPv6-like GID) = 40 B. Total cross-subnet overhead = 26 + 40 = 66 B (4,162 B total with 4,096 B MTU).'
    },
    {
      id: 'w1.fact.ib-goodput.01',
      weekId: 'w1',
      type: 'qa',
      tag: 'Formula: Q1',
      prompt: 'Write the InfiniBand goodput formula and give the 4× SDR (10 Gb/s, 8b/10b) same-subnet result for 4,096 B MTU.',
      answer: 'Goodput = Raw Signalling Rate × Encoding Efficiency × (Payload / Total Packet Bytes). For 4× SDR: 10 × (8/10) × (4096 / 4122) = 8 × 0.9937 ≈ 7.95 Gb/s.'
    },
    {
      id: 'w1.draw.rdma.01',
      weekId: 'w1',
      type: 'blank-page',
      tag: 'Blank-Page Draw: Slide 23',
      prompt: 'Sketch the Traditional TCP/IP vs. InfiniBand RDMA data path from User App Memory to the Wire.',
      buildSvg: buildRdmaBypassSvg,
      rubric: [
        'TCP/IP: User Buffer → OS Kernel TCP/IP stack (CPU copies & interrupts) → NIC',
        'RDMA: User App Memory ↔ Queue Pair (SQ/RQ) → Direct DMA via HCA (kernel bypass)',
        'Key benefit: zero-copy, ultra-low latency, minimal CPU overhead'
      ]
    },
    {
      id: 'w1.draw.credit-flow.01',
      weekId: 'w1',
      type: 'blank-page',
      tag: 'Blank-Page Draw: Slides 35–36',
      prompt: 'Draw InfiniBand link-level credit-based flow control between a Sender and Receiver port.',
      buildSvg: buildIbCreditFlowSvg,
      rubric: [
        'Per-VL receive buffers on Receiver',
        'Forward arrow: data packets consume sender credits for that VL',
        'Return arrow: receiver advertises free buffer space via flow-control packets'
      ]
    },
    {
      id: 'w1.fact.credit-lossless.01',
      weekId: 'w1',
      type: 'qa',
      tag: 'Flow Control: Slide 36',
      prompt: 'How does InfiniBand credit-based flow control prevent buffer-overflow packet drops?',
      answer: 'A sender can only transmit when it holds enough receiver buffer credits for that Virtual Lane; if credits reach 0, it pauses until the receiver advertises freed buffer space (lossless link).'
    },

    /* --- Seeded Calculation Variant Cards --- */
    {
      id: 'w1.calc.q1-variant.01',
      weekId: 'w1',
      type: 'calc-variant',
      tag: 'Calc Variant: Q1',
      generator: (seed) => {
        const v = generateQ1Variant(seed);
        const r = v.result;
        return {
          prompt: `InfiniBand ${v.profile.label} (${r.encodingKey}), ${r.payloadBytes} B payload, ${r.crossSubnet ? 'cross-subnet' : 'same-subnet'}. Calculate max goodput (Gb/s).`,
          steps: [
            `Raw data rate = ${r.signallingRateGbps} Gb/s × (${r.encodingKey === '8b/10b' ? '8/10' : '64/66'}) = ${fmtNumber(r.effectiveDataRateGbps, 3)} Gb/s`,
            `Overhead = ${r.crossSubnet ? '8 + 40 + 12 + 4 + 2 = 66 B' : '8 + 12 + 4 + 2 = 26 B'} → Total = ${r.totalBytes} B`,
            `Goodput = ${fmtNumber(r.effectiveDataRateGbps, 3)} × (${r.payloadBytes} / ${r.totalBytes}) = ${fmtRateGbps(r.goodputGbps)}`
          ]
        };
      }
    },
    {
      id: 'w1.calc.q2-variant.01',
      weekId: 'w1',
      type: 'calc-variant',
      tag: 'Calc Variant: Q2',
      generator: (seed) => {
        const v = generateQ2Variant(seed);
        const r = v.result;
        return {
          prompt: `Min transfer time for ${r.payloadKB} KB (decimal) intra-rack via ${r.switchMode} ToR, ${r.linkLengthMeters} m fiber (v = 2×10⁸ m/s), 64-bit NIC @ ${r.nicClockMHz} MHz?`,
          steps: [
            `Link rate R = 64 × ${r.nicClockMHz} MHz = ${fmtRateGbps(r.linkRateGbps)}`,
            `Payload bits L = ${r.payloadKB} × 1000 × 8 = ${r.payloadBits.toLocaleString()} bits`,
            `Serialization (${r.serializationHops} hop${r.serializationHops > 1 ? 's' : ''}) = ${r.serializationHops} × ${fmtDurationSec(r.singleSerializationSec)} = ${fmtDurationSec(r.totalSerializationSec)}`,
            `Propagation (2 × ${r.linkLengthMeters} m = ${r.totalFiberMeters} m) = ${fmtDurationSec(r.propagationSec)}`,
            `Total minimum time = ${fmtDurationSec(r.totalSec)}`
          ]
        };
      }
    },

    /* --- Focused Compare Cards --- */
    {
      id: 'w1.cmp.pod-rsa.01',
      weekId: 'w1',
      type: 'compare',
      tag: 'Compare: Slides 4–5',
      prompt: 'Compare Container PODs vs. Rack Scale Architecture (RSA / OCP 21").',
      headers: ['Dimension', 'Container PODs', 'Rack Scale (RSA / OCP)'],
      rows: [
        ['Unit of Scale', 'Multi-rack container swapped by truck', 'Preconfigured 21" rack (3-wide sleds)'],
        ['Vendor Flexibility', 'Single-vendor lock-in', 'Open standard (OCP), multi-vendor'],
        ['Failure Radius', 'One rack fault can impact whole POD', 'Isolated modular sled/drive swap']
      ]
    },
    {
      id: 'w1.cmp.circuit-packet.01',
      weekId: 'w1',
      type: 'compare',
      tag: 'Compare: Slides 14–15',
      prompt: 'Compare Circuit Switching vs. Packet Switching in data centre networks.',
      headers: ['Property', 'Circuit Switching', 'Packet Switching'],
      rows: [
        ['Path Setup', 'Dedicated path before transfer', 'No setup; routed hop-by-hop'],
        ['Efficiency', 'Wastes idle bandwidth on bursts', 'High via statistical multiplexing'],
        ['Best Fit', 'Long Elephant flows / optical circuits', 'Short bursty Mice flows']
      ]
    },
    {
      id: 'w1.cmp.encoding.01',
      weekId: 'w1',
      type: 'compare',
      tag: 'Compare: Slide 30',
      prompt: 'Compare 8b/10b vs. 64b/66b line encoding in InfiniBand.',
      headers: ['Metric', '8b/10b', '64b/66b'],
      rows: [
        ['IB Generations', 'SDR, DDR, QDR', 'FDR, EDR'],
        ['Overhead', '20% (2 bits per 8 data bits)', '3.03% (2 sync bits per 64 data bits)'],
        ['Efficiency', '80.0% (8/10)', '96.97% (64/66)']
      ]
    },
    {
      id: 'w1.cmp.lid-guid.01',
      weekId: 'w1',
      type: 'compare',
      tag: 'Compare: Slides 38–40',
      prompt: 'Compare InfiniBand LID, GUID, and GID bit widths and scopes.',
      headers: ['ID', 'Size & Scope', 'How Assigned'],
      rows: [
        ['LID', '16-bit, Intra-subnet (L2 LRH)', 'Dynamic by Subnet Manager'],
        ['GUID', '64-bit, Global hardware ID', 'Factory-burned (like MAC)'],
        ['GID', '128-bit, Cross-subnet (L3 GRH)', '64-bit Subnet Prefix + 64-bit GUID']
      ]
    },
    {
      id: 'w1.cmp.vcrc-icrc.01',
      weekId: 'w1',
      type: 'compare',
      tag: 'Compare: Slides 36 & 45',
      prompt: 'Compare VCRC vs. ICRC in InfiniBand.',
      headers: ['Check', 'Size & Scope', 'Purpose'],
      rows: [
        ['VCRC', '16-bit (2 B), Hop-by-hop', 'Covers ALL fields (incl. VL/hop limit); recalculated at every switch'],
        ['ICRC', '32-bit (4 B), End-to-end', 'Covers invariant fields HCA-to-HCA; catches internal switch corruption']
      ]
    },

    /* --- Atomic Protocol Fact Cards (1 fact per card) --- */
    {
      id: 'w1.fact.vls.01',
      weekId: 'w1',
      type: 'qa',
      tag: 'Virtual Lanes: Slide 35',
      prompt: 'How many Virtual Lanes (VLs) does InfiniBand define, and how are they split between data and management?',
      answer: '16 total: 15 Data VLs (VL0–VL14) for QoS & deadlock avoidance, plus 1 Management VL (VL15).'
    },
    {
      id: 'w1.fact.vls.02',
      weekId: 'w1',
      type: 'qa',
      tag: 'Virtual Lanes: Slide 35',
      prompt: 'Which two InfiniBand Virtual Lanes are mandatory on every port?',
      answer: 'VL0 (default data lane) and VL15 (subnet management packets).'
    },
    {
      id: 'w1.fact.lid-ranges.01',
      weekId: 'w1',
      type: 'qa',
      tag: 'Addressing: Slide 38',
      prompt: 'What are the Unicast and Multicast 16-bit InfiniBand LID hex ranges?',
      answer: 'Unicast: 0x0001–0xBFFF, Multicast: 0xC001–0xFFFE.'
    },
    {
      id: 'w1.fact.lid-ranges.02',
      weekId: 'w1',
      type: 'qa',
      tag: 'Addressing: Slide 38',
      prompt: 'What are the Reserved and Permissive InfiniBand LID values?',
      answer: 'Reserved: 0x0000, Permissive (uninitialized ports / Subnet Management Packets): 0xFFFF.'
    },
    {
      id: 'w1.fact.qp-sm.01',
      weekId: 'w1',
      type: 'qa',
      tag: 'Transport: Slide 42',
      prompt: 'What is an InfiniBand Queue Pair (QP)?',
      answer: 'A Send Queue + Receive Queue pair that serves as the asynchronous transport endpoint enabling kernel-bypass RDMA.'
    },
    {
      id: 'w1.fact.pkey.01',
      weekId: 'w1',
      type: 'qa',
      tag: 'Isolation: Slide 44',
      prompt: 'What is the role and bit width of an InfiniBand Partition Key (PKEY)?',
      answer: 'A 15-bit key that isolates logical partitions/tenants sharing the same physical InfiniBand fabric (analogous to VLANs).'
    },
    {
      id: 'w1.fact.sm.01',
      weekId: 'w1',
      type: 'qa',
      tag: 'Control Plane: Slide 46',
      prompt: 'What are the main responsibilities of the InfiniBand Subnet Manager (SM)?',
      answer: 'Discovers fabric topology, assigns 16-bit LIDs, programs switch forwarding tables, and configures PKEY partitions.'
    },
    {
      id: 'w1.fact.traffic.01',
      weekId: 'w1',
      type: 'qa',
      tag: 'DC Traffic: Slides 9–11',
      prompt: 'What is the Elephant-vs-Mice flow split in cloud data centres?',
      answer: '>80% of flows are short latency-sensitive Mice (<10 KB), while <10% are long Elephant flows carrying >80% of total bytes.'
    },
    {
      id: 'w1.fact.traffic.02',
      weekId: 'w1',
      type: 'qa',
      tag: 'DC Traffic: Slides 12–13',
      prompt: 'What is the typical packet-size distribution and intra-rack locality in cloud data centres?',
      answer: 'Packet sizes are bimodal (~200 B and ~1,400 B). Intra-rack locality is 10–40% in campus DCs vs. up to 80% in cloud DCs.'
    },
    {
      id: 'w1.fact.q2-sf-vs-ct.01',
      weekId: 'w1',
      type: 'qa',
      tag: 'Transfer Time: Q2',
      prompt: 'How many serialization delays (L / R) occur across a single ToR switch under Store-and-Forward vs. Cut-Through?',
      answer: 'Store-and-Forward: 2 serialization delays (server → ToR, then ToR → server). Cut-Through: 1 serialization delay (ToR forwards as soon as header arrives).'
    }
  ]
};
