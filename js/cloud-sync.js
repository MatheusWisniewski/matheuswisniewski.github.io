/**
 * Cloud Sync & Account Client (Cloudflare Workers + D1 at study.matheuswisniewski.com)
 * - Offline-first: all progress is still saved to localStorage first
 * - Debounced background merge on grades/edits, plus pull-merge on boot & reconnect
 * - Zero innerHTML, strict CSP compliant
 */

import { el, svgEl, clearNode, showToast } from './ui.js';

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
      avatarUrl: res.data.avatarUrl !== undefined ? res.data.avatarUrl : (session.avatarUrl || null),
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

export async function fetchAuthProviders() {
  const res = await apiFetch('/api/auth/providers', { method: 'GET' });
  return { google: Boolean(res.ok && res.data?.google) };
}

export function isStandalonePwa() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.navigator?.standalone === true ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches)
  );
}

function generatePollId() {
  const buf = new Uint8Array(24);
  crypto.getRandomValues(buf);
  let bin = '';
  for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function startGoogleLogin(pollId = '') {
  if (typeof window === 'undefined') return;
  const returnTo = encodeURIComponent(window.location.origin);
  const pollParam = pollId ? `&poll_id=${encodeURIComponent(pollId)}` : '';
  const url = `${REMOTE_API_ORIGIN}/api/auth/google/start?return_to=${returnTo}${pollParam}`;
  if (pollId) {
    window.open(url, '_blank', 'noopener');
  } else {
    window.location.assign(url);
  }
}

/**
 * If returning from Google OAuth (?google_code=... or ?auth_error=...),
 * immediately strip the query params from browser history and exchange the
 * 60-second single-use handoff code for a normal session token.
 */
export async function completeGoogleLoginIfPresent({ getLocalState, applyMergedState } = {}) {
  if (typeof window === 'undefined') return { handled: false };
  const params = new URLSearchParams(window.location.search);
  const code = params.get('google_code');
  const authError = params.get('auth_error');
  if (!code && !authError) return { handled: false };

  params.delete('google_code');
  params.delete('auth_error');
  const cleanSearch = params.toString();
  const cleanUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${window.location.hash || ''}`;
  window.history.replaceState({}, document.title, cleanUrl);

  if (authError) {
    showToast(authError, { persist: true });
    return { handled: true, ok: false, error: authError };
  }

  const res = await apiFetch('/api/auth/google/exchange', {
    method: 'POST',
    body: { code }
  });
  if (!res.ok || !res.data?.token) {
    showToast(res.data?.error || 'Could not complete Google sign-in. Please try again.', { persist: true });
    return { handled: true, ok: false, error: res.data?.error };
  }

  saveAuthSession({
    token: res.data.token,
    username: res.data.user.username,
    email: res.data.user.email || null,
    avatarUrl: res.data.user.avatarUrl || null,
    lastSyncUtc: null
  });
  await syncWithCloud({ getLocalState, applyMergedState, quiet: true });
  showToast(`Signed in with Google & synced as ${res.data.user.username}.`);
  return { handled: true, ok: true, user: res.data.user };
}

function buildGoogleIcon() {
  return svgEl('svg', { width: '18', height: '18', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
    svgEl('path', { fill: '#4285F4', d: 'M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3.02h3.88c2.27-2.09 3.54-5.17 3.54-8.89z' }),
    svgEl('path', { fill: '#34A853', d: 'M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.02c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.11A12 12 0 0 0 12 24z' }),
    svgEl('path', { fill: '#FBBC05', d: 'M5.28 14.27a7.2 7.2 0 0 1 0-4.54V6.62H1.29a12 12 0 0 0 0 10.76l3.99-3.11z' }),
    svgEl('path', { fill: '#EA4335', d: 'M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.99 3.11c.95-2.85 3.6-4.96 6.72-4.96z' })
  ]);
}

export function openSyncModal({ getLocalState, applyMergedState } = {}) {
  if (authModalBackdrop) {
    authModalBackdrop.remove();
    authModalBackdrop = null;
  }

  let mode = 'login'; // 'login' | 'register'
  let busy = false;
  let waitingForGoogle = false;
  let errorMsg = '';
  let googleEnabled = null;
  let pollTimer = null;
  let pollStopped = false;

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

  const stopPolling = () => {
    pollStopped = true;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    document.removeEventListener('visibilitychange', onReturnFocus);
    window.removeEventListener('focus', onReturnFocus);
  };

  let activePollId = '';
  const pollOnce = async () => {
    if (pollStopped || !activePollId) return;
    const res = await apiFetch('/api/auth/google/poll', {
      method: 'POST',
      body: { pollId: activePollId }
    });
    if (pollStopped) return;
    if (res.ok && res.data && res.data.pending === false && res.data.token) {
      stopPolling();
      saveAuthSession({
        token: res.data.token,
        username: res.data.user.username,
        email: res.data.user.email || null,
        avatarUrl: res.data.user.avatarUrl || null,
        lastSyncUtc: null
      });
      await syncWithCloud({ getLocalState, applyMergedState, quiet: true });
      busy = false;
      waitingForGoogle = false;
      showToast(`Signed in with Google & synced as ${res.data.user.username}.`);
      close();
      return;
    }
    if (!res.ok && res.status === 401) {
      stopPolling();
      busy = false;
      waitingForGoogle = false;
      errorMsg = res.data?.error || 'Google sign-in expired. Please try again.';
      render();
      return;
    }
    pollTimer = setTimeout(pollOnce, 1200);
  };

  const onReturnFocus = () => {
    if (!pollStopped && activePollId && (document.visibilityState === 'visible' || document.hasFocus())) {
      if (pollTimer) clearTimeout(pollTimer);
      pollOnce();
    }
  };

  const close = () => {
    stopPolling();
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
    const validAvatar =
      typeof session?.avatarUrl === 'string' &&
      session.avatarUrl.startsWith('https://lh3.googleusercontent.com/');

    const header = el('div', { class: 'sync-modal-head' }, [
      el('div', { class: session && validAvatar ? 'sync-modal-user-row' : '' }, [
        session && validAvatar
          ? el('img', {
              class: 'sync-modal-avatar',
              src: session.avatarUrl,
              alt: '',
              referrerpolicy: 'no-referrer'
            })
          : null,
        el('div', {}, [
          el('p', { class: 'week-kicker', text: 'Cloudflare D1 Sync' }),
          el('h2', { class: 'sync-modal-title', text: session ? `Signed in as ${session.username}` : 'Sync across devices' })
        ])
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

    dialog.appendChild(
      el('p', {
        class: 'prose-block sync-modal-copy',
        text: waitingForGoogle
          ? 'Finish signing in with Google in the sheet above, then tap Done or X to return — your app will sync automatically.'
          : 'Sign in on your iPhone and iPad to keep flashcards and Mock Lab progress in sync. Everything still works offline.'
      })
    );

    if (googleEnabled === true) {
      dialog.appendChild(
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-lg sync-google-btn',
            disabled: busy,
            onClick: () => {
              busy = true;
              errorMsg = '';
              if (isStandalonePwa()) {
                waitingForGoogle = true;
                activePollId = generatePollId();
                pollStopped = false;
                render();
                startGoogleLogin(activePollId);
                document.addEventListener('visibilitychange', onReturnFocus);
                window.addEventListener('focus', onReturnFocus);
                pollTimer = setTimeout(pollOnce, 1200);
              } else {
                render();
                startGoogleLogin();
              }
            }
          },
          [buildGoogleIcon(), el('span', { text: waitingForGoogle ? 'Waiting for Google sign-in…' : 'Continue with Google' })]
        )
      );
      dialog.appendChild(
        el('div', { class: 'sync-divider', role: 'separator' }, [el('span', { text: 'or use password' })])
      );
    }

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
      placeholder: mode === 'register' ? 'Password (min 8 characters)' : 'Password',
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
  };

  render();
  document.body.appendChild(backdrop);

  if (!getAuthSession() && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    fetchAuthProviders().then((p) => {
      googleEnabled = p.google;
      if (authModalBackdrop === backdrop && !getAuthSession()) render();
    });
  }
}
