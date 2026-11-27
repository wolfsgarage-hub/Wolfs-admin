import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import feedback from '../scripts/caption-feedback-v1.js';
import handler, { buildResponsesRequest, handleCaptionPreview, readResponsesReply } from '../api/caption-preview.mjs';

const text = { type: 'text', text: 'A synthetic caption topic' };
function fixture(name) {
  const data = readFileSync(new URL('../preview/captions/fixtures/' + name + '.png', import.meta.url)).toString('base64');
  return { type: 'image', source: { type: 'base64', media_type: 'image/png', data } };
}
function payload(operation, content = [text], options = {}) {
  return { previewOperation: operation, system: 'Respond in JSON.', max_tokens: 900, messages: [{ role: 'user', content }], ...options };
}
function output(body) {
  const r = handleCaptionPreview(body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return JSON.parse(r.body.content[0].text);
}

test('maps genuinely multimodal production blocks to the Responses contract with a fixed server model', () => {
  const photo = fixture('truck');
  const req = buildResponsesRequest(payload('generate', [photo, text], {
    model: 'ignored', storage: true, tools: ['ignored'], max_tokens: 2800, system: 'Output JSON.',
  }));
  assert.deepEqual(req, {
    model: 'gpt-4.1-mini', store: false, instructions: 'Output JSON.', max_output_tokens: 2800,
    input: [{ role: 'user', content: [
      { type: 'input_image', detail: 'auto', image_url: 'data:image/png;base64,' + photo.source.data },
      { type: 'input_text', text: text.text },
    ] }],
    text: { format: { type: 'json_object' } },
  });
});

test('Generate honors explicit and legacy scene counts, distinct tags and the brand outro', () => {
  for (const name of ['truck', 'wheel', 'pinstripe']) {
    for (const n of [3, 4, 6, 10]) {
      const pkg = output(payload('generate', [fixture(name), text], {
        system: 'Beat count: produce EXACTLY ' + n + ' beats, no more, no less.',
      }));
      assert.equal(pkg.beats.length, n);
      assert.ok(pkg.beats.every(beat => typeof beat.direction === 'string' && beat.direction.length));
      assert.equal(pkg.beats.filter(beat => beat.is_brand_outro).length, 1);
      assert.equal(pkg.beats.at(-1).on_screen_text, 'wolfsgarage.com');
      assert.equal(pkg.beats.at(-1).is_brand_outro, true);
      assert.equal(feedback.valid(pkg), pkg);
    }
  }
  const explicit = output(payload('generate', [{ type: 'text', text: 'Beat count: produce EXACTLY 10 beats' }], { sceneCount: 3 }));
  assert.equal(explicit.beats.length, 3);
});

test('batch produces a distinct caption per canonical image with case-insensitively unique tags', () => {
  const packages = ['truck', 'wheel', 'pinstripe'].map(name => output(payload('batch', [fixture(name), text])));
  assert.equal(new Set(packages.map(p => p.caption)).size, 3);
  for (const pkg of packages) {
    assert.equal(feedback.valid(pkg), pkg);
    assert.equal(new Set(pkg.hashtags.map(t => t.toLowerCase())).size, 5);
    assert.equal(pkg.format_used, 'Photo post');
  }
});

test('Regenerate passes the real feedback validator and responds to a supported direction', async () => {
  const post = { id: 'fixture', kind: 'car_post', caption_final: 'This truck is a sample.', facts: {}, status: 'pending' };
  const rpc = async () => ({ ok: true, samples: [], feedback: [], policy_version: 'fixture' });
  const ask = async (system, user) => {
    const result = handleCaptionPreview(payload('regenerate', [fixture('truck'), { type: 'text', text: user }], { system }));
    assert.equal(result.status, 200);
    return result.body.content[0].text;
  };
  const first = await feedback.generate({ rpc, ask, post, draft: post.caption_final, suggestion: 'Make it shorter.' });
  const next = await feedback.generate({ rpc, ask, post, draft: first.pkg.caption, previous: first.pkg.caption, suggestion: 'Focus on the silver wheels.' });
  assert.ok(first.pkg.caption.split(/\s+/).length <= 8);
  assert.match(next.pkg.caption, /silver wheels/i);
  assert.notEqual(first.pkg.caption, next.pkg.caption);
});

test('diagnostic does not need an image; explicit upstream scenarios have stable error statuses', () => {
  const diag = handleCaptionPreview(payload('diagnostic'));
  assert.deepEqual(diag, { status: 200, body: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'WG_DIAGNOSTIC_OK' }] } });
  for (const [previewScenario, status] of [['rate-limit', 429], ['refusal', 422], ['incomplete', 422], ['malformed', 502]]) {
    const response = handleCaptionPreview(payload('generate', [text], { previewScenario }));
    assert.equal(response.status, status);
    assert.ok(response.body.error);
    assert.equal(response.body.content, undefined);
  }
});

test('handles Responses output blocks, refuses partial or refused text and never exposes upstream error details', () => {
  const envelope = (content, status = 'completed') => ({ object: 'response', status, error: null,
    output: [{ type: 'reasoning' }, { type: 'message', role: 'assistant', status: 'completed', content }] });
  const block = { type: 'output_text', text: 'first' };
  assert.equal(readResponsesReply(200, envelope([block, { ...block, text: 'second' }])).content[0].text, 'first\nsecond');
  assert.throws(() => readResponsesReply(200, envelope([block], 'incomplete')), /incomplete/);
  assert.throws(() => readResponsesReply(200, envelope([block, { type: 'refusal', refusal: 'PRIVATE' }])), /declined/);
  assert.throws(() => readResponsesReply(502, { error: 'PRIVATE' }), { message: 'Caption service unavailable.' });
});

test('rejects unknown media, mismatched subjects, remote URLs and untyped operation selection', () => {
  const remote = { type: 'image', source: { type: 'url', url: 'https://example.invalid/photo.jpg' } };
  const invalid = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } };
  for (const p of [payload('generate', [invalid, text]), payload('generate', [remote, text]),
    payload('generate', [fixture('wheel'), text], { previewSubject: 'truck' }), payload(undefined),
    payload('generate', [text], { sceneCount: 99 }), payload('generate', [text], { previewScenario: 'live' }),
    payload('generate', [text], { messages: [{ role: 'developer', content: [text] }] })]) {
    assert.equal(handleCaptionPreview(p).status, 400);
  }
  assert.equal(handleCaptionPreview('{broken').status, 400);
  assert.equal(handleCaptionPreview('x'.repeat(4 * 1024 * 1024 + 1)).status, 413);
});

test('HTTP handler allows POST JSON only and sends no-store with every result', () => {
  const send = (method, mime, body) => {
    const result = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(s) { this.code = s; return this; },
      json(data) { this.data = data; } };
    handler({ method, headers: { 'content-type': mime }, body }, result);
    assert.equal(result.headers['Cache-Control'], 'no-store');
    return result;
  };
  const get = send('GET', 'application/json', null);
  assert.equal(get.code, 405);
  assert.equal(get.headers.Allow, 'POST');
  assert.equal(send('POST', 'text/plain', '{}').code, 415);
  assert.equal(send('POST', 'application/jsonp', '{}').code, 415);
  assert.equal(send('POST', 'application/json; charset=utf-8', JSON.stringify(payload('diagnostic'))).code, 200);
});
