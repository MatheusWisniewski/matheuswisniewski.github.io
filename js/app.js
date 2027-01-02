import { WEEKS, getWeekById, getAllCards } from '../weeks/index.js';
import {
  STORAGE_KEY,
  loadState,
  saveState,
  gradeCard,
  isCardDue,
  advanceReviewSessionQueue,
  validateAndMergeImport,
  requestPersistentStorage,
  daysUntilExam
} from './storage.js';
import {
  el,
  svgEl,
  clearNode,
  createCompareTable,
  createWorkingPanel,
  createTutorialRevealCard,
  showToast
} from './ui.js';
import { renderMockWorkbench, teardownMockWorkbench } from './mock-view.js';
import { openCardTutor, closeCardTutor, isCardTutorOpen } from './card-tutor.js';
import {
  getAuthSession,
  onAuthChange,
  syncWithCloud,
  scheduleCloudSync,
  openSyncModal,
  completeGoogleLoginIfPresent
} from './cloud-sync.js';

let appState = loadState();
let reviewFilter = 'due'; // synced to URL hash: #review?filter=...
let reviewReveal = false;
let reviewVariantSeed = 4201;
let currentReviewCardId = null;

// Session queue state so Good/Easy advance and Again rotates to back of session queue ([S1])
let reviewSessionFilter = null;
let reviewSessionQueue = [];
let reviewSessionTotal = 0;
let reviewSessionStreak = 0;
let reviewUndoStack = [];
let pendingCardEnterAnim = false;
let isGradingTransition = false;
let lastBannerRenderKey = null;
let isInitialBootRoute = true;
let sectionSpy = null;

const EXAM_DATE_ISO = '2027-01-14';
const LAST_WEEK_KEY = 'elec0137.lastWeek';
const WEEK_SHORT = {
  w1: 'InfiniBand',
  w2: 'Topologies',
  w3: 'Optical',
  w4: 'Time Sync',
  w5: 'Virtualization',
  w6: 'Containers',
  w7: 'CDNs'
};

function getLastWeekId() {
  try {
    const id = localStorage.getItem(LAST_WEEK_KEY);
    if (id && WEEKS.some((w) => w.id === id)) return id;
  } catch {
    /* storage unavailable */
  }
  return WEEKS[0].id;
}

function setLastWeekId(id) {
  try {
    localStorage.setItem(LAST_WEEK_KEY, id);
  } catch {
    /* storage unavailable */
  }
}

/** Leitner mastery breakdown for a set of cards (defaults to the whole deck). */
function getMastery(cards = getAllCards()) {
  const out = { total: cards.length, box3: 0, box2: 0, box1: 0, fresh: 0, learned: 0, pct: 0 };
  cards.forEach((c) => {
    const rec = appState.cards[c.id];
    if (!rec) out.fresh += 1;
    else if (rec.box >= 3) out.box3 += 1;
    else if (rec.box === 2) out.box2 += 1;
    else out.box1 += 1;
  });
  out.learned = out.box2 + out.box3;
  out.pct = out.total ? Math.round((out.learned / out.total) * 100) : 0;
  return out;
}

function buildMasteryBar(m, label) {
  const bar = el('div', {
    class: 'mastery-bar',
    role: 'img',
    'aria-label': `${label}: ${m.box3} mastered, ${m.box2} learning, ${m.box1} again, ${m.fresh} new`
  });
  [
    ['is-box3', m.box3],
    ['is-box2', m.box2],
    ['is-box1', m.box1],
    ['is-new', m.fresh]
  ].forEach(([cls, n]) => {
    if (!n) return;
    const seg = el('span', { class: `mastery-seg ${cls}` });
    seg.style.flexGrow = String(n);
    bar.appendChild(seg);
  });
  return bar;
}

function icon(paths, size = 20) {
  const svg = svgEl('svg', {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.9,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  });
  paths.forEach((d) => svg.appendChild(svgEl('path', { d })));
  return svg;
}

