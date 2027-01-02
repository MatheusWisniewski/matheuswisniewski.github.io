import {
  calcOnChipWireResistance,
  calcLvdsPower,
  generateW3Variant,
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
   Lab 1 — Electrical Interconnect Limits: On-Chip Wire (Q5) & LVDS Power (Q6)
   ========================================================================== */

function mountLab1ElectricalLimits(container) {
  const state = {
    mode: 'wire', // 'wire' (Q5) | 'lvds' (Q6)
    layerId: 'M8',
    lengthCm: 4,
    resistivityOhmM: 1.68e-8,
    swingMv: 350,
    z0Ohm: 50,
    halfPeakMode: false
  };

  const controlsHost = el('div', { class: 'controls-grid' });
  const svgHost = el('div', { class: 'svg-stage' });
  const metricsHost = el('div', { class: 'metrics-strip' });
  const workingHost = el('div');

  const modeCtrl = createSegmentedControl({
    label: 'Electrical Limit Calculator',
    value: 'wire',
    options: [
      { label: 'On-Chip Wire R (Tutorial Q5)', value: 'wire' },
      { label: 'PCB LVDS Power (Tutorial Q6)', value: 'lvds' }
    ],
    onChange: (val) => {
      state.mode = val;
      rebuildControls();
      render();
    }
  });

  function rebuildControls() {
    clearNode(controlsHost);
    controlsHost.appendChild(modeCtrl.element);

    if (state.mode === 'wire') {
      const layerCtrl = createSegmentedControl({
        label: 'Intel 45nm Metal Layer (Slide 14)',
        value: state.layerId,
        options: ['M8', 'M7', 'M6', 'M4', 'M1'].map((id) => ({ label: id, value: id })),
        onChange: (v) => {
          state.layerId = v;
          render();
        }
      });
      const lenCtrl = createRangeControl({
        label: 'Wire Length (L)',
        min: 1,
        max: 10,
        step: 1,
        value: state.lengthCm,
        formatValue: (v) => `${v} cm`,
        onInput: (v) => {
          state.lengthCm = v;
          render();
        }
      });
      const rhoCtrl = createSegmentedControl({
        label: 'Copper Resistivity (ρ)',
        value: state.resistivityOhmM,
        options: [
          { label: 'Bulk Cu (1.68×10⁻⁸)', value: 1.68e-8 },
          { label: 'Thin-Film Cu (2.20×10⁻⁸)', value: 2.2e-8 }
        ],
        onChange: (v) => {
          state.resistivityOhmM = v;
          render();
        }
      });
      controlsHost.appendChild(layerCtrl.element);
      controlsHost.appendChild(lenCtrl.element);
      controlsHost.appendChild(rhoCtrl.element);
    } else {
      const swingCtrl = createRangeControl({
        label: 'LVDS Swing Voltage (V_pp)',
        min: 150,
        max: 600,
        step: 25,
        value: state.swingMv,
        formatValue: (v) => `${v} mV`,
        onInput: (v) => {
          state.swingMv = v;
          render();
        }
      });
      const z0Ctrl = createSegmentedControl({
        label: 'Line Impedance Z₀ (R_diff = 2Z₀)',
        value: state.z0Ohm,
        options: [
          { label: 'Z₀ = 50 Ω (R_diff = 100 Ω)', value: 50 },
          { label: 'Z₀ = 60 Ω (R_diff = 120 Ω)', value: 60 }
        ],
        onChange: (v) => {
          state.z0Ohm = v;
          render();
        }
      });
      const interpCtrl = createSegmentedControl({
        label: 'Swing Convention',
        value: state.halfPeakMode,
        options: [
          { label: 'V_sw = V_pp', value: false },
          { label: 'V_sw = V_pp / 2', value: true }
        ],
        onChange: (v) => {
          state.halfPeakMode = v;
          render();
        }
      });
      controlsHost.appendChild(swingCtrl.element);
      controlsHost.appendChild(z0Ctrl.element);
      controlsHost.appendChild(interpCtrl.element);
    }
  }

  function render() {
    clearNode(svgHost);
    clearNode(metricsHost);
    clearNode(workingHost);

    if (state.mode === 'wire') {
      const res = calcOnChipWireResistance(state);
      const svg = svgEl('svg', { viewBox: '0 0 760 206', role: 'img', 'aria-label': `Intel 45nm ${res.layer.id} metal cross-section and resistance scale` });

      svg.appendChild(svgEl('rect', { x: 20, y: 18, width: 220, height: 170, rx: 8, fill: 'var(--surface)', stroke: 'var(--border-strong)' }));
      svg.appendChild(svgEl('text', { x: 130, y: 38, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12, 'font-weight': 700, text: `${res.layer.id} Cross-Section (0.13 px/nm)` }));
      const scale = 0.13;
      const boxW = Math.max(8, res.layer.wNm * scale);
      const boxH = Math.max(12, res.layer.tNm * scale);
      const bx = 130 - boxW / 2;
      const by = 110 - boxH / 2;
      svg.appendChild(svgEl('rect', { x: bx, y: by, width: boxW, height: boxH, rx: 2, fill: 'var(--amber)', stroke: 'var(--ink)', 'stroke-width': 1.5 }));
      svg.appendChild(svgEl('text', { x: 130, y: 176, 'text-anchor': 'middle', fill: 'var(--ink-muted)', 'font-size': 11, 'font-family': 'var(--font-mono)', text: `t=${res.layer.tNm}nm × w=${res.layer.wNm}nm` }));

      const compareIds = ['M8', 'M7', 'M6', 'M4', 'M1'];
      const rVals = compareIds.map((id) => ({ id, r: calcOnChipWireResistance({ ...state, layerId: id }).resistanceOhm }));
      const maxR = Math.max(...rVals.map((v) => v.r));

      svg.appendChild(svgEl('text', { x: 268, y: 32, fill: 'var(--ink-muted)', 'font-size': 12, 'font-family': 'var(--font-mono)', text: `${res.lengthCm} cm wire resistance by layer (log scale):` }));
      rVals.forEach((item, idx) => {
        const y = 46 + idx * 29;
        const active = item.id === res.layer.id;
        const w = Math.max(20, (Math.log10(item.r + 1) / Math.log10(maxR + 1)) * 310);
        svg.appendChild(svgEl('text', { x: 268, y: y + 16, fill: 'var(--ink)', 'font-size': 12, 'font-family': 'var(--font-mono)', 'font-weight': active ? 800 : 600, text: item.id }));
        svg.appendChild(svgEl('rect', { x: 305, y: y + 2, width: 310, height: 20, rx: 4, fill: 'var(--surface-alt)' }));
        svg.appendChild(svgEl('rect', { x: 305, y: y + 2, width: w, height: 20, rx: 4, fill: active ? 'var(--accent)' : 'var(--ink-subtle)' }));
        svg.appendChild(svgEl('text', { x: 625, y: y + 16, fill: 'var(--ink)', 'font-size': 11.5, 'font-family': 'var(--font-mono)', 'font-weight': 700, text: `${(item.r / 1000).toFixed(2)} kΩ` }));
      });
      svgHost.appendChild(svg);

      metricsHost.appendChild(createMetricBox('Layer Dimensions', `${res.layer.tNm} × ${res.layer.wNm} nm`, `Pitch = ${res.layer.pitchNm} nm`));
      metricsHost.appendChild(createMetricBox('Area (A = t × w)', `${res.areaM2.toExponential(2)} m²`, 'Cross-sectional area'));
      metricsHost.appendChild(createMetricBox('Low-Freq Resistance', `${(res.resistanceOhm / 1000).toFixed(2)} kΩ`, `${Math.round(res.resistanceOhm).toLocaleString()} Ω`, 'is-primary'));

      workingHost.appendChild(
        createWorkingPanel(
          'Step-by-Step Arithmetic (Tutorial Q5)',
          [
            `1. Intel 45nm ${res.layer.id} dimensions [Slide 14]: t = ${res.layer.tNm} nm, w = ${res.layer.wNm} nm → A = t × w = ${res.areaM2.toExponential(3)} m²`,
            `2. Wire length L = ${res.lengthCm} cm = ${res.lengthM} m; Copper ρ = ${res.resistivityOhmM.toExponential(2)} Ω×m (assumed; slides omit ρ)`,
            `3. R = ρ × L / A = (${res.resistivityOhmM.toExponential(2)} × ${res.lengthM}) / ${res.areaM2.toExponential(3)} = ${fmtNumber(res.resistanceOhm, 1)} Ω ≈ ${(res.resistanceOhm / 1000).toFixed(2)} kΩ`
          ],
          'Exam Insight: On-chip RC delay scales as L² (D = r_l × c_l × L² / 2, max bit rate = 1/D). Repeaters linearize delay (~0.1c) at +87% power; at high frequency Skin Effect δ = √(ρ/πfμ₀) raises R.'
        )
      );
    } else {
      const res = calcLvdsPower(state);
      const svg = svgEl('svg', { viewBox: '0 0 760 165', role: 'img', 'aria-label': 'LVDS chip-to-chip differential transmission line diagram' });

      svg.appendChild(svgEl('rect', { x: 24, y: 34, width: 175, height: 96, rx: 8, fill: 'var(--surface-tint)', stroke: 'var(--accent)', 'stroke-width': 1.5 }));
      svg.appendChild(svgEl('text', { x: 111, y: 74, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12.5, 'font-weight': 700, text: 'Processor (LVDS Tx)' }));
      svg.appendChild(svgEl('text', { x: 111, y: 96, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11.5, 'font-family': 'var(--font-mono)', text: `I_sw = ${(res.iSwAmps * 1000).toFixed(2)} mA` }));

      svg.appendChild(svgEl('line', { x1: 199, y1: 62, x2: 530, y2: 62, stroke: 'var(--accent)', 'stroke-width': 2.5 }));
      svg.appendChild(svgEl('line', { x1: 199, y1: 102, x2: 530, y2: 102, stroke: 'var(--teal)', 'stroke-width': 2.5 }));
      svg.appendChild(svgEl('text', { x: 364, y: 48, 'text-anchor': 'middle', fill: 'var(--ink-muted)', 'font-size': 11.5, 'font-family': 'var(--font-mono)', text: `5 cm PCB Differential Pair (Z₀ = ${res.z0Ohm} Ω each)` }));
      svg.appendChild(svgEl('text', { x: 364, y: 86, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11.5, 'font-weight': 700, text: 'Termination power is independent of length & activity' }));

      svg.appendChild(svgEl('rect', { x: 530, y: 34, width: 205, height: 96, rx: 8, fill: 'var(--surface-amber)', stroke: 'var(--amber)', 'stroke-width': 1.5 }));
      svg.appendChild(svgEl('text', { x: 632, y: 68, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12.5, 'font-weight': 700, text: 'Memory (LVDS Rx)' }));
      svg.appendChild(svgEl('text', { x: 632, y: 92, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11.5, 'font-family': 'var(--font-mono)', text: `R_diff = 2Z₀ = ${res.rDiffOhm} Ω` }));
      svg.appendChild(svgEl('text', { x: 632, y: 112, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11.5, 'font-family': 'var(--font-mono)', 'font-weight': 700, text: `P = ${res.powerMw.toFixed(3)} mW` }));

      svgHost.appendChild(svg);

      metricsHost.appendChild(createMetricBox('Diff. Termination', `${res.rDiffOhm} Ω`, `R_diff = 2 × Z₀ (${res.z0Ohm} Ω)`));
      metricsHost.appendChild(createMetricBox('Swing Current I_sw', `${(res.iSwAmps * 1000).toFixed(2)} mA`, `V_sw = ${(res.vSwVolts * 1000).toFixed(0)} mV`));
      metricsHost.appendChild(createMetricBox('LVDS Link Power', `${res.powerMw.toFixed(3)} mW`, 'Constant (activity-independent)', 'is-primary'));

      workingHost.appendChild(
        createWorkingPanel(
          'Step-by-Step Arithmetic (Tutorial Q6)',
          [
            `1. Matched differential termination [Slide 22]: R_diff = 2 × Z₀ = 2 × ${res.z0Ohm} Ω = ${res.rDiffOhm} Ω`,
            `2. Swing current: I_sw = V_sw / R_diff = ${res.vSwVolts.toFixed(3)} V / ${res.rDiffOhm} Ω = ${(res.iSwAmps * 1000).toFixed(2)} mA`,
            `3. Power: P = I_sw² × R_diff = V_sw² / R_diff = (${res.vSwVolts.toFixed(3)})² / ${res.rDiffOhm} = ${res.powerMw.toFixed(3)} mW`
          ],
          'Exam Trap: "5 cm" is a distractor for ideal matched LVDS power! Unlike on-chip CMOS capacitive power (P = α×f_b×C×V²), LVDS constant-current power depends only on V_sw and R_diff = 2Z₀.'
        )
      );
    }
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 1: Electrical Limits (Q5 & Q6)' }),
      el('h3', { class: 'lab-title', text: 'On-Chip Wire Resistance & PCB LVDS Power Lab' })
    ])
  ]);

  rebuildControls();
  container.appendChild(el('section', { class: 'lab-card', id: 'lab-electrical-limits' }, [header, controlsHost, svgHost, metricsHost, workingHost]));
  render();
}

