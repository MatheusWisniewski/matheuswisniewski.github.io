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
    assert.ok(calledUrls[0].includes(`/${GEMINI_MODELS[0]}:streamGenerateContent?alt=sse`));
    assert.ok(calledUrls[1].includes(`/${GEMINI_MODELS[1]}:streamGenerateContent?alt=sse`));
    assert.equal('temperature' in sentBodies[0].generationConfig, false);
    assert.equal(sentBodies[0].generationConfig.thinkingConfig?.thinkingLevel, 'LOW');
    assert.equal(sentBodies[0].generationConfig.thinkingConfig?.includeThoughts, true);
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

test('assessHandwritingWithGemini sends tool declarations and parses parallel overlay + partial-work assessment calls', async () => {
  const store = new Map([['elec0137.geminiKey.v1', 'AIzaToolKey']]);
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };

  let sentBody = null;
  globalThis.fetch = async (_url, opts) => {
    sentBody = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                { thought: true, text: 'Student completed step 1 correctly, has not done step 2 yet.' },
                {
                  functionCall: {
                    name: 'add_mark',
                    args: { x: 220, y: 150, mark: 'check', tone: 'correct', label: '+4m' }
                  }
                },
                {
                  functionCall: {
                    name: 'draw_shape',
                    args: { shape: 'rect', x: 100, y: 500, width: 650, height: 220, tone: 'hint', dashed: true, label: 'Write Step 2 here' }
                  }
                },
                {
                  functionCall: {
                    name: 'draw_line',
                    args: { style: 'dashed_arrow', x1: 300, y1: 240, x2: 300, y2: 490, tone: 'hint', label: 'Next' }
                  }
                },
                {
                  functionCall: {
                    name: 'add_text',
                    args: { x: 140, y: 560, text: 'Multiply 8 Gb/s by payload fraction (2048 / 2124)', tone: 'hint', kind: 'next_step' }
                  }
                },
                {
                  functionCall: {
                    name: 'submit_assessment',
                    args: {
                      status: 'in_progress',
                      verdict: 'partial',
                      estimatedMarks: 4,
                      maxMarks: 10,
                      completedWork: 'You correctly applied the 8b/10b factor to get 8 Gb/s effective wire rate.',
                      stepFeedback: [
                        { step: '8b/10b coding rate', status: 'ok', note: '10 Gb/s × 8/10 = 8 Gb/s is spot on.' },
                        { step: 'Packet overhead', status: 'next', note: 'Now include LRH+GRH+BTH+ICRC+VCRC = 76 B.' }
                      ],
                      nextSteps: [
                        'Add up total header + trailer bytes (8 + 40 + 12 + 4 + 2 = 66 B or check exact slide values).',
                        'Multiply 8 Gb/s by Payload / Total Packet Size.'
                      ],
                      nextTip: 'Write the units (B vs bits) explicitly on each line.'
                    }
                  }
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
      imageWidth: 800,
      imageHeight: 500,
      question: {
        marks: 10,
        prompt: 'Compute cross-subnet IB goodput.',
        checkpoints: [{ label: 'Goodput', formatExpected: '7.5 Gb/s', marks: 10 }],
        steps: ['Apply 8/10 coding.', 'Apply payload fraction.'],
        rubric: ['Correct 8b/10b factor', 'Correct header overhead']
      }
    });
    assert.equal(res.ok, true);
    assert.equal('responseMimeType' in sentBody.generationConfig, false);
    assert.equal(sentBody.tools[0].functionDeclarations.length, 5);
    assert.equal(sentBody.toolConfig.functionCallingConfig.mode, 'ANY');
    assert.equal(res.result.status, 'in_progress');
    assert.equal(res.result.estimatedMarks, 4);
    assert.equal(res.result.nextSteps.length, 2);
    assert.equal(res.result.overlay.sourceWidth, 800);
    assert.equal(res.result.overlay.sourceHeight, 500);
    assert.equal(res.result.overlay.annotations.length, 4);
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
  }
});

test('assessHandwritingWithGemini runs turn-2 follow-up if model emits drawing calls before submit_assessment', async () => {
  const store = new Map([['elec0137.geminiKey.v1', 'AIzaTwoTurnKey']]);
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };

  let callCount = 0;
  globalThis.fetch = async () => {
    callCount += 1;
    if (callCount === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  { functionCall: { name: 'add_mark', args: { x: 180, y: 120, mark: 'check', tone: 'correct' } } }
                ]
              }
            }
          ]
        })
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: {
                    name: 'submit_assessment',
                    args: {
                      status: 'early_start',
                      verdict: 'partial',
                      estimatedMarks: 2,
                      maxMarks: 10,
                      completedWork: 'Good initial diagram setup.',
                      stepFeedback: [{ step: 'Setup', status: 'ok', note: 'Clear start.' }],
                      nextSteps: ['Label link bandwidths.']
                    }
                  }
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
      imageWidth: 720,
      imageHeight: 460,
      question: {
        marks: 10,
        prompt: 'Sketch Clos.',
        checkpoints: [{ label: 'Stages', formatExpected: '3', marks: 10 }],
        steps: ['Draw 3 stages.'],
        rubric: ['3 stages']
      }
    });
    assert.equal(callCount, 2);
    assert.equal(res.ok, true);
    assert.equal(res.result.status, 'early_start');
    assert.equal(res.result.overlay.annotations.length, 1);
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
  }
});

