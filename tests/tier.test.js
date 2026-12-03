import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tierOf, applyTier, BASIC_FIXED } from '../app/lib/tier.js';
import { aiOrder } from '../app/lib/routing.js';

test('등급 칸이 없는 예전 계정은 특별 계정', () => {
  assert.equal(tierOf({ name: 'kim' }), 'premium');
  assert.equal(tierOf({ tier: 'premium' }), 'premium');
  assert.equal(tierOf({ tier: 'basic' }), 'basic');
  assert.equal(tierOf(null), 'premium');
});

test('특별 계정은 설정 그대로', () => {
  const s = { priority: 'gemini', pacing: false, paceMinSec: 10 };
  assert.equal(applyTier(s, 'premium'), s);
});

test('일반 계정: 쪽 넘김만 40~60초 고정, 나머지는 각자', () => {
  const s = applyTier({ priority: 'gemini', claudeModel: 'claude-fable-5-2', verify: false, zoom: false, pacing: false, paceMinSec: 5, paceMaxSec: 10 }, 'basic');
  assert.deepEqual([s.pacing, s.paceMinSec, s.paceMaxSec], [true, 40, 60]);
  assert.deepEqual([s.priority, s.claudeModel, s.verify, s.zoom], ['gemini', 'claude-fable-5-2', false, false]);
  assert.deepEqual(BASIC_FIXED, { pacing: true, paceMinSec: 40, paceMaxSec: 60 });
});

test('2순위 AI 없음이면 1순위만', () => {
  const keys = { claude: 'sk-ant-x', gemini: 'g' };
  assert.deepEqual(aiOrder({ priority: 'gemini', fallback: false }, keys).map((x) => x.provider), ['gemini']);
  assert.deepEqual(aiOrder({ priority: 'gemini' }, keys).map((x) => x.provider), ['gemini', 'claude']);
});
