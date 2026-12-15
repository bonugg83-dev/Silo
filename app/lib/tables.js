// 표(@@t … t@@) 자동 그리기.
// 교정 결과에서 표는 "@@t" 줄과 "t@@" 줄 사이에 한 행을 한 줄로, 칸은 " | "로 나눠 쓴다(빈 칸은 "--").
// 편집기에 넣을 때 이 줄들을 편집기의 표(<table>)로 바꾸고, 편집기에서 읽을 때는 다시 줄로 돌린다.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 사이트 편집기의 표 버튼이 처음 만드는 표와 같은 모양 */
const TABLE_OPEN = '<table border="1" cellpadding="1" cellspacing="1" style="width:500px"><tbody>';

/** 한 행 → 칸들. 빈 칸은 안내서대로 "--" */
export function splitRow(line) {
  return String(line ?? '').split('|').map((c) => c.replace(/\s+/g, ' ').trim() || '--');
}

/**
 * 텍스트에서 @@t … t@@ 표를 순서대로 찾는다.
 * ok: 모든 행이 " | "로 칸을 나눠 써서 편집기 표로 그릴 수 있음 (칸 구분이 없는 줄이 있으면 예전처럼 봉사자가 그림)
 * uneven: 행마다 칸 수가 달라 짧은 행 끝을 "--"로 채움 (원본에 합친 칸이 있을 수 있음)
 * @returns {{start: number, end: number, rows: string[][], ok: boolean, uneven: boolean}[]}
 */
export function parseTables(text) {
  const lines = String(text ?? '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== '@@t') continue;
    const end = lines.findIndex((l, j) => j > i && (l.trim() === 't@@' || l.trim() === '@@t'));
    if (end === -1 || lines[end].trim() !== 't@@') continue;
    const body = lines.slice(i + 1, end).filter((l) => l.trim() !== '');
    const ok = body.length > 0 && body.every((l) => l.includes('|'));
    let rows = ok ? body.map(splitRow) : [];
    const width = Math.max(0, ...rows.map((r) => r.length));
    const uneven = rows.some((r) => r.length !== width);
    if (uneven) rows = rows.map((r) => r.concat(Array(width - r.length).fill('--')));
    out.push({ start: i, end, rows, ok, uneven });
    i = end;
  }
  return out;
}

/** 칸들 → 편집기 표 HTML (@@t·t@@ 줄 포함) */
export function tableHtml(rows) {
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('');
  return `<p>@@t</p>${TABLE_OPEN}${body}</tbody></table><p>t@@</p>`;
}

/**
 * 편집기 HTML 속 표를 "칸 | 칸" 줄들로 바꾼다 (editorHtmlToText 앞 단계).
 * 행 경계는 문단 경계와 같은 표시로 남겨, 뒤 단계가 줄로 만든다.
 */
export function tablesToLines(html, mark = '\u0001') {
  return String(html ?? '').replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (m, inner) => {
    const rows = Array.from(inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)).map((tr) =>
      Array.from(tr[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)).map((td) =>
        td[1].replace(/<br\s*\/?>|<\/?(p|div)\b[^>]*>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;| /g, ' ')
          .replace(/\|/g, '｜').replace(/\s+/g, ' ').trim()));
    return mark + rows.map((r) => r.join(' | ')).join(mark) + mark;
  });
}

/**
 * 표마다 검수 표시. 그릴 수 없는 표(칸 구분 없음)는 예전처럼 봉사자가 표 버튼으로 그리고,
 * 칸 수가 맞지 않아 빈 칸을 채운 표는 합친 칸이 있는지 확인한다.
 */
export function tableIssues(text) {
  const lines = String(text ?? '').split('\n');
  const out = [];
  const seen = new Set();
  for (const t of parseTables(text)) {
    if (t.ok && !t.uneven) continue;
    const i = t.start;
    // @@t 바로 위의 [표 ...] 제목 줄이 있으면 그 줄을, 없으면(앞쪽에서 이어진 표) 다음 줄을 가리킨다
    const title = i > 0 && /^\[표[^\]]*\]/.test(lines[i - 1]) && !/끝\]/.test(lines[i - 1]) ? lines[i - 1] : '';
    let quote = title || (lines[i + 1] && lines[i + 1].trim() !== 't@@' ? lines[i + 1] : '@@t');
    if (seen.has(quote)) quote = '';
    seen.add(quote);
    out.push({ kind: 'visual', needs_review: true, quote,
      message: t.ok ? '표 칸 수가 줄마다 달라 빈 칸(--)을 채움 (합친 칸인지 확인)' : '표 그리기 필요 (표 버튼으로 직접)' });
  }
  return out;
}
