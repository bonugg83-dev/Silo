// 다른 쪽에 걸친 각주 잇기: 앞쪽의 "[각주3]"(번호만)과 다음 쪽 맨 위의 "[각주3: 설명]"을 짝지어
// 앞쪽 번호 위치로 설명을 옮긴다.

const norm = (s) => String(s ?? '').replace(/\s+/g, '').trim();
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 새로 처리한 쪽의 "번호 없는 설명"을 앞쪽(최대 2쪽 전)의 "설명 없는 번호"와 짝짓는다.
 * @param {{pages: Object<string, {footMissing?: string[]}>, links?: object[]}} book
 * @returns {object[]} 새로 만든 연결
 */
export function findLinks(book, page, orphans) {
  const made = [];
  book.links = book.links || [];
  const leftover = [];
  for (const o of orphans || []) {
    let found = false;
    for (let p = page - 1; p >= page - 2; p--) {
      const prev = book.pages[p];
      if (!prev || !(prev.footMissing || []).some((l) => norm(l) === norm(o.label))) continue;
      found = true;
      const exists = book.links.some((l) => l.from === p && norm(l.label) === norm(o.label));
      if (exists) break;
      const link = { label: o.label, note: o.note, from: p, to: page, done: false };
      book.links.push(link);
      made.push(link);
      break;
    }
    if (!found) leftover.push(o);
  }
  // 번호가 달라도(모델에 따라 다음 쪽 설명에 [각주*]처럼 새 번호를 붙임): 앞쪽에 짝 없는 번호가 남아 있고
  // 이 쪽 맨 위 설명도 남았으면 앞쪽부터 차례대로 짝지음. 앞쪽에는 앞쪽 번호로 넣고, 이 쪽에서는 이 쪽 번호의 줄을 지움
  const waiting = [];
  for (let p = page - 2; p <= page - 1; p++) {
    for (const l of book.pages[p]?.footMissing || []) {
      if (!book.links.some((x) => x.from === p && norm(x.label) === norm(l))) waiting.push({ p, l });
    }
  }
  for (const o of leftover) {
    const w = waiting.shift();
    if (!w) break;
    const link = { label: w.l, toLabel: o.label, note: o.note, from: w.p, to: page, done: false };
    book.links.push(link);
    made.push(link);
  }
  return made;
}

// 각주 이름 + 번호나 기호만 (예: 각주3, 각주12, 각주*, 각주***, 미주5, 주석#, 주2). "[주의]", "[주요 …]" 같은 글은 아님
const NOTE_NAME = '(?:각주|미주|주석|후주|주)[0-9*＊#†‡§※]*';
/**
 * 결과 글에서 다른 쪽에 걸친 각주를 직접 찾는다 (모델이 footnotes_without_note·notes_without_marker 에 안 적어도).
 *  - 설명 없는 번호 "[각주3]" → 설명이 다음 쪽에 있는 각주
 *  - 글 맨 위에 한 줄로 따로 있는 "[각주3: 설명]" → 앞쪽 번호의 설명
 * 모델이 알려 준 것에 더해서 돌려준다.
 */
export function deriveFootnotes(text, missing = [], orphans = []) {
  const t = String(text ?? '');
  const miss = [...missing];
  for (const m of t.matchAll(new RegExp(`\\[(${NOTE_NAME})\\]`, 'g'))) {
    if (!miss.some((l) => norm(l) === norm(m[1]))) miss.push(m[1]);
  }
  const orph = [...orphans];
  for (const line of t.split('\n')) {
    if (!line.trim()) continue;
    const m = line.match(new RegExp(`^\\s*\\[(${NOTE_NAME})\\s*:\\s*([\\s\\S]*)\\]\\s*$`));
    if (!m) break; // 맨 위 설명 줄들만 (본문이 나오면 멈춤)
    if (!orph.some((o) => norm(o.label) === norm(m[1]))) orph.push({ label: m[1], note: m[2].trim() });
  }
  return { missing: miss, orphans: orph };
}

/** 앞쪽: "[각주3]"을 "[각주3: 설명]"으로. 정확히 한 곳일 때만. */
export function putNoteAtMarker(text, label, note) {
  const re = new RegExp(`\\[${escRe(label)}\\]`, 'g');
  const n = (text.match(re) || []).length;
  if (n !== 1) return { ok: false, why: n ? `“[${label}]”이 ${n}곳에 있어요` : `“[${label}]”을 찾지 못했어요`, text };
  return { ok: true, text: text.replace(re, () => `[${label}: ${note}]`) };
}

/** 다음 쪽: 맨 위 등에 따로 둔 "[각주3: 설명]" 줄을 지운다. */
export function removeNoteLine(text, label) {
  const lines = text.split('\n');
  const idx = lines.findIndex((l) => new RegExp(`^\\s*\\[${escRe(label)}\\s*:`).test(l) && /\]\s*$/.test(l));
  if (idx === -1) return { ok: false, why: `“[${label}: …]” 줄을 찾지 못했어요`, text };
  lines.splice(idx, 1);
  return { ok: true, text: lines.join('\n') };
}

