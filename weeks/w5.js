import {
  el,
  svgEl,
  clearNode,
  createSegmentedControl,
  createWorkingPanel
} from '../js/ui.js';

/* ==========================================================================
   Lab 1 — CPU Virtualization & Protection Rings Explorer (Slides 11–32)
   ========================================================================== */

const VIRT_MODES = {
  native: {
    label: 'Native OS (No VMM)',
    layers: [
      { y: 18, h: 46, fill: 'var(--surface)', stroke: 'var(--ink-muted)', title: 'Ring 3 · User Applications', sub: 'Unprivileged execution' },
      { y: 76, h: 48, fill: 'var(--surface-tint)', stroke: 'var(--accent)', title: 'Ring 0 · Operating System Kernel', sub: 'Full hardware access (interrupts, MMU, I/O)' },
      { y: 136, h: 36, fill: 'var(--surface-alt)', stroke: 'var(--ink-muted)', title: 'Physical Hardware (CPU, RAM, NIC)', sub: '' }
    ],
    outcomes: {
      alu: { path: 'Runs directly on CPU in Ring 3 (zero trap overhead).', safe: true },
      syscall: { path: 'Software interrupt traps Ring 3 → Ring 0 OS Kernel → executes service → returns to Ring 3.', safe: true },
      priv: { path: 'OS Kernel executes privileged instruction directly in Ring 0.', safe: true },
      popf: { path: 'OS Kernel executes POPF in Ring 0 and updates all EFLAGS including the Interrupt Flag (IF).', safe: true }
    }
  },
  trap: {
    label: 'Trap-and-Emulate (Naive)',
    layers: [
      { y: 14, h: 44, fill: 'var(--surface)', stroke: 'var(--ink-muted)', title: 'Ring 3 · Guest User Apps', sub: 'Unprivileged (Ring 2 = Guest Drivers)' },
      { y: 66, h: 44, fill: 'var(--surface-amber)', stroke: 'var(--amber)', title: 'Ring 1 · De-privileged Guest OS Kernel', sub: 'Thinks it owns hardware' },
      { y: 118, h: 46, fill: 'var(--surface-tint)', stroke: 'var(--accent)', title: 'Ring 0 · Bare-Metal VMM / Hypervisor', sub: 'Traps & emulates privileged ops + Shadow Page Tables' },
      { y: 172, h: 34, fill: 'var(--surface-alt)', stroke: 'var(--ink-muted)', title: 'Physical Hardware (CPU, MMU, I/O)', sub: '' }
    ],
    outcomes: {
      alu: { path: 'Runs directly on bare metal at native speed in Ring 3.', safe: true },
      syscall: { path: 'Ring 3 → traps to Ring 0 VMM → dispatched to Ring 1 Guest OS.', safe: true },
      priv: { path: 'Guest OS (Ring 1) runs privileged op → hardware TRAP to Ring 0 VMM → VMM safely emulates!', safe: true },
      popf: { path: 'BROKEN on classic x86! POPF pops EFLAGS, but outside Ring 0 the Interrupt Flag (IF) change is silently ignored and nothing traps to the VMM (Slide 26)!', safe: false }
    }
  },
  bintrans: {
    label: 'Binary Translation (Slide 27)',
    layers: [
      { y: 14, h: 44, fill: 'var(--surface)', stroke: 'var(--ink-muted)', title: 'Ring 3 · Guest User Apps', sub: 'Direct execution (Ring 2 = Guest Drivers)' },
      { y: 66, h: 44, fill: 'var(--surface-amber)', stroke: 'var(--amber)', title: 'Ring 1 · Unmodified Guest OS (Scanned Basic Blocks)', sub: 'Sensitive ops rewritten dynamically & cached' },
      { y: 118, h: 46, fill: 'var(--surface-tint)', stroke: 'var(--accent)', title: 'Ring 0 · VMM + Translation Cache', sub: 'Replaces POPF with safe emulation; runs near-native once cached' },
      { y: 172, h: 34, fill: 'var(--surface-alt)', stroke: 'var(--ink-muted)', title: 'Physical Hardware (CPU, MMU, I/O)', sub: '' }
    ],
    outcomes: {
      alu: { path: 'User-mode code runs directly on CPU (no translation needed).', safe: true },
      syscall: { path: 'Handled via VMM trap/reflection into translated Guest OS.', safe: true },
      priv: { path: 'Rewritten or trapped cleanly to VMM Ring 0.', safe: true },
      popf: { path: 'FIXED! VMM scans Guest OS basic blocks at runtime, rewrites POPF into a safe emulation sequence, and caches translated blocks to run at near-native speed (Slide 27).', safe: true }
    }
  },
  para: {
    label: 'Paravirtualization (Slide 28)',
    layers: [
      { y: 14, h: 44, fill: 'var(--surface)', stroke: 'var(--ink-muted)', title: 'Ring 3 · Guest User Apps', sub: 'Unmodified apps (Ring 2 = Guest Drivers)' },
      { y: 66, h: 44, fill: 'var(--surface-amber)', stroke: 'var(--amber)', title: 'Ring 1 · Modified Guest OS (e.g., Xen PV)', sub: 'Calls explicit VMM hypercalls' },
      { y: 118, h: 46, fill: 'var(--surface-tint)', stroke: 'var(--accent)', title: 'Ring 0 · Type 1 Hypervisor (Hypercall API)', sub: 'No binary translation overhead' },
      { y: 172, h: 34, fill: 'var(--surface-alt)', stroke: 'var(--ink-muted)', title: 'Physical Hardware (CPU, MMU, I/O)', sub: '' }
    ],
    outcomes: {
      alu: { path: 'Runs directly on CPU at native speed.', safe: true },
      syscall: { path: 'Guest OS uses fast hypercalls for page-table/interrupt updates.', safe: true },
      priv: { path: 'Guest OS invokes explicit hypercall API instead of trapping.', safe: true },
      popf: { path: 'FIXED! Guest OS source code is modified ahead of time to replace POPF with an explicit VMM hypercall (Slide 28) — fast, but requires OS source access.', safe: true }
    }
  },
  type2: {
    label: 'Type 2 · Hosted Hypervisor (Slide 31)',
    layers: [
      { y: 14, h: 42, fill: 'var(--surface)', stroke: 'var(--ink-muted)', title: 'Guest Apps + Guest OS', sub: 'Runs inside hosted VMM' },
      { y: 64, h: 44, fill: 'var(--surface-amber)', stroke: 'var(--amber)', title: 'Type 2 VMM (VirtualBox / VMware Player)', sub: 'Runs on top of Host OS' },
      { y: 116, h: 44, fill: 'var(--surface-tint)', stroke: 'var(--accent)', title: 'Host OS Kernel', sub: 'All VM work passes through the common Host OS' },
      { y: 168, h: 36, fill: 'var(--surface-alt)', stroke: 'var(--ink-muted)', title: 'Physical Hardware (CPU, RAM, NIC)', sub: '' }
    ],
    outcomes: {
      alu: { path: 'Scheduled through Host OS; extra context-switch overhead.', safe: true },
      syscall: { path: 'Traverses Guest OS → Type 2 VMM → Host OS Kernel.', safe: true },
      priv: { path: 'Intercepted by Type 2 VMM and forwarded through the common Host OS (Slide 31).', safe: true },
      popf: { path: 'Handled via Binary Translation (or hardware virtualization extensions) in the Type 2 VMM.', safe: true }
    }
  }
};

