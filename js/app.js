import { WEEKS, getWeekById, getAllCards } from '../weeks/index.js';
import {
  loadState,
  saveState,
  gradeCard,
  isCardDue,
  validateAndMergeImport,
  requestPersistentStorage,
  daysUntilExam
} from './storage.js';
import {
  el,
  clearNode,
  createCompareTable,
  createWorkingPanel,
  createTutorialRevealCard,
  showToast
} from './ui.js';

let appState = loadState();
let reviewFilter = 'due'; // 'due' | 'all' | 'w1'..'w7'
let reviewReveal = false;
let reviewVariantSeed = 4201;
let currentReviewCardId = null;

function persist(nextState) {
  appState = nextState;
  const res = saveState(appState);
  if (!res.ok) {
    showToast(`Storage warning (${res.error}). Export JSON to keep your progress.`);
  }
  updateGlobalChrome();
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const icon = document.getElementById('theme-icon');
  if (icon) icon.textContent = theme === 'dark' ? '☀' : '☾';
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#0D1014' : '#FAF8F5');
}

function getDueCards(filter = 'due') {
  const all = getAllCards();
  if (filter === 'all') return all;
  if (filter === 'due') return all.filter((c) => isCardDue(appState.cards[c.id]));
  return all.filter((c) => c.weekId === filter);
}

function renderTopNav(activeRoute) {
  const host = document.getElementById('week-nav-pills');
  if (!host) return;
  clearNode(host);

  WEEKS.forEach((w) => {
    const a = el('a', {
      href: `#${w.id}`,
      class: `nav-pill ${w.ready ? '' : 'nav-pill-stub'}`.trim(),
      'aria-current': activeRoute === w.id ? 'page' : null,
      title: w.title,
      text: w.shortLabel
    });
    host.appendChild(a);
  });

  const rev = document.getElementById('nav-review');
  if (rev) {
    if (activeRoute === 'review') rev.setAttribute('aria-current', 'page');
    else rev.removeAttribute('aria-current');
  }
}

function updateGlobalChrome() {
  const countdown = document.getElementById('exam-countdown');
  if (countdown) {
    const days = daysUntilExam('2027-01-14');
    countdown.textContent = days === 0 ? 'Exam today' : `Exam in ${days}d`;
  }

  const dueCount = getDueCards('due').length;
  const badge = document.getElementById('due-badge');
  if (badge) {
    badge.textContent = String(dueCount);
    badge.hidden = dueCount === 0;
  }

  const footerMeta = document.getElementById('footer-backup-status');
  if (footerMeta) {
    const reviewed = Object.keys(appState.cards).length;
    const backupText = appState.lastBackupUtc
      ? `Last backup: ${new Date(appState.lastBackupUtc).toLocaleDateString()}`
      : 'Not backed up yet — export JSON before Dec 29';
    footerMeta.textContent = `${dueCount} due · ${reviewed} graded · ${backupText}`;
  }

  renderMaldivesBanner();
}

function renderMaldivesBanner() {
  const banner = document.getElementById('maldives-banner');
  if (!banner) return;
  const isStandalone = window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone;
  if (appState.bannerDismissed || (isStandalone && appState.lastBackupUtc)) {
    banner.hidden = true;
    return;
  }
  clearNode(banner);
  banner.hidden = false;
  banner.appendChild(
    el('span', {
      text: 'iPad / Maldives Offline Tip: Tap Share → Add to Home Screen in iPad Safari so iOS does not clear your review progress after 7 days, and export a JSON backup to Files/iCloud before Dec 29.'
    })
  );
  banner.appendChild(
    el('div', { class: 'notice-actions' }, [
      el('button', {
        type: 'button',
        class: 'btn',
        text: 'Export Backup Now',
        onClick: triggerExportJson
      }),
      el('button', {
        type: 'button',
        class: 'text-btn',
        text: 'Dismiss',
        onClick: () => persist({ ...appState, bannerDismissed: true })
      })
    ])
  );
}

/* ==========================================================================
   View 1 — Week Sheet (#w1..#w7)
   ========================================================================== */