/* ==========================================================================
   Lab 2 — OCS Research Papers Comparator (Jupiter Evolving vs PULSE vs Sirius)
   ========================================================================== */

const OCS_PAPERS = {
  jupiter: {
    name: 'Jupiter Evolving (Google, SIGCOMM 2022)',
    timescale: 'ms – minutes (topology / traffic engineering)',
    markerLabel: 'Jupiter MEMS (ms+)',
    logVal: 7.0,
    y: 72,
    color: 'var(--amber)',
    tech: '3D-MEMS Optical Circuit Switches (OCSes, data-rate agnostic) + centralized SDN',
    topology: 'Direct-connect mesh among aggregation blocks (replaces Clos spine layer)',
    control: 'Centralized SDN controller for traffic + topology engineering & incremental upgrades',
    gains: '5× capacity/speed, 30% lower CapEx, 41% lower power in live production',
    tradeoff: 'Slow MEMS reconfiguration (ms) — targets macro traffic shifts, not per-packet switching.'
  },
  pulse: {
    name: 'PULSE (UCL — Benjamin & Zervas, IEEE JLT 2020)',
    timescale: 'O(100 ps) reconfig, 20 ns timeslots (120 ns epoch)',
    markerLabel: 'PULSE (20 ns slots, 120 ns epoch)',
    logVal: 1.3,
    y: 94,
    color: 'var(--accent)',
    tech: 'Flat parallel passive coupler broadcast-and-select WDM/TDM with SOA-based tunable transceivers',
    topology: '4,096-node flat disjoint sub-networks (64 nodes/rack, 64 λs; Slide 53 PULSE 2.0 adds booster SOAs)',
    control: 'Distributed custom hardware schedulers (2.3 ns clock period, multi-iteration)',
    gains: 'Up to 93% throughput, 100% wavelength usage, 0.7–1.2 µs avg latency (0.4 µs median)',
    tradeoff: 'Requires custom fast transceivers, tight synchronization & hardware scheduler.'
  },
  sirius: {
    name: 'Sirius (Microsoft Research, SIGCOMM 2020)',
    timescale: '<912 ps laser tuning, 3.84 ns end-to-end guardband',
    markerLabel: 'Sirius (3.84 ns guardband)',
    logVal: 0.58,
    y: 52,
    color: 'var(--teal)',
    tech: 'Custom fast-tunable lasers (<912 ps) + passive diffraction gratings (AWGs) routing by wavelength',
    topology: 'Flat single-hop high-radix passive optical core connecting thousands of racks/servers',
    control: 'Scheduler-less static cyclic schedule + Valiant Load Balancing (VLB, no arbiter) + sub-ns phase-cached CDR & ns time sync',
    gains: '3.84 ns reconfiguration over 50 Gb/s channels; up to 74–77% lower power vs. electrical non-blocking Clos',
    tradeoff: 'VLB uses up to 2× network capacity; requires custom tunable lasers & sub-ns CDR/clock sync.'
  }
};

