// 마이픽 마이페이지 읽기: 최근 책의 검수 상태, 책을 안 줄 때의 알림
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { latestBook, isDoneTodayNotice } from '../app/lib/mypage.js';

test('마이페이지: 가장 최근 책의 결과 (완료여야 새 책을 받음)', () => {
  const h = readFileSync(new URL('./fixtures/mypage_book.html', import.meta.url), 'utf8');
  assert.deepEqual(latestBook(h), { title: '영화관에서 듣는 클래식', result: '완료요청', waiting: true });
  assert.equal(latestBook(h.replace(/완료요청/g, '작업중')).waiting, true);
  assert.deepEqual(latestBook(h.replace(/완료요청/g, '완료<br>(2026.12.15)')), { title: '영화관에서 듣는 클래식', result: '완료', waiting: false });
  assert.equal(latestBook('<table><tbody></tbody></table>'), null, '아직 한 권도 안 했으면 없음');
});

test('마이픽이 책을 안 줄 때의 WP517 알림', () => {
  assert.ok(isDoneTodayNotice('작업 요청 완료한 도서 입니다.\n빠른 시간안에 검토 하겠습니다.\n- 오류 코드 : WP517 [Windows | Chrome | PC]'));
  assert.ok(!isDoneTodayNotice('동의해 주세요'));
});
