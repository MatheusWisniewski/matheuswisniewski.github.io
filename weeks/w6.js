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
   Lab 1 — Heavyweight VM vs. Linux Container vs. Unikernel Stack Explorer
   ========================================================================== */

const STACK_MODELS = {
  vm: {
    label: 'Standard VM (Heavyweight)',
    shortLabel: 'Standard VM',
    ramPerInstanceMb: 512,
    imageMb: 1200,
    bootSec: 15,
    maxDensity: '10s of VMs / server (Slide 34)',
    isolation: 'Strongest (Hardware Hypervisor + separate Guest OS kernel)',
    layers: [
      { title: 'User Application (e.g., Nginx)', fill: 'var(--surface-tint)', stroke: 'var(--accent)' },
      { title: 'Bins / Libs (many unused)', fill: 'var(--surface)', stroke: 'var(--ink-muted)' },
      { title: 'Full Guest OS Kernel (duplicated per VM)', fill: 'var(--surface-amber)', stroke: 'var(--amber)' },
      { title: 'Hypervisor / VMM (Xen / KVM / vSphere)', fill: 'var(--surface-alt)', stroke: 'var(--ink-muted)' }
    ],
    note: 'Drawback [Slide 34]: Hundreds of MB–GB RAM & disk per VM, slow boot (seconds), at most 10s of VMs per server, and most of the Guest OS goes unused.'
  },
  container: {
    label: 'Linux Container (Docker / Kubernetes)',
    shortLabel: 'Container',
    ramPerInstanceMb: 48,
    imageMb: 85,
    bootSec: 0.4,
    maxDensity: '100s of containers / server',
    isolation: 'OS-level (PID, network, user-ID namespaces + cgroups; shared Host Kernel)',
    layers: [
      { title: 'App Process (isolated namespaces + cgroups)', fill: 'var(--surface-tint)', stroke: 'var(--accent)' },
      { title: 'Minimal App Libs (shared read-only layers)', fill: 'var(--surface)', stroke: 'var(--ink-muted)' },
      { title: 'Shared Host Linux Kernel (NO Guest OS!)', fill: 'var(--surface-alt)', stroke: 'var(--teal)' }
    ],
    note: 'Linux Container [Slides 36–38]: A regular Linux process with isolated PID/network/user-ID namespaces and cgroups sharing the Host OS kernel (note: kernel bugs affect all containers on the host).'
  },
  unikernel: {
    label: 'Unikernel (MirageOS on Xen / KVM)',
    shortLabel: 'Unikernel',
    ramPerInstanceMb: 16,
    imageMb: 12,
    bootSec: 0.05,
    maxDensity: '1,000 – 10,000 guests / server (Slide 39)',
    isolation: 'Strong (Hypervisor VM boundary + tiny attack surface)',
    layers: [
      { title: 'Single App + Minimal LibOS (Nginx, libssl, libc, net/blkfront)', fill: 'var(--surface-tint)', stroke: 'var(--teal)' },
      { title: 'Hypervisor (Xen / KVM)', fill: 'var(--surface-alt)', stroke: 'var(--accent)' }
    ],
    note: 'Unikernel [Slides 39–43]: Compiles a single app with only the OS libs it needs (e.g., libc, libssl, netfront, blkfront; Slide 43 Daytime = 480 KB disk / 3.4 MB RAM) — VM isolation at container speed!'
  }
};