const ICONS = {
  cards: ['M4 7h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z', 'M6 4h12a2 2 0 0 1 2 2v10'],
  pencil: ['M12 20h9', 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z'],
  book: ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z'],
  shield: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', 'M9 12l2 2 4-4']
};

function plural(n, one, many = `${one}s`) {
  return n === 1 ? one : many;
}

function formatDays(n) {
  return `${n} ${plural(n, 'day')}`;
}

function getSyncCallbacks() {
  return {
    getLocalState: () => appState,
    applyMergedState: ({ cards, theme }) => {
      const nextCards = cards && typeof cards === 'object' ? cards : appState.cards;
      const nextTheme = ['system', 'light', 'dark'].includes(theme) ? theme : appState.theme;
      const changed = JSON.stringify(nextCards) !== JSON.stringify(appState.cards) || nextTheme !== appState.theme;
      if (!changed) return;
      appState = { ...appState, cards: nextCards, theme: nextTheme };
      saveState(appState);
      applyTheme(appState.theme);
      reviewSessionFilter = null;
      updateGlobalChrome();
      const parsed = parseHash();
      if (parsed.view === 'home') renderHome(document.getElementById('main-content'));
    }
  };
}

function persist(nextState, { skipCloudSync = false } = {}) {
  appState = nextState;
  const res = saveState(appState);
  if (!res.ok) {
    showToast(`Could not save locally (${res.error}). Export a JSON backup to keep progress.`, { persist: true });
  }
  updateGlobalChrome();
  if (!skipCloudSync) {
    scheduleCloudSync(getSyncCallbacks());
  }
}

function resolveTheme(pref) {
  if (pref === 'light' || pref === 'dark') return pref;
  return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
}

function applyTheme(pref) {
  const resolved = resolveTheme(pref);
  document.documentElement.setAttribute('data-theme', resolved);
  document.documentElement.setAttribute('data-theme-pref', pref);

  const btn = document.getElementById('theme-toggle');
  if (btn) {
    const labelMap = {
      system: 'Theme: System (click for Light)',
      light: 'Theme: Light (click for Dark)',
      dark: 'Theme: Dark (click for System)'
    };
    btn.title = labelMap[pref] || labelMap.system;
    btn.setAttribute('aria-label', btn.title);
    clearNode(btn);
    const svg = svgEl('svg', {
      width: 18,
      height: 18,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.8,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    });
    if (pref === 'light') {
      svg.appendChild(svgEl('circle', { cx: 12, cy: 12, r: 4 }));
      svg.appendChild(svgEl('path', { d: 'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41' }));
    } else if (pref === 'dark') {
      svg.appendChild(svgEl('path', { d: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z' }));
    } else {
      svg.appendChild(svgEl('circle', { cx: 12, cy: 12, r: 9 }));
      svg.appendChild(svgEl('path', { d: 'M12 3a9 9 0 0 1 0 18z', fill: 'currentColor' }));
    }
    btn.appendChild(svg);
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', resolved === 'dark' ? '#131210' : '#F7F4EE');
}

function getFilteredCards(filter = 'due') {
  const all = getAllCards();
  if (filter === 'all') return all;
  if (filter === 'due') return all.filter((c) => isCardDue(appState.cards[c.id]));
  return all.filter((c) => c.weekId === filter);
}

function buildSessionQueue(filter) {
  const cards = getFilteredCards(filter);
  // Order due cards first, then lowest Leitner box so weakest concepts appear first
  return [...cards]
    .sort((a, b) => {
      const ra = appState.cards[a.id];
      const rb = appState.cards[b.id];
      const dueA = isCardDue(ra) ? 0 : 1;
      const dueB = isCardDue(rb) ? 0 : 1;
      if (dueA !== dueB) return dueA - dueB;
      return (ra?.box || 1) - (rb?.box || 1);
    })
    .map((c) => c.id);
}

function ensureSessionQueue(filter, forceReset = false) {
  if (forceReset || reviewSessionFilter !== filter) {
    reviewSessionFilter = filter;
    reviewSessionQueue = buildSessionQueue(filter);
    reviewSessionTotal = reviewSessionQueue.length;
    reviewSessionStreak = 0;
  }
}

function renderWeekRail(activeRoute) {
  const host = document.getElementById('week-nav-pills');
  if (!host) return;
  clearNode(host);
  WEEKS.forEach((w) => {
    const m = getMastery(w.cards);
    const fill = el('span', { class: 'week-chip-fill' });
    fill.style.width = `${m.pct}%`;
    const chip = el(
      'a',
      {
        href: `#${w.id}`,
        class: 'week-chip',
        'aria-current': activeRoute === w.id ? 'page' : null,
        title: `${w.title} (${m.pct}% learned, use [ and ] to switch weeks)`
      },
      [
        el('span', { class: 'week-chip-top' }, [
          el('span', { class: 'week-chip-num', text: `W${w.number}` }),
          el('span', { class: 'week-chip-title', text: WEEK_SHORT[w.id] || w.title })
        ]),
        el('span', { class: 'week-chip-bar', 'aria-hidden': 'true' }, [fill])
      ]
    );
    host.appendChild(chip);
  });
  host.querySelector('[aria-current="page"]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

function renderTopNav(activeRoute) {
  const isWeek = WEEKS.some((w) => w.id === activeRoute);
  const rail = document.getElementById('week-rail');
  if (rail) rail.hidden = !isWeek;
  if (isWeek) renderWeekRail(activeRoute);

  const setCurrent = (id, on) => {
    const node = document.getElementById(id);
    if (!node) return;
    if (on) node.setAttribute('aria-current', 'page');
    else node.removeAttribute('aria-current');
  };
  setCurrent('nav-home', activeRoute === 'home');
  setCurrent('nav-weeks', isWeek);
  setCurrent('nav-review', activeRoute === 'review');
  setCurrent('nav-mock', activeRoute === 'mock');

  const weeksNav = document.getElementById('nav-weeks');
  if (weeksNav) weeksNav.setAttribute('href', `#${isWeek ? activeRoute : getLastWeekId()}`);

  // Contextual chrome: Print Sheet applies to Week Sheets only (SUB-06)
  const printBtn = document.getElementById('btn-print-sheet');
  if (printBtn) printBtn.hidden = !isWeek;
}

function getBackupDaysAgo() {
  if (!appState.lastBackupUtc) return null;
  const ms = Date.now() - Date.parse(appState.lastBackupUtc);
  if (Number.isNaN(ms) || ms < 0) return 0;
  return Math.floor(ms / 86_400_000);
}

function isBackupStale() {
  const backupAgeDays = getBackupDaysAgo();
  const reviewedCount = Object.keys(appState.cards).length;
  return reviewedCount > 0 && (backupAgeDays === null || backupAgeDays >= 3);
}

function updateGlobalChrome() {
  const days = daysUntilExam(EXAM_DATE_ISO);
  const countdown = document.getElementById('exam-countdown');
  if (countdown) {
    countdown.textContent = days === 0 ? 'Exam today' : `${formatDays(days)} left`;
    countdown.title = 'Days until the ELEC0137 exam on 14 January 2027';
  }

  const dueCount = getFilteredCards('due').length;
  const badge = document.getElementById('due-badge');
  if (badge) {
    badge.textContent = String(dueCount);
    badge.hidden = dueCount === 0;
  }

  const footerMeta = document.getElementById('footer-backup-status');
  if (footerMeta) {
    const reviewed = Object.keys(appState.cards).length;
    const backupText = appState.lastBackupUtc
      ? `Backed up ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(appState.lastBackupUtc))}`
      : 'Not backed up yet';
    clearNode(footerMeta);
    footerMeta.appendChild(el('span', { class: 'footer-stat' }, [el('strong', { text: String(dueCount) }), ' due']));
    footerMeta.appendChild(el('span', { class: 'footer-stat' }, [el('strong', { text: String(reviewed) }), ' graded']));
    footerMeta.appendChild(el('span', { class: 'footer-stat', text: backupText }));
  }

  const parsed = parseHash();
  if (WEEKS.some((w) => w.id === parsed.view)) {
    // Refresh rail progress fills in place without rebuilding focus targets
    const fills = document.querySelectorAll('#week-nav-pills .week-chip-fill');
    WEEKS.forEach((w, i) => {
      if (fills[i]) fills[i].style.width = `${getMastery(w.cards).pct}%`;
    });
  }

  renderMaldivesBanner();
}

function renderMaldivesBanner() {
  const banner = document.getElementById('maldives-banner');
  if (!banner) return;
  const backupAgeDays = getBackupDaysAgo();
  const reviewedCount = Object.keys(appState.cards).length;
  const stale = isBackupStale();

  // The install tip lives on Today now; the strip only nags about stale backups
  const shouldHide = appState.bannerDismissed || !stale;
  const nextKey = shouldHide ? 'hidden' : `visible:${backupAgeDays}:${reviewedCount}`;

  // Memoize banner DOM so grading/reveal doesn't destroy focus inside the banner ([S6])
  if (nextKey === lastBannerRenderKey) return;
  lastBannerRenderKey = nextKey;

  if (shouldHide) {
    banner.hidden = true;
    return;
  }

  const msg = backupAgeDays === null
    ? `${reviewedCount} graded ${plural(reviewedCount, 'card')} and no backup yet. Export one so your progress survives a reset.`
    : `Last backup was ${formatDays(backupAgeDays)} ago. Export a fresh one.`;

  clearNode(banner);
  banner.hidden = false;
  banner.appendChild(
    el('div', { class: 'notice-inner' }, [
      el('span', { class: 'notice-copy', text: msg }),
      el('div', { class: 'notice-actions' }, [
        el('button', {
          type: 'button',
          class: 'text-btn notice-btn',
          text: 'Export',
          onClick: triggerExportJson
        }),
        el('button', {
          type: 'button',
          class: 'text-btn notice-btn-muted',
          text: 'Dismiss',
          onClick: () => persist({ ...appState, bannerDismissed: true })
        })
      ])
    ])
  );
}

/* ==========================================================================
   View 0: Today dashboard (#home)
   ========================================================================== */

function renderHome(main) {
  clearNode(main);
  document.title = 'Today: ELEC0137';

  const days = daysUntilExam(EXAM_DATE_ISO);
  const dueCount = getFilteredCards('due').length;
  const all = getMastery();
  const lastWeek = getWeekById(getLastWeekId());
  const shell = el('div', { class: 'home-shell' });
  main.appendChild(shell);

  // Hero: countdown + overall mastery
  const legendItem = (cls, n, label) =>
    el('li', {}, [el('span', { class: `legend-swatch ${cls}`, 'aria-hidden': 'true' }), el('strong', { text: String(n) }), el('span', { text: label })]);

  shell.appendChild(
    el('section', { class: 'home-hero', 'aria-labelledby': 'home-hero-title' }, [
      el('div', {}, [
        el('p', { class: 'hero-kicker', text: 'ELEC0137 closed-book exam' }),
        el('h1', { class: 'hero-days', id: 'home-hero-title' }, days === 0
          ? [el('span', { class: 'hero-days-label', text: 'Exam today. You have got this.' })]
          : [
              el('span', { class: 'hero-days-num', text: String(days) }),
              el('span', { class: 'hero-days-label', text: days === 1 ? 'day to the exam' : 'days to the exam' })
            ]),
        el('p', { class: 'hero-date', text: 'Thursday 14 January 2027' }),
        el('div', { class: 'hero-actions' }, [
          el('a', {
            class: 'btn btn-lg btn-hero',
            href: dueCount > 0 ? '#review' : '#review?filter=all',
            text: dueCount > 0 ? `Review ${dueCount} due ${dueCount === 1 ? 'card' : 'cards'}` : 'Practice all cards'
          }),
          el('a', { class: 'btn btn-lg btn-hero-ghost', href: '#mock', text: 'Open Mock Lab' })
        ])
      ]),
      el('div', { class: 'hero-panel' }, [
        el('div', { class: 'hero-panel-head' }, [
          el('h2', { class: 'hero-panel-title', text: `Deck mastery, ${all.total} cards` }),
          el('span', { class: 'hero-panel-pct', text: `${all.pct}%` })
        ]),
        buildMasteryBar(all, 'Whole deck'),
        el('ul', { class: 'mastery-legend' }, [
          legendItem('is-box3', all.box3, 'Mastered'),
          legendItem('is-box2', all.box2, 'Learning'),
          legendItem('is-box1', all.box1, 'Again'),
          legendItem('is-new', all.fresh, 'New')
        ])
      ])
    ])
  );

  // Quick actions
  const actionCard = (href, iconName, tone, title, copy, foot) =>
    el('a', { class: 'action-card', href }, [
      el('span', { class: `action-icon${tone ? ` ${tone}` : ''}` }, [icon(ICONS[iconName])]),
      el('h2', { class: 'action-title', text: title }),
      el('p', { class: 'action-copy', text: copy }),
      el('span', { class: 'action-foot' }, [el('span', { text: foot }), el('span', { class: 'btn-arrow', 'aria-hidden': 'true', text: '→' })])
    ]);

  shell.appendChild(
    el('section', { 'aria-label': 'Quick actions' }, [
      el('div', { class: 'action-grid' }, [
        actionCard(
          dueCount > 0 ? '#review' : '#review?filter=all',
          'cards',
          '',
          dueCount > 0 ? `${dueCount} ${plural(dueCount, 'card')} due` : 'Nothing due',
          dueCount > 0 ? 'Short, atomic prompts. Weakest concepts come first.' : 'Everything is scheduled for later. Run a free practice pass instead.',
          dueCount > 0 ? 'Start review' : 'Practice all'
        ),
        actionCard('#mock', 'pencil', 'is-amber', 'Mock Lab', 'Exam-style questions with Apple Pencil answers and marking rubrics.', 'Write answers'),
        actionCard(
          `#${lastWeek.id}`,
          'book',
          'is-rose',
          `Continue Week ${lastWeek.number}`,
          lastWeek.title,
          'Open week sheet'
        )
      ])
    ])
  );

  // Week grid
  shell.appendChild(
    el('section', { 'aria-labelledby': 'home-weeks-title' }, [
      el('div', { class: 'section-head' }, [
        el('h2', { class: 'section-heading', id: 'home-weeks-title', text: 'Weeks' }),
        el('span', { class: 'section-count', text: `${all.learned} of ${all.total} learned` })
      ]),
      el(
        'div',
        { class: 'week-grid' },
        WEEKS.map((w) => {
          const m = getMastery(w.cards);
          return el('a', { class: 'week-card', href: `#${w.id}`, 'aria-label': `Week ${w.number}: ${w.title}, ${m.pct}% learned` }, [
            el('div', { class: 'week-card-head' }, [
              el('span', { class: 'week-card-num', text: String(w.number).padStart(2, '0') }),
              el('h3', { class: 'week-card-title', text: w.title })
            ]),
            el('div', { class: 'week-card-meta' }, [
              el('span', {}, [el('strong', { text: String(w.labs.length) }), ` ${plural(w.labs.length, 'lab')}`]),
              el('span', {}, [el('strong', { text: String(w.tutorials.length) }), ` ${plural(w.tutorials.length, 'tutorial')}`]),
              el('span', {}, [el('strong', { text: String(w.cards.length) }), ' cards'])
            ]),
            buildMasteryBar(m, `Week ${w.number}`),
            el('div', { class: 'week-card-foot' }, [
              el('span', { text: `${m.learned} / ${m.total} learned` }),
              el('span', { class: 'btn-arrow', 'aria-hidden': 'true', text: '→' })
            ])
          ]);
        })
      )
    ])
  );

  // Cloud sync + offline backup card
  const session = getAuthSession();
  const stale = !session && isBackupStale();
  const backupDays = getBackupDaysAgo();
  const backupLine = session
    ? `Signed in as ${session.username}. Progress syncs automatically across your devices when online.`
    : `${appState.lastBackupUtc ? `Last backup ${backupDays === 0 ? 'today' : `${formatDays(backupDays)} ago`}.` : 'No backup yet.'} Sign in to sync across iPhone and iPad, or export a JSON backup.`;
  shell.appendChild(
    el('section', { class: stale ? 'backup-card is-stale' : 'backup-card', 'aria-labelledby': 'home-backup-title' }, [
      el('span', { class: stale ? 'action-icon is-amber' : 'action-icon' }, [icon(ICONS.shield)]),
      el('div', { class: 'backup-copy' }, [
        el('h2', { id: 'home-backup-title', text: session ? 'Cloud sync active' : 'Sync & offline backup' }),
        el('p', { text: backupLine })
      ]),
      el('div', { class: 'backup-actions' }, [
        el('button', {
          type: 'button',
          class: session ? 'btn' : 'btn btn-primary',
          text: session ? 'Account' : 'Sign in',
          onClick: () => openSyncModal(getSyncCallbacks())
        }),
        el('button', { type: 'button', class: stale ? 'btn btn-primary' : 'btn', text: 'Export', onClick: triggerExportJson }),
        el('button', {
          type: 'button',
          class: 'btn',
          text: 'Import',
          onClick: () => document.getElementById('import-file-input')?.click()
        })
      ])
    ])
  );
}

/* ==========================================================================
   View 1: Week Sheet (#w1..#w7)
   ========================================================================== */

function scrollToSection(sectionId) {
  const sec = document.getElementById(sectionId);
  if (!sec) return;
  sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const heading = sec.querySelector('h2') || sec;
  if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
}

function renderWeekSheet(weekId) {
  const main = document.getElementById('main-content');
  clearNode(main);
  const week = getWeekById(weekId);
  setLastWeekId(week.id);
  document.title = `Week ${week.number}: ${week.title}, ELEC0137`;
  const m = getMastery(week.cards);

  const header = el('header', { class: 'week-header week-hero' }, [
    el('div', { class: 'week-hero-num', 'aria-hidden': 'true', text: String(week.number).padStart(2, '0') }),
    el('div', { class: 'week-hero-body' }, [
      el('p', { class: 'week-kicker', text: `Week ${week.number} of ${WEEKS.length}` }),
      el('h1', { class: 'week-title', text: week.title }),
      el('p', { class: 'week-subtitle', text: week.subtitle }),
      el('div', { class: 'hero-meta-row' }, [
        el('span', { class: 'stat-chip' }, [el('strong', { text: String(week.labs.length) }), plural(week.labs.length, 'lab')]),
        el('span', { class: 'stat-chip' }, [el('strong', { text: String(week.tutorials.length) }), plural(week.tutorials.length, 'tutorial')]),
        el('span', { class: 'stat-chip' }, [el('strong', { text: String(week.cards.length) }), 'cards']),
        el('span', { class: 'stat-chip is-accent' }, [el('strong', { text: `${m.pct}%` }), 'learned']),
        el('a', { class: 'btn btn-primary hero-cta', href: `#review?filter=${week.id}` }, [
          el('span', { text: `Practice ${week.cards.length} cards` }),
          el('span', { class: 'btn-arrow', 'aria-hidden': 'true', text: '→' })
        ])
      ])
    ])
  ]);
  main.appendChild(header);

  const tabs = [
    { id: 'sec-summary', label: 'Summary', count: null },
    { id: 'sec-labs', label: 'Labs', count: week.labs.length },
    { id: 'sec-tutorials', label: 'Tutorials', count: week.tutorials.length }
  ];
  const tabButtons = tabs.map((t, i) =>
    el(
      'button',
      {
        type: 'button',
        class: 'jump-link',
        'aria-current': i === 0 ? 'true' : null,
        dataset: { target: t.id },
        onClick: () => scrollToSection(t.id)
      },
      [el('span', { text: t.label }), t.count !== null ? el('span', { class: 'jump-count', text: String(t.count) }) : null]
    )
  );
  main.appendChild(
    el('nav', { class: 'section-tabs', 'aria-label': 'Jump to section' }, [el('div', { class: 'section-tabs-inner' }, tabButtons)])
  );

  const sectionHead = (title, count) =>
    el('div', { class: 'section-head' }, [
      el('h2', { class: 'section-heading', text: title }),
      count ? el('span', { class: 'section-count', text: count }) : null
    ]);

  // Section 1: summary cards in a responsive grid
  const summarySec = el('section', { class: 'content-section', id: 'sec-summary' }, [
    sectionHead('Summary and slide-verified constants', `${week.summaryBlocks.length} ${plural(week.summaryBlocks.length, 'topic')}`)
  ]);

  summarySec.appendChild(
    el(
      'div',
      { class: 'summary-grid' },
      week.summaryBlocks.map((blk) =>
        el('article', { class: 'summary-group' }, [
          el('h3', { text: blk.heading }),
          el('div', { class: 'prose-block' }, [el('ul', {}, blk.bullets.map((b) => el('li', { text: b })))])
        ])
      )
    )
  );

  if (week.citedFacts?.length) {
    summarySec.appendChild(
      el('div', { class: 'summary-block' }, [
        el('h3', { text: 'Exam-critical constants' }),
        el(
          'div',
          { class: 'facts-grid' },
          week.citedFacts.map((f) =>
            el('div', { class: 'fact-tile' }, [
              el('div', { class: 'fact-label', text: f.label }),
              el('div', { class: 'fact-value mono', text: f.value }),
              el('div', { class: 'fact-note', text: f.note })
            ])
          )
        )
      ])
    );
  }

  if (week.staticDiagrams?.length) {
    week.staticDiagrams.forEach((diag) => {
      summarySec.appendChild(
        el('article', { class: 'surface-card' }, [
          el('h3', { text: diag.title }),
          el('p', { class: 'section-lead', text: diag.caption }),
          el('div', { class: 'svg-stage' }, [diag.buildSvg()])
        ])
      );
    });
  }
  main.appendChild(summarySec);

  // Section 2: interactive declarative-SVG labs
  const labsSec = el('section', { class: 'content-section', id: 'sec-labs' }, [
    sectionHead('Interactive labs', `${week.labs.length} ${plural(week.labs.length, 'lab')}`)
  ]);
  week.labs.forEach((mountFn) => mountFn(labsSec));
  main.appendChild(labsSec);

  // Section 3: worked tutorials
  const tutSec = el('section', { class: 'content-section', id: 'sec-tutorials' }, [
    sectionHead('Worked tutorials', `${week.tutorials.length} ${plural(week.tutorials.length, 'problem')}`)
  ]);
  week.tutorials.forEach((tut) => tutSec.appendChild(createTutorialRevealCard(tut)));
  main.appendChild(tutSec);

  // Prev / next week pager
  const idx = WEEKS.findIndex((w) => w.id === week.id);
  const prev = WEEKS[idx - 1];
  const next = WEEKS[idx + 1];
  main.appendChild(
    el('nav', { class: 'week-pager', 'aria-label': 'Previous and next week' }, [
      prev
        ? el('a', { class: 'pager-link', href: `#${prev.id}` }, [
            el('span', { class: 'pager-dir', text: `← Week ${prev.number}` }),
            el('span', { class: 'pager-title', text: prev.title })
          ])
        : null,
      next
        ? el('a', { class: 'pager-link is-next', href: `#${next.id}` }, [
            el('span', { class: 'pager-dir', text: `Week ${next.number} →` }),
            el('span', { class: 'pager-title', text: next.title })
          ])
        : null
    ])
  );

  // Scroll-spy: highlight the section tab whose section occupies the reading line
  if (typeof IntersectionObserver !== 'undefined') {
    const setActive = (id) => {
      tabButtons.forEach((b) => {
        if (b.dataset.target === id) b.setAttribute('aria-current', 'true');
        else b.removeAttribute('aria-current');
      });
    };
    sectionSpy?.disconnect();
    sectionSpy = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: '-30% 0px -60% 0px', threshold: 0 }
    );
    [summarySec, labsSec, tutSec].forEach((sec) => sectionSpy.observe(sec));
  }
}

/* ==========================================================================
   View 2: Review Deck (#review, 3-Box Leitner, Session Queue + Undo)
   ========================================================================== */

function attachSwipeToGrade(cardEl, cardId) {
  let pointerId = null;
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let dragging = false;
  let cancelled = false;
  let lastDx = 0;

  const againStamp = el('span', { class: 'swipe-stamp is-again', 'aria-hidden': 'true', text: 'Again' });
  const goodStamp = el('span', { class: 'swipe-stamp is-good', 'aria-hidden': 'true', text: 'Good' });
  cardEl.appendChild(againStamp);
  cardEl.appendChild(goodStamp);

  const resetCard = () => {
    cardEl.classList.remove('is-dragging');
    cardEl.style.transform = '';
    againStamp.style.opacity = '0';
    goodStamp.style.opacity = '0';
  };

  cardEl.addEventListener('pointerdown', (e) => {
    if (isGradingTransition) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('button, a, input, select, textarea, summary, table')) return;
    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    startTime = performance.now();
    dragging = false;
    cancelled = false;
    lastDx = 0;
  });

  cardEl.addEventListener('pointermove', (e) => {
    if (pointerId === null || e.pointerId !== pointerId || cancelled) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!dragging) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
        cancelled = true;
        return;
      }
      if (Math.abs(dx) < 12) return;
      dragging = true;
      cardEl.classList.add('is-dragging');
      try {
        cardEl.setPointerCapture?.(e.pointerId);
      } catch {
        // Ignore synthetic/interrupted pointer capture errors
      }
    }
    lastDx = dx;
    const clamped = Math.max(-150, Math.min(150, dx));
    const tilt = clamped * 0.035;
    cardEl.style.transform = `translateX(${clamped}px) rotate(${tilt.toFixed(2)}deg)`;
    const progress = Math.min(1, Math.max(0, (Math.abs(clamped) - 24) / 72));
    if (clamped < 0) {
      againStamp.style.opacity = String(progress);
      goodStamp.style.opacity = '0';
    } else {
      goodStamp.style.opacity = String(progress);
      againStamp.style.opacity = '0';
    }
  });

  const finishDrag = (e) => {
    if (pointerId === null || (e && e.pointerId !== pointerId)) return;
    pointerId = null;
    if (!dragging) return;
    dragging = false;
    const dt = Math.max(16, performance.now() - startTime);
    const velocity = Math.abs(lastDx) / dt; // px/ms
    const commit = Math.abs(lastDx) >= 88 || (Math.abs(lastDx) >= 42 && velocity >= 0.35);
    if (commit) {
      cardEl.classList.remove('is-dragging');
      cardEl.style.transform = '';
      handleGrade(cardId, lastDx < 0 ? 'again' : 'good');
    } else {
      resetCard();
    }
  };

  cardEl.addEventListener('pointerup', finishDrag);
  cardEl.addEventListener('pointercancel', () => {
    pointerId = null;
    dragging = false;
    resetCard();
  });
}

function setReviewFilter(nextFilter) {
  reviewFilter = nextFilter;
  reviewReveal = false;
  pendingCardEnterAnim = true;
  ensureSessionQueue(nextFilter, true);
  const targetHash = nextFilter === 'due' ? '#review' : `#review?filter=${encodeURIComponent(nextFilter)}`;
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  } else {
    renderReviewDeck();
  }
}

