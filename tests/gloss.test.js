// 빠진 한자·일본어 병기 찾기와 (□□) 되살리기 (이름·제목 뒤에 작은 글씨로 붙은 병기를 AI가 빠뜨린 경우)
import test from 'node:test';
import assert from 'node:assert/strict';
import { findMissingGlosses, restoreKanaGlosses } from '../app/lib/omission.js';
import { SYSTEM_PROMPT, buildVerifyMessage } from '../app/lib/prompt.js';

// 쪽 OCR: 머리말(첫 줄)과 쪽 번호(끝 줄) 사이에 본문, 병기는 작은 글씨라 한글에 바로 붙어 나옴
const OCR = [
  '음악의 바다 그리고 산의 노래를 찾아서 떠난 여행 이야기 제3장 ウタの道',
  '이 앨범은 그해 발매되었는데 이듬해 그는 민화를 노래로 만든 기획 앨범《바다의 노래',
  '와 산의 신들海の歌と山の神々》에 참여하게 된다. 여기서는 가수 무라카미 하루키村上春樹가',
  '가사를 쓰고, 다나카 미치코田中道子의 밴드 Sugar Babe, 사토 노부佐藤ノヴ의 연주가 더해졌다.',
  '아칸 코탄',
  '〈우타레우타ウタレウタ〉',
  '〈두루미丹頂鶴〉',
  '91',
].join('\n');

// AI가 병기를 모두 빠뜨린 결과
const DROPPED = [
  '이 앨범은 그해 발매되었는데 이듬해 그는 민화를 노래로 만든 기획 앨범 《바다의 노래와 산의 신들》에 참여하게 된다. 여기서는 가수 무라카미 하루키가 가사를 쓰고, 다나카 미치코의 밴드 Sugar Babe, 사토 노부의 연주가 더해졌다.',
  '[사진] 아칸 코탄 〈우타레우타〉',
  '@@i',
  '〈두루미〉',
  '[사진 끝]',
].join('\n');

// 안내서대로 쓴 결과
const GOOD = [
  '이 앨범은 그해 발매되었는데 이듬해 그는 민화를 노래로 만든 기획 앨범 《바다의 노래와 산의 신들(□□)》에 참여하게 된다. 여기서는 가수 무라카미 하루키(村上春樹)가 가사를 쓰고, 다나카 미치코(田中道子)의 밴드 Sugar Babe, 사토 노부(□□)의 연주가 더해졌다.',
  '[사진] 아칸 코탄 〈우타레우타(□□)〉',
  '@@i',
  '〈두루미(丹頂鶴)〉',
  '[사진 끝]',
].join('\n');

test('빠진 병기 찾기: 한자·일본어 병기를 빠뜨리면 모두 찾음 (머리말의 일본어는 뺌)', () => {
  const miss = findMissingGlosses(OCR, DROPPED);
  assert.deepEqual(miss.map((g) => [g.before, g.foreign, g.kana]), [
    ['신들', '海の歌と山の神々', true],
    ['하루키', '村上春樹', false],
    ['미치코', '田中道子', false],
    ['노부', '佐藤ノヴ', true],
    ['우타레우타', 'ウタレウタ', true],
    ['두루미', '丹頂鶴', false],
  ]);
  assert.deepEqual(findMissingGlosses(OCR, GOOD), []);
});

test('빠진 병기 찾기: 있는 것으로 보는 경우', () => {
  // 제작 Tip 등으로 가나를 원본대로 쓴 것, 한자는 두고 가나만 □□로 쓴 것
  assert.deepEqual(findMissingGlosses('사토 노부佐藤ノヴ의 연주가 더해졌다.\n끝', '사토 노부(佐藤ノヴ)의 연주가 더해졌다.\n끝'), []);
  assert.deepEqual(findMissingGlosses('본문 첫 줄입니다 아주 긴 문장으로 머리말이 아닙니다.\n사토 노부佐藤ノヴ의 연주가 더해졌다.\n끝', '본문.\n사토 노부(佐藤□□)의 연주가 더해졌다.'), []);
  // OCR이 작은 한자를 한 자 틀리게 읽은 것
  assert.deepEqual(findMissingGlosses('본문 첫 줄입니다 아주 긴 문장으로 머리말이 아닙니다.\n가수 무라카미 하루키村上春榭가 노래했다.\n끝.', '본문.\n가수 무라카미 하루키(村上春樹)가 노래했다.'), []);
  // 줄표를 一로 잘못 읽은 것, 음이 다른 한 글자 한자(OCR 잡음)
  assert.deepEqual(findMissingGlosses('본문 첫 줄입니다 아주 긴 문장으로 머리말이 아닙니다.\n밤이여一오라 그리고 가人나\n끝.', '본문.\n밤이여―오라 그리고 가나'), []);
  // 앞 낱말이 결과에 없으면(고쳐 쓴 곳) 자리를 몰라 보지 않음
  assert.deepEqual(findMissingGlosses('본문 첫 줄입니다 아주 긴 문장으로 머리말이 아닙니다.\n스시すし를 먹었다.\n끝.', '본문.\n초밥을 먹었다.'), []);
});

