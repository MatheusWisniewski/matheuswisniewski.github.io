/**
 * Safe localStorage persistence, 3-box Leitner scheduler (UTC-safe local-day),
 * schema-validated JSON Export/Import (merge-by-ID), and Maldives backup helpers.
 */

export const STORAGE_KEY = 'elec0137.study.v1';
export const SCHEMA_VERSION = 1;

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

/**
 * Compute due-ness from UTC timestamp using the user's CURRENT local calendar day
 * so UK (UTC+0) -> Maldives (UTC+5) timezone changes never drift due dates.
 */
export function isCardDue(record, now = new Date()) {
  if (!record || !record.dueDay) return true;
  const todayKey = getLocalDayKey(now);
  return record.dueDay <= todayKey;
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

export function loadState(storage = globalThis.localStorage) {
  try {
    if (!storage) return createEmptyState();
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== SCHEMA_VERSION) {
      return createEmptyState();
    }
    const theme = ['light', 'dark', 'system'].includes(parsed.theme) ? parsed.theme : 'system';
    return {
      schemaVersion: SCHEMA_VERSION,
      theme,
      lastBackupUtc: typeof parsed.lastBackupUtc === 'string' ? parsed.lastBackupUtc : null,
      bannerDismissed: Boolean(parsed.bannerDismissed),
      cards: parsed.cards && typeof parsed.cards === 'object' ? parsed.cards : {}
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
 * Rejects unknown card IDs, malformed types, or oversized payloads.
 */
export function validateAndMergeImport(currentState, rawText, knownCardIds) {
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
    if (!rec || typeof rec !== 'object') {
      skippedCount += 1;
      continue;
    }
    const box = Number(rec.box);
    const reviews = Number(rec.reviews ?? 0);
    const dueDay = typeof rec.dueDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rec.dueDay) ? rec.dueDay : null;
    const lastReviewedUtc =
      typeof rec.lastReviewedUtc === 'string' && !Number.isNaN(Date.parse(rec.lastReviewedUtc))
        ? rec.lastReviewedUtc
        : null;

    if (![1, 2, 3].includes(box) || !dueDay || !Number.isInteger(reviews) || reviews < 0 || reviews > 10000) {
      skippedCount += 1;
      continue;
    }

    const existing = mergedCards[id];
    // Keep whichever review record is more recent
    if (!existing || !existing.lastReviewedUtc || (lastReviewedUtc && lastReviewedUtc > existing.lastReviewedUtc)) {
      mergedCards[id] = { box, dueDay, lastReviewedUtc, reviews };
      importedCount += 1;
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
