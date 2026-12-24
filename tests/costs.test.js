import { test } from 'node:test';
import assert from 'node:assert/strict';
import { optionCosts, costLabel, priceOf, TOKENS, costSplit, settleGemini } from '../app/lib/costs.js';

const near = (a, b, eps = 0.005) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('기록이 없으면 예상값: Opus 5.6 1차 약 $0.10, 2차 +$0.07, 전체 +$0.04, 확대 +$0.03', () => {
  const c = optionCosts('claude-opus-5-6', { verify: true, verifyFull: false, zoom: true }, []);
  near(c.first, 0.101); near(c.verify, 0.075); near(c.full, 0.04); near(c.zoom, 0.034);
  assert.deepEqual(c.measured, { first: false, verify: false, full: false, zoom: false });
  near(c.total, 0.101 + 0.075 + 0.4 * 0.034);
});

test('모델 값에 따라: Sonnet 5.6은 절반, GPT-6.3 Astra는 두 배 (캐시 읽기 값만 조금 다름)', () => {
  const o = priceOf('claude-opus-5-6', TOKENS.first);
  near(priceOf('claude-sonnet-5-6', TOKENS.first), o / 2, 0.002);
  near(priceOf('gpt-6.3-astra', TOKENS.first), o * 2, 0.003);
});

test('2차 검증을 끄면 확대가 필요한 쪽에서 확인 호출 값까지 더함', () => {
  const c = optionCosts('claude-opus-5-6', { verify: false, zoom: true }, []);
  near(c.total, c.first + 0.4 * (c.zoom + c.verify));
  const off = optionCosts('claude-opus-5-6', { verify: false, zoom: false }, []);
  near(off.total, off.first);
});

test('기록이 쌓이면 실제 평균으로', () => {
  const log = [
    ...Array(3).fill({ model: 'claude-opus-5-6', usd: 0.12, calls: 1, zoom: false, verifyFull: false }),
    ...Array(3).fill({ model: 'claude-opus-5-6', usd: 0.2, calls: 2, zoom: false, verifyFull: false }),
    ...Array(2).fill({ model: 'claude-opus-5-6', usd: 0.3, calls: 2, zoom: true, verifyFull: false }), // 2개라 아직 예상값
    { model: 'claude-sonnet-5-6', usd: 9, calls: 1 }, // 다른 모델은 안 섞음
  ];
  const c = optionCosts('claude-opus-5-6', { verify: true }, log);
  near(c.first, 0.12); near(c.verify, 0.08);
  assert.equal(c.measured.zoom, false);
  assert.equal(c.samples, 8);
});

test('비용 글자', () => {
  assert.equal(costLabel(0.07), '+$0.07 (약 100원)');
  assert.equal(costLabel(0.175, { plus: false }), '$0.17 (약 250원)');
});

test('회사별로 나눠 보여 주기: 무료 키는 무료, 유료 키는 쓴 만큼', () => {
  const free = costSplit({ usd: 0.3, pages: 15, gusd: 0, gpages: 12, month: 2, gmonth: 0 }, { tier: 'free', hasGemini: true });
  assert.equal(free.today, 'Claude 3쪽, 쪽당 약 145원\nGemini 12쪽, 무료');
  assert.equal(free.month, 'Claude $2.00 · Gemini 무료');
  const paid = costSplit({ usd: 0.5, pages: 13, gusd: 0.2, gpages: 10, month: 2, gmonth: 0.5 }, { tier: 'paid', hasGemini: true });
  assert.equal(paid.today, 'Claude 3쪽, 쪽당 약 145원\nGemini 10쪽, 쪽당 약 29원');
  assert.equal(paid.month, 'Claude $1.50 · Gemini $0.50');
  assert.match(costSplit({ usd: 0.2, pages: 10, gusd: 0.2, gpages: 10, month: 0.2, gmonth: 0.2 }, { hasGemini: true }).today, /유료 키 기준/);
  assert.deepEqual(costSplit({ usd: 0, pages: 0, gusd: 0, gpages: 0, month: 0, gmonth: 0 }), { today: '', month: '' });
});

test('GPT 몫은 Claude 몫에서 빠지고 따로 보임', () => {
  const c = costSplit({ usd: 0.5, pages: 6, gusd: 0, gpages: 2, ousd: 0.2, opages: 2, month: 2, gmonth: 0, omonth: 0.7 }, { tier: 'free', hasGemini: true, hasGpt: true });
  assert.equal(c.today, 'Claude 2쪽, 쪽당 약 218원\nGemini 2쪽, 무료\nGPT 2쪽, 쪽당 약 145원');
  assert.equal(c.month, 'Claude $1.30 · Gemini 무료 · GPT $0.70');
});

test('키 종류를 알면 이번 달 Gemini 기록을 한 번만 맞춤', () => {
  const at = Date.parse('2026-12-20T03:00:00Z');
  const g = { pid: 'A', at, model: 'gemini-helium', usd: 0.02 };
  const log = [g, { ...g, tier: 'unknown' }, { ...g, pid: 'B' }, { ...g, at: Date.parse('2026-11-20T03:00:00Z') }, { ...g, model: 'claude-opus-5-6', usd: 0.1 }];
  const opt = { pid: 'A', month: '2026-12', dayOf: (t) => new Date(t).toISOString().slice(0, 10) };
  const f = settleGemini(log, { ...opt, tier: 'free' });
  near(f.days['2026-12-20'].usd, -0.04, 1e-9);
  near(f.days['2026-12-20'].gusd, -0.02, 1e-9);
  assert.equal(f.days['2026-12-20'].gpages, 1);
  assert.deepEqual(f.log.slice(2), log.slice(2), '다른 계정·지난달·Claude 기록은 그대로');
  assert.deepEqual(settleGemini(f.log, { ...opt, tier: 'free' }).days, {}, '두 번 빼지 않음');
  const p = settleGemini(log, { ...opt, tier: 'paid' });
  assert.deepEqual(p.days, { '2026-12-20': { usd: 0, gusd: 0.02, gpages: 1 } });
  assert.deepEqual(settleGemini(log, { ...opt, tier: 'unknown' }).days, {});
});