function renderReviewDeck(focusTarget = null) {
  const main = document.getElementById('main-content');
  const prevViewportScroll = main.querySelector('.review-card-viewport')?.scrollTop || 0;
  const prevFilterScroll = main.querySelector('.filter-pills')?.scrollLeft || 0;
  const prevWinScroll = window.scrollY || 0;

  clearNode(main);
  document.title = 'Review deck: ELEC0137';

  ensureSessionQueue(reviewFilter, false);

  const shell = el('div', { class: 'review-shell' });
  main.appendChild(shell);

  const header = el('header', { class: 'week-header review-header' }, [
    el('div', {}, [
      el('p', { class: 'week-kicker', text: 'Spaced repetition' }),
      el('h1', { class: 'week-title', text: 'Review deck' }),
      el('p', {
        class: 'week-subtitle',
        text: 'One concept per card. Again repeats now, Good returns in 2 days, Easy in 5.'
      })
    ])
  ]);
  shell.appendChild(header);

  const filterOptions = [
    { id: 'due', label: 'Due', count: getFilteredCards('due').length },
    { id: 'all', label: 'All', count: getAllCards().length },
    ...WEEKS.map((w) => ({ id: w.id, label: w.shortLabel, count: w.cards.length, title: w.title }))
  ];

  const pills = [];
  filterOptions.forEach((f, i) => {
    pills.push(
      el(
        'button',
        {
          type: 'button',
          class: 'filter-tab',
          'aria-pressed': String(reviewFilter === f.id),
          title: f.title || null,
          onClick: () => setReviewFilter(f.id)
        },
        [el('span', { text: f.label }), el('span', { class: 'filter-count', text: String(f.count) })]
      )
    );
    if (i === 1) pills.push(el('span', { class: 'filter-divider', 'aria-hidden': 'true' }));
  });

  const pillsEl = el('div', { class: 'filter-pills', role: 'group', 'aria-label': 'Filter review cards' }, pills);
  const toolbar = el('div', { class: 'review-toolbar' }, [pillsEl]);
  shell.appendChild(toolbar);
  // Restore horizontal filter strip position without ever calling scrollIntoView (which jumps vertical scroll on iOS)
  pillsEl.scrollLeft = prevFilterScroll;
  const activePill = pillsEl.querySelector('.filter-tab[aria-pressed="true"]');
  if (activePill && pillsEl.scrollWidth > pillsEl.clientWidth) {
    const left = activePill.offsetLeft;
    const right = left + activePill.offsetWidth;
    if (left < pillsEl.scrollLeft) {
      pillsEl.scrollLeft = Math.max(0, left - 12);
    } else if (right > pillsEl.scrollLeft + pillsEl.clientWidth) {
      pillsEl.scrollLeft = right - pillsEl.clientWidth + 12;
    }
  }

  const allById = new Map(getAllCards().map((c) => [c.id, c]));
  reviewSessionQueue = reviewSessionQueue.filter((id) => allById.has(id));
  if (reviewSessionTotal < reviewSessionQueue.length) {
    reviewSessionTotal = reviewSessionQueue.length;
  }

  // Three-dots review actions menu (Undo last grade + Restart filter)
  const buildReviewMenu = () => {
    const lastEntry = reviewUndoStack[reviewUndoStack.length - 1] || null;
    const gradeLabel = lastEntry
      ? (lastEntry.grade === 'again' ? 'Again' : lastEntry.grade === 'good' ? 'Good' : 'Easy')
      : '';
    const dotsSvg = svgEl('svg', {
      width: 18,
      height: 18,
      viewBox: '0 0 24 24',
      fill: 'currentColor',
      'aria-hidden': 'true'
    });
    dotsSvg.appendChild(svgEl('circle', { cx: 5, cy: 12, r: 2 }));
    dotsSvg.appendChild(svgEl('circle', { cx: 12, cy: 12, r: 2 }));
    dotsSvg.appendChild(svgEl('circle', { cx: 19, cy: 12, r: 2 }));

    const menuPop = el('div', { class: 'review-menu-pop', role: 'menu', hidden: true });
    const moreBtn = el('button', {
      type: 'button',
      id: 'btn-review-more',
      class: 'review-more-btn',
      'aria-label': 'Review options',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      title: 'Review options (Undo)'
    }, [dotsSvg]);

    const closeMenu = () => {
      menuPop.hidden = true;
      moreBtn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('click', onDocClick);
      window.removeEventListener('keydown', onEsc);
    };
    const onDocClick = (ev) => {
      if (!menuWrap.contains(ev.target)) closeMenu();
    };
    const onEsc = (ev) => {
      if (ev.key === 'Escape') {
        closeMenu();
        moreBtn.focus();
      }
    };

    moreBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const willOpen = menuPop.hidden;
      if (willOpen) {
        menuPop.hidden = false;
        moreBtn.setAttribute('aria-expanded', 'true');
        document.addEventListener('click', onDocClick);
        window.addEventListener('keydown', onEsc);
      } else {
        closeMenu();
      }
    });

    menuPop.appendChild(
      el('button', {
        type: 'button',
        role: 'menuitem',
        class: 'review-menu-item',
        disabled: !lastEntry,
        text: lastEntry ? `Undo last grade (${gradeLabel})` : 'Nothing to undo',
        onClick: () => {
          closeMenu();
          undoLastGrade();
        }
      })
    );
    menuPop.appendChild(
      el('button', {
        type: 'button',
        role: 'menuitem',
        class: 'review-menu-item',
        text: 'Restart this filter',
        onClick: () => {
          closeMenu();
          pendingCardEnterAnim = true;
          ensureSessionQueue(reviewFilter, true);
          renderReviewDeck('next');
        }
      })
    );

    const menuWrap = el('div', { class: 'review-menu-wrap' }, [moreBtn, menuPop]);
    return menuWrap;
  };

  // Determinate session progress bar (GPU-composited scaleX)
  const completed = Math.max(0, reviewSessionTotal - reviewSessionQueue.length);
  const ratio = reviewSessionTotal > 0 ? Math.min(1, completed / reviewSessionTotal) : 1;
  const fill = el('div', { class: 'review-progress-fill' });
  fill.style.transform = `scaleX(${ratio.toFixed(4)})`;
  shell.appendChild(
    el('div', { class: 'review-progress-wrap' }, [
      el('div', { class: 'review-progress-meta' }, [
        reviewSessionTotal > 0
          ? el('span', {}, [el('strong', { text: String(completed) }), ` of ${reviewSessionTotal} done`])
          : el('span', { text: '0 cards' }),
        el('div', { class: 'review-progress-right' }, [
          reviewSessionStreak >= 2
            ? el('span', { class: 'review-streak-pill', text: `${reviewSessionStreak} streak` })
            : reviewSessionTotal > 0
              ? el('span', {}, [el('strong', { text: String(reviewSessionQueue.length) }), ' remaining'])
              : null,
          buildReviewMenu()
        ])
      ]),
      reviewSessionTotal > 0
        ? el(
            'div',
            {
              class: 'review-progress-track',
              role: 'progressbar',
              'aria-label': 'Session progress',
              'aria-valuemin': '0',
              'aria-valuemax': String(reviewSessionTotal),
              'aria-valuenow': String(completed)
            },
            [fill]
          )
        : null
    ])
  );

  if (reviewSessionQueue.length === 0) {
    currentReviewCardId = null;
    pendingCardEnterAnim = false;
    const isDueFilter = reviewFilter === 'due';
    const checkSvg = svgEl('svg', {
      width: 22,
      height: 22,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2.2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    });
    checkSvg.appendChild(svgEl('path', { d: 'M20 6 9 17l-5-5' }));
    shell.appendChild(
      el('div', { class: 'review-card-viewport' }, [
        el('section', { class: 'review-card review-complete-card', id: 'active-review-card' }, [
          el('div', { class: 'review-complete-badge' }, [checkSvg]),
          el('h2', { class: 'section-heading', text: isDueFilter ? 'All due cards finished' : 'Session complete' }),
          el('p', {
            class: 'prose-block',
            text: isDueFilter
              ? 'Every due card is scheduled for a later day. Practice all cards or jump back to a Week Sheet.'
              : 'You finished every card in this filter. Restart this queue or switch to another week.'
          }),
          el('div', { class: 'lab-actions' }, [
            !isDueFilter
              ? el('button', {
                  type: 'button',
                  class: 'btn btn-primary',
                  text: 'Restart this filter',
                  onClick: () => {
                    pendingCardEnterAnim = true;
                    ensureSessionQueue(reviewFilter, true);
                    renderReviewDeck('next');
                  }
                })
              : null,
            el('button', {
              type: 'button',
              class: isDueFilter ? 'btn btn-primary' : 'btn',
              text: 'Practice all cards',
              onClick: () => setReviewFilter('all')
            }),
            el('a', { href: '#home', class: 'btn', text: 'Back to Today' })
          ])
        ])
      ])
    );
    return;
  }

  const card = allById.get(reviewSessionQueue[0]);
  currentReviewCardId = card.id;
  const rec = appState.cards[card.id];

  const cardClasses = ['review-card'];
  if (!reviewReveal) cardClasses.push('is-unrevealed');
  if (pendingCardEnterAnim) cardClasses.push('is-entering');
  pendingCardEnterAnim = false;

  const cardEl = el('section', { class: cardClasses.join(' '), id: 'active-review-card' });
  cardEl.appendChild(
    el('div', { class: 'card-meta-row' }, [
      el('span', { class: 'card-type-pill' }, [
        el('span', { class: 'card-week-dot', text: getWeekById(card.weekId)?.shortLabel || '' }),
        el('span', { text: card.tag.replace(/\s*·\s*/g, ': ') })
      ]),
      el('div', { class: 'card-meta-stats' }, [
        el('span', { class: 'meta-stat', text: rec ? `Box ${rec.box}` : 'New' }),
        rec ? el('span', { class: 'meta-stat', text: `${rec.reviews}×` }) : null,
        el('span', { class: 'meta-stat', text: `${reviewSessionQueue.length} left` })
      ])
    ])
  );

  let variantData = null;
  if (card.type === 'calc-variant') {
    variantData = card.generator(reviewVariantSeed);
    cardEl.appendChild(el('div', { class: 'card-prompt', text: variantData.prompt }));
    cardEl.appendChild(
      el('div', { class: 'lab-actions' }, [
        el('button', {
          type: 'button',
          class: 'btn',
          text: `New numbers (#${reviewVariantSeed})`,
          onClick: () => {
            reviewVariantSeed = Math.floor(Math.random() * 9000) + 1000;
            reviewReveal = false;
            pendingCardEnterAnim = true;
            renderReviewDeck('next');
          }
        })
      ])
    );
  } else {
    cardEl.appendChild(el('div', { class: 'card-prompt', text: card.prompt }));
  }

  const tutorIcon = svgEl('svg', {
    width: 15,
    height: 15,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.9,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  });
  tutorIcon.appendChild(svgEl('path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }));

  const askTutorBtn = el(
    'button',
    {
      type: 'button',
      id: 'btn-ask-tutor',
      class: 'btn-ask-tutor',
      'aria-label': 'Ask Gemini Helium about this flashcard',
      title: 'Open Gemini Helium tutor with this card in context',
      onClick: (e) => {
        e.stopPropagation();
        openCardTutor(card, variantData, askTutorBtn);
      }
    },
    [tutorIcon, el('span', { text: 'Ask Tutor' })]
  );

  const preloadedUrls = renderReviewDeck._preloaded || (renderReviewDeck._preloaded = new Set());
  const preloadImage = (url) => {
    if (!url || preloadedUrls.has(url) || typeof Image === 'undefined') return;
    preloadedUrls.add(url);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
  };
  preloadImage(card.image);
  if (reviewSessionQueue[1]) {
    preloadImage(allById.get(reviewSessionQueue[1])?.image);
  }

  const openImageLightbox = (src, alt) => {
    const backdrop = el('div', {
      class: 'img-lightbox-backdrop',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': alt || 'Concept diagram zoom'
    });
    const close = () => {
      backdrop.remove();
      window.removeEventListener('keydown', onEsc);
    };
    const onEsc = (ev) => {
      if (ev.key === 'Escape') close();
    };
    backdrop.addEventListener('click', close);
    window.addEventListener('keydown', onEsc);
    backdrop.appendChild(
      el('div', { class: 'img-lightbox-inner' }, [
        el('img', { src, alt: alt || '', class: 'img-lightbox-img' }),
        el('button', {
          type: 'button',
          class: 'btn img-lightbox-close',
          text: 'Close',
          onClick: (ev) => {
            ev.stopPropagation();
            close();
          }
        })
      ])
    );
    document.body.appendChild(backdrop);
  };

  const liveStatus = el('div', { class: 'sr-only', 'aria-live': 'polite' });
  if (reviewReveal) {
    liveStatus.textContent = 'Answer and marking rubric revealed.';
    const answerArea = el('div', {
      class: focusTarget === 'reveal' ? 'reveal-block is-revealing' : 'reveal-block',
      id: 'review-answer-block',
      tabindex: '-1'
    });
    if (card.image) {
      const figBtn = el(
        'button',
        {
          type: 'button',
          class: 'card-answer-figure',
          'aria-label': `Zoom diagram: ${card.imageAlt || card.tag}`,
          title: 'Tap to zoom diagram',
          onClick: (e) => {
            e.stopPropagation();
            openImageLightbox(card.image, card.imageAlt);
          }
        },
        [
          el('img', {
            src: card.image,
            alt: card.imageAlt || '',
            class: 'card-answer-img',
            width: '960',
            height: '540',
            decoding: 'async',
            loading: 'eager'
          }),
          el('span', { class: 'card-answer-zoom-hint', 'aria-hidden': 'true', text: 'Tap to zoom' })
        ]
      );
      answerArea.appendChild(figBtn);
    }
    if (card.type === 'blank-page') {
      if (card.buildSvg) {
        answerArea.appendChild(el('div', { class: 'svg-stage' }, [card.buildSvg()]));
      }
      answerArea.appendChild(el('h2', { class: 'reveal-heading', text: 'Marking Checklist' }));
      answerArea.appendChild(
        el(
          'ul',
          { class: 'rubric-list' },
          card.rubric.map((item) => el('li', {}, [el('span', { text: '✓', 'aria-hidden': 'true' }), el('span', { text: item })]))
        )
      );
    } else if (card.type === 'calc-variant' && variantData) {
      answerArea.appendChild(createWorkingPanel('Worked Solution', variantData.steps, '', 'h2'));
    } else if (card.type === 'compare') {
      answerArea.appendChild(createCompareTable(card.headers, card.rows));
    } else {
      answerArea.appendChild(el('div', { class: 'prose-block' }, [el('p', { text: card.answer })]));
    }
    cardEl.appendChild(answerArea);
    cardEl.appendChild(el('div', { class: 'card-footer-row' }, [askTutorBtn]));
    attachSwipeToGrade(cardEl, card.id);
  } else {
    cardEl.appendChild(
      el('div', { class: 'card-footer-row' }, [
        el('span', { class: 'card-tap-cue', text: 'Tap card to reveal' }),
        askTutorBtn
      ])
    );
    cardEl.addEventListener('click', (e) => {
      if (e.target.closest('button, a')) return;
      if (window.getSelection?.()?.toString()) return;
      reviewReveal = true;
      renderReviewDeck('reveal');
    });
  }
  cardEl.appendChild(liveStatus);

  const stage = el('div', { class: reviewSessionQueue.length > 1 ? 'review-deck-stage has-more' : 'review-deck-stage' }, [cardEl]);
  const cardViewport = el('div', { class: 'review-card-viewport' }, [stage]);
  shell.appendChild(cardViewport);

  const kbd = (t) => el('kbd', { text: t });
  if (!reviewReveal) {
    shell.appendChild(
      el('div', { class: 'grade-bar-single grade-bar-sticky' }, [
        el(
          'button',
          {
            type: 'button',
            id: 'btn-reveal-card',
            class: 'btn btn-primary btn-lg',
            onClick: () => {
              reviewReveal = true;
              renderReviewDeck('reveal');
            }
          },
          [el('span', { text: 'Reveal answer' }), el('span', { class: 'keycap', 'aria-hidden': 'true', text: 'Space' })]
        )
      ])
    );
    shell.appendChild(
      el('p', { class: 'kbd-hint' }, [
        el('span', {}, ['Tap the card or press ', kbd('Space')]),
        el('span', {}, [kbd('['), ' ', kbd(']'), ' switch weeks'])
      ])
    );
  } else {
    const gradeBtn = (id, cls, key, label, sub, grade) =>
      el(
        'button',
        {
          type: 'button',
          id,
          class: `btn ${cls}`,
          'aria-label': `${label}, ${sub} (key ${key})`,
          onClick: () => handleGrade(card.id, grade)
        },
        [
          el('span', { class: 'grade-key', 'aria-hidden': 'true', text: key }),
          el('span', { class: 'grade-label', text: label }),
          el('span', { class: 'grade-sub', text: sub })
        ]
      );
    shell.appendChild(
      el('div', { class: 'grade-bar grade-bar-sticky', role: 'group', 'aria-label': 'Grade card' }, [
        gradeBtn('btn-grade-again', 'btn-again', '1', 'Again', 'this session', 'again'),
        gradeBtn('btn-grade-good', 'btn-good', '2', 'Good', 'in 2 days', 'good'),
        gradeBtn('btn-grade-easy', 'btn-easy', '3', 'Easy', 'in 5 days', 'easy')
      ])
    );
    shell.appendChild(
      el('p', { class: 'kbd-hint' }, [
        el('span', {}, ['Swipe left for Again, right for Good']),
        el('span', {}, ['Keys ', kbd('1'), ' ', kbd('2'), ' ', kbd('3')])
      ])
    );
  }

  // Keep viewport and page scroll rock-solid on reveal; reset card viewport to top only on next card
  if (focusTarget === 'reveal') {
    cardViewport.scrollTop = prevViewportScroll;
    if (prevWinScroll > 0 && window.scrollY !== prevWinScroll) {
      window.scrollTo({ top: prevWinScroll, behavior: 'instant' });
    }
  } else {
    cardViewport.scrollTop = 0;
  }

  // Preserve keyboard/VoiceOver focus on desktop/fine-pointer devices, but skip on touch taps so iOS Safari never jumps scroll
  const isTouchOnly = window.matchMedia?.('(pointer: coarse) and (hover: none)')?.matches;
  if (!isTouchOnly) {
    if (focusTarget === 'reveal') {
      document.getElementById('btn-grade-again')?.focus({ preventScroll: true });
    } else if (focusTarget === 'next') {
      document.getElementById('btn-reveal-card')?.focus({ preventScroll: true });
    }
  }
}

function undoLastGrade() {
  const entry = reviewUndoStack.pop();
  if (!entry) return;
  const restoredCards = { ...appState.cards };
  if (entry.prevRec) restoredCards[entry.cardId] = entry.prevRec;
  else delete restoredCards[entry.cardId];
  reviewFilter = entry.prevFilter;
  reviewSessionFilter = entry.prevFilter;
  reviewSessionQueue = entry.prevQueue;
  reviewSessionStreak = entry.prevStreak;
  reviewReveal = false;
  pendingCardEnterAnim = true;
  persist({ ...appState, cards: restoredCards });
  renderReviewDeck('next');
}

function handleGrade(cardId, grade) {
  if (isGradingTransition) return;
  const prevRec = appState.cards[cardId] ? { ...appState.cards[cardId] } : null;
  const prevQueue = [...reviewSessionQueue];
  const prevFilter = reviewFilter;
  const prevStreak = reviewSessionStreak;

  const commitGrade = () => {
    isGradingTransition = false;
    reviewUndoStack.push({ cardId, grade, prevRec, prevQueue, prevFilter, prevStreak });
    if (reviewUndoStack.length > 15) reviewUndoStack.shift();

    const next = gradeCard(appState, cardId, grade);
    reviewSessionQueue = advanceReviewSessionQueue(reviewSessionQueue, cardId, grade);
    reviewSessionStreak = grade === 'again' ? 0 : reviewSessionStreak + 1;
    reviewReveal = false;
    pendingCardEnterAnim = true;
    reviewVariantSeed = Math.floor(Math.random() * 9000) + 1000;
    persist(next);
    renderReviewDeck('next');
  };

  const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const activeCardEl = document.getElementById('active-review-card');
  if (activeCardEl && !prefersReduced) {
    isGradingTransition = true;
    activeCardEl.classList.remove('is-entering');
    activeCardEl.classList.add(`is-exiting-${grade}`);
    setTimeout(commitGrade, 165);
  } else {
    commitGrade();
  }
}

/* ==========================================================================
   JSON Export / Import (iOS Share-Safe + Schema-Validated Merge)
   ========================================================================== */

async function triggerExportJson() {
  const nowIso = new Date().toISOString();
  const payload = { ...appState, lastBackupUtc: nowIso };
  const fileName = `elec0137-backup-${nowIso.slice(0, 10)}.json`;
  const jsonText = JSON.stringify(payload, null, 2);

  // Prefer native Web Share with File on iPadOS standalone PWAs ([S2], [O5])
  try {
    if (typeof File !== 'undefined' && navigator.share && navigator.canShare) {
      const file = new File([jsonText], fileName, { type: 'application/json' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'ELEC0137 Study Backup' });
        persist(payload);
        showToast('Backup shared successfully.');
        return;
      }
    }
  } catch (err) {
    if (err?.name === 'AbortError') return; // User canceled share sheet; do not stamp lastBackupUtc
  }

  // Standard download fallback with delayed Blob revoke for iOS Safari ([S2])
  try {
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: fileName });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    persist(payload);
    showToast('Backup exported to JSON.');
  } catch (err) {
    showToast(`Export failed: ${err?.message || 'Unable to save file.'}`, { persist: true });
  }
}