function renderWeekSheet(weekId) {
  const main = document.getElementById('main-content');
  clearNode(main);
  const week = getWeekById(weekId);

  const header = el('header', { class: 'week-header' }, [
    el('p', { class: 'week-kicker', text: `UCL ELEC0137 · Week ${week.number} of 7` }),
    el('h1', { class: 'week-title', text: week.title }),
    el('p', { class: 'week-subtitle', text: week.subtitle })
  ]);

  if (week.ready) {
    header.appendChild(
      el('div', { class: 'section-jump' }, [
        el('a', { class: 'jump-link', href: '#sec-summary', text: '1-Page Summary' }),
        el('a', { class: 'jump-link', href: '#sec-labs', text: `Interactive Labs (${week.labs.length})` }),
        el('a', { class: 'jump-link', href: '#sec-tutorials', text: `Worked Tutorials (${week.tutorials.length})` }),
        el('a', { class: 'jump-link', href: '#review', text: `Review Cards (${week.cards.length}) →` })
      ])
    );
  }
  main.appendChild(header);

  if (!week.ready) {
    const stubCard = el('section', { class: 'surface-card' }, [
      el('h2', { class: 'section-heading', text: `Week ${week.number} — Planned Interactive Labs` }),
      el('p', {
        class: 'section-lead',
        text: 'This week is scaffolded in the module registry and ready to populate next using the same declarative-SVG lab & Leitner card engine.'
      }),
      el(
        'ul',
        { class: 'prose-block' },
        (week.plannedLabs || []).map((item) => el('li', { text: item }))
      ),
      el('div', { style: 'margin-top: 1rem;' }, [
        el('a', { href: '#w1', class: 'btn btn-primary', text: '← Back to Week 1 (Live)' })
      ])
    ]);
    main.appendChild(stubCard);
    return;
  }

  // Section 1: 1-Page Visual Summary + Cited Facts + Static Annotated SVGs
  const summarySec = el('section', { class: 'content-section', id: 'sec-summary' }, [
    el('h2', { class: 'section-heading', text: '1-Page Visual Summary & Cited Constants' }),
    el('p', { class: 'section-lead', text: 'Condensed directly from your ELEC0137 Week 1 lecture deck for quick desk or iPad beach review.' })
  ]);

  week.summaryBlocks.forEach((blk) => {
    summarySec.appendChild(
      el('article', { class: 'surface-card' }, [
        el('h3', { text: blk.heading }),
        el(
          'div',
          { class: 'prose-block' },
          [el('ul', {}, blk.bullets.map((b) => el('li', { text: b })))]
        )
      ])
    );
  });

  if (week.citedFacts?.length) {
    summarySec.appendChild(
      el('article', { class: 'surface-card' }, [
        el('h3', { text: 'Exam-Critical Constants (Slide-Verified)' }),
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

  // Section 2: Interactive Declarative-SVG Labs
  const labsSec = el('section', { class: 'content-section', id: 'sec-labs' }, [
    el('h2', { class: 'section-heading', text: 'Interactive Visual Labs' }),
    el('p', { class: 'section-lead', text: 'Play with assumptions, watch the SVG diagrams respond in real time, and verify every step of the exam math.' })
  ]);
  week.labs.forEach((mountFn) => mountFn(labsSec));
  main.appendChild(labsSec);

  // Section 3: Worked Tutorials
  const tutSec = el('section', { class: 'content-section', id: 'sec-tutorials' }, [
    el('h2', { class: 'section-heading', text: 'Worked Tutorial Questions' }),
    el('p', { class: 'section-lead', text: 'Attempt on blank paper first, then tap to check your working and units.' })
  ]);
  week.tutorials.forEach((tut) => tutSec.appendChild(createTutorialRevealCard(tut)));
  main.appendChild(tutSec);
}

/* ==========================================================================
   View 2 — Review Deck (#review · 3-Box Leitner)
   ========================================================================== */

function renderReviewDeck() {
  const main = document.getElementById('main-content');
  clearNode(main);

  const header = el('header', { class: 'week-header' }, [
    el('p', { class: 'week-kicker', text: 'Maldives Spaced-Repetition Deck · 3-Box Leitner' }),
    el('h1', { class: 'week-title', text: 'Active Recall & Blank-Page Drills' }),
    el('p', { class: 'week-subtitle', text: 'Again → Box 1 (Today) · Good → Box 2 (+2 days) · Easy → Box 3 (+5 days). Draw diagrams on paper or iPad Notes before tapping Reveal.' })
  ]);
  main.appendChild(header);

  const filterOptions = [
    { id: 'due', label: `Due (${getDueCards('due').length})` },
    { id: 'all', label: `All (${getAllCards().length})` },
    ...WEEKS.filter((w) => w.ready).map((w) => ({ id: w.id, label: `${w.shortLabel} (${w.cards.length})` }))
  ];

  const toolbar = el('div', { class: 'review-toolbar' }, [
    el(
      'div',
      { class: 'filter-pills', role: 'group', 'aria-label': 'Filter review cards' },
      filterOptions.map((f) =>
        el('button', {
          type: 'button',
          class: 'seg-btn',
          'aria-pressed': String(reviewFilter === f.id),
          text: f.label,
          onClick: () => {
            reviewFilter = f.id;
            reviewReveal = false;
            renderReviewDeck();
          }
        })
      )
    )
  ]);
  main.appendChild(toolbar);

  const queue = getDueCards(reviewFilter);
  if (queue.length === 0) {
    currentReviewCardId = null;
    main.appendChild(
      el('section', { class: 'review-card' }, [
        el('h2', { class: 'section-heading', text: 'All caught up for today!' }),
        el('p', {
          class: 'prose-block',
          text: 'Every card in this filter is scheduled for a future day. Switch to "All" for extra practice, or return to the Week 1 interactive labs.'
        }),
        el('div', { class: 'lab-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn btn-primary',
            text: 'Practice All Cards',
            onClick: () => {
              reviewFilter = 'all';
              reviewReveal = false;
              renderReviewDeck();
            }
          }),
          el('a', { href: '#w1', class: 'btn', text: 'Open Week 1 Labs' })
        ])
      ])
    );
    return;
  }

  const card = queue[0];
  currentReviewCardId = card.id;
  const rec = appState.cards[card.id];
  const boxLabel = rec ? `Box ${rec.box} · Reviewed ${rec.reviews}×` : 'New Card · Box 1';

  const cardEl = el('section', { class: 'review-card', id: 'active-review-card' });
  cardEl.appendChild(
    el('div', { class: 'card-meta-row' }, [
      el('span', { class: 'card-type-pill', text: card.tag }),
      el('span', { text: `${boxLabel} · ${queue.length} remaining` })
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
          text: `New Numbers (Seed #${reviewVariantSeed})`,
          onClick: () => {
            reviewVariantSeed = Math.floor(Math.random() * 9000) + 1000;
            reviewReveal = false;
            renderReviewDeck();
          }
        })
      ])
    );
  } else {
    cardEl.appendChild(el('div', { class: 'card-prompt', text: card.prompt }));
  }

  if (reviewReveal) {
    const answerArea = el('div', { class: 'reveal-block' });
    if (card.type === 'blank-page') {
      if (card.buildSvg) {
        answerArea.appendChild(el('div', { class: 'svg-stage' }, [card.buildSvg()]));
      }
      answerArea.appendChild(el('h3', { text: 'Closed-Book Marking Checklist' }));
      answerArea.appendChild(
        el(
          'ul',
          { class: 'rubric-list' },
          card.rubric.map((item) => el('li', {}, [el('span', { text: '✓' }), el('span', { text: item })]))
        )
      );
    } else if (card.type === 'calc-variant' && variantData) {
      answerArea.appendChild(createWorkingPanel('Worked Solution', variantData.steps));
    } else if (card.type === 'compare') {
      answerArea.appendChild(createCompareTable(card.headers, card.rows));
    } else {
      answerArea.appendChild(el('div', { class: 'prose-block' }, [el('p', { text: card.answer })]));
    }
    cardEl.appendChild(answerArea);
  }

  main.appendChild(cardEl);

  if (!reviewReveal) {
    main.appendChild(
      el('div', { class: 'grade-bar-single grade-bar-sticky' }, [
        el('button', {
          type: 'button',
          id: 'btn-reveal-card',
          class: 'btn btn-primary',
          text: 'Reveal Answer & Rubric',
          onClick: () => {
            reviewReveal = true;
            renderReviewDeck();
          }
        })
      ])
    );
    main.appendChild(el('p', { class: 'kbd-hint', text: 'Keyboard: Space to reveal · [ / ] to switch weeks' }));
  } else {
    main.appendChild(
      el('div', { class: 'grade-bar grade-bar-sticky' }, [
        el('button', {
          type: 'button',
          class: 'btn btn-again',
          text: '1 · Again (Today)',
          onClick: () => handleGrade(card.id, 'again')
        }),
        el('button', {
          type: 'button',
          class: 'btn btn-good',
          text: '2 · Good (+2d)',
          onClick: () => handleGrade(card.id, 'good')
        }),
        el('button', {
          type: 'button',
          class: 'btn btn-easy',
          text: '3 · Easy (+5d)',
          onClick: () => handleGrade(card.id, 'easy')
        })
      ])
    );
    main.appendChild(el('p', { class: 'kbd-hint', text: 'Keyboard: 1 Again · 2 Good · 3 Easy' }));
  }
}

