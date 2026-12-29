/**
 * View 3 — Apple Pencil Pro Mock Exam & Scratchpad Workbench (#mock)
 * Supports:
 * - Unlimited Topic Mock Drills (10 seeded templates across W1–W7)
 * - Full 100-Mark Mock Exam Paper Mode (10 questions, optional 2h timer, Q1–Q10 navigator, full score summary)
 * - iPad Landscape Split-Pane (Prompt + Scribble Checkpoints | Apple Pencil Pro Dot-Grid Scratchpad)
 * - 100% offline deterministic Scribble grading + optional BYOK Gemini Vision handwriting check
 */

import { el, clearNode, createWorkingPanel, showToast } from './ui.js';
import { MOCK_TEMPLATES, buildFullMockPaper, gradeCheckpoint } from './mocks.js';
import { createPencilCanvas } from './pencil-canvas.js';
import { getSavedGeminiKey, setSavedGeminiKey, assessHandwritingWithGemini } from './ai-grader.js';

const mockState = {
  mode: 'drill', // 'drill' | 'exam'
  drillTemplateId: MOCK_TEMPLATES[0].id,
  drillSeed: 2027,
  examSeed: 4017,
  examPaper: buildFullMockPaper(4017),
  examIndex: 0,
  examSubmitted: false,
  timerRunning: false,
  timerSecondsLeft: 120 * 60,
  showKeyPanel: false,
  // Per-question user answers & grading results keyed by `${q.id}:${seed}`
  answers: new Map(),
  checked: new Map(),
  revealed: new Map(),
  aiResults: new Map()
};

let timerHandle = null;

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
  mockState.timerRunning = false;
}

