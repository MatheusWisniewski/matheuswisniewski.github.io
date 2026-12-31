import test from 'node:test';
import assert from 'node:assert/strict';
import { GEMINI_MODELS, extractGeminiJsonText, assessHandwritingWithGemini } from '../js/ai-grader.js';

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
