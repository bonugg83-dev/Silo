// 빠진 한자·일본어 병기 찾기 (이름·제목 뒤에 작은 글씨로 붙은 병기를 AI가 빠뜨린 경우), OCR 잡음은 병기로 보지 않기
import test from 'node:test';
import assert from 'node:assert/strict';
import { findMissingGlosses } from '../app/lib/omission.js';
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

test('빠진 병기 찾기: OCR이 한글을 외국 문자로 잘못 읽은 것은 병기로 보지 않음', () => {
  const head = '본문 첫 줄입니다 아주 긴 문장으로 머리말이 아닙니다.\n';
  // 가나 한 글자 (조사 "에"를 へ로)
  assert.deepEqual(findMissingGlosses(`${head}우리는 학교へ 갔다.\n끝.`, '본문.\n우리는 학교에 갔다.'), []);
  // 한자·가나가 없는 외국 문자 (키릴 문자 등)
  assert.deepEqual(findMissingGlosses(`${head}그날 바람Пи 불었다.\n끝.`, '본문.\n그날 바람이 불었다.'), []);
  // 한글 몇 글자를 가나·한자 여러 자로 잘못 읽은 것: 결과에서 앞 낱말과 뒤 글자 사이에 한글이 있음
  assert.deepEqual(findMissingGlosses(`${head}그는 사랑ハロ니다 말했다.\n끝.`, '본문.\n그는 사랑합니다 말했다.'), []);
  assert.deepEqual(findMissingGlosses(`${head}마음이 편安心했다.\n끝.`, '본문.\n마음이 편안했다.'), []);
  // 진짜 병기가 빠진 것은 그대로 찾음
  assert.deepEqual(findMissingGlosses(`${head}사토 노부佐藤ノヴ의 연주가 더해졌다.\n끝.`, '본문.\n사토 노부의 연주가 더해졌다.').map((g) => g.foreign), ['佐藤ノヴ']);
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
