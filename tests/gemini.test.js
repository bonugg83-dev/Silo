// Gemini 호출(app/lib/gemini.js)을 가짜 응답으로 시험: callClaude 와 같은 모양으로 받고 돌려주는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callClaude, ClaudeError, MODELS, estimateCostUsd } from '../app/lib/claude.js';
import { isGemini, isGeminiKey, usageFromGemini, verifyGeminiKey, geminiTierOf } from '../app/lib/gemini.js';
import { GEMINI_RESULT_SCHEMA, GEMINI_SYSTEM_PROMPT, SYSTEM_PROMPT, VERIFY_SCHEMA, buildWriteMessage } from '../app/lib/prompt.js';

const KEY = 'AIzaSyTESTKEY_abcdefghijklmnopqrstuvwx';
const IMG = 'data:image/jpeg;base64,/9j/AAAA';
const reply = (obj, { finishReason = 'STOP', usage = { promptTokenCount: 5000, cachedContentTokenCount: 3000, candidatesTokenCount: 800, thoughtsTokenCount: 1200 } } = {}) =>
  new Response(JSON.stringify({
    candidates: [{ finishReason, content: { role: 'model', parts: [{ text: '생각', thought: true }, { text: JSON.stringify(obj), thoughtSignature: 'SIG' }] } }],
    usageMetadata: usage, modelVersion: 'gemini-4-carbon',
  }), { status: 200, headers: { 'content-type': 'application/json' } });

async function withFetch(f, run) {
  const orig = globalThis.fetch;
  globalThis.fetch = f;
  try { return await run(); } finally { globalThis.fetch = orig; }
}

test('모델·키 알아보기', () => {
  assert.ok(isGemini('gemini-4-carbon'));
  assert.ok(!isGemini('claude-opus-5-6'));
  assert.ok(isGeminiKey(KEY));
  assert.ok(isGeminiKey('AQ.Ab8RN6Kz_newStyleKey-1234567890abcdef'), '앞글자가 AIza가 아닌 새 모양 키도 받음');
  assert.ok(!isGeminiKey('sk-ant-api03-xxxxxxxxxxxxxxxxxxxxxxxx'), 'Claude 키는 아님');
  assert.ok(!isGeminiKey('짧은키'));
  assert.ok(!isGeminiKey('abc def ghi jkl mno pqr stu'), '띄어쓰기 섞인 것은 아님');
  assert.ok(MODELS.some((m) => m.id === 'gemini-4-carbon' && m.provider === 'gemini'));
});

test('1차 교정: 키는 x-goog-api-key, 지시문+책 정보는 systemInstruction, 응답 형식은 JSON 스키마', async () => {
  let req;
  const r = await withFetch(async (url, init) => { req = { url, init, body: JSON.parse(init.body) }; return reply({ text: '고친 글' }); },
    () => callClaude({ apiKey: KEY, model: 'gemini-4-carbon', effort: 'high', images: [IMG], userText: '이 쪽', system: '지침', bookBlock: '책 정보' }));
  assert.match(req.url, /models\/gemini-4-carbon:generateContent$/);
  assert.equal(req.init.headers['x-goog-api-key'], KEY);
  assert.equal(req.body.systemInstruction.parts[0].text, '지침\n\n책 정보');
  assert.deepEqual(req.body.generationConfig.responseJsonSchema, GEMINI_RESULT_SCHEMA);
  assert.equal(req.body.generationConfig.thinkingConfig.thinkingLevel, 'high');
  assert.equal(req.body.contents[0].parts[0].inlineData.mimeType, 'image/jpeg');
  assert.equal(r.result.text, '고친 글');
  // 사용량은 Claude 이름으로: 캐시된 3000은 따로, 생각 토큰은 출력에
  assert.deepEqual(r.usage, { input_tokens: 2000, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0, output_tokens: 2000 });
  // 비용: 2000×$4 + 3000×$0.2 + 2000×$20 (100만 토큰당)
  assert.equal(Math.round(estimateCostUsd('gemini-4-carbon', r.usage) * 1e6), 2000 * 4 + 3000 * 0.2 + 2000 * 20);
});

