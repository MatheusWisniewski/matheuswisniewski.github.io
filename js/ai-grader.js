/**
 * Optional BYOK Gemini Vision Handwriting Grader
 * - Stores user's Gemini API key ONLY in localStorage on their own iPad
 * - Sends key via x-goog-api-key header (never in URL query string)
 * - 30s AbortController timeout, markdown fence stripping, structured error codes
 */

import { normalizeAnnotationCalls } from './pencil-overlay.js';

const API_KEY_STORAGE = 'elec0137.geminiKey.v1';
const FALLBACK_API_KEY_STORAGE = 'elec0137.geminiFallbackKey.v1';
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const WORKER_PROXY_ORIGIN = 'https://study.matheuswisniewski.com';

export function getGeminiApiBase() {
  if (typeof window !== 'undefined' && window.location) {
    if (window.location.origin === WORKER_PROXY_ORIGIN) {
      return '/api/gemini';
    }
    if (window.location.origin === 'https://matheuswisniewski.github.io') {
      return `${WORKER_PROXY_ORIGIN}/api/gemini`;
    }
  }
  return GEMINI_API_BASE;
}
// Current free-tier multimodal models (Dec 2026); strongest handwriting vision first, auto-fallback on 404/429
export const GEMINI_MODELS = [
  'gemini-helium',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen'
];
const REQUEST_TIMEOUT_MS = 60_000;

const OVERLAY_TOOL_NAMES = new Set(['draw_shape', 'draw_line', 'add_text', 'add_mark']);

