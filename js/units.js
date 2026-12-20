/**
 * ELEC0137 Unit-Aware Engineering Calculations & Cited Protocol Constants.
 * All rounding happens at display time only; internal math uses SI base units.
 */

export const IB_CONSTANTS = Object.freeze({
  LRH_BYTES: 8,   // Local Routing Header (Week 1 Slides 28-29)
  GRH_BYTES: 40,  // Global Routing Header, cross-subnet only (Week 1 Slides 28-29, 39)
  BTH_BYTES: 12,  // Base Transport Header (Week 1 Slides 28-29)
  ICRC_BYTES: 4,  // Invariant CRC, 32-bit end-to-end (Week 1 Slides 36, 45)
  VCRC_BYTES: 2,  // Variant CRC, 16-bit hop-by-hop (Week 1 Slides 36, 45)
  MTU_OPTIONS_BYTES: Object.freeze([256, 512, 1024, 2048, 4096]),
  ENCODINGS: Object.freeze({
    '8b/10b': Object.freeze({ label: '8b/10b (SDR/DDR/QDR)', num: 8, den: 10, ratio: 0.8 }),
    '64b/66b': Object.freeze({ label: '64b/66b (FDR/EDR)', num: 64, den: 66, ratio: 64 / 66 })
  }),
  LINK_PROFILES: Object.freeze([
    { id: '4x-sdr', label: '4× SDR (10 Gb/s)', signallingGbps: 10, defaultEncoding: '8b/10b' },
    { id: '4x-ddr', label: '4× DDR (20 Gb/s)', signallingGbps: 20, defaultEncoding: '8b/10b' },
    { id: '4x-qdr', label: '4× QDR (40 Gb/s)', signallingGbps: 40, defaultEncoding: '8b/10b' },
    { id: '4x-fdr', label: '4× FDR (56.25 Gb/s)', signallingGbps: 56.25, defaultEncoding: '64b/66b' },
    { id: '4x-edr', label: '4× EDR (100 Gb/s)', signallingGbps: 100, defaultEncoding: '64b/66b' }
  ])
});

export const FIBER_SPEED_MPS = 2.0e8; // Speed of light in optical fiber (~5 ns/m, n ≈ 1.5)

/**
 * Deterministic seeded PRNG (Mulberry32) for offline calculation variants.
 */
