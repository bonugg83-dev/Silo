import test from 'node:test';
import assert from 'node:assert/strict';
import { findLinks, putNoteAtMarker, removeNoteLine } from '../app/lib/footnotes.js';

test('다른 쪽 각주: 앞쪽 번호와 다음 쪽 설명을 짝지음', () => {
  const book = { pages: { 10: { footMissing: ['각주3'] }, 11: {} } };
  const made = findLinks(book, 11, [{ label: '각주3', note: '설명' }, { label: '각주9', note: '짝 없음' }]);
  assert.deepEqual(made, [{ label: '각주3', note: '설명', from: 10, to: 11, done: false }]);
  assert.equal(findLinks(book, 11, [{ label: '각주3', note: '설명' }]).length, 0, '같은 연결을 두 번 만들지 않음');
});

test('번호 자리에 설명 넣기, 다음 쪽의 설명 줄 지우기', () => {
  assert.deepEqual(putNoteAtMarker('가나[각주3] 다라', '각주3', '설명 $& 글'), { ok: true, text: '가나[각주3: 설명 $& 글] 다라' });
  assert.equal(putNoteAtMarker('[각주3] [각주3]', '각주3', 'x').ok, false);
  assert.equal(putNoteAtMarker('없음', '각주3', 'x').ok, false);
  assert.deepEqual(removeNoteLine('[각주3: 설명]\n본문', '각주3'), { ok: true, text: '본문' });
  assert.equal(removeNoteLine('본문[각주3: 설명] 계속', '각주3').ok, false, '본문 안의 각주는 지우지 않음');
});

test('번호가 달라도 차례대로 짝지음: 앞쪽 [각주***] ↔ 다음 쪽 맨 위 [각주*: 설명] (Gemini처럼 새 번호를 붙인 경우)', () => {
  const book = { pages: { 78: { footMissing: ['각주***'] }, 79: {} } };
  const made = findLinks(book, 79, [{ label: '각주*', note: '이러한 설정은 …' }]);
  assert.deepEqual(made, [{ label: '각주***', toLabel: '각주*', note: '이러한 설정은 …', from: 78, to: 79, done: false }]);
  // 앞쪽에는 앞쪽 번호로 넣고, 다음 쪽에서는 그 쪽 번호의 줄을 지움
  assert.equal(putNoteAtMarker('‘스메타나’[각주***]에 대한', '각주***', '이러한 설정은 …').text, '‘스메타나’[각주***: 이러한 설정은 …]에 대한');
  assert.equal(removeNoteLine('[각주*: 이러한 설정은 …]\n고, 클래식', '각주*').text, '고, 클래식');
  assert.equal(findLinks(book, 79, [{ label: '각주*', note: 'x' }]).length, 0, '이미 짝지은 번호는 다시 안 씀');
});

test('결과 글에서 직접 찾기: 설명 없는 번호, 맨 위에 따로 있는 설명 줄 (모델이 안 알려 줘도)', async () => {
  const { deriveFootnotes } = await import('../app/lib/footnotes.js');
  // 앞쪽: 본문 속 [각주***] 번호만 → 다음 쪽에 설명
  assert.deepEqual(deriveFootnotes('본문 [각주*: 설명] 그리고 ‘스메타나’[각주***]에 대한').missing, ['각주***']);
  // 다음 쪽: 맨 위 설명 줄만 (본문 속 각주는 아님)
  const d = deriveFootnotes('[각주*: 이러한 설정은 연출적 장치로 해석할 수 있다.]\n고, 클래식 음악을 [각주1: 본문 속]');
  assert.deepEqual(d.orphans, [{ label: '각주*', note: '이러한 설정은 연출적 장치로 해석할 수 있다.' }]);
  assert.deepEqual(d.missing, []);
  // 모델이 알려 준 것은 그대로 두고 더함 (같은 것은 한 번만)
  const e = deriveFootnotes('[각주3: 설명]\n본문[각주4]', ['각주4'], [{ label: '각주3', note: '설명' }]);
  assert.deepEqual(e, { missing: ['각주4'], orphans: [{ label: '각주3', note: '설명' }] });
});

test('모든 각주 모양: 숫자·기호·다른 이름, 여러 개는 차례대로. "[주의]" 같은 글은 각주가 아님', async () => {
  const { deriveFootnotes } = await import('../app/lib/footnotes.js');
  const miss = (t) => deriveFootnotes(t).missing;
  assert.deepEqual(miss('가[각주3] 나[각주12] 다[각주***] 라[각주#] 마[미주5] 바[주석*] 사[주2] 아[각주†]'),
    ['각주3', '각주12', '각주***', '각주#', '미주5', '주석*', '주2', '각주†']);
  assert.deepEqual(miss('[주의] 뜨거움 [주요 내용] [주인공]'), []);
  assert.deepEqual(deriveFootnotes('[주의: 뜨거운 물]\n본문').orphans, [], '맨 위 "[주의: …]"도 각주 설명이 아님');
  assert.deepEqual(deriveFootnotes('[미주5: 설명 가]\n[각주12: 설명 나]\n본문').orphans.map((o) => o.label), ['미주5', '각주12']);
  const book = { pages: { 10: { footMissing: ['각주12', '각주13'] }, 11: {} } };
  const made = findLinks(book, 11, [{ label: '각주1', note: '가' }, { label: '각주2', note: '나' }]);
  assert.deepEqual(made.map((l) => [l.label, l.toLabel]), [['각주12', '각주1'], ['각주13', '각주2']]);
});