test('그림 영역: Gemini에는 픽셀이 아니라 0~1000 눈금 box_2d로 물어봄', () => {
  assert.ok(SYSTEM_PROMPT.includes('픽셀 좌표 x, y, width, height'));
  assert.ok(GEMINI_SYSTEM_PROMPT.includes('[ymin, xmin, ymax, xmax]') && !GEMINI_SYSTEM_PROMPT.includes('픽셀 좌표 x'));
  assert.deepEqual(GEMINI_RESULT_SCHEMA.properties.visuals.items.required, ['kind', 'title', 'box_2d']);
  assert.doesNotMatch(buildWriteMessage({ imageWidth: 1229, imageHeight: 2000, box2d: true }), /box 좌표 기준/);
  assert.match(buildWriteMessage({ imageWidth: 1229, imageHeight: 2000 }), /visuals의 box 좌표 기준/);
});

test('2차 검증은 앞 대화에 이어서: 모델 답(생각 서명 포함)을 그대로 돌려 보냄', async () => {
  const first = await withFetch(async () => reply({ text: '초안' }),
    () => callClaude({ apiKey: KEY, model: 'gemini-4-carbon', effort: 'high', images: [IMG], userText: '1차' }));
  let body;
  await withFetch(async (_u, init) => { body = JSON.parse(init.body); return reply({ fixes: [], flags: [] }); },
    () => callClaude({ apiKey: KEY, model: 'gemini-4-carbon', effort: 'high', prior: first.turn, images: [], userText: '2차', schema: VERIFY_SCHEMA }));
  assert.deepEqual(body.contents.map((c) => c.role), ['user', 'model', 'user']);
  assert.equal(body.contents[1].parts.at(-1).thoughtSignature, 'SIG');
  assert.deepEqual(body.generationConfig.responseJsonSchema, VERIFY_SCHEMA);
});

test('오류: 키 없음, 틀린 키, 저작권 반복 막힘, 잘림', async () => {
  await assert.rejects(callClaude({ apiKey: '', model: 'gemini-4-carbon', userText: 'x' }), /Gemini 키를 넣어/);
  await withFetch(async () => new Response(JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }), { status: 400 }),
    () => assert.rejects(callClaude({ apiKey: KEY, model: 'gemini-4-carbon', userText: 'x' }), /Gemini 키가 올바르지/));
  await withFetch(async () => reply({}, { finishReason: 'RECITATION' }),
    () => assert.rejects(callClaude({ apiKey: KEY, model: 'gemini-4-carbon', userText: 'x' }), (e) => e instanceof ClaudeError && e.retryable && /그대로 옮기는/.test(e.message)));
  await withFetch(async () => reply({}, { finishReason: 'MAX_TOKENS' }),
    () => assert.rejects(callClaude({ apiKey: KEY, model: 'gemini-4-carbon', userText: 'x' }), /잘렸어요/));
});

test('연결이 잠깐 끊겨도 다시 시도', async () => {
  let n = 0;
  const r = await withFetch(async () => { if (n++ === 0) throw new TypeError('Failed to fetch'); return reply({ text: 'ok' }); },
    () => callClaude({ apiKey: KEY, model: 'gemini-4-carbon', userText: 'x' }));
  assert.equal(r.result.text, 'ok');
  assert.equal(n, 2);
});

test('사용량 바꾸기: 빈 값도 0', () => {
  assert.deepEqual(usageFromGemini(), { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 });
});

