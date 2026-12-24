// GPT 호출(app/lib/gpt.js)을 가짜 응답으로 시험: callClaude 와 같은 모양으로 받고 돌려주는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callClaude, MODELS, estimateCostUsd } from '../app/lib/claude.js';
import { isGpt, isGptKey, usageFromGpt, verifyGptKey } from '../app/lib/gpt.js';
import { isGeminiKey } from '../app/lib/gemini.js';
import { isApiKey } from '../app/lib/profiles.js';
import { isLimitError, limitRestMs } from '../app/lib/routing.js';
import { RESULT_SCHEMA, VERIFY_SCHEMA, TOC_SCHEMA } from '../app/lib/prompt.js';

const KEY = 'sk-proj-TESTKEY_abcdefghijklmnopqrstuvwx';
const IMG = 'data:image/jpeg;base64,/9j/AAAA';
const REASONING = { type: 'reasoning', id: 'rs_1', encrypted_content: 'LOCKED', summary: [] };
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const reply = (obj, extra = {}) => json({
  status: 'completed', model: 'gpt-6.2-sol',
  output: [REASONING, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(obj) }] }],
  usage: { input_tokens: 15000, input_tokens_details: { cached_tokens: 9000, cache_write_tokens: 1000 }, output_tokens: 2000 },
  ...extra,
});
async function withFetch(f, run) {
  const orig = globalThis.fetch;
  globalThis.fetch = f;
  try { return await run(); } finally { globalThis.fetch = orig; }
}
const call = (extra) => callClaude({ apiKey: KEY, model: 'gpt-6.2-sol', effort: 'high', images: [IMG], userText: '이 쪽', ...extra });

test('키 모양으로 Claude·Gemini·GPT가 서로 헷갈리지 않음', () => {
  const claude = 'sk-ant-api03-abcdefghijklmnopqrstuvwx';
  const gemini = 'AIzaSyTESTKEY_abcdefghijklmnopqrstuvwx';
  assert.deepEqual([KEY, claude, gemini].map((k) => [isApiKey(k), isGptKey(k), isGeminiKey(k)]),
    [[false, true, false], [true, false, false], [false, false, true]]);
  assert.ok(MODELS.filter((m) => m.provider === 'gpt').every((m) => isGpt(m.id)));
});

test('1차 교정: 지침과 책 정보까지만 캐시, 쪽 이미지는 뒤에, 저장 안 함', async () => {
  let req;
  const r = await withFetch(async (url, init) => { req = { url, init, body: JSON.parse(init.body) }; return reply({ text: '고친 글' }); },
    () => call({ system: '지침', bookBlock: '책 정보' }));
  assert.equal(req.url, 'https://api.openai.com/v1/responses');
  assert.equal(req.init.headers.authorization, `Bearer ${KEY}`);
  assert.equal(req.body.store, false);
  assert.deepEqual(req.body.input[0].content.map((c) => [c.text, c.prompt_cache_breakpoint.mode]), [['지침', 'explicit'], ['책 정보', 'explicit']]);
  assert.deepEqual(req.body.input[1].content.map((c) => c.type), ['input_image', 'input_text']);
  assert.equal(req.body.input[1].content[0].image_url, IMG);
  assert.deepEqual(req.body.text.format.schema, RESULT_SCHEMA);
  assert.equal(r.result.text, '고친 글');
  assert.deepEqual(r.usage, { input_tokens: 5000, cache_read_input_tokens: 9000, cache_creation_input_tokens: 1000, output_tokens: 2000 });
  // 100만 토큰당: 입력 $2, 캐시 쓰기 $2.5, 캐시 읽기 $0.1, 출력 $10
  assert.equal(Math.round(estimateCostUsd('gpt-6.2-sol', r.usage) * 1e6), 5000 * 2 + 1000 * 2.5 + 9000 * 0.1 + 2000 * 10);
  assert.equal(usageFromGpt().input_tokens, 0);
});

test('2차 검증은 앞 답(잠긴 생각 포함)을 그대로 이어 보냄', async () => {
  const first = await withFetch(async () => reply({ text: '초안' }), () => call());
  let body;
  await withFetch(async (_u, init) => { body = JSON.parse(init.body); return reply({ fixes: [], flags: [] }); },
    () => call({ prior: first.turn, images: [], userText: '2차', schema: VERIFY_SCHEMA }));
  assert.deepEqual(body.input.map((i) => i.role || i.type), ['developer', 'user', 'reasoning', 'assistant', 'user']);
  assert.equal(body.input[2].encrypted_content, 'LOCKED');
  assert.deepEqual(body.text.format.schema, VERIFY_SCHEMA);
});

test('응답 형식 스키마가 OpenAI strict 조건을 지킴: 모든 칸이 required, 다른 칸 금지', () => {
  const walk = (s) => {
    if (s.type === 'object') {
      assert.equal(s.additionalProperties, false);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
      Object.values(s.properties).forEach(walk);
    } else if (s.type === 'array') walk(s.items);
  };
  [RESULT_SCHEMA, VERIFY_SCHEMA, TOC_SCHEMA].forEach(walk);
});

test('크레딧 부족은 다시 보내지 않고 바로 다음 AI로 (6시간 쉼)', async () => {
  let n = 0;
  const e = await withFetch(async () => { n++; return json({ error: { message: 'You have no credits', type: 'insufficient_quota', code: 'credit_balance_exhausted' } }, 429); }, () => call()).catch((x) => x);
  assert.equal(n, 1);
  assert.equal(e.status, 402);
  assert.ok(isLimitError(e));
  assert.equal(limitRestMs(e), 6 * 3600e3);
});

test('분당 한도: 오래 기다려야 하면 바로 넘기고 쉬는 시간을 알려 줌', async () => {
  let n = 0;
  const e = await withFetch(async () => { n++; return json({ error: { message: 'Rate limit reached for requests' } }, 429, { 'retry-after': '90' }); }, () => call()).catch((x) => x);
  assert.deepEqual([n, e.status, limitRestMs(e)], [1, 429, 90e3]);
});

test('오류: 키 없음, 틀린 키, 거절, 잘림, 늦은 답', async () => {
  await assert.rejects(call({ apiKey: '' }), /GPT 키를 넣어/);
  await withFetch(async () => json({ error: { message: 'Incorrect API key provided' } }, 401), () => assert.rejects(call(), (e) => e.status === 401 && !isLimitError(e)));
  await withFetch(async () => reply({}, { output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }), () => assert.rejects(call(), /거절/));
  await withFetch(async () => reply({}, { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }), () => assert.rejects(call(), /잘렸어요/));
  const hang = (_u, init) => new Promise((_r, no) => init.signal.addEventListener('abort', () => no(new DOMException('x', 'AbortError'))));
  await withFetch(hang, () => assert.rejects(call({ timeoutMs: 30 }), (e) => e.status === 504 && isLimitError(e)));
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 20);
  await withFetch(hang, () => assert.rejects(call({ signal: ctl.signal }), { name: 'AbortError' }));
});

test('키 확인: 틀린 키는 거절, 권한을 줄인 키는 받음, 서버가 바쁘면 판단하지 않음', async () => {
  const v = (status, message = '') => withFetch(async () => json({ error: { message } }, status), () => verifyGptKey(KEY));
  assert.equal((await v(200)).ok, true);
  assert.deepEqual(await v(401, 'Incorrect API key provided'), { ok: false, reason: 'Incorrect API key provided' });
  assert.equal((await v(403, 'Missing scopes: api.model.read')).ok, true);
  assert.equal((await v(403, 'Country, region, or territory not supported')).ok, false);
  assert.equal((await v(503)).offline, true);
});
