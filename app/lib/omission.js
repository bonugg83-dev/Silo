// 누락 경보: OCR에는 있는데 결과에서 빠진 구절을 찾는다 (AI 호출 없음).
import { diffWords } from './diff.js';
import { stripForeign, readsAs, HAN, KANA, OTHER, BOX } from './foreign.js';

const squash = (s) => String(s ?? '').replace(/\s+/g, '');
// 비교에서 빼는 것: 단계 표시, 시각자료·각주 틀, 문장부호,
// 안내서대로 □□로 줄여 쓰는 외국어(일본어 가나가 든 구절, 아랍어·키릴 문자 등)와 □
const bare = (s) => stripForeign(squash(s))
  .replace(/@@(H4\(|H5\(|\[|\{|\(|i|t)|t@@/g, '')
  .replace(/\[(각주|미주|주석|주)[^:\]]*:?|\]/g, '')
  .replace(/[.,·…‥:;!?'"“”‘’()[\]{}〈〉《》「」『』―\-–—~*]/g, '');

// 머리말·꼬리말 후보: 첫 줄·마지막 줄이 짧으면 지워도 되는 줄.
// 마침표로 끝나는 줄(쪽 아래 각주·출처·작은 글씨 문장)은 머리말이 아니므로 뺀다.
const isEdge = (l) => l && squash(l).length <= 40 && !/[.。]["”’)]?$/.test(l);
function edgeLines(ocr) {
  const lines = String(ocr ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  return [lines[0], lines[lines.length - 1]].filter(isEdge);
}

/**
 * @param {string} ocr 사이트 OCR 텍스트
 * @param {string} result 교정 결과
 * @returns {string[]} 빠졌을 수 있는 구절
 */
export function findOmissions(ocr, result, { minChars = 10 } = {}) {
  const edge = new Set(edgeLines(ocr).map(bare));
  const resBare = bare(result);
  // 각주 번호(위 첨자)가 OCR에서 글자에 붙어 나오므로 숫자를 뺀 비교도 한다
  const noNum = (x) => x.replace(/\d+/g, '');
  const resNoNum = noNum(resBare);
  // 본문 안에 끼워 넣은 각주 설명을 뺀 글 (번호 자리에 설명이 들어가 앞뒤 문장이 갈라진 경우)
  const resNoNote = noNum(bare(String(result ?? '').replace(/\[(각주|미주|주석|후주|주)[^\]]*\]/g, '')));
  const kept = (b) => {
    for (const [hay, x] of [[resBare, b], [resNoNum, noNum(b)], [resNoNote, noNum(b)]]) {
      if (hay.includes(x)) return true; // 다른 자리로 옮긴 것(각주 설명 등)
      // 반 이상이 결과에 그대로 있으면 줄바꿈·부호 차이로 본다
      const half = Math.ceil(x.length / 2);
      if (hay.includes(x.slice(0, half)) && hay.includes(x.slice(-half))) return true;
    }
    return false;
  };
  const parts = diffWords(ocr, result);
  const out = [];
  for (let k = 0; k < parts.length; k++) {
    const p = parts[k];
    if (p.type !== 'del') continue;
    const next = parts[k + 1];
    // 바뀐 곳(del 뒤 add)은 고친 것으로 본다. 단, 바뀐 글이 훨씬 짧으면 일부가 빠진 것
    if (next?.type === 'add' && bare(next.text).length >= bare(p.text).length * 0.6) { k++; continue; }
    for (const chunk of p.text.split('\n')) {
      const b = bare(chunk);
      if (b.length < minChars) continue;
      if (/^\d+$/.test(b)) continue; // 쪽 번호
      if ([...edge].some((e) => e && (e.includes(b) || b.includes(e)))) continue;
      if (kept(b)) continue;
      out.push(chunk.trim());
    }
  }
  return out;
}

/** 결과 글자 수가 OCR보다 크게 적은지 (머리말·쪽 번호를 감안해 75% 미만) */
export function tooShort(ocr, result) {
  const a = bare(ocr).length;
  const b = bare(result).length;
  return a >= 200 && b < a * 0.75;
}

/** 빈 면·장 표지로 처리했는데 OCR 글자가 많은지 */
export function suspiciousSpecial(ocr, pageKind) {
  if (!['blank', 'chapter_cover', 'visual_only'].includes(pageKind)) return false;
  return (bare(ocr).match(/[가-힣]/g) || []).length >= 120;
}

/** 앞쪽 끝 글이 이 쪽 처음에 또 나오는지 (쪽 경계에서 같은 문장을 두 번 씀) */
export function repeatsPrevEnd(prevText, text) {
  const end = bare(prevText).slice(-20);
  if (end.length < 15) return false;
  return bare(text).slice(0, 120).includes(end);
}

// ---- 빠진 한자·일본어 병기 ----
// AI가 이름·제목 뒤에 작게 붙은 병기(오이카와 고헤이及川恒平, 사이토 노부斉藤ノヴ)를 통째로 빠뜨리는 일이 있어
// OCR과 견준다. 병기는 짧아서 위의 누락 경보(10자 이상)에 걸리지 않는다.
const F = `${HAN}${KANA}${OTHER}々〆`;
// OCR의 외국 문자 덩어리 (한 칸 띄어 이어진 것까지 하나로: 海や山の神様たち ここでも今でもない話)
const FOREIGN_RUN = new RegExp(`[${F}]+(?:[ ・·][${F}]+)*`, 'g');
const HAS_KANA = new RegExp(`[${KANA}${OTHER}]`);
const HANGUL_BEFORE = /([가-힣]+) ?$/;
// 한글 낱말 바로 뒤(괄호·띄어쓰기 건너)에 병기나 □□가 있음
const GLOSS_AFTER = new RegExp(`^[ (]*[${F}□]`);
// OCR이 줄표·획을 한자로 잘못 읽은 것
const NOISE = /^[一丨丶ノ丿乀卜ー]+$/;

/** 두 한자 덩어리가 반 이상 같은 글자인지 (OCR이 작은 한자를 한두 자 틀리게 읽는 것 감안) */
function similarHan(a, b) {
  const bs = [...b];
  const common = [...a].filter((c) => bs.includes(c)).length;
  return common >= Math.ceil([...a].length / 2) && Math.abs([...a].length - bs.length) <= 1;
}

/**
 * OCR에 있는 한자·일본어(가나)·그 밖의 외국 문자 병기 가운데 결과에 없는 것.
 * 결과에 원문 글자가 있거나, OCR에서 앞에 붙어 있던 한글 낱말 뒤에 괄호·외국 문자·□□가 있으면 있는 것으로 본다.
 * @returns {{before: string, foreign: string, kana: boolean, next: string, snippet: string}[]}
 *   before: OCR에서 바로 앞(붙었거나 한 칸)의 한글 낱말, kana: 가나 등이 들어 있어 □□로 쓸 것, next: OCR에서 바로 뒤 글자
 */
export function findMissingGlosses(ocr, result) {
  const src = String(ocr ?? '').normalize('NFC');
  const res = String(result ?? '').normalize('NFC');
  const edges = edgeLines(src);
  const resHan = res.match(new RegExp(`[${HAN}]+`, 'g')) || [];
  const out = [];
  const seen = new Set();
  for (const m of src.matchAll(FOREIGN_RUN)) {
    const foreign = m[0];
    const compact = foreign.replace(/[ ・·]/g, '');
    if (NOISE.test(compact) || seen.has(foreign)) continue;
    const lineStart = src.lastIndexOf('\n', m.index) + 1;
    const lineEnd = src.indexOf('\n', m.index);
    if (edges.includes(src.slice(lineStart, lineEnd === -1 ? undefined : lineEnd).trim())) continue; // 머리말·꼬리말
    const before = (HANGUL_BEFORE.exec(src.slice(Math.max(lineStart, m.index - 30), m.index)) || [])[1] || '';
    const kana = HAS_KANA.test(foreign);
    // 한 글자 한자는 앞 한글과 음이 같은 병기(인仁)만 본다 (OCR 잡음이 많음)
    if (!kana && compact.length < 2 && !(before && readsAs(compact, before.slice(-1)))) continue;
    if (res.includes(foreign) || res.includes(compact)) continue;
    if (!kana && resHan.some((r) => similarHan(compact, r))) continue;
    if (before) {
      let at = res.indexOf(before);
      if (at === -1) continue; // 앞 낱말이 바뀌어 자리를 못 찾으면 보지 않는다 (위의 누락 경보 몫)
      let ok = false;
      for (; at !== -1; at = res.indexOf(before, at + 1)) {
        if (GLOSS_AFTER.test(res.slice(at + before.length, at + before.length + 4))) { ok = true; break; }
      }
      if (ok) continue;
    } else if (kana && res.includes(BOX)) continue; // 앞 낱말 없이 홀로 쓴 일본어: □□가 하나라도 있으면 됨
    seen.add(foreign);
    const next = src.slice(m.index + foreign.length, m.index + foreign.length + 3).replace(/\s+/g, '');
    out.push({ before, foreign, kana, next, snippet: before ? `${before}${foreign}` : foreign });
  }
  return out;
}

/**
 * 빠진 일본어(가나 등) 병기를 안내서대로 한글 낱말 바로 뒤에 (□□)로 넣는다.
 * 같은 낱말이 여러 번 나오면 OCR에서 바로 뒤에 오던 글자가 같은 곳 하나일 때만 넣는다. 한자 병기는 OCR이 틀리게 읽을 수 있어 넣지 않는다.
 * @returns {{text: string, restored: object[], left: object[]}}
 */
export function restoreKanaGlosses(text, missing) {
  let t = String(text ?? '');
  const restored = [];
  const left = [];
  for (const g of missing) {
    if (!g.kana || !g.before) { left.push(g); continue; }
    const spots = [];
    for (let at = t.indexOf(g.before); at !== -1; at = t.indexOf(g.before, at + 1)) {
      const end = at + g.before.length;
      if (GLOSS_AFTER.test(t.slice(end, end + 4))) continue;
      const after = t.slice(end, end + 3).replace(/\s+/g, '');
      let score = 0;
      while (score < g.next.length && after[score] === g.next[score]) score++;
      if (!score && /[가-힣]/.test(t[end] || '')) continue; // 더 긴 낱말의 앞부분 (노부 → 노부부)
      spots.push({ end, score });
    }
    const best = Math.max(-1, ...spots.map((s) => s.score));
    const top = spots.filter((s) => s.score === best);
    if (top.length !== 1) { left.push(g); continue; }
    t = `${t.slice(0, top[0].end)}(${BOX})${t.slice(top[0].end)}`;
    restored.push(g);
  }
  return { text: t, restored, left };
}
