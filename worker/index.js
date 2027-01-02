/**
 * Cloudflare Worker for study.matheuswisniewski.com
 * - Auth API: username/password (salted PBKDF2-SHA256 + timing-safe compare)
 *   AND Login with Google (server-side OAuth 2.0 + PKCE + RS256 JWKS verification)
 * - Security hardening: D1 rate limiting, HTTP security headers (HSTS, CSP frame-ancestors,
 *   X-Content-Type-Options, Referrer-Policy, Permissions-Policy), prototype-pollution guards,
 *   and static proxy allowlist blocking repo internals (/worker/*, /tests/*, dotfiles)
 * - Multi-device conflict-free sync API (/api/sync) backed by Cloudflare D1
 * - Transparent static proxy for the ELEC0137 PWA from matheuswisniewski.github.io
 */

const UPSTREAM_ORIGIN = 'https://matheuswisniewski.github.io';
const WORKER_ORIGIN = 'https://study.matheuswisniewski.com';
const ALLOWED_ORIGINS = new Set([
  WORKER_ORIGIN,
  UPSTREAM_ORIGIN
]);
const SESSION_TTL_DAYS = 90;
const PBKDF2_ITERATIONS = 100_000;
const MAX_BODY_BYTES = 262_144; // 256 KB
const MAX_CARDS_COUNT = 500;
const OAUTH_COOKIE_NAME = '__Host-elec0137_oauth';
const OAUTH_TTL_SECONDS = 600; // 10 min
const HANDOFF_TTL_MS = 60_000; // 60 s single-use code
const DUMMY_SALT_HEX = '00112233445566778899aabbccddeeff';
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MOCK_ALLOWED_KEYS = new Set([
  'mode',
  'drillTemplateId',
  'drillSeed',
  'examSeed',
  'examIndex',
  'examSubmitted',
  'examFinalScore',
  'timerSecondsLeft',
  'examDeadlineMs',
  'answers',
  'checked',
  'revealed',
  'updatedMs'
]);

const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups'
};

const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: https://lh3.googleusercontent.com",
  "font-src 'self'",
  "connect-src 'self' https://generativelanguage.googleapis.com https://study.matheuswisniewski.com",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'"
].join('; ');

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

function base64UrlEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecodeToBytes(str) {
  const padded = String(str || '').replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(str || '').length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function base64UrlDecodeJson(str) {
  const bytes = base64UrlDecodeToBytes(str);
  return JSON.parse(new TextDecoder().decode(bytes));
}

function timingSafeStringEqual(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(String(a || ''));
  const bb = enc.encode(String(b || ''));
  if (ab.byteLength !== bb.byteLength) return false;
  return crypto.subtle.timingSafeEqual(ab, bb);
}

async function sha256Bytes(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

async function sha256Hex(text) {
  return toHex(await sha256Bytes(text));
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
  if (!saltHex || !expectedHashHex) {
    // Burn comparable PBKDF2 time to prevent account-type timing enumeration
    await hashPassword(password, DUMMY_SALT_HEX);
    return false;
  }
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

function randomBase64Url(byteLength = 32) {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return base64UrlEncode(buf);
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : WORKER_ORIGIN;
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-goog-api-key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

function jsonResponse(request, status, payload, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...corsHeaders(request),
      ...extraHeaders
    }
  });
}

function parseCookies(request) {
  const raw = request.headers.get('Cookie') || '';
  const map = new Map();
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    map.set(k, v);
  }
  return map;
}

async function checkRateLimit(request, env, scope, limit, windowSec) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const bucket = `${scope}:${(await sha256Hex(ip)).slice(0, 24)}`;
  const nowSec = Math.floor(Date.now() / 1000);
  const nextReset = nowSec + windowSec;

  try {
    const row = await env.DB.prepare(
      `INSERT INTO rate_limits (bucket, count, reset_at)
       VALUES (?, 1, ?)
       ON CONFLICT(bucket) DO UPDATE SET
         count = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at <= ? THEN excluded.reset_at ELSE rate_limits.reset_at END
       RETURNING count, reset_at`
    )
      .bind(bucket, nextReset, nowSec, nowSec)
      .first();

    if (row && row.count > limit) {
      return { ok: false, retryAfter: Math.max(1, row.reset_at - nowSec) };
    }
    return { ok: true };
  } catch {
    return { ok: true };
  }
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