export const HANDWRITING_TOOLS = [
  {
    name: 'draw_shape',
    description: 'Draw a rectangle, circle, ellipse, or highlight wash on the student scratchpad overlay using normalized 0..1000 image coordinates (x=0 left to 1000 right, y=0 top to 1000 bottom). Use dashed=true with tone="hint" to frame open whitespace where the student should write the next step.',
    parameters: {
      type: 'OBJECT',
      properties: {
        shape: { type: 'STRING', enum: ['rect', 'circle', 'ellipse', 'highlight'] },
        x: { type: 'NUMBER', description: 'Left edge (0..1000)' },
        y: { type: 'NUMBER', description: 'Top edge (0..1000)' },
        width: { type: 'NUMBER', description: 'Width (20..1000)' },
        height: { type: 'NUMBER', description: 'Height (20..1000)' },
        tone: { type: 'STRING', enum: ['correct', 'error', 'hint', 'neutral'] },
        dashed: { type: 'BOOLEAN', description: 'Use dashed outline for suggested next-step areas or missing diagram blocks' },
        label: { type: 'STRING', description: 'Optional short tag pinned to the shape (<= 40 chars)' }
      },
      required: ['shape', 'x', 'y', 'width', 'height', 'tone']
    }
  },
  {
    name: 'draw_line',
    description: 'Draw an arrow, line, dashed guide, underline, or strikethrough between two normalized (0..1000) points on the scratchpad overlay.',
    parameters: {
      type: 'OBJECT',
      properties: {
        style: { type: 'STRING', enum: ['arrow', 'line', 'dashed_arrow', 'dashed_line', 'underline', 'strikethrough'] },
        x1: { type: 'NUMBER', description: 'Start x (0..1000)' },
        y1: { type: 'NUMBER', description: 'Start y (0..1000)' },
        x2: { type: 'NUMBER', description: 'End x (0..1000)' },
        y2: { type: 'NUMBER', description: 'End y (0..1000)' },
        tone: { type: 'STRING', enum: ['correct', 'error', 'hint', 'neutral'] },
        label: { type: 'STRING', description: 'Optional short midpoint label (<= 40 chars)' }
      },
      required: ['style', 'x1', 'y1', 'x2', 'y2', 'tone']
    }
  },
  {
    name: 'add_text',
    description: 'Place a crisp text callout, formula correction, or next-step coaching note at normalized (x, y) in 0..1000 on the scratchpad overlay.',
    parameters: {
      type: 'OBJECT',
      properties: {
        x: { type: 'NUMBER', description: 'Left anchor x (0..1000)' },
        y: { type: 'NUMBER', description: 'Top anchor y (0..1000)' },
        text: { type: 'STRING', description: 'Concise annotation text (<= 90 chars)' },
        tone: { type: 'STRING', enum: ['correct', 'error', 'hint', 'neutral'] },
        kind: { type: 'STRING', enum: ['callout', 'formula', 'next_step'] }
      },
      required: ['x', 'y', 'text', 'tone']
    }
  },
  {
    name: 'add_mark',
    description: 'Place a compact teacher mark (check, cross, question, or star) next to a specific handwritten equation or diagram element at normalized (x, y) in 0..1000.',
    parameters: {
      type: 'OBJECT',
      properties: {
        x: { type: 'NUMBER', description: 'Center x (0..1000)' },
        y: { type: 'NUMBER', description: 'Center y (0..1000)' },
        mark: { type: 'STRING', enum: ['check', 'cross', 'question', 'star'] },
        tone: { type: 'STRING', enum: ['correct', 'error', 'hint', 'neutral'] },
        label: { type: 'STRING', description: 'Optional tiny tag next to the mark (e.g. "+2m")' }
      },
      required: ['x', 'y', 'mark', 'tone']
    }
  },
  {
    name: 'submit_assessment',
    description: 'Submit the structured grade, progress recognition (including partial/unfinished attempts), step-by-step feedback, and concrete next steps for the student.',
    parameters: {
      type: 'OBJECT',
      properties: {
        status: {
          type: 'STRING',
          enum: ['complete', 'in_progress', 'early_start', 'unreadable'],
          description: 'Whether the student finished the task or is still mid-way through'
        },
        verdict: { type: 'STRING', enum: ['correct', 'partial', 'incorrect', 'unreadable'] },
        estimatedMarks: { type: 'NUMBER' },
        maxMarks: { type: 'NUMBER' },
        completedWork: {
          type: 'STRING',
          description: '1-2 concise sentences identifying what the student has written or drawn so far (even if incomplete)'
        },
        stepFeedback: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              step: { type: 'STRING' },
              status: { type: 'STRING', enum: ['ok', 'issue', 'missing', 'next'] },
              note: { type: 'STRING' }
            },
            required: ['step', 'status', 'note']
          }
        },
        nextSteps: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: '1-3 concrete, actionable next steps guiding what the student should write, fix, or compute next'
        },
        nextTip: { type: 'STRING', description: 'One short exam technique tip' }
      },
      required: ['status', 'verdict', 'estimatedMarks', 'maxMarks', 'completedWork', 'stepFeedback', 'nextSteps']
    }
  }
];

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

