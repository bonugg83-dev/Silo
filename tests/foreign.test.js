// 일본어·한자 외국어 인식 (제작 안내서 6장 ②, 11장)
import test from 'node:test';
import assert from 'node:assert/strict';
import { bracketGlosses, readsAs, hanjaReadings, stripForeign } from '../app/lib/foreign.js';
import { applyRules } from '../app/lib/rules.js';
import { findOmissions, tooShort } from '../app/lib/omission.js';
import { disagreements } from '../app/lib/diff.js';
import { alignHeadings, dropGloss } from '../app/lib/headings.js';
import { SYSTEM_PROMPT, buildVerifyMessage } from '../app/lib/prompt.js';

const gloss = (s) => bracketGlosses(s).text;

test('한자 음: 두음법칙·활음조·호환 한자', () => {
  assert.ok(readsAs('國家', '국가'));
  assert.ok(readsAs('金九', '김구'));
  assert.ok(readsAs('李', '이'));
  assert.ok(readsAs('女', '여'));
  assert.ok(readsAs('論', '논'));
  assert.ok(readsAs('困難', '곤란'));
  assert.ok(readsAs('許諾', '허락'));
  assert.ok(readsAs('金', '김')); // 호환 한자 金
  assert.ok(!readsAs('論', '온'));
  assert.ok(!readsAs('國家', '국'));
  assert.ok(!readsAs('親民', '사랑'));
  assert.ok(!readsAs('', ''));
  assert.ok(hanjaReadings('金').includes('김'));
  assert.deepEqual(hanjaReadings('가'), []);
});

test('같은 뜻 병기: 한글 뒤 같은 음 한자는 소괄호로', () => {
  assert.equal(gloss('국가國家의 탄생'), '국가(國家)의 탄생');
  assert.equal(gloss('근대국가國家의 형성'), '근대국가(國家)의 형성');
  assert.equal(gloss('김구 金九는 말했다'), '김구(金九)는 말했다');
  assert.equal(gloss('유가 儒家의 사상'), '유가(儒家)의 사상');
  assert.equal(gloss('국가·민족國家·民族의'), '국가·민족(國家·民族)의');
  assert.equal(gloss('[각주1: 국가國家의 뜻]'), '[각주1: 국가(國家)의 뜻]');
  assert.equal(gloss('@@[국가國家의 탄생'), '@@[국가(國家)의 탄생');
  assert.deepEqual(bracketGlosses('국가國家').changes, [{ from: '국가國家', to: '국가(國家)' }]);
});

test('같은 뜻 병기가 아니면 그대로 (안내서 11장: 天人一體, 儒家…)', () => {
  for (const s of [
    '天人一體',
    '儒家, 道家, 法家의 사상',
    '이들은 儒家의 사상을',
    '『19세기 美詩』',
    '지금 金값이 올랐다', // 띄어 쓴 한 글자 한자
    '이 理는 氣와 다르다',
    '‘백성을 사랑한다’親民', // 음이 다른 병기는 AI가 원본을 보고 묶는다
    '국가(國家)의 탄생', // 이미 괄호
    '(미도리마치 □□-□□, 녹정 綠町)', // 괄호 안은 겹치지 않음
    '@@t\n국가 國家\n유가 儒家\nt@@', // 표 칸
    '그는 □□라고 말했다', // 홀로 쓴 □□
    '스시 □□', // 띄어 쓴 □□는 병기인지 알 수 없음
  ]) assert.equal(gloss(s), s, s);
});

test('한글에 붙은 □□(가나 등을 줄인 자리)는 소괄호로', () => {
  assert.equal(gloss('스시□□를 먹었다'), '스시(□□)를 먹었다');
  assert.equal(gloss('미도리마치□□-□□에서'), '미도리마치(□□-□□)에서');
  assert.equal(gloss('스시(□□)'), '스시(□□)');
});

test('비교용 외국어 빼기: 가나가 든 구절·알파벳이 아닌 문자·□', () => {
  assert.equal(stripForeign('스시すし'), '스시');
  assert.equal(stripForeign('東京に行く'), '');
  assert.equal(stripForeign('東京'), '東京'); // 한자만 쓴 낱말은 남김
  assert.equal(stripForeign('모스크바 Москва'), '모스크바 ');
  assert.equal(stripForeign('□□와 □□'), '와 ');
});