test('설명이 다른 쪽에 있는 주석 표시는 노랑: 미주(설명이 책 뒤)·다음 쪽 각주. 앞쪽 번호를 못 찾은 설명은 빨강 그대로', async () => {
  const { isNoteOnOtherPage, softenOtherPageNotes, markUnlinked } = await import('../app/lib/footnotes.js');
  // 프로그램이 다는 표시
  assert.ok(isNoteOnOtherPage('미주3 설명이 다음 쪽에 있음 (자동 모드 끝에 이어 붙임)'));
  assert.ok(isNoteOnOtherPage('[주석] 미주3 설명을 다음 쪽에서 찾지 못함'));
  assert.ok(isNoteOnOtherPage('[주석] 주석12 설명이 배정 범위 밖(다음 쪽)에 있어 잇지 못함'));
  assert.ok(!isNoteOnOtherPage('앞쪽 각주9의 설명 (자동 모드 끝에 앞쪽으로 옮김)'));
  assert.ok(!isNoteOnOtherPage('[주석] 앞쪽에서 각주9 번호를 찾지 못함 (설명은 이 쪽 맨 위에 둠)'));
  assert.ok(!isNoteOnOtherPage('[주석] 각주9 번호가 배정 범위 밖(앞쪽)에 있어 옮기지 못함 (설명은 이 쪽 맨 위에 둠)'));
  // 모델이 직접 다는 표시
  for (const m of ['다음 쪽에 미주가 보이지 않음', '앞쪽 [미주3]의 설명이 이 쪽에 없음', '미주3 설명 없음', '각주2 설명이 다음 쪽에 이어짐', '미주 설명은 책 뒤에 있음']) {
    assert.ok(isNoteOnOtherPage(m), m);
  }
  for (const m of ['각주 번호와 설명의 짝 불분명', '각주 기호 † 판독 어려움', '각주3 설명 일부가 번져 읽기 어려움']) {
    assert.ok(!isNoteOnOtherPage(m), m);
  }

  // 예전 버전이 빨강으로 저장한 검수 기록: 주석 표시만 노랑으로
  const book = {
    pages: {
      5: { issues: [{ cls: 'review', text: '[주석] 미주1 설명을 다음 쪽에서 찾지 못함' }, { cls: 'review', text: '[주석] 다음 쪽에 미주가 보이지 않음' }] },
      6: { issues: [{ cls: 'review', text: '[주석] 앞쪽에서 각주9 번호를 찾지 못함 (설명은 이 쪽 맨 위에 둠)' }] },
      7: { issues: [{ cls: 'review', text: '[배치] 설명이 다른 쪽에 있음' }, { cls: 'review', text: '[불확실한 글자] 다음 쪽 첫 글자 흐림' }] },
    },
    links: [],
  };
  assert.equal(softenOtherPageNotes(book), 2);
  assert.deepEqual(book.pages[5].issues.map((x) => x.cls), ['warn', 'warn']);
  assert.equal(book.pages[6].issues[0].cls, 'review', '앞쪽 번호 못 찾음은 빨강 그대로');
  assert.deepEqual(book.pages[7].issues.map((x) => x.cls), ['review', 'review'], '그림 설명·글자 표시는 그대로');
  assert.equal(softenOtherPageNotes(book), 0, '두 번 해도 같음');

  // 예전 버전이 저장한 "다음 쪽 설명" 표시: 자동 모드 끝에 지움 (미주 책이면 쪽마다 생겨 검수 목록을 도배)
  const b2 = { pages: { 10: { issues: [{ cls: 'review', text: '[주석] 미주4 설명이 다음 쪽에 있음 (자동 모드 끝에 이어 붙임)' }] }, 11: { issues: [] } } };
  markUnlinked(b2);
  assert.deepEqual(b2.pages[10].issues, []);
});

test('미주 책 도배 막기: 각주 잇기 기능이 단 "다음 쪽" 표시만 지우고, 모델이 단 애매한 주석 표시는 남김', async () => {
  const { dropOwnNextNotes } = await import('../app/lib/footnotes.js');
  const book = {
    pages: {
      466: { issues: [{ cls: 'warn', text: '[주석] 주753 설명을 다음 쪽에서 찾지 못함' }] },
      469: { issues: [{ cls: 'warn', text: '[주석] 주754 설명을 다음 쪽에서 찾지 못함' }, { cls: 'review', text: '[주석] 각주 번호와 설명의 짝 불분명' }] },
      470: { issues: [{ cls: 'warn', text: '[주석] 주12 설명이 배정 범위 밖(다음 쪽)에 있어 잇지 못함' }, { cls: 'warn', text: '[주석] 다음 쪽에 미주가 보이지 않음' }] },
      471: { issues: [{ cls: 'review', text: '[주석] 앞쪽에서 각주9 번호를 찾지 못함 (설명은 이 쪽 맨 위에 둠)' }] },
    },
  };
  assert.equal(dropOwnNextNotes(book), 3);
  assert.deepEqual(book.pages[466].issues, []);
  assert.deepEqual(book.pages[469].issues.map((x) => x.text), ['[주석] 각주 번호와 설명의 짝 불분명']);
  assert.deepEqual(book.pages[470].issues.map((x) => x.text), ['[주석] 다음 쪽에 미주가 보이지 않음']);
  assert.equal(book.pages[471].issues.length, 1);
  assert.equal(dropOwnNextNotes(book), 0);
});