function mountLab2OcsPapers(container) {
  const state = { selected: 'jupiter' };
  const svgHost = el('div', { class: 'svg-stage' });
  const detailHost = el('div');

  const paperCtrl = createSegmentedControl({
    label: 'Inspect OCS Paper Architecture',
    value: 'jupiter',
    options: [
      { label: 'Jupiter Evolving (Google)', value: 'jupiter' },
      { label: 'PULSE (UCL)', value: 'pulse' },
      { label: 'Sirius (Microsoft)', value: 'sirius' }
    ],
    onChange: (val) => {
      state.selected = val;
      render();
    }
  });

  function render() {
    clearNode(svgHost);
    const svg = svgEl('svg', { viewBox: '0 0 760 175', role: 'img', 'aria-label': 'Logarithmic optical reconfiguration timescale comparison of Jupiter, PULSE, and Sirius' });

    svg.appendChild(svgEl('text', { x: 20, y: 22, fill: 'var(--ink-muted)', 'font-size': 12, 'font-family': 'var(--font-mono)', text: 'Optical Reconfiguration Timescale Spectrum (Log Scale: 1 ns → 100 ms)' }));

    const ticks = ['1 ns', '10 ns', '100 ns', '1 µs', '10 µs', '100 µs', '1 ms', '10 ms', '100 ms'];
    svg.appendChild(svgEl('line', { x1: 40, y1: 138, x2: 720, y2: 138, stroke: 'var(--ink-muted)', 'stroke-width': 2 }));
    ticks.forEach((lbl, idx) => {
      const x = 40 + (680 * idx) / 8;
      svg.appendChild(svgEl('line', { x1: x, y1: 132, x2: x, y2: 144, stroke: 'var(--ink-muted)', 'stroke-width': 1.5 }));
      svg.appendChild(svgEl('text', { x, y: 162, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11.5, 'font-family': 'var(--font-mono)', text: lbl }));
    });

    Object.entries(OCS_PAPERS).forEach(([id, m]) => {
      const x = 40 + (680 * m.logVal) / 8;
      const active = id === state.selected;
      svg.appendChild(svgEl('line', { x1: x, y1: m.y + 8, x2: x, y2: 136, stroke: m.color, 'stroke-width': active ? 3 : 1.75, 'stroke-dasharray': active ? null : '4 3' }));
      svg.appendChild(svgEl('circle', { cx: x, cy: 138, r: active ? 7 : 5, fill: m.color }));
      const anchor = m.logVal > 5 ? 'end' : 'start';
      const tx = m.logVal > 5 ? x - 10 : x + 10;
      svg.appendChild(svgEl('text', { x: tx, y: m.y + 8, 'text-anchor': anchor, fill: 'var(--ink)', 'font-size': active ? 13 : 11.5, 'font-weight': active ? 800 : 600, text: m.markerLabel }));
    });

    svgHost.appendChild(svg);

    const p = OCS_PAPERS[state.selected];
    clearNode(detailHost);
    detailHost.appendChild(
      createWorkingPanel(
        p.name,
        [
          `Reconfiguration Timescale: ${p.timescale}`,
          `Optical Switching Tech: ${p.tech}`,
          `Topology: ${p.topology}`,
          `Control & Scheduling: ${p.control}`,
          `Key Results: ${p.gains}`
        ],
        `Exam Trade-Off: ${p.tradeoff}`
      )
    );
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 2: OCS Research Papers' }),
      el('h3', { class: 'lab-title', text: 'Optical Circuit Switching Comparator: Jupiter vs. PULSE vs. Sirius' })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [paperCtrl.element]);
  container.appendChild(el('section', { class: 'lab-card', id: 'lab-ocs-papers' }, [header, controls, svgHost, detailHost]));
  render();
}

