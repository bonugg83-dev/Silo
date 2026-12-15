// 쪽 종류에 따른 결정적 손질과, 사람이 해야 할 일 표시 (안내서·자료실 규칙)

import { tableIssues } from './tables.js';

const HEADING_RE = /^(@@H4\(|@@H5\(|@@\[|@@\{|@@\()/;

/**
 * 쪽 종류별로 고친다.
 * - 책 표지(book_cover): 제목에 목차 단계 표시를 붙이지 않는다. ([예시] 표지)
 * - 차례(toc): 맨 위 "차례" 제목만 @@[ , 항목에는 표시 없음, 쪽 번호 앞 장식용 0 삭제. ([예시] 차례)
 * @returns {{text: string, changes: string[]}}
 */
export function fixPageKind(text, pageKind) {
  const changes = [];
  let lines = String(text ?? '').split('\n');
  if (pageKind === 'book_cover') {
    lines = lines.map((l) => {
      const m = HEADING_RE.exec(l);
      if (!m) return l;
      changes.push(`표지 제목의 단계 표시 삭제: ${l}`);
      return l.slice(m[1].length);
    });
  }
  if (pageKind === 'toc') {
    let titled = false;
    lines = lines.map((l, i) => {
      const bare = l.replace(HEADING_RE, '');
      if (!titled && /^\s*(차\s*례|목\s*차|contents|CONTENTS|Contents)\s*$/.test(bare)) {
        titled = true;
        const out = `@@[${bare.trim().replace(/^차\s+례$/, '차례').replace(/^목\s+차$/, '목차')}`;
        if (out !== l) changes.push(`차례 제목에 @@[ 붙임`);
        return out;
      }
      let out = bare;
      if (out !== l) changes.push(`차례 항목의 단계 표시 삭제: ${bare}`);
      const z = out.replace(/(\s)0+(\d+)\s*$/, '$1$2');
      if (z !== out) { changes.push(`쪽 번호 앞 0 삭제: ${out.trim()} → ${z.trim()}`); out = z; }
      return out;
    });
  }
  return { text: lines.join('\n'), changes };
}

/**
 * 표 검수 표시. 칸을 " | "로 나눈 표는 편집기에 넣을 때 표로 그려지므로 표시하지 않고,
 * 그릴 수 없는 표와 칸 수가 맞지 않는 표만 빨간 표시(밑줄)를 남긴다. (tables.js)
 */
export function tableFlags(text) {
  return tableIssues(text);
}

export const SUBSCRIPT_NOTE = '* 제작자 주: 위 첨자는 “^” 사용하고 아래 첨자는 “_”를 사용함.';

/** 첨자 제작자 주를 이미 쓴 쪽인지 */
export function hasSubscriptNote(text) {
  return /제작자 주:\s*위 첨자는/.test(String(text ?? ''));
}