test('(□□) 되살리기: 가나가 든 병기만 OCR 자리대로 넣고 한자는 남김', () => {
  const miss = findMissingGlosses(OCR, DROPPED);
  const r = restoreKanaGlosses(DROPPED, miss);
  assert.ok(r.text.includes('《바다의 노래와 산의 신들(□□)》'));
  assert.ok(r.text.includes('사토 노부(□□)의 연주'));
  assert.ok(r.text.includes('[사진] 아칸 코탄 〈우타레우타(□□)〉'));
  assert.deepEqual(r.restored.map((g) => g.before), ['신들', '노부', '우타레우타']);
  assert.deepEqual(r.left.map((g) => g.snippet), ['하루키村上春樹', '미치코田中道子', '두루미丹頂鶴']);
  // 되살린 뒤에는 일본어 병기가 더 빠진 것으로 나오지 않음
  assert.deepEqual(findMissingGlosses(OCR, r.text).map((g) => g.kana), [false, false, false]);
});

test('(□□) 되살리기: 자리를 하나로 못 정하면 넣지 않음, 더 긴 낱말에는 붙이지 않음', () => {
  const g = { before: '스시', foreign: 'すし', kana: true, next: '', snippet: '스시すし' };
  // OCR 뒤 글자로 가릴 수 없는 두 곳
  assert.deepEqual(restoreKanaGlosses('스시 먹고 스시 또', [g]).left, [g]);
  // 뒤 글자가 맞는 한 곳
  const g2 = { ...g, next: '를먹' };
  assert.equal(restoreKanaGlosses('스시가 좋다. 스시를 먹었다.', [g2]).text, '스시가 좋다. 스시(□□)를 먹었다.');
  // 노부 → 노부부 (더 긴 낱말) 에는 넣지 않음
  const g3 = { before: '노부', foreign: '佐藤ノヴ', kana: true, next: '의연', snippet: '노부佐藤ノヴ' };
  assert.equal(restoreKanaGlosses('노부부가 왔다. 사토 노부의 연주', [g3]).text, '노부부가 왔다. 사토 노부(□□)의 연주');
  // 한자 병기는 넣지 않음
  const k = { before: '하루키', foreign: '村上春樹', kana: false, next: '가', snippet: '하루키村上春樹' };
  assert.deepEqual(restoreKanaGlosses('하루키가', [k]), { text: '하루키가', restored: [], left: [k] });
});

test('2차 검수: 빠진 병기 목록과 넣는 법을 알려 줌', () => {
  const miss = findMissingGlosses(OCR, DROPPED);
  const t = buildVerifyMessage({}, DROPPED, [], [], { full: false, glosses: miss });
  assert.match(t, /<missing_glosses>\n1\. “신들” 뒤: 海の歌と山の神々\n2\. “하루키” 뒤: 村上春樹/);
  assert.match(t, /가나가 들어 있으면 \(□□\)/);
  assert.match(t, /작은 글씨로 붙은 한자·일본어 병기가 초안에 빠졌으면/);
  assert.doesNotMatch(buildVerifyMessage({}, DROPPED, [], [], { full: false }), /<missing_glosses>/);
});

test('프롬프트: 작은 글씨 병기는 루비가 아니라 병기', () => {
  assert.ok(SYSTEM_PROMPT.includes('루비가 아니라 원어 병기'));
  assert.ok(SYSTEM_PROMPT.includes('무라카미 하루키(村上春樹)가'));
  assert.ok(SYSTEM_PROMPT.includes('《바다의 노래(□□)》'));
  assert.ok(SYSTEM_PROMPT.includes('이름·제목 뒤에 작게 붙은 한자·일본어·영문 병기까지'));
});
