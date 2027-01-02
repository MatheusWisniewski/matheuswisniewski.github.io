/**
 * Cloud Sync & Account Client (Cloudflare Workers + D1 at study.matheuswisniewski.com)
 * - Offline-first: all progress is still saved to localStorage first
 * - Debounced background merge on grades/edits, plus pull-merge on boot & reconnect
 * - Zero innerHTML, strict CSP compliant
 */

import { el, clearNode, showToast } from './ui.js';

const AUTH_STORAGE_KEY = 'elec0137.auth.v1';
const MOCK_STORAGE_KEY = 'elec0137.mock.v1';
const REMOTE_API_ORIGIN = 'https://study.matheuswisniewski.com';

let syncTimer = null;
let isSyncing = false;
let authModalBackdrop = null;
let authStateListeners = new Set();

export function getSyncApiBase() {
  if (typeof window !== 'undefined' && window.location?.origin === REMOTE_API_ORIGIN) {
    return '';
  }
  return REMOTE_API_ORIGIN;
}

export function getAuthSession() {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.token === 'string' && parsed.token.length >= 32 && parsed.username) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveAuthSession(session) {
  try {
    if (!session) localStorage.removeItem(AUTH_STORAGE_KEY);
    else localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
  } catch {
    /* ignore storage quota errors */
  }
  notifyListeners();
}

function notifyListeners() {
  const session = getAuthSession();
  for (const fn of authStateListeners) {
    try {
      fn(session);
    } catch {
      /* ignore listener errors */
    }
  }
}

export function onAuthChange(fn) {
  authStateListeners.add(fn);
  return () => authStateListeners.delete(fn);
}

