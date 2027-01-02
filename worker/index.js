/**
 * Cloudflare Worker for study.matheuswisniewski.com
 * - Auth API (/api/auth/register, /api/auth/login, /api/auth/logout, /api/auth/me)
 *   using salted PBKDF2-SHA256 password hashing + constant-time verification
 * - Multi-device conflict-free sync API (/api/sync) backed by Cloudflare D1
 * - Transparent static proxy for the ELEC0137 PWA from matheuswisniewski.github.io
 */

const UPSTREAM_ORIGIN = 'https://matheuswisniewski.github.io';
const ALLOWED_ORIGINS = new Set([
  'https://study.matheuswisniewski.com',
  'https://matheuswisniewski.github.io'
]);
const SESSION_TTL_DAYS = 90;
const PBKDF2_ITERATIONS = 100_000;
const MAX_BODY_BYTES = 262_144; // 256 KB

function toHex(buf) {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fromHex(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return toHex(digest);
}

async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: fromHex(saltHex),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256'
    },
    key,
    256
  );
  return toHex(bits);
}

async function verifyPassword(password, saltHex, expectedHashHex) {
  const actualHex = await hashPassword(password, saltHex);
  const a = fromHex(actualHex);
  const b = fromHex(expectedHashHex);
  if (a.byteLength !== b.byteLength) return false;
  return crypto.subtle.timingSafeEqual(a, b);
}

function randomHex(byteLength = 32) {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return toHex(buf);
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : 'https://study.matheuswisniewski.com';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

function jsonResponse(request, status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request)
    }
  });
}

async function readJsonBody(request) {
  const contentLength = Number(request.headers.get('Content-Length') || '0');
  if (contentLength > MAX_BODY_BYTES) {
    return { ok: false, error: 'Payload too large (max 256 KB).' };
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return { ok: false, error: 'Payload too large (max 256 KB).' };
  }
  try {
    return { ok: true, data: JSON.parse(text || '{}') };
  } catch {
    return { ok: false, error: 'Invalid JSON body.' };
  }
}

function validateCredentials(rawUsername, rawPassword) {
  const username = String(rawUsername || '').trim().toLowerCase();
  const password = String(rawPassword || '');
  if (!/^[a-z0-9._@+-]{2,64}$/.test(username)) {
    return { ok: false, error: 'Username must be 2–64 characters (letters, numbers, or . _ @ + -).' };
  }
  if (password.length < 6 || password.length > 128) {
    return { ok: false, error: 'Password must be between 6 and 128 characters.' };
  }
  return { ok: true, username, password };
}

async function createSession(env, userId) {
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_DAYS * 86_400_000);
  await env.DB.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
  )
    .bind(tokenHash, userId, now.toISOString(), expires.toISOString())
    .run();
  return { token: rawToken, expiresAt: expires.toISOString() };
}

