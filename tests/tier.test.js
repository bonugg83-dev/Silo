import test from 'node:test';
import assert from 'node:assert/strict';
import { tierOf, applyTier, BASIC_FIXED, migratePace } from '../app/lib/tier.js';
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

test('일반 계정: 쪽 넘김만 30~55초 고정, 나머지는 각자', () => {
  const s = applyTier({ priority: 'gemini', claudeModel: 'claude-fable-5-2', verify: false, zoom: false, pacing: false, paceMinSec: 5, paceMaxSec: 10 }, 'basic');
  assert.deepEqual([s.pacing, s.paceMinSec, s.paceMaxSec], [true, 30, 55]);
  assert.deepEqual([s.priority, s.claudeModel, s.verify, s.zoom], ['gemini', 'claude-fable-5-2', false, false]);
  assert.deepEqual(BASIC_FIXED, { pacing: true, paceMinSec: 30, paceMaxSec: 55 });
});

test('2순위 AI 없음이면 1순위만', () => {
  const keys = { claude: 'sk-ant-x', gemini: 'g' };
  assert.deepEqual(aiOrder({ priority: 'gemini', fallback: false }, keys).map((x) => x.provider), ['gemini']);
  assert.deepEqual(aiOrder({ priority: 'gemini' }, keys).map((x) => x.provider), ['gemini', 'claude']);
});

test('0.5.8: 예전 기본 쪽 넘김 간격(60~90초, 40~60초)만 30~55초로 한 번 바꿈', () => {
  assert.deepEqual((({ paceMinSec, paceMaxSec, paceRev }) => [paceMinSec, paceMaxSec, paceRev])(migratePace({ paceMinSec: 60, paceMaxSec: 90 })), [30, 55, 1]);
  assert.deepEqual((({ paceMinSec, paceMaxSec }) => [paceMinSec, paceMaxSec])(migratePace({ paceMinSec: 40, paceMaxSec: 60 })), [30, 55]);
  assert.deepEqual((({ paceMinSec, paceMaxSec }) => [paceMinSec, paceMaxSec])(migratePace({ paceMinSec: 10, paceMaxSec: 20 })), [10, 20], '직접 바꾼 값은 그대로');
  assert.deepEqual((({ paceMinSec, paceMaxSec }) => [paceMinSec, paceMaxSec])(migratePace({ paceMinSec: 60, paceMaxSec: 90, paceRev: 1 })), [60, 90], '이미 바꿨으면 다시 안 바꿈');
});
