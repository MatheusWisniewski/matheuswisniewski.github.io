import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GEMINI_MODELS,
  extractGeminiJsonText,
  extractGeminiPlainText,
  extractGeminiStreamDelta,
  consumeSseBuffer,
  formatCardContext,
  assessHandwritingWithGemini,
  askGeminiTutor
} from '../js/ai-grader.js';

test('extractGeminiJsonText skips thinking parts and strips code fences', () => {
  const payload = {
    candidates: [
      {
        content: {
          parts: [
            { thought: true, text: 'Let me inspect the handwriting carefully...' },
            { text: '```json\n{"verdict":"correct","estimatedMarks":10}\n```' }
          ]
        }
      }
    ]
  };
  const extracted = extractGeminiJsonText(payload);
  assert.deepEqual(JSON.parse(extracted), { verdict: 'correct', estimatedMarks: 10 });
});

test('extractGeminiPlainText skips thinking parts and joins visible text', () => {
  const payload = {
    candidates: [
      {
        content: {
          parts: [
            { thought: true, text: 'Internal reasoning...' },
            { text: 'GRH is 40 bytes because it carries 128-bit IPv6-style GIDs.' }
          ]
        }
      }
    ]
  };
  assert.equal(extractGeminiPlainText(payload), 'GRH is 40 bytes because it carries 128-bit IPv6-style GIDs.');
});

test('formatCardContext includes full card prompt and reference answer/rubric', () => {
  const qaCtx = formatCardContext({
    weekId: 'w1',
    type: 'qa',
    tag: 'Packet Sizes · Q1',
    prompt: 'What is GRH size?',
    answer: '40 B for cross-subnet routing.'
  });
  assert.ok(qaCtx.includes('Week: W1'));
  assert.ok(qaCtx.includes('Question: What is GRH size?'));
  assert.ok(qaCtx.includes('Reference Answer: 40 B for cross-subnet routing.'));
});

test('askGeminiTutor sends card context in systemInstruction and falls back on 404', async () => {
  const store = new Map([['elec0137.geminiKey.v1', 'AIzaTutorKey']]);
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };

  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    if (calls.length === 1) {
      return { ok: false, status: 404, text: async () => '{"error":{"code":404}}' };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: 'thinking' },
                { text: 'GRH uses 128-bit source and destination GIDs (32 B) plus 8 B header fields = 40 B.' }
              ]
            }
          }
        ]
      })
    };
  };

  try {
    const res = await askGeminiTutor({
      card: {
        id: 'w1.fact.ib-grh.01',
        weekId: 'w1',
        type: 'qa',
        tag: 'Packet Sizes · Q1',
        prompt: 'What extra header is added for cross-subnet InfiniBand packets?',
        answer: 'GRH = 40 B.'
      },
      history: [{ role: 'user', text: 'Why is GRH 40 bytes?' }]
    });
    assert.equal(res.ok, true);
    assert.equal(res.model, GEMINI_MODELS[1]);
    assert.ok(calls[0].body.systemInstruction.parts[0].text.includes('GRH = 40 B.'));
    assert.equal(calls[0].body.generationConfig.thinkingConfig.thinkingLevel, 'LOW');
    assert.ok(res.text.includes('40 B'));
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
  }
});

