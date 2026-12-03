import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tierOf, applyTier, tierKeys, BASIC_MODELS } from '../app/lib/tier.js';
import { aiOrder } from '../app/lib/routing.js';

test('등급 칸이 없는 예전 계정은 특별 계정', () => {
  assert.equal(tierOf({ name: 'kim' }), 'premium');
  assert.equal(tierOf({ tier: 'premium' }), 'premium');
  assert.equal(tierOf({ tier: 'basic' }), 'basic');
  assert.equal(tierOf(null), 'premium');
});

test('특별 계정은 설정 그대로', () => {
  const s = { priority: 'gemini', claudeModel: 'claude-fable-5-2', verify: false, paceMinSec: 10 };
  assert.equal(applyTier(s, 'premium'), s);
});

test('일반 계정: Claude Sonnet·Opus만, 2차 검증·확대 켬, 50~70초', () => {
  const s = applyTier({ priority: 'gemini', claudeModel: 'claude-fable-5-2', verify: false, zoom: false, pacing: false, paceMinSec: 5, paceMaxSec: 10, autoVisuals: false }, 'basic');
  assert.equal(s.priority, 'claude');
  assert.ok(BASIC_MODELS.includes(s.claudeModel));
  assert.equal(s.model, s.claudeModel);
  assert.deepEqual([s.verify, s.zoom, s.pacing, s.paceMinSec, s.paceMaxSec], [true, true, true, 50, 70]);
  assert.equal(s.autoVisuals, false, '나머지는 각자');
  assert.equal(applyTier({ claudeModel: 'claude-sonnet-5-5' }, 'basic').claudeModel, 'claude-sonnet-5-5');
});

test('일반 계정은 Gemini 키가 있어도 쓰지 않음', () => {
  const keys = { claude: 'sk-ant-x', gemini: 'g' };
  const plan = aiOrder(applyTier({}, 'basic'), tierKeys(keys, 'basic'));
  assert.deepEqual(plan.map((x) => x.provider), ['claude']);
  assert.deepEqual(aiOrder({}, tierKeys(keys, 'premium')).map((x) => x.provider), ['claude', 'gemini']);
});

test('2순위 AI 없음이면 1순위만', () => {
  const keys = { claude: 'sk-ant-x', gemini: 'g' };
  assert.deepEqual(aiOrder({ priority: 'gemini', fallback: false }, keys).map((x) => x.provider), ['gemini']);
  assert.deepEqual(aiOrder({ priority: 'gemini' }, keys).map((x) => x.provider), ['gemini', 'claude']);
});
