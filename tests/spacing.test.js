// 띄어쓰기가 통째로 깨진 글 찾기 (2026-12-29 재제작 통보를 받은 쪽)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { brokenSpacing, spreadRun, brokenPages } from '../app/lib/spacing.js';
import { applyRules } from '../app/lib/rules.js';
import { isLimitError } from '../app/lib/routing.js';

const OK = '어제는 비가 많이 와서 집에 있었다. 창밖을 보니 고양이 한 마리가 처마 밑에서 비를 피하고 있었다(3년 전에도 그랬다).\n'
  + '나는 우산을 들고 나가 그 고양이에게 먹을 것을 조금 주었다. 고양이는 한참 나를 보다가 천천히 다가와 먹기 시작했다.\n'
  + '비가 그친 뒤에도 고양이는 떠나지 않았고, 할 수 없이 나는 문을 조금 열어 두었다. 그 뒤로 우리는 함께 살게 되었다.';
const SPREAD = OK.replace(/([가-힣])(?=[가-힣)])/g, '$1 ');

test('글자마다 띄어 쓴 쪽: 규칙 교정을 거쳐도 잡음', () => {
  assert.equal(brokenSpacing(SPREAD), 'spread');
  assert.equal(brokenSpacing(applyRules(SPREAD).text), 'spread');
});
test('모두 붙여 쓴 쪽', () => assert.equal(brokenSpacing(OK.replace(/ /g, '')), 'joined'));
test('바른 글과 짧은 글은 그대로', () => {
  assert.equal(brokenSpacing(OK), '');
  assert.equal(spreadRun(OK), '');
  assert.equal(brokenSpacing('머 리 말'), '');
  assert.equal(brokenSpacing(''), '');
  assert.equal(brokenSpacing(undefined), '');
  assert.equal(brokenSpacing(readFileSync(new URL('../README.md', import.meta.url), 'utf8')), '');
});
test('한 문단만 깨진 쪽은 그 구절을 찾음', () => {
  const [a, b, c] = OK.split('\n');
  const t = [a, b.replace(/([가-힣])(?=[가-힣])/g, '$1 '), c].join('\n');
  const q = spreadRun(t);
  assert.ok(q.startsWith('나 는 우 산 을'));
  assert.ok(t.includes(q));
});
test('깨진 쪽 번호, 다음 AI로 넘기기', () => {
  assert.deepEqual(brokenPages({ 21: { text: SPREAD }, 20: { text: OK }, 9: { text: SPREAD }, 22: {} }), [9, 21]);
  assert.ok(isLimitError(Object.assign(new Error('x'), { badSpacing: true })));
});
