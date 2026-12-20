/**
 * Safe localStorage persistence, 3-box Leitner scheduler (UTC-safe local-day),
 * schema-validated JSON Export/Import (merge-by-ID), and session queue helpers.
 */

export const STORAGE_KEY = 'elec0137.study.v1';
export const SCHEMA_VERSION = 1;
const MAX_DUE_AHEAD_DAYS = 30;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

export const LEITNER_INTERVAL_DAYS = Object.freeze({
  1: 0, // Box 1 (Again): due today
  2: 2, // Box 2 (Good): due in +2 local days
  3: 5  // Box 3 (Easy): due in +5 local days
});

export function getLocalDayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToLocalDayKey(dayKey, days) {
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return getLocalDayKey(dt);
}

export function isValidCalendarDay(dayKey) {
  if (typeof dayKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return false;
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function sanitizeCardRecord(rec, now = new Date()) {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return null;
  const box = Number(rec.box);
  const reviews = Number(rec.reviews ?? 0);
  if (![1, 2, 3].includes(box) || !Number.isInteger(reviews) || reviews < 0 || reviews > 10000) {
    return null;
  }
  if (!isValidCalendarDay(rec.dueDay)) return null;
  const maxDueDay = addDaysToLocalDayKey(getLocalDayKey(now), MAX_DUE_AHEAD_DAYS);
  if (rec.dueDay > maxDueDay) return null;

  let lastReviewedUtc = null;
  if (rec.lastReviewedUtc !== null && rec.lastReviewedUtc !== undefined) {
    if (typeof rec.lastReviewedUtc !== 'string') return null;
    const parsedMs = Date.parse(rec.lastReviewedUtc);
    if (Number.isNaN(parsedMs) || parsedMs > now.getTime() + MAX_CLOCK_SKEW_MS) return null;
    lastReviewedUtc = rec.lastReviewedUtc;
  }

  return { box, dueDay: rec.dueDay, lastReviewedUtc, reviews };
}

/**
 * Compute due-ness from UTC timestamp using the user's CURRENT local calendar day
 * so UK (UTC+0) -> Maldives (UTC+5) timezone changes never drift due dates.
 */
export function isCardDue(record, now = new Date()) {
  if (!record || !record.dueDay) return true;
  const todayKey = getLocalDayKey(now);
  return record.dueDay <= todayKey;
}

/**
 * Advance a review session queue after grading:
 * - 'good' / 'easy': remove card from the current session queue so the next card appears.
 * - 'again': rotate card to the back of the session queue so it returns later in the session
 *   instead of trapping the user on queue[0].
 */
export function advanceReviewSessionQueue(queueIds, cardId, grade) {
  const remaining = queueIds.filter((id) => id !== cardId);
  if (grade === 'again') {
    remaining.push(cardId);
  }
  return remaining;
}

export function createEmptyState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    theme: 'system',
    lastBackupUtc: null,
    bannerDismissed: false,
    cards: {}
  };
}

export function loadState(storage = globalThis.localStorage, now = new Date()) {
  try {
    if (!storage) return createEmptyState();
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== SCHEMA_VERSION) {
      return createEmptyState();
    }
    const theme = ['light', 'dark', 'system'].includes(parsed.theme) ? parsed.theme : 'system';
    const cleanCards = {};
    if (parsed.cards && typeof parsed.cards === 'object' && !Array.isArray(parsed.cards)) {
      for (const [id, rec] of Object.entries(parsed.cards)) {
        const clean = sanitizeCardRecord(rec, now);
        if (clean) cleanCards[id] = clean;
      }
    }
    return {
      schemaVersion: SCHEMA_VERSION,
      theme,
      lastBackupUtc: typeof parsed.lastBackupUtc === 'string' ? parsed.lastBackupUtc : null,
      bannerDismissed: Boolean(parsed.bannerDismissed),
      cards: cleanCards
    };
  } catch {
    return createEmptyState();
  }
}

export function saveState(state, storage = globalThis.localStorage) {
  try {
    if (!storage) return { ok: false, error: 'Storage unavailable' };
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.name || 'QuotaExceededError' };
  }
}

/**
 * Grade a card in 3-box Leitner:
 * grade: 'again' -> Box 1 (Today), 'good' -> Box 2 (+2d), 'easy' -> Box 3 (+5d)
 */
export function gradeCard(state, cardId, grade, now = new Date()) {
  const prev = state.cards[cardId] || { box: 1, reviews: 0 };
  let nextBox = 1;
  if (grade === 'good') nextBox = 2;
  if (grade === 'easy') nextBox = 3;

  const todayKey = getLocalDayKey(now);
  const dueDay = addDaysToLocalDayKey(todayKey, LEITNER_INTERVAL_DAYS[nextBox]);

  const updated = {
    ...state,
    cards: {
      ...state.cards,
      [cardId]: {
        box: nextBox,
        dueDay,
        lastReviewedUtc: now.toISOString(),
        reviews: (prev.reviews || 0) + 1
      }
    }
  };
  return updated;
}

/**
 * Strict schema validation + merge-by-ID for JSON backup imports.
 * Rejects unknown card IDs, malformed types, impossible future dates, or oversized payloads.
 */
export function validateAndMergeImport(currentState, rawText, knownCardIds, now = new Date()) {
  if (typeof rawText !== 'string' || rawText.length > 200_000) {
    return { ok: false, error: 'Backup file is empty or exceeds 200 KB limit.' };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax.' };
  }
  if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== SCHEMA_VERSION) {
    return { ok: false, error: `Unsupported backup schemaVersion (expected ${SCHEMA_VERSION}).` };
  }
  if (!parsed.cards || typeof parsed.cards !== 'object' || Array.isArray(parsed.cards)) {
    return { ok: false, error: 'Backup is missing a valid cards object.' };
  }

  const knownSet = knownCardIds instanceof Set ? knownCardIds : new Set(knownCardIds);
  const mergedCards = { ...currentState.cards };
  let importedCount = 0;
  let skippedCount = 0;

  for (const [id, rec] of Object.entries(parsed.cards)) {
    if (!knownSet.has(id)) {
      skippedCount += 1;
      continue;
    }
    const clean = sanitizeCardRecord(rec, now);
    if (!clean) {
      skippedCount += 1;
      continue;
    }

    const existing = mergedCards[id];
    // Keep whichever review record is more recent
    if (!existing || !existing.lastReviewedUtc || (clean.lastReviewedUtc && clean.lastReviewedUtc > existing.lastReviewedUtc)) {
      mergedCards[id] = clean;
      importedCount += 1;
    } else {
      skippedCount += 1;
    }
  }

  return {
    ok: true,
    importedCount,
    skippedCount,
    state: {
      ...currentState,
      cards: mergedCards
    }
  };
}

export async function requestPersistentStorage() {
  try {
    if (navigator?.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported browsers
  }
  return false;
}

export function daysUntilExam(examDateIso = '2027-01-14', now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const [y, m, d] = examDateIso.split('-').map(Number);
  const exam = new Date(y, m - 1, d);
  return Math.max(0, Math.round((exam - today) / 86_400_000));
}