function mountLab1VirtRings(container) {
  const state = {
    mode: 'trap',
    instr: 'popf'
  };

  const svgHost = el('div', { class: 'svg-stage' });
  const workingHost = el('div');

  const modeCtrl = createSegmentedControl({
    label: 'Virtualization Architecture',
    value: 'trap',
    options: [
      { label: 'Native OS', value: 'native' },
      { label: 'Trap & Emulate', value: 'trap' },
      { label: 'Binary Translation', value: 'bintrans' },
      { label: 'Paravirtualization', value: 'para' },
      { label: 'Type 2 Hosted', value: 'type2' }
    ],
    onChange: (v) => {
      state.mode = v;
      render();
    }
  });

  const instrCtrl = createSegmentedControl({
    label: 'Test CPU Instruction',
    value: 'popf',
    options: [
      { label: 'Normal ALU (R3)', value: 'alu' },
      { label: 'System Call', value: 'syscall' },
      { label: 'Privileged I/O', value: 'priv' },
      { label: 'x86 POPF (Sensitive)', value: 'popf' }
    ],
    onChange: (v) => {
      state.instr = v;
      render();
    }
  });

  function render() {
    const cfg = VIRT_MODES[state.mode];
    const out = cfg.outcomes[state.instr];

    clearNode(svgHost);
    const svg = svgEl('svg', { viewBox: '0 0 760 220', role: 'img', 'aria-label': `${cfg.label} privilege ring execution diagram` });

    cfg.layers.forEach((lyr) => {
      svg.appendChild(svgEl('rect', { x: 24, y: lyr.y, width: 526, height: lyr.h, rx: 7, fill: lyr.fill, stroke: lyr.stroke, 'stroke-width': 1.75 }));
      svg.appendChild(svgEl('text', { x: 40, y: lyr.y + (lyr.sub ? 18 : lyr.h / 2 + 4), fill: 'var(--ink)', 'font-size': 12.5, 'font-weight': 700, text: lyr.title }));
      if (lyr.sub) {
        svg.appendChild(svgEl('text', { x: 40, y: lyr.y + 34, fill: 'var(--ink-muted)', 'font-size': 12, text: lyr.sub }));
      }
    });

    const badgeStroke = out.safe ? 'var(--teal)' : 'var(--crimson)';
    const badgeFill = out.safe ? 'var(--surface-tint)' : 'var(--surface-amber)';
    svg.appendChild(svgEl('rect', { x: 568, y: 28, width: 172, height: 154, rx: 8, fill: badgeFill, stroke: badgeStroke, 'stroke-width': 2 }));
    svg.appendChild(svgEl('text', { x: 654, y: 62, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 13, 'font-weight': 800, text: out.safe ? 'SAFE / HANDLED' : 'SILENT FAILURE!' }));
    svg.appendChild(svgEl('text', { x: 654, y: 92, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 12, 'font-family': 'var(--font-mono)', 'font-weight': 700, text: `Op: ${state.instr.toUpperCase()}` }));
    svg.appendChild(svgEl('text', { x: 654, y: 122, 'text-anchor': 'middle', fill: 'var(--ink-muted)', 'font-size': 12, text: out.safe ? 'Isolation preserved' : 'IF flag silently' }));
    svg.appendChild(svgEl('text', { x: 654, y: 142, 'text-anchor': 'middle', fill: 'var(--ink-muted)', 'font-size': 12, text: out.safe ? 'across tenants' : 'ignored — no trap!' }));

    svgHost.appendChild(svg);

    clearNode(workingHost);
    workingHost.appendChild(
      createWorkingPanel(
        `${cfg.label} — Execution Trace`,
        [
          `Instruction tested: ${state.instr.toUpperCase()}`,
          `Result: ${out.path}`
        ],
        'Exam Key [Slides 25–31]: Rings = R0 Hypervisor, R1 Guest Kernel, R2 Guest Drivers, R3 Apps. Classic x86 POPF pops EFLAGS but silently drops the Interrupt Flag outside Ring 0. Solve via Binary Translation (unmodified OS) or Paravirtualization (hypercalls).'
      )
    );
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'LAB 1 · CPU VIRTUALIZATION (SLIDES 11–32)' }),
      el('h3', { class: 'lab-title', text: 'Protection Rings, x86 POPF Trap & Hypervisor Explorer' })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [modeCtrl.element, instrCtrl.element]);
  container.appendChild(el('section', { class: 'lab-card', id: 'lab-virt-rings' }, [header, controls, svgHost, workingHost]));
  render();
}

