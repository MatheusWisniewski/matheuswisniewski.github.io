/**
 * Slide-out Left Flashcard Tutor Drawer (Gemini Helium)
 * - Preloads active flashcard prompt, answer/rubric, table, or worked steps into context
 * - Live SSE streaming with in-place Markdown rendering and Stop button
 * - Multi-turn per-card session history with 1-tap starter prompts
 * - Safe DOM-only rendering (zero innerHTML, strict CSP compliant)
 * - Inline Gemini API key setup if not yet saved
 */

import { el, svgEl, clearNode, showToast } from './ui.js';
import {
  getSavedGeminiKey,
  setSavedGeminiKey,
  getSavedFallbackGeminiKey,
  setSavedFallbackGeminiKey,
  hasAnySavedGeminiKey,
  askGeminiTutor
} from './ai-grader.js';
import { renderMarkdownToFragment } from './markdown.js';

const chatHistoryByCard = new Map();

let rootBackdrop = null;
let drawerPanel = null;
let activeCard = null;
let activeVariantData = null;
let lastTriggerEl = null;
let isOpen = false;
let isSending = false;
let showKeyPanel = false;
let closeTimer = null;
let activeAbortController = null;
let activeStreamBubble = null;
let activeMessagesEl = null;
let streamRafId = null;

function makeIcon(paths, size = 18) {
  const svg = svgEl('svg', {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.8,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  });
  paths.forEach((d) => svg.appendChild(svgEl('path', { d })));
  return svg;
}

function makeStopIcon(size = 15) {
  const svg = svgEl('svg', {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'currentColor',
    'aria-hidden': 'true'
  });
  svg.appendChild(svgEl('rect', { x: 5, y: 5, width: 14, height: 14, rx: 2.5 }));
  return svg;
}

function buildThinkingNodes() {
  return [
    el('span', { class: 'tutor-typing-dot' }),
    el('span', { class: 'tutor-typing-dot' }),
    el('span', { class: 'tutor-typing-dot' }),
    el('span', { class: 'tutor-typing-label', text: 'Thinking…' })
  ];
}

function getHistory(cardId) {
  if (!chatHistoryByCard.has(cardId)) {
    chatHistoryByCard.set(cardId, []);
  }
  return chatHistoryByCard.get(cardId);
}

function onGlobalKeyDown(e) {
  if (!isOpen) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeCardTutor();
  }
}

function ensureDrawerShell() {
  if (rootBackdrop && drawerPanel) return;

  rootBackdrop = el('div', {
    class: 'tutor-backdrop',
    id: 'card-tutor-backdrop',
    hidden: true
  });

  drawerPanel = el('aside', {
    class: 'tutor-drawer',
    id: 'card-tutor-drawer',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'Gemini Helium flashcard tutor'
  });

  rootBackdrop.appendChild(drawerPanel);
  rootBackdrop.addEventListener('click', (e) => {
    if (e.target === rootBackdrop) closeCardTutor();
  });

  document.body.appendChild(rootBackdrop);
  window.addEventListener('keydown', onGlobalKeyDown);
}

function renderStreamingBubbleInPlace(msg) {
  if (!activeStreamBubble || !document.contains(activeStreamBubble)) return;
  const nearBottom = activeMessagesEl
    ? activeMessagesEl.scrollHeight - activeMessagesEl.scrollTop - activeMessagesEl.clientHeight < 64
    : true;

  clearNode(activeStreamBubble);
  if (!msg.text) {
    activeStreamBubble.classList.add('tutor-msg-loading');
    activeStreamBubble.classList.remove('is-streaming');
    buildThinkingNodes().forEach((n) => activeStreamBubble.appendChild(n));
  } else {
    activeStreamBubble.classList.remove('tutor-msg-loading');
    activeStreamBubble.classList.add('is-streaming');
    activeStreamBubble.appendChild(renderMarkdownToFragment(msg.text, { streaming: true }));
  }

  if (nearBottom && activeMessagesEl) {
    activeMessagesEl.scrollTop = activeMessagesEl.scrollHeight;
  }
}

