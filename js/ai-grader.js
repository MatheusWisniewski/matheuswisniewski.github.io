/**
 * Optional BYOK Gemini Vision Handwriting Grader
 * - Stores user's Gemini API key ONLY in localStorage on their own iPad
 * - Never exported in study backups, never committed to GitHub
 * - Sends canvas PNG + exact question & ground-truth solution to gemini-2.5-flash
 *   to assess handwritten algebra steps and drawn diagrams against the UCL rubric.
 */

const API_KEY_STORAGE = 'elec0137.geminiKey.v1';
const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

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

export async function assessHandwritingWithGemini({ pngDataUrl, question, userTypedAnswers = {} }) {
  const apiKey = getSavedGeminiKey();
  if (!apiKey) {
    return {
      ok: false,
      code: 'NO_KEY',
      error: 'No Gemini API key saved on this device. Open "AI Key" above to paste your own key, or use the 100% offline Scribble answer boxes.'
    };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      code: 'OFFLINE',
      error: 'You are currently offline. Use the on-device Scribble answer boxes and worked solution — AI handwriting check works whenever Wi-Fi is available.'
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
      temperature: 0.1,
      responseMimeType: 'application/json'
    }
  };

  try {
    const res = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        code: `HTTP_${res.status}`,
        error: res.status === 400 || res.status === 403
          ? 'Gemini API rejected the key (check that your key is valid and has Gemini API enabled).'
          : `Gemini API returned HTTP ${res.status}. ${errText.slice(0, 120)}`
      };
    }
    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(rawText);
    return {
      ok: true,
      result: {
        verdict: ['correct', 'partial', 'incorrect', 'unreadable'].includes(parsed.verdict) ? parsed.verdict : 'partial',
        estimatedMarks: Number.isFinite(Number(parsed.estimatedMarks)) ? Math.max(0, Math.min(question.marks, Number(parsed.estimatedMarks))) : 0,
        maxMarks: question.marks,
        transcribedSummary: String(parsed.transcribedSummary || 'Handwriting inspected.'),
        stepFeedback: Array.isArray(parsed.stepFeedback) ? parsed.stepFeedback.slice(0, 6) : [],
        nextTip: String(parsed.nextTip || '')
      }
    };
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK',
      error: `Could not reach Gemini API (${err?.message || 'network error'}). Offline Scribble grading and worked solutions still work normally.`
    };
  }
}
