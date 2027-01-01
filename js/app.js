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
let pendingCardEnterAnim = false;
let isGradingTransition = false;
let lastBannerRenderKey = null;
let isInitialBootRoute = true;

function persist(nextState) {
  appState = nextState;
  const res = saveState(appState);
  if (!res.ok) {
    showToast(`Could not save locally (${res.error}). Export a JSON backup to keep progress.`, { persist: true });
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
  if (metaTheme) metaTheme.setAttribute('content', resolved === 'dark' ? '#121110' : '#FAF8F4');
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

function renderTopNav(activeRoute) {
  const host = document.getElementById('week-nav-pills');
  if (!host) return;
  clearNode(host);

  WEEKS.forEach((w) => {
    const a = el('a', {
      href: `#${w.id}`,
      class: 'nav-pill',
      'aria-current': activeRoute === w.id ? 'page' : null,
      title: `${w.title} (use [ and ] to switch weeks)`,
      text: w.shortLabel
    });
    host.appendChild(a);
  });

  const rev = document.getElementById('nav-review');
  if (rev) {
    if (activeRoute === 'review') rev.setAttribute('aria-current', 'page');
    else rev.removeAttribute('aria-current');
  }

  const mockNav = document.getElementById('nav-mock');
  if (mockNav) {
    if (activeRoute === 'mock') mockNav.setAttribute('aria-current', 'page');
    else mockNav.removeAttribute('aria-current');
  }

  // Contextual chrome: Print Sheet applies to Week Sheets only (SUB-06)
  const printBtn = document.getElementById('btn-print-sheet');
  if (printBtn) {
    printBtn.hidden = activeRoute === 'review' || activeRoute === 'mock';
  }
}

function getBackupDaysAgo() {
  if (!appState.lastBackupUtc) return null;
  const ms = Date.now() - Date.parse(appState.lastBackupUtc);
  if (Number.isNaN(ms) || ms < 0) return 0;
  return Math.floor(ms / 86_400_000);
}

function updateGlobalChrome() {
  const countdown = document.getElementById('exam-countdown');
  if (countdown) {
    const days = daysUntilExam('2027-01-14');
    countdown.textContent = days === 0 ? 'Exam today' : `${days}d to exam`;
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
    footerMeta.appendChild(el('span', { text: `${dueCount} due` }));
    footerMeta.appendChild(el('span', { text: `${reviewed} graded` }));
    footerMeta.appendChild(el('span', { text: backupText }));
  }

  renderMaldivesBanner();
}

function renderMaldivesBanner() {
  const banner = document.getElementById('maldives-banner');
  if (!banner) return;
  const isStandalone = Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone);
  const backupAgeDays = getBackupDaysAgo();
  const reviewedCount = Object.keys(appState.cards).length;
  const staleBackup = reviewedCount > 0 && (backupAgeDays === null || backupAgeDays >= 3);

  const shouldHide = appState.bannerDismissed || (isStandalone && !staleBackup && Boolean(appState.lastBackupUtc));
  const nextKey = shouldHide
    ? 'hidden'
    : `visible:${isStandalone}:${backupAgeDays}:${reviewedCount > 0}`;

  // Memoize banner DOM so grading/reveal doesn't destroy focus inside the banner ([S6])
  if (nextKey === lastBannerRenderKey) return;
  lastBannerRenderKey = nextKey;

  if (shouldHide) {
    banner.hidden = true;
    return;
  }

  let msg = 'Offline tip: Add to iPad Home Screen and export a backup before travel.';
  if (isStandalone && staleBackup) {
    msg = backupAgeDays === null
      ? `${reviewedCount} graded cards with no backup yet.`
      : `Last backup was ${backupAgeDays} days ago — export a fresh backup.`;
  }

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
   View 1 — Week Sheet (#w1..#w7)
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
  document.title = `Week ${week.number}: ${week.title} — ELEC0137`;

  const header = el('header', { class: 'week-header' }, [
    el('p', { class: 'week-kicker', text: `Week ${week.number} of ${WEEKS.length}` }),
    el('h1', { class: 'week-title', text: week.title }),
    el('p', { class: 'week-subtitle', text: week.subtitle }),
    el('div', { class: 'section-jump', role: 'navigation', 'aria-label': 'Jump to section' }, [
      el('div', { class: 'section-jump-links' }, [
        el('button', { type: 'button', class: 'jump-link', text: 'Summary', onClick: () => scrollToSection('sec-summary') }),
        el('button', { type: 'button', class: 'jump-link', text: `Labs (${week.labs.length})`, onClick: () => scrollToSection('sec-labs') }),
        el('button', { type: 'button', class: 'jump-link', text: `Tutorials (${week.tutorials.length})`, onClick: () => scrollToSection('sec-tutorials') })
      ]),
      el('a', { class: 'btn btn-primary jump-cta', href: `#review?filter=${week.id}`, text: `Practice ${week.shortLabel} (${week.cards.length}) →` })
    ])
  ]);
  main.appendChild(header);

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
   View 2 — Review Deck (#review · 3-Box Leitner · Session Queue + Undo)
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
  clearNode(main);
  document.title = 'Review Deck — ELEC0137';

  ensureSessionQueue(reviewFilter, false);

  const shell = el('div', { class: 'review-shell' });
  main.appendChild(shell);

  const header = el('header', { class: 'week-header review-header' }, [
    el('p', { class: 'week-kicker', text: '3-Box Leitner Spaced Repetition' }),
    el('h1', { class: 'week-title', text: 'Atomic Recall & Blank-Page Drills' }),
    el('p', { class: 'week-subtitle', text: 'One concept per card. Again rotates to the back; Good adds 2 days; Easy adds 5 days.' })
  ]);
  shell.appendChild(header);

  const filterOptions = [
    { id: 'due', label: `Due (${getFilteredCards('due').length})` },
    { id: 'all', label: `All (${getAllCards().length})` },
    ...WEEKS.map((w) => ({ id: w.id, label: `${w.shortLabel} (${w.cards.length})` }))
  ];

  const toolbar = el('div', { class: 'review-toolbar' }, [
    el(
      'div',
      { class: 'filter-pills', role: 'group', 'aria-label': 'Filter review cards' },
      filterOptions.map((f) =>
        el('button', {
          type: 'button',
          class: 'filter-tab',
          'aria-pressed': String(reviewFilter === f.id),
          text: f.label,
          onClick: () => setReviewFilter(f.id)
        })
      )
    )
  ]);
  shell.appendChild(toolbar);
  toolbar.querySelector('.filter-tab[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });

  const allById = new Map(getAllCards().map((c) => [c.id, c]));
  reviewSessionQueue = reviewSessionQueue.filter((id) => allById.has(id));
  if (reviewSessionTotal < reviewSessionQueue.length) {
    reviewSessionTotal = reviewSessionQueue.length;
  }

  // Determinate session progress bar (GPU-composited scaleX)
  if (reviewSessionTotal > 0) {
    const completed = Math.max(0, reviewSessionTotal - reviewSessionQueue.length);
    const ratio = Math.min(1, completed / reviewSessionTotal);
    const fill = el('div', { class: 'review-progress-fill' });
    fill.style.transform = `scaleX(${ratio.toFixed(4)})`;
    shell.appendChild(
      el('div', { class: 'review-progress-wrap' }, [
        el('div', { class: 'review-progress-meta' }, [
          el('span', { text: `${completed} / ${reviewSessionTotal} completed` }),
          reviewSessionStreak >= 2
            ? el('span', { class: 'review-streak-pill', text: `${reviewSessionStreak} streak` })
            : el('span', { text: `${reviewSessionQueue.length} remaining` })
        ]),
        el(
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
      ])
    );
  }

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
          el('a', { href: '#w1', class: 'btn', text: 'Open Week 1' })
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
      el('span', { class: 'card-type-pill', text: card.tag.replace(/\s*·\s*/g, ': ') }),
      el('div', { class: 'card-meta-stats' }, [
        el('span', { class: 'meta-stat', text: rec ? `Box ${rec.box}` : 'New' }),
        rec ? el('span', { class: 'meta-stat', text: `${rec.reviews}×` }) : el('span', { class: 'meta-stat', text: 'Box 1' }),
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

  const liveStatus = el('div', { class: 'sr-only', 'aria-live': 'polite' });
  if (reviewReveal) {
    liveStatus.textContent = 'Answer and marking rubric revealed.';
    const answerArea = el('div', {
      class: focusTarget === 'reveal' ? 'reveal-block is-revealing' : 'reveal-block',
      id: 'review-answer-block',
      tabindex: '-1'
    });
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
  shell.appendChild(stage);

  if (!reviewReveal) {
    shell.appendChild(
      el('div', { class: 'grade-bar-single grade-bar-sticky' }, [
        el('button', {
          type: 'button',
          id: 'btn-reveal-card',
          class: 'btn btn-primary',
          text: 'Reveal answer & rubric',
          onClick: () => {
            reviewReveal = true;
            renderReviewDeck('reveal');
          }
        })
      ])
    );
    shell.appendChild(el('p', { class: 'kbd-hint', text: 'Tap card or Space to reveal   [ / ] to switch weeks' }));
  } else {
    shell.appendChild(
      el('div', { class: 'grade-bar grade-bar-sticky', role: 'group', 'aria-label': 'Grade card' }, [
        el('button', {
          type: 'button',
          id: 'btn-grade-again',
          class: 'btn btn-again',
          text: '1 Again',
          onClick: () => handleGrade(card.id, 'again')
        }),
        el('button', {
          type: 'button',
          id: 'btn-grade-good',
          class: 'btn btn-good',
          text: '2 Good (+2d)',
          onClick: () => handleGrade(card.id, 'good')
        }),
        el('button', {
          type: 'button',
          id: 'btn-grade-easy',
          class: 'btn btn-easy',
          text: '3 Easy (+5d)',
          onClick: () => handleGrade(card.id, 'easy')
        })
      ])
    );
    shell.appendChild(el('p', { class: 'kbd-hint', text: 'Swipe left (Again) / right (Good)   or press 1 / 2 / 3' }));
  }

  // Preserve keyboard/VoiceOver focus across Reveal & Grade DOM swaps ([S6], [P3], [O6])
  if (focusTarget === 'reveal') {
    document.getElementById('btn-grade-again')?.focus({ preventScroll: true });
  } else if (focusTarget === 'next') {
    document.getElementById('btn-reveal-card')?.focus({ preventScroll: true });
  }
}

function handleGrade(cardId, grade) {
  if (isGradingTransition) return;
  const prevRec = appState.cards[cardId] ? { ...appState.cards[cardId] } : null;
  const prevQueue = [...reviewSessionQueue];
  const prevFilter = reviewFilter;
  const prevStreak = reviewSessionStreak;

  const commitGrade = () => {
    isGradingTransition = false;
    const next = gradeCard(appState, cardId, grade);
    reviewSessionQueue = advanceReviewSessionQueue(reviewSessionQueue, cardId, grade);
    reviewSessionStreak = grade === 'again' ? 0 : reviewSessionStreak + 1;
    reviewReveal = false;
    pendingCardEnterAnim = true;
    reviewVariantSeed = Math.floor(Math.random() * 9000) + 1000;
    persist(next);
    renderReviewDeck('next');

    const gradeText = grade === 'again' ? 'Again (moved to back)' : grade === 'good' ? 'Good (+2 days)' : 'Easy (+5 days)';
    showToast(`Graded ${gradeText}.`, {
      durationMs: 6000,
      actionLabel: 'Undo',
      onAction: () => {
        const restoredCards = { ...appState.cards };
        if (prevRec) restoredCards[cardId] = prevRec;
        else delete restoredCards[cardId];
        reviewFilter = prevFilter;
        reviewSessionFilter = prevFilter;
        reviewSessionQueue = prevQueue;
        reviewSessionStreak = prevStreak;
        reviewReveal = false;
        pendingCardEnterAnim = true;
        persist({ ...appState, cards: restoredCards });
        renderReviewDeck('next');
      }
    });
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
  const raw = (window.location.hash || '#w1').replace(/^#/, '').trim();
  const [base, query = ''] = raw.split('?');
  if (base === 'mock') return { view: 'mock' };
  if (base === 'review') {
    const params = new URLSearchParams(query);
    const f = params.get('filter') || 'due';
    const valid = f === 'due' || f === 'all' || WEEKS.some((w) => w.id === f);
    return { view: 'review', filter: valid ? f : 'due' };
  }
  if (WEEKS.some((w) => w.id === base)) return { view: base };
  return { view: 'w1' };
}

function route() {
  const parsed = parseHash();
  renderTopNav(parsed.view);
  const main = document.getElementById('main-content');
  main?.classList.toggle('is-wide', parsed.view === 'mock');
  if (parsed.view !== 'mock') teardownMockWorkbench();

  try {
    if (parsed.view === 'mock') {
      renderMockWorkbench(main);
    } else if (parsed.view === 'review') {
      const filterChanged = reviewFilter !== parsed.filter;
      reviewFilter = parsed.filter;
      if (filterChanged) reviewReveal = false;
      ensureSessionQueue(reviewFilter, filterChanged);
      renderReviewDeck();
    } else {
      renderWeekSheet(parsed.view);
    }
  } catch (err) {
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
  if (!isInitialBootRoute) {
    document.getElementById('main-content')?.focus({ preventScroll: true });
  }
  isInitialBootRoute = false;
  updateGlobalChrome();
}

function registerKeyboardShortcuts() {
  window.addEventListener('keydown', (e) => {
    if (isCardTutorOpen()) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target;
    if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
    const parsed = parseHash();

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

  window.addEventListener('hashchange', route);
  registerKeyboardShortcuts();
  route();
  initOfflineSupport();
}

bootstrap();