test('assessHandwritingWithGemini falls back on 404 and omits deprecated temperature param', async () => {
  const store = new Map([['elec0137.geminiKey.v1', 'AIzaTestKey123']]);
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };

  const calledUrls = [];
  const sentBodies = [];
  globalThis.fetch = async (url, opts) => {
    calledUrls.push(url);
    sentBodies.push(JSON.parse(opts.body));
    if (calledUrls.length === 1) {
      return { ok: false, status: 404, text: async () => '{"error":{"code":404}}' };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                { thought: true, text: 'checking steps' },
                {
                  text: JSON.stringify({
                    verdict: 'correct',
                    estimatedMarks: 10,
                    maxMarks: 10,
                    transcribedSummary: 'Clear derivation.',
                    stepFeedback: [{ step: 'Goodput', status: 'ok', note: 'Matches rubric' }],
                    nextTip: 'Keep units explicit.'
                  })
                }
              ]
            }
          }
        ]
      })
    };
  };

  try {
    const res = await assessHandwritingWithGemini({
      pngDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      question: {
        marks: 10,
        prompt: 'Compute goodput.',
        checkpoints: [{ label: 'Goodput', formatExpected: '7.5 Gb/s', marks: 10 }],
        steps: ['Multiply by 8/10 and payload fraction.'],
        rubric: ['Correct 8b/10b factor']
      }
    });
    assert.equal(res.ok, true);
    assert.equal(res.model, GEMINI_MODELS[1]);
    assert.equal(calledUrls.length, 2);
    assert.ok(calledUrls[0].includes(`/${GEMINI_MODELS[0]}:generateContent`));
    assert.ok(calledUrls[1].includes(`/${GEMINI_MODELS[1]}:generateContent`));
    assert.equal('temperature' in sentBodies[0].generationConfig, false);
    assert.equal(sentBodies[0].generationConfig.thinkingConfig?.thinkingLevel, 'LOW');
    assert.equal(res.result.estimatedMarks, 10);
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
  }
});

test('extractGeminiStreamDelta skips thought parts and preserves whitespace', () => {
  const chunk = {
    candidates: [
      {
        content: {
          parts: [
            { thought: true, text: 'secret reasoning' },
            { text: ' **GRH**' },
            { text: ' = 40 B\n' }
          ]
        }
      }
    ]
  };
  assert.equal(extractGeminiStreamDelta(chunk), ' **GRH** = 40 B\n');
});

test('consumeSseBuffer handles split lines, CRLF, and [DONE]', () => {
  const part1 = 'data: {"candidates":[{"content":{"parts":[{"text":"Hel';
  const r1 = consumeSseBuffer(part1, false);
  assert.equal(r1.payloads.length, 0);

  const part2 = r1.remainder + 'lo "}]}}]}\r\n\r\ndata: {"candidates":[{"content":{"parts":[{"text":"world"}]}}]}\r\n\r\ndata: [DONE]\r\n\r\n';
  const r2 = consumeSseBuffer(part2, false);
  assert.equal(r2.payloads.length, 2);
  assert.equal(extractGeminiStreamDelta(r2.payloads[0]), 'Hello ');
  assert.equal(extractGeminiStreamDelta(r2.payloads[1]), 'world');
});

test('askGeminiTutor streams SSE chunks incrementally via onChunk', async () => {
  const store = new Map([['elec0137.geminiKey.v1', 'AIzaStreamKey']]);
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };

  const encoder = new TextEncoder();
  const sseChunks = [
    'data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"plan"}]}}]}\n\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"## Why 40 B\\n\\n"}]}}]}\n\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"- **GIDs**: 32 B\\n"}]}}]}\n\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"- **Fields**: 8 B"}]}}]}\n\n'
  ];

  let requestedUrl = '';
  globalThis.fetch = async (url) => {
    requestedUrl = url;
    const stream = new ReadableStream({
      start(controller) {
        for (const c of sseChunks) {
          controller.enqueue(encoder.encode(c));
        }
        controller.close();
      }
    });
    return { ok: true, status: 200, body: stream };
  };

  const seen = [];
  try {
    const res = await askGeminiTutor({
      card: {
        id: 'w1.fact.ib-grh.01',
        weekId: 'w1',
        type: 'qa',
        tag: 'Packet Sizes: Q1',
        prompt: 'What is GRH size?',
        answer: '40 B'
      },
      history: [{ role: 'user', text: 'Break down 40 B' }],
      onChunk: (fullText, delta) => seen.push({ fullText, delta })
    });
    assert.equal(res.ok, true);
    assert.ok(requestedUrl.includes(':streamGenerateContent?alt=sse'));
    assert.equal(seen.length, 3);
    assert.equal(seen[0].delta, '## Why 40 B\n\n');
    assert.equal(res.text, '## Why 40 B\n\n- **GIDs**: 32 B\n- **Fields**: 8 B');
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
  }
});