function handleImportFile(file) {
  if (!file) return;
  if (file.size > 200_000) {
    showToast('Import failed: File exceeds the 200 KB limit. Select an ELEC0137 backup JSON file.', { persist: true });
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => {
    showToast('Import failed: Could not read the selected file. Try exporting a fresh backup.', { persist: true });
  };
  reader.onload = () => {
    const knownIds = new Set(getAllCards().map((c) => c.id));
    const res = validateAndMergeImport(appState, String(reader.result || ''), knownIds);
    if (!res.ok) {
      showToast(`Import failed: ${res.error} Check that you selected an ELEC0137 backup JSON file.`, { persist: true });
      return;
    }
    reviewSessionFilter = null; // rebuild queue with merged state
    persist(res.state);
    showToast(`Merged ${res.importedCount} cards (${res.skippedCount} skipped).`);
    route();
  };
  reader.readAsText(file);
}

/* ==========================================================================
   Router (URL-Synced), Error Boundary, Keyboard Shortcuts & Offline SW
   ========================================================================== */

function parseHash() {
  const raw = (window.location.hash || '#home').replace(/^#/, '').trim();
  const [base, query = ''] = raw.split('?');
  if (base === 'mock') return { view: 'mock' };
  if (base === 'review') {
    const params = new URLSearchParams(query);
    const f = params.get('filter') || 'due';
    const valid = f === 'due' || f === 'all' || WEEKS.some((w) => w.id === f);
    return { view: 'review', filter: valid ? f : 'due' };
  }
  if (WEEKS.some((w) => w.id === base)) return { view: base };
  return { view: 'home' };
}

function route() {
  const parsed = parseHash();
  renderTopNav(parsed.view);
  const main = document.getElementById('main-content');
  main?.classList.toggle('is-wide', parsed.view === 'mock');
  document.body.classList.toggle('has-thumb-bar', parsed.view === 'review');
  if (parsed.view !== 'mock') teardownMockWorkbench();
  sectionSpy?.disconnect();
  sectionSpy = null;

  try {
    if (parsed.view === 'mock') {
      renderMockWorkbench(main);
    } else if (parsed.view === 'review') {
      const filterChanged = reviewFilter !== parsed.filter;
      reviewFilter = parsed.filter;
      if (filterChanged) reviewReveal = false;
      ensureSessionQueue(reviewFilter, filterChanged);
      renderReviewDeck();
    } else if (parsed.view === 'home') {
      renderHome(main);
    } else {
      renderWeekSheet(parsed.view);
    }
  } catch (err) {
    clearNode(main);
    main.appendChild(
      el('section', { class: 'surface-card' }, [
        el('h1', { class: 'section-heading', text: 'This view could not render' }),
        el('p', { class: 'prose-block', text: `Reason: ${err?.message || 'Unexpected rendering error.'} Return to Today or reload the page.` }),
        el('a', { href: '#home', class: 'btn btn-primary', text: 'Return to Today' })
      ])
    );
  }

  window.scrollTo({ top: 0, behavior: 'instant' });
  if (!isInitialBootRoute) {
    document.getElementById('main-content')?.focus({ preventScroll: true });
  }
  isInitialBootRoute = false;
  updateGlobalChrome();
}

function registerKeyboardShortcuts() {
  window.addEventListener('keydown', (e) => {
    if (isCardTutorOpen()) return;
    const target = e.target;
    if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
    const parsed = parseHash();

    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
      if (parsed.view === 'review' && reviewUndoStack.length > 0) {
        e.preventDefault();
        undoLastGrade();
      }
      return;
    }

    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (parsed.view === 'review' && currentReviewCardId) {
      const isNeutralTarget = !target || target === document.body || target.id === 'main-content';
      if (e.code === 'Space' && !reviewReveal && isNeutralTarget) {
        e.preventDefault();
        reviewReveal = true;
        renderReviewDeck('reveal');
      } else if (reviewReveal && e.key === '1') {
        handleGrade(currentReviewCardId, 'again');
      } else if (reviewReveal && e.key === '2') {
        handleGrade(currentReviewCardId, 'good');
      } else if (reviewReveal && e.key === '3') {
        handleGrade(currentReviewCardId, 'easy');
      }
    }

    if (e.key === '[' || e.key === ']') {
      const idx = WEEKS.findIndex((w) => w.id === parsed.view);
      if (idx >= 0) {
        const nextIdx = e.key === ']' ? Math.min(WEEKS.length - 1, idx + 1) : Math.max(0, idx - 1);
        window.location.hash = `#${WEEKS[nextIdx].id}`;
      }
    }
  });
}

function promptSwUpdate(waitingWorker) {
  showToast('A newer study version is ready.', {
    persist: true,
    actionLabel: 'Reload',
    onAction: () => {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    }
  });
}

async function initOfflineSupport() {
  const chip = document.getElementById('offline-status');
  const updateBtn = document.getElementById('sw-update-btn');
  await requestPersistentStorage();

  let activeVersionTag = '';
  let isCacheReady = false;
  let swReg = null;
  let manualUpdateRequested = false;

  const renderStatusChip = () => {
    if (!chip) return;
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    chip.classList.toggle('is-ready', isCacheReady && online);
    chip.classList.toggle('is-offline', !online);
    if (!online) {
      chip.textContent = activeVersionTag ? `Offline (${activeVersionTag})` : 'Offline';
      chip.title = 'No internet connection — running from your local offline cache';
    } else if (isCacheReady) {
      chip.textContent = activeVersionTag ? `Ready ${activeVersionTag}` : 'Ready';
      chip.title = 'Online and cached for offline use';
    }
  };

  window.addEventListener('online', renderStatusChip);
  window.addEventListener('offline', renderStatusChip);

  if (!('serviceWorker' in navigator)) {
    if (chip) chip.textContent = 'Local mode';
    if (updateBtn) {
      updateBtn.addEventListener('click', () => window.location.reload());
    }
    return;
  }

  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });

  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    swReg = reg;

    const activateOrPrompt = (worker) => {
      if (manualUpdateRequested) {
        manualUpdateRequested = false;
        showToast('Updating to latest version…');
        worker.postMessage({ type: 'SKIP_WAITING' });
      } else {
        promptSwUpdate(worker);
      }
    };

    if (reg.waiting && navigator.serviceWorker.controller) {
      promptSwUpdate(reg.waiting);
    }

    reg.addEventListener('updatefound', () => {
      const incoming = reg.installing;
      if (!incoming) return;
      incoming.addEventListener('statechange', () => {
        if (incoming.state === 'installed' && navigator.serviceWorker.controller) {
          activateOrPrompt(incoming);
        }
      });
    });

    // Auto-check for updates when switching back to the iPad PWA
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && navigator.onLine !== false) {
        swReg?.update().catch(() => {});
      }
    });

    if (updateBtn) {
      updateBtn.addEventListener('click', async () => {
        if (navigator.onLine === false) {
          showToast('You are offline — connect to Wi-Fi to check for updates.');
          return;
        }
        updateBtn.classList.add('is-spinning');
        updateBtn.disabled = true;
        manualUpdateRequested = true;
        try {
          if (swReg?.waiting) {
            activateOrPrompt(swReg.waiting);
            return;
          }
          await swReg?.update();
          if (swReg?.waiting) {
            activateOrPrompt(swReg.waiting);
          } else if (swReg?.installing) {
            showToast('Downloading update…');
          } else {
            manualUpdateRequested = false;
            showToast(activeVersionTag ? `Already on the latest version (${activeVersionTag}).` : 'Already on the latest version.');
          }
        } catch {
          manualUpdateRequested = false;
          showToast('Could not check for updates right now.');
        } finally {
          setTimeout(() => {
            updateBtn.classList.remove('is-spinning');
            updateBtn.disabled = false;
          }, 350);
        }
      });
    }

    if (chip) chip.textContent = 'Caching…';
    const readyReg = await navigator.serviceWorker.ready;
    const worker = readyReg.active;
    if (worker && chip) {
      const channel = new MessageChannel();
      channel.port1.onmessage = (ev) => {
        const { version, cachedCount, expectedCount } = ev.data || {};
        if (version) activeVersionTag = version.replace('elec0137-', '');
        if (version && cachedCount >= expectedCount) {
          isCacheReady = true;
          renderStatusChip();
        } else if (version) {
          chip.textContent = `Caching (${cachedCount || 0}/${expectedCount || '?'})`;
        }
      };
      worker.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
    }
  } catch {
    if (chip) chip.textContent = 'Cache unavailable';
  }
}