function mountLab1StackComparator(container) {
  const state = {
    model: 'vm',
    instances: 10
  };

  const svgHost = el('div', { class: 'svg-stage' });
  const metricsHost = el('div', { class: 'metrics-strip' });
  const workingHost = el('div');

  const modelCtrl = createSegmentedControl({
    label: 'Virtualization Paradigm (Slides 34–43)',
    value: 'vm',
    options: [
      { label: 'Standard VM', value: 'vm' },
      { label: 'Linux Container', value: 'container' },
      { label: 'Unikernel (MirageOS)', value: 'unikernel' }
    ],
    onChange: (v) => {
      state.model = v;
      render();
    }
  });

  const countCtrl = createRangeControl({
    label: 'Co-located Instances on 1 Server',
    min: 1,
    max: 50,
    step: 1,
    value: 10,
    formatValue: (v) => `${v} instance${v === 1 ? '' : 's'}`,
    onInput: (v) => {
      state.instances = v;
      render();
    }
  });

  function render() {
    const m = STACK_MODELS[state.model];
    const totalRamGb = (m.ramPerInstanceMb * state.instances) / 1024;
    const totalDiskGb = (m.imageMb * state.instances) / 1024;

    const layerH = 34;
    const gap = 8;
    const startY = 34;
    const hwY = startY + m.layers.length * (layerH + gap);
    const svgH = Math.max(215, hwY + 40);

    clearNode(svgHost);
    const svg = svgEl('svg', { viewBox: `0 0 760 ${svgH}`, role: 'img', 'aria-label': `${m.label} architecture stack diagram` });

    svg.appendChild(svgEl('text', { x: 24, y: 22, fill: 'var(--ink)', 'font-size': 12.5, 'font-weight': 700, text: 'Software Stack' }));
    m.layers.forEach((lyr, idx) => {
      const y = startY + idx * (layerH + gap);
      svg.appendChild(svgEl('rect', { x: 24, y, width: 390, height: layerH, rx: 6, fill: lyr.fill, stroke: lyr.stroke, 'stroke-width': 1.75 }));
      svg.appendChild(svgEl('text', { x: 219, y: y + 21, 'text-anchor': 'middle', fill: 'var(--ink)', 'font-size': 11.5, 'font-weight': 600, text: lyr.title }));
    });
    svg.appendChild(svgEl('rect', { x: 24, y: hwY, width: 390, height: 28, rx: 6, fill: 'var(--surface-alt)', stroke: 'var(--ink-muted)' }));
    svg.appendChild(svgEl('text', { x: 219, y: hwY + 18, 'text-anchor': 'middle', fill: 'var(--ink-muted)', 'font-size': 11.5, 'font-weight': 700, text: 'Physical Server Hardware' }));

    svg.appendChild(svgEl('text', { x: 444, y: 22, fill: 'var(--ink)', 'font-size': 12.5, 'font-weight': 700, text: `Illustrative RAM (${state.instances} instances)` }));
    const maxRam = STACK_MODELS.vm.ramPerInstanceMb * state.instances;
    ['vm', 'container', 'unikernel'].forEach((key, idx) => {
      const item = STACK_MODELS[key];
      const ramGb = (item.ramPerInstanceMb * state.instances) / 1024;
      const y = 44 + idx * 54;
      const active = key === state.model;
      const barW = Math.max(14, ((item.ramPerInstanceMb * state.instances) / maxRam) * 280);
      svg.appendChild(svgEl('text', { x: 444, y, fill: 'var(--ink)', 'font-size': 12, 'font-weight': active ? 800 : 600, text: `${item.shortLabel}: ${ramGb.toFixed(2)} GB` }));
      svg.appendChild(svgEl('rect', { x: 444, y: y + 8, width: 280, height: 20, rx: 4, fill: 'var(--surface-alt)', stroke: 'var(--border-strong)' }));
      svg.appendChild(svgEl('rect', { x: 444, y: y + 8, width: barW, height: 20, rx: 4, fill: active ? 'var(--accent)' : 'var(--ink-subtle)' }));
    });

    svgHost.appendChild(svg);

    clearNode(metricsHost);
    metricsHost.appendChild(createMetricBox('Illustrative RAM / Inst', `${m.ramPerInstanceMb} MB`, `${totalRamGb.toFixed(2)} GB for ${state.instances}×`, 'is-primary'));
    metricsHost.appendChild(createMetricBox('Max Server Density', m.maxDensity, 'Slide scale contrast'));
    metricsHost.appendChild(createMetricBox('Typical Boot Time', m.bootSec >= 1 ? `~${m.bootSec} s` : `~${Math.round(m.bootSec * 1000)} ms`, `${totalDiskGb.toFixed(2)} GB total image`, 'is-amber'));

    clearNode(workingHost);
    workingHost.appendChild(
      createWorkingPanel(
        `${m.label} — Isolation & Architecture`,
        [
          `Isolation Boundary: ${m.isolation}`,
          `Key Slide Takeaway: ${m.note}`
        ],
        'Note: Numeric RAM/image/boot values are illustrative order-of-magnitude comparisons matching Slides 34–43 (GB-scale VMs vs. MB-scale Containers/Unikernels).'
      )
    );
  }

  const header = el('div', { class: 'lab-header' }, [
    el('div', {}, [
      el('span', { class: 'lab-badge', text: 'Lab 1: Lightweight Virtualization (Slides 34–43)' }),
      el('h3', { class: 'lab-title', text: 'Standard VM vs. Linux Container vs. Unikernel Explorer' })
    ])
  ]);

  const controls = el('div', { class: 'controls-grid' }, [modelCtrl.element, countCtrl.element]);
  container.appendChild(el('section', { class: 'lab-card', id: 'lab-vm-container-unikernel' }, [header, controls, svgHost, metricsHost, workingHost]));
  render();
}