test('assessHandwritingWithGemini streams thoughts and tool calls incrementally via SSE and retries once on Load failed', async () => {
  const store = new Map([['elec0137.geminiKey.v1', 'AIzaStreamToolKey']]);
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };

  const encoder = new TextEncoder();
  const sseChunks = [
    'data: {"candidates":[{"content":{"role":"model","parts":[{"thought":true,"text":"Checking IB packet headers..."}]}}]}\n\n',
    'data: {"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"add_mark","args":{"x":220,"y":310,"mark":"check","tone":"correct","label":"LRH"}}}]}}]}\n\n',
    'data: {"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"add_text","args":{"x":450,"y":600,"text":"Add VCRC (2 B) at tail","tone":"hint","kind":"next_step"}}}]}}]}\n\n',
    'data: {"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"submit_assessment","args":{"status":"in_progress","verdict":"partial","estimatedMarks":6,"maxMarks":10,"completedWork":"Drew LRH, Payload, and ICRC.","stepFeedback":[{"step":"Framing","status":"ok","note":"Payload and ICRC labeled."}],"nextSteps":["Add VCRC (2 B) after ICRC."]}}}]}}]}\n\n'
  ];

  let attempts = 0;
  let capturedMime = '';
  globalThis.fetch = async (_url, opts) => {
    attempts += 1;
    const body = JSON.parse(opts.body);
    capturedMime = body.contents[0].parts[1].inlineData.mimeType;
    if (attempts === 1) {
      throw new TypeError('Load failed');
    }
    const stream = new ReadableStream({
      start(controller) {
        for (const c of sseChunks) controller.enqueue(encoder.encode(c));
        controller.close();
      }
    });
    return { ok: true, status: 200, body: stream };
  };

  const events = [];
  try {
    const res = await assessHandwritingWithGemini({
      pngDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      imageWidth: 720,
      imageHeight: 460,
      question: {
        marks: 10,
        prompt: 'Sketch IB packet.',
        checkpoints: [{ label: 'Framing', formatExpected: 'LRH..VCRC', marks: 10 }],
        steps: ['Draw LRH, optional GRH, BTH, Payload, ICRC, VCRC.'],
        rubric: ['All fields present']
      },
      onProgress: (ev) => events.push(ev)
    });

    assert.equal(attempts, 2);
    assert.equal(capturedMime, 'image/jpeg');
    assert.equal(res.ok, true);
    assert.equal(res.result.estimatedMarks, 6);
    assert.equal(res.result.overlay.annotations.length, 2);
    assert.ok(events.some((e) => e.phase === 'retry'));
    assert.ok(events.some((e) => e.phase === 'thinking' && e.thoughtText.includes('Checking IB packet headers')));
    const toolEvents = events.filter((e) => e.phase === 'tool');
    assert.equal(toolEvents.length, 2);
    assert.equal(toolEvents[0].annotations.length, 1);
    assert.equal(toolEvents[1].annotations.length, 2);
    assert.ok(events.some((e) => e.phase === 'assessment'));
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
  }
});

test('assessHandwritingWithGemini and askGeminiTutor automatically fall back to Free-Tier key on 402/429', async () => {
  const store = new Map([
    ['elec0137.geminiKey.v1', 'AIzaPaidPrimaryKey'],
    ['elec0137.geminiFallbackKey.v1', 'AIzaFreeFallbackKey']
  ]);
  const prevStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };

  const seenKeys = [];
  globalThis.fetch = async (_url, opts) => {
    const key = opts.headers['x-goog-api-key'];
    seenKeys.push(key);
    if (key === 'AIzaPaidPrimaryKey') {
      return { ok: false, status: 402, text: async () => '{"error":{"message":"Prepay depleted"}}' };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: {
                    name: 'submit_assessment',
                    args: {
                      status: 'complete',
                      verdict: 'correct',
                      estimatedMarks: 10,
                      maxMarks: 10,
                      completedWork: 'Exact derivation.',
                      stepFeedback: [{ step: 'Check', status: 'ok', note: 'Correct.' }],
                      nextSteps: []
                    }
                  }
                }
              ]
            }
          }
        ]
      })
    };
  };

  try {
    const gradeRes = await assessHandwritingWithGemini({
      pngDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      question: {
        marks: 10,
        prompt: 'Test.',
        checkpoints: [{ label: 'X', formatExpected: '1', marks: 10 }],
        steps: ['Step 1'],
        rubric: ['Rubric 1']
      }
    });
    assert.equal(gradeRes.ok, true);
    assert.equal(gradeRes.usedFallbackKey, true);
    assert.deepEqual(seenKeys, ['AIzaPaidPrimaryKey', 'AIzaFreeFallbackKey']);

    seenKeys.length = 0;
    globalThis.fetch = async (_url, opts) => {
      const key = opts.headers['x-goog-api-key'];
      seenKeys.push(key);
      if (key === 'AIzaPaidPrimaryKey') {
        return { ok: false, status: 429, text: async () => '{"error":{"message":"Monthly spend cap reached"}}' };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Served via Free-Tier fallback key.' }] } }]
        })
      };
    };

    const tutorRes = await askGeminiTutor({
      card: { id: 'w1.t', weekId: 'w1', type: 'qa', tag: 'Test', prompt: 'Q?', answer: 'A.' },
      history: [{ role: 'user', text: 'Explain?' }]
    });
    assert.equal(tutorRes.ok, true);
    assert.equal(tutorRes.usedFallbackKey, true);
    assert.equal(tutorRes.text, 'Served via Free-Tier fallback key.');
    assert.deepEqual(seenKeys, ['AIzaPaidPrimaryKey', 'AIzaFreeFallbackKey']);
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.fetch = prevFetch;
  }
});