export function getSavedFallbackGeminiKey() {
  try {
    return (localStorage.getItem(FALLBACK_API_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function setSavedFallbackGeminiKey(key) {
  try {
    const clean = String(key || '').trim();
    if (!clean) localStorage.removeItem(FALLBACK_API_KEY_STORAGE);
    else localStorage.setItem(FALLBACK_API_KEY_STORAGE, clean);
    return true;
  } catch {
    return false;
  }
}

export function getConfiguredGeminiKeys() {
  const primary = getSavedGeminiKey();
  const fallback = getSavedFallbackGeminiKey();
  const keys = [];
  if (primary) keys.push({ key: primary, isFallback: false });
  if (fallback && fallback !== primary) keys.push({ key: fallback, isFallback: true });
  return keys;
}

export function hasAnySavedGeminiKey() {
  return getConfiguredGeminiKeys().length > 0;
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

/**
 * Extract all Gemini functionCall objects from a generateContent response payload.
 */
export function extractGeminiFunctionCalls(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return [];
  return parts
    .filter((p) => p && !p.thought && p.functionCall && typeof p.functionCall.name === 'string')
    .map((p) => ({
      name: p.functionCall.name,
      args: p.functionCall.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {}
    }));
}

function sanitizeAssessmentPayload(raw, question, annotations, imageWidth, imageHeight) {
  const cleanSteps = Array.isArray(raw?.stepFeedback)
    ? raw.stepFeedback
        .filter((item) => item && typeof item === 'object')
        .slice(0, 8)
        .map((item) => ({
          step: String(item.step ?? 'Step'),
          status: ['ok', 'issue', 'missing', 'next'].includes(item.status) ? item.status : 'issue',
          note: String(item.note ?? '')
        }))
    : [];

  const cleanNextSteps = Array.isArray(raw?.nextSteps)
    ? raw.nextSteps.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 4)
    : [];

  const completedWork = String(raw?.completedWork || raw?.transcribedSummary || 'Handwriting inspected.').trim();
  const status = ['complete', 'in_progress', 'early_start', 'unreadable'].includes(raw?.status)
    ? raw.status
    : (raw?.verdict === 'unreadable' ? 'unreadable' : cleanSteps.some((s) => s.status === 'missing' || s.status === 'next') ? 'in_progress' : 'complete');

  return {
    status,
    verdict: ['correct', 'partial', 'incorrect', 'unreadable'].includes(raw?.verdict) ? raw.verdict : 'partial',
    estimatedMarks: Number.isFinite(Number(raw?.estimatedMarks))
      ? Math.max(0, Math.min(question.marks, Number(raw.estimatedMarks)))
      : 0,
    maxMarks: question.marks,
    completedWork,
    transcribedSummary: completedWork,
    stepFeedback: cleanSteps,
    nextSteps: cleanNextSteps,
    nextTip: String(raw?.nextTip || '').trim(),
    overlay: {
      sourceWidth: Math.max(1, Number(imageWidth) || 720),
      sourceHeight: Math.max(1, Number(imageHeight) || 460),
      annotations
    }
  };
}

export function describeOverlayToolCall(call) {
  if (!call || typeof call.name !== 'string') return 'Updating overlay';
  const args = call.args || {};
  if (call.name === 'add_mark') {
    const sym = args.mark === 'check' ? 'check mark' : args.mark === 'cross' ? 'cross mark' : args.mark === 'star' ? 'star' : 'question mark';
    return args.label ? `Placed ${sym} (${args.label})` : `Placed ${sym}`;
  }
  if (call.name === 'draw_shape') {
    const kind = args.dashed ? 'next-step frame' : args.shape === 'highlight' ? 'highlight' : args.shape || 'shape';
    return args.label ? `Drew ${kind}: ${args.label}` : `Drew ${kind}`;
  }
  if (call.name === 'draw_line') {
    const style = String(args.style || 'line').replace(/_/g, ' ');
    return args.label ? `Drew ${style}: ${args.label}` : `Drew ${style}`;
  }
  if (call.name === 'add_text') {
    const snippet = String(args.text || '').trim().slice(0, 44);
    return snippet ? `Added note: "${snippet}"` : 'Added annotation note';
  }
  if (call.name === 'submit_assessment') {
    return 'Finalizing grade and next steps';
  }
  return `Running ${call.name}`;
}

function parseDataUrlImage(dataUrl) {
  const raw = String(dataUrl || '');
  const match = raw.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
  if (match) return { mimeType: match[1], base64: match[2] };
  const stripped = raw.replace(/^data:image\/png;base64,/, '');
  return { mimeType: 'image/png', base64: stripped };
}

function isRetryableNetworkError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return (
    err?.name === 'TypeError' ||
    msg.includes('load failed') ||
    msg.includes('failed to fetch') ||
    msg.includes('network')
  );
}

async function readGeminiAssessmentResponse(res, {
  model,
  imageWidth,
  imageHeight,
  question,
  armTimeout,
  onProgress
}) {
  const modelParts = [];
  const allCalls = [];
  const drawCalls = [];
  let assessmentCall = null;
  let thoughtText = '';
  let plainText = '';

  const ingestPayload = (payload) => {
    const parts = payload?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return;
    for (const part of parts) {
      if (!part || typeof part !== 'object') continue;
      modelParts.push(part);

      if (part.thought && typeof part.text === 'string' && part.text) {
        thoughtText += part.text;
        onProgress?.({
          phase: 'thinking',
          model,
          thoughtText,
          delta: part.text
        });
        continue;
      }

      if (!part.thought && part.functionCall && typeof part.functionCall.name === 'string') {
        const call = {
          name: part.functionCall.name,
          args: part.functionCall.args && typeof part.functionCall.args === 'object' ? part.functionCall.args : {}
        };
        allCalls.push(call);
        if (OVERLAY_TOOL_NAMES.has(call.name)) {
          drawCalls.push(call);
          const annotations = normalizeAnnotationCalls(drawCalls);
          onProgress?.({
            phase: 'tool',
            model,
            toolCall: call,
            label: describeOverlayToolCall(call),
            annotations,
            overlay: {
              sourceWidth: Math.max(1, Number(imageWidth) || 720),
              sourceHeight: Math.max(1, Number(imageHeight) || 460),
              annotations
            }
          });
        } else if (call.name === 'submit_assessment') {
          assessmentCall = call;
          const annotations = normalizeAnnotationCalls(drawCalls);
          onProgress?.({
            phase: 'assessment',
            model,
            toolCall: call,
            label: describeOverlayToolCall(call),
            annotations,
            assessment: sanitizeAssessmentPayload(call.args, question, annotations, imageWidth, imageHeight)
          });
        }
        continue;
      }

      if (!part.thought && typeof part.text === 'string' && part.text) {
        plainText += part.text;
      }
    }
  };

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      armTimeout?.();
      buffer += decoder.decode(value, { stream: true });
      const { payloads, remainder } = consumeSseBuffer(buffer, false);
      buffer = remainder;
      for (const payload of payloads) {
        ingestPayload(payload);
      }
    }
    buffer += decoder.decode();
    const { payloads } = consumeSseBuffer(buffer, true);
    for (const payload of payloads) {
      ingestPayload(payload);
    }
  } else {
    const data = await res.json();
    ingestPayload(data);
  }

  return { modelParts, allCalls, drawCalls, assessmentCall, thoughtText, plainText };
}

export async function assessHandwritingWithGemini({
  pngDataUrl,
  imageWidth = 720,
  imageHeight = 460,
  question,
  userTypedAnswers = {},
  onProgress = null,
  signal = null
}) {
  const configuredKeys = getConfiguredGeminiKeys();
  if (configuredKeys.length === 0) {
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

  const { mimeType, base64: base64Img } = parseDataUrlImage(pngDataUrl);
  if (!base64Img) {
    return { ok: false, code: 'EMPTY', error: 'Write or sketch on the scratchpad first before assessing handwriting.' };
  }

  const promptText = [
    'You are an encouraging, precise UCL ELEC0137 (Cloud, Data Centres & Edge Computing) examiner reviewing a student\'s handwritten iPad Apple Pencil scratchpad.',
    `Scratchpad image dimensions: ${Math.round(imageWidth)}x${Math.round(imageHeight)} px. All overlay tool coordinates use normalized 0..1000 space (x=0 left to 1000 right; y=0 top to 1000 bottom).`,
    `Question (${question.marks} marks): ${question.prompt}`,
    `Expected checkpoints: ${question.checkpoints.map((c) => `${c.label} = ${c.formatExpected} (${c.marks}m)`).join('; ')}`,
    `Ground-truth worked steps:\n${question.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
    `Marking rubric:\n${question.rubric.map((r) => `- ${r}`).join('\n')}`,
    Object.keys(userTypedAnswers).length
      ? `Student also entered in Scribble boxes: ${JSON.stringify(userTypedAnswers)}`
      : '',
    'IMPORTANT INSTRUCTIONS:',
    '1. The student may have ONLY PARTIALLY completed the task (or just started a diagram or first equation). Clearly identify what they have already done well, estimate marks earned so far, and guide the concrete next steps.',
    '2. Call the visual overlay tools (`add_mark`, `draw_shape`, `draw_line`, `add_text`) to annotate directly on top of their scratchpad (aim for 3 to 10 clean, well-placed annotations, never cluttered):',
    '   - Place green `add_mark` (check) or `draw_line` (underline, tone="correct") on right equations or diagram elements.',
    '   - Circle or strike mistakes in tone="error" and draw an `arrow` to a short `add_text` (kind="formula" or "callout") showing the fix nearby.',
    '   - If unfinished, draw a dashed `draw_shape` (tone="hint", dashed=true) or `dashed_arrow` in open whitespace with an `add_text` (kind="next_step", tone="hint") showing what to compute or draw next.',
    '3. ALWAYS call `submit_assessment` in the same response with the full progress assessment, step feedback, and nextSteps.'
  ].filter(Boolean).join('\n\n');

  const initialContents = [
    {
      role: 'user',
      parts: [
        { text: promptText },
        { inlineData: { mimeType, data: base64Img } }
      ]
    }
  ];

  // Note: sampling parameters like temperature are deprecated on Gemini 3.x/Helium models;
  // omit responseMimeType when using Gemini function calling tools.
  const body = {
    contents: initialContents,
    tools: [{ functionDeclarations: HANDWRITING_TOOLS }],
    toolConfig: {
      functionCallingConfig: {
        mode: 'ANY'
      }
    },
    generationConfig: {
      thinkingConfig: {
        thinkingLevel: 'LOW',
        includeThoughts: true
      }
    }
  };

  let res = null;
  let lastErrText = '';
  let lastStatus = 0;
  let usedModel = GEMINI_MODELS[0];
  let activeKey = configuredKeys[0].key;
  let usedFallbackKey = configuredKeys[0].isFallback;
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

  keyLoop: for (let kIdx = 0; kIdx < configuredKeys.length; kIdx++) {
    const keyEntry = configuredKeys[kIdx];
    activeKey = keyEntry.key;
    usedFallbackKey = keyEntry.isFallback;
    const hasNextKey = kIdx < configuredKeys.length - 1;

    if (kIdx > 0) {
      onProgress?.({
        phase: 'fallback',
        model: GEMINI_MODELS[0],
        message: 'Primary key limit reached — switching to Free-Tier fallback key…'
      });
    }

    for (let i = 0; i < GEMINI_MODELS.length; i++) {
      const model = GEMINI_MODELS[i];
      usedModel = model;
      const endpoint = `${getGeminiApiBase()}/${model}:streamGenerateContent?alt=sse`;
      onProgress?.({ phase: 'connecting', model, message: `Connecting to ${model}…` });

      // Retry once on transient mobile/Safari network drops (e.g. "Load failed")
      let networkErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        activeController = new AbortController();
        timedOut = false;
        unlinkSignal = linkExternalSignal(activeController);
        armTimeout(activeController);
        try {
          res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': activeKey
            },
            body: JSON.stringify(body),
            signal: activeController.signal
          });
          networkErr = null;
          break;
        } catch (err) {
          clearTimeout(timeoutId);
          unlinkSignal();
          networkErr = err;
          if (err?.name === 'AbortError') {
            if (signal?.aborted && !timedOut) {
              return { ok: false, code: 'ABORTED', error: 'AI review cancelled.' };
            }
            return {
              ok: false,
              code: 'TIMEOUT',
              error: `Gemini (${model}) took over 60s to respond. Retry in a moment or use the offline Scribble check.`
            };
          }
          if (attempt === 0 && isRetryableNetworkError(err)) {
            onProgress?.({ phase: 'retry', model, message: 'Connection hiccup — retrying…' });
            await new Promise((r) => setTimeout(r, 600));
            continue;
          }
          break;
        }
      }

      if (networkErr) {
        return {
          ok: false,
          code: 'NETWORK',
          error: `Could not reach Gemini API (${networkErr?.message || 'network error'}). On mobile 5G, keep the screen active and retry, or use offline Scribble grading.`
        };
      }

      if (res.ok) break keyLoop;

      clearTimeout(timeoutId);
      unlinkSignal();
      lastStatus = res.status;
      lastErrText = await res.text().catch(() => '');

      // Spend cap / billing depleted (402, 403, 429): jump straight to fallback key if configured
      if (hasNextKey && (res.status === 402 || res.status === 403 || res.status === 429)) {
        continue keyLoop;
      }

      const hasMoreModels = i < GEMINI_MODELS.length - 1;
      // Automatically try the next model if this one is unavailable (404), rate-limited (429), or overloaded (503)
      if (hasMoreModels && (res.status === 404 || res.status === 429 || res.status === 503)) {
        onProgress?.({ phase: 'fallback', model: GEMINI_MODELS[i + 1], message: `Switching to ${GEMINI_MODELS[i + 1]}…` });
        continue;
      }
      break keyLoop;
    }
  }

  if (!res || !res.ok) {
    if (lastStatus === 401 || lastStatus === 403) {
      return {
        ok: false,
        code: `HTTP_${lastStatus}`,
        error: 'Gemini API rejected your key (HTTP 401/403). Verify the key in "AI Key" and ensure Gemini API is enabled.'
      };
    }
    if (lastStatus === 402) {
      return {
        ok: false,
        code: 'HTTP_402',
        error: 'Paid Gemini credit balance depleted (HTTP 402). Add a Free-Tier fallback key in "AI Key" or top up credits.'
      };
    }
    if (lastStatus === 429) {
      return {
        ok: false,
        code: 'HTTP_429',
        error: 'Gemini API rate limit or spend cap reached (HTTP 429). Wait a minute and retry, or add a Free-Tier fallback key.'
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

  let turn1;
  try {
    turn1 = await readGeminiAssessmentResponse(res, {
      model: usedModel,
      imageWidth,
      imageHeight,
      question,
      armTimeout: () => armTimeout(activeController),
      onProgress
    });
  } catch (err) {
    clearTimeout(timeoutId);
    unlinkSignal();
    if (err?.name === 'AbortError') {
      if (signal?.aborted && !timedOut) {
        return { ok: false, code: 'ABORTED', error: 'AI review cancelled.' };
      }
      return {
        ok: false,
        code: 'TIMEOUT',
        error: `Gemini (${usedModel}) stalled while streaming. Retry or use offline Scribble check.`
      };
    }
    return {
      ok: false,
      code: 'STREAM',
      error: `Stream interrupted (${err?.message || 'network error'}). Try again or verify against the step-by-step worked solution below.`
    };
  }
  clearTimeout(timeoutId);
  unlinkSignal();

  const drawCalls = turn1.drawCalls;
  let assessmentCall = turn1.assessmentCall;

  // If the model emitted only drawing tool calls on turn 1, run a quick streamed turn 2 to collect submit_assessment
  if (!assessmentCall && drawCalls.length > 0 && turn1.modelParts.length > 0) {
    onProgress?.({ phase: 'summarizing', model: usedModel, message: 'Writing final feedback and marks…' });
    const followUpBody = {
      contents: [
        ...initialContents,
        { role: 'model', parts: turn1.modelParts },
        {
          role: 'user',
          parts: drawCalls.map((c) => ({
            functionResponse: {
              name: c.name,
              response: { ok: true, drawn: true }
            }
          }))
        }
      ],
      tools: [{ functionDeclarations: HANDWRITING_TOOLS }],
      toolConfig: {
        functionCallingConfig: {
          mode: 'ANY',
          allowedFunctionNames: ['submit_assessment']
        }
      },
      generationConfig: {
        thinkingConfig: {
          thinkingLevel: 'LOW',
          includeThoughts: true
        }
      }
    };

    const controller2 = new AbortController();
    const unlink2 = linkExternalSignal(controller2);
    armTimeout(controller2);
    try {
      const res2 = await fetch(`${getGeminiApiBase()}/${usedModel}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': activeKey
        },
        body: JSON.stringify(followUpBody),
        signal: controller2.signal
      });
      if (res2.ok) {
        const turn2 = await readGeminiAssessmentResponse(res2, {
          model: usedModel,
          imageWidth,
          imageHeight,
          question,
          armTimeout: () => armTimeout(controller2),
          onProgress
        });
        assessmentCall = turn2.assessmentCall || null;
      }
    } catch {
      /* turn 1 annotations still usable */
    } finally {
      clearTimeout(timeoutId);
      unlink2();
    }
  }

  const annotations = normalizeAnnotationCalls(drawCalls);
  let parsedAssessment = assessmentCall ? assessmentCall.args : null;

  // Graceful fallback: if a model returned plain JSON text instead of function calls
  if (!parsedAssessment && turn1.plainText) {
    try {
      const rawText = stripJsonFences(turn1.plainText);
      if (rawText) parsedAssessment = JSON.parse(rawText);
    } catch {
      /* handled below */
    }
  }

  if (!parsedAssessment && annotations.length === 0) {
    return {
      ok: false,
      code: 'PARSE',
      error: 'Gemini returned an unreadable response format. Try again or verify against the step-by-step worked solution below.'
    };
  }

  return {
    ok: true,
    model: usedModel,
    usedFallbackKey,
    result: sanitizeAssessmentPayload(
      parsedAssessment || {
        status: 'in_progress',
        verdict: 'partial',
        estimatedMarks: 0,
        maxMarks: question.marks,
        completedWork: 'Annotated your scratchpad directly — review the overlay marks and continue to the next step.',
        stepFeedback: [],
        nextSteps: []
      },
      question,
      annotations,
      imageWidth,
      imageHeight
    )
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
  const configuredKeys = getConfiguredGeminiKeys();
  if (configuredKeys.length === 0) {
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
  let usedFallbackKey = configuredKeys[0].isFallback;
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

  tutorKeyLoop: for (let kIdx = 0; kIdx < configuredKeys.length; kIdx++) {
    const keyEntry = configuredKeys[kIdx];
    usedFallbackKey = keyEntry.isFallback;
    const hasNextKey = kIdx < configuredKeys.length - 1;

    for (let i = 0; i < GEMINI_MODELS.length; i++) {
      const model = GEMINI_MODELS[i];
      usedModel = model;
      const endpoint = `${getGeminiApiBase()}/${model}:streamGenerateContent?alt=sse`;
      activeController = new AbortController();
      timedOut = false;
      unlinkSignal = linkExternalSignal(activeController);
      armTimeout(activeController);

      try {
        res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': keyEntry.key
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

      if (res.ok) break tutorKeyLoop;

      clearTimeout(timeoutId);
      unlinkSignal();
      lastStatus = res.status;
      lastErrText = await res.text().catch(() => '');

      if (hasNextKey && (res.status === 402 || res.status === 403 || res.status === 429)) {
        continue tutorKeyLoop;
      }

      const hasMoreModels = i < GEMINI_MODELS.length - 1;
      if (hasMoreModels && (res.status === 404 || res.status === 429 || res.status === 503)) {
        continue;
      }
      break tutorKeyLoop;
    }
  }

  if (!res || !res.ok) {
    if (lastStatus === 401 || lastStatus === 403) {
      return {
        ok: false,
        code: `HTTP_${lastStatus}`,
        error: 'Gemini API rejected your key (HTTP 401/403). Check your API key in the drawer header.'
      };
    }
    if (lastStatus === 402) {
      return {
        ok: false,
        code: 'HTTP_402',
        error: 'Paid Gemini credit balance depleted (HTTP 402). Add a Free-Tier fallback key or top up credits.'
      };
    }
    if (lastStatus === 429) {
      return {
        ok: false,
        code: 'HTTP_429',
        error: 'Gemini API rate limit or spend cap reached (HTTP 429). Wait a moment or add a Free-Tier fallback key.'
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
    return { ok: true, model: usedModel, usedFallbackKey, text: finalReply };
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
    return { ok: true, model: usedModel, usedFallbackKey, text: replyText };
  } catch {
    clearTimeout(timeoutId);
    unlinkSignal();
    return { ok: false, code: 'PARSE', error: 'Could not read Gemini response.' };
  }
}
