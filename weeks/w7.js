import {
  simulateCachePolicy,
  calcAmat,
  fmtPercent,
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
   Lab 1 — Step-by-Step Cache Eviction Simulator (FIFO vs LRU vs LFU vs Belady)
   ========================================================================== */

const TRACE_PRESETS = {
  slide42: {
    label: 'Slide 42 Example (D,B,C,A,D,E,F,B,D,E,C,A)',
    trace: ['D', 'B', 'C', 'A', 'D', 'E', 'F', 'B', 'D', 'E', 'C', 'A']
  },
  locality: {
    label: 'Locality Trace (A,B,C,A,D,B,E,A,B,C,D,E)',
    trace: ['A', 'B', 'C', 'A', 'D', 'B', 'E', 'A', 'B', 'C', 'D', 'E']
  },
  belady: {
    label: 'Belady\'s Anomaly (1,2,3,4,1,2,5,1,2,3,4,5)',
    trace: ['1', '2', '3', '4', '1', '2', '5', '1', '2', '3', '4', '5']
  }
};

function mountLab1CacheSim(container) {
  const state = {
    preset: 'slide42',
    policy: 'lru',
    capacity: 4,
    hitTimeNs: 1,
    missPenaltyNs: 50
  };

  const svgHost = el('div', { class: 'svg-stage' });
  const metricsHost = el('div', { class: 'metrics-strip' });
  const workingHost = el('div');

  const presetCtrl = createSegmentedControl({
    label: 'Access Trace Preset',
    value: 'slide42',
    options: [
      { label: 'Slide 42 (Cap 4)', value: 'slide42' },
      { label: 'Locality (A..E)', value: 'locality' },
      { label: 'Belady\'s Anomaly', value: 'belady' }
    ],
    onChange: (v) => {
      state.preset = v;
      render();
    }
  });

  const policyCtrl = createSegmentedControl({
    label: 'Eviction Policy (Slides 40–47)',
    value: 'lru',
    options: [
      { label: 'FIFO', value: 'fifo' },
      { label: 'LRU', value: 'lru' },
      { label: 'LFU (extra)', value: 'lfu' },
      { label: 'Belady MIN (extra)', value: 'belady' }
    ],
    onChange: (v) => {
      state.policy = v;
      render();
    }
  });

  const capCtrl = createRangeControl({
    label: 'Cache Capacity (Slots)',
    min: 2,
    max: 5,
    step: 1,
    value: 4,
    formatValue: (v) => `${v} slots`,
    onInput: (v) => {
      state.capacity = v;
      render();
    }
  });

  function render() {
    const trace = TRACE_PRESETS[state.preset].trace;
    const sim = simulateCachePolicy({ trace, capacity: state.capacity, policy: state.policy });
    const amat = calcAmat({ hitTimeNs: state.hitTimeNs, missPenaltyNs: state.missPenaltyNs, missRate: sim.missRate });

    const cmp = ['fifo', 'lru', 'lfu', 'belady'].map((pol) => {
      const r = simulateCachePolicy({ trace, capacity: state.capacity, policy: pol });
      return `${pol.toUpperCase()}: ${r.hits}/${trace.length} hits (${fmtPercent(r.hitRate, 1)})`;
    });

    clearNode(svgHost);
    const cellW = 54;
    const startX = 76;
    const svgH = 74 + state.capacity * 28 + 30;
    const svg = svgEl('svg', { viewBox: `0 0 760 ${svgH}`, role: 'img', 'aria-label': `Cache trace table for ${state.policy.toUpperCase()} with ${state.capacity} slots` });

    svg.appendChild(svgEl('text', { x: 14, y: 24, fill: 'var(--ink-muted)', 'font-size': 11.5, 'font-weight': 700, text: 'Req' }));
    svg.appendChild(svgEl('text', { x: 14, y: 50, fill: 'var(--ink-muted)', 'font-size': 11.5, 'font-weight': 700, text: 'Result' }));
    for (let s = 0; s < state.capacity; s++) {
      svg.appendChild(svgEl('text', { x: 14, y: 80 + s * 28, fill: 'var(--ink-muted)', 'font-size': 11, 'font-family': 'var(--font-mono)', text: `Slot ${s + 1}` }));
    }

    sim.steps.forEach((st, idx) => {
      const x = startX + idx * cellW;
      svg.appendChild(svgEl('rect', { x, y: 8, width: cellW - 4, height: 22, rx: 4, fill: 'var(--surface-alt)', stroke: 'var(--border-strong)' }));
      svg.appendChild(svgEl('text', { x: x + (cellW - 4) / 2, y: 23, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12, 'font-family': 'var(--font-mono)', 'font-weight': 700, text: st.key }));

      const pillFill = st.hit ? 'var(--teal)' : 'var(--amber)';
      svg.appendChild(svgEl('rect', { x, y: 34, width: cellW - 4, height: 22, rx: 4, fill: pillFill }));
      svg.appendChild(svgEl('text', { x: x + (cellW - 4) / 2, y: 49, 'text-anchor': 'middle', fill: 'var(--accent-ink)', 'font-size': 10.5, 'font-family': 'var(--font-mono)', 'font-weight': 700, text: st.hit ? 'HIT' : 'MISS' }));

      for (let s = 0; s < state.capacity; s++) {
        const val = st.slots[s] ?? '—';
        const isCurrent = val === st.key;
        svg.appendChild(
          svgEl('rect', {
            x,
            y: 64 + s * 28,
            width: cellW - 4,
            height: 22,
            rx: 4,
            fill: isCurrent ? 'var(--surface-tint)' : 'var(--surface)',
            stroke: isCurrent ? 'var(--accent)' : 'var(--border-strong)'
          })
        );
        svg.appendChild(
          svgEl('text', {
            x: x + (cellW - 4) / 2,
            y: 79 + s * 28,
            'text-anchor': 'middle',
            fill: 'var(--ink)',
            'font-size': 11.5,
            'font-family': 'var(--font-mono)',
            'font-weight': isCurrent ? 800 : 500,
            text: val
          })
        );
      }

      if (st.evicted) {
        svg.appendChild(
          svgEl('text', {
            x: x + (cellW - 4) / 2,
            y: 78 + state.capacity * 28,
            'text-anchor': 'middle',
            fill: 'var(--crimson)',
            'font-size': 11,
            'font-family': 'var(--font-mono)',
            'font-weight': 700,
            text: `−${st.evicted}`
          })
        );
      }
    });

    svgHost.appendChild(svg);

    clearNode(metricsHost);
    metricsHost.appendChild(createMetricBox('Cache Hits', `${sim.hits} / ${trace.length}`, `Hit Ratio = ${fmtPercent(sim.hitRate, 1)}`, 'is-primary'));
    metricsHost.appendChild(createMetricBox('Cache Misses', `${sim.misses} / ${trace.length}`, `Miss Ratio = ${fmtPercent(sim.missRate, 1)}`, 'is-amber'));
    metricsHost.appendChild(createMetricBox('AMAT (extra, 1/50ns)', `${fmtNumber(amat, 2)} ns`, 'T_hit + MissRate × T_miss'));

    clearNode(workingHost);
    workingHost.appendChild(
      createWorkingPanel(
        'Policy Comparison & LRU O(1) Implementation (Slides 41–47)',
        [
          `All policies at capacity ${state.capacity}: ${cmp.join('    ')}`,
          `Slide 42 Check (Capacity 4 on D,B,C,A,D,E,F,B,D,E,C,A): LRU = 3/12 hits (25%), FIFO = 2/12 hits (16.7%).`,
          `LRU Data Structure [Slides 44–47]: Hash Map (O(1) lookup) + Doubly-Linked List (promote hit to MRU head in O(1); evict LRU tail in O(1)).`
        ],
        state.preset === 'belady' && state.policy === 'fifo'
          ? 'Belady\'s Anomaly (beyond slides): Under FIFO on this trace, increasing Capacity 3 → 4 INCREASES misses from 9 to 10! Stack algorithms like LRU never suffer Belady\'s anomaly.'
          : 'Note: FIFO & LRU are core slide algorithms (Slides 41–47); LFU, Belady MIN & AMAT are included as helpful bonus comparisons.'
      )
    );
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 1: Cache Eviction Simulator (Slides 31–48)' }),
      el('h3', { class: 'lab-title', text: 'Step-by-Step Cache Replacement & AMAT Lab' })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [presetCtrl.element, policyCtrl.element, capCtrl.element]);
  container.appendChild(el('section', { class: 'lab-card', id: 'lab-cache-sim' }, [header, controls, svgHost, metricsHost, workingHost]));
  render();
}

/* ==========================================================================
   Lab 2 — Cache Setups & Distributed CDN Admission Policies (Slides 17–20, 62–68)
   ========================================================================== */

const CDN_POLICIES = {
  lce: {
    label: 'Leave Copy Everywhere (LCE)',
    redundancy: 'High (duplicates every object at every hop)',
    diversity: 'Low (all caches store the same popular head)',
    desc: 'Every cache along the delivery path (Origin → Regional → Edge) admits every passing object. Simple, but wastes capacity on duplicate copies and one-hit wonders.'
  },
  random: {
    label: 'Random (1 Node Along Path — Slide 66)',
    redundancy: 'Zero duplication per request (cached once)',
    diversity: 'High (each request stored at one randomly selected PoP)',
    desc: 'Caches the object only ONCE at a single randomly chosen node along the delivery path, preventing duplicate copies across tiers.'
  },
  prob: {
    label: 'Probabilistic (Cache w/ Prob p — Slide 66)',
    redundancy: 'Low (tunable via admission probability p)',
    diversity: 'High (filters one-hit wonders statistically)',
    desc: 'Each cache along the path independently admits the object with probability p, reducing churn and spreading distinct items across the network.'
  },
  centrality: {
    label: 'Centrality / Closeness-to-User (Slide 66)',
    redundancy: 'Targeted (strategic placement)',
    diversity: 'High (places items at high-centrality hubs or closest edge PoP)',
    desc: 'Caches selectively at topologically central hubs (maximizing shared hits across paths) or closest to end users (minimizing edge latency).'
  }
};

function mountLab2CdnAdmission(container) {
  const state = { policy: 'lce' };
  const svgHost = el('div', { class: 'svg-stage' });
  const detailHost = el('div');

  const polCtrl = createSegmentedControl({
    label: 'Distributed Network Cache Admission Policy (Slide 66)',
    value: 'lce',
    options: [
      { label: 'Leave Copy Everywhere', value: 'lce' },
      { label: 'Random (1 Node)', value: 'random' },
      { label: 'Probabilistic (p)', value: 'prob' },
      { label: 'Centrality / Edge', value: 'centrality' }
    ],
    onChange: (v) => {
      state.policy = v;
      render();
    }
  });

  function render() {
    const p = CDN_POLICIES[state.policy];
    clearNode(svgHost);
    const svg = svgEl('svg', { viewBox: '0 0 760 140', role: 'img', 'aria-label': `CDN cache admission diagram for ${p.label}` });

    const nodes = [
      { x: 20, label: 'Origin Server', sub: 'Full catalog', mode: 'origin' },
      { x: 210, label: 'Regional PoP', sub: state.policy === 'lce' ? 'Caches copy' : state.policy === 'random' ? 'Selected (1×)' : state.policy === 'prob' ? 'Caches w/ prob p' : 'High centrality', mode: state.policy === 'lce' || state.policy === 'random' ? 'cached' : state.policy === 'prob' ? 'prob' : 'cached' },
      { x: 400, label: 'Edge PoP (Fastly)', sub: state.policy === 'lce' ? 'Caches copy' : state.policy === 'random' ? 'Skipped' : state.policy === 'prob' ? 'Caches w/ prob p' : 'Closest to user', mode: state.policy === 'lce' || state.policy === 'centrality' ? 'cached' : state.policy === 'prob' ? 'prob' : 'plain' },
      { x: 590, label: 'End User', sub: 'Low latency', mode: 'plain' }
    ];

    for (let i = 0; i < nodes.length - 1; i++) {
      const x1 = nodes[i].x + 140;
      const x2 = nodes[i + 1].x - 6;
      svg.appendChild(svgEl('line', { x1, y1: 70, x2, y2: 70, stroke: 'var(--accent)', 'stroke-width': 2.5 }));
      svg.appendChild(svgEl('polygon', { points: `${nodes[i + 1].x},70 ${nodes[i + 1].x - 9},65 ${nodes[i + 1].x - 9},75`, fill: 'var(--accent)' }));
    }

    nodes.forEach((n) => {
      const fill = n.mode === 'cached' || n.mode === 'origin' ? 'var(--surface-tint)' : n.mode === 'prob' ? 'var(--surface-amber)' : 'var(--surface)';
      const stroke = n.mode === 'cached' || n.mode === 'origin' ? 'var(--accent)' : n.mode === 'prob' ? 'var(--amber)' : 'var(--ink-muted)';
      svg.appendChild(
        svgEl('rect', {
          x: n.x,
          y: 34,
          width: 140,
          height: 72,
          rx: 8,
          fill,
          stroke,
          'stroke-width': 1.75,
          'stroke-dasharray': n.mode === 'prob' ? '5 3' : null
        })
      );
      svg.appendChild(svgEl('text', { x: n.x + 70, y: 64, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12, 'font-weight': 700, text: n.label }));
      svg.appendChild(svgEl('text', { x: n.x + 70, y: 86, 'text-anchor': 'middle', fill: 'var(--ink-muted)', 'font-size': 11, text: n.sub }));
    });
    svgHost.appendChild(svg);

    clearNode(detailHost);
    detailHost.appendChild(
      createWorkingPanel(
        p.label,
        [
          `Redundancy across tiers: ${p.redundancy}`,
          `Catalog diversity: ${p.diversity}`,
          `Mechanism: ${p.desc}`
        ],
        'Exam Key [Slides 66–67]: When the content population is vastly larger than cache capacity, admission (insertion) policy is just as critical as eviction policy!'
      )
    );
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 2: Distributed Caching & CDNs (Slides 62–68)' }),
      el('h3', { class: 'lab-title', text: 'CDN Cache Admission Policy Explorer' })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [polCtrl.element]);
  container.appendChild(el('section', { class: 'lab-card', id: 'lab-cdn-admission' }, [header, controls, svgHost, detailHost]));
  render();
}

/* ==========================================================================
   Week 7 Exported Module
   ========================================================================== */

export const week7 = {
  id: 'w7',
  number: 7,
  shortLabel: 'W7',
  ready: true,
  title: 'Caching Concepts, Eviction Algorithms & CDNs',
  subtitle: '5 caching benefits & 3 setups (at-the-side, embedded, in-front), CPU–memory gap, FIFO vs. LRU (hash map + doubly-linked list), consistency & CDN admission policies (Slides 1–69).',

  summaryBlocks: [
    {
      heading: '1. Caching Benefits, Setups & Memory Hierarchy (Slides 4–29)',
      bullets: [
        'Five main benefits (Slide 13): (1) Improve application performance (RAM >> disk/SSD), (2) Increase read throughput / IOPS, (3) Reduce load on backend systems, (4) Reduce overall system cost, (5) Predictable performance during load spikes.',
        'Three cache setups (Slides 17–20): At-the-side (cache-aside: app checks cache, falls back to DB), Embedded (cache built inside the component), In-front (reverse proxy/CDN with the same API as origin).',
        'CPU–Memory Gap (Slides 23–27): CPU is >20× faster than DRAM; SRAM is much faster than DRAM but ~100× more expensive → multi-level hierarchy (Registers → L1/L2/L3 SRAM → DRAM → SSD → HDD). SSDs vs. HDDs: no moving parts, faster, lower power, more rugged.'
      ]
    },
    {
      heading: '2. Cache Operations, Eviction Policies, Consistency & CDNs (Slides 31–68)',
      bullets: [
        'Cold cache starts empty → initial requests are compulsory misses. Consistency challenge: cached copies can become stale when origin updates → managed via TTL (Time-To-Live) expiry or explicit invalidation.',
        'Eviction policies: FIFO (evicts oldest inserted; Slide 41), LRU (evicts Least Recently Used; implemented in O(1) with a Hash Map + Doubly-Linked List — Slides 42–47).',
        'Data Centre & CDN Caching (Slides 51–68): Single mega-server does not scale → distributed server-side caches + Internet CDNs (e.g., Fastly) serving content at the network edge.',
        'Admission (Insertion) Policies (Slides 66–67): Leave Copy Everywhere vs. Random (cache once at 1 random node) vs. Probabilistic (prob p) vs. Centrality / Closeness-to-User — critical when total content population >> cache size.'
      ]
    }
  ],

  citedFacts: [
    { label: '5 Caching Benefits', value: 'Perf, IOPS, Load, Cost, Predict.', note: 'All 5 listed on Slide 13' },
    { label: 'CPU–Memory Gap', value: 'CPU >20× DRAM', note: 'SRAM faster than DRAM but ~100× more expensive (Slide 24)' },
    { label: '3 Cache Setups', value: 'Side, Embedded, Front', note: 'Cache-aside, internal, or transparent proxy (Slides 17–20)' },
    { label: 'LRU Implementation', value: 'Hash Map + DLL, O(1)', note: 'Slide 42 trace (cap 4): LRU 3/12 vs FIFO 2/12 (Slides 44–47)' },
    { label: 'CDN Admission (Slide 66)', value: 'LCE, Random, Prob, Central.', note: 'Crucial when content population >> cache storage (Slides 66–67)' },
    { label: 'Real-World Edge CDN', value: 'Fastly (Slide 68)', note: 'Caching + compute at the edge of the Internet' }
  ],

  labs: [mountLab1CacheSim, mountLab2CdnAdmission],

  tutorials: [
    {
      code: 'Exam Practice: W7 Q1',
      title: 'FIFO vs. LRU Hand-Trace, O(1) LRU Structure & AMAT Calculation',
      prompt: 'Trace the request sequence A, B, C, A, D, B, E on a 3-slot empty cache under (a) FIFO and (b) LRU. Then explain how LRU achieves O(1) lookup and eviction, and compute AMAT if T_hit = 1 ns and T_miss = 50 ns for LRU.',
      steps: [
        '1. FIFO (3 slots): A(M)[A], B(M)[A,B], C(M)[A,B,C], A(H)[A,B,C], D(M, evict A)[B,C,D], B(H)[B,C,D], E(M, evict B)[C,D,E] → 2 hits, 5 misses (28.6% hit rate).',
        '2. LRU (3 slots): A(M)[A], B(M)[A,B], C(M)[A,B,C], A(H → MRU)[B,C,A], D(M, evict B)[C,A,D], B(M, evict C)[A,D,B], E(M, evict A)[D,B,E] → 1 hit, 6 misses (14.3% hit rate).',
        '3. O(1) LRU: Combine a Hash Map (key → list node pointer for O(1) lookup) with a Doubly-Linked List (move hit node to MRU head in O(1); evict LRU tail in O(1)).',
        '4. AMAT (LRU): 1 ns + (6/7 × 50 ns) = 1 + 42.86 = 43.86 ns (vs. 50 ns uncached).'
      ],
      trapWarning: 'Under LRU, a cache HIT refreshes the item to the Most-Recently-Used head; under FIFO, a cache HIT does NOT change queue order!'
    }
  ],

  cards: [
    {
      id: 'w7.cmp.setups.01',
      weekId: 'w7',
      type: 'compare',
      tag: 'Compare: Slides 17–20',
      prompt: 'Compare At-the-Side, Embedded, and In-Front caching architectures.',
      headers: ['Setup', 'Placement', 'Key Behavior'],
      rows: [
        ['At-the-Side', 'Beside the app', 'App explicitly queries cache; on miss fetches backend & populates'],
        ['Embedded', 'Inside the component', 'Managed internally (DB buffer pool, CPU L1/L2)'],
        ['In-Front (Proxy)', 'In front of backend', 'Exposes same API; transparent to caller (CDN/reverse proxy)']
      ]
    },
    {
      id: 'w7.draw.lru-dll.01',
      image: './images/cards/w7-lru-cache.webp',
      imageAlt: 'O(1) LRU Cache data structure combining a Hash Map with direct pointers into a Doubly-Linked List from MRU Head to LRU Tail.',
      weekId: 'w7',
      type: 'blank-page',
      tag: 'Blank-Page Draw: Slides 44–45',
      prompt: 'Draw the O(1) LRU cache data structure combining a Hash Map and a Doubly-Linked List.',
      rubric: [
        'Hash Map mapping keys → pointers to Doubly-Linked List nodes (O(1) lookup)',
        'Doubly-Linked List ordered from Most Recently Used (head) to Least Recently Used (tail)',
        'Head and Tail pointers maintained for O(1) promote/evict'
      ]
    },
    {
      id: 'w7.fact.lru-ops.01',
      weekId: 'w7',
      type: 'qa',
      tag: 'LRU Ops: Slides 46–47',
      prompt: 'In an O(1) LRU cache, what happens on (a) a Cache Hit and (b) a Cache Miss when full?',
      answer: 'Hit: look up node in Hash Map, unlink it, and move it to the MRU head. Full Miss: remove the LRU tail node, delete its Hash Map key, and insert the new node at MRU head.'
    },
    {
      id: 'w7.cmp.fifo-lru-lfu.01',
      weekId: 'w7',
      type: 'compare',
      tag: 'Compare: Slides 40–47',
      prompt: 'Compare FIFO, LRU, and LFU cache eviction policies.',
      headers: ['Policy', 'Evicts', 'Key Trade-Off'],
      rows: [
        ['FIFO', 'Oldest inserted', 'Simple queue; can suffer Belady\'s anomaly'],
        ['LRU', 'Least Recently Used', 'Exploits temporal locality; vulnerable to scans'],
        ['LFU', 'Least Frequently Used', 'Keeps hot items; slow to adapt to popularity shifts']
      ]
    },
    {
      id: 'w7.fact.belady.01',
      weekId: 'w7',
      type: 'qa',
      tag: 'Eviction: Slide 41',
      prompt: 'What is Belady\'s anomaly, and which policy exhibits it?',
      answer: 'Increasing cache capacity actually causes MORE cache misses on certain traces. FIFO can suffer Belady\'s anomaly (LRU does not, because it has the stack property).'
    },
    {
      id: 'w7.fact.benefits.01',
      weekId: 'w7',
      type: 'qa',
      tag: 'Benefits: Slide 13',
      prompt: 'State the 5 benefits of caching highlighted on Slide 13.',
      answer: '1. Faster app performance (RAM >> disk/SSD), 2. Higher read throughput/IOPS, 3. Lower backend load, 4. Lower total system cost, 5. Predictable latency during spikes.'
    },
    {
      id: 'w7.fact.consistency.01',
      weekId: 'w7',
      type: 'qa',
      tag: 'Consistency: Caching',
      prompt: 'Compare TTL vs. explicit invalidation for handling cache staleness.',
      answer: 'TTL auto-expires keys after a fixed window (simple, bounded staleness); explicit invalidation purges/updates keys immediately on writes (stronger freshness, higher coordination cost).'
    },
    {
      id: 'w7.fact.admission.01',
      weekId: 'w7',
      type: 'qa',
      tag: 'CDN Admission: Slide 66',
      prompt: 'Why are cache admission policies needed in distributed CDNs?',
      answer: 'When the content population is much larger than cache capacity (long tail / one-hit wonders), admitting every request thrashes the cache and evicts genuinely hot items.'
    },
    {
      id: 'w7.fact.admission-lce-rand.01',
      weekId: 'w7',
      type: 'qa',
      tag: 'CDN Admission: Slide 67',
      prompt: 'Compare Leave Copy Everywhere (LCE) vs. Random (1-node) CDN admission.',
      answer: 'LCE caches an object at every hop along the delivery path (high redundancy, wastes space); Random caches it at just 1 randomly chosen node along the path.'
    },
    {
      id: 'w7.fact.admission-prob-cent.01',
      weekId: 'w7',
      type: 'qa',
      tag: 'CDN Admission: Slide 67',
      prompt: 'How do Probabilistic and Centrality/Closeness CDN admission policies decide where to cache?',
      answer: 'Probabilistic admits each object with probability p (filtering one-hit wonders); Centrality/Closeness places copies at topologically central hubs or edge PoPs closest to users.'
    }
  ]
};
