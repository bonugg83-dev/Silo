import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMakingList, parseLimitHours, pickBook, decidePick, percentTier, isOpen, explainPick, grabDelayMs } from '../app/lib/bookpick.js';

const LIST = `
<div class="listTypeB"><ul>
  <li><a href="javascript:;" onclick="browserCheck(24874);">
    <div class="book"><span class="arlim2"><span class="altxt"><span>분배완료</span></span></span>
    <div class="img"><img src="/upload/book/cover/a.jpg" alt=""></div></div>
    <div class="tit">운명이 너를 버렸다면 스스로 운명의 목줄을 거머쥐어라</div>
    <div class="grap"><span class="line"><span style="width:100%"></span></span><span class="num">100%</span></div>
  </a></li>
  <li><a href="javascript:;" onclick="browserCheck(24900);">
    <div class="book"><div class="img"><img src="/upload/book/cover/b.jpg" alt=""></div></div>
    <div class="tit">철학 &amp; 삶</div>
    <div class="grap"><span class="line"><span style="width:35%"></span></span><span class="num">35%</span></div>
  </a></li>
</ul></div>`;

test('목록 읽기: 번호, 제목, 완성도, 표시', () => {
  const b = parseMakingList(LIST);
  assert.equal(b.length, 2);
  assert.deepEqual(b[0], { idx: 24874, title: '운명이 너를 버렸다면 스스로 운명의 목줄을 거머쥐어라', percent: 100, badge: '분배완료', cover: '/upload/book/cover/a.jpg' });
  assert.deepEqual([b[1].idx, b[1].title, b[1].percent, b[1].badge], [24900, '철학 & 삶', 35, '']);
  assert.equal(isOpen(b[0]), false);
  assert.equal(isOpen(b[1]), true);
});

test('제한시간 읽기', () => {
  assert.equal(parseLimitHours('<th>제한시간</th><td>5시간</td>'), 5);
  assert.equal(parseLimitHours('<div class="time">제작제한시간<br>3시간</div>'), 3);
  assert.equal(parseLimitHours('제한 시간 : 3시간'), 3);
  assert.equal(parseLimitHours('작업시간 4시간 30분'), 4.5);
  assert.equal(parseLimitHours('지은이 홍길동'), null);
});

test('완성도 구간', () => {
  assert.deepEqual([0, 4, 5, 9, 10, 45, 80, 81, 89, 90, 95, 100].map(percentTier), [0, 0, 2, 2, 2, 2, 2, 1, 1, 0, 0, 0]);
});

const book = (idx, hours, percent, badge = '') => ({ idx, title: `책${idx}`, hours, percent, badge });

test('제한시간이 긴 책이 무조건 먼저', () => {
  assert.equal(pickBook([book(1, 3, 45), book(2, 5, 70), book(3, 4, 40)]).idx, 2);
  // 5시간이 81~89%여도 3시간 좋은 구간보다 먼저
  assert.equal(pickBook([book(1, 3, 45), book(2, 5, 85)]).idx, 2);
});

test('0~4%, 90% 이상은 5시간이어도 안 고름', () => {
  assert.equal(pickBook([book(2, 5, 95), book(3, 3, 50)]).idx, 3);
  assert.equal(pickBook([book(1, 5, 0), book(2, 5, 92)]), null);
});

test('더 긴 책이 아직 5% 미만이면 짧은 책을 잡지 않고 기다림 (5→4→3시간 순서)', () => {
  // 18시 뒤: 3시간짜리가 먼저 12%가 됐어도 5시간짜리가 3%면 기다림
  const d = decidePick([book(1, 5, 3), book(2, 3, 12)]);
  assert.equal(d.pick, null);
  assert.match(d.why, /5시간짜리 「책1」가 아직 3%/);
  // 5시간짜리가 5%를 넘으면 그 책
  assert.equal(pickBook([book(1, 5, 6), book(2, 3, 40)]).idx, 1);
  // 4시간이 고를 수 있고 5시간이 아직 0%면 기다림, 3시간만 0%면 4시간을 잡음
  assert.equal(pickBook([book(1, 5, 0), book(2, 4, 30)]), null);
  assert.equal(pickBook([book(1, 3, 0), book(2, 4, 30)]).idx, 2);
  // 같은 시간짜리가 0%인 건 기다리지 않음
  assert.equal(pickBook([book(1, 5, 0), book(2, 5, 30)]).idx, 2);
  // 90% 이상 긴 책은 더 이상 고를 수 없으니 기다리지 않음
  assert.equal(pickBook([book(1, 5, 95), book(2, 3, 30)]).idx, 2);
  // 아직 고를 책이 없고 5% 미만만 있으면 무엇을 기다리는지 알려 줌
  assert.match(decidePick([book(1, 4, 3), book(2, 5, 1)]).why, /5시간짜리 「책2」가 아직 1%/);
});

test('같은 시간이면 좋은 구간, 그다음 가운데(45%)에 가까운 책', () => {
  assert.equal(pickBook([book(1, 5, 85), book(2, 5, 15)]).idx, 2);
  assert.equal(pickBook([book(1, 5, 12), book(2, 5, 50), book(3, 5, 78)]).idx, 2);
});

test('분배완료·건너뛸 책은 빼고, 제한시간 모르는 책이 있으면 고르지 않음', () => {
  assert.equal(pickBook([book(1, 5, 50, '분배완료'), book(3, 3, 50)]).idx, 3);
  assert.equal(pickBook([book(1, 5, 50), book(2, 4, 50)], { skip: [1] }).idx, 2);
  assert.equal(pickBook([book(2, null, 50), book(3, 3, 50)]), null);
  assert.equal(pickBook([book(2, null, 3), book(3, 3, 50)]), null);
  assert.match(decidePick([book(2, null, 50)]).why, /제한시간을 못 읽은 책이 1권/);
  // 90% 이상·분배완료 책은 시간을 몰라도 상관없음
  assert.equal(pickBook([book(1, null, 95), book(2, null, 50, '분배완료'), book(3, 3, 50)]).idx, 3);
});

test('설명 한 줄', () => {
  assert.equal(explainPick([], null), '지금 가져올 수 있는 책이 없어요');
  assert.match(explainPick([book(1, 5, 0)], null), /5% 미만이거나 90% 이상/);
  assert.equal(explainPick([], book(2, 5, 50)), '「책2」 (5시간, 50%)');
});

test('확인 간격: 평일 18시 전후는 20초, 저녁은 1분, 그 밖은 5분 (한국 시간)', () => {
  const kst = (iso) => new Date(iso + '+09:00');
  assert.equal(grabDelayMs(kst('2026-12-15T18:03:00')), 20000); // 화요일
  assert.equal(grabDelayMs(kst('2026-12-15T17:56:00')), 20000);
  assert.equal(grabDelayMs(kst('2026-12-15T21:00:00')), 60000);
  assert.equal(grabDelayMs(kst('2026-12-15T10:00:00')), 300000);
  assert.equal(grabDelayMs(kst('2026-12-19T18:03:00')), 300000); // 토요일
});

test('책 자동 가져오기 스위치는 계정 서버에 올리지 않음 (기기마다 따로)', async () => {
  const { pickSettings } = await import('../app/lib/cloud.js');
  assert.equal('autoGrab' in pickSettings({ autoGrab: true, verify: true }), false);
});
