import { WEEKS, getWeekById, getAllCards } from '../weeks/index.js';
import {
  STORAGE_KEY,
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
  svgEl,
  clearNode,
  createCompareTable,
  createWorkingPanel,
  createTutorialRevealCard,
  showToast
} from './ui.js';

let appState = loadState();
let reviewFilter = 'due'; // synced to URL hash: #review?filter=...
let reviewReveal = false;
let reviewVariantSeed = 4201;
let currentReviewCardId = null;

function persist(nextState) {
  appState = nextState;
  const res = saveState(appState);
  if (!res.ok) {
    showToast(`Could not save locally (${res.error}). Export a JSON backup to keep progress.`);
  }
  updateGlobalChrome();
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
    const labelMap = { system: 'Theme: System (click for Light)', light: 'Theme: Light (click for Dark)', dark: 'Theme: Dark (click for System)' };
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
      // System auto icon (half-filled circle)
      svg.appendChild(svgEl('circle', { cx: 12, cy: 12, r: 9 }));
      svg.appendChild(svgEl('path', { d: 'M12 3a9 9 0 0 1 0 18z', fill: 'currentColor' }));
    }
    btn.appendChild(svg);
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', resolved === 'dark' ? '#111110' : '#FAF8F4');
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

  // Contextual chrome: Print Sheet applies to Week Sheets, not single flashcards (SUB-06)
  const printBtn = document.getElementById('btn-print-sheet');
  if (printBtn) {
    printBtn.hidden = activeRoute === 'review';
  }
}

