/**
 * Deterministic Mock Exercise Generator & Unit-Tolerant Scribble Auto-Grader
 * Modeled directly on UCL ELEC0137 Tutorials & Exam Questions (Weeks 1–7).
 * 100% offline — reuses verified math engines from js/units.js.
 */

import {
  createSeededRng,
  pickSeeded,
  fmtNumber,
  calcInfiniBandGoodput,
  calcIntraRackLatency,
  calcClos3Stage,
  calcTopologyMetrics,
  calcOnChipWireResistance,
  calcLvdsPower,
  calcTimeSyncTwoWay,
  calcIpv4Cidr,
  runDijkstra,
  simulateCachePolicy
} from './units.js';

/* ==========================================================================
   Unit-Tolerant Scribble Answer Parser & Grader
   ========================================================================== */

const UNIT_FACTORS = {
  // Time (base: s)
  s: { dim: 'time', scale: 1 },
  sec: { dim: 'time', scale: 1 },
  ms: { dim: 'time', scale: 1e-3 },
  us: { dim: 'time', scale: 1e-6 },
  'µs': { dim: 'time', scale: 1e-6 },
  'μs': { dim: 'time', scale: 1e-6 },
  ns: { dim: 'time', scale: 1e-9 },
  // Rate (base: Gb/s)
  'gb/s': { dim: 'rate', scale: 1 },
  gbps: { dim: 'rate', scale: 1 },
  'mb/s': { dim: 'rate', scale: 1e-3 },
  mbps: { dim: 'rate', scale: 1e-3 },
  // Power (base: mW)
  mw: { dim: 'power', scale: 1 },
  w: { dim: 'power', scale: 1000 },
  uw: { dim: 'power', scale: 1e-3 },
  'µw': { dim: 'power', scale: 1e-3 },
  // Resistance (base: Ohm)
  ohm: { dim: 'res', scale: 1 },
  ohms: { dim: 'res', scale: 1 },
  'ω': { dim: 'res', scale: 1 },
  kohm: { dim: 'res', scale: 1000 },
  'kω': { dim: 'res', scale: 1000 },
  // Percent (base: %)
  '%': { dim: 'pct', scale: 1 }
};

export function parseNumericWithUnit(raw, defaultUnit = '') {
  const cleaned = String(raw || '')
    .trim()
    .replace(/,/g, '')
    .replace(/×\s*10\^?\s*([+-]?\d+)/i, 'e$1')
    .replace(/x\s*10\^?\s*([+-]?\d+)/i, 'e$1');
  if (!cleaned) return null;

  const match = cleaned.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-zA-ZµμΩω/%]*)$/i);
  if (!match) return null;

  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;

  const unitToken = (match[2] || defaultUnit || '').toLowerCase();
  const unitInfo = UNIT_FACTORS[unitToken] || null;
  return { value, unitToken, unitInfo };
}

