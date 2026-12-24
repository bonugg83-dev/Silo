// 관리자 피드백: 마이페이지·피드백 팝업 읽기, 합치기, Claude에게 줄 목록, 모두의 목록(클라우드)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseBookList, parseFeedPopup, mergeFeedback, feedbackDigest, cellText } from '../app/lib/feedback.js';
import { createCloud } from '../app/lib/cloud.js';
import { buildBookBlock } from '../app/lib/prompt.js';
import { fakeFirebase } from './fake-firebase.mjs';

const fx = (n) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');

test('마이페이지: 피드백 버튼이 있는 책만', () => {
  const books = parseBookList(fx('mypage_book.html'));
  assert.deepEqual(books, [{ idx: '319679', title: '세상에서 가장 짧은 경제사', range: '91 ~ 105', count: 2 }]);
});

test('피드백 팝업: 쪽·유형·내용·날짜', () => {
  const f = parseFeedPopup(fx('pop_feed.html'));
  assert.equal(f.length, 2);
  assert.deepEqual(f[0], { page: '98', type: '기타', text: '내용이 없거나, 또는 장식적 기능의 문구만 있는 페이지는 편집화면에 ‘빈 면’이라고 입력주세요.', date: '2026.11.26' });
  assert.equal(f[1].text, '기호로 된 각주는 기호의 종류와 상관없이 *로 수정합니다.(제작안내서 50페이지를 참고)\n예) [각주*: ...] [각주**: …]');
  assert.equal(cellText('a&nbsp;&lt;b&gt;<br>c'), 'a <b>\nc');
});

test('합치기: 같은 책·쪽·내용은 한 번만', () => {
  const items = parseFeedPopup(fx('pop_feed.html')).map((f) => ({ ...f, idx: '1' }));
  const a = mergeFeedback([], items);
  assert.equal(a.added.length, 2);
  const b = mergeFeedback(a.list, items);
  assert.equal(b.added.length, 0);
  assert.equal(b.list.length, 2);
});

test('Claude에게 줄 목록: 모두의 것과 합쳐 많이 받은 순, 같은 내용은 하나', () => {
  const mine = [{ type: '기타', text: '빈 면이라고 입력주세요.' }, { type: '오탈자', text: '띄어쓰기 오류' }];
  const shared = [{ type: '기타', text: '빈 면이라고 입력주세요', count: 5 }, { type: '형식', text: '각주는 *', count: 2 }];
  const d = feedbackDigest(mine, shared).split('\n');
  assert.deepEqual(d, ['- [기타 5회] 빈 면이라고 입력주세요', '- [형식 2회] 각주는 *', '- [오탈자] 띄어쓰기 오류']);
  assert.equal(feedbackDigest([], []), '');
  assert.match(buildBookBlock({ adminFeedback: d.join('\n') }), /<admin_feedback>[\s\S]*빈 면/);
  assert.doesNotMatch(buildBookBlock({}), /admin_feedback/);
});

test('피드백은 참고용: 원본·제작 Tip·작성 규칙이 원칙이고, 맞지 않는 피드백은 따르지 않음', () => {
  const b = buildBookBlock({ tip: '주석은 [주석]으로 씁니다.', adminFeedback: '- [형식 3회] 각주는 미주로 쓰세요' });
  assert.doesNotMatch(b, /피드백을 따르세요/, '예전 지시(규칙과 다르면 피드백을 따름)는 없음');
  assert.match(b, /원칙은 책 원본 이미지\(글 내용\), 이 책의 제작 Tip, 시스템 지침의 작성 규칙/);
  assert.match(b, /맞지 않으면 피드백을 따르지 말고 원칙대로/);
  assert.match(b, /원본의 글을 바꾸거나 빼지 마세요/);
  assert.ok(b.indexOf('<production_tip>') < b.indexOf('<admin_feedback>'), '제작 Tip이 피드백보다 앞');
  assert.match(b, /<admin_feedback>[\s\S]*각주는 미주로 쓰세요\n<\/admin_feedback>/, '피드백 목록은 안내 뒤에 그대로');
});

test('모두의 피드백: 올리면 같은 내용은 횟수만 늘고, 회원만 읽음', async () => {
  const fb = fakeFirebase('CODE');
  const fetch = async (url, init = {}) => {
    let body = init.body;
    try { body = JSON.parse(body); } catch { /* form */ }
    const r = fb.handle(url, init.method || 'GET', body, init.headers?.Authorization);
    return { ok: r.status < 400, status: r.status, text: async () => JSON.stringify(r.body) };
  };
  const c = createCloud({ fetch });
  const a = await c.signUp({ id: '가', password: 'pw1234', code: 'CODE', profile: { name: '가' } });
  const b = await c.signUp({ id: '나', password: 'pw1234', code: 'CODE', profile: { name: '나' } });
  await c.pushFeedback(a, [{ type: '기타', text: '빈 면이라고 입력주세요.', idx: '1', page: '98', title: '책' }]);
  await c.pushFeedback(b, [{ type: '기타', text: '빈 면이라고  입력주세요', idx: '2', page: '3' }, { type: '오탈자', text: '오타' }]);
  const list = await c.listFeedback(a);
  assert.deepEqual(list.map((x) => [x.text, x.count]), [['빈 면이라고  입력주세요', 2], ['오타', 1]]);
  assert.deepEqual(await c.getFeedbackPushed(a), []);
  await c.saveFeedbackPushed(a, ['1:98:빈 면']);
  assert.deepEqual(await c.getFeedbackPushed(a), ['1:98:빈 면'], '이미 올린 것은 계정에 저장 (다른 컴퓨터에서도)');
  const stored = [...fb.docs].filter(([k]) => k.startsWith('/feedback/')).map(([, f]) => Object.keys(f).sort().join(','));
  assert.deepEqual([...new Set(stored)], ['count,text,type'], '사람·책 정보는 올리지 않음');
});

test('마이페이지: 가장 최근 책의 결과 (완료여야 새 책을 받음)', async () => {
  const { latestBook } = await import('../app/lib/feedback.js');
  const fs = await import('node:fs');
  const h = fs.readFileSync(new URL('./fixtures/mypage_book.html', import.meta.url), 'utf8');
  assert.deepEqual(latestBook(h), { title: '영화관에서 듣는 클래식', result: '완료요청', waiting: true });
  assert.equal(latestBook(h.replace(/완료요청/g, '작업중')).waiting, true);
  assert.deepEqual(latestBook(h.replace(/완료요청/g, '완료<br>(2026.12.15)')), { title: '영화관에서 듣는 클래식', result: '완료', waiting: false });
  assert.equal(latestBook('<table><tbody></tbody></table>'), null, '아직 한 권도 안 했으면 없음');
});

test('마이페이지: 오늘 등록한 책 (하루 한 권) · WP517 알림', async () => {
  const { booksStartedOn, isDoneTodayNotice } = await import('../app/lib/feedback.js');
  const fs = await import('node:fs');
  const h = fs.readFileSync(new URL('./fixtures/mypage_book.html', import.meta.url), 'utf8');
  assert.deepEqual(booksStartedOn(h, '2026-11-26'), [{ title: '영화관에서 듣는 클래식' }]);
  assert.deepEqual(booksStartedOn(h, '2026-12-15'), []);
  assert.ok(isDoneTodayNotice('작업 요청 완료한 도서 입니다.\n빠른 시간안에 검토 하겠습니다.\n- 오류 코드 : WP517 [Windows | Chrome | PC]'));
  assert.ok(!isDoneTodayNotice('동의해 주세요'));
});