function handleGrade(cardId, grade) {
  const next = gradeCard(appState, cardId, grade);
  reviewReveal = false;
  reviewVariantSeed = Math.floor(Math.random() * 9000) + 1000;
  persist(next);
  renderReviewDeck();
}

/* ==========================================================================
   JSON Export / Import (Schema-Validated Merge)
   ========================================================================== */

function triggerExportJson() {
  const nowIso = new Date().toISOString();
  const next = { ...appState, lastBackupUtc: nowIso };
  persist(next);

  const blob = new Blob([JSON.stringify(next, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: `elec0137-backup-${nowIso.slice(0, 10)}.json` });
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast('Progress exported to JSON backup.');
}

function handleImportFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const knownIds = new Set(getAllCards().map((c) => c.id));
    const res = validateAndMergeImport(appState, String(reader.result || ''), knownIds);
    if (!res.ok) {
      showToast(`Import failed: ${res.error}`);
      return;
    }
    persist(res.state);
    showToast(`Merged ${res.importedCount} cards (${res.skippedCount} skipped).`);
    route();
  };
  reader.readAsText(file);
}

/* ==========================================================================
   Router, Keyboard Shortcuts & Offline Service Worker
   ========================================================================== */

function getRoute() {
  const hash = (window.location.hash || '#w1').replace(/^#/, '').trim();
  if (hash === 'review') return 'review';
  if (WEEKS.some((w) => w.id === hash)) return hash;
  // Section anchors inside current week shouldn't reset to w1
  if (hash.startsWith('sec-') || hash.startsWith('lab-')) return null;
  return 'w1';
}

function route() {
  const target = getRoute();
  if (!target) return;
  renderTopNav(target);
  if (target === 'review') {
    renderReviewDeck();
  } else {
    renderWeekSheet(target);
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
  updateGlobalChrome();
}

function registerKeyboardShortcuts() {
  window.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    const current = getRoute();

    if (current === 'review' && currentReviewCardId) {
      if (e.code === 'Space' && !reviewReveal) {
        e.preventDefault();
        reviewReveal = true;
        renderReviewDeck();
      } else if (reviewReveal && e.key === '1') {
        handleGrade(currentReviewCardId, 'again');
      } else if (reviewReveal && e.key === '2') {
        handleGrade(currentReviewCardId, 'good');
      } else if (reviewReveal && e.key === '3') {
        handleGrade(currentReviewCardId, 'easy');
      }
    }

    if (e.key === '[' || e.key === ']') {
      const idx = WEEKS.findIndex((w) => w.id === current);
      if (idx >= 0) {
        const nextIdx = e.key === ']' ? Math.min(WEEKS.length - 1, idx + 1) : Math.max(0, idx - 1);
        window.location.hash = `#${WEEKS[nextIdx].id}`;
      }
    }
  });
}

async function initOfflineSupport() {
  const chip = document.getElementById('offline-status');
  await requestPersistentStorage();

  if (!('serviceWorker' in navigator)) {
    if (chip) chip.textContent = 'Local mode';
    return;
  }

  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    const active = reg.active || reg.waiting || reg.installing;
    if (active && chip) {
      const channel = new MessageChannel();
      channel.port1.onmessage = (ev) => {
        if (ev.data?.version) {
          chip.textContent = `Offline ready ✓ ${ev.data.version.replace('elec0137-', '')}`;
          chip.classList.add('is-ready');
        }
      };
      active.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
      setTimeout(() => {
        if (!chip.classList.contains('is-ready')) {
          chip.textContent = 'Offline ready ✓ v1';
          chip.classList.add('is-ready');
        }
      }, 600);
    }
  } catch {
    if (chip) chip.textContent = 'Offline unavailable';
  }
}

function bootstrap() {
  applyTheme(appState.theme);

  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const nextTheme = appState.theme === 'dark' ? 'light' : 'dark';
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

  window.addEventListener('hashchange', route);
  registerKeyboardShortcuts();
  route();
  initOfflineSupport();
}

bootstrap();
