/**
 * Optional BYOK Gemini Vision Handwriting Grader
 * - Stores user's Gemini API key ONLY in localStorage on their own iPad
 * - Sends key via x-goog-api-key header (never in URL query string)
 * - 30s AbortController timeout, markdown fence stripping, structured error codes
 */

const API_KEY_STORAGE = 'elec0137.geminiKey.v1';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
// Current free-tier multimodal models (Dec 2026); strongest handwriting vision first, auto-fallback on 404/429
export const GEMINI_MODELS = [
  'gemini-helium',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen'
];
const REQUEST_TIMEOUT_MS = 60_000;

export function getSavedGeminiKey() {
  try {
    return (localStorage.getItem(API_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function setSavedGeminiKey(key) {
  try {
    const clean = String(key || '').trim();
    if (!clean) localStorage.removeItem(API_KEY_STORAGE);
    else localStorage.setItem(API_KEY_STORAGE, clean);
    return true;
  } catch {
    return false;
  }
}

function stripJsonFences(text) {
  return String(text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

/**
 * Extract the JSON response text from a generateContent payload,
 * skipping any internal thinking parts (`part.thought === true`).
 */
export function extractGeminiJsonText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) return '';
  const answerPart = parts.find((p) => typeof p?.text === 'string' && !p.thought) || parts[parts.length - 1];
  return stripJsonFences(answerPart?.text || '');
}

export async function assessHandwritingWithGemini({ pngDataUrl, question, userTypedAnswers = {} }) {
  const apiKey = getSavedGeminiKey();
  if (!apiKey) {
    return {
      ok: false,
      code: 'NO_KEY',
      error: 'No Gemini API key saved on this device. Open "AI Key" to paste your key, or use the offline Scribble boxes.'
    };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      code: 'OFFLINE',
      error: 'You are offline. Use the on-device Scribble boxes and worked solution; AI handwriting check works when Wi-Fi is available.'
    };
  }

  const base64Png = String(pngDataUrl || '').replace(/^data:image\/png;base64,/, '');
  if (!base64Png) {
    return { ok: false, code: 'EMPTY', error: 'Write or sketch on the scratchpad first before assessing handwriting.' };
  }

  const promptText = [
    'You are a strict, encouraging UCL ELEC0137 (Cloud, Data Centres & Edge Computing) examiner grading a student\'s handwritten iPad scratchpad.',
    `Question (${question.marks} marks): ${question.prompt}`,
    `Expected checkpoints: ${question.checkpoints.map((c) => `${c.label} = ${c.formatExpected} (${c.marks}m)`).join('; ')}`,
    `Ground-truth worked steps:\n${question.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
    `Marking rubric:\n${question.rubric.map((r) => `- ${r}`).join('\n')}`,
    Object.keys(userTypedAnswers).length
      ? `Student also entered in Scribble boxes: ${JSON.stringify(userTypedAnswers)}`
      : '',
    'Inspect the attached handwritten scratchpad image carefully. Return ONLY valid JSON with this exact shape:',
    '{"verdict":"correct"|"partial"|"incorrect"|"unreadable","estimatedMarks":number,"maxMarks":number,"transcribedSummary":"short 1-2 sentence summary of what you read from the handwriting/diagram","stepFeedback":[{"step":"short step label","status":"ok"|"issue"|"missing","note":"concrete feedback"}],"nextTip":"one short exam tip"}'
  ].filter(Boolean).join('\n\n');

  // Note: sampling parameters like temperature are deprecated on Gemini 3.x/Helium models
  const body = {
    contents: [
      {
        parts: [
          { text: promptText },
          { inlineData: { mimeType: 'image/png', data: base64Png } }
        ]
      }
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      thinkingConfig: {
        thinkingLevel: 'LOW'
      }
    }
  };

  let res = null;
  let lastErrText = '';
  let lastStatus = 0;
  let usedModel = GEMINI_MODELS[0];

  for (let i = 0; i < GEMINI_MODELS.length; i++) {
    const model = GEMINI_MODELS[i];
    usedModel = model;
    const endpoint = `${GEMINI_API_BASE}/${model}:generateContent`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });
    } catch (err) {
      clearTimeout(timeoutId);
      if (err?.name === 'AbortError') {
        return {
          ok: false,
          code: 'TIMEOUT',
          error: `Gemini (${model}) took over 60s to respond. Retry in a moment or use the offline Scribble check.`
        };
      }
      return {
        ok: false,
        code: 'NETWORK',
        error: `Could not reach Gemini API (${err?.message || 'network error'}). Offline Scribble grading still works normally.`
      };
    }
    clearTimeout(timeoutId);

    if (res.ok) break;

    lastStatus = res.status;
    lastErrText = await res.text().catch(() => '');
    const hasMoreModels = i < GEMINI_MODELS.length - 1;
    // Automatically try the next free-tier model if this one is unavailable (404) or rate-limited (429)
    if (hasMoreModels && (res.status === 404 || res.status === 429)) {
      continue;
    }
    break;
  }

  if (!res || !res.ok) {
    if (lastStatus === 401 || lastStatus === 403) {
      return {
        ok: false,
        code: `HTTP_${lastStatus}`,
        error: 'Gemini API rejected your key (HTTP 401/403). Verify the key in "AI Key" and ensure Gemini API is enabled.'
      };
    }
    if (lastStatus === 429) {
      return {
        ok: false,
        code: 'HTTP_429',
        error: 'Gemini API rate limit reached (HTTP 429). Wait a minute and retry, or use offline Scribble grading.'
      };
    }
    if (lastStatus === 400) {
      return {
        ok: false,
        code: 'HTTP_400',
        error: `Gemini API rejected the request (HTTP 400 — check key format or image size). ${lastErrText.slice(0, 100)}`
      };
    }
    return {
      ok: false,
      code: `HTTP_${lastStatus}`,
      error: `Gemini API (${usedModel}) returned HTTP ${lastStatus}. ${lastErrText.slice(0, 140)}`
    };
  }

  let parsed;
  try {
    const data = await res.json();
    const rawText = extractGeminiJsonText(data);
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      code: 'PARSE',
      error: 'Gemini returned an unreadable response format. Try again or verify against the step-by-step worked solution below.'
    };
  }

  const cleanSteps = Array.isArray(parsed?.stepFeedback)
    ? parsed.stepFeedback
        .filter((item) => item && typeof item === 'object')
        .slice(0, 6)
        .map((item) => ({
          step: String(item.step ?? 'Step'),
          status: ['ok', 'issue', 'missing'].includes(item.status) ? item.status : 'issue',
          note: String(item.note ?? '')
        }))
    : [];

  return {
    ok: true,
    model: usedModel,
    result: {
      verdict: ['correct', 'partial', 'incorrect', 'unreadable'].includes(parsed?.verdict) ? parsed.verdict : 'partial',
      estimatedMarks: Number.isFinite(Number(parsed?.estimatedMarks))
        ? Math.max(0, Math.min(question.marks, Number(parsed.estimatedMarks)))
        : 0,
      maxMarks: question.marks,
      transcribedSummary: String(parsed?.transcribedSummary || 'Handwriting inspected.'),
      stepFeedback: cleanSteps,
      nextTip: String(parsed?.nextTip || '')
    }
  };
}