function renderDrawerContent({ focusInput = false } = {}) {
  if (!drawerPanel || !activeCard) return;
  clearNode(drawerPanel);
  activeStreamBubble = null;
  activeMessagesEl = null;

  const history = getHistory(activeCard.id);
  const hasKey = hasAnySavedGeminiKey();
  const cleanTopic = String(activeCard.tag || '').replace(/\s*·\s*/g, ': ');
  const activePrompt = activeCard.type === 'calc-variant' && activeVariantData
    ? activeVariantData.prompt
    : activeCard.prompt || '';

  // Header
  const closeBtn = el('button', {
    type: 'button',
    class: 'icon-btn tutor-close-btn',
    'aria-label': 'Close tutor chat',
    title: 'Close (Esc)',
    onClick: () => closeCardTutor()
  }, [makeIcon(['M18 6 6 18', 'm6 6 12 12'])]);

  const keyToggleBtn = el('button', {
    type: 'button',
    class: 'text-btn tutor-hdr-btn',
    text: hasKey ? 'API Key' : 'Set Key',
    onClick: () => {
      showKeyPanel = !showKeyPanel;
      renderDrawerContent();
    }
  });

  const clearBtn = history.length > 0
    ? el('button', {
        type: 'button',
        class: 'text-btn tutor-hdr-btn',
        text: 'Clear',
        onClick: () => {
          activeAbortController?.abort();
          chatHistoryByCard.set(activeCard.id, []);
          renderDrawerContent({ focusInput: true });
        }
      })
    : null;

  drawerPanel.appendChild(
    el('header', { class: 'tutor-header' }, [
      el('div', { class: 'tutor-title-group' }, [
        el('span', { class: 'tutor-kicker', text: 'Gemini Helium' }),
        el('h2', { class: 'tutor-title', text: 'Flashcard Tutor' })
      ]),
      el('div', { class: 'tutor-header-actions' }, [clearBtn, keyToggleBtn, closeBtn])
    ])
  );

  // Active card context pill
  drawerPanel.appendChild(
    el('div', { class: 'tutor-context-box' }, [
      el('div', { class: 'tutor-context-label', text: `In context: ${cleanTopic}` }),
      el('p', { class: 'tutor-context-prompt', text: activePrompt })
    ])
  );

  // Inline API Key setup panel (shown automatically if no key, or when toggled)
  if (!hasKey || showKeyPanel) {
    const keyInput = el('input', {
      type: 'password',
      class: 'tutor-key-input',
      placeholder: 'Primary key: AIza… (Paid or Default)',
      value: getSavedGeminiKey(),
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': 'Primary Gemini API key'
    });
    const fallbackInput = el('input', {
      type: 'password',
      class: 'tutor-key-input',
      placeholder: 'Optional fallback Free-Tier key: AIza…',
      value: getSavedFallbackGeminiKey(),
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': 'Fallback Free-Tier Gemini API key'
    });
    const saveKeyBtn = el('button', {
      type: 'button',
      class: 'btn btn-primary tutor-key-save',
      text: 'Save',
      onClick: () => {
        setSavedGeminiKey(keyInput.value);
        setSavedFallbackGeminiKey(fallbackInput.value);
        showKeyPanel = false;
        const hasP = Boolean(keyInput.value.trim());
        const hasF = Boolean(fallbackInput.value.trim());
        showToast(
          hasP && hasF
            ? 'Primary + Free-Tier fallback keys saved on this device.'
            : hasP || hasF
              ? 'Gemini API key saved on this device.'
              : 'Gemini API keys cleared.'
        );
        renderDrawerContent({ focusInput: true });
      }
    });
    drawerPanel.appendChild(
      el('div', { class: 'tutor-key-panel' }, [
        el('p', { class: 'tutor-key-note', text: 'Stored only on this device. Shared with Mock Lab. Fallback key auto-activates on 429/402.' }),
        el('div', { class: 'tutor-key-row' }, [keyInput]),
        el('div', { class: 'tutor-key-row' }, [fallbackInput, saveKeyBtn])
      ])
    );
  }

  // Message stream
  const messagesEl = el('div', {
    class: 'tutor-messages',
    role: 'log',
    'aria-live': 'polite',
    'aria-label': 'Tutor conversation'
  });
  activeMessagesEl = messagesEl;

  if (history.length === 0) {
    const starters = [
      'Explain this simply',
      'Walk through a concrete example',
      'What is the common exam trap here?'
    ];
    messagesEl.appendChild(
      el('div', { class: 'tutor-empty' }, [
        el('p', {
          class: 'tutor-empty-copy',
          text: 'This flashcard is already loaded in context. Tap a prompt or ask anything below.'
        }),
        el(
          'div',
          { class: 'tutor-starters' },
          starters.map((q) =>
            el('button', {
              type: 'button',
              class: 'tutor-starter-chip',
              text: q,
              disabled: isSending,
              onClick: () => submitQuestion(q)
            })
          )
        )
      ])
    );
  } else {
    for (const msg of history) {
      const bubble = el('div', {
        class: msg.role === 'user'
          ? 'tutor-msg tutor-msg-user'
          : msg.isError
            ? 'tutor-msg tutor-msg-error'
            : msg.streaming
              ? (msg.text ? 'tutor-msg tutor-msg-model is-streaming' : 'tutor-msg tutor-msg-model tutor-msg-loading')
              : 'tutor-msg tutor-msg-model'
      });
      if (msg.role === 'user') {
        bubble.appendChild(el('p', { class: 'tutor-msg-p', text: msg.text }));
      } else if (msg.streaming) {
        activeStreamBubble = bubble;
        if (!msg.text) {
          bubble.setAttribute('aria-label', 'Gemini Helium is thinking');
          buildThinkingNodes().forEach((n) => bubble.appendChild(n));
        } else {
          bubble.appendChild(renderMarkdownToFragment(msg.text, { streaming: true }));
        }
      } else {
        bubble.appendChild(renderMarkdownToFragment(msg.text));
        if (msg.model) {
          const metaLabel = msg.aborted ? `${msg.model} (stopped)` : msg.model;
          bubble.appendChild(el('span', { class: 'tutor-msg-meta', text: metaLabel }));
        }
      }
      messagesEl.appendChild(bubble);
    }
  }

  drawerPanel.appendChild(messagesEl);

  // Composer form
  const inputEl = el('textarea', {
    class: 'tutor-input',
    rows: '1',
    placeholder: isSending ? 'Streaming reply…' : 'Ask about this flashcard…',
    'aria-label': 'Ask Gemini Helium a question about this flashcard',
    disabled: isSending
  });

  const actionBtn = isSending
    ? el('button', {
        type: 'button',
        class: 'btn tutor-send-btn tutor-stop-btn',
        'aria-label': 'Stop generating response',
        title: 'Stop response',
        onClick: () => activeAbortController?.abort()
      }, [makeStopIcon(14)])
    : el('button', {
        type: 'submit',
        class: 'btn btn-primary tutor-send-btn',
        'aria-label': 'Send question'
      }, [makeIcon(['M22 2 11 13', 'M22 2 15 22 11 13 2 9 22 2'], 16)]);

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const val = inputEl.value.trim();
      if (val && !isSending) submitQuestion(val);
    }
  });

  const form = el('form', {
    class: 'tutor-composer',
    onSubmit: (e) => {
      e.preventDefault();
      const val = inputEl.value.trim();
      if (val && !isSending) submitQuestion(val);
    }
  }, [inputEl, actionBtn]);

  drawerPanel.appendChild(form);

  // Scroll to latest message
  requestAnimationFrame(() => {
    messagesEl.scrollTop = messagesEl.scrollHeight;
    if (focusInput && !isSending && hasKey && !showKeyPanel) {
      inputEl.focus({ preventScroll: true });
    }
  });
}