function normalizePath(str) {
  return String(str || '')
    .toUpperCase()
    .replace(/[→⇒>,-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function gradeCheckpoint(cp, rawInput) {
  const raw = String(rawInput || '').trim();
  const maxMarks = cp.marks || 2;
  if (!raw) {
    return {
      status: 'blank',
      earnedMarks: 0,
      maxMarks,
      feedback: `Not answered. Expected: ${cp.formatExpected}`
    };
  }

  if (cp.type === 'number') {
    const parsed = parseNumericWithUnit(raw, cp.unit || '');
    if (!parsed) {
      return {
        status: 'incorrect',
        earnedMarks: 0,
        maxMarks,
        feedback: `Could not parse "${raw}" as a number. Expected: ${cp.formatExpected}`
      };
    }

    let userVal = parsed.value;
    const expectedUnit = UNIT_FACTORS[(cp.unit || '').toLowerCase()] || null;
    if (parsed.unitInfo && expectedUnit && parsed.unitInfo.dim === expectedUnit.dim) {
      userVal = (parsed.value * parsed.unitInfo.scale) / expectedUnit.scale;
    }

    const exp = Number(cp.expected);
    const tolPct = cp.tolerancePct ?? 2;
    const absErr = Math.abs(userVal - exp);
    const relErrPct = exp === 0 ? (absErr === 0 ? 0 : 100) : (absErr / Math.abs(exp)) * 100;

    if (relErrPct <= tolPct || (cp.absTolerance && absErr <= cp.absTolerance)) {
      return {
        status: 'correct',
        earnedMarks: maxMarks,
        maxMarks,
        feedback: `Correct (${cp.formatExpected})`
      };
    }
    if (relErrPct <= tolPct * 3) {
      return {
        status: 'close',
        earnedMarks: Math.max(1, Math.round(maxMarks / 2)),
        maxMarks,
        feedback: `Close (${fmtNumber(relErrPct, 1)}% off — check rounding or intermediate constants). Expected: ${cp.formatExpected}`
      };
    }
    return {
      status: 'incorrect',
      earnedMarks: 0,
      maxMarks,
      feedback: `Incorrect. Expected: ${cp.formatExpected}`
    };
  }

  if (cp.type === 'path') {
    const ok = normalizePath(raw) === normalizePath(cp.expected);
    return ok
      ? { status: 'correct', earnedMarks: maxMarks, maxMarks, feedback: `Correct (${cp.formatExpected})` }
      : { status: 'incorrect', earnedMarks: 0, maxMarks, feedback: `Expected path: ${cp.formatExpected}` };
  }

  const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, '');
  const accepted = Array.isArray(cp.accepted) ? cp.accepted : [cp.expected];
  const ok = accepted.some((a) => norm(a) === norm(raw));
  return ok
    ? { status: 'correct', earnedMarks: maxMarks, maxMarks, feedback: `Correct (${cp.formatExpected})` }
    : { status: 'incorrect', earnedMarks: 0, maxMarks, feedback: `Expected: ${cp.formatExpected}` };
}

/* ==========================================================================
   10 Exam-Faithful Seeded Mock Templates (Weeks 1–7, Sum = 100 Marks)
   ========================================================================== */

export const MOCK_TEMPLATES = [
  {
    id: 'mock-w1-ib',
    weekId: 'w1',
    shortLabel: 'W1: InfiniBand Goodput (Q1)',
    marks: 10,
    generate(seed) {
      const rng = createSeededRng(seed);
      const profiles = [
        { name: '4× SDR (10 Gb/s)', rate: 10, enc: '8b/10b' },
        { name: '4× DDR (20 Gb/s)', rate: 20, enc: '8b/10b' },
        { name: '4× QDR (40 Gb/s)', rate: 40, enc: '8b/10b' },
        { name: '4× FDR (56.25 Gb/s)', rate: 56.25, enc: '64b/66b' },
        { name: '4× EDR (100 Gb/s)', rate: 100, enc: '64b/66b' }
      ];
      const p = pickSeeded(rng, profiles);
      const payloadBytes = pickSeeded(rng, [512, 1024, 2048, 4096]);
      const crossSubnet = rng() > 0.5;
      const res = calcInfiniBandGoodput({
        signallingRateGbps: p.rate,
        encodingKey: p.enc,
        payloadBytes,
        crossSubnet
      });
      return {
        id: this.id,
        weekId: this.weekId,
        code: `Mock W1 · InfiniBand Q1 (#${seed})`,
        title: 'InfiniBand Link Goodput & Framing Overhead',
        marks: this.marks,
        prompt: `An InfiniBand ${p.name} link uses ${p.enc} line coding and transmits ${payloadBytes}-byte payloads ${crossSubnet ? 'across subnets (include 40 B GRH)' : 'within the same subnet (no GRH)'}. Calculate (a) the effective line rate after coding, (b) the total packet size in bytes, and (c) the resulting payload goodput in Gb/s.`,
        diagramHint: 'Sketch the IB packet framing (LRH, optional GRH, BTH, Payload, ICRC, VCRC) on the scratchpad before writing your answers.',
        checkpoints: [
          { key: 'eff', label: '(a) Effective line rate (Gb/s)', unit: 'Gb/s', placeholder: 'e.g. 8.0', type: 'number', expected: res.effectiveDataRateGbps, tolerancePct: 1.5, marks: 3, formatExpected: `${fmtNumber(res.effectiveDataRateGbps, 3)} Gb/s` },
          { key: 'pkt', label: '(b) Total packet size (bytes)', unit: '', placeholder: 'e.g. 4122', type: 'number', expected: res.totalBytes, tolerancePct: 0.1, marks: 3, formatExpected: `${res.totalBytes} B` },
          { key: 'gp', label: '(c) Payload goodput (Gb/s)', unit: 'Gb/s', placeholder: 'e.g. 7.95', type: 'number', expected: res.goodputGbps, tolerancePct: 1.5, marks: 4, formatExpected: `${fmtNumber(res.goodputGbps, 3)} Gb/s` }
        ],
        steps: [
          `Effective line rate = ${p.rate} Gb/s × (${p.enc === '8b/10b' ? '8/10' : '64/66'}) = ${fmtNumber(res.effectiveDataRateGbps, 3)} Gb/s.`,
          `IB header & CRC overhead = 8 B (LRH) + ${crossSubnet ? '40 B (GRH) + ' : ''}12 B (BTH) + 4 B (ICRC) + 2 B (VCRC) = ${res.overheadBytes} B.`,
          `Total packet size = ${payloadBytes} + ${res.overheadBytes} = ${res.totalBytes} B.`,
          `Goodput = ${fmtNumber(res.effectiveDataRateGbps, 3)} × (${payloadBytes} / ${res.totalBytes}) = ${fmtNumber(res.goodputGbps, 3)} Gb/s.`
        ],
        rubric: [
          'Correctly applies 8/10 (8b/10b) or 64/66 (64b/66b) line-coding efficiency',
          'Includes exact IB headers: LRH (8 B), BTH (12 B), ICRC (4 B), VCRC (2 B), and GRH (40 B) only if cross-subnet',
          'Computes goodput = effective rate × (payload / total packet bytes)'
        ]
      };
    }
  },
  {
    id: 'mock-w1-lat',
    weekId: 'w1',
    shortLabel: 'W1: Intra-Rack Latency (Q2)',
    marks: 10,
    generate(seed) {
      const rng = createSeededRng(seed);
      const payloadKB = pickSeeded(rng, [4, 8, 10, 16, 32]);
      const fiberMeters = pickSeeded(rng, [2, 3, 5, 10]);
      const res = calcIntraRackLatency({
        payloadKB,
        byteUnit: 'decimal',
        linkLengthMeters: fiberMeters,
        switchMode: 'store-and-forward',
        nicBusBits: 64,
        nicClockMHz: 156.25
      });
      const serUs = res.totalSerializationSec * 1e6;
      const totUs = res.totalSec * 1e6;
      return {
        id: this.id,
        weekId: this.weekId,
        code: `Mock W1 · Intra-Rack Latency Q2 (#${seed})`,
        title: 'Intra-Rack Optical Transfer Latency Breakdown',
        marks: this.marks,
        prompt: `Two servers in the same rack transfer a ${payloadKB} KB (${payloadKB * 1000} B, decimal KB) message through a store-and-forward Top-of-Rack switch over two ${fiberMeters} m optical fiber links (v = 2×10⁸ m/s). Each server has a 64-bit NIC clocked at 156.25 MHz (10 Gb/s). Find (a) total fiber propagation delay in ns, (b) total store-and-forward serialization delay (2 hops) in µs, and (c) total end-to-end latency in µs.`,
        diagramHint: 'Draw Server A → fiber → ToR Switch → fiber → Server B and label the 2 serialization hops + 2 fiber propagation hops.',
        checkpoints: [
          { key: 'prop', label: '(a) Total propagation delay (ns)', unit: 'ns', placeholder: 'e.g. 30', type: 'number', expected: res.propagationSec * 1e9, tolerancePct: 2, marks: 3, formatExpected: `${fmtNumber(res.propagationSec * 1e9, 1)} ns` },
          { key: 'ser', label: '(b) Total serialization delay (µs)', unit: 'us', placeholder: 'e.g. 16.0', type: 'number', expected: serUs, tolerancePct: 2, marks: 3, formatExpected: `${fmtNumber(serUs, 3)} µs` },
          { key: 'tot', label: '(c) Total latency (µs)', unit: 'us', placeholder: 'e.g. 16.03', type: 'number', expected: totUs, tolerancePct: 2, marks: 4, formatExpected: `${fmtNumber(totUs, 3)} µs` }
        ],
        steps: [
          `Speed of light in fiber v = 2×10⁸ m/s (5 ns/m). Total fiber = 2 × ${fiberMeters} m = ${2 * fiberMeters} m → T_prop = ${fmtNumber(res.propagationSec * 1e9, 1)} ns.`,
          `NIC rate = 64 bits × 156.25 MHz = 10 Gb/s. Single-hop serialization = (${payloadKB * 1000} × 8 bits) / 10¹⁰ = ${fmtNumber(res.singleSerializationSec * 1e6, 3)} µs; store-and-forward (2 hops) = ${fmtNumber(serUs, 3)} µs.`,
          `Total latency = ${fmtNumber(res.propagationSec * 1e9, 1)} ns + ${fmtNumber(serUs, 3)} µs = ${fmtNumber(totUs, 3)} µs.`
        ],
        rubric: [
          'Uses v = 2×10⁸ m/s (5 ns/m) and doubles the link length for both hops (Server→ToR + ToR→Server)',
          'Computes NIC bitrate = 64 × 156.25 MHz = 10 Gb/s and applies 2× serialization for store-and-forward switching',
          'Sums propagation + serialization in consistent units (µs)'
        ]
      };
    }
  },
  {
    id: 'mock-w2-clos',
    weekId: 'w2',
    shortLabel: 'W2: 3-Stage Clos & Lee Blocking (Q3)',
    marks: 12,
    generate(seed) {
      const rng = createSeededRng(seed);
      const N = pickSeeded(rng, [400, 600, 800, 1000]);
      const n = pickSeeded(rng, [50, 100]);
      const conc = pickSeeded(rng, [5, 10]);
      const p = pickSeeded(rng, [0.1, 0.2, 0.3, 0.4]);
      const k = Math.round(n / conc);
      const res = calcClos3Stage({ N, n, k, occupancyP: p });
      return {
        id: this.id,
        weekId: this.weekId,
        code: `Mock W2 · 3-Stage Clos Q3 (#${seed})`,
        title: '3-Stage Clos Cross-Connect & Lee Blocking Probability',
        marks: this.marks,
        prompt: `Design a 3-stage ${N}×${N} digital cross-connect using Stage-1 blocks with n = ${n} inputs each and a ${conc}:1 concentration ratio (so k = ${k} centre switches). Given internal link occupancy p = ${p}, compute (a) the number of Stage-1 switches (r = N/n), (b) total cross-points across all 3 stages, and (c) the Lee blocking probability P_B = [1 − (1 − p)²]^k (as a decimal 0–1).`,
        diagramHint: 'Draw the 3-stage Clos block diagram (Stage 1: r blocks of n×k, Stage 2: k blocks of r×r, Stage 3: r blocks of k×n) on the scratchpad.',
        checkpoints: [
          { key: 'r', label: '(a) Stage-1 blocks (r = N/n)', unit: '', placeholder: 'e.g. 10', type: 'number', expected: res.r, tolerancePct: 0.1, marks: 2, formatExpected: `${res.r}` },
          { key: 'cp', label: '(b) Total cross-points (C)', unit: '', placeholder: 'e.g. 21000', type: 'number', expected: res.totalXpts, tolerancePct: 0.5, marks: 4, formatExpected: `${res.totalXpts.toLocaleString()}` },
          { key: 'pb', label: '(c) Lee blocking prob P_B (decimal, 0–1)', unit: '', placeholder: 'e.g. 0.006', type: 'number', expected: res.blockingProb, tolerancePct: 5, absTolerance: 0.002, marks: 6, formatExpected: `${fmtNumber(res.blockingProb, 5)} (${fmtNumber(res.blockingProb * 100, 2)}%)` }
        ],
        steps: [
          `Number of Stage-1 & Stage-3 blocks: r = N / n = ${N} / ${n} = ${res.r}. Centre switches: k = ${k}.`,
          `Stage 1 & 3 cross-points = 2 × r × n × k = 2 × ${res.r} × ${n} × ${k} = ${(2 * res.stage1Xpts).toLocaleString()}.`,
          `Stage 2 cross-points = k × r² = ${k} × ${res.r}² = ${res.stage2Xpts.toLocaleString()}. Total C = ${res.totalXpts.toLocaleString()}.`,
          `Lee blocking probability P_B = [1 − (1 − p)²]^k = [1 − (1 − ${p})²]^${k} = ${fmtNumber(res.blockingProb, 5)}.`
        ],
        rubric: [
          'Correctly labels all 3 stages: r blocks of n×k, k blocks of r×r, r blocks of k×n',
          'Computes total cross-points C = 2Nk + kr² accurately',
          'Applies Lee formula P_B = [1 − (1 − p)²]^k'
        ]
      };
    }
  },
  {
    id: 'mock-w2-topo',
    weekId: 'w2',
    shortLabel: 'W2: Topology Metrics (Q4 & Q7)',
    marks: 9,
    generate(seed) {
      const rng = createSeededRng(seed);
      const scenarios = [
        { topology: 'mesh2d', k: 4, d: 2, label: '16-node 2D Mesh (4×4)' },
        { topology: 'mesh2d', k: 8, d: 2, label: '64-node 2D Mesh (8×8)' },
        { topology: 'torus2d', k: 4, d: 2, label: '16-node 2D Torus (4-ary 2-Cube)' },
        { topology: 'torus2d', k: 6, d: 2, label: '36-node 2D Torus (6×6)' },
        { topology: 'hypercube', k: 2, d: 4, label: '16-node 4D Hypercube (2-ary 4-Cube)' },
        { topology: 'hypercube', k: 2, d: 5, label: '32-node 5D Hypercube (2-ary 5-Cube)' }
      ];
      const sc = pickSeeded(rng, scenarios);
      const m = calcTopologyMetrics({ topology: sc.topology, k: sc.k, d: sc.d });
      return {
        id: this.id,
        weekId: this.weekId,
        code: `Mock W2 · Topologies Q4/Q7 (#${seed})`,
        title: `Direct Network Metrics: ${sc.label}`,
        marks: this.marks,
        prompt: `Consider a ${sc.label} (N = ${m.nodes} nodes, unit-bandwidth bidirectional links). Determine (a) maximum node degree, (b) network diameter (worst-case hops), and (c) bisection bandwidth (number of links cut across an equal 50/50 split).`,
        diagramHint: 'Sketch the grid / wrap-around / hypercube cut on the scratchpad to verify the diameter and bisection cut.',
        checkpoints: [
          { key: 'deg', label: '(a) Max node degree', unit: '', placeholder: 'e.g. 4', type: 'number', expected: m.degree, tolerancePct: 0.1, marks: 3, formatExpected: `${m.degree}` },
          { key: 'dia', label: '(b) Network diameter (hops)', unit: '', placeholder: 'e.g. 6', type: 'number', expected: m.diameter, tolerancePct: 0.1, marks: 3, formatExpected: `${m.diameter} hops` },
          { key: 'bis', label: '(c) Bisection bandwidth (links)', unit: '', placeholder: 'e.g. 8', type: 'number', expected: m.bisectionBw, tolerancePct: 0.1, marks: 3, formatExpected: `${m.bisectionBw} links` }
        ],
        steps: [
          `Topology: ${sc.label} (N = ${m.nodes} nodes).`,
          `Node degree formula: ${m.formulas.degree} → max degree = ${m.degree}.`,
          `Diameter formula: ${m.formulas.diameter} → ${m.diameter} hops.`,
          `Bisection bandwidth formula: ${m.formulas.bisectionBw} → ${m.bisectionBw} links.`
        ],
        rubric: [
          'Distinguishes Mesh (no wrap-around) vs Torus (wrap-around halves diameter and doubles bisection)',
          'Applies exact k-ary n-cube formulas for degree, diameter, and bisection bandwidth'
        ]
      };
    }
  },
  {
    id: 'mock-w3-elec',
    weekId: 'w3',
    shortLabel: 'W3: Wire Resistance & LVDS Power (Q5/Q6)',
    marks: 10,
    generate(seed) {
      const rng = createSeededRng(seed);
      const lenCm = pickSeeded(rng, [2, 3, 4, 5, 6]);
      const swingMv = pickSeeded(rng, [250, 350, 400, 500]);
      const z0Ohm = pickSeeded(rng, [50, 60]);
      const rRes = calcOnChipWireResistance({ layerId: 'M8', lengthCm: lenCm });
      const pRes = calcLvdsPower({ swingMv, z0Ohm });
      return {
        id: this.id,
        weekId: this.weekId,
        code: `Mock W3 · Electrical Limits Q5/Q6 (#${seed})`,
        title: 'On-Chip Copper Wire Resistance & LVDS Link Power',
        marks: this.marks,
        prompt: `(a) Calculate the low-frequency DC resistance (in Ω) of a ${lenCm} cm Intel 45 nm M8 copper wire (width = ${rRes.layer.wNm} nm, thickness = ${rRes.layer.tNm} nm, bulk Cu ρ = 1.68×10⁻⁸ Ω·m). (b) A differential LVDS PCB link drives a ${swingMv} mV swing across a ${pRes.rDiffOhm} Ω differential load (Z₀ = ${z0Ohm} Ω). Calculate the static power dissipated in mW.`,
        diagramHint: 'Write R = ρL / (W·t) in SI metres, and P = V_swing² / R_diff for differential LVDS.',
        checkpoints: [
          { key: 'r', label: '(a) Wire DC resistance (Ω)', unit: 'ohm', placeholder: 'e.g. 2333', type: 'number', expected: rRes.resistanceOhm, tolerancePct: 2, marks: 5, formatExpected: `${fmtNumber(rRes.resistanceOhm, 1)} Ω` },
          { key: 'p', label: '(b) LVDS link power (mW)', unit: 'mw', placeholder: 'e.g. 1.225', type: 'number', expected: pRes.powerMw, tolerancePct: 2, marks: 5, formatExpected: `${fmtNumber(pRes.powerMw, 3)} mW` }
        ],
        steps: [
          `Cross-section area A = (${rRes.layer.wNm}×10⁻⁹ m) × (${rRes.layer.tNm}×10⁻⁹ m) = ${(rRes.areaM2 * 1e12).toFixed(4)}×10⁻¹² m².`,
          `R = (1.68×10⁻⁸ Ω·m × ${lenCm * 1e-2} m) / A = ${fmtNumber(rRes.resistanceOhm, 1)} Ω.`,
          `LVDS static power P = V_swing² / R_diff = (${swingMv / 1000} V)² / ${pRes.rDiffOhm} Ω = ${fmtNumber(pRes.powerMw, 3)} mW.`
        ],
        rubric: [
          'Converts nm and cm to SI metres accurately before computing R = ρL/A',
          'Uses P = V² / R_diff (NOT ½CV²f) for static current-mode LVDS termination power'
        ]
      };
    }
  },
  {
    id: 'mock-w4-sync',
    weekId: 'w4',
    shortLabel: 'W4: WAN Time Sync & Asymmetry (Q1)',
    marks: 8,
    generate(seed) {
      const rng = createSeededRng(seed);
      const distKm = pickSeeded(rng, [2400, 3600, 5800, 7200]);
      const asymMs = pickSeeded(rng, [2, 4, 6, 8]);
      const res = calcTimeSyncTwoWay({ distanceKm: distKm, trueOffsetMs: 0, asymmetryMs: asymMs });
      const oneWayMs = res.oneWayDelayMs;
      const errMs = Math.abs(res.residualErrorMs);
      return {
        id: this.id,
        weekId: this.weekId,
        code: `Mock W4 · Time Sync Q1 (#${seed})`,
        title: 'Optical WAN Propagation Delay & Two-Way PTP Asymmetry Error',
        marks: this.marks,
        prompt: `A master clock in London synchronizes a subordinate clock ${distKm} km away over optical fiber (v = 2×10⁸ m/s). (a) What is the one-way propagation delay in ms? (b) If the forward and reverse paths differ by ${asymMs} ms (asymmetry Δ = ${asymMs} ms), what residual clock offset error (in ms) remains after standard two-way NTP/PTP timestamping?`,
        diagramHint: 'Draw the t1 → t2 (Sync) and t3 → t4 (Delay_Req) ladder diagram and derive θ_est = ((t2 − t1) − (t4 − t3)) / 2.',
        checkpoints: [
          { key: 'ow', label: '(a) One-way fiber delay (ms)', unit: 'ms', placeholder: 'e.g. 29', type: 'number', expected: oneWayMs, tolerancePct: 1.5, marks: 4, formatExpected: `${fmtNumber(oneWayMs, 2)} ms` },
          { key: 'err', label: '(b) Residual offset error (ms)', unit: 'ms', placeholder: 'e.g. 2', type: 'number', expected: errMs, tolerancePct: 1.5, marks: 4, formatExpected: `${fmtNumber(errMs, 2)} ms` }
        ],
        steps: [
          `One-way delay d = (${distKm} × 10³ m) / (2 × 10⁸ m/s) = ${fmtNumber(oneWayMs, 2)} ms.`,
          `Two-way PTP assumes d_fwd = d_rev. Path asymmetry Δ = ${asymMs} ms leaves residual offset error Δ / 2 = ${fmtNumber(errMs, 2)} ms.`
        ],
        rubric: [
          'Uses speed of light in fiber v = 2×10⁸ m/s (200 km/ms)',
          'Knows symmetric delay cancels in two-way sync, while path asymmetry Δ leaves error Δ/2'
        ]
      };
    }
  },
  {
    id: 'mock-w4-cidr',
    weekId: 'w4',
    shortLabel: 'W4: IPv4 CIDR Subnetting (Q4)',
    marks: 9,
    generate(seed) {
      const rng = createSeededRng(seed);
      const cases = [
        { baseIp: '192.168.1.128', prefixLen: 25 },
        { baseIp: '192.168.10.192', prefixLen: 26 },
        { baseIp: '10.0.4.64', prefixLen: 26 },
        { baseIp: '172.16.8.0', prefixLen: 22 },
        { baseIp: '192.168.5.224', prefixLen: 27 }
      ];
      const c = pickSeeded(rng, cases);
      const res = calcIpv4Cidr(c);
      return {
        id: this.id,
        weekId: this.weekId,
        code: `Mock W4 · IPv4 CIDR Q4 (#${seed})`,
        title: 'IPv4 Address Range to CIDR Notation & Subnet Mask',
        marks: this.marks,
        prompt: `An organization is assigned the contiguous IPv4 block from ${res.networkAddress} through ${res.broadcastAddress} (inclusive). Determine (a) the total number of IP addresses in the block, (b) the CIDR notation (a.b.c.d/p), and (c) the dotted-decimal subnet mask.`,
        diagramHint: 'Compute block size = last − first + 1 = 2^h, then prefix length p = 32 − h.',
        checkpoints: [
          { key: 'cnt', label: '(a) Total IP addresses', unit: '', placeholder: 'e.g. 128', type: 'number', expected: res.totalAddresses, tolerancePct: 0.1, marks: 3, formatExpected: `${res.totalAddresses}` },
          { key: 'cidr', label: '(b) CIDR notation', unit: '', placeholder: 'e.g. 192.168.1.128/25', type: 'text', expected: res.cidr, marks: 3, formatExpected: res.cidr },
          { key: 'mask', label: '(c) Dotted-decimal mask', unit: '', placeholder: 'e.g. 255.255.255.128', type: 'text', expected: res.subnetMask, marks: 3, formatExpected: res.subnetMask }
        ],
        steps: [
          `Total addresses from ${res.networkAddress} to ${res.broadcastAddress} inclusive = ${res.totalAddresses} = 2^${res.hostBits}.`,
          `Prefix length p = 32 − ${res.hostBits} = /${res.prefixLen} → CIDR is ${res.cidr}.`,
          `Subnet mask has ${res.prefixLen} leading 1-bits → ${res.subnetMask}.`
        ],
        rubric: [
          'Includes both network and broadcast addresses when counting total IPs (2^(32−p))',
          'Derives exact /prefix and dotted-decimal mask'
        ]
      };
    }
  },
  {
    id: 'mock-w4-ospf',
    weekId: 'w4',
    shortLabel: 'W4: OSPF Dijkstra Shortest Path (Q5)',
    marks: 10,
    generate(seed) {
      const rng = createSeededRng(seed);
      const c12 = pickSeeded(rng, [4, 6]);
      const c13 = pickSeeded(rng, [3, 5, 6]);
      const c23 = pickSeeded(rng, [4, 6]);
      const c24 = pickSeeded(rng, [5, 7]);
      const c34 = pickSeeded(rng, [5, 8]);
      const c35 = pickSeeded(rng, [1, 2]);
      const c45 = pickSeeded(rng, [1, 2]);
      const ids = ['R1', 'R2', 'R3', 'R4', 'R5'];
      const edges = [
        { u: 'R1', v: 'R2', cost: c12 },
        { u: 'R1', v: 'R3', cost: c13 },
        { u: 'R2', v: 'R3', cost: c23 },
        { u: 'R2', v: 'R4', cost: c24 },
        { u: 'R3', v: 'R4', cost: c34 },
        { u: 'R3', v: 'R5', cost: c35 },
        { u: 'R4', v: 'R5', cost: c45 }
      ];
      const { dist, prev } = runDijkstra(ids, edges, 'R1');
      const path = [];
      let cur = 'R4';
      while (cur) {
        path.push(cur);
        cur = prev[cur];
      }
      path.reverse();
      const pathStr = path.join(' → ');
      return {
        id: this.id,
        weekId: this.weekId,
        code: `Mock W4 · OSPF Dijkstra Q5 (#${seed})`,
        title: 'OSPF Shortest-Path Tree from R1 to R4',
        marks: this.marks,
        prompt: `A 5-router OSPF network has undirected link costs: R1–R2 = ${c12}, R1–R3 = ${c13}, R2–R3 = ${c23}, R2–R4 = ${c24}, R3–R4 = ${c34}, R3–R5 = ${c35}, R4–R5 = ${c45}. Run Dijkstra's algorithm starting at R1. Find (a) the minimum OSPF cost from R1 to R4, and (b) the shortest path from R1 to R4 (e.g. R1 → R3 → R5 → R4).`,
        diagramHint: 'Draw the 5-router graph on your scratchpad and maintain the Dijkstra distance table D(v) step by step.',
        checkpoints: [
          { key: 'cost', label: '(a) Minimum OSPF cost (R1 → R4)', unit: '', placeholder: 'e.g. 10', type: 'number', expected: dist.R4, tolerancePct: 0.1, marks: 5, formatExpected: `${dist.R4}` },
          { key: 'path', label: '(b) Shortest path (R1 → ... → R4)', unit: '', placeholder: 'e.g. R1 -> R3 -> R5 -> R4', type: 'path', expected: pathStr, marks: 5, formatExpected: pathStr }
        ],
        steps: [
          `From R1: D(R2) = ${c12}, D(R3) = ${c13}.`,
          `Relax R3: D(R5) = ${dist.R3} + ${c35} = ${dist.R3 + c35}, direct R3→R4 = ${dist.R3 + c34}.`,
          `Relax R5: via R5→R4 gives ${dist.R5} + ${c45} = ${dist.R5 + c45}; via R2→R4 gives ${dist.R2} + ${c24} = ${dist.R2 + c24}.`,
          `Optimal shortest path to R4 is ${pathStr} with total OSPF cost ${dist.R4}.`
        ],
        rubric: [
          'Draws the 5-router topology with all 7 link weights accurately',
          'Shows Dijkstra relaxation steps and selects minimum cumulative link cost (not hop count!)'
        ]
      };
    }
  },
  {
    id: 'mock-w5-virt',
    weekId: 'w5',
    shortLabel: 'W5 & W6: Virtualisation & Density',
    marks: 10,
    generate(seed) {
      const rng = createSeededRng(seed);
      const ramGb = pickSeeded(rng, [32, 64, 128]);
      const vmMb = pickSeeded(rng, [512, 1024]);
      const ukMb = pickSeeded(rng, [4, 8]);
      const maxVm = Math.floor((ramGb * 1024) / vmMb);
      const maxUk = Math.floor((ramGb * 1024) / ukMb);
      const ratio = Math.round(maxUk / maxVm);
      return {
        id: this.id,
        weekId: 'w6',
        code: `Mock W5/W6 · Virtualisation (#${seed})`,
        title: 'x86 Virtualisation & Unikernel vs. VM Server Density',
        marks: this.marks,
        prompt: `An edge server has ${ramGb} GiB (${ramGb * 1024} MiB) of usable RAM. A traditional full VM requires ${vmMb} MiB RAM (full guest OS + app), whereas a single-address-space Unikernel requires only ${ukMb} MiB RAM. (a) How many full VMs fit in RAM? (b) How many Unikernels fit? (c) What x86 instruction is the classic Popek–Goldberg violation (sensitive but unprivileged, silently ignoring IF outside Ring 0)?`,
        diagramHint: 'Sketch the 4-layer VM stack vs. 2-layer Unikernel stack (App + LibOS on hypervisor) and note why POPF fails classic trap-and-emulate.',
        checkpoints: [
          { key: 'vms', label: '(a) Max full VMs in RAM', unit: '', placeholder: 'e.g. 64', type: 'number', expected: maxVm, tolerancePct: 0.1, marks: 3, formatExpected: `${maxVm} VMs` },
          { key: 'uks', label: '(b) Max Unikernels in RAM', unit: '', placeholder: 'e.g. 8192', type: 'number', expected: maxUk, tolerancePct: 0.1, marks: 3, formatExpected: `${maxUk.toLocaleString()} Unikernels (${ratio}× denser)` },
          { key: 'inst', label: '(c) Classic x86 non-trapping instruction', unit: '', placeholder: 'e.g. POPF', type: 'text', expected: 'POPF', accepted: ['popf', 'popfl', 'popfq'], marks: 4, formatExpected: 'POPF' }
        ],
        steps: [
          `Full VMs = ${ramGb * 1024} MiB / ${vmMb} MiB = ${maxVm} VMs.`,
          `Unikernels = ${ramGb * 1024} MiB / ${ukMb} MiB = ${maxUk.toLocaleString()} Unikernels (${ratio}× higher density).`,
          `Classic x86 violation: POPF is sensitive (modifies Interrupt Flag IF) but unprivileged — outside Ring 0 it silently fails instead of trapping to the hypervisor.`
        ],
        rubric: [
          'Computes RAM-bounded instance counts accurately',
          'Identifies POPF as sensitive-but-unprivileged and notes binary translation / paravirtualisation / VT-x as the 3 fixes'
        ]
      };
    }
  },
  {
    id: 'mock-w7-cache',
    weekId: 'w7',
    shortLabel: 'W7: Cache Eviction Hand-Trace (FIFO vs LRU)',
    marks: 12,
    generate(seed) {
      const rng = createSeededRng(seed);
      const traces = [
        { seq: ['A', 'B', 'C', 'A', 'D', 'B', 'E', 'A', 'B'], cap: 3 },
        { seq: ['D', 'B', 'C', 'A', 'D', 'E', 'F', 'B', 'D', 'E', 'C', 'A'], cap: 4 },
        { seq: ['1', '2', '3', '4', '1', '2', '5', '1', '2', '3', '4', '5'], cap: 3 },
        { seq: ['A', 'B', 'C', 'D', 'A', 'B', 'E', 'C', 'D', 'A'], cap: 3 }
      ];
      const t = pickSeeded(rng, traces);
      const fifo = simulateCachePolicy({ trace: t.seq, capacity: t.cap, policy: 'fifo' });
      const lru = simulateCachePolicy({ trace: t.seq, capacity: t.cap, policy: 'lru' });
      const belady = simulateCachePolicy({ trace: t.seq, capacity: t.cap, policy: 'belady' });
      return {
        id: this.id,
        weekId: this.weekId,
        code: `Mock W7 · Cache Eviction Trace (#${seed})`,
        title: `Cache Replacement Hand-Trace (Capacity = ${t.cap})`,
        marks: this.marks,
        prompt: `An initially empty cache of capacity ${t.cap} receives the request sequence: ${t.seq.join(', ')}. Trace the cache contents step by step on your scratchpad and compute the total number of cache HITS under (a) FIFO, (b) LRU, and (c) Belady's optimal (MIN) policy.`,
        diagramHint: `Draw a ${t.cap}-row × ${t.seq.length}-column trace grid on your scratchpad and mark H (hit) or M (miss) for each request.`,
        checkpoints: [
          { key: 'fifo', label: '(a) FIFO total hits', unit: '', placeholder: 'e.g. 2', type: 'number', expected: fifo.hits, tolerancePct: 0.1, marks: 4, formatExpected: `${fifo.hits} hits (${fifo.misses} misses)` },
          { key: 'lru', label: '(b) LRU total hits', unit: '', placeholder: 'e.g. 3', type: 'number', expected: lru.hits, tolerancePct: 0.1, marks: 4, formatExpected: `${lru.hits} hits (${lru.misses} misses)` },
          { key: 'opt', label: '(c) Belady (MIN) total hits', unit: '', placeholder: 'e.g. 5', type: 'number', expected: belady.hits, tolerancePct: 0.1, marks: 4, formatExpected: `${belady.hits} hits (${belady.misses} misses)` }
        ],
        steps: [
          `FIFO (${t.seq.length} requests, cap ${t.cap}): ${fifo.hits} hits, ${fifo.misses} misses (${fmtNumber(fifo.hitRate * 100, 1)}% hit rate).`,
          `LRU (${t.seq.length} requests, cap ${t.cap}): ${lru.hits} hits, ${lru.misses} misses (${fmtNumber(lru.hitRate * 100, 1)}% hit rate).`,
          `Belady MIN (evicts item used farthest in future): ${belady.hits} hits, ${belady.misses} misses (${fmtNumber(belady.hitRate * 100, 1)}% hit rate).`
        ],
        rubric: [
          'FIFO evicts the oldest inserted item regardless of recent hits',
          'LRU refreshes recency on every HIT and evicts the least-recently-used item',
          'Belady MIN looks ahead in the sequence and evicts the item needed farthest in the future (or never again)'
        ]
      };
    }
  }
];

/**
 * Assemble a realistic 100-mark UCL ELEC0137 Mock Exam Paper (10 questions spanning W1–W7).
 */
export function buildFullMockPaper(seed = 2027) {
  const rng = createSeededRng(seed);
  const selected = MOCK_TEMPLATES.map((tpl, idx) => {
    const qSeed = Math.floor(rng() * 8999) + 1000 + idx;
    return tpl.generate(qSeed);
  });
  const totalMarks = selected.reduce((sum, q) => sum + q.marks, 0);
  return {
    seed,
    durationMinutes: 120,
    totalMarks,
    questions: selected
  };
}
