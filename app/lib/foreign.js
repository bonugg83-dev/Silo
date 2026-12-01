// 외국어(한자·일본어·그 밖의 외국 문자)를 알아보고, 같은 뜻 병기를 소괄호로 묶는다.
// 제작 안내서 6장 ②: 같은 뜻의 한글, 영어/한자/기타 외국어가 병기되었을 경우 소괄호로 묶어준다.
// 제작 안내서 11장: 한자는 원본대로(병기가 아닌 天人一體, 儒家… 는 괄호 없이 그대로),
//   알파벳 기반이 아닌 외국어(일본어 히라가나, 아랍어, 키릴 문자 등)는 글자 수와 상관없이 □□.
// 병기인지는 AI가 원본을 보고 가린다. 여기서는 틀릴 수 없는 경우만 고친다(AI 호출 없음):
//   - 한글 바로 뒤에 붙은 한자가 그 한글과 음이 같음: 국가國家 → 국가(國家), 근대국가國家 → 근대국가(國家)
//   - 한 칸 띄어 쓴 두 글자 이상의 한자가 앞 한글 낱말 전체와 음이 같음: 김구 金九 → 김구(金九)
//   - 한글에 붙어 있는 □□(가나 등을 줄인 자리): 스시□□ → 스시(□□)
// 이미 소괄호 안이면 괄호를 겹치지 않고(안내서 예: (미도리마치 □□-□□, … 녹정 綠町)),
// 표(@@t…t@@) 안은 칸 사이가 띄어쓰기라 건드리지 않는다.
import { HANJA_READINGS } from './hanja-table.js';

const HANGUL = '가-힣';
/** 한자: CJK 통합 한자, 확장 A, 호환 한자 */
export const HAN = '㐀-䶿一-鿿豈-﫿';
/** 일본어 가나: 히라가나, 가타카나(장음 부호 ー, 가운뎃점 ・ 포함), 가타카나 확장, 반각 가타카나 */
export const KANA = '぀-ゟ゠-ヿㇰ-ㇿｦ-ﾟ';
/**
 * 그 밖에 알파벳 기반이 아닌 외국 문자: 키릴, 아르메니아, 히브리, 아랍, 시리아, 타나, 인도계(데바나가리~싱할라),
 * 태국, 라오, 티베트, 미얀마, 조지아, 에티오피아, 크메르, 몽골. 그리스 문자는 수식에 쓰여 넣지 않는다.
 */
export const OTHER = 'Ѐ-ԯԱ-֏֑-׿؀-ۿ܀-ݏݐ-ݿހ-޿'
  + 'ࢠ-ࣿऀ-෿฀-๿຀-໿ༀ-࿿က-႟Ⴀ-ჿሀ-᎟'
  + 'ក-៿᠀-᢯יִ-ﭏﭐ-﷿ﹰ-﻿';
/** 알파벳이 아닌 외국어를 줄여 쓰는 자리 (안내서 11장: 글자 수와 상관없이 네모 두 개) */
export const BOX = '□□';

let table = null;
function readingTable() {
  if (table) return table;
  table = new Map();
  for (const group of HANJA_READINGS.split('|')) {
    const r = group[0];
    for (const c of group.slice(1)) table.set(c, (table.get(c) || '') + r);
  }
  return table;
}

/** 한자 한 글자의 한글 음들 (예: 金 → ['금', '김']). 모르는 글자는 빈 배열. 호환 한자(金 U+F90A 등)도 읽는다. */
export function hanjaReadings(ch) {
  const r = readingTable().get(String(ch ?? '').normalize('NFC'));
  return r ? [...r] : [];
}

// ㅑ ㅕ ㅖ ㅛ ㅠ ㅣ (중성 번호)
const YOT = new Set([2, 6, 7, 12, 17, 20]);
/** 음 하나가 실제 글에서 날 수 있는 모양: 두음법칙(리→이, 라→나, 녀→여, 률→율)과 활음조(곤란 困難, 허락 許諾) */
function sounds(syl) {
  const code = syl.charCodeAt(0) - 0xAC00;
  const L = Math.floor(code / 588);
  const rest = code % 588;
  const out = [syl];
  if (L !== 2 && L !== 5) return out; // ㄴ, ㄹ만
  for (const l of [2, 5, 11]) { // ㄴ, ㄹ, ㅇ
    if (l === L || (l === 11 && !YOT.has(Math.floor(rest / 28)))) continue;
    out.push(String.fromCharCode(0xAC00 + l * 588 + rest));
  }
  return out;
}

