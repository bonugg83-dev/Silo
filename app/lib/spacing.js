// 띄어쓰기가 통째로 깨진 글 찾기 (AI 호출 없음).
// AI가 드물게 "우 여 곡 절 끝 에"처럼 글자마다 띄어 쓰거나 반대로 다 붙여 쓴 글을 준다.
// 누락 검사와 OCR 비교는 공백을 빼고 보기 때문에 이것을 못 잡는다 (2026-12-29 재제작 통보를 받은 쪽).

const HANGUL = /[가-힣]/g;
/** 어절마다 든 한글 글자 수 (한글이 없는 어절은 뺌). 그림·표 표시와 표의 칸은 어절로 치지 않음 */
const wordSizes = (text) => String(text ?? '').split('\n').filter((l) => !/@@t|t@@|\|/.test(l)).join('\n')
  .split(/\s+/).map((w) => (w.match(HANGUL) || []).length).filter(Boolean);

/**
 * @param {string} text
 * @returns {''|'spread'|'joined'} spread: 글자마다 띄어 씀, joined: 띄어쓰기가 거의 없음
 *   보통 글은 한 글자 어절이 열에 하나, 어절 평균이 세 글자쯤(시험 쪽 7개)이라 기준을 멀찍이 둔다.
 */
export function brokenSpacing(text) {
  const w = wordSizes(text);
  const chars = w.reduce((a, b) => a + b, 0);
  if (w.length >= 30 && w.filter((n) => n === 1).length / w.length >= 0.6) return 'spread';
  if (chars >= 100 && chars / w.length >= 9) return 'joined';
  return '';
}

/** 쪽 일부만 글자마다 띄어 쓴 곳: 한 글자 어절이 min개 넘게 잇달아 나오는 첫 구절 ('' = 없음) */
export function spreadRun(text, min = 12) {
  const m = new RegExp(`(?:^|[ \\n])((?:[가-힣][,.!?]? ){${min - 1},}[가-힣])(?![가-힣])`).exec(String(text ?? ''));
  return m ? m[1] : '';
}

/** 교정한 쪽들 가운데 띄어쓰기가 깨진 쪽 번호 */
export function brokenPages(pages) {
  return Object.keys(pages || {}).map(Number).filter((n) => Number.isFinite(n) && brokenSpacing(pages[n]?.text)).sort((a, b) => a - b);
}