/* ==========================================================================
   Week 5 Exported Module
   ========================================================================== */

export const week5 = {
  id: 'w5',
  number: 5,
  shortLabel: 'W5',
  ready: true,
  title: 'Virtualization Foundations & Hypervisors',
  subtitle: 'OS resource abstractions, user/kernel mode, 3 VM types, Type 1 vs. Type 2 hypervisors, the x86 POPF problem, Binary Translation, Paravirtualization & Shadow Page Tables (Slides 1–33).',

  summaryBlocks: [
    {
      heading: '1. OS Abstractions & Protection (Slides 3–18)',
      bullets: [
        'Operating System arbitrates shared hardware via abstractions: Files (storage), Processes (CPU + virtual memory), and User-mode vs. Kernel-mode (1-bit protection so only kernel executes privileged instructions and interrupt handlers).',
        'System calls generate a software trap switching from User mode → Kernel mode safely.',
        'Layering Principle: decouples subsystems via clean interfaces (API library calls, ABI syscalls, ISA machine instructions) so subsystems can evolve independently.'
      ]
    },
    {
      heading: '2. VMMs, Protection Rings & x86 Virtualization (Slides 20–33)',
      bullets: [
        'Three VM types (Slide 22): System VM (complete system with own OS, e.g., Xen/VirtualBox), Process VM (per-process OS abstraction), and Application VM (e.g., JVM).',
        'Hardware Protection Rings (Slide 25): Ring 0 = Hypervisor/VMM, Ring 1 = Guest OS Kernel, Ring 2 = Guest Drivers, Ring 3 = Guest User Apps.',
        'The x86 Problem (Slide 26): Sensitive non-privileged instructions like POPF behave differently outside Ring 0 — EFLAGS is popped, but the Interrupt Flag (IF) change is silently ignored with NO hardware trap.',
        'Solution 1 — Binary Translation (Slide 27): VMM scans Guest OS basic blocks dynamically, rewrites sensitive instructions, and caches translated blocks to run at near-native speed (unmodified Guest OS).',
        'Solution 2 — Paravirtualization (Slide 28): Modify Guest OS source to replace sensitive instructions with explicit hypercalls to the VMM.',
        'Type 1 Bare-Metal (Xen, VMware vSphere — Slide 30) runs directly as the machine\'s kernel; Type 2 Hosted (Oracle VirtualBox, VMware Player — Slide 31) runs atop a Host OS where all VM work passes through the common Host OS.',
        'VMM duties (Slide 32): traps privileged ops, dispatches interrupts to guests, schedules VMs on CPU, and maintains a Shadow Page Table per guest for the MMU. Cloud benefits (Slide 33): Independence, System security/isolation, Performance control, Performance reliability (migration).'
      ]
    }
  ],

  citedFacts: [
    { label: 'x86 Sensitive Trap Example', value: 'POPF (Slide 26)', note: 'Pops EFLAGS but silently drops IF change outside Ring 0' },
    { label: '4 Protection Rings', value: 'R0 VMM · R1 OS · R2 Drv · R3 App', note: 'De-privileging Guest OS enables Trap-and-Emulate (Slide 25)' },
    { label: 'Binary Translation', value: 'Unmodified Guest OS', note: 'Rewrites & caches basic blocks → near-native speed (Slide 27)' },
    { label: 'Paravirtualization', value: 'Modified Guest OS', note: 'Replaces sensitive ops with explicit hypercalls (Slide 28)' },
    { label: 'Type 1 vs Type 2', value: 'Xen/vSphere vs VBox/Player', note: 'Type 1 = bare-metal kernel; Type 2 = via common Host OS' },
    { label: 'Cloud Benefits (Slide 33)', value: '4 Core Drivers', note: 'Independence, Security/isolation, Perf. control, Reliability' }
  ],

  labs: [mountLab1VirtRings],

  tutorials: [
    {
      code: 'EXAM PRACTICE · W5 Q1',
      title: 'Why Classic Trap-and-Emulate Fails on x86 & Two Software Solutions',
      prompt: 'Explain how Trap-and-Emulate virtualization uses hardware protection rings, why it fails for certain x86 instructions such as POPF, and compare Binary Translation vs. Paravirtualization as solutions.',
      steps: [
        '1. Trap-and-Emulate places the VMM in Ring 0, de-privileges the Guest OS kernel to Ring 1 (drivers Ring 2), and leaves Guest Apps in Ring 3. Privileged Guest OS ops trap to Ring 0 VMM for safe emulation.',
        '2. Failure on x86: Instructions like POPF are sensitive but NOT privileged — outside Ring 0, POPF still pops EFLAGS but silently ignores changes to the Interrupt Flag (IF) without trapping to the VMM.',
        '3. Binary Translation: VMM scans Guest OS basic blocks dynamically, rewrites sensitive instructions into safe emulation sequences, and caches translated blocks (near-native speed, unmodified Guest OS).',
        '4. Paravirtualization: Guest OS source code is modified to issue explicit hypercalls to the VMM (avoids translation overhead, but requires OS source access).'
      ],
      trapWarning: 'Always explain EXACTLY what POPF does outside Ring 0 (silently drops IF without trapping) and list all 4 rings (R0–R3)!'
    }
  ],

  cards: [
    {
      id: 'w5.cmp.type1-type2.01',
      weekId: 'w5',
      type: 'compare',
      tag: 'Compare · Slides 29–31',
      prompt: 'Compare Type 1 (Bare-Metal) vs. Type 2 (Hosted) Hypervisors using the slide examples.',
      headers: ['Dimension', 'Type 1 (Bare-Metal)', 'Type 2 (Hosted)'],
      rows: [
        ['Placement', 'Runs directly on bare metal (is the machine\'s kernel)', 'Runs on top of a Host OS; all VM work passes through Host OS'],
        ['Slide Examples', 'Xen, VMware vSphere (Slide 30)', 'Oracle VirtualBox, VMware Player (Slide 31)'],
        ['Trade-Off', 'Higher efficiency & direct hardware control', 'Reuses Host OS drivers; extra Host OS layer overhead']
      ]
    },
    {
      id: 'w5.cmp.vm-types.01',
      weekId: 'w5',
      type: 'compare',
      tag: 'Compare · Slide 22',
      prompt: 'Compare the 3 types of Virtual Machines defined in the slides (System VM, Process VM, Application VM).',
      headers: ['VM Type', 'Scope / Abstraction', 'Example'],
      rows: [
        ['System VM', 'Complete virtual computer running its own full Guest OS', 'Xen, VMware vSphere, VirtualBox'],
        ['Process VM', 'Virtualizes a single process execution environment atop an OS', 'OS process abstraction / Wine'],
        ['Application VM', 'Platform-independent runtime executing bytecode for apps', 'Java Virtual Machine (JVM)']
      ]
    },
    {
      id: 'w5.cmp.bt-para.01',
      weekId: 'w5',
      type: 'compare',
      tag: 'Compare · Slides 27–28',
      prompt: 'Compare Binary Translation vs. Paravirtualization for solving the x86 virtualization problem.',
      headers: ['Property', 'Binary Translation', 'Paravirtualization'],
      rows: [
        ['Guest OS Modification', 'None (runs unmodified OS binaries)', 'Required (Guest OS source patched for hypercalls)'],
        ['Mechanism', 'Dynamically scans, rewrites & caches basic blocks', 'Guest OS invokes explicit hypercalls to VMM'],
        ['Performance', 'Caches translated blocks → near-native speed', 'Low overhead; no runtime translation']
      ]
    },
    {
      id: 'w5.draw.rings.01',
      weekId: 'w5',
      type: 'blank-page',
      tag: 'Blank-Page Draw · Slides 24–31',
      prompt: 'Draw side-by-side diagrams of Type 1 vs. Type 2 hypervisor stacks and label all 4 x86 protection rings (Ring 0–Ring 3) for Trap-and-Emulate.',
      rubric: [
        'Type 1: Hardware → VMM (Ring 0) → Guest OS Kernel (Ring 1) → Guest Drivers (Ring 2) → Guest Apps (Ring 3)',
        'Type 2: Hardware → Host OS → Type 2 VMM → Guest OS → Guest Apps (all work passes through Host OS)',
        'Notes POPF pops EFLAGS but silently ignores Interrupt Flag (IF) outside Ring 0 without trapping'
      ]
    },
    {
      id: 'w5.fact.vmm-duties.01',
      weekId: 'w5',
      type: 'qa',
      tag: 'VMM & Memory · Slide 32',
      prompt: 'What are the 4 core duties of a VMM in virtualizing CPU and memory, and how do Shadow Page Tables work?',
      answer: 'The VMM (1) traps privileged guest instructions, (2) dispatches hardware interrupts to the right guest, (3) schedules VMs onto physical CPUs, and (4) virtualizes memory by maintaining a Shadow Page Table per guest (mapping Guest Virtual → Host Physical addresses directly for the hardware MMU).'
    },
    {
      id: 'w5.fact.popf.01',
      weekId: 'w5',
      type: 'qa',
      tag: 'x86 Problem · Slide 26',
      prompt: 'What is the x86 "sensitive but not privileged" instruction problem, and what does POPF do outside Ring 0?',
      answer: 'Sensitive non-privileged instructions behave differently outside Ring 0 without trapping. Specifically, POPF still pops EFLAGS in Ring 1, but silently ignores changes to the Interrupt Flag (IF) and never traps to the VMM.'
    },
    {
      id: 'w5.fact.cloud-benefits.01',
      weekId: 'w5',
      type: 'qa',
      tag: 'Cloud Drivers · Slide 33',
      prompt: 'State the 4 reasons virtualization is important for Cloud systems (Slide 33).',
      answer: '1. Independence (independent development/management of services), 2. System security (strong isolation between tenants), 3. Performance control (resource partitioning), 4. Performance reliability (migrating VMs off overloaded/failing hosts).'
    }
  ]
};