test('키 확인: 구글이 받으면 ok, 거절하면 그 이유, 연결이 안 되면 offline', async () => {
  let hdr;
  assert.deepEqual(await withFetch(async (u, init) => { hdr = init.headers['x-goog-api-key']; return new Response('{"models":[]}', { status: 200 }); }, () => verifyGeminiKey(KEY)), { ok: true });
  assert.equal(hdr, KEY);
  const bad = await withFetch(async () => new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 }), () => verifyGeminiKey(KEY));
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /not valid/);
  const off = await withFetch(async () => { throw new TypeError('Failed to fetch'); }, () => verifyGeminiKey(KEY));
  assert.equal(off.offline, true);
});

test('답이 너무 늦으면 시간 제한에서 끊고 504(다음 AI로 넘길 오류)로', async () => {
  const { isLimitError } = await import('../app/lib/routing.js');
  const hang = (_u, init) => new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('x', 'AbortError'))));
  const t0 = Date.now();
  const err = await withFetch(hang, () => callClaude({ apiKey: KEY, model: 'gemini-helium', effort: 'high', images: [IMG], userText: '이 쪽', timeoutMs: 50 })).catch((e) => e);
  assert.ok(err instanceof ClaudeError);
  assert.equal(err.status, 504);
  assert.ok(isLimitError(err), '2순위 AI로 넘김');
  assert.ok(Date.now() - t0 < 1000, '두 번 기다리고 끝');
});

test('한 번 늦으면 바로 새로 보내고, 두 번째에 되면 그 답을 씀', async () => {
  let n = 0;
  const waits = [];
  const f = (_u, init) => (++n === 1
    ? new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('x', 'AbortError'))))
    : Promise.resolve(reply({ text: '고친 글' })));
  const r = await withFetch(f, () => callClaude({ apiKey: KEY, model: 'gemini-helium', effort: 'high', images: [IMG], userText: '이 쪽', timeoutMs: 50, onWait: (m) => waits.push(m) }));
  assert.equal(n, 2);
  assert.equal(r.result.text, '고친 글');
  assert.match(waits[0], /새로 보내는 중/);
});

test('사용자가 멈추면 시간 제한 오류가 아니라 그대로 멈춤', async () => {
  const ctl = new AbortController();
  const hang = (_u, init) => new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('x', 'AbortError'))));
  setTimeout(() => ctl.abort(), 20);
  const err = await withFetch(hang, () => callClaude({ apiKey: KEY, model: 'gemini-helium', effort: 'high', images: [IMG], userText: '이 쪽', signal: ctl.signal, timeoutMs: 5000 })).catch((e) => e);
  assert.equal(err.name, 'AbortError');
});

test('바쁨(503)은 한 번만 다시 보내고, 기다리는 동안 알림', async () => {
  let n = 0;
  const waits = [];
  const err = await withFetch(async () => { n++; return new Response(JSON.stringify({ error: { message: 'overloaded' } }), { status: 503 }); },
    () => callClaude({ apiKey: KEY, model: 'gemini-helium', effort: 'high', images: [IMG], userText: '이 쪽', onWait: (m) => waits.push(m) })).catch((e) => e);
  assert.equal(n, 2);
  assert.equal(err.status, 503);
  assert.equal(waits.length, 1);
  assert.match(waits[0], /바빠서/);
});

test('무료 키와 유료 키 가리기, 무료 키는 0원', async () => {
  const quota = { error: { code: 429, message: 'Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-3.1-pro' } };
  const tier = (status, body) => withFetch(async () => new Response(JSON.stringify(body), { status }), () => geminiTierOf(KEY));
  assert.equal(await tier(429, quota), 'free');
  assert.equal(await tier(200, { candidates: [] }), 'paid');
  assert.equal(await tier(429, { error: { message: 'Quota exceeded for paid tier' } }), 'unknown');
  assert.equal(await tier(503, {}), 'unknown');
  assert.equal(await withFetch(async () => { throw new TypeError('Failed to fetch'); }, () => geminiTierOf(KEY)), 'unknown');
  const u = { input_tokens: 1e6, output_tokens: 1e6 };
  assert.equal(estimateCostUsd('gemini-helium', u), 9);
  assert.equal(estimateCostUsd('gemini-helium', u, { free: true }), 0);
});
