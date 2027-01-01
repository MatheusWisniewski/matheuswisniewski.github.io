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

/**
 * Extract plain reply text from a generateContent payload,
 * skipping any internal thinking parts (`part.thought === true`).
 */
export function extractGeminiPlainText(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) return '';
  const visibleParts = parts.filter((p) => typeof p?.text === 'string' && !p.thought);
  const chosen = visibleParts.length > 0 ? visibleParts : [parts[parts.length - 1]];
  return chosen
    .map((p) => String(p?.text || '').trim())
    .filter(Boolean)
    .join('\n\n')
    .trim();
}

/**
 * Build a compact, accurate context block for a flashcard so Gemini Helium
 * knows the exact prompt, answer, rubric, table, or worked steps.
 */
export function formatCardContext(card, variantData = null) {
  if (!card) return '';
  const lines = [
    `Course: UCL ELEC0137 (Cloud, Data Centres and Edge Computing)`,
    `Week: ${String(card.weekId || '').toUpperCase()}`,
    `Topic: ${String(card.tag || '').replace(/\s*·\s*/g, ': ')}`
  ];

  if (card.type === 'calc-variant' && variantData) {
    lines.push(`Question: ${variantData.prompt}`);
    if (Array.isArray(variantData.steps) && variantData.steps.length) {
      lines.push(`Worked Steps:\n${variantData.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`);
    }
  } else {
    lines.push(`Question: ${card.prompt || ''}`);
    if (card.type === 'qa' && card.answer) {
      lines.push(`Reference Answer: ${card.answer}`);
    } else if (card.type === 'blank-page' && Array.isArray(card.rubric)) {
      lines.push(`Marking Checklist:\n${card.rubric.map((r) => `- ${r}`).join('\n')}`);
    } else if (card.type === 'compare' && Array.isArray(card.headers) && Array.isArray(card.rows)) {
      const table = [
        card.headers.join(' | '),
        ...card.rows.map((row) => row.join(' | '))
      ].join('\n');
      lines.push(`Reference Comparison Table:\n${table}`);
    }
  }

  return lines.join('\n');
}

/**
 * Extract incremental visible text from a single streamGenerateContent SSE chunk,
 * preserving leading/trailing whitespace and skipping internal thinking parts.
 */
export function extractGeminiStreamDelta(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) return '';
  let out = '';
  for (const part of parts) {
    if (part && !part.thought && typeof part.text === 'string') {
      out += part.text;
    }
  }
  return out;
}

/**
 * Parse SSE `data:` payloads from a chunked text stream, returning parsed JSON objects
 * and any incomplete trailing line buffer.
 */