function updateGlobalChrome() {
  const countdown = document.getElementById('exam-countdown');
  if (countdown) {
    const days = daysUntilExam('2027-01-14');
    countdown.textContent = days === 0 ? 'Exam today' : `${days}d to exam`;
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
      ? `Backed up ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(appState.lastBackupUtc))}`
      : 'Not backed up yet';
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
      text: 'iPad offline tip: Add this page to your Home Screen in Safari so iOS keeps your review history past 7 days, and export a backup before traveling.'
    })
  );
  banner.appendChild(
    el('div', { class: 'notice-actions' }, [
      el('button', {
        type: 'button',
        class: 'btn',
        text: 'Export backup',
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
    el('p', { class: 'week-kicker', text: `Week ${week.number} of ${WEEKS.length}` }),
    el('h1', { class: 'week-title', text: week.title }),
    el('p', { class: 'week-subtitle', text: week.subtitle })
  ]);

  if (week.ready) {
    header.appendChild(
      el('div', { class: 'section-jump' }, [
        el('a', { class: 'jump-link', href: '#sec-summary', text: 'Summary' }),
        el('a', { class: 'jump-link', href: '#sec-labs', text: `Interactive Labs (${week.labs.length})` }),
        el('a', { class: 'jump-link', href: '#sec-tutorials', text: `Worked Tutorials (${week.tutorials.length})` }),
        el('a', { class: 'jump-link', href: `#review?filter=${week.id}`, text: `Review ${week.shortLabel} (${week.cards.length})` })
      ])
    );
  }
  main.appendChild(header);

  if (!week.ready) {
    const stubCard = el('section', { class: 'surface-card' }, [
      el('h2', { class: 'section-heading', text: `Week ${week.number} coming soon` }),
      el('p', { class: 'section-lead', text: 'This module is scaffolded and ready for labs and review cards.' }),
      el('a', { href: '#w1', class: 'btn btn-primary', text: 'Back to Week 1' })
    ]);
    main.appendChild(stubCard);
    return;
  }

  // Section 1: Flattened editorial summary (eliminates stacked card-itis)
  const summarySec = el('section', { class: 'content-section', id: 'sec-summary' }, [
    el('h2', { class: 'section-heading', text: 'Summary & Slide-Verified Constants' })
  ]);

  week.summaryBlocks.forEach((blk) => {
    summarySec.appendChild(
      el('article', { class: 'summary-group' }, [
        el('h3', { text: blk.heading }),
        el('div', { class: 'prose-block' }, [el('ul', {}, blk.bullets.map((b) => el('li', { text: b })))])
      ])
    );
  });

  if (week.citedFacts?.length) {
    summarySec.appendChild(
      el('div', { class: 'summary-group' }, [
        el('h3', { text: 'Exam-Critical Constants' }),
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
    el('h2', { class: 'section-heading', text: 'Interactive Labs' })
  ]);
  week.labs.forEach((mountFn) => mountFn(labsSec));
  main.appendChild(labsSec);

  // Section 3: Worked Tutorials
  const tutSec = el('section', { class: 'content-section', id: 'sec-tutorials' }, [
    el('h2', { class: 'section-heading', text: 'Worked Tutorials' })
  ]);
  week.tutorials.forEach((tut) => tutSec.appendChild(createTutorialRevealCard(tut)));
  main.appendChild(tutSec);
}

/* ==========================================================================
   View 2 — Review Deck (#review · 3-Box Leitner · URL-Synced Filter)
   ========================================================================== */

function setReviewFilter(nextFilter) {
  reviewFilter = nextFilter;
  reviewReveal = false;
  const targetHash = nextFilter === 'due' ? '#review' : `#review?filter=${encodeURIComponent(nextFilter)}`;
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  } else {
    renderReviewDeck();
  }
}

function renderReviewDeck() {
  const main = document.getElementById('main-content');
  clearNode(main);

  const header = el('header', { class: 'week-header' }, [
    el('p', { class: 'week-kicker', text: '3-Box Leitner Spaced Repetition' }),
    el('h1', { class: 'week-title', text: 'Active Recall & Blank-Page Drills' }),
    el('p', { class: 'week-subtitle', text: 'Again schedules today, Good schedules in +2 days, Easy in +5 days. Sketch diagrams on paper before tapping Reveal.' })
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
          onClick: () => setReviewFilter(f.id)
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
        el('h2', { class: 'section-heading', text: 'All caught up in this queue' }),
        el('p', {
          class: 'prose-block',
          text: 'Every card matching this filter is scheduled for a later day. Clear the filter to practice all cards or jump back to a Week Sheet.'
        }),
        el('div', { class: 'lab-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn btn-primary',
            text: 'Practice all cards',
            onClick: () => setReviewFilter('all')
          }),
          el('a', { href: '#w1', class: 'btn', text: 'Open Week 1' })
        ])
      ])
    );
    return;
  }

  const card = queue[0];
  currentReviewCardId = card.id;
  const rec = appState.cards[card.id];
  const boxLabel = rec ? `Box ${rec.box} · Reviewed ${rec.reviews}×` : 'New card · Box 1';

  const cardEl = el('section', { class: 'review-card', id: 'active-review-card' });
  cardEl.appendChild(
    el('div', { class: 'card-meta-row' }, [
      el('span', { class: 'card-type-pill', text: card.tag }),
      el('span', { text: `${boxLabel} · ${queue.length} left` })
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
      answerArea.appendChild(el('h3', { text: 'Marking Checklist' }));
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
          text: 'Reveal answer & rubric',
          onClick: () => {
            reviewReveal = true;
            renderReviewDeck();
          }
        })
      ])
    );
    main.appendChild(el('p', { class: 'kbd-hint', text: 'Space to reveal · [ / ] to switch weeks' }));
  } else {
    main.appendChild(
      el('div', { class: 'grade-bar grade-bar-sticky' }, [
        el('button', {
          type: 'button',
          class: 'btn btn-again',
          text: '1 · Again',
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
    main.appendChild(el('p', { class: 'kbd-hint', text: '1 Again · 2 Good · 3 Easy' }));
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
  showToast('Backup exported to JSON.');
}

function handleImportFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const knownIds = new Set(getAllCards().map((c) => c.id));
    const res = validateAndMergeImport(appState, String(reader.result || ''), knownIds);
    if (!res.ok) {
      showToast(`Import failed: ${res.error} Check that you selected an ELEC0137 backup JSON file.`);
      return;
    }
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
  const raw = (window.location.hash || '#w1').replace(/^#/, '').trim();
  const [base, query = ''] = raw.split('?');
  if (base === 'review') {
    const params = new URLSearchParams(query);
    const f = params.get('filter') || 'due';
    const valid = f === 'due' || f === 'all' || WEEKS.some((w) => w.id === f);
    return { view: 'review', filter: valid ? f : 'due' };
  }
  if (WEEKS.some((w) => w.id === base)) return { view: base };
  if (base.startsWith('sec-') || base.startsWith('lab-')) return null;
  return { view: 'w1' };
}

function route() {
  const parsed = parseHash();
  if (!parsed) return;
  renderTopNav(parsed.view);

  try {
    if (parsed.view === 'review') {
      reviewFilter = parsed.filter;
      renderReviewDeck();
    } else {
      renderWeekSheet(parsed.view);
    }
  } catch (err) {
    const main = document.getElementById('main-content');
    clearNode(main);
    main.appendChild(
      el('section', { class: 'surface-card' }, [
        el('h1', { class: 'section-heading', text: 'This view could not render' }),
        el('p', { class: 'prose-block', text: `Reason: ${err?.message || 'Unexpected rendering error.'} Return to Week 1 or reload the page.` }),
        el('a', { href: '#w1', class: 'btn btn-primary', text: 'Return to Week 1' })
      ])
    );
  }

  window.scrollTo({ top: 0, behavior: 'instant' });
  updateGlobalChrome();
}

function registerKeyboardShortcuts() {
  window.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    const parsed = parseHash();
    if (!parsed) return;

    if (parsed.view === 'review' && currentReviewCardId) {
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
      const idx = WEEKS.findIndex((w) => w.id === parsed.view);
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
          chip.textContent = `Offline ✓ ${ev.data.version.replace('elec0137-', '')}`;
          chip.classList.add('is-ready');
        }
      };
      active.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
      setTimeout(() => {
        if (!chip.classList.contains('is-ready')) {
          chip.textContent = 'Offline ✓ v4';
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

  window.addEventListener('hashchange', route);
  registerKeyboardShortcuts();
  route();
  initOfflineSupport();
}

bootstrap();