async function authenticateRequest(request, env) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const rawToken = auth.slice(7).trim();
  if (!rawToken || rawToken.length < 32) return null;
  const tokenHash = await sha256Hex(rawToken);
  const row = await env.DB.prepare(
    `SELECT s.user_id, s.expires_at, u.username
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first();
  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  return { userId: row.user_id, username: row.username, tokenHash };
}

/**
 * Conflict-free merge for Leitner card records:
 * keeps the record with the most recent lastReviewedUtc (or higher reviews count on tie).
 */
export function mergeCardMaps(existing = {}, incoming = {}) {
  const merged = { ...existing };
  if (!incoming || typeof incoming !== 'object') return merged;

  for (const [cardId, rec] of Object.entries(incoming)) {
    if (!rec || typeof rec !== 'object') continue;
    const box = Number(rec.box);
    const reviews = Number(rec.reviews);
    if (![1, 2, 3].includes(box) || !Number.isFinite(reviews) || reviews < 0) continue;

    const clean = {
      box,
      dueDay: String(rec.dueDay || ''),
      reviews: Math.floor(reviews),
      lastReviewedUtc: rec.lastReviewedUtc ? String(rec.lastReviewedUtc) : null
    };

    const prev = merged[cardId];
    if (!prev) {
      merged[cardId] = clean;
      continue;
    }

    const prevTs = prev.lastReviewedUtc ? Date.parse(prev.lastReviewedUtc) : 0;
    const nextTs = clean.lastReviewedUtc ? Date.parse(clean.lastReviewedUtc) : 0;
    if (nextTs > prevTs || (nextTs === prevTs && clean.reviews > (prev.reviews || 0))) {
      merged[cardId] = clean;
    }
  }
  return merged;
}

export function mergeMockState(existing = {}, incoming = {}) {
  if (!incoming || typeof incoming !== 'object') return existing || {};
  const base = existing && typeof existing === 'object' ? existing : {};
  const prevTs = Number(base.updatedMs || 0);
  const nextTs = Number(incoming.updatedMs || 0);
  const primary = nextTs >= prevTs ? incoming : base;
  const secondary = nextTs >= prevTs ? base : incoming;

  const mergeDict = (a, b) => ({ ...(b && typeof b === 'object' ? b : {}), ...(a && typeof a === 'object' ? a : {}) });

  return {
    ...secondary,
    ...primary,
    answers: mergeDict(primary.answers, secondary.answers),
    checked: mergeDict(primary.checked, secondary.checked),
    revealed: mergeDict(primary.revealed, secondary.revealed),
    updatedMs: Math.max(prevTs, nextTs, Date.now())
  };
}

async function handleApi(request, env, url) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }

  // POST /api/auth/register
  if (url.pathname === '/api/auth/register' && request.method === 'POST') {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return jsonResponse(request, 400, { ok: false, error: parsed.error });
    const creds = validateCredentials(parsed.data.username, parsed.data.password);
    if (!creds.ok) return jsonResponse(request, 400, { ok: false, error: creds.error });

    const existing = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(creds.username).first();
    if (existing) {
      return jsonResponse(request, 409, { ok: false, error: 'That username is already registered. Try signing in instead.' });
    }

    const userId = crypto.randomUUID();
    const salt = randomHex(16);
    const passwordHash = await hashPassword(creds.password, salt);
    const nowIso = new Date().toISOString();

    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO users (id, username, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?)'
      ).bind(userId, creds.username, passwordHash, salt, nowIso),
      env.DB.prepare(
        'INSERT INTO study_state (user_id, cards_json, mock_json, theme, updated_at) VALUES (?, ?, ?, ?, ?)'
      ).bind(userId, '{}', '{}', 'system', nowIso)
    ]);

    const session = await createSession(env, userId);
    return jsonResponse(request, 201, {
      ok: true,
      user: { id: userId, username: creds.username },
      token: session.token,
      expiresAt: session.expiresAt
    });
  }

  // POST /api/auth/login
  if (url.pathname === '/api/auth/login' && request.method === 'POST') {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return jsonResponse(request, 400, { ok: false, error: parsed.error });
    const creds = validateCredentials(parsed.data.username, parsed.data.password);
    if (!creds.ok) return jsonResponse(request, 400, { ok: false, error: creds.error });

    const user = await env.DB.prepare(
      'SELECT id, username, password_hash, password_salt FROM users WHERE username = ?'
    )
      .bind(creds.username)
      .first();

    if (!user || !(await verifyPassword(creds.password, user.password_salt, user.password_hash))) {
      return jsonResponse(request, 401, { ok: false, error: 'Incorrect username or password.' });
    }

    const session = await createSession(env, user.id);
    return jsonResponse(request, 200, {
      ok: true,
      user: { id: user.id, username: user.username },
      token: session.token,
      expiresAt: session.expiresAt
    });
  }

  // POST /api/auth/logout
  if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
    const auth = await authenticateRequest(request, env);
    if (auth) {
      await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(auth.tokenHash).run();
    }
    return jsonResponse(request, 200, { ok: true });
  }

  // GET /api/auth/me
  if (url.pathname === '/api/auth/me' && request.method === 'GET') {
    const auth = await authenticateRequest(request, env);
    if (!auth) return jsonResponse(request, 401, { ok: false, error: 'Not signed in.' });
    return jsonResponse(request, 200, { ok: true, user: { id: auth.userId, username: auth.username } });
  }

  // GET /api/sync
  if (url.pathname === '/api/sync' && request.method === 'GET') {
    const auth = await authenticateRequest(request, env);
    if (!auth) return jsonResponse(request, 401, { ok: false, error: 'Sign in required.' });

    const row = await env.DB.prepare(
      'SELECT cards_json, mock_json, theme, updated_at FROM study_state WHERE user_id = ?'
    )
      .bind(auth.userId)
      .first();

    return jsonResponse(request, 200, {
      ok: true,
      username: auth.username,
      cards: row ? JSON.parse(row.cards_json || '{}') : {},
      mock: row ? JSON.parse(row.mock_json || '{}') : {},
      theme: row?.theme || 'system',
      updatedAt: row?.updated_at || null
    });
  }

  // POST /api/sync — conflict-free merge & return canonical state
  if (url.pathname === '/api/sync' && request.method === 'POST') {
    const auth = await authenticateRequest(request, env);
    if (!auth) return jsonResponse(request, 401, { ok: false, error: 'Sign in required.' });

    const parsed = await readJsonBody(request);
    if (!parsed.ok) return jsonResponse(request, 400, { ok: false, error: parsed.error });

    const row = await env.DB.prepare(
      'SELECT cards_json, mock_json, theme, updated_at FROM study_state WHERE user_id = ?'
    )
      .bind(auth.userId)
      .first();

    const existingCards = row ? JSON.parse(row.cards_json || '{}') : {};
    const existingMock = row ? JSON.parse(row.mock_json || '{}') : {};
    const mergedCards = mergeCardMaps(existingCards, parsed.data.cards);
    const mergedMock = mergeMockState(existingMock, parsed.data.mock);
    const theme = ['system', 'light', 'dark'].includes(parsed.data.theme)
      ? parsed.data.theme
      : (row?.theme || 'system');
    const nowIso = new Date().toISOString();

    await env.DB.prepare(
      `INSERT INTO study_state (user_id, cards_json, mock_json, theme, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         cards_json = excluded.cards_json,
         mock_json = excluded.mock_json,
         theme = excluded.theme,
         updated_at = excluded.updated_at`
    )
      .bind(auth.userId, JSON.stringify(mergedCards), JSON.stringify(mergedMock), theme, nowIso)
      .run();

    return jsonResponse(request, 200, {
      ok: true,
      username: auth.username,
      cards: mergedCards,
      mock: mergedMock,
      theme,
      updatedAt: nowIso
    });
  }

  return jsonResponse(request, 404, { ok: false, error: 'API endpoint not found.' });
}

async function proxyStaticAsset(request, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 });
  }
  const upstreamUrl = `${UPSTREAM_ORIGIN}${url.pathname}${url.search}`;
  const isSw = url.pathname === '/sw.js' || url.pathname === '/' || url.pathname === '/index.html';
  const upstreamRes = await fetch(upstreamUrl, {
    method: request.method,
    headers: {
      Accept: request.headers.get('Accept') || '*/*'
    },
    cf: isSw ? { cacheTtl: 0, cacheEverything: false } : { cacheTtl: 300, cacheEverything: true }
  });

  const headers = new Headers(upstreamRes.headers);
  if (isSw) {
    headers.set('Cache-Control', 'no-cache, must-revalidate');
  }
  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return handleApi(request, env, url);
    }
    return proxyStaticAsset(request, url);
  }
};