/* ==========================================================================
   Week 3 Exported Module
   ========================================================================== */

export const week3 = {
  id: 'w3',
  number: 3,
  shortLabel: 'W3',
  ready: true,
  title: 'Optical Interconnects & OCS Data Centre Papers',
  subtitle: 'Electrical RC & skin-effect limits, LVDS vs. CMOS vs. optical power, optical switching & lack of optical memory (Q5, Q6, Q8), plus Jupiter Evolving, PULSE & Sirius.',

  summaryBlocks: [
    {
      heading: '1. Why Electrical Interconnects Hit a Wall (Slides 2–29)',
      bullets: [
        'Power density & BGA pin limits (~6,000 pins max; over half are power/ground; 4 pins per differential bidirectional data lane).',
        'On-chip RC wires: Delay scales quadratically as D = r_l × c_l × L² / 2; CMOS buffers linearize delay (~0.1c) at +87% power cost. Dynamic power: P = α × f_b, C_wire, V_s².',
        'PCB Transmission Lines: High-frequency Skin Effect δ = √(ρ / (π×f×μ₀)) increases resistive loss with √f; LVDS power P = I_sw²×(2Z₀) = V_sw²/R_diff is independent of activity and length.',
        'Optical Interconnect Advantages: High bandwidth density via WDM (wavelengths), low attenuation over distance, lower power at high bit rates. Disadvantages: high cost/maturity, laser wall-plug efficiency (10–50%), and NO practical optical RAM.'
      ]
    },
    {
      heading: '2. Optical Switching & Coping Without Optical Memory (Slides 40–55)',
      bullets: [
        'Optical switches: 3D-MEMS (ms, low loss, high radix), Mach-Zehnder Interferometer (~1 dB/stage), Micro-ring resonator (~1.5 dB drop loss), SOA gates (ns, gain overcomes split loss but adds ASE noise), AWGs (passive wavelength routers).',
        'No optical RAM: Recirculating waveguide delay lines only give fixed discrete delays and cannot randomly buffer packets.',
        'Control & arbitration consequence (Tutorial Q8): Packets MUST be buffered electrically in FIFOs at the edge before E-O conversion; an electrical arbiter/scheduler resolves contention and configures optical paths before transmission (adding arbitration latency).'
      ]
    }
  ],

  citedFacts: [
    { label: 'Intel 45nm M8 (Q5)', value: '720×400 nm → 2.33 kΩ', note: 'L=4cm, ρ=1.68×10⁻⁸ Ω×m, A=2.88×10⁻¹³ m² (Slide 14)' },
    { label: 'LVDS Power (Q6)', value: 'V_sw² / (2Z₀) = 1.225 mW', note: '350 mV over 100 Ω diff. load; independent of 5 cm length (Slide 22)' },
    { label: 'On-Chip CMOS Power', value: 'P = α × f_b × C × V_s²', note: 'RC delay D = r_l × c_l × L² / 2 (Slides 15, 21)' },
    { label: 'Jupiter Evolving', value: 'MEMS OCS, ms, SDN', note: '5× capacity, −30% CapEx, −41% power; direct-connect blocks' },
    { label: 'PULSE (UCL)', value: 'O(100 ps), 10 ns slots', note: 'Passive coupler broadcast-and-select + 2.3 ns hardware scheduler' },
    { label: 'Sirius (MSR)', value: '3.84 ns, Tunable + AWG', note: '<912 ps tunable laser + passive diffraction gratings, 50 Gb/s' }
  ],

  labs: [mountLab1ElectricalLimits, mountLab2OcsPapers],

  tutorials: [
    {
      code: 'Tutorial W1–W3: Q5',
      title: 'Low-Frequency Resistance of a 4 cm Intel 45nm M8 Wire',
      prompt: 'Calculate the resistance at low frequencies of a 4 cm long wire using the M8 layer of the Intel 45nm process.',
      steps: [
        '1. From Slide 14 (Intel 45nm CMOS table): Layer M8 has thickness t = 720 nm and width w = 400 nm.',
        '2. Cross-sectional area A = t × w = (720 × 10⁻⁹ m) × (400 × 10⁻⁹ m) = 2.88 × 10⁻¹³ m².',
        '3. Copper resistivity ρ ≈ 1.68 × 10⁻⁸ Ω×m (bulk Cu at 20°C); length L = 4 cm = 0.04 m.',
        '4. Low-frequency resistance R = ρ×L / A = (1.68 × 10⁻⁸ × 0.04) / (2.88 × 10⁻¹³) = 2,333.3 Ω ≈ 2.33 kΩ.'
      ],
      trapWarning: 'Convert cm → m (0.04) and nm → m (10⁻⁹) cleanly. Note that "low frequencies" means uniform current density (ignore skin effect).'
    },
    {
      code: 'Tutorial W1–W3: Q6',
      title: 'Power Consumption of a 5 cm PCB LVDS Link (350 mV p-p)',
      prompt: 'Calculate the power consumption of a chip-to-chip LVDS link of 5 cm across a printed circuit board between a processor and a memory for an electronic transmission line with swing voltage of 350 mV peak-to-peak.',
      steps: [
        '1. From Slide 22: LVDS transmission line power is P = I_sw² × R_diff = V_sw² / (2Z₀), independent of switching activity and independent of the 5 cm PCB length.',
        '2. Standard PCB single-ended impedance Z₀ = 50 Ω → differential termination R_diff = 2Z₀ = 100 Ω.',
        '3. Swing current I_sw = 0.350 V / 100 Ω = 3.5 mA.',
        '4. Power P = (0.350)² / 100 = 1.225 × 10⁻³ W = 1.225 mW (note: 0.306 mW if 350 mV p-p is treated as ±175 mV).'
      ],
      trapWarning: 'State Z₀ = 50 Ω (R_diff = 100 Ω) explicitly and mention that 5 cm does not enter the matched LVDS DC power formula.'
    },
    {
      code: 'Tutorial W1–W3: Q8',
      title: 'Impact of No Practical Optical Memory on Control & Arbitration',
      prompt: 'Explain how the lack of a practical optical memory affects the control and arbitration scheme for switched optical networks.',
      steps: [
        '1. Unlike electronic RAM, photons cannot be stored statically; optical delay lines only provide fixed, bulky delays with loss.',
        '2. Therefore, optical switches cannot buffer packets when two inputs contend for the same output port.',
        '3. Buffering must happen electrically in edge FIFO queues BEFORE E-O conversion.',
        '4. A control plane / electrical arbiter (centralized SDN in Jupiter, distributed hardware scheduler in PULSE, or oblivious/scheduled TDM in Sirius) must reserve conflict-free paths and configure switches BEFORE optical transmission, adding arbitration latency.'
      ],
      trapWarning: 'Always link the physical constraint (no optical RAM) → architectural effect (edge electrical FIFOs + pre-transmission scheduling/arbitration).'
    }
  ],

  cards: [
    {
      id: 'w3.cmp.ocs-papers.01',
      weekId: 'w3',
      type: 'compare',
      tag: 'Compare: W3 Papers',
      prompt: 'Compare Jupiter Evolving, PULSE, and Sirius switching tech and timescales.',
      headers: ['System', 'Switching Tech', 'Reconfig Timescale', 'Control Plane'],
      rows: [
        ['Jupiter Evolving', '3D-MEMS OCS + direct-connect', 'ms – minutes', 'Centralized SDN'],
        ['PULSE (UCL)', 'Passive coupler + WDM/TDM', 'O(100 ps), 10 ns slots', 'Distributed 2.3 ns HW schedulers'],
        ['Sirius (Microsoft)', 'Fast-tunable lasers + AWGs', '3.84 ns guardband', 'Scheduler-less static cyclic + VLB']
      ]
    },
    {
      id: 'w3.fact.rc-repeaters.01',
      weekId: 'w3',
      type: 'qa',
      tag: 'RC Wires: Slide 15',
      prompt: 'How does unbuffered on-chip RC wire delay scale with length L, and what caps its max bit rate?',
      answer: 'Delay scales quadratically: D = r_l × c_l × L² / 2. Max bit rate is capped at 1 / D.'
    },
    {
      id: 'w3.fact.rc-repeaters.02',
      weekId: 'w3',
      type: 'qa',
      tag: 'RC Wires: Slide 16',
      prompt: 'How do CMOS repeaters fix RC wire delay, and what is the trade-off?',
      answer: 'They break the wire into short segments, making delay linear in L (velocity ≈ 0.1c), at the cost of +87% power and extra chip area.'
    },
    {
      id: 'w3.fact.sirius-vlb.01',
      weekId: 'w3',
      type: 'qa',
      tag: 'Sirius: SIGCOMM 2020',
      prompt: 'How does Sirius eliminate the per-packet optical switch arbiter (Q8)?',
      answer: 'It runs a scheduler-less static round-robin cyclic schedule paired with Valiant Load Balancing (VLB, buffering electrically at an intermediate node, costing up to 2× capacity).'
    },
    {
      id: 'w3.fact.sirius-cdr.01',
      weekId: 'w3',
      type: 'qa',
      tag: 'Sirius: SIGCOMM 2020',
      prompt: 'How does Sirius cut clock-data recovery (CDR) from µs to sub-ns for its 3.84 ns guardband?',
      answer: 'Using phase caching (remembering each transmitter\'s clock phase) combined with nanosecond-level network time synchronization.'
    },
    {
      id: 'w3.calc.w3-variant.01',
      weekId: 'w3',
      type: 'calc-variant',
      tag: 'Calc Variant: Q5 & Q6',
      generator: (seed) => {
        const v = generateW3Variant(seed);
        return {
          prompt: `(a) Low-freq R of ${v.wire.lengthCm} cm Intel 45nm ${v.wire.layer.id} wire (t=${v.wire.layer.tNm} nm, w=${v.wire.layer.wNm} nm, ρ=1.68×10⁻⁸ Ω×m). (b) LVDS power for V_sw = ${v.lvds.swingMv} mV across 100 Ω.`,
          steps: [
            `(a) A = ${v.wire.layer.tNm}×10⁻⁹ × ${v.wire.layer.wNm}×10⁻⁹ = ${v.wire.areaM2.toExponential(3)} m²`,
            `(a) R = (1.68×10⁻⁸ × ${v.wire.lengthM}) / ${v.wire.areaM2.toExponential(3)} = ${(v.wire.resistanceOhm / 1000).toFixed(2)} kΩ`,
            `(b) P = V_sw² / R_diff = (${v.lvds.vSwVolts.toFixed(3)})² / 100 = ${v.lvds.powerMw.toFixed(3)} mW`
          ]
        };
      }
    },
    {
      id: 'w3.draw.opt-arb.01',
      image: './images/cards/w3-optical-switch.webp',
      imageAlt: 'Optical switching network architecture with electrical input/output FIFO buffers, E-O and O-E transceivers, bufferless optical fabric, and central electrical arbiter.',
      weekId: 'w3',
      type: 'blank-page',
      tag: 'Blank-Page Draw: Q8',
      prompt: 'Draw the optical switching network block diagram (edge electrical FIFOs, E-O/O-E, optical fabric, electrical arbiter).',
      rubric: [
        'Electrical FIFO buffers sit BEFORE E-O converters at inputs',
        'Optical switch fabric has zero internal RAM',
        'Request/grant control loop between input FIFOs, electrical Arbiter, and optical switch'
      ]
    },
    {
      id: 'w3.fact.opt-arb-why.01',
      weekId: 'w3',
      type: 'qa',
      tag: 'Optical Switching: Q8',
      prompt: 'Why must optical switching networks keep packet buffers and arbitration in electronics at the edge?',
      answer: 'Practical random-access optical memory (RAM) does not exist, so packets must buffer in electrical FIFOs while an electrical arbiter resolves contention and configures the optical fabric.'
    },
    {
      id: 'w3.cmp.elec-opt.01',
      weekId: 'w3',
      type: 'compare',
      tag: 'Compare: Slides 12–24, 55',
      prompt: 'Compare On-Chip RC Wires, PCB Transmission Lines, and Optical Interconnects.',
      headers: ['Property', 'On-Chip RC', 'PCB Line', 'Optical'],
      rows: [
        ['BW Limit', 'RC delay ∝ L²', 'Skin effect (√f) + dielectric', 'Modulator/Rx speed'],
        ['Power Law', 'α × f_b × C × V_s²', 'V_sw² / (2Z₀) (LVDS)', 'Laser eff. + modulator'],
        ['Multiplexing', 'SDM only', 'SDM only', 'SDM + WDM + TDM']
      ]
    },
    {
      id: 'w3.fact.skin-effect.01',
      weekId: 'w3',
      type: 'qa',
      tag: 'Skin Effect: Slide 12',
      prompt: 'Write the skin depth formula δ and state how wire resistance R scales with frequency f.',
      answer: 'δ = √(ρ / (π × f × μ₀)). As f rises, current crowds into outer thickness δ, shrinking effective area and raising resistance R ∝ √f.'
    },
    {
      id: 'w3.fact.optical-switches.01',
      weekId: 'w3',
      type: 'qa',
      tag: 'Optical Devices: Slide 40',
      prompt: 'What are the key pros and cons of SOA (Semiconductor Optical Amplifier) gates?',
      answer: 'Pros: fast nanosecond switching and built-in optical gain (overcomes split loss). Con: adds optical noise (ASE).'
    },
    {
      id: 'w3.fact.mzi.01',
      weekId: 'w3',
      type: 'qa',
      tag: 'Optical Devices: Slide 41',
      prompt: 'How does a Mach-Zehnder Interferometer (MZI) switch work, and what is its typical insertion loss?',
      answer: 'A 1×2 interference switch that shifts phase in one arm to route light between outputs; ~1 dB loss per stage.'
    },
    {
      id: 'w3.fact.microring.01',
      weekId: 'w3',
      type: 'qa',
      tag: 'Optical Devices: Slide 41',
      prompt: 'What is a Micro-ring resonator switch?',
      answer: 'A tiny µm-scale wavelength-selective deflection switch (~1.5 dB drop loss) that couples a specific resonant wavelength onto a drop waveguide.'
    },
    {
      id: 'w3.fact.awg.01',
      weekId: 'w3',
      type: 'qa',
      tag: 'Optical Devices: Slide 42',
      prompt: 'What does an Arrayed Waveguide Grating (AWG) do?',
      answer: 'A passive optical multiplexer/demultiplexer that routes/splits ~100 wavelengths simultaneously based on wavelength (zero power needed to switch).'
    },
    {
      id: 'w3.fact.jupiter.01',
      weekId: 'w3',
      type: 'qa',
      tag: 'Jupiter Evolving: Google',
      prompt: 'What architectural change did Google\'s Jupiter Evolving make to its Clos spine?',
      answer: 'Replaced the rigid electrical spine tier with a 3D-MEMS Optical Circuit Switch (OCS) layer forming a dynamically reconfigurable direct-connect topology between aggregation blocks.'
    },
    {
      id: 'w3.fact.jupiter.02',
      weekId: 'w3',
      type: 'qa',
      tag: 'Jupiter Evolving: Google',
      prompt: 'What production gains did Google report from Jupiter Evolving\'s MEMS OCS fabric?',
      answer: '5× network capacity, 30% lower CapEx, and 41% lower power consumption.'
    },
    {
      id: 'w3.fact.bga-pins.01',
      weekId: 'w3',
      type: 'qa',
      tag: 'Pin Limits: Slide 29',
      prompt: 'Why does BGA chip pin count bottleneck electrical switches?',
      answer: 'BGA packages max out at ~6,000 pins, over half go to power/ground, and each bidirectional differential lane uses 4 pins — capping chip escape bandwidth.'
    },
    {
      id: 'w3.fact.lvds-formula.01',
      weekId: 'w3',
      type: 'qa',
      tag: 'Formula: Q6',
      prompt: 'Write the LVDS link power formula for differential swing V_sw across load R_diff (or 2Z₀).',
      answer: 'P = V_sw² / R_diff = V_sw² / (2Z₀). (For V_sw = 350 mV, R_diff = 100 Ω → P = 1.225 mW.)'
    }
  ]
};
