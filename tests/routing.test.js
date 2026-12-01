// 먼저 쓸 AI와 한도 때 다음 AI로 넘기기 (app/lib/routing.js), Gemini 하루 한도 알아보기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiOrder, isLimitError, limitRestMs, msUntilPacificMidnight, normalizeAiSettings } from '../app/lib/routing.js';
import { callClaude, ClaudeError } from '../app/lib/claude.js';
import { quotaInfo } from '../app/lib/gemini.js';

const KEYS = { claude: 'sk-ant-x', gemini: 'AIza-x' };

test('예전 설정(모델 하나)을 먼저 쓸 AI + 회사별 모델로', () => {
  let s = normalizeAiSettings({ model: 'claude-sonnet-5-5' });
  assert.deepEqual([s.priority, s.claudeModel, s.geminiModel, s.model], ['claude', 'claude-sonnet-5-5', 'gemini-3-flash-preview', 'claude-sonnet-5-5']);
  s = normalizeAiSettings({ model: 'gemini-3.1-pro-preview' });
  assert.deepEqual([s.priority, s.claudeModel, s.geminiModel, s.model], ['gemini', 'claude-opus-5-5', 'gemini-3.1-pro-preview', 'gemini-3.1-pro-preview']);
  s = normalizeAiSettings({ model: 'claude-opus-5-5', priority: 'gemini', claudeModel: 'claude-fable-5-2', geminiModel: 'gemini-없는모델' });
  assert.deepEqual([s.claudeModel, s.geminiModel, s.model], ['claude-fable-5-2', 'gemini-3-flash-preview', 'gemini-3-flash-preview']);
  assert.equal(normalizeAiSettings({}).priority, 'claude');
});

test('AI 순서: 먼저 쓸 AI → 다른 AI, 키 없는 AI는 빠짐, 쉬는 AI는 뒤로', () => {
  const s = { priority: 'gemini', claudeModel: 'claude-opus-5-5', geminiModel: 'gemini-3-flash-preview' };
  assert.deepEqual(aiOrder(s, KEYS).map((a) => a.model), ['gemini-3-flash-preview', 'claude-opus-5-5']);
  assert.deepEqual(aiOrder(s, KEYS).map((a) => a.key), ['AIza-x', 'sk-ant-x']);
  assert.deepEqual(aiOrder({ ...s, priority: 'claude' }, KEYS).map((a) => a.provider), ['claude', 'gemini']);
  assert.deepEqual(aiOrder(s, { claude: 'sk-ant-x', gemini: '' }).map((a) => a.provider), ['claude'], 'Gemini 키 없으면 Claude만');
  assert.deepEqual(aiOrder(s, {}).length, 0);
  const now = 1_000_000;
  assert.deepEqual(aiOrder(s, KEYS, { gemini: now + 1 }, now).map((a) => a.provider), ['claude', 'gemini'], '쉬는 Gemini는 마지막');
  assert.deepEqual(aiOrder(s, KEYS, { gemini: now - 1 }, now).map((a) => a.provider), ['gemini', 'claude'], '쉬는 시간이 지나면 다시 먼저');
});

test('다른 AI로 넘길 오류', () => {
  for (const st of [429, 529, 503, 402]) assert.ok(isLimitError(new ClaudeError('x', { status: st })), String(st));
  assert.ok(isLimitError(new ClaudeError('API 크레딧이 부족해요: ...', { status: 400 })));
  assert.ok(!isLimitError(new ClaudeError('API 키가 올바르지 않아요.', { status: 401 })));
  assert.ok(!isLimitError(new ClaudeError('응답 형식을 읽지 못했어요.', { retryable: true })));
  assert.ok(!isLimitError(Object.assign(new Error('x'), { name: 'AbortError', status: 429 })));
});

test('쉬는 시간: 하루 한도는 구글이 알려 준 만큼, 크레딧은 6시간, 나머지는 1분', () => {
  assert.equal(limitRestMs(new ClaudeError('q', { status: 429, perDay: true, retryAfterMs: 5000e3 })), 5000e3);
  const pd = limitRestMs(new ClaudeError('q', { status: 429, perDay: true }));
  assert.ok(pd > 0 && pd <= 86400e3);
  assert.equal(limitRestMs(new ClaudeError('API 크레딧이 부족해요', { status: 402 })), 6 * 3600e3);
  assert.equal(limitRestMs(new ClaudeError('x', { status: 429 })), 60e3);
  assert.equal(limitRestMs(new ClaudeError('x', { status: 429, retryAfterMs: 120e3 })), 120e3);
  // 2026-12-01 23:30 PST(UTC-8) → 자정까지 30분
  assert.equal(msUntilPacificMidnight(Date.UTC(2026, 11, 2, 7, 30)), 30 * 60e3);
});

test('구글 오류 본문에서 하루 한도·다시 될 때', () => {
  const body = { error: { details: [
    { violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }, { quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] },
    { retryDelay: '74412s' }] } };
  assert.deepEqual(quotaInfo(body), { perDay: true, retryAfterMs: 74412000 });
  assert.deepEqual(quotaInfo({ error: { details: [{ violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] }] } }), { perDay: false, retryAfterMs: 0 });
  assert.deepEqual(quotaInfo({}), { perDay: false, retryAfterMs: 0 });
});

test('Gemini 하루 한도(429)는 다시 시도하지 않고 바로 오류 (다음 AI로 넘기게)', async () => {
  const orig = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async () => {
    n++;
    return new Response(JSON.stringify({ error: { message: 'You exceeded your current quota', details: [
      { violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }, { retryDelay: '100s' }] } }), { status: 429 });
  };
  try {
    await assert.rejects(callClaude({ apiKey: 'AIza-test-key-123456789', model: 'gemini-3-flash-preview', userText: 'x' }),
      (e) => e.status === 429 && e.perDay && e.retryAfterMs === 100000 && isLimitError(e));
    assert.equal(n, 1);
  } finally { globalThis.fetch = orig; }
});

test('Claude 크레딧 부족(400)은 402로 알려 다음 AI로 넘김', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'Your credit balance is too low to access the Anthropic API.' } }), { status: 400 });
  try {
    await assert.rejects(callClaude({ apiKey: 'sk-ant-x', model: 'claude-opus-5-5', userText: 'x', useFallbacks: false }),
      (e) => e.status === 402 && isLimitError(e) && /크레딧/.test(e.message));
  } finally { globalThis.fetch = orig; }
});