// 이 프로그램이 설명 없는 번호마다 다는 "다음 쪽 주석" 표시 (자동 모드 끝에 짝을 못 찾으면 아래 두 문장으로 바뀜)
const OWN_NEXT = /설명이 다음 쪽에 있음 \(자동 모드 끝에 이어 붙임\)|설명을 다음 쪽에서 찾지 못함|설명이 배정 범위 밖\(다음 쪽\)에 있어 잇지 못함/;
// 이 프로그램이 다는 "앞쪽 번호의 설명" 표시: 짝을 못 찾으면 설명이 이 쪽 맨 위에 따로 남아 옮겨야 할 수 있어 빨강 그대로
const OWN_PREV = /자동 모드 끝에 앞쪽으로 옮김|설명은 이 쪽 맨 위에 둠/;
// 모델이 직접 다는 "설명이 다른 쪽에 있어 이 쪽에 안 보임" 류 (예: "다음 쪽에 미주가 보이지 않음", "미주3 설명 없음")
const OTHER_PAGE = /(다음|앞|다른|뒤)\s*쪽|책\s*(뒤|끝)|이\s*쪽에(서)?\s*(없|보이지|안\s*보|찾지)|(미주|후주)[^\n]{0,30}(없|보이지|안\s*보|찾지\s*못|못\s*찾)/;

/**
 * 설명이 다른 쪽에 있는 주석 표시인지 (노랑 = 참고로 둘 것).
 * 미주는 설명이 책 뒤에 있어서 번호마다 "다음 쪽에 설명 없음"이 되고, 다음 쪽에 이어지는 각주는 자동 모드 끝에
 * 잇거나 검수 창에서 반영하므로 보통 문제가 없다 (빨강이면 검수할 쪽이 너무 많아짐).
 * 앞쪽 번호를 못 찾아 설명을 이 쪽 맨 위에 둔 표시는 여기 들지 않는다.
 * @param {string} message 주석 표시 문장 (검수 기록의 "[주석] …" 꼴도 됨)
 */
export function isNoteOnOtherPage(message) {
  const m = String(message ?? '');
  if (OWN_PREV.test(m)) return false;
  return OWN_NEXT.test(m) || OTHER_PAGE.test(m);
}

/**
 * 예전 버전이 빨강으로 저장한 "설명이 다른 쪽에 있는 주석" 검수 표시를 노랑으로 바꾼다 (주석 표시만).
 * @returns {number} 바꾼 표시 수
 */
export function softenOtherPageNotes(book) {
  let n = 0;
  for (const rec of Object.values(book?.pages || {})) {
    for (const it of rec?.issues || []) {
      const text = String(it?.text || '');
      if (it.cls === 'review' && /^\[주석\]/.test(text) && isNoteOnOtherPage(text)) {
        it.cls = 'warn';
        n++;
      }
    }
  }
  return n;
}

/**
 * 다음 쪽 각주 잇기 기능이 설명 없는 번호마다 달던 표시("설명이 다음 쪽에 있음", "설명을 다음 쪽에서 찾지 못함",
 * "배정 범위 밖(다음 쪽)")를 지운다. 미주 책은 설명이 책 맨 뒤라 번호가 있는 쪽마다 이 표시가 생겨 검수 목록을
 * 도배했다. 이어 붙일 각주는 검수 창의 "쪽을 넘는 각주" 목록에 따로 나오므로 쪽 표시는 필요 없다.
 * 모델이 직접 단 주석 표시(애매한 주석)와 앞쪽 번호를 못 찾은 표시는 그대로 둔다.
 * @returns {number} 지운 표시 수
 */
export function dropOwnNextNotes(book) {
  let n = 0;
  for (const rec of Object.values(book?.pages || {})) {
    if (!rec?.issues?.length) continue;
    const keep = rec.issues.filter((it) => !OWN_NEXT.test(String(it?.text || '')));
    n += rec.issues.length - keep.length;
    rec.issues = keep;
  }
  return n;
}

/**
 * 자동 모드가 끝난 뒤 짝을 못 찾은 각주 표시 문장을 사실대로 바꾼다.
 * 앞쪽을 처리하지 않았으면 "배정 범위 밖", 처리했는데 짝이 없으면 "번호를 찾지 못함" (빨강 그대로).
 * 다음 쪽 설명을 못 찾은 번호의 표시는 지운다 (예전 버전이 저장한 것).
 * @returns {number} 바꾼 표시 수
 */
export function markUnlinked(book) {
  const links = book.links || [];
  const has = (p) => !!book.pages?.[p];
  let n = dropOwnNextNotes(book); // 다음 쪽 설명을 못 찾은 번호는 표시하지 않음 (미주 책이면 쪽마다 생김)
  for (const [key, rec] of Object.entries(book.pages || {})) {
    const p = Number(key);
    if (!Number.isFinite(p) || !rec?.issues) continue;
    for (const it of rec.issues) {
      const text = String(it.text || '');
      const m = text.match(/앞쪽 (\S+)의 설명 \(자동 모드 끝에 앞쪽으로 옮김\)/);
      if (m && !links.some((l) => l.to === p && norm(l.toLabel || l.label) === norm(m[1]))) {
        it.text = text.replace(m[0], has(p - 1) || has(p - 2)
          ? `앞쪽에서 ${m[1]} 번호를 찾지 못함 (설명은 이 쪽 맨 위에 둠)`
          : `${m[1]} 번호가 배정 범위 밖(앞쪽)에 있어 옮기지 못함 (설명은 이 쪽 맨 위에 둠)`);
        n++;
      }
    }
  }
  return n;
}