function validateCredentials(rawUsername, rawPassword, { minPasswordLen = 8 } = {}) {
  const username = String(rawUsername || '').trim().toLowerCase();
  const password = String(rawPassword || '');
  if (!/^[a-z0-9._@+-]{2,64}$/.test(username)) {
    return { ok: false, error: 'Username must be 2–64 characters (letters, numbers, or . _ @ + -).' };
  }
  if (password.length < minPasswordLen || password.length > 128) {
    return { ok: false, error: `Password must be between ${minPasswordLen} and 128 characters.` };
  }
  return { ok: true, username, password };
}

async function createSession(env, userId) {
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_DAYS * 86_400_000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?')
      .bind(userId, now.toISOString()),
    env.DB.prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
    ).bind(tokenHash, userId, now.toISOString(), expires.toISOString())
  ]);
  return { token: rawToken, expiresAt: expires.toISOString() };
}

async function authenticateRequest(request, env) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const rawToken = auth.slice(7).trim();
  if (!rawToken || rawToken.length < 32 || rawToken.length > 256) return null;
  const tokenHash = await sha256Hex(rawToken);
  const row = await env.DB.prepare(
    `SELECT s.user_id, s.expires_at, u.username, u.email, u.avatar_url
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
  return {
    userId: row.user_id,
    username: row.username,
    email: row.email || null,
    avatarUrl: row.avatar_url || null,
    tokenHash
  };
}

function sanitizeGoogleAvatarUrl(raw) {
  const s = String(raw || '').trim();
  if (s.startsWith('https://lh3.googleusercontent.com/') && s.length <= 512) {
    return s;
  }
  return null;
}

/**
 * Verify a Google OIDC ID token JWT (RS256) against Google's JWKS endpoint.
 */
async function verifyGoogleIdToken(idToken, expectedClientId, expectedNonce) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed Google ID token.');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = base64UrlDecodeJson(headerB64);
  const payload = base64UrlDecodeJson(payloadB64);

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Google ID token algorithm.');
  }
  if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') {
    throw new Error('Invalid Google token issuer.');
  }
  if (payload.aud !== expectedClientId) {
    throw new Error('Google token audience mismatch.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(payload.exp) || payload.exp <= nowSec - 60) {
    throw new Error('Google ID token expired.');
  }
  if (expectedNonce && !timingSafeStringEqual(payload.nonce || '', expectedNonce)) {
    throw new Error('Google token nonce mismatch.');
  }
  if (payload.email_verified !== true || !payload.sub || !payload.email) {
    throw new Error('Google account email is not verified.');
  }

  const jwksRes = await fetch('https://www.googleapis.com/oauth2/v3/certs', {
    cf: { cacheTtl: 3600, cacheEverything: true }
  });
  if (!jwksRes.ok) throw new Error('Could not fetch Google JWKS.');
  const jwks = await jwksRes.json();
  const jwk = Array.isArray(jwks?.keys) ? jwks.keys.find((k) => k.kid === header.kid) : null;
  if (!jwk) throw new Error('Signing key not found in Google JWKS.');

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signature = base64UrlDecodeToBytes(sigB64);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, signature, signingInput);
  if (!valid) throw new Error('Invalid Google ID token signature.');

  return {
    sub: String(payload.sub),
    email: String(payload.email).trim().toLowerCase(),
    name: String(payload.name || '').trim(),
    avatarUrl: sanitizeGoogleAvatarUrl(payload.picture)
  };
}

async function findOrCreateGoogleUser(env, { sub, email, avatarUrl }) {
  // 1. Existing Google-linked user
  let user = await env.DB.prepare('SELECT id, username, email, avatar_url FROM users WHERE google_sub = ?')
    .bind(sub)
    .first();
  if (user) {
    if (avatarUrl && avatarUrl !== user.avatar_url) {
      await env.DB.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').bind(avatarUrl, user.id).run();
    }
    return { id: user.id, username: user.username, email: user.email || email, avatarUrl: avatarUrl || user.avatar_url || null };
  }

  // 2. Link to existing account whose verified email matches username or email
  user = await env.DB.prepare('SELECT id, username, email, avatar_url FROM users WHERE email = ? OR username = ?')
    .bind(email, email)
    .first();
  if (user) {
    await env.DB.prepare('UPDATE users SET google_sub = ?, email = ?, avatar_url = ? WHERE id = ?')
      .bind(sub, email, avatarUrl || user.avatar_url || null, user.id)
      .run();
    return { id: user.id, username: user.username, email, avatarUrl: avatarUrl || user.avatar_url || null };
  }

  // 3. Create new Google-backed user
  const userId = crypto.randomUUID();
  const nowIso = new Date().toISOString();
  let candidateUsername = email.replace(/[^a-z0-9._@+-]/g, '').slice(0, 64) || `user-${sub.slice(0, 8)}`;
  const clash = await env.DB.prepare('SELECT id FROM users WHERE username = ?')
    .bind(candidateUsername)
    .first();
  if (clash) {
    candidateUsername = `${candidateUsername.slice(0, 54)}-${randomHex(4)}`;
  }

  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO users (id, username, password_hash, password_salt, google_sub, email, avatar_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind(userId, candidateUsername, '', '', sub, email, avatarUrl || null, nowIso),
    env.DB.prepare(
      'INSERT INTO study_state (user_id, cards_json, mock_json, theme, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(userId, '{}', '{}', 'system', nowIso)
  ]);

  return { id: userId, username: candidateUsername, email, avatarUrl: avatarUrl || null };
}

/**
 * Conflict-free merge for Leitner card records:
 * keeps the record with the most recent lastReviewedUtc (or higher reviews count on tie).
 * Guards against prototype pollution and unbounded keys.
 */
export function mergeCardMaps(existing = {}, incoming = {}) {
  const merged = Object.create(null);
  if (existing && typeof existing === 'object') {
    for (const [k, v] of Object.entries(existing)) {
      if (!FORBIDDEN_KEYS.has(k)) merged[k] = v;
    }
  }
  if (!incoming || typeof incoming !== 'object') return { ...merged };

  let count = Object.keys(merged).length;
  for (const [cardId, rec] of Object.entries(incoming)) {
    if (FORBIDDEN_KEYS.has(cardId)) continue;
    if (!/^[a-z0-9._-]{1,80}$/i.test(cardId)) continue;
    if (!rec || typeof rec !== 'object') continue;
    const box = Number(rec.box);
    const reviews = Number(rec.reviews);
    if (![1, 2, 3].includes(box) || !Number.isFinite(reviews) || reviews < 0 || reviews > 100_000) continue;

    if (!(cardId in merged)) {
      if (count >= MAX_CARDS_COUNT) continue;
      count += 1;
    }

    const clean = {
      box,
      dueDay: String(rec.dueDay || '').slice(0, 32),
      reviews: Math.floor(reviews),
      lastReviewedUtc: rec.lastReviewedUtc ? String(rec.lastReviewedUtc).slice(0, 40) : null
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
  return { ...merged };
}

function sanitizeFlatDict(obj, maxEntries = 250) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  let n = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_KEYS.has(k) || k.length > 120) continue;
    if (n >= maxEntries) break;
    out[k] = v;
    n += 1;
  }
  return out;
}

export function mergeMockState(existing = {}, incoming = {}) {
  if (!incoming || typeof incoming !== 'object') return existing || {};
  const base = existing && typeof existing === 'object' ? existing : {};
  const prevTs = Number(base.updatedMs || 0);
  const nextTs = Number(incoming.updatedMs || 0);
  const primary = nextTs >= prevTs ? incoming : base;
  const secondary = nextTs >= prevTs ? base : incoming;

  const pickAllowed = (src) => {
    const out = {};
    if (!src || typeof src !== 'object') return out;
    for (const [k, v] of Object.entries(src)) {
      if (MOCK_ALLOWED_KEYS.has(k) && !FORBIDDEN_KEYS.has(k)) out[k] = v;
    }
    return out;
  };

  const mergeDict = (a, b) => ({ ...sanitizeFlatDict(b), ...sanitizeFlatDict(a) });

  return {
    ...pickAllowed(secondary),
    ...pickAllowed(primary),
    answers: mergeDict(primary.answers, secondary.answers),
    checked: mergeDict(primary.checked, secondary.checked),
    revealed: mergeDict(primary.revealed, secondary.revealed),
    updatedMs: Math.max(prevTs, nextTs, Date.now())
  };
}

export function isAllowedStaticPath(pathname) {
  if (!pathname || !pathname.startsWith('/')) return false;
  if (pathname.includes('..') || pathname.includes('\\')) return false;
  const lower = pathname.toLowerCase();
  if (
    lower.startsWith('/worker/') ||
    lower === '/worker' ||
    lower.startsWith('/tests/') ||
    lower === '/tests' ||
    lower.startsWith('/.') ||
    lower.includes('/.') ||
    lower === '/wrangler.jsonc' ||
    lower === '/wrangler.toml' ||
    lower === '/build-preview.mjs' ||
    lower === '/package.json' ||
    lower === '/package-lock.json'
  ) {
    return false;
  }
  return true;
}

function resolveSafeReturnOrigin(raw) {
  try {
    const u = new URL(String(raw || ''));
    if (ALLOWED_ORIGINS.has(u.origin)) return u.origin;
  } catch {
    /* ignore */
  }
  return WORKER_ORIGIN;
}

async function handleApi(request, env, url) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...corsHeaders(request) } });
  }

  // GET /api/auth/providers
  if (url.pathname === '/api/auth/providers' && request.method === 'GET') {
    const googleEnabled = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
    return jsonResponse(request, 200, { ok: true, google: googleEnabled });
  }

  // GET /api/auth/google/start — redirect to Google OAuth 2.0 with PKCE + state + nonce
  if (url.pathname === '/api/auth/google/start' && request.method === 'GET') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return jsonResponse(request, 503, { ok: false, error: 'Google sign-in is not configured yet.' });
    }
    const rl = await checkRateLimit(request, env, 'google_start', 20, 900);
    if (!rl.ok) {
      return jsonResponse(request, 429, { ok: false, error: 'Too many sign-in attempts. Please wait a few minutes.' }, { 'Retry-After': String(rl.retryAfter) });
    }

    const returnOrigin = resolveSafeReturnOrigin(url.searchParams.get('return_to'));
    const rawPollId = String(url.searchParams.get('poll_id') || '').trim();
    const pollId = /^[A-Za-z0-9_-]{24,128}$/.test(rawPollId) ? rawPollId : '';
    const state = randomBase64Url(24);
    const nonce = randomBase64Url(16);
    const codeVerifier = randomBase64Url(32);
    const codeChallenge = base64UrlEncode(await sha256Bytes(codeVerifier));
    const redirectUri = `${WORKER_ORIGIN}/api/auth/google/callback`;

    const cookiePayload = base64UrlEncode(
      new TextEncoder().encode(JSON.stringify({ state, nonce, codeVerifier, returnOrigin, pollId }))
    );

    const googleAuthUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    googleAuthUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
    googleAuthUrl.searchParams.set('redirect_uri', redirectUri);
    googleAuthUrl.searchParams.set('response_type', 'code');
    googleAuthUrl.searchParams.set('scope', 'openid email profile');
    googleAuthUrl.searchParams.set('state', state);
    googleAuthUrl.searchParams.set('nonce', nonce);
    googleAuthUrl.searchParams.set('code_challenge', codeChallenge);
    googleAuthUrl.searchParams.set('code_challenge_method', 'S256');
    googleAuthUrl.searchParams.set('prompt', 'select_account');

    return new Response(null, {
      status: 302,
      headers: {
        Location: googleAuthUrl.toString(),
        'Cache-Control': 'no-store',
        'Set-Cookie': `${OAUTH_COOKIE_NAME}=${cookiePayload}; HttpOnly; Secure; SameSite=Lax; Path=/api/auth/google; Max-Age=${OAUTH_TTL_SECONDS}`,
        ...SECURITY_HEADERS
      }
    });
  }

  // GET /api/auth/google/callback — verify state, exchange PKCE code, verify Google JWT, issue handoff
  if (url.pathname === '/api/auth/google/callback' && request.method === 'GET') {
    const clearCookie = `${OAUTH_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/api/auth/google; Max-Age=0`;
    const escapeHtml = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const pwaResultPage = (ok, title, subtitle) => {
      const scriptNonce = randomBase64Url(16);
      const badgeColor = ok ? '#15803D' : '#B91C1C';
      const badgeBg = ok ? '#ECFDF5' : '#FEF2F2';
      const sym = ok ? '&#10003;' : '&#10005;';
      const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${escapeHtml(title)}</title><style>body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;font-family:-apple-system,BlinkMacSystemFont,system-ui,sans-serif;background:#F7F4EE;color:#171513}@media(prefers-color-scheme:dark){body{background:#121110;color:#F3EFE8}.card{background:#1D1B19;border-color:#2E2B28}}.card{max-width:360px;width:100%;text-align:center;background:#FFFEFB;border:1px solid #DFD9CE;border-radius:20px;padding:28px 24px;box-shadow:0 12px 32px rgba(0,0,0,.08)}.badge{width:54px;height:54px;margin:0 auto 14px;border-radius:999px;display:grid;place-items:center;font-size:26px;font-weight:700;background:${badgeBg};color:${badgeColor}}h1{margin:0 0 8px;font-size:20px;line-height:1.25}p{margin:0;font-size:15px;line-height:1.5;opacity:.82}</style></head><body><div class="card"><div class="badge">${sym}</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p></div><script nonce="${scriptNonce}">try{window.close()}catch(e){}</script></body></html>`;
      return new Response(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Set-Cookie': clearCookie,
          'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${scriptNonce}'; frame-ancestors 'none'`,
          ...SECURITY_HEADERS
        }
      });
    };
    const redirectWithError = (origin, msg, pollId = '') => {
      if (pollId) return pwaResultPage(false, 'Sign-in not completed', `${msg} Tap Done or X above to return to ELEC0137.`);
      return new Response(null, {
        status: 302,
        headers: {
          Location: `${origin}/?auth_error=${encodeURIComponent(msg)}#home`,
          'Cache-Control': 'no-store',
          'Set-Cookie': clearCookie,
          ...SECURITY_HEADERS
        }
      });
    };

    const cookies = parseCookies(request);
    const rawCookie = cookies.get(OAUTH_COOKIE_NAME);
    if (!rawCookie) {
      return redirectWithError(WORKER_ORIGIN, 'Google sign-in session expired. Please try again.');
    }

    let oauthCtx;
    try {
      oauthCtx = base64UrlDecodeJson(rawCookie);
    } catch {
      return redirectWithError(WORKER_ORIGIN, 'Invalid sign-in state. Please try again.');
    }

    const returnOrigin = resolveSafeReturnOrigin(oauthCtx.returnOrigin);
    const pollId = typeof oauthCtx.pollId === 'string' && /^[A-Za-z0-9_-]{24,128}$/.test(oauthCtx.pollId) ? oauthCtx.pollId : '';
    const oauthErr = url.searchParams.get('error');
    if (oauthErr) {
      return redirectWithError(returnOrigin, 'Google sign-in was cancelled.', pollId);
    }

    const returnedState = url.searchParams.get('state') || '';
    const authCode = url.searchParams.get('code') || '';
    if (!authCode || !timingSafeStringEqual(returnedState, oauthCtx.state || '')) {
      return redirectWithError(returnOrigin, 'Security check failed (state mismatch). Please try again.', pollId);
    }

    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return redirectWithError(returnOrigin, 'Google sign-in is not configured.', pollId);
    }

    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: authCode,
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: `${WORKER_ORIGIN}/api/auth/google/callback`,
          grant_type: 'authorization_code',
          code_verifier: oauthCtx.codeVerifier
        })
      });
      if (!tokenRes.ok) {
        return redirectWithError(returnOrigin, 'Could not verify Google sign-in. Please retry.', pollId);
      }
      const tokenData = await tokenRes.json();
      const profile = await verifyGoogleIdToken(tokenData.id_token, env.GOOGLE_CLIENT_ID, oauthCtx.nonce);
      const user = await findOrCreateGoogleUser(env, profile);

      const nowIso = new Date().toISOString();

      // Standalone iOS PWA flow: bind single-use handoff to pollId and show clean "Tap Done" card
      if (pollId) {
        const pollHash = await sha256Hex(`poll:${pollId}`);
        const expIso = new Date(Date.now() + 120_000).toISOString();
        await env.DB.batch([
          env.DB.prepare('DELETE FROM oauth_handoffs WHERE expires_at <= ?').bind(nowIso),
          env.DB.prepare(
            `INSERT INTO oauth_handoffs (code_hash, user_id, expires_at) VALUES (?, ?, ?)
             ON CONFLICT(code_hash) DO UPDATE SET user_id = excluded.user_id, expires_at = excluded.expires_at`
          ).bind(pollHash, user.id, expIso)
        ]);
        return pwaResultPage(
          true,
          `Signed in as ${user.username}`,
          'Your ELEC0137 app is now synced. Tap Done or X in the top corner to return.'
        );
      }

      // Standard browser tab flow: 60-second single-use handoff code in query param
      const rawHandoff = randomBase64Url(32);
      const handoffHash = await sha256Hex(rawHandoff);
      const expIso = new Date(Date.now() + HANDOFF_TTL_MS).toISOString();

      await env.DB.batch([
        env.DB.prepare('DELETE FROM oauth_handoffs WHERE expires_at <= ?').bind(nowIso),
        env.DB.prepare('INSERT INTO oauth_handoffs (code_hash, user_id, expires_at) VALUES (?, ?, ?)')
          .bind(handoffHash, user.id, expIso)
      ]);

      return new Response(null, {
        status: 302,
        headers: {
          Location: `${returnOrigin}/?google_code=${encodeURIComponent(rawHandoff)}#home`,
          'Cache-Control': 'no-store',
          'Set-Cookie': clearCookie,
          ...SECURITY_HEADERS
        }
      });
    } catch {
      return redirectWithError(returnOrigin, 'Google verification failed. Please try again.', pollId);
    }
  }

  // POST /api/auth/google/poll — standalone PWA polls for completed OAuth sheet sign-in
  if (url.pathname === '/api/auth/google/poll' && request.method === 'POST') {
    const rl = await checkRateLimit(request, env, 'google_poll', 150, 900);
    if (!rl.ok) {
      return jsonResponse(request, 429, { ok: false, error: 'Too many requests.' }, { 'Retry-After': String(rl.retryAfter) });
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return jsonResponse(request, 400, { ok: false, error: parsed.error });
    const rawPollId = String(parsed.data.pollId || '').trim();
    if (!/^[A-Za-z0-9_-]{24,128}$/.test(rawPollId)) {
      return jsonResponse(request, 400, { ok: false, error: 'Invalid poll ID.' });
    }

    const pollHash = await sha256Hex(`poll:${rawPollId}`);
    const handoff = await env.DB.prepare(
      'DELETE FROM oauth_handoffs WHERE code_hash = ? RETURNING user_id, expires_at'
    )
      .bind(pollHash)
      .first();

    if (!handoff) {
      return jsonResponse(request, 200, { ok: true, pending: true });
    }
    if (Date.parse(handoff.expires_at) <= Date.now()) {
      return jsonResponse(request, 401, { ok: false, error: 'Sign-in session expired. Please try again.' });
    }

    const user = await env.DB.prepare('SELECT id, username, email, avatar_url FROM users WHERE id = ?')
      .bind(handoff.user_id)
      .first();
    if (!user) {
      return jsonResponse(request, 401, { ok: false, error: 'Account not found.' });
    }

    const session = await createSession(env, user.id);
    return jsonResponse(request, 200, {
      ok: true,
      pending: false,
      user: { id: user.id, username: user.username, email: user.email || null, avatarUrl: user.avatar_url || null },
      token: session.token,
      expiresAt: session.expiresAt
    });
  }

  // POST /api/auth/google/exchange — trade 60s single-use handoff code for session token
  if (url.pathname === '/api/auth/google/exchange' && request.method === 'POST') {
    const rl = await checkRateLimit(request, env, 'google_exchange', 20, 900);
    if (!rl.ok) {
      return jsonResponse(request, 429, { ok: false, error: 'Too many requests.' }, { 'Retry-After': String(rl.retryAfter) });
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return jsonResponse(request, 400, { ok: false, error: parsed.error });
    const rawCode = String(parsed.data.code || '').trim();
    if (rawCode.length < 24 || rawCode.length > 128) {
      return jsonResponse(request, 400, { ok: false, error: 'Invalid sign-in code.' });
    }

    const codeHash = await sha256Hex(rawCode);
    // Atomic single-use redemption: DELETE ... RETURNING prevents concurrent replay races
    const handoff = await env.DB.prepare(
      'DELETE FROM oauth_handoffs WHERE code_hash = ? RETURNING user_id, expires_at'
    )
      .bind(codeHash)
      .first();

    if (!handoff || Date.parse(handoff.expires_at) <= Date.now()) {
      return jsonResponse(request, 401, { ok: false, error: 'Sign-in code expired. Please sign in again.' });
    }

    const user = await env.DB.prepare('SELECT id, username, email, avatar_url FROM users WHERE id = ?')
      .bind(handoff.user_id)
      .first();
    if (!user) {
      return jsonResponse(request, 401, { ok: false, error: 'Account not found.' });
    }

    const session = await createSession(env, user.id);
    return jsonResponse(request, 200, {
      ok: true,
      user: { id: user.id, username: user.username, email: user.email || null, avatarUrl: user.avatar_url || null },
      token: session.token,
      expiresAt: session.expiresAt
    });
  }

  // POST /api/auth/register
  if (url.pathname === '/api/auth/register' && request.method === 'POST') {
    const rl = await checkRateLimit(request, env, 'register', 5, 3600);
    if (!rl.ok) {
      return jsonResponse(request, 429, { ok: false, error: 'Too many account creations from this network. Try again later.' }, { 'Retry-After': String(rl.retryAfter) });
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return jsonResponse(request, 400, { ok: false, error: parsed.error });
    const creds = validateCredentials(parsed.data.username, parsed.data.password, { minPasswordLen: 8 });
    if (!creds.ok) return jsonResponse(request, 400, { ok: false, error: creds.error });

    const existing = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(creds.username).first();
    if (existing) {
      return jsonResponse(request, 409, { ok: false, error: 'That username is already registered. Try signing in instead.' });
    }

    const userId = crypto.randomUUID();
    const salt = randomHex(16);
    const passwordHash = await hashPassword(creds.password, salt);
    const nowIso = new Date().toISOString();

    try {
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO users (id, username, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?)'
        ).bind(userId, creds.username, passwordHash, salt, nowIso),
        env.DB.prepare(
          'INSERT INTO study_state (user_id, cards_json, mock_json, theme, updated_at) VALUES (?, ?, ?, ?, ?)'
        ).bind(userId, '{}', '{}', 'system', nowIso)
      ]);
    } catch (err) {
      if (String(err?.message || '').includes('UNIQUE')) {
        return jsonResponse(request, 409, { ok: false, error: 'That username is already registered. Try signing in instead.' });
      }
      throw err;
    }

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
    const rl = await checkRateLimit(request, env, 'login', 10, 900);
    if (!rl.ok) {
      return jsonResponse(request, 429, { ok: false, error: 'Too many sign-in attempts. Please wait 15 minutes.' }, { 'Retry-After': String(rl.retryAfter) });
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok) return jsonResponse(request, 400, { ok: false, error: parsed.error });
    const creds = validateCredentials(parsed.data.username, parsed.data.password, { minPasswordLen: 6 });
    if (!creds.ok) return jsonResponse(request, 400, { ok: false, error: creds.error });

    const user = await env.DB.prepare(
      'SELECT id, username, password_hash, password_salt FROM users WHERE username = ?'
    )
      .bind(creds.username)
      .first();

    const valid = user
      ? await verifyPassword(creds.password, user.password_salt, user.password_hash)
      : await verifyPassword(creds.password, '', '');

    if (!user || !valid) {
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
    return jsonResponse(request, 200, {
      ok: true,
      user: { id: auth.userId, username: auth.username, email: auth.email, avatarUrl: auth.avatarUrl }
    });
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
      avatarUrl: auth.avatarUrl,
      cards: row ? JSON.parse(row.cards_json || '{}') : {},
      mock: row ? JSON.parse(row.mock_json || '{}') : {},
      theme: row?.theme || 'system',
      updatedAt: row?.updated_at || null
    });
  }

  // POST /api/sync — conflict-free merge & return canonical state
  if (url.pathname === '/api/sync' && request.method === 'POST') {
    const rl = await checkRateLimit(request, env, 'sync', 60, 900);
    if (!rl.ok) {
      return jsonResponse(request, 429, { ok: false, error: 'Sync rate limit reached. Try again shortly.' }, { 'Retry-After': String(rl.retryAfter) });
    }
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
      avatarUrl: auth.avatarUrl,
      cards: mergedCards,
      mock: mergedMock,
      theme,
      updatedAt: nowIso
    });
  }

  // POST /api/gemini/<model>:(streamGenerateContent|generateContent)
  // Stateless pass-through streaming proxy so iOS Safari makes same-origin requests
  // with zero CORS preflight and Cloudflare-to-Google edge peering.
  // The user's BYOK x-goog-api-key is forwarded in memory only (never logged or stored).
  const geminiMatch = url.pathname.match(/^\/api\/gemini\/([a-z0-9.-]+):(streamGenerateContent|generateContent)$/);
  if (geminiMatch && request.method === 'POST') {
    const [, model, action] = geminiMatch;
    const ALLOWED_GEMINI_MODELS = new Set([
      'gemini-helium',
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-4-hydrogen',
      'gemini-4-neon',
      'gemini-2.5-flash'
    ]);
    if (!ALLOWED_GEMINI_MODELS.has(model)) {
      return jsonResponse(request, 400, { ok: false, error: 'Unsupported Gemini model.' });
    }
    const rl = await checkRateLimit(request, env, 'gemini_proxy', 40, 900);
    if (!rl.ok) {
      return jsonResponse(request, 429, { ok: false, error: 'Too many AI requests. Wait a moment and retry.' }, { 'Retry-After': String(rl.retryAfter) });
    }
    const apiKey = (request.headers.get('x-goog-api-key') || '').trim();
    if (!apiKey || apiKey.length < 20 || apiKey.length > 160) {
      return jsonResponse(request, 401, { ok: false, error: 'Missing or invalid Gemini API key header.' });
    }
    const contentLength = Number(request.headers.get('Content-Length') || '0');
    if (contentLength > 4_194_304) {
      return jsonResponse(request, 413, { ok: false, error: 'Request payload too large (max 4 MB).' });
    }

    const upstreamQuery = action === 'streamGenerateContent' ? '?alt=sse' : '';
    const upstreamUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:${action}${upstreamQuery}`;

    try {
      const upstreamRes = await fetch(upstreamUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: request.body
      });
      const resHeaders = new Headers({
        'Content-Type': upstreamRes.headers.get('Content-Type') || (action === 'streamGenerateContent' ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8'),
        'Cache-Control': 'no-store',
        ...SECURITY_HEADERS,
        ...corsHeaders(request)
      });
      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: resHeaders
      });
    } catch {
      return jsonResponse(request, 502, { ok: false, error: 'Upstream Gemini API connection failed. Please retry.' });
    }
  }

  return jsonResponse(request, 404, { ok: false, error: 'API endpoint not found.' });
}

async function proxyStaticAsset(request, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: SECURITY_HEADERS });
  }
  if (!isAllowedStaticPath(url.pathname)) {
    return new Response('Not Found', { status: 404, headers: SECURITY_HEADERS });
  }

  const upstreamUrl = `${UPSTREAM_ORIGIN}${url.pathname}${url.search}`;
  const isHtmlOrSw = url.pathname === '/sw.js' || url.pathname === '/' || url.pathname === '/index.html';
  const upstreamRes = await fetch(upstreamUrl, {
    method: request.method,
    headers: {
      Accept: request.headers.get('Accept') || '*/*'
    },
    cf: isHtmlOrSw ? { cacheTtl: 0, cacheEverything: false } : { cacheTtl: 300, cacheEverything: true }
  });

  const headers = new Headers(upstreamRes.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    headers.set(k, v);
  }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    headers.set('Content-Security-Policy', APP_CSP);
  }
  if (isHtmlOrSw) {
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
      try {
        return await handleApi(request, env, url);
      } catch {
        return jsonResponse(request, 500, { ok: false, error: 'Internal server error.' });
      }
    }
    return proxyStaticAsset(request, url);
  }
};