async function submitQuestion(questionText) {
  if (!activeCard || isSending) return;
  const clean = String(questionText || '').trim();
  if (!clean) return;

  if (!hasAnySavedGeminiKey()) {
    showKeyPanel = true;
    showToast('Add your Gemini API key in the tutor drawer first.');
    renderDrawerContent();
    return;
  }

  const targetCard = activeCard;
  const targetVariant = activeVariantData;
  const history = getHistory(targetCard.id);
  const requestHistory = history.filter((m) => !m.isError && !m.streaming).concat({ role: 'user', text: clean });
  history.push({ role: 'user', text: clean });

  const streamingMsg = { role: 'model', text: '', streaming: true };
  history.push(streamingMsg);

  isSending = true;
  activeAbortController = new AbortController();
  renderDrawerContent();

  const scheduleStreamPaint = () => {
    if (streamRafId !== null) return;
    streamRafId = requestAnimationFrame(() => {
      streamRafId = null;
      if (isOpen && activeCard && activeCard.id === targetCard.id) {
        renderStreamingBubbleInPlace(streamingMsg);
      }
    });
  };

  const res = await askGeminiTutor({
    card: targetCard,
    variantData: targetVariant,
    history: requestHistory,
    signal: activeAbortController.signal,
    onChunk: (fullText, _delta, model) => {
      streamingMsg.text = fullText;
      streamingMsg.model = model;
      scheduleStreamPaint();
    }
  });

  if (streamRafId !== null) {
    cancelAnimationFrame(streamRafId);
    streamRafId = null;
  }

  isSending = false;
  activeAbortController = null;
  streamingMsg.streaming = false;

  if (res.ok) {
    streamingMsg.text = res.text;
    streamingMsg.model = res.model;
    streamingMsg.aborted = Boolean(res.aborted);
  } else if (res.code === 'ABORTED' && !streamingMsg.text) {
    const idx = history.indexOf(streamingMsg);
    if (idx !== -1) history.splice(idx, 1);
  } else {
    streamingMsg.text = res.error;
    streamingMsg.isError = true;
  }

  if (isOpen && activeCard && activeCard.id === targetCard.id) {
    renderDrawerContent({ focusInput: true });
  }
}

export function isCardTutorOpen() {
  return isOpen;
}

export function openCardTutor(card, variantData = null, triggerEl = null) {
  if (!card) return;
  ensureDrawerShell();
  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }
  activeCard = card;
  activeVariantData = variantData;
  lastTriggerEl = triggerEl || document.activeElement;
  showKeyPanel = false;
  isOpen = true;

  renderDrawerContent({ focusInput: true });
  rootBackdrop.hidden = false;
  document.body.classList.add('tutor-drawer-open');
  requestAnimationFrame(() => {
    rootBackdrop.classList.add('is-open');
  });
}

export function closeCardTutor() {
  if (!isOpen || !rootBackdrop) return;
  isOpen = false;
  rootBackdrop.classList.remove('is-open');
  document.body.classList.remove('tutor-drawer-open');

  const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const hideNow = () => {
    if (!isOpen && rootBackdrop) rootBackdrop.hidden = true;
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function' && document.contains(lastTriggerEl)) {
      lastTriggerEl.focus({ preventScroll: true });
    }
  };

  if (prefersReduced) {
    hideNow();
  } else {
    closeTimer = setTimeout(hideNow, 230);
  }
}
