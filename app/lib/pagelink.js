// 쪽 경계 손질: 쪽을 넘어 이어지는 괄호(작은 글씨 삽입구)와, 다시 교정할 때 쓸 OCR 원문.

const squash = (s) => String(s ?? '').replace(/\s+/g, '');

/**
 * 이 쪽 첫 문단이 앞쪽 괄호 안에서 이어지는지: 여는 괄호 없이 닫는 괄호가 먼저 나옴.
 * 예: "전향 장기수로 있다가 역시 2000년 북으로 송환된다)이라는 사람이다."
 * 맨 위의 앞쪽 각주 설명 줄("[각주3: …]")은 건너뛴다. "1) 항목" 같은 번호는 괄호로 보지 않는다.
 */
export function startsInsideParen(text) {
  const lines = String(text ?? '').split('\n');
  let i = 0;
  while (i < lines.length && (!lines[i].trim() || /^\s*\[[^\]]*:/.test(lines[i]))) i++;
  const line = lines[i] || '';
  if (/^\s*[0-9A-Za-z가-힣]{1,2}\)/.test(line)) return false;
  const close = line.indexOf(')');
  if (close === -1) return false;
  const open = line.indexOf('(');
  return open === -1 || close < open;
}

/**
 * 앞쪽 끝 괄호를 다음 쪽으로 이어지게 연다.
 * 마지막 줄에 이미 닫히지 않은 괄호가 있으면 그대로(open). 마지막 닫는 괄호 뒤가 짧고(30자 이하, 괄호 없음) 문장이 끝나지 않았으면
 * 그 닫는 괄호를 빼서 고친 글을 돌려준다(fixed). 예: "김은환(1930~?), 미" → "김은환(1930~?, 미"
 * @returns {{state: 'open'|'fixed'|'unknown', text: string, from?: string, to?: string}}
 */
export function reopenPrevEnd(prevText) {
  const t = String(prevText ?? '').replace(/\s+$/, '');
  const nl = t.lastIndexOf('\n');
  const last = t.slice(nl + 1);
  const opens = (last.match(/\(/g) || []).length;
  const closes = (last.match(/\)/g) || []).length;
  if (opens > closes) return { state: 'open', text: t };
  const at = last.lastIndexOf(')');
  if (at === -1) return { state: 'unknown', text: t };
  const tail = last.slice(at + 1);
  // 닫는 괄호 뒤가 문장 끝(마침표 등)이면 앞쪽은 제대로 끝난 것
  if (/[()]/.test(tail) || squash(tail).length > 30 || /[.?!。…"”’]\s*$/.test(tail) || !last.slice(0, at).includes('(')) return { state: 'unknown', text: t };
  const start = Math.max(0, last.lastIndexOf('(', at));
  const from = last.slice(start);
  const to = from.replace(/\)(?=[^)]*$)/, '');
  return { state: 'fixed', text: t.slice(0, nl + 1) + last.slice(0, at) + last.slice(at + 1), from, to };
}

/**
 * 교정에 쓸 OCR: 쪽을 처음 열 때 편집기 글을 OCR 원문으로 저장해 두고, 다시 교정할 때도 그걸 쓴다
 * (이미 넣은 결과가 편집기에 있으면 그건 OCR이 아니라 지난 결과라서 누락 검사가 듣지 않음).
 * @param {string} editorText 지금 편집기 글
 * @param {string|undefined} saved 저장해 둔 OCR 원문
 * @param {string|undefined} lastResult 이 쪽에 지난번 넣은 결과
 * @returns {{text: string, source: 'saved'|'editor'|'own', save: boolean}}
 *   own: 저장된 원문이 없고 편집기 글이 지난 결과와 같음 (OCR 없이 이미지만으로)
 */
export function pickOcr(editorText, saved, lastResult) {
  if (saved && squash(saved)) return { text: saved, source: 'saved', save: false };
  if (lastResult && squash(editorText) === squash(lastResult)) return { text: '', source: 'own', save: false };
  // 지난 결과를 사람이 고친 글일 수 있으면 원문으로 저장하지 않는다
  return { text: editorText, source: 'editor', save: !lastResult && !!squash(editorText) };
}