/** 한자들을 그 한글로 읽을 수 있는지 (글자마다 음 하나가 맞아야 함). 예: readsAs('國家', '국가') */
export function readsAs(hanja, hangul) {
  const hs = [...String(hanja ?? '')];
  const gs = [...String(hangul ?? '')];
  if (!hs.length || hs.length !== gs.length) return false;
  return hs.every((c, i) => hanjaReadings(c).some((r) => sounds(r).includes(gs[i])));
}

// 한글 낱말(가운뎃점으로 이은 것 포함) + 공백 없음/한 칸 + 한자(가운뎃점으로 이은 것 포함)
const HAN_GLOSS = new RegExp(`([${HANGUL}]+(?:·[${HANGUL}]+)*)( ?)([${HAN}]+(?:·[${HAN}]+)*)`, 'g');
// 한글에 바로 붙은 □□ (□□-□□ 처럼 이어진 것 포함)
const BOX_GLOSS = new RegExp(`([${HANGUL}])(□□(?:[-·]□□)*)(?!□)`, 'g');

/** 줄의 offset 앞에서 아직 닫히지 않은 소괄호 수 */
function depthAt(line, offset) {
  let d = 0;
  for (let i = 0; i < offset; i++) {
    if (line[i] === '(') d++;
    else if (line[i] === ')' && d > 0) d--;
  }
  return d;
}

function bracketLine(line, changes) {
  let out = line.replace(HAN_GLOSS, (m, h, sp, k, offset) => {
    if (depthAt(line, offset) > 0) return m;
    const ks = k.replace(/·/g, '');
    const hs = h.replace(/·/g, '');
    if (ks.length > hs.length || !readsAs(ks, hs.slice(hs.length - ks.length))) return m;
    // 띄어 쓴 것은 한글 낱말 전체가 두 글자 이상의 한자와 음이 같을 때만 (지금 金값, 이 理는 같은 것은 병기가 아님)
    if (sp && (hs.length !== ks.length || ks.length < 2)) return m;
    const to = `${h}(${k})`;
    changes.push({ from: m, to });
    return to;
  });
  const after = out;
  out = after.replace(BOX_GLOSS, (m, h, box, offset) => {
    if (depthAt(after, offset) > 0) return m;
    const to = `${h}(${box})`;
    changes.push({ from: m, to });
    return to;
  });
  return out;
}

/**
 * 같은 뜻 병기를 소괄호로 묶는다 (음이 같은 한자, 한글에 붙은 □□). 병기가 아닌 한자·외국어는 건드리지 않는다.
 * @returns {{text: string, changes: {from: string, to: string}[]}}
 */
export function bracketGlosses(text) {
  const changes = [];
  let inTable = false;
  const lines = String(text ?? '').split('\n').map((line) => {
    const t = line.trim();
    if (t === '@@t') { inTable = true; return line; }
    if (t === 't@@') { inTable = false; return line; }
    return inTable ? line : bracketLine(line, changes);
  });
  return { text: lines.join('\n'), changes };
}

// 가나가 하나라도 든 일본어 구절(그 안의 한자까지)
const JP_RUN = new RegExp(`[${HAN}${KANA}々〆]*[${KANA}][${HAN}${KANA}々〆]*`, 'g');
const OTHER_RUN = new RegExp(`[${OTHER}]+`, 'g');

/**
 * 비교용: 일본어(가나가 든 구절), 그 밖의 외국 문자, □를 뺀다.
 * AI가 안내서대로 □□로 줄인 자리와 OCR 글을 견줄 때 누락이나 다른 곳으로 보지 않게 한다. 한자만 쓴 낱말은 남긴다.
 */
export function stripForeign(s) {
  return String(s ?? '').replace(JP_RUN, '').replace(OTHER_RUN, '').replace(/□/g, '');
}