/* ==========================================================================
   Week 6 Exported Module
   ========================================================================== */

export const week6 = {
  id: 'w6',
  number: 6,
  shortLabel: 'W6',
  ready: true,
  title: 'Containers, Unikernels, VM Migration & Edge Computing',
  subtitle: 'Heavyweight VM drawbacks, Linux Containers (namespaces, cgroups, Docker/Kubernetes), Unikernels (MirageOS), transparent VM live migration & Mobile Edge Cloud (Slides 34–47).',

  summaryBlocks: [
    {
      heading: '1. Lightweight Virtualization: Containers & Unikernels (Slides 34–43)',
      bullets: [
        'Heavyweight VM drawbacks (Slide 34): GB-scale RAM/disk footprint, slow boot (seconds), at most 10s of VMs per server, and most of the duplicated Guest OS goes unused.',
        'Linux Containers (Slides 36–38): Regular Linux processes isolated via OS namespaces (PID, network, user-ID) + cgroups (resource accounting/limits) sharing the Host Linux kernel. Docker packages/runs containers; Kubernetes orchestrates fleets.',
        'Unikernels (Slides 39–43, e.g., MirageOS on Xen/KVM): Compile a single app with only the minimal OS libs it needs (e.g., Nginx + libssl + libc + netfront/blkfront; Slide 43 Daytime = 480 KB disk / 3.4 MB RAM) — supports 1,000–10,000 guests/server with hypervisor isolation.'
      ]
    },
    {
      heading: '2. VM Migration & Edge Computing (Slides 44–46)',
      bullets: [
        'Reasons to migrate VMs (Slide 44): server becomes overloaded (load balancing) or needs maintenance (e.g., HDD replacement, guest/host OS upgrade).',
        'VM Migration goals (Slide 45): move VMs across physical hosts transparently (services unaware, preserve active network connectivity), treat VM as a black box, and minimize downtime & migration duration.',
        'Virtualization & Edge Computing (Slide 46): Mobile Edge Cloud servers host 100s–1,000s of lightweight VMs/containers that either live-migrate or are copied from the Cloud and instantiated on demand — requiring very small boot times for low latency.'
      ]
    }
  ],

  citedFacts: [
    { label: 'VM Density Limit (Slide 34)', value: '10s of VMs / server', note: 'GB RAM/disk footprint; slow boot (seconds)' },
    { label: 'Linux Containers (Slide 36)', value: 'Namespaces + cgroups', note: 'Shared Host Linux kernel (PID/net/user-ID isolation)' },
    { label: 'Unikernel Scale (Slides 39, 43)', value: '1K–10K guests / server', note: 'MirageOS Daytime = 480 KB disk / 3.4 MB RAM' },
    { label: 'VM Migration Goals (Slide 45)', value: 'Black Box, ~0 Downtime', note: 'Keep connectivity, unaware services, minimize duration' }
  ],

  labs: [mountLab1StackComparator],

  tutorials: [
    {
      code: 'Exam Practice: W6 Q1',
      title: 'Compare Standard VMs, Linux Containers, and Unikernels for Edge Cloud Services',
      prompt: 'Why are traditional VMs poorly suited to dense mobile edge cloud servers, and how do Linux Containers and Unikernels each address these drawbacks?',
      steps: [
        '1. Standard VMs duplicate an entire Guest OS per service, consuming hundreds of MB–GB of RAM/disk, booting in seconds, and capping host density at 10s of VMs per server.',
        '2. Linux Containers eliminate the Guest OS by running isolated processes (namespaces + cgroups) on a shared Host Linux kernel (Docker/Kubernetes), slashing RAM/boot overhead — at the cost of a shared kernel attack surface.',
        '3. Unikernels (e.g., MirageOS on Xen/KVM) link a single app directly with only its required minimal OS libraries (libc, libssl, netfront, blkfront) into a tiny VM image (MB-scale, 1K–10K guests/server), keeping hypervisor isolation with fast edge boot times.'
      ],
      trapWarning: 'Always highlight BOTH trade-off axes: footprint/boot-time/density AND kernel-sharing isolation!'
    }
  ],

  cards: [
    {
      id: 'w6.cmp.vm-ctr-uni.01',
      image: './images/cards/w6-vm-ctr-uni.webp',
      imageAlt: 'Side-by-side comparison of Standard VMs, Linux Containers, and Unikernels stacks with boot times and footprints.',
      weekId: 'w6',
      type: 'compare',
      tag: 'Compare: Slides 34–43',
      prompt: 'Compare Standard VMs, Linux Containers, and Unikernels.',
      headers: ['Dimension', 'Standard VM', 'Container', 'Unikernel'],
      rows: [
        ['OS Kernel', 'Full Guest OS', 'Shared Host Linux', 'Minimal single-app LibOS'],
        ['Density', 'GBs, 10s / server', 'MBs, 100s / server', 'Few MBs, 1K–10K / server'],
        ['Isolation', 'Strong (Hypervisor)', 'Weaker (shared kernel)', 'Strong (Hypervisor + tiny surface)']
      ]
    },
    {
      id: 'w6.fact.migration.01',
      weekId: 'w6',
      type: 'qa',
      tag: 'VM Migration: Slide 44',
      prompt: 'What are the 2 primary reasons for migrating VMs in a data centre (Slide 44)?',
      answer: '1. Server overload (dynamic load balancing), and 2. Planned maintenance (hardware/HDD/OS upgrades without killing workloads).'
    },
    {
      id: 'w6.fact.migration-goals.01',
      weekId: 'w6',
      type: 'qa',
      tag: 'VM Migration: Slide 45',
      prompt: 'What are the 3 goals of live VM migration (Slide 45)?',
      answer: '1. Transparent to running services (preserves network connectivity), 2. Black-box / OS-agnostic, 3. Minimal downtime and total migration duration.'
    },
    {
      id: 'w6.fact.migration-why-vm.01',
      weekId: 'w6',
      type: 'qa',
      tag: 'VM Migration: Slide 45',
      prompt: 'Why is migrating a whole VM easier than migrating a single OS process?',
      answer: 'A whole VM encapsulates its entire OS state, avoiding the need to untangle host-kernel process dependencies (open sockets, file descriptors, IPC, PIDs).'
    },
    {
      id: 'w6.fact.unikernel.01',
      weekId: 'w6',
      type: 'qa',
      tag: 'Unikernels: Slides 39–41',
      prompt: 'What is a Unikernel (give the slide example & typical library stack)?',
      answer: 'A single-purpose image (e.g., MirageOS on Xen/KVM) compiling an app with only the minimal libraries it needs (e.g., Nginx + libssl + libc + netfront + blkfront).'
    },
    {
      id: 'w6.fact.unikernel-edge.01',
      weekId: 'w6',
      type: 'qa',
      tag: 'Unikernels: Slides 42–43',
      prompt: 'Why do Unikernels suit Mobile Edge Cloud (give slide footprint/density numbers)?',
      answer: 'Tiny footprint (Daytime = 480 KB disk / 3.4 MB RAM), millisecond boot times, 1K–10K guests per server, and strong hypervisor isolation.'
    },
    {
      id: 'w6.fact.docker-k8s.01',
      weekId: 'w6',
      type: 'qa',
      tag: 'Containers: Slide 36',
      prompt: 'Distinguish Linux namespaces vs. cgroups in container isolation.',
      answer: 'Namespaces isolate visibility (PIDs, network stack, user IDs, mount points); cgroups enforce resource limits and accounting (CPU, RAM, I/O).'
    },
    {
      id: 'w6.fact.container-risk.01',
      weekId: 'w6',
      type: 'qa',
      tag: 'Containers: Slide 37',
      prompt: 'What do Linux containers NOT isolate compared to VMs?',
      answer: 'They share the Host Linux kernel — so a host-kernel vulnerability or panic can affect all containers on that server.'
    },
    {
      id: 'w6.fact.docker-vs-k8s.01',
      weekId: 'w6',
      type: 'qa',
      tag: 'Containers: Slide 38',
      prompt: 'What is the difference between Docker and Kubernetes?',
      answer: 'Docker packages, builds, and runs individual containers on a host; Kubernetes orchestrates, schedules, scales, and heals container fleets across a cluster.'
    }
  ]
};