async function apiFetch(path, { method = 'GET', body = null, token = null } = {}) {
  const headers = {};
  if (body !== null) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(`${getSyncApiBase()}${path}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    clearTimeout(timer);
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok && data.ok !== false, data };
  } catch (err) {
    clearTimeout(timer);
    return {
      status: 0,
      ok: false,
      data: { error: err?.name === 'AbortError' ? 'Sync request timed out.' : 'Could not reach sync server.' }
    };
  }
}

export async function registerAccount(username, password) {
  const res = await apiFetch('/api/auth/register', {
    method: 'POST',
    body: { username, password }
  });
  if (!res.ok) {
    return { ok: false, error: res.data?.error || 'Could not create account.' };
  }
  saveAuthSession({
    token: res.data.token,
    username: res.data.user.username,
    lastSyncUtc: null
  });
  return { ok: true, user: res.data.user };
}

export async function loginAccount(username, password) {
  const res = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: { username, password }
  });
  if (!res.ok) {
    return { ok: false, error: res.data?.error || 'Sign in failed.' };
  }
  saveAuthSession({
    token: res.data.token,
    username: res.data.user.username,
    lastSyncUtc: null
  });
  return { ok: true, user: res.data.user };
}

export async function logoutAccount() {
  const session = getAuthSession();
  if (session?.token && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    await apiFetch('/api/auth/logout', { method: 'POST', token: session.token }).catch(() => {});
  }
  saveAuthSession(null);
}

function readLocalMockRaw() {
  try {
    const raw = localStorage.getItem(MOCK_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalMockRaw(mockData) {
  try {
    if (mockData && typeof mockData === 'object' && Object.keys(mockData).length > 0) {
      localStorage.setItem(MOCK_STORAGE_KEY, JSON.stringify(mockData));
    }
  } catch {
    /* ignore */
  }
}

/**
 * Push local state to D1, receive conflict-free merged canonical state,
 * and apply it locally via applyMergedCallback.
 */
export async function syncWithCloud({ getLocalState, applyMergedState, quiet = true } = {}) {
  const session = getAuthSession();
  if (!session?.token) return { ok: false, skipped: true };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, offline: true };
  }
  if (isSyncing) return { ok: false, busy: true };

  isSyncing = true;
  try {
    const local = getLocalState ? getLocalState() : { cards: {}, theme: 'system' };
    const mock = readLocalMockRaw();
    const res = await apiFetch('/api/sync', {
      method: 'POST',
      token: session.token,
      body: {
        cards: local.cards || {},
        mock,
        theme: local.theme || 'system'
      }
    });

    if (res.status === 401) {
      saveAuthSession(null);
      if (!quiet) showToast('Session expired. Sign in again to resume cloud sync.');
      return { ok: false, expired: true };
    }

    if (!res.ok) {
      if (!quiet) showToast(res.data?.error || 'Sync failed. Your progress is still safe locally.');
      return { ok: false, error: res.data?.error };
    }

    if (res.data.mock && Object.keys(res.data.mock).length > 0) {
      writeLocalMockRaw(res.data.mock);
    }
    if (applyMergedState) {
      applyMergedState({
        cards: res.data.cards || {},
        theme: res.data.theme
      });
    }

    saveAuthSession({
      ...session,
      username: res.data.username || session.username,
      lastSyncUtc: res.data.updatedAt || new Date().toISOString()
    });

    if (!quiet) showToast('Synced with cloud.');
    return { ok: true, updatedAt: res.data.updatedAt };
  } finally {
    isSyncing = false;
  }
}

export function scheduleCloudSync(opts, delayMs = 1500) {
  if (!getAuthSession()) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    syncTimer = null;
    syncWithCloud({ ...opts, quiet: true });
  }, delayMs);
}

export function openSyncModal({ getLocalState, applyMergedState } = {}) {
  if (authModalBackdrop) {
    authModalBackdrop.remove();
    authModalBackdrop = null;
  }

  let mode = 'login'; // 'login' | 'register'
  let busy = false;
  let errorMsg = '';

  const backdrop = el('div', {
    class: 'sync-modal-backdrop',
    id: 'sync-modal',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'Cloud sync account'
  });
  authModalBackdrop = backdrop;

  const dialog = el('div', { class: 'sync-modal-card' });
  backdrop.appendChild(dialog);

  const close = () => {
    backdrop.remove();
    if (authModalBackdrop === backdrop) authModalBackdrop = null;
    window.removeEventListener('keydown', onEsc);
  };
  const onEsc = (e) => {
    if (e.key === 'Escape') close();
  };
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  window.addEventListener('keydown', onEsc);

  const render = () => {
    clearNode(dialog);
    const session = getAuthSession();

    const header = el('div', { class: 'sync-modal-head' }, [
      el('div', {}, [
        el('p', { class: 'week-kicker', text: 'Cloudflare D1 Sync' }),
        el('h2', { class: 'sync-modal-title', text: session ? `Signed in as ${session.username}` : 'Sync across devices' })
      ]),
      el('button', {
        type: 'button',
        class: 'text-btn',
        text: 'Close',
        onClick: close
      })
    ]);
    dialog.appendChild(header);

    if (session) {
      const lastStr = session.lastSyncUtc
        ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(session.lastSyncUtc))
        : 'Not synced yet';
      dialog.appendChild(
        el('p', {
          class: 'prose-block sync-modal-copy',
          text: `Your flashcards and Mock Lab progress automatically merge across your iPhone, iPad, and laptop whenever online. Last synced: ${lastStr}.`
        })
      );
      if (errorMsg) dialog.appendChild(el('p', { class: 'sync-modal-error', text: errorMsg }));
      dialog.appendChild(
        el('div', { class: 'sync-modal-actions' }, [
          el('button', {
            type: 'button',
            class: 'btn btn-primary',
            disabled: busy,
            text: busy ? 'Syncing…' : 'Sync now',
            onClick: async () => {
              busy = true;
              errorMsg = '';
              render();
              const r = await syncWithCloud({ getLocalState, applyMergedState, quiet: false });
              busy = false;
              if (!r.ok && r.error) errorMsg = r.error;
              render();
            }
          }),
          el('button', {
            type: 'button',
            class: 'btn',
            disabled: busy,
            text: 'Sign out',
            onClick: async () => {
              busy = true;
              render();
              await logoutAccount();
              busy = false;
              showToast('Signed out. Local progress stays on this device.');
              render();
            }
          })
        ])
      );
      return;
    }

    // Signed out: Sign in / Create account tabs + form
    dialog.appendChild(
      el('p', {
        class: 'prose-block sync-modal-copy',
        text: 'Sign in on your iPhone and iPad to keep flashcards and Mock Lab progress in sync. Everything still works offline.'
      })
    );

    dialog.appendChild(
      el('div', { class: 'segmented sync-mode-seg', role: 'group', 'aria-label': 'Account mode' }, [
        el('button', {
          type: 'button',
          class: 'seg-btn',
          'aria-pressed': String(mode === 'login'),
          text: 'Sign in',
          onClick: () => { mode = 'login'; errorMsg = ''; render(); }
        }),
        el('button', {
          type: 'button',
          class: 'seg-btn',
          'aria-pressed': String(mode === 'register'),
          text: 'Create account',
          onClick: () => { mode = 'register'; errorMsg = ''; render(); }
        })
      ])
    );

    const userInput = el('input', {
      type: 'text',
      class: 'scribble-input',
      placeholder: 'Username or email',
      autocomplete: 'username',
      autocapitalize: 'none',
      spellcheck: 'false',
      required: true
    });
    const passInput = el('input', {
      type: 'password',
      class: 'scribble-input',
      placeholder: mode === 'register' ? 'Password (min 6 characters)' : 'Password',
      autocomplete: mode === 'register' ? 'new-password' : 'current-password',
      required: true
    });

    const form = el(
      'form',
      {
        class: 'sync-form',
        onSubmit: async (e) => {
          e.preventDefault();
          if (busy) return;
          busy = true;
          errorMsg = '';
          render();
          const fn = mode === 'register' ? registerAccount : loginAccount;
          const res = await fn(userInput.value, passInput.value);
          if (!res.ok) {
            busy = false;
            errorMsg = res.error;
            render();
            return;
          }
          await syncWithCloud({ getLocalState, applyMergedState, quiet: true });
          busy = false;
          showToast(mode === 'register' ? `Account created & synced as ${res.user.username}.` : `Signed in & synced as ${res.user.username}.`);
          close();
        }
      },
      [
        el('label', { class: 'sync-field' }, [el('span', { text: 'Username' }), userInput]),
        el('label', { class: 'sync-field' }, [el('span', { text: 'Password' }), passInput]),
        errorMsg ? el('p', { class: 'sync-modal-error', text: errorMsg }) : null,
        el('button', {
          type: 'submit',
          class: 'btn btn-primary btn-lg sync-submit-btn',
          disabled: busy,
          text: busy
            ? (mode === 'register' ? 'Creating account…' : 'Signing in…')
            : (mode === 'register' ? 'Create account & sync' : 'Sign in & sync')
        })
      ]
    );
    dialog.appendChild(form);
    requestAnimationFrame(() => userInput.focus());
  };

  render();
  document.body.appendChild(backdrop);
}