export function createSeededRng(seed) {
  let a = (seed >>> 0) || 1;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pickSeeded(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

/**
 * Tutorial Q1: InfiniBand Goodput Calculator.
 * Accounts for BOTH physical line encoding (e.g. 8b/10b -> 80%) AND packet framing overhead.
 */
export function calcInfiniBandGoodput({
  signallingRateGbps = 10,
  encodingKey = '8b/10b',
  payloadBytes = 4096,
  crossSubnet = false
} = {}) {
  const enc = IB_CONSTANTS.ENCODINGS[encodingKey] ?? IB_CONSTANTS.ENCODINGS['8b/10b'];
  const grhBytes = crossSubnet ? IB_CONSTANTS.GRH_BYTES : 0;
  const overheadBytes =
    IB_CONSTANTS.LRH_BYTES +
    grhBytes +
    IB_CONSTANTS.BTH_BYTES +
    IB_CONSTANTS.ICRC_BYTES +
    IB_CONSTANTS.VCRC_BYTES;

  const totalBytes = payloadBytes + overheadBytes;
  const effectiveDataRateGbps = signallingRateGbps * enc.ratio;
  const framingEfficiency = payloadBytes / totalBytes;
  const totalEfficiency = enc.ratio * framingEfficiency;
  const goodputGbps = effectiveDataRateGbps * framingEfficiency;

  return {
    signallingRateGbps,
    encodingKey,
    encodingRatio: enc.ratio,
    effectiveDataRateGbps,
    lrhBytes: IB_CONSTANTS.LRH_BYTES,
    grhBytes,
    bthBytes: IB_CONSTANTS.BTH_BYTES,
    payloadBytes,
    icrcBytes: IB_CONSTANTS.ICRC_BYTES,
    vcrcBytes: IB_CONSTANTS.VCRC_BYTES,
    overheadBytes,
    totalBytes,
    framingEfficiency,
    totalEfficiency,
    goodputGbps,
    crossSubnet
  };
}

/**
 * Tutorial Q2: Intra-Rack Transfer Latency Budget.
 * Server A --(linkLengthMeters)--> ToR Switch --(linkLengthMeters)--> Server B
 */
export function calcIntraRackLatency({
  payloadKB = 10,
  byteUnit = 'decimal', // 'decimal' (1000 B/KB) | 'binary' (1024 B/KiB)
  nicBusBits = 64,
  nicClockMHz = 156.25,
  linkLengthMeters = 3,
  switchMode = 'store-and-forward', // 'store-and-forward' (2x ser) | 'cut-through' (1x ser)
  fiberSpeedMps = FIBER_SPEED_MPS
} = {}) {
  const bytesPerKB = byteUnit === 'binary' ? 1024 : 1000;
  const payloadBytes = payloadKB * bytesPerKB;
  const payloadBits = payloadBytes * 8;
  const linkRateBps = nicBusBits * nicClockMHz * 1e6;
  const linkRateGbps = linkRateBps / 1e9;

  const wordsCount = payloadBits / nicBusBits;
  const clockPeriodNs = 1000 / nicClockMHz; // ns per cycle
  const singleSerializationSec = payloadBits / linkRateBps;
  const serializationHops = switchMode === 'cut-through' ? 1 : 2;
  const totalSerializationSec = singleSerializationSec * serializationHops;

  const totalFiberMeters = linkLengthMeters * 2; // Server A -> ToR -> Server B
  const propagationSec = totalFiberMeters / fiberSpeedMps;
  const totalSec = totalSerializationSec + propagationSec;
  const dominanceRatio = propagationSec > 0 ? totalSerializationSec / propagationSec : Infinity;

  return {
    payloadKB,
    byteUnit,
    bytesPerKB,
    payloadBytes,
    payloadBits,
    nicBusBits,
    nicClockMHz,
    linkRateBps,
    linkRateGbps,
    wordsCount,
    clockPeriodNs,
    singleSerializationSec,
    serializationHops,
    totalSerializationSec,
    linkLengthMeters,
    totalFiberMeters,
    fiberSpeedMps,
    propagationSec,
    totalSec,
    dominanceRatio,
    switchMode
  };
}

/**
 * Seeded Practice Variants for Q1 and Q2.
 */
export function generateQ1Variant(seed) {
  const rng = createSeededRng(seed);
  const profile = pickSeeded(rng, IB_CONSTANTS.LINK_PROFILES);
  const payloadBytes = pickSeeded(rng, [512, 1024, 2048, 4096]);
  const crossSubnet = rng() >= 0.5;
  const result = calcInfiniBandGoodput({
    signallingRateGbps: profile.signallingGbps,
    encodingKey: profile.defaultEncoding,
    payloadBytes,
    crossSubnet
  });
  return { seed, profile, result };
}

export function generateQ2Variant(seed) {
  const rng = createSeededRng(seed);
  const payloadKB = pickSeeded(rng, [4, 8, 10, 16, 32, 64]);
  const linkLengthMeters = pickSeeded(rng, [2, 3, 5, 10, 20]);
  const nicClockMHz = pickSeeded(rng, [156.25, 312.5, 625]);
  const switchMode = rng() >= 0.35 ? 'store-and-forward' : 'cut-through';
  const result = calcIntraRackLatency({
    payloadKB,
    byteUnit: 'decimal',
    nicBusBits: 64,
    nicClockMHz,
    linkLengthMeters,
    switchMode
  });
  return { seed, result };
}

/**
 * Week 2: Network Topology Metrics Calculator (Slides 12–20, Tutorial Q4 & Q7).
 * Supports: 'linear', 'ring', 'mesh2d', 'torus2d', 'kary-dcube', 'hypercube', 'fully-connected', 'binary-tree'.
 */
export function calcTopologyMetrics({
  topology = 'mesh2d',
  N = 16,
  k = 4,
  d = 2,
  wrapAround = false
} = {}) {
  switch (topology) {
    case 'linear': {
      const nodes = Math.max(2, Math.round(N));
      return {
        topology,
        label: 'Linear Array',
        nodes,
        diameter: nodes - 1,
        bisectionBw: 1,
        degree: nodes > 2 ? 2 : 1,
        links: nodes - 1,
        formulas: {
          nodes: 'N',
          diameter: 'N − 1',
          bisectionBw: '1',
          degree: '2 (max)',
          links: 'N − 1'
        },
        slideRef: 'Slide 12'
      };
    }
    case 'ring': {
      const nodes = Math.max(3, Math.round(N));
      return {
        topology,
        label: 'Ring (1D Torus)',
        nodes,
        diameter: Math.floor(nodes / 2),
        bisectionBw: 2,
        degree: 2,
        links: nodes,
        formulas: {
          nodes: 'N',
          diameter: '⌊N / 2⌋',
          bisectionBw: '2',
          degree: '2',
          links: 'N'
        },
        slideRef: 'Slide 12'
      };
    }
    case 'mesh2d': {
      const side = Math.max(2, Math.round(Math.sqrt(N)));
      const nodes = side * side;
      return {
        topology,
        label: '2D Mesh',
        nodes,
        side,
        diameter: 2 * (side - 1),
        bisectionBw: side,
        degree: 4,
        links: 2 * side * (side - 1),
        formulas: {
          nodes: 'N = n²',
          diameter: '2(√N − 1)',
          bisectionBw: '√N',
          degree: '4 (max)',
          links: '2n(n − 1)'
        },
        slideRef: 'Slide 14 · Tut Q4 & Q7'
      };
    }
    case 'torus2d': {
      const side = Math.max(2, Math.round(Math.sqrt(N)));
      const nodes = side * side;
      return {
        topology,
        label: '2D Torus',
        nodes,
        side,
        diameter: 2 * Math.floor(side / 2),
        bisectionBw: 2 * side,
        degree: 4,
        links: 2 * nodes,
        formulas: {
          nodes: 'N = n²',
          diameter: '√N (even n)',
          bisectionBw: '2√N',
          degree: '4 (uniform)',
          links: '2N'
        },
        slideRef: 'Slides 14–15'
      };
    }
    case 'kary-dcube': {
      const kk = Math.max(2, Math.round(k));
      const dd = Math.max(1, Math.round(d));
      const nodes = Math.pow(kk, dd);
      const km1 = Math.pow(kk, dd - 1);
      if (wrapAround) {
        return {
          topology,
          label: `${kk}-ary ${dd}-Cube (Torus Wrap)`,
          nodes,
          k: kk,
          d: dd,
          wrapAround: true,
          diameter: dd * Math.floor(kk / 2),
          bisectionBw: 2 * km1,
          degree: 2 * dd,
          links: dd * nodes,
          formulas: {
            nodes: 'N = kᵈ',
            diameter: 'd · ⌊k / 2⌋',
            bisectionBw: '2 · kᵈ⁻¹',
            degree: '2d',
            links: 'd · kᵈ'
          },
          slideRef: 'Slides 18–19 (mod k)'
        };
      }
      return {
        topology,
        label: `${kk}-ary ${dd}-Cube (Slide 19 Mesh)`,
        nodes,
        k: kk,
        d: dd,
        wrapAround: false,
        diameter: dd * (kk - 1),
        bisectionBw: km1,
        degree: 2 * dd,
        links: nodes * dd - dd * km1,
        formulas: {
          nodes: 'N = kᵈ',
          diameter: 'd(k − 1)',
          bisectionBw: 'kᵈ⁻¹',
          degree: '2d (max)',
          links: 'N·d − d·kᵈ⁻¹'
        },
        slideRef: 'Slide 19 · Tut Q4'
      };
    }
    case 'hypercube': {
      const dim = Math.max(1, Math.round(Math.log2(Math.max(2, N))));
      const nodes = Math.pow(2, dim);
      return {
        topology,
        label: `Hypercube (${dim}D)`,
        nodes,
        d: dim,
        diameter: dim,
        bisectionBw: Math.pow(2, dim - 1),
        degree: dim,
        links: (nodes * dim) / 2,
        formulas: {
          nodes: 'N = 2ᵈ',
          diameter: 'd = log₂ N',
          bisectionBw: '2ᵈ⁻¹ = N / 2',
          degree: 'd = log₂ N',
          links: '(N · log₂ N) / 2'
        },
        slideRef: 'Slide 17'
      };
    }
    case 'fully-connected': {
      const nodes = Math.max(2, Math.round(N));
      return {
        topology,
        label: 'Fully Connected',
        nodes,
        diameter: 1,
        bisectionBw: Math.floor((nodes * nodes) / 4),
        degree: nodes - 1,
        links: (nodes * (nodes - 1)) / 2,
        formulas: {
          nodes: 'N',
          diameter: '1',
          bisectionBw: 'N² / 4',
          degree: 'N − 1',
          links: 'N(N − 1) / 2'
        },
        slideRef: 'Slide 13'
      };
    }
    case 'binary-tree': {
      const height = Math.max(2, Math.round(Math.log2(Math.max(4, N))));
      const nodes = Math.pow(2, height) - 1; // full binary tree with H levels
      return {
        topology,
        label: `Binary Tree (H=${height})`,
        nodes,
        height,
        diameter: 2 * (height - 1),
        bisectionBw: 1,
        degree: 3,
        links: nodes - 1,
        formulas: {
          nodes: 'N = 2ᴴ − 1',
          diameter: '2(H − 1)  [Slide 20: 2 log₂n − 1]',
          bisectionBw: '1 (root bottleneck)',
          degree: '3 (internal)',
          links: 'N − 1'
        },
        slideRef: 'Slide 20'
      };
    }
    default:
      return calcTopologyMetrics({ topology: 'mesh2d', N });
  }
}

export function generateTopologyVariant(seed) {
  const rng = createSeededRng(seed);
  const choices = [
    { topology: 'mesh2d', N: pickSeeded(rng, [16, 36, 64, 100, 256]) },
    { topology: 'torus2d', N: pickSeeded(rng, [16, 36, 64, 100, 256]) },
    { topology: 'hypercube', N: pickSeeded(rng, [8, 16, 32, 64, 128]) },
    { topology: 'ring', N: pickSeeded(rng, [8, 16, 32, 64]) },
    { topology: 'kary-dcube', k: pickSeeded(rng, [4, 6, 8]), d: pickSeeded(rng, [2, 3]), wrapAround: false }
  ];
  const pick = pickSeeded(rng, choices);
  return { seed, metrics: calcTopologyMetrics(pick) };
}

/**
 * Week 2: 3-Stage Clos Digital Cross-Connect & Lee Blocking Probability (Slides 10–13, Tutorial Q3).
 */
export function calcClos3Stage({
  N = 1000,
  n = 100,
  k = 10,
  occupancyP = 0.5
} = {}) {
  const r = N / n; // number of primary/tertiary switch blocks
  const stage1Xpts = r * n * k; // = N * k
  const stage2Xpts = k * r * r; // = k * (N/n)^2
  const stage3Xpts = r * k * n; // = N * k
  const totalXpts = stage1Xpts + stage2Xpts + stage3Xpts;
  const singleStageXpts = N * N;
  const savingsFactor = singleStageXpts / totalXpts;

  const concentrationRatio = n / k; // e.g., 100/10 = 10:1
  const strictlyNonBlockingMinK = 2 * n - 1;
  const rearrangeableMinK = n;
  let nonBlockingClass = 'Blocking (k < n)';
  if (k >= strictlyNonBlockingMinK) nonBlockingClass = 'Strictly Non-Blocking (k ≥ 2n − 1)';
  else if (k >= rearrangeableMinK) nonBlockingClass = 'Rearrangeably Non-Blocking (n ≤ k < 2n − 1)';

  // Lee's approximation (Slide 10 & 23): P_B = (1 - (1 - p)^2)^k
  const pathFreeProb = Math.pow(1 - occupancyP, 2);
  const pathBusyProb = 1 - pathFreeProb;
  const blockingProb = k >= strictlyNonBlockingMinK ? 0 : Math.pow(pathBusyProb, k);
  const leeApproxBlockingProb = Math.pow(pathBusyProb, k);
  const optimalN = Math.sqrt(N / 2);

  return {
    N,
    n,
    k,
    r,
    occupancyP,
    stage1Xpts,
    stage2Xpts,
    stage3Xpts,
    totalXpts,
    singleStageXpts,
    savingsFactor,
    concentrationRatio,
    strictlyNonBlockingMinK,
    rearrangeableMinK,
    nonBlockingClass,
    pathFreeProb,
    pathBusyProb,
    blockingProb,
    leeApproxBlockingProb,
    optimalN
  };
}

export function generateQ3Variant(seed) {
  const rng = createSeededRng(seed);
  const N = pickSeeded(rng, [400, 1000, 2000]);
  const n = N === 400 ? 40 : N === 1000 ? 100 : 200;
  const k = pickSeeded(rng, [5, 10, 20, 50]);
  const occupancyP = pickSeeded(rng, [0.3, 0.4, 0.5, 0.6]);
  return { seed, result: calcClos3Stage({ N, n, k, occupancyP }) };
}

/**
 * Week 3: Intel 45nm CMOS Metal Layers (Optical Slides 14) & On-Chip Wire Resistance (Tutorial Q5).
 */
export const INTEL_45NM_LAYERS = Object.freeze([
  { id: 'M8', tNm: 720, wNm: 400, pitchNm: 810 },
  { id: 'M7', tNm: 504, wNm: 280, pitchNm: 560 },
  { id: 'M6', tNm: 324, wNm: 180, pitchNm: 360 },
  { id: 'M5', tNm: 252, wNm: 140, pitchNm: 280 },
  { id: 'M4', tNm: 216, wNm: 120, pitchNm: 240 },
  { id: 'M3', tNm: 144, wNm: 80, pitchNm: 160 },
  { id: 'M2', tNm: 144, wNm: 80, pitchNm: 160 },
  { id: 'M1', tNm: 144, wNm: 80, pitchNm: 160 }
]);

export function calcOnChipWireResistance({
  layerId = 'M8',
  lengthCm = 4,
  resistivityOhmM = 1.68e-8 // Bulk copper at 20°C (1.68e-8 Ω·m)
} = {}) {
  const layer = INTEL_45NM_LAYERS.find((l) => l.id === layerId) || INTEL_45NM_LAYERS[0];
  const lengthM = lengthCm * 1e-2;
  const areaM2 = (layer.tNm * 1e-9) * (layer.wNm * 1e-9);
  const resistanceOhm = (resistivityOhmM * lengthM) / areaM2;
  return {
    layer,
    lengthCm,
    lengthM,
    resistivityOhmM,
    areaM2,
    resistanceOhm
  };
}

/**
 * Week 3: LVDS Chip-to-Chip Transmission Line Power (Optical Slide 22, Tutorial Q6).
 * P = I_sw^2 * R_diff = V_sw^2 / (2 * Z0), independent of line length & activity factor.
 */
export function calcLvdsPower({
  swingMv = 350,
  z0Ohm = 50,
  halfPeakMode = false // false: V_sw = V_pp (350mV); true: V_sw = V_pp / 2 (175mV)
} = {}) {
  const rDiffOhm = 2 * z0Ohm;
  const vSwVolts = (halfPeakMode ? swingMv / 2 : swingMv) * 1e-3;
  const iSwAmps = vSwVolts / rDiffOhm;
  const powerWatts = (vSwVolts * vSwVolts) / rDiffOhm;
  return {
    swingMv,
    z0Ohm,
    rDiffOhm,
    halfPeakMode,
    vSwVolts,
    iSwAmps,
    powerWatts,
    powerMw: powerWatts * 1e3
  };
}

export function generateW3Variant(seed) {
  const rng = createSeededRng(seed);
  const layer = pickSeeded(rng, ['M8', 'M7', 'M6', 'M4', 'M1']);
  const lengthCm = pickSeeded(rng, [1, 2, 4, 5, 8]);
  const swingMv = pickSeeded(rng, [250, 350, 400, 500]);
  return {
    seed,
    wire: calcOnChipWireResistance({ layerId: layer, lengthCm }),
    lvds: calcLvdsPower({ swingMv, z0Ohm: 50, halfPeakMode: false })
  };
}

/**
 * Week 4: One-Way & Two-Way Time Synchronization (Time Sync Slides 11–15, W4 Tutorial Q1).
 */
export function calcTimeSyncTwoWay({
  distanceKm = 5800,
  trueOffsetMs = 12, // Subordinate ahead of Master by trueOffsetMs
  asymmetryMs = 0,   // Forward - Reverse delay asymmetry
  fiberSpeedMps = FIBER_SPEED_MPS
} = {}) {
  const oneWayDelaySec = (distanceKm * 1000) / fiberSpeedMps;
  const oneWayDelayMs = oneWayDelaySec * 1000;
  const fwdDelayMs = Math.max(0, oneWayDelayMs + asymmetryMs / 2);
  const revDelayMs = Math.max(0, oneWayDelayMs - asymmetryMs / 2);

  // Timestamps (in ms relative to t1 = 0)
  const t1 = 0;
  const t2 = t1 + fwdDelayMs + trueOffsetMs;
  const t3 = t2 + 10; // Subordinate waits 10 ms before Delay_Req
  const t4 = t3 - trueOffsetMs + revDelayMs;

  const oneWayMeasuredOffsetMs = t2 - t1; // equals trueOffset + fwdDelay (error = fwdDelay!)
  const twoWayDelayMs = ((t2 - t1) + (t4 - t3)) / 2;
  const twoWayOffsetMs = ((t2 - t1) - (t4 - t3)) / 2;
  const residualErrorMs = twoWayOffsetMs - trueOffsetMs; // equals asymmetry / 2

  return {
    distanceKm,
    oneWayDelaySec,
    oneWayDelayMs,
    fwdDelayMs,
    revDelayMs,
    trueOffsetMs,
    asymmetryMs,
    t1,
    t2,
    t3,
    t4,
    oneWayMeasuredOffsetMs,
    twoWayDelayMs,
    twoWayOffsetMs,
    residualErrorMs
  };
}

/**
 * Week 4: Unix Epoch UTC to TAI conversion (W4 Tutorial Q2).
 */
export function calcUnixEpochToTai({
  year = 2024,
  month = 1,
  day = 1,
  hour = 0,
  minute = 10,
  second = 0,
  millisecond = 50,
  leapSecondsSince1970 = 27
} = {}) {
  // Count full years from 1970 to year - 1 using the tutorial's divisible-by-4 rule
  let leapYears = 0;
  let regularYears = 0;
  for (let y = 1970; y < year; y++) {
    if (y % 4 === 0) leapYears += 1;
    else regularYears += 1;
  }
  const monthDays = [31, year % 4 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let daysInYear = day - 1;
  for (let m = 0; m < month - 1; m++) daysInYear += monthDays[m];

  const totalDays = leapYears * 366 + regularYears * 365 + daysInYear;
  const utcSeconds = totalDays * 86400 + hour * 3600 + minute * 60 + second;
  const nanoseconds = millisecond * 1_000_000;
  const taiSeconds = utcSeconds + leapSecondsSince1970;

  return {
    leapYears,
    regularYears,
    totalDays,
    utcSeconds,
    nanoseconds,
    leapSecondsSince1970,
    taiSeconds
  };
}

/**
 * Week 4: IPv4 CIDR & Subnet Mask Calculator (Routing Slides 3–5, W4 Tutorial Q4).
 */
export function calcIpv4Cidr({
  baseIp = '192.168.1.128',
  prefixLen = 25
} = {}) {
  const p = Math.min(30, Math.max(8, Math.round(prefixLen)));
  const octets = baseIp.split('.').map((x) => Math.min(255, Math.max(0, Number(x) || 0)));
  const ipInt = (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
  const maskInt = p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0;
  const netInt = (ipInt & maskInt) >>> 0;
  const hostBits = 32 - p;
  const totalAddresses = Math.pow(2, hostBits);
  const bcastInt = (netInt + totalAddresses - 1) >>> 0;

  const intToIp = (num) =>
    [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join('.');

  return {
    prefixLen: p,
    hostBits,
    totalAddresses,
    usableHosts: Math.max(0, totalAddresses - 2),
    networkAddress: intToIp(netInt),
    broadcastAddress: intToIp(bcastInt),
    subnetMask: intToIp(maskInt),
    cidr: `${intToIp(netInt)}/${p}`,
    maskBinary: maskInt.toString(2).padStart(32, '0')
  };
}

/**
 * Week 4: OSPF Dijkstra Shortest-Path Tree (Routing Slides 24–25, W4 Tutorial Q5).
 */
export function runDijkstra(nodeIds, edges, sourceId) {
  const dist = {};
  const prev = {};
  const unvisited = new Set(nodeIds);
  nodeIds.forEach((id) => {
    dist[id] = id === sourceId ? 0 : Infinity;
    prev[id] = null;
  });

  while (unvisited.size > 0) {
    let u = null;
    let best = Infinity;
    for (const id of unvisited) {
      if (dist[id] < best) {
        best = dist[id];
        u = id;
      }
    }
    if (u === null) break;
    unvisited.delete(u);

    edges.forEach((e) => {
      const v = e.u === u ? e.v : e.v === u ? e.u : null;
      if (v && unvisited.has(v)) {
        const alt = dist[u] + e.cost;
        if (alt < dist[v]) {
          dist[v] = alt;
          prev[v] = u;
        }
      }
    });
  }

  return { dist, prev };
}

/**
 * Week 7: Cache Eviction Simulator (FIFO, LRU, LFU, Belady MIN) & AMAT (Caching Slides 31–48).
 */
export function simulateCachePolicy({
  trace = ['A', 'B', 'C', 'A', 'D', 'B', 'E', 'A', 'B', 'C', 'D', 'E'],
  capacity = 3,
  policy = 'lru' // 'fifo' | 'lru' | 'lfu' | 'belady'
} = {}) {
  const cap = Math.max(1, Math.min(8, Math.round(capacity)));
  const slots = []; // items currently in cache
  const freq = new Map();
  const lastUsed = new Map();
  const insertedAt = new Map();
  const steps = [];
  let hits = 0;
  let misses = 0;

  trace.forEach((key, idx) => {
    const isHit = slots.includes(key);
    let evicted = null;

    if (isHit) {
      hits += 1;
      freq.set(key, (freq.get(key) || 0) + 1);
      lastUsed.set(key, idx);
    } else {
      misses += 1;
      if (slots.length >= cap) {
        let victimIdx = 0;
        if (policy === 'fifo') {
          let oldest = Infinity;
          slots.forEach((s, i) => {
            if ((insertedAt.get(s) ?? 0) < oldest) {
              oldest = insertedAt.get(s) ?? 0;
              victimIdx = i;
            }
          });
        } else if (policy === 'lru') {
          let oldest = Infinity;
          slots.forEach((s, i) => {
            if ((lastUsed.get(s) ?? -1) < oldest) {
              oldest = lastUsed.get(s) ?? -1;
              victimIdx = i;
            }
          });
        } else if (policy === 'lfu') {
          let minF = Infinity;
          let oldest = Infinity;
          slots.forEach((s, i) => {
            const f = freq.get(s) || 0;
            const lu = lastUsed.get(s) ?? -1;
            if (f < minF || (f === minF && lu < oldest)) {
              minF = f;
              oldest = lu;
              victimIdx = i;
            }
          });
        } else if (policy === 'belady') {
          let farthest = -1;
          slots.forEach((s, i) => {
            const nextUse = trace.indexOf(s, idx + 1);
            const dist = nextUse === -1 ? Infinity : nextUse;
            if (dist > farthest) {
              farthest = dist;
              victimIdx = i;
            }
          });
        }
        evicted = slots[victimIdx];
        slots.splice(victimIdx, 1);
      }
      slots.push(key);
      insertedAt.set(key, idx);
      lastUsed.set(key, idx);
      freq.set(key, (freq.get(key) || 0) + 1);
    }

    steps.push({
      step: idx + 1,
      key,
      hit: isHit,
      evicted,
      slots: [...slots]
    });
  });

  const total = trace.length || 1;
  const hitRate = hits / total;
  const missRate = misses / total;
  return { policy, capacity: cap, trace, hits, misses, hitRate, missRate, steps };
}

export function calcAmat({ hitTimeNs = 1, missPenaltyNs = 50, missRate = 0.25 } = {}) {
  return hitTimeNs + missRate * missPenaltyNs;
}

/* ---------- Display Formatters ---------- */
export function fmtNumber(val, decimals = 2) {
  if (!Number.isFinite(val)) return '—';
  return Number(val).toFixed(decimals);
}

export function fmtPercent(ratio, decimals = 2) {
  if (!Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(decimals)}%`;
}

export function fmtDurationSec(sec) {
  if (!Number.isFinite(sec)) return '—';
  const abs = Math.abs(sec);
  if (abs >= 1e-3) return `${(sec * 1e3).toFixed(3)} ms`;
  if (abs >= 1e-6) return `${(sec * 1e6).toFixed(3)} µs`;
  return `${(sec * 1e9).toFixed(1)} ns`;
}

export function fmtRateGbps(gbps) {
  if (!Number.isFinite(gbps)) return '—';
  return `${gbps.toFixed(2)} Gb/s`;
}
