/**
 * View 3 — Apple Pencil Pro Mock Exam & Scratchpad Workbench (#mock)
 * - Compact merged header + mode bar so iPad landscape puts the canvas immediately above the fold
 * - Deadline-based exam timer (live DOM query, background-safe, auto-submits at 0, route teardown)
 * - Persistent mock state under dedicated localStorage key (elec0137.mock.v1)
 * - Frozen readonly inputs + score snapshot on submit, inline blank-question submit guard
 * - Focus preservation on Check/Reveal/Q-nav and async route guard on AI check
 */

import { el, clearNode, createWorkingPanel, showToast } from './ui.js';
import { MOCK_TEMPLATES, buildFullMockPaper, gradeCheckpoint } from './mocks.js';
import { createPencilCanvas } from './pencil-canvas.js';
import {
  getSavedGeminiKey,
  setSavedGeminiKey,
  getSavedFallbackGeminiKey,
  setSavedFallbackGeminiKey,
  hasAnySavedGeminiKey,
  assessHandwritingWithGemini
} from './ai-grader.js';

const MOCK_STORAGE_KEY = 'elec0137.mock.v1';

function loadMockPersisted() {
  try {
    const raw = localStorage.getItem(MOCK_STORAGE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object') return null;
    return p;
  } catch {
    return null;
  }
}

const persisted = loadMockPersisted();
const initialExamSeed = Number.isInteger(persisted?.examSeed) ? persisted.examSeed : 4017;

const mockState = {
  mode: persisted?.mode === 'exam' ? 'exam' : 'drill',
  drillTemplateId: MOCK_TEMPLATES.some((t) => t.id === persisted?.drillTemplateId)
    ? persisted.drillTemplateId
    : MOCK_TEMPLATES[0].id,
  drillSeed: Number.isInteger(persisted?.drillSeed) ? persisted.drillSeed : 2027,
  examSeed: initialExamSeed,
  examPaper: buildFullMockPaper(initialExamSeed),
  examIndex: Number.isInteger(persisted?.examIndex) ? Math.max(0, Math.min(MOCK_TEMPLATES.length - 1, persisted.examIndex)) : 0,
  examSubmitted: Boolean(persisted?.examSubmitted),
  examFinalScore: persisted?.examFinalScore || null,
  examDeadlineMs: Number.isFinite(persisted?.examDeadlineMs) ? persisted.examDeadlineMs : null,
  timerSecondsLeft: Number.isFinite(persisted?.timerSecondsLeft) ? Math.max(0, persisted.timerSecondsLeft) : 120 * 60,
  showKeyPanel: false,
  confirmSubmitPending: false,
  answers: new Map(Object.entries(persisted?.answers || {})),
  checked: new Map(Object.entries(persisted?.checked || {})),
  revealed: new Map(Object.entries(persisted?.revealed || {})),
  aiResults: new Map(),
  overlayVisible: new Map()
};

let timerHandle = null;
let activePencilPad = null;
let lastScrolledTopicKey = null;
let saveDebounceId = null;

function persistMockStateNow() {
  try {
    const payload = {
      mode: mockState.mode,
      drillTemplateId: mockState.drillTemplateId,
      drillSeed: mockState.drillSeed,
      examSeed: mockState.examSeed,
      examIndex: mockState.examIndex,
      examSubmitted: mockState.examSubmitted,
      examFinalScore: mockState.examFinalScore,
      examDeadlineMs: mockState.examDeadlineMs,
      timerSecondsLeft: getRemainingSeconds(),
      answers: Object.fromEntries(mockState.answers),
      checked: Object.fromEntries(mockState.checked),
      revealed: Object.fromEntries(mockState.revealed)
    };
    localStorage.setItem(MOCK_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore quota errors
  }
}

function schedulePersistMockState() {
  if (saveDebounceId) clearTimeout(saveDebounceId);
  saveDebounceId = setTimeout(persistMockStateNow, 300);
}

function getRemainingSeconds() {
  if (mockState.examDeadlineMs) {
    return Math.max(0, Math.ceil((mockState.examDeadlineMs - Date.now()) / 1000));
  }
  return Math.max(0, Math.round(mockState.timerSecondsLeft));
}

function formatTimer(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function stopExamTimer() {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
  if (mockState.examDeadlineMs) {
    mockState.timerSecondsLeft = getRemainingSeconds();
    mockState.examDeadlineMs = null;
  }
}

function ensureExamTimerLoop(main) {
  if (!mockState.examDeadlineMs || mockState.examSubmitted) return;
  if (timerHandle) return;
  timerHandle = setInterval(() => {
    const rem = getRemainingSeconds();
    mockState.timerSecondsLeft = rem;
    // Always query the live DOM node so re-renders never detach timer updates ([S1])
    const liveEl = document.querySelector('.mock-timer-val');
    if (liveEl) liveEl.textContent = formatTimer(rem);
    if (rem <= 0) {
      stopExamTimer();
      submitFullExamPaper(main, true);
    }
  }, 500);
}

export function teardownMockWorkbench() {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
  if (activePencilPad) {
    activePencilPad.destroy();
    activePencilPad = null;
  }
  persistMockStateNow();
}

function getActiveQuestion() {
  if (mockState.mode === 'exam') {
    const q = mockState.examPaper.questions[mockState.examIndex];
    return { q, key: `exam:${mockState.examSeed}:${q.id}` };
  }
  const tpl = MOCK_TEMPLATES.find((t) => t.id === mockState.drillTemplateId) || MOCK_TEMPLATES[0];
  const q = tpl.generate(mockState.drillSeed);
  return { q, key: `drill:${mockState.drillSeed}:${q.id}` };
}

function computeQuestionScore(q, key) {
  const ans = mockState.answers.get(key) || {};
  const details = q.checkpoints.map((cp) => ({
    cp,
    res: gradeCheckpoint(cp, ans[cp.key] || '')
  }));
  const earned = details.reduce((sum, d) => sum + d.res.earnedMarks, 0);
  const max = details.reduce((sum, d) => sum + d.res.maxMarks, 0);
  return { details, earned, max };
}

function submitFullExamPaper(main, autoTriggered = false) {
  stopExamTimer();
  let totalEarned = 0;
  let totalMax = 0;
  mockState.examPaper.questions.forEach((eq) => {
    const sc = computeQuestionScore(eq, `exam:${mockState.examSeed}:${eq.id}`);
    totalEarned += sc.earned;
    totalMax += sc.max;
  });
  // Freeze score snapshot at submit time ([S10])
  mockState.examFinalScore = {
    earned: totalEarned,
    max: totalMax,
    pct: totalMax ? Math.round((totalEarned / totalMax) * 100) : 0
  };
  mockState.examSubmitted = true;
  mockState.confirmSubmitPending = false;
  persistMockStateNow();
  if (autoTriggered) {
    showToast('2-hour exam timer ended — paper auto-submitted.', { persist: true });
  }
  if (window.location.hash.startsWith('#mock')) {
    renderMockWorkbench(main, 'score');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

export function renderMockWorkbench(main, focusTarget = null) {
  if (activePencilPad) {
    activePencilPad.destroy();
    activePencilPad = null;
  }
  clearNode(main);
  document.title = 'Mock Lab — ELEC0137';

  // Resume live timer loop if returning to #mock with an active deadline
  if (mockState.mode === 'exam' && mockState.examDeadlineMs && !mockState.examSubmitted) {
    if (getRemainingSeconds() <= 0) {
      submitFullExamPaper(main, true);
      return;
    }
    ensureExamTimerLoop(main);
  }

  const { q, key } = getActiveQuestion();
  const savedAnswers = mockState.answers.get(key) || {};
  const isExamFrozen = mockState.mode === 'exam' && mockState.examSubmitted;
  const isChecked = Boolean(mockState.checked.get(key) || isExamFrozen);
  const isRevealed = Boolean(mockState.revealed.get(key) || isChecked);
  const aiResult = mockState.aiResults.get(key) || null;
  const keySaved = hasAnySavedGeminiKey();
  const isTimerRunning = Boolean(mockState.examDeadlineMs);

  // Compact merged Header + Mode Bar ([P3], [P4]) — puts Apple Pencil canvas right above the fold
  const timerReadout = el('span', { class: 'mono mock-timer-val', text: formatTimer(getRemainingSeconds()) });
  const topBar = el('header', { class: 'mock-compact-header' }, [
    el('div', { class: 'mock-title-group' }, [
      el('h1', { class: 'mock-compact-title', text: 'Mock Lab' }),
      el('div', { class: 'segmented mock-mode-seg', role: 'group', 'aria-label': 'Mock mode' }, [
        el('button', {
          type: 'button',
          class: 'seg-btn',
          'aria-pressed': String(mockState.mode === 'drill'),
          text: 'Topic Drills',
          onClick: () => {
            stopExamTimer();
            mockState.mode = 'drill';
            mockState.confirmSubmitPending = false;
            persistMockStateNow();
            renderMockWorkbench(main);
          }
        }),
        el('button', {
          type: 'button',
          class: 'seg-btn',
          'aria-pressed': String(mockState.mode === 'exam'),
          text: `Full Mock (${mockState.examPaper.totalMarks}m)`,
          onClick: () => {
            mockState.mode = 'exam';
            persistMockStateNow();
            renderMockWorkbench(main);
          }
        })
      ])
    ]),
    el('div', { class: 'mock-mode-actions' }, [
      mockState.mode === 'exam' && !mockState.examSubmitted
        ? el(
            'button',
            {
              type: 'button',
              class: 'btn',
              onClick: () => {
                if (isTimerRunning) {
                  stopExamTimer();
                } else {
                  mockState.examDeadlineMs = Date.now() + getRemainingSeconds() * 1000;
                  ensureExamTimerLoop(main);
                }
                persistMockStateNow();
                renderMockWorkbench(main);
              }
            },
            [el('span', { text: isTimerRunning ? 'Pause ' : 'Start ' }), timerReadout]
          )
        : null,
      el('button', {
        type: 'button',
        class: 'text-btn',
        text: mockState.mode === 'exam' ? `New Paper (#${mockState.examSeed})` : `New Numbers (#${mockState.drillSeed})`,
        onClick: () => {
          const nextSeed = Math.floor(Math.random() * 8999) + 1000;
          if (mockState.mode === 'exam') {
            stopExamTimer();
            mockState.examSeed = nextSeed;
            mockState.examPaper = buildFullMockPaper(nextSeed);
            mockState.examIndex = 0;
            mockState.examSubmitted = false;
            mockState.examFinalScore = null;
            mockState.confirmSubmitPending = false;
            mockState.timerSecondsLeft = 120 * 60;
          } else {
            mockState.drillSeed = nextSeed;
          }
          persistMockStateNow();
          renderMockWorkbench(main);
        }
      }),
      el('button', {
        type: 'button',
        class: 'text-btn',
        'aria-expanded': String(mockState.showKeyPanel),
        text: keySaved ? 'AI Key ✓' : 'AI Key',
        onClick: () => {
          mockState.showKeyPanel = !mockState.showKeyPanel;
          renderMockWorkbench(main);
        }
      })
    ])
  ]);
  main.appendChild(topBar);

  // Optional BYOK Gemini API Key Panel with Primary (Paid) + Optional Fallback (Free-Tier) key
  if (mockState.showKeyPanel) {
    const keyInput = el('input', {
      id: 'gemini-api-key-input',
      type: 'password',
      class: 'scribble-input',
      placeholder: 'Primary key: AIza… (Paid or Free — stored only on this device)',
      value: getSavedGeminiKey(),
      autocomplete: 'off'
    });
    const fallbackInput = el('input', {
      id: 'gemini-fallback-key-input',
      type: 'password',
      class: 'scribble-input',
      placeholder: 'Optional fallback Free-Tier key: AIza… (auto-used if Paid cap is hit)',
      value: getSavedFallbackGeminiKey(),
      autocomplete: 'off'
    });
    main.appendChild(
      el('section', { class: 'surface-card mock-key-panel' }, [
        el('label', { class: 'checkpoint-label', for: 'gemini-api-key-input', text: 'Primary Gemini API Key (Paid or Default — stored only on this device)' }),
        el('div', { class: 'mock-key-row' }, [keyInput]),
        el('label', { class: 'checkpoint-label', for: 'gemini-fallback-key-input', text: 'Optional Fallback Key (Free Tier — auto-used if Primary hits spend cap or 429/402)' }),
        el('div', { class: 'mock-key-row' }, [
          fallbackInput,
          el('button', {
            type: 'button',
            class: 'btn btn-primary',
            text: 'Save Keys',
            onClick: () => {
              setSavedGeminiKey(keyInput.value);
              setSavedFallbackGeminiKey(fallbackInput.value);
              mockState.showKeyPanel = false;
              const hasPrimary = Boolean(keyInput.value.trim());
              const hasFb = Boolean(fallbackInput.value.trim());
              showToast(
                hasPrimary && hasFb
                  ? 'Primary + Free-Tier fallback keys saved on this device.'
                  : hasPrimary || hasFb
                    ? 'Gemini API key saved locally on this device.'
                    : 'Gemini API keys cleared.'
              );
              renderMockWorkbench(main);
            }
          }),
          keySaved
            ? el('button', {
                type: 'button',
                class: 'text-btn',
                text: 'Remove All',
                onClick: () => {
                  setSavedGeminiKey('');
                  setSavedFallbackGeminiKey('');
                  mockState.showKeyPanel = false;
                  showToast('Gemini API keys removed.');
                  renderMockWorkbench(main);
                }
              })
            : null
        ])
      ])
    );
  }

  // Question / Topic Selector Strip (scrolls active tab only when selection changes [S9])
  const stripItems =
    mockState.mode === 'drill'
      ? MOCK_TEMPLATES.map((tpl) => ({
          id: tpl.id,
          active: tpl.id === mockState.drillTemplateId,
          label: tpl.shortLabel,
          onSelect: () => {
            mockState.drillTemplateId = tpl.id;
            persistMockStateNow();
            renderMockWorkbench(main);
          }
        }))
      : mockState.examPaper.questions.map((eq, idx) => {
          const eqKey = `exam:${mockState.examSeed}:${eq.id}`;
          const hasAns = Object.values(mockState.answers.get(eqKey) || {}).some((v) => String(v).trim().length > 0);
          return {
            id: eqKey,
            active: idx === mockState.examIndex,
            label: `Q${idx + 1} (${eq.marks}m)${hasAns ? ' ✓' : ''}`,
            onSelect: () => {
              mockState.examIndex = idx;
              mockState.confirmSubmitPending = false;
              persistMockStateNow();
              renderMockWorkbench(main);
            }
          };
        });

  const stripButtons = stripItems.map((item, idx) =>
    el('button', {
      type: 'button',
      class: 'filter-tab',
      'aria-pressed': String(item.active),
      tabindex: item.active ? '0' : '-1',
      text: item.label,
      onClick: item.onSelect,
      onKeydown: (e) => {
        let next = null;
        if (e.key === 'ArrowRight') next = (idx + 1) % stripItems.length;
        else if (e.key === 'ArrowLeft') next = (idx - 1 + stripItems.length) % stripItems.length;
        if (next !== null) {
          e.preventDefault();
          stripItems[next].onSelect();
        }
      }
    })
  );

  const strip = el(
    'div',
    { class: 'filter-pills mock-topic-strip', role: 'group', 'aria-label': mockState.mode === 'drill' ? 'Choose mock topic' : 'Exam questions' },
    stripButtons
  );
  main.appendChild(strip);

  const activeStripKey = `${mockState.mode}:${mockState.mode === 'drill' ? mockState.drillTemplateId : mockState.examIndex}`;
  if (activeStripKey !== lastScrolledTopicKey) {
    lastScrolledTopicKey = activeStripKey;
    strip.querySelector('.filter-tab[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }

  // Frozen Full Mock Exam Score Banner ([S10])
  if (mockState.mode === 'exam' && mockState.examSubmitted && mockState.examFinalScore) {
    const { earned, max, pct } = mockState.examFinalScore;
    main.appendChild(
      el('section', { class: 'surface-card mock-score-banner', id: 'mock-score-status', tabindex: '-1', role: 'status' }, [
        el('div', { class: 'mock-score-row' }, [
          el('div', {}, [
            el('span', { class: 'lab-badge', text: `Full Mock Paper #${mockState.examSeed} Marked` }),
            el('h2', { class: 'lab-title', text: `Final Score: ${earned} / ${max} marks (${pct}%)` })
          ]),
          el('span', {
            class: 'meta-stat',
            text: pct >= 70 ? 'First-Class Band (70%+)' : pct >= 60 ? '2:1 Band (60–69%)' : 'Review worked steps below'
          })
        ])
      ])
    );
  }

  const hasOverlay = Boolean(aiResult?.overlay?.annotations?.length);
  const isOverlayShown = mockState.overlayVisible.get(key) !== false;
  let feedbackOverlayBtn = null;

  const syncFeedbackOverlayBtn = (visible) => {
    if (!feedbackOverlayBtn) return;
    const count = aiResult?.overlay?.annotations?.length || 0;
    feedbackOverlayBtn.setAttribute('aria-pressed', String(visible));
    feedbackOverlayBtn.textContent = visible ? `Dismiss Overlay (${count})` : `Reapply Overlay (${count})`;
  };

  // Split-Pane iPad Workspace
  const pencilPad = createPencilCanvas({
    sessionKey: key,
    hintText: q.diagramHint || 'Use Apple Pencil Pro to sketch diagrams and work out algebra.',
    question: q,
    initialOverlay: hasOverlay ? aiResult.overlay : null,
    initialOverlayVisible: isOverlayShown,
    onOverlayToggle: (visible) => {
      mockState.overlayVisible.set(key, visible);
      syncFeedbackOverlayBtn(visible);
    }
  });
  activePencilPad = pencilPad;

  const scoreInfo = isChecked ? computeQuestionScore(q, key) : null;

  const checkpointNodes = q.checkpoints.map((cp, idx) => {
    const inputId = `mock-cp-${cp.key}`;
    const currentVal = savedAnswers[cp.key] || '';
    const detail = scoreInfo ? scoreInfo.details[idx].res : null;

    const inputEl = el('input', {
      id: inputId,
      type: 'text',
      class: `scribble-input ${detail ? `is-${detail.status}` : ''}`.trim(),
      placeholder: cp.placeholder || 'Write with Apple Pencil (Scribble) or type…',
      value: currentVal,
      readonly: isExamFrozen,
      autocomplete: 'off',
      autocorrect: 'off',
      spellcheck: 'false',
      onInput: (e) => {
        if (isExamFrozen) return;
        const nextMap = { ...(mockState.answers.get(key) || {}), [cp.key]: e.target.value };
        mockState.answers.set(key, nextMap);
        schedulePersistMockState();
      }
    });

    const statusIcon = detail
      ? detail.status === 'correct' ? '✓ ' : detail.status === 'close' ? '~ ' : '✗ '
      : '';

    return el('div', { class: 'checkpoint-row' }, [
      el('label', { class: 'checkpoint-label', for: inputId }, [
        el('span', { text: cp.label }),
        el('span', { class: 'mono checkpoint-marks', text: `${cp.marks}m` })
      ]),
      inputEl,
      detail
        ? el('div', {
            class: `checkpoint-feedback is-${detail.status}`,
            role: 'status',
            text: `${statusIcon}${detail.feedback}`
          })
        : null
    ]);
  });

  let activeAiAbort = null;
  const aiStreamSlot = el('div', { class: 'ai-stream-slot', hidden: true });

  const aiBtn = el('button', {
    type: 'button',
    id: 'btn-ai-assess',
    class: 'btn',
    text: 'Assess Handwriting (AI)',
    onClick: async () => {
      if (!pencilPad.hasInk()) {
        showToast('Write or sketch your working on the Apple Pencil scratchpad first.');
        return;
      }
      if (!hasAnySavedGeminiKey()) {
        mockState.showKeyPanel = true;
        renderMockWorkbench(main);
        showToast('Add your Gemini API key above to enable AI handwriting grading (or use Check Answers offline).');
        return;
      }
      if (activeAiAbort) {
        activeAiAbort.abort();
      }
      const abortCtrl = new AbortController();
      activeAiAbort = abortCtrl;

      aiBtn.disabled = true;
      aiBtn.textContent = 'Reviewing live…';

      const statusBadge = el('span', { class: 'lab-badge ai-stream-badge', text: 'Starting review…' });
      const modelTag = el('span', { class: 'mono ai-stream-model', text: '' });
      const stopBtn = el('button', {
        type: 'button',
        class: 'text-btn ai-stream-stop',
        text: 'Stop',
        onClick: () => abortCtrl.abort()
      });
      const thoughtBox = el('p', { class: 'ai-stream-thought', hidden: true });
      const toolLog = el('ul', { class: 'ai-stream-log', hidden: true });

      aiStreamSlot.replaceChildren(
        el('div', { class: 'reveal-block ai-stream-card', id: 'mock-ai-stream', role: 'status', 'aria-live': 'polite' }, [
          el('div', { class: 'card-meta-row ai-stream-head' }, [
            el('div', { class: 'ai-stream-title-row' }, [
              el('span', { class: 'ai-stream-pulse', 'aria-hidden': 'true' }),
              statusBadge,
              modelTag
            ]),
            stopBtn
          ]),
          thoughtBox,
          toolLog
        ])
      );
      aiStreamSlot.hidden = false;

      const requestKey = key;
      const exported = pencilPad.toPngExport();
      let liveToolCount = 0;

      const res = await assessHandwritingWithGemini({
        pngDataUrl: exported.pngDataUrl,
        imageWidth: exported.width,
        imageHeight: exported.height,
        question: q,
        userTypedAnswers: mockState.answers.get(requestKey) || {},
        signal: abortCtrl.signal,
        onProgress: (ev) => {
          if (activeAiAbort !== abortCtrl) return;
          if (!window.location.hash.startsWith('#mock') || getActiveQuestion().key !== requestKey) return;

          if (ev.model) modelTag.textContent = ev.model;

          if (ev.phase === 'connecting' || ev.phase === 'retry' || ev.phase === 'fallback' || ev.phase === 'summarizing') {
            statusBadge.textContent = ev.message || 'Reviewing…';
          } else if (ev.phase === 'thinking') {
            statusBadge.textContent = liveToolCount > 0 ? `Annotating (${liveToolCount})…` : 'Inspecting handwriting…';
            const cleanThought = String(ev.thoughtText || '')
              .replace(/\*\*/g, '')
              .replace(/\s+/g, ' ')
              .trim();
            if (cleanThought) {
              thoughtBox.hidden = false;
              thoughtBox.textContent = cleanThought.length > 180 ? `…${cleanThought.slice(-179)}` : cleanThought;
            }
          } else if (ev.phase === 'tool') {
            liveToolCount = ev.annotations?.length || liveToolCount + 1;
            statusBadge.textContent = `Annotating scratchpad (${liveToolCount})…`;
            if (ev.overlay) {
              mockState.overlayVisible.set(requestKey, true);
              pencilPad.setOverlay(ev.overlay, true);
            }
            const tone = ev.toolCall?.args?.tone || 'neutral';
            toolLog.hidden = false;
            toolLog.appendChild(
              el('li', { class: `ai-stream-item is-${tone}` }, [
                el('span', { class: 'ai-stream-dot', 'aria-hidden': 'true' }),
                el('span', { text: ev.label || 'Updated scratchpad overlay' })
              ])
            );
          } else if (ev.phase === 'assessment') {
            statusBadge.textContent = 'Finalizing grade and feedback…';
            toolLog.hidden = false;
            toolLog.appendChild(
              el('li', { class: 'ai-stream-item is-neutral' }, [
                el('span', { class: 'ai-stream-dot', 'aria-hidden': 'true' }),
                el('span', { text: ev.label || 'Finalizing grade and next steps' })
              ])
            );
          }
        }
      });

      if (activeAiAbort === abortCtrl) activeAiAbort = null;

      // Route & question guard ([S4]): never clobber another view if user navigated away mid-request
      const stillOnMock = window.location.hash.startsWith('#mock');
      const stillSameKey = getActiveQuestion().key === requestKey;
      if (!res.ok) {
        if (stillOnMock && stillSameKey) {
          aiStreamSlot.hidden = true;
          aiStreamSlot.replaceChildren();
          aiBtn.disabled = false;
          aiBtn.textContent = 'Assess Handwriting (AI)';
        }
        if (res.code !== 'ABORTED') {
          showToast(res.error, { persist: true });
        }
        return;
      }
      mockState.aiResults.set(requestKey, res.result);
      mockState.overlayVisible.set(requestKey, true);
      // Only auto-reveal the full worked solution once the student has completed the attempt;
      // keep unfinished attempts in guided coaching mode with overlay + next steps.
      if (res.result.status === 'complete') {
        mockState.revealed.set(requestKey, true);
      }
      persistMockStateNow();
      if (stillOnMock && stillSameKey) {
        renderMockWorkbench(main, 'ai');
      }
    }
  });

  const actionRow = el('div', { class: 'mock-actions' }, [
    el('button', {
      type: 'button',
      id: 'btn-check-mock',
      class: 'btn btn-primary',
      text: isChecked ? 'Re-check Answers' : 'Check Answers (Offline)',
      onClick: () => {
        mockState.checked.set(key, true);
        mockState.revealed.set(key, true);
        persistMockStateNow();
        renderMockWorkbench(main, 'score');
      }
    }),
    aiBtn,
    el('button', {
      type: 'button',
      id: 'btn-toggle-solution',
      class: 'text-btn',
      text: isRevealed ? 'Hide Solution' : 'Step-by-Step',
      onClick: () => {
        mockState.revealed.set(key, !isRevealed);
        persistMockStateNow();
        renderMockWorkbench(main, 'solution');
      }
    })
  ]);

  const leftCol = el('section', { class: 'surface-card mock-question-card' }, [
    el('div', { class: 'card-meta-row' }, [
      el('span', { class: 'lab-badge', text: q.code.replace(/\s*·\s*/g, ': ') }),
      el('span', { class: 'meta-stat', text: `${q.marks} marks` })
    ]),
    el('h2', { class: 'lab-title', text: q.title }),
    el('p', { class: 'mock-prompt', text: q.prompt }),
    el('div', { class: 'checkpoints-list' }, checkpointNodes),
    scoreInfo
      ? el('div', { class: 'mock-q-score', id: 'mock-q-score', tabindex: '-1', role: 'status' }, [
          el('span', { class: 'mono', text: `Scribble Score: ${scoreInfo.earned} / ${scoreInfo.max} marks` })
        ])
      : null,
    actionRow,
    aiStreamSlot
  ]);

  if (aiResult) {
    const statusLabelMap = {
      complete: 'Complete',
      in_progress: 'In progress',
      early_start: 'Early start',
      unreadable: 'Needs clearer ink'
    };
    const statusLabel = statusLabelMap[aiResult.status] || 'AI Review';
    const annCount = aiResult.overlay?.annotations?.length || 0;

    if (annCount > 0) {
      feedbackOverlayBtn = el('button', {
        type: 'button',
        id: 'btn-toggle-ai-overlay',
        class: 'btn ai-overlay-btn',
        'aria-pressed': String(isOverlayShown),
        text: isOverlayShown ? `Dismiss Overlay (${annCount})` : `Reapply Overlay (${annCount})`,
        onClick: () => {
          const nextVis = !pencilPad.isOverlayVisible();
          mockState.overlayVisible.set(key, nextVis);
          pencilPad.setOverlayVisible(nextVis);
          syncFeedbackOverlayBtn(nextVis);
        }
      });
    }

    leftCol.appendChild(
      el('div', { class: 'reveal-block ai-feedback-block', id: 'mock-ai-result', tabindex: '-1' }, [
        el('div', { class: 'card-meta-row' }, [
          el('span', { class: `lab-badge ai-status-badge is-${aiResult.status || 'in_progress'}`, text: `AI Review: ${statusLabel}` }),
          el('span', { class: 'meta-stat', text: `Est. ${aiResult.estimatedMarks} / ${aiResult.maxMarks}m` })
        ]),
        el('p', { class: 'prose-block ai-completed-copy', text: aiResult.completedWork || aiResult.transcribedSummary }),
        annCount > 0
          ? el('div', { class: 'ai-overlay-bar' }, [
              feedbackOverlayBtn,
              el('div', { class: 'ai-overlay-legend', 'aria-label': 'Overlay color legend' }, [
                el('span', { class: 'ai-legend-item is-correct', text: 'Correct' }),
                el('span', { class: 'ai-legend-item is-error', text: 'Fix' }),
                el('span', { class: 'ai-legend-item is-hint', text: 'Next step' })
              ])
            ])
          : null,
        aiResult.stepFeedback?.length
          ? el(
              'ul',
              { class: 'rubric-list ai-step-list' },
              aiResult.stepFeedback.map((sf) =>
                el('li', { class: `ai-step-${sf.status}` }, [
                  el('span', {
                    class: 'ai-step-icon',
                    text: sf.status === 'ok' ? '✓' : sf.status === 'issue' ? '✗' : sf.status === 'next' ? '→' : '•',
                    'aria-hidden': 'true'
                  }),
                  el('span', { text: `${sf.step}: ${sf.note}` })
                ])
              )
            )
          : null,
        aiResult.nextSteps?.length
          ? el('div', { class: 'ai-next-steps-box' }, [
              el('div', { class: 'ai-next-steps-title', text: 'Guided next steps' }),
              el(
                'ol',
                { class: 'ai-next-steps-list' },
                aiResult.nextSteps.map((step) => el('li', { text: step }))
              )
            ])
          : null,
        aiResult.nextTip ? el('div', { class: 'callout-box', text: `Exam tip: ${aiResult.nextTip}` }) : null
      ])
    );
  }

  if (isRevealed) {
    leftCol.appendChild(
      el('div', { class: 'reveal-block' }, [
        createWorkingPanel('Step-by-Step Worked Solution', q.steps, '', 'h3'),
        el('h3', { class: 'reveal-heading mock-rubric-head', text: 'Examiner Marking Scheme' }),
        el(
          'ul',
          { class: 'rubric-list' },
          q.rubric.map((r) => el('li', {}, [el('span', { text: '✓', 'aria-hidden': 'true' }), el('span', { text: r })]))
        )
      ])
    );
  }

  // Full Mock Exam navigation + guarded Submit button ([P4])
  if (mockState.mode === 'exam') {
    const totalQ = mockState.examPaper.questions.length;
    const unansweredCount = mockState.examPaper.questions.filter((eq) => {
      const eqKey = `exam:${mockState.examSeed}:${eq.id}`;
      return !Object.values(mockState.answers.get(eqKey) || {}).some((v) => String(v).trim().length > 0);
    }).length;

    leftCol.appendChild(
      el('div', { class: 'mock-exam-nav' }, [
        el('button', {
          type: 'button',
          class: 'btn',
          disabled: mockState.examIndex === 0,
          text: '← Prev',
          onClick: () => {
            mockState.examIndex = Math.max(0, mockState.examIndex - 1);
            mockState.confirmSubmitPending = false;
            persistMockStateNow();
            renderMockWorkbench(main);
          }
        }),
        el('span', { class: 'mono', text: `Q${mockState.examIndex + 1} / ${totalQ}` }),
        el('div', { class: 'mock-mode-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn',
            disabled: mockState.examIndex >= totalQ - 1,
            text: 'Next →',
            onClick: () => {
              mockState.examIndex = Math.min(totalQ - 1, mockState.examIndex + 1);
              mockState.confirmSubmitPending = false;
              persistMockStateNow();
              renderMockWorkbench(main);
            }
          }),
          !mockState.examSubmitted
            ? el('button', {
                type: 'button',
                class: mockState.confirmSubmitPending ? 'btn btn-primary' : 'btn',
                text: mockState.confirmSubmitPending
                  ? `Confirm Submit (${unansweredCount} blank)`
                  : 'Submit Full Mock Paper',
                onClick: () => {
                  if (unansweredCount > 0 && !mockState.confirmSubmitPending) {
                    mockState.confirmSubmitPending = true;
                    renderMockWorkbench(main);
                    return;
                  }
                  submitFullExamPaper(main, false);
                }
              })
            : null
        ])
      ])
    );
  }

  const workspace = el('div', { class: 'mock-split-workspace' }, [
    leftCol,
    el('aside', { class: 'mock-canvas-col', 'aria-label': 'Apple Pencil Pro scratchpad' }, [pencilPad.element])
  ]);
  main.appendChild(workspace);

  // Restore focus cleanly after re-renders ([S11])
  if (focusTarget === 'score') {
    (document.getElementById('mock-score-status') || document.getElementById('mock-q-score'))?.focus({ preventScroll: true });
  } else if (focusTarget === 'ai') {
    document.getElementById('mock-ai-result')?.focus({ preventScroll: true });
  } else if (focusTarget === 'solution') {
    document.getElementById('btn-toggle-solution')?.focus({ preventScroll: true });
  }
}