function toggleExamTimer(timerEl) {
  if (mockState.timerRunning) {
    stopExamTimer();
  } else {
    mockState.timerRunning = true;
    timerHandle = setInterval(() => {
      mockState.timerSecondsLeft = Math.max(0, mockState.timerSecondsLeft - 1);
      if (timerEl) timerEl.textContent = formatTimer(mockState.timerSecondsLeft);
      if (mockState.timerSecondsLeft === 0) {
        stopExamTimer();
        showToast('2-hour mock exam timer finished!', { persist: true });
      }
    }, 1000);
  }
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

export function renderMockWorkbench(main) {
  clearNode(main);
  document.title = 'Apple Pencil Mock Lab — ELEC0137';

  const { q, key } = getActiveQuestion();
  const savedAnswers = mockState.answers.get(key) || {};
  const isChecked = Boolean(mockState.checked.get(key) || (mockState.mode === 'exam' && mockState.examSubmitted));
  const isRevealed = Boolean(mockState.revealed.get(key) || isChecked);
  const aiResult = mockState.aiResults.get(key) || null;

  // Header
  const header = el('header', { class: 'week-header mock-header' }, [
    el('p', { class: 'week-kicker', text: 'Apple Pencil Pro · Offline Scribble + Optional AI Handwriting Check' }),
    el('h1', { class: 'week-title', text: 'Mock Exam & Pencil Scratchpad' }),
    el('p', { class: 'week-subtitle', text: 'Work out derivations on the dot-grid canvas with Apple Pencil Pro, write your answers into the Scribble boxes for instant offline marking, or tap AI Check on Wi-Fi.' })
  ]);
  main.appendChild(header);

  // Mode & Utility Toolbar
  const timerReadout = el('span', { class: 'mono mock-timer-val', text: formatTimer(mockState.timerSecondsLeft) });
  const keySaved = Boolean(getSavedGeminiKey());

  const modeBar = el('div', { class: 'mock-mode-bar' }, [
    el('div', { class: 'segmented mock-mode-seg', role: 'group', 'aria-label': 'Mock mode' }, [
      el('button', {
        type: 'button',
        class: 'seg-btn',
        'aria-pressed': String(mockState.mode === 'drill'),
        text: 'Topic Drills',
        onClick: () => {
          stopExamTimer();
          mockState.mode = 'drill';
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
          renderMockWorkbench(main);
        }
      })
    ]),
    el('div', { class: 'mock-mode-actions' }, [
      mockState.mode === 'exam'
        ? el('button', {
            type: 'button',
            class: 'btn',
            onClick: () => {
              toggleExamTimer(timerReadout);
              renderMockWorkbench(main);
            }
          }, [el('span', { text: mockState.timerRunning ? 'Pause ' : 'Start ' }), timerReadout])
        : null,
      el('button', {
        type: 'button',
        class: 'btn',
        text: mockState.mode === 'exam' ? `New Paper (#${mockState.examSeed})` : `New Numbers (#${mockState.drillSeed})`,
        onClick: () => {
          const nextSeed = Math.floor(Math.random() * 8999) + 1000;
          if (mockState.mode === 'exam') {
            stopExamTimer();
            mockState.examSeed = nextSeed;
            mockState.examPaper = buildFullMockPaper(nextSeed);
            mockState.examIndex = 0;
            mockState.examSubmitted = false;
            mockState.timerSecondsLeft = 120 * 60;
          } else {
            mockState.drillSeed = nextSeed;
          }
          renderMockWorkbench(main);
        }
      }),
      el('button', {
        type: 'button',
        class: 'btn',
        'aria-expanded': String(mockState.showKeyPanel),
        text: keySaved ? 'AI Key ✓' : 'AI Key (Optional)',
        onClick: () => {
          mockState.showKeyPanel = !mockState.showKeyPanel;
          renderMockWorkbench(main);
        }
      })
    ])
  ]);
  main.appendChild(modeBar);

  // Optional BYOK Gemini API Key Disclosure Panel (never a stacked modal)
  if (mockState.showKeyPanel) {
    const keyInput = el('input', {
      type: 'password',
      class: 'scribble-input',
      placeholder: 'Paste your Gemini API key (stored only on this iPad)',
      value: getSavedGeminiKey(),
      autocomplete: 'off'
    });
    main.appendChild(
      el('section', { class: 'surface-card mock-key-panel' }, [
        el('div', { class: 'lab-header' }, [
          el('div', {}, [
            el('h2', { class: 'reveal-heading', text: 'Optional AI Handwriting Grader (BYOK Gemini)' }),
            el('p', {
              class: 'section-lead',
              text: 'Saved only in this browser\'s localStorage (never exported or sent anywhere except Google Gemini when you tap "Assess Handwriting"). Leave blank to stay 100% offline.'
            })
          ])
        ]),
        el('div', { class: 'mock-key-row' }, [
          keyInput,
          el('button', {
            type: 'button',
            class: 'btn btn-primary',
            text: 'Save Key',
            onClick: () => {
              setSavedGeminiKey(keyInput.value);
              mockState.showKeyPanel = false;
              showToast(keyInput.value.trim() ? 'Gemini API key saved locally on this device.' : 'Gemini API key cleared.');
              renderMockWorkbench(main);
            }
          }),
          keySaved
            ? el('button', {
                type: 'button',
                class: 'btn',
                text: 'Remove Key',
                onClick: () => {
                  setSavedGeminiKey('');
                  mockState.showKeyPanel = false;
                  showToast('Gemini API key removed.');
                  renderMockWorkbench(main);
                }
              })
            : null
        ])
      ])
    );
  }

  // Question Selector Strip (Topic tabs in Drill mode, Q1..Q10 pills in Full Mock Exam mode)
  if (mockState.mode === 'drill') {
    const strip = el(
      'div',
      { class: 'filter-pills mock-topic-strip', role: 'group', 'aria-label': 'Choose mock exercise topic' },
      MOCK_TEMPLATES.map((tpl) =>
        el('button', {
          type: 'button',
          class: 'filter-tab',
          'aria-pressed': String(tpl.id === mockState.drillTemplateId),
          text: tpl.shortLabel,
          onClick: () => {
            mockState.drillTemplateId = tpl.id;
            renderMockWorkbench(main);
          }
        })
      )
    );
    main.appendChild(strip);
    strip.querySelector('.filter-tab[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  } else {
    const qPills = el(
      'div',
      { class: 'filter-pills mock-topic-strip', role: 'group', 'aria-label': 'Mock exam questions' },
      mockState.examPaper.questions.map((eq, idx) => {
        const eqKey = `exam:${mockState.examSeed}:${eq.id}`;
        const hasAns = Object.values(mockState.answers.get(eqKey) || {}).some((v) => String(v).trim().length > 0);
        return el('button', {
          type: 'button',
          class: `filter-tab ${hasAns ? 'is-answered' : ''}`.trim(),
          'aria-pressed': String(idx === mockState.examIndex),
          text: `Q${idx + 1} (${eq.marks}m)${hasAns ? ' ✓' : ''}`,
          onClick: () => {
            mockState.examIndex = idx;
            renderMockWorkbench(main);
          }
        });
      })
    );
    main.appendChild(qPills);

    if (mockState.examSubmitted) {
      let totalEarned = 0;
      let totalMax = 0;
      mockState.examPaper.questions.forEach((eq) => {
        const sc = computeQuestionScore(eq, `exam:${mockState.examSeed}:${eq.id}`);
        totalEarned += sc.earned;
        totalMax += sc.max;
      });
      const pct = totalMax ? Math.round((totalEarned / totalMax) * 100) : 0;
      main.appendChild(
        el('section', { class: 'surface-card mock-score-banner' }, [
          el('div', { class: 'mock-score-row' }, [
            el('div', {}, [
              el('span', { class: 'lab-badge', text: `Full Mock Paper #${mockState.examSeed} Marked` }),
              el('h2', { class: 'lab-title', text: `Score: ${totalEarned} / ${totalMax} marks (${pct}%)` })
            ]),
            el('span', {
              class: 'meta-stat',
              text: pct >= 70 ? 'First-Class Band (70%+)' : pct >= 60 ? '2:1 Band (60–69%)' : 'Review worked steps below'
            })
          ])
        ])
      );
    }
  }

  // Split-Pane iPad Workspace: Left = Prompt + Scribble Checkpoints + Solutions; Right = Apple Pencil Pro Scratchpad
  const pencilPad = createPencilCanvas({
    sessionKey: key,
    hintText: q.diagramHint || 'Use Apple Pencil Pro to sketch diagrams and work out algebra.'
  });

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
      autocomplete: 'off',
      autocorrect: 'off',
      spellcheck: 'false',
      onInput: (e) => {
        const nextMap = { ...(mockState.answers.get(key) || {}), [cp.key]: e.target.value };
        mockState.answers.set(key, nextMap);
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

  const aiBtn = el('button', {
    type: 'button',
    class: 'btn',
    text: 'Assess Handwriting (AI)',
    onClick: async () => {
      if (!pencilPad.hasInk()) {
        showToast('Write or sketch your working on the Apple Pencil scratchpad first.');
        return;
      }
      if (!getSavedGeminiKey()) {
        mockState.showKeyPanel = true;
        renderMockWorkbench(main);
        showToast('Add your Gemini API key above to enable AI handwriting grading (or use Check Answers offline).');
        return;
      }
      aiBtn.disabled = true;
      aiBtn.textContent = 'Reading handwriting…';
      const png = pencilPad.toPngDataUrl();
      const res = await assessHandwritingWithGemini({
        pngDataUrl: png,
        question: q,
        userTypedAnswers: mockState.answers.get(key) || {}
      });
      if (!res.ok) {
        aiBtn.disabled = false;
        aiBtn.textContent = 'Assess Handwriting (AI)';
        showToast(res.error, { persist: true });
        return;
      }
      mockState.aiResults.set(key, res.result);
      mockState.revealed.set(key, true);
      renderMockWorkbench(main);
    }
  });

  const actionRow = el('div', { class: 'mock-actions' }, [
    el('button', {
      type: 'button',
      class: 'btn btn-primary',
      text: isChecked ? 'Re-check Answers' : 'Check Answers (Offline)',
      onClick: () => {
        mockState.checked.set(key, true);
        mockState.revealed.set(key, true);
        renderMockWorkbench(main);
      }
    }),
    aiBtn,
    el('button', {
      type: 'button',
      class: 'text-btn',
      text: isRevealed ? 'Hide Solution' : 'Show Step-by-Step',
      onClick: () => {
        mockState.revealed.set(key, !isRevealed);
        renderMockWorkbench(main);
      }
    }),
    mockState.mode === 'exam' && !mockState.examSubmitted
      ? el('button', {
          type: 'button',
          class: 'btn',
          text: 'Submit Full Mock Paper',
          onClick: () => {
            stopExamTimer();
            mockState.examSubmitted = true;
            renderMockWorkbench(main);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        })
      : null
  ]);

  const leftCol = el('section', { class: 'surface-card mock-question-card' }, [
    el('div', { class: 'card-meta-row' }, [
      el('span', { class: 'lab-badge', text: q.code }),
      el('span', { class: 'meta-stat', text: `${q.marks} marks` })
    ]),
    el('h2', { class: 'lab-title', text: q.title }),
    el('p', { class: 'mock-prompt', text: q.prompt }),
    el('div', { class: 'checkpoints-list' }, checkpointNodes),
    scoreInfo
      ? el('div', { class: 'mock-q-score', role: 'status' }, [
          el('span', { class: 'mono', text: `Scribble Score: ${scoreInfo.earned} / ${scoreInfo.max} marks` })
        ])
      : null,
    actionRow
  ]);

  // AI Handwriting Assessment Card (clearly provenance-labeled per [AIUX-01]/[AIUX-10])
  if (aiResult) {
    leftCol.appendChild(
      el('div', { class: 'reveal-block ai-feedback-block' }, [
        el('div', { class: 'card-meta-row' }, [
          el('span', { class: 'lab-badge', text: 'AI Handwriting Assessment (verify against worked steps below)' }),
          el('span', { class: 'meta-stat', text: `Est. ${aiResult.estimatedMarks} / ${aiResult.maxMarks}m` })
        ]),
        el('p', { class: 'prose-block', text: aiResult.transcribedSummary }),
        aiResult.stepFeedback.length
          ? el(
              'ul',
              { class: 'rubric-list' },
              aiResult.stepFeedback.map((sf) =>
                el('li', {}, [
                  el('span', { text: sf.status === 'ok' ? '✓' : sf.status === 'issue' ? '✗' : '•', 'aria-hidden': 'true' }),
                  el('span', { text: `${sf.step}: ${sf.note}` })
                ])
              )
            )
          : null,
        aiResult.nextTip ? el('div', { class: 'callout-box', text: `Exam tip: ${aiResult.nextTip}` }) : null
      ])
    );
  }

  // Ground-Truth Step-by-Step Worked Solution + Marking Rubric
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

  // Full Mock Exam Next / Prev footer inside left column
  if (mockState.mode === 'exam') {
    const totalQ = mockState.examPaper.questions.length;
    leftCol.appendChild(
      el('div', { class: 'mock-exam-nav' }, [
        el('button', {
          type: 'button',
          class: 'btn',
          disabled: mockState.examIndex === 0,
          text: '← Previous Question',
          onClick: () => {
            mockState.examIndex = Math.max(0, mockState.examIndex - 1);
            renderMockWorkbench(main);
          }
        }),
        el('span', { class: 'mono', text: `Question ${mockState.examIndex + 1} of ${totalQ}` }),
        el('button', {
          type: 'button',
          class: 'btn',
          disabled: mockState.examIndex >= totalQ - 1,
          text: 'Next Question →',
          onClick: () => {
            mockState.examIndex = Math.min(totalQ - 1, mockState.examIndex + 1);
            renderMockWorkbench(main);
          }
        })
      ])
    );
  }

  const workspace = el('div', { class: 'mock-split-workspace' }, [
    leftCol,
    el('aside', { class: 'mock-canvas-col', 'aria-label': 'Apple Pencil Pro scratchpad' }, [pencilPad.element])
  ]);

  main.appendChild(workspace);
}
