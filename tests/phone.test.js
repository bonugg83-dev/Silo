// 핸드폰 화면(lib/phone.js)의 계산: 볼 말과 이유, 쪽마다 한 칸인 줄
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markList, runCells, leftText, PHONE } from '../app/lib/phone.js';

test('볼 말은 글 순서로 앞뒤 글과 함께, 자리가 없는 이유는 뒤로', () => {
  const text = '첫 줄이다.\n마을 사람들은 이 강을 한내(漢川)라고 불렀다. 물이 맑습니다.';
  const list = markList(text, [
    { cls: 'warn', text: '쪽 번호 추정', quote: '' },
    { cls: 'warn', text: '[불확실한 글자] 글자가 흐려요', quote: '맑습니다' },
    { cls: 'review', text: '[불확실한 글자] 한자가 달라요', quote: '한내(漢川)' },
  ]);
  assert.deepEqual(list.map((m) => m.word || ''), ['한내(漢川)', '맑습니다', '']);
  assert.equal(list[0].red, true);
  assert.equal(list[0].why, '한자가 달라요');
  assert.ok(!/첫 줄/.test(list[0].before) && list[0].before.endsWith('강을 '));
  assert.equal(list[1].before, '물이 ');
  assert.equal(list[2].page, true);
});

test('고쳐서 글에 없는 말도 무엇이었는지 보임', () => {
  assert.equal(markList('다른 글', [{ cls: 'review', text: '이유', quote: '없는 말' }])[0].word, '없는 말');
});

test('쪽마다 한 칸, 쪽이 많거나 범위를 모르면 그리지 않음', () => {
  const pages = { 1: { issues: [] }, 2: { issues: [{ cls: 'review' }] }, 3: { issues: [{ cls: 'warn' }] } };
  assert.deepEqual(runCells(1, 5, pages, 4), ['done', 'red', 'yellow', 'now', '']);
  assert.deepEqual(runCells(1, 200, pages, 4), []);
  assert.deepEqual(runCells(NaN, 5, pages, 4), []);
  assert.equal(leftText(3720), '1시간 2분 남음');
  assert.equal(leftText(null), '');
  assert.equal(PHONE, false);
});