test('작성 규칙: 외국어 줄과 일본어', () => {
  const fix = (s, o) => applyRules(s, o).text;
  assert.equal(fix('가\n□□\n나'), '가\n□□\n나'); // 장면 전환 ***이 아님
  assert.equal(fix('가\n□□-□□\n나'), '가\n□□-□□\n나');
  assert.equal(fix('가\n◆ ◆ ◆\n나'), '가\n***\n나');
  assert.equal(fix('一つの'), '一つの'); // 일본어 속 一은 줄표가 아님
  assert.equal(fix('天人一體'), '天人一體');
  const r = applyRules('국가國家의 탄생과 스시□□');
  assert.equal(r.text, '국가(國家)의 탄생과 스시(□□)');
  assert.ok(r.changes.some((c) => c.rule === '같은 뜻 병기(한자·□□)를 소괄호로' && c.count === 2));
});

test('누락 검사: 안내서대로 □□로 줄인 일본어는 빠진 것이 아님', () => {
  const ocr = '그는 東京ではすしがとても美味しいです라고 말했다. 그날 저녁 우리는 오래도록 이야기를 나누었다.';
  const res = '그는 □□라고 말했다. 그날 저녁 우리는 오래도록 이야기를 나누었다.';
  assert.deepEqual(findOmissions(ocr, res), []);
  const ko = '가나다라마바사아자차카타파하'.repeat(16);
  const jp = 'あいうえおかきくけこさしすせそ'.repeat(14);
  assert.equal(tooShort(`${ko}\n${jp}`, `${ko}\n□□`), false);
  // 한국어 문장이 빠지면 그대로 잡힘
  assert.deepEqual(findOmissions('첫 문장입니다.\n둘째 문장이 여기에 아주 길게 있습니다.', '첫 문장입니다.'), ['둘째 문장이 여기에 아주 길게 있습니다.']);
});

test('2차 검수 목록: □□로 줄인 곳은 빼고, 한자를 한글로 바꾼 곳은 남김', () => {
  assert.deepEqual(disagreements('스시すしを食べる 맛있다', '스시(□□) 맛있다'), []);
  assert.deepEqual(disagreements('그는 東京에 갔다', '그는 동경에 갔다'), [{ ocr: '東京에', result: '동경에' }]);
});

test('목차 맞추기: 같은 뜻 병기가 한쪽에만 있어도 같은 제목', () => {
  assert.equal(dropGloss('국가國家의 탄생'), '국가의 탄생');
  assert.equal(dropGloss('미국(America)과 나'), '미국과 나');
  assert.equal(dropGloss('인간론(II)'), '인간론(II)');
  assert.equal(dropGloss('한국사(上)'), '한국사(上)');
  assert.equal(dropGloss('天人一體 사상'), '天人一體 사상');
  const toc = '@@[제1부 국가의 탄생 13\n@@{1장 근대 국가(近代國家)의 형성 15';
  const r = alignHeadings('@@{국가(國家)의 탄생\n본문\n@@[1장 근대 국가의 형성', toc);
  assert.equal(r.text, '@@[국가(國家)의 탄생\n본문\n@@{1장 근대 국가의 형성');
});

test('프롬프트: 한자·일본어를 외국어로', () => {
  for (const s of ['## 한자와 외국어', '국가(國家)의', '무라카미 하루키(村上春樹)가', '루비', '天人一體', '《하늘의 노래(□□)》', '노부(□□)의', '東京, 大阪', '신자체', 'OCR에만 보이는 한자·가나']) {
    assert.ok(SYSTEM_PROMPT.includes(s), s);
  }
  assert.equal(SYSTEM_PROMPT.split('글자 수와 상관없이').length - 1, 1); // 일본어와 그 밖의 외국 문자를 한 줄로
  assert.match(buildVerifyMessage({}, '초안', [], [], { full: true }), /5\. 외국어/);
  // 빠진 병기 목록은 보내지 않음 (프로그램이 OCR로 짐작하지 않음)
  assert.doesNotMatch(buildVerifyMessage({}, '초안', [], [], { full: false, zoomed: true }), /missing_glosses/);
});