export function consumeSseBuffer(buffer, flush = false) {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const remainder = flush ? '' : lines.pop();
  const payloads = [];
  let dataLines = [];

  const flushEvent = () => {
    if (dataLines.length === 0) return;
    const raw = dataLines.join('\n').trim();
    dataLines = [];
    if (!raw || raw === '[DONE]') return;
    try {
      payloads.push(JSON.parse(raw));
    } catch {
      /* ignore malformed/partial non-JSON event */
    }
  };

  for (const line of lines) {
    if (line === '') {
      flushEvent();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (flush) {
    flushEvent();
  } else if (dataLines.length > 0) {
    // Event wasn't terminated by a blank line yet; keep its data lines in remainder
    const pending = dataLines.map((l) => `data: ${l}`).join('\n');
    return { payloads, remainder: remainder ? `${pending}\n${remainder}` : `${pending}\n` };
  }

  return { payloads, remainder };
}

/**
 * Multi-turn flashcard tutor chat powered by Gemini Helium (streaming SSE with automatic 404/429 fallback).
 */
export async function askGeminiTutor({ card, variantData = null, history = [], onChunk = null, signal = null }) {
  const apiKey = getSavedGeminiKey();
  if (!apiKey) {
    return {
      ok: false,
      code: 'NO_KEY',
      error: 'Add your Gemini API key above to chat with Gemini Helium.'
    };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      code: 'OFFLINE',
      error: 'You are offline. Connect to Wi-Fi to ask Gemini Helium questions.'
    };
  }

  const trimmedHistory = history
    .filter((m) => m && (m.role === 'user' || m.role === 'model') && String(m.text || '').trim())
    .slice(-12);

  if (trimmedHistory.length === 0) {
    return { ok: false, code: 'EMPTY', error: 'Type a question first.' };
  }

  const systemPrompt = [
    'You are a concise, clear UCL ELEC0137 (Cloud, Data Centres and Edge Computing) exam tutor helping a student review an atomic flashcard on their iPad.',
    'Stay grounded in the exact flashcard context below. Give intuitive, exam-ready explanations using clean Markdown (short paragraphs, bold key terms, bullet/numbered lists, compact tables, or code/formula blocks when helpful; avoid long walls of text).',
    'Never invent conflicting formulas; if asked for an example, show exact numbers and units.',
    '',
    'ACTIVE FLASHCARD CONTEXT:',
    formatCardContext(card, variantData)
  ].join('\n');

  const body = {
    systemInstruction: {
      parts: [{ text: systemPrompt }]
    },
    contents: trimmedHistory.map((m) => ({
      role: m.role,
      parts: [{ text: String(m.text).trim() }]
    })),
    generationConfig: {
      thinkingConfig: {
        thinkingLevel: 'LOW'
      }
    }
  };

  let res = null;
  let lastStatus = 0;
  let lastErrText = '';
  let usedModel = GEMINI_MODELS[0];
  let activeController = null;
  let timeoutId = null;
  let timedOut = false;

  const armTimeout = (controller) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
  };

  const linkExternalSignal = (controller) => {
    if (!signal) return () => {};
    if (signal.aborted) {
      controller.abort();
      return () => {};
    }
    const onAbort = () => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    return () => signal.removeEventListener('abort', onAbort);
  };

  let unlinkSignal = () => {};

  for (let i = 0; i < GEMINI_MODELS.length; i++) {
    const model = GEMINI_MODELS[i];
    usedModel = model;
    const endpoint = `${GEMINI_API_BASE}/${model}:streamGenerateContent?alt=sse`;
    activeController = new AbortController();
    timedOut = false;
    unlinkSignal = linkExternalSignal(activeController);
    armTimeout(activeController);

    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(body),
        signal: activeController.signal
      });
    } catch (err) {
      clearTimeout(timeoutId);
      unlinkSignal();
      if (err?.name === 'AbortError') {
        if (signal?.aborted && !timedOut) {
          return { ok: false, code: 'ABORTED', error: 'Response stopped.' };
        }
        return {
          ok: false,
          code: 'TIMEOUT',
          error: `Gemini (${model}) took over 60s to respond. Try again in a moment.`
        };
      }
      return {
        ok: false,
        code: 'NETWORK',
        error: `Could not reach Gemini API (${err?.message || 'network error'}).`
      };
    }

    if (res.ok) break;

    clearTimeout(timeoutId);
    unlinkSignal();
    lastStatus = res.status;
    lastErrText = await res.text().catch(() => '');
    const hasMoreModels = i < GEMINI_MODELS.length - 1;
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
        error: 'Gemini API rejected your key (HTTP 401/403). Check your API key in the drawer header.'
      };
    }
    if (lastStatus === 429) {
      return {
        ok: false,
        code: 'HTTP_429',
        error: 'Gemini API rate limit reached (HTTP 429). Wait a moment and retry.'
      };
    }
    return {
      ok: false,
      code: `HTTP_${lastStatus}`,
      error: `Gemini API (${usedModel}) returned HTTP ${lastStatus}. ${lastErrText.slice(0, 140)}`
    };
  }

  // Stream SSE chunks if ReadableStream is available
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullText = '';

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        armTimeout(activeController);
        buffer += decoder.decode(value, { stream: true });
        const { payloads, remainder } = consumeSseBuffer(buffer, false);
        buffer = remainder;
        for (const payload of payloads) {
          const delta = extractGeminiStreamDelta(payload);
          if (delta) {
            fullText += delta;
            onChunk?.(fullText, delta, usedModel);
          }
        }
      }
      buffer += decoder.decode();
      const { payloads } = consumeSseBuffer(buffer, true);
      for (const payload of payloads) {
        const delta = extractGeminiStreamDelta(payload);
        if (delta) {
          fullText += delta;
          onChunk?.(fullText, delta, usedModel);
        }
      }
    } catch (err) {
      clearTimeout(timeoutId);
      unlinkSignal();
      if (err?.name === 'AbortError') {
        if (signal?.aborted && !timedOut) {
          if (fullText.trim()) {
            return { ok: true, model: usedModel, text: fullText.trim(), aborted: true };
          }
          return { ok: false, code: 'ABORTED', error: 'Response stopped.' };
        }
        if (fullText.trim()) {
          return { ok: true, model: usedModel, text: fullText.trim(), aborted: true };
        }
        return {
          ok: false,
          code: 'TIMEOUT',
          error: `Gemini (${usedModel}) took over 60s to respond. Try again in a moment.`
        };
      }
      if (fullText.trim()) {
        return { ok: true, model: usedModel, text: fullText.trim(), aborted: true };
      }
      return {
        ok: false,
        code: 'STREAM',
        error: `Stream interrupted (${err?.message || 'network error'}).`
      };
    }

    clearTimeout(timeoutId);
    unlinkSignal();

    const finalReply = fullText.trim();
    if (!finalReply) {
      return { ok: false, code: 'EMPTY_REPLY', error: 'Gemini returned an empty response. Try asking again.' };
    }
    return { ok: true, model: usedModel, text: finalReply };
  }

  // Fallback for non-streaming responses or test mocks returning res.json()
  try {
    const data = await res.json();
    clearTimeout(timeoutId);
    unlinkSignal();
    const replyText = extractGeminiPlainText(data);
    if (!replyText) {
      return { ok: false, code: 'EMPTY_REPLY', error: 'Gemini returned an empty response. Try asking again.' };
    }
    onChunk?.(replyText, replyText, usedModel);
    return { ok: true, model: usedModel, text: replyText };
  } catch {
    clearTimeout(timeoutId);
    unlinkSignal();
    return { ok: false, code: 'PARSE', error: 'Could not read Gemini response.' };
  }
}
