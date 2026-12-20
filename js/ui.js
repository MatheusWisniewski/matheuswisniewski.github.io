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

  const buttons = options.map((opt) => {
    const btn = el('button', {
      type: 'button',
      class: 'seg-btn',
      'aria-pressed': String(opt.value === value),
      text: opt.label,
      onClick: () => {
        buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i].value === opt.value)));
        onChange(opt.value);
      }
    });
    btnRow.appendChild(btn);
    return btn;
  });

  group.appendChild(labelRow);
  group.appendChild(btnRow);
  return {
    element: group,
    setValue(nextVal) {
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i].value === nextVal)));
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

export function createWorkingPanel(title, steps, callout = '') {
  return el('div', { class: 'working-panel' }, [
    el('h4', { class: 'working-title', text: title }),
    el(
      'ol',
      { class: 'working-steps' },
      steps.map((s) => el('li', { text: s }))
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
    createWorkingPanel('Step-by-Step Exam Working', tut.steps, tut.trapWarning)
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

export function showToast(message) {
  const region = document.getElementById('toast-region');
  if (!region) return;
  const toast = el('div', { class: 'toast-msg', text: message });
  region.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 3200);
}
