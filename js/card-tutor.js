/**
 * Slide-out Left Flashcard Tutor Drawer (Gemini Helium)
 * - Preloads active flashcard prompt, answer/rubric, table, or worked steps into context
 * - Multi-turn per-card session history with 1-tap starter prompts
 * - Safe DOM-only rendering (zero innerHTML, strict CSP compliant)
 * - Inline Gemini API key setup if not yet saved
 */

import { el, svgEl, clearNode, showToast } from './ui.js';
import { getSavedGeminiKey, setSavedGeminiKey, askGeminiTutor } from './ai-grader.js';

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

/**
 * Safely render simple inline bold (**text**) and inline code (`code`) into DOM nodes.
 */
function appendInlineFormatted(parent, text) {
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIdx = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parent.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parent.appendChild(el('strong', { text: token.slice(2, -2) }));
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parent.appendChild(el('code', { class: 'tutor-inline-code', text: token.slice(1, -1) }));
    }
    lastIdx = match.index + token.length;
  }
  if (lastIdx < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIdx)));
  }
}

/**
 * Render Gemini plain/light-markdown text safely using DOM nodes only.
 */
function renderSafeTutorBody(text) {
  const frag = document.createDocumentFragment();
  const blocks = String(text || '').split(/\n{2,}/);

  for (const rawBlock of blocks) {
    const lines = rawBlock
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) continue;

    const allBullets = lines.every((l) => /^[-*•]\s+/.test(l.trim()));
    if (allBullets) {
      const ul = el('ul', { class: 'tutor-msg-list' });
      for (const line of lines) {
        const li = el('li');
        appendInlineFormatted(li, line.trim().replace(/^[-*•]\s+/, ''));
        ul.appendChild(li);
      }
      frag.appendChild(ul);
    } else {
      const p = el('p', { class: 'tutor-msg-p' });
      lines.forEach((line, idx) => {
        if (idx > 0) p.appendChild(document.createElement('br'));
        appendInlineFormatted(p, line);
      });
      frag.appendChild(p);
    }
  }
  return frag;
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

function renderDrawerContent({ focusInput = false } = {}) {
  if (!drawerPanel || !activeCard) return;
  clearNode(drawerPanel);

  const history = getHistory(activeCard.id);
  const hasKey = Boolean(getSavedGeminiKey());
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
      placeholder: 'Paste Gemini API key (AIza...)',
      value: getSavedGeminiKey(),
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': 'Gemini API key'
    });
    const saveKeyBtn = el('button', {
      type: 'button',
      class: 'btn btn-primary tutor-key-save',
      text: 'Save',
      onClick: () => {
        setSavedGeminiKey(keyInput.value);
        showKeyPanel = false;
        showToast(keyInput.value.trim() ? 'Gemini API key saved on this device.' : 'Gemini API key cleared.');
        renderDrawerContent({ focusInput: true });
      }
    });
    drawerPanel.appendChild(
      el('div', { class: 'tutor-key-panel' }, [
        el('p', { class: 'tutor-key-note', text: 'Stored only on this device. Shared with the Mock Lab AI grader.' }),
        el('div', { class: 'tutor-key-row' }, [keyInput, saveKeyBtn])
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
            : 'tutor-msg tutor-msg-model'
      });
      if (msg.role === 'user') {
        bubble.appendChild(el('p', { class: 'tutor-msg-p', text: msg.text }));
      } else {
        bubble.appendChild(renderSafeTutorBody(msg.text));
        if (msg.model) {
          bubble.appendChild(el('span', { class: 'tutor-msg-meta', text: msg.model }));
        }
      }
      messagesEl.appendChild(bubble);
    }
  }

  if (isSending) {
    messagesEl.appendChild(
      el('div', { class: 'tutor-msg tutor-msg-model tutor-msg-loading', 'aria-label': 'Gemini Helium is thinking' }, [
        el('span', { class: 'tutor-typing-dot' }),
        el('span', { class: 'tutor-typing-dot' }),
        el('span', { class: 'tutor-typing-dot' }),
        el('span', { class: 'tutor-typing-label', text: 'Thinking…' })
      ])
    );
  }

  drawerPanel.appendChild(messagesEl);

  // Composer form
  const inputEl = el('textarea', {
    class: 'tutor-input',
    rows: '1',
    placeholder: 'Ask about this flashcard…',
    'aria-label': 'Ask Gemini Helium a question about this flashcard',
    disabled: isSending
  });

  const sendBtn = el('button', {
    type: 'submit',
    class: 'btn btn-primary tutor-send-btn',
    'aria-label': 'Send question',
    disabled: isSending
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
  }, [inputEl, sendBtn]);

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

  if (!getSavedGeminiKey()) {
    showKeyPanel = true;
    showToast('Add your Gemini API key in the tutor drawer first.');
    renderDrawerContent();
    return;
  }

  const targetCard = activeCard;
  const targetVariant = activeVariantData;
  const history = getHistory(targetCard.id);
  history.push({ role: 'user', text: clean });
  isSending = true;
  renderDrawerContent();

  const res = await askGeminiTutor({
    card: targetCard,
    variantData: targetVariant,
    history: history.filter((m) => !m.isError)
  });

  isSending = false;
  if (res.ok) {
    history.push({ role: 'model', text: res.text, model: res.model });
  } else {
    history.push({ role: 'model', text: res.error, isError: true });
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