function bootstrap() {
  applyTheme(appState.theme);

  // Sync with OS prefers-color-scheme when set to 'system' (COL-10)
  window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener('change', () => {
    if (appState.theme === 'system') applyTheme('system');
  });

  // Cross-tab state & theme sync (COL-10)
  window.addEventListener('storage', (ev) => {
    if (ev.key === STORAGE_KEY) {
      appState = loadState();
      applyTheme(appState.theme);
      updateGlobalChrome();
    }
  });

  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const order = ['system', 'light', 'dark'];
    const nextTheme = order[(order.indexOf(appState.theme) + 1) % order.length];
    applyTheme(nextTheme);
    persist({ ...appState, theme: nextTheme });
  });

  document.getElementById('btn-export-json')?.addEventListener('click', triggerExportJson);
  const fileInput = document.getElementById('import-file-input');
  document.getElementById('btn-import-json')?.addEventListener('click', () => fileInput?.click());
  fileInput?.addEventListener('change', (e) => {
    handleImportFile(e.target.files?.[0]);
    e.target.value = '';
  });
  document.getElementById('btn-print-sheet')?.addEventListener('click', () => window.print());

  // Keep --topbar-h in sync with the real bar height (it becomes two rows on narrow screens)
  const topBar = document.querySelector('.top-bar');
  if (topBar) {
    const syncTopbar = () => {
      document.documentElement.style.setProperty('--topbar-h', `${Math.round(topBar.getBoundingClientRect().height)}px`);
    };
    syncTopbar();
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(syncTopbar).observe(topBar);
    else window.addEventListener('resize', syncTopbar);
  }

  // Cloud sync account button & automatic background sync
  const syncBtn = document.getElementById('sync-account-btn');
  const syncAccountIcon = (session) => {
    if (!syncBtn) return;
    const validAvatar =
      typeof session?.avatarUrl === 'string' &&
      session.avatarUrl.startsWith('https://lh3.googleusercontent.com/');
    syncBtn.classList.toggle('is-signed-in', Boolean(session));
    syncBtn.classList.toggle('has-avatar', validAvatar);
    syncBtn.title = session ? `Signed in as ${session.username} (Cloud sync active)` : 'Sign in to sync across devices';
    syncBtn.setAttribute('aria-label', syncBtn.title);

    if (validAvatar) {
      const existingImg = syncBtn.querySelector('img.sync-avatar-img');
      if (!existingImg || existingImg.getAttribute('src') !== session.avatarUrl) {
        clearNode(syncBtn);
        const img = el('img', {
          class: 'sync-avatar-img',
          src: session.avatarUrl,
          alt: '',
          referrerpolicy: 'no-referrer',
          decoding: 'async'
        });
        img.addEventListener('error', () => {
          syncBtn.classList.remove('has-avatar');
          clearNode(syncBtn);
          syncBtn.appendChild(
            svgEl('svg', { width: '17', height: '17', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, [
              svgEl('path', { d: 'M20 21a8 8 0 0 0-16 0' }),
              svgEl('circle', { cx: '12', cy: '8', r: '4' })
            ])
          );
        });
        syncBtn.appendChild(img);
      }
    } else if (syncBtn.querySelector('img.sync-avatar-img')) {
      clearNode(syncBtn);
      syncBtn.appendChild(
        svgEl('svg', { width: '17', height: '17', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, [
          svgEl('path', { d: 'M20 21a8 8 0 0 0-16 0' }),
          svgEl('circle', { cx: '12', cy: '8', r: '4' })
        ])
      );
    }
  };
  syncAccountIcon(getAuthSession());
  onAuthChange((session) => {
    syncAccountIcon(session);
    if (parseHash().view === 'home') renderHome(document.getElementById('main-content'));
  });
  syncBtn?.addEventListener('click', () => openSyncModal(getSyncCallbacks()));

  window.addEventListener('online', () => {
    if (getAuthSession()) syncWithCloud({ ...getSyncCallbacks(), quiet: true });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && getAuthSession()) {
      syncWithCloud({ ...getSyncCallbacks(), quiet: true });
    }
  });

  window.addEventListener('hashchange', route);
  registerKeyboardShortcuts();
  route();
  initOfflineSupport();
  completeGoogleLoginIfPresent(getSyncCallbacks()).then((res) => {
    if (!res?.handled && getAuthSession()) {
      syncWithCloud({ ...getSyncCallbacks(), quiet: true });
    }
  });
}

bootstrap();
