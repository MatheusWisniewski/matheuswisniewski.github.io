/**
 * Safe DOM & SVG builders (zero innerHTML on user/imported data)
 * plus reusable study workbench UI components.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') {
      node.className = v;
    } else if (k === 'text') {
      node.textContent = String(v);
    } else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === 'dataset' && typeof v === 'object') {
      for (const [dk, dv] of Object.entries(v)) {
        node.dataset[dk] = String(dv);
      }
    } else if (v === true) {
      node.setAttribute(k, '');
    } else {
      node.setAttribute(k, String(v));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'text') {
      node.textContent = String(v);
    } else {
      node.setAttribute(k, String(v));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function createSegmentedControl({ label, options, value, onChange }) {
  const group = el('div', { class: 'control-group' });
  const labelRow = el('div', { class: 'control-label' }, [el('span', { text: label })]);
  const btnRow = el('div', { class: 'segmented', role: 'group', 'aria-label': label });

  const syncButtons = (activeVal) => {
    buttons.forEach((b, i) => {
      const isSelected = options[i].value === activeVal;
      b.setAttribute('aria-pressed', String(isSelected));
      b.setAttribute('tabindex', isSelected ? '0' : '-1');
    });
  };

  const buttons = options.map((opt, idx) => {
    const isSelected = opt.value === value;
    const btn = el('button', {
      type: 'button',
      class: 'seg-btn',
      'aria-pressed': String(isSelected),
      tabindex: isSelected ? '0' : '-1',
      text: opt.label,
      onClick: () => {
        syncButtons(opt.value);
        onChange(opt.value);
      },
      onKeydown: (e) => {
        let nextIdx = null;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          nextIdx = (idx + 1) % options.length;
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          nextIdx = (idx - 1 + options.length) % options.length;
        } else if (e.key === 'Home') {
          nextIdx = 0;
        } else if (e.key === 'End') {
          nextIdx = options.length - 1;
        }
        if (nextIdx !== null) {
          e.preventDefault();
          const nextOpt = options[nextIdx];
          syncButtons(nextOpt.value);
          buttons[nextIdx].focus();
          onChange(nextOpt.value);
        }
      }
    });
    btnRow.appendChild(btn);
    return btn;
  });

  // Guarantee at least one tab stop even if initial value isn't in options
  if (buttons.length > 0 && !options.some((o) => o.value === value)) {
    buttons[0].setAttribute('tabindex', '0');
  }

  group.appendChild(labelRow);
  group.appendChild(btnRow);
  return {
    element: group,
    setValue(nextVal) {
      syncButtons(nextVal);
    }
  };
}

export function createRangeControl({ label, min, max, step = 1, value, formatValue, onInput }) {
  const id = `rng-${Math.random().toString(36).slice(2, 8)}`;
  const readout = el('span', { class: 'control-readout', text: formatValue ? formatValue(value) : String(value) });
  const input = el('input', {
    id,
    type: 'range',
    min,
    max,
    step,
    value
  });

  input.addEventListener('input', () => {
    const num = Number(input.value);
    readout.textContent = formatValue ? formatValue(num) : String(num);
    onInput(num);
  });

  const group = el('div', { class: 'control-group' }, [
    el('label', { class: 'control-label', for: id }, [el('span', { text: label }), readout]),
    input
  ]);

  return {
    element: group,
    setValue(nextVal) {
      input.value = String(nextVal);
      readout.textContent = formatValue ? formatValue(nextVal) : String(nextVal);
    },
    setDisabled(disabled) {
      input.disabled = Boolean(disabled);
      group.classList.toggle('is-disabled', Boolean(disabled));
    }
  };
}

export function createMetricBox(label, value, sub = '', variant = '') {
  return el('div', { class: `metric-box ${variant}`.trim() }, [
    el('div', { class: 'metric-label', text: label }),
    el('div', { class: 'metric-val', text: value }),
    sub ? el('div', { class: 'metric-sub', text: sub }) : null
  ]);
}

export function createWorkingPanel(title, steps, callout = '', headingTag = 'h4') {
  return el('div', { class: 'working-panel' }, [
    el(headingTag, { class: 'working-title', text: title }),
    el(
      'ol',
      { class: 'working-steps' },
      steps.map((s) => el('li', { text: String(s).replace(/^\d+\.\s+/, '') }))
    ),
    callout ? el('div', { class: 'callout-box', text: callout }) : null
  ]);
}

export function createCompareTable(headers, rows) {
  return el('div', { class: 'table-wrap' }, [
    el('table', { class: 'compare-table' }, [
      el('thead', {}, [el('tr', {}, headers.map((h) => el('th', { text: h })))]),
      el(
        'tbody',
        {},
        rows.map((r) => el('tr', {}, r.map((cell) => el('td', { text: cell }))))
      )
    ])
  ]);
}

export function createTutorialRevealCard(tut) {
  let open = false;
  const body = el('div', { class: 'reveal-block', hidden: true }, [
    createWorkingPanel('Step-by-Step Exam Working', tut.steps, tut.trapWarning, 'h4')
  ]);

  const toggleBtn = el('button', {
    type: 'button',
    class: 'btn',
    'aria-expanded': 'false',
    text: 'Reveal Worked Solution',
    onClick: () => {
      open = !open;
      body.hidden = !open;
      toggleBtn.setAttribute('aria-expanded', String(open));
      toggleBtn.textContent = open ? 'Hide Worked Solution' : 'Reveal Worked Solution';
    }
  });

  return el('article', { class: 'surface-card' }, [
    el('div', { class: 'lab-header' }, [
      el('div', {}, [
        el('span', { class: 'lab-badge', text: tut.code }),
        el('h3', { text: tut.title })
      ]),
      toggleBtn
    ]),
    el('div', { class: 'prose-block' }, [el('p', { text: tut.prompt })]),
    body
  ]);
}

export function showToast(message, options = {}) {
  const region = document.getElementById('toast-region');
  if (!region) return null;

  const {
    actionLabel = null,
    onAction = null,
    persist = false,
    durationMs = Math.max(3200, Math.min(8000, String(message).length * 55))
  } = options;

  let timer = null;
  const dismiss = () => {
    if (timer) clearTimeout(timer);
    toast.remove();
  };

  const toast = el('div', { class: 'toast-msg' }, [
    el('span', { class: 'toast-text', text: message }),
    actionLabel && typeof onAction === 'function'
      ? el('button', {
          type: 'button',
          class: 'toast-action',
          text: actionLabel,
          onClick: () => {
            onAction();
            dismiss();
          }
        })
      : null,
    persist
      ? el('button', {
          type: 'button',
          class: 'toast-action',
          text: 'Dismiss',
          onClick: dismiss
        })
      : null
  ]);

  // Keep toast stack clean (max 2 visible)
  while (region.children.length >= 2) {
    region.firstChild.remove();
  }
  region.appendChild(toast);

  if (!persist) {
    timer = setTimeout(dismiss, durationMs);
  }
  return dismiss;
}
