// 책 찾는 시각 여러 개 (lib/waketimes.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TIMES, wakeTimes, nextTime, timeLabel, dueWake } from '../app/lib/waketimes.js';

const T = (hour, minute = 0) => ({ hour, minute });
const kst = (s) => Date.parse(`${s}:00+09:00`);

test('시각 목록: 예전 설정(시각 하나)도 읽고, 이른 순서로, 겹치면 하나만', () => {
  assert.deepEqual(wakeTimes({}), [T(19)]);
  assert.deepEqual(wakeTimes({ hour: 17, minute: 30 }), [T(17, 30)]);
  assert.deepEqual(wakeTimes({ times: [T(18), T(13), T(18)] }), [T(13), T(18)]);
  assert.deepEqual(wakeTimes({ times: [T(25), { hour: 'x' }] }), [T(19)], '이상한 값은 버림');
  assert.equal(wakeTimes({ times: Array.from({ length: 10 }, (_, i) => T(i)) }).length, MAX_TIMES);
});

test('시각 더하기의 처음 값과 글자', () => {
  assert.deepEqual(nextTime([T(13)]), T(14));
  assert.deepEqual(nextTime([T(0, 30), T(23, 30)]), T(1, 30), '이미 있는 시각은 건너뜀');
  assert.deepEqual([T(0, 5), T(12), T(18, 5)].map(timeLabel), ['오전 12:05', '오후 12:00', '오후 6:05']);
});

test('정한 시각마다 한 번씩, 1시간 안에만, 평일에만 시작', () => {
  const ts = [T(13), T(18)];
  assert.equal(dueWake(ts, '', kst('2026-12-24T12:59')), '');
  const a = dueWake(ts, '', kst('2026-12-24T13:00'));
  assert.equal(a, '2026-12-24 13:00');
  assert.equal(dueWake(ts, a, kst('2026-12-24T13:20')), '', '이미 시작함');
  assert.equal(dueWake(ts, '', kst('2026-12-24T14:00')), '', '1시간이 지나면 시작하지 않음');
  const b = dueWake(ts, a, kst('2026-12-24T18:00'));
  assert.equal(b, '2026-12-24 18:00', '다음 시각에 새로 시작');
  assert.equal(dueWake([T(18), T(18, 30)], '2026-12-24 18:30', kst('2026-12-24T18:40')), '');
  assert.equal(dueWake([T(18)], '2026-12-24 18:30', kst('2026-12-24T18:40')), '', '늦은 시각을 지워도 앞 시각이 다시 시작하지 않음');
  assert.equal(dueWake(ts, b, kst('2026-12-26T13:00')), '', '토요일');
  assert.equal(dueWake(ts, '2026-12-24', kst('2026-12-24T18:00')), '2026-12-24 18:00', '예전 표시(날짜만)');
});
