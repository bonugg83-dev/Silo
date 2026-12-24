// 마이픽 마이페이지(/mypage/book.html)의 봉사실적 표 읽기: 가장 최근 책의 검수가 끝났는지 (새 책을 받을 수 있는지)

const ENT = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#039;': "'" };

/** 표 칸 HTML → 글자 (<br>은 줄바꿈) */
export function cellText(html) {
  return String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(nbsp|amp|lt|gt|quot|#39|#039);/g, (m) => ENT[m])
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)))
    .split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).filter(Boolean).join('\n');
}

function rows(html) {
  const body = /<tbody[^>]*>([\s\S]*?)<\/tbody>/i.exec(String(html ?? ''));
  if (!body) return [];
  return [...body[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]));
}

/**
 * 마이페이지 봉사실적 표 맨 위(가장 최근에 받은) 책 {title, result, waiting}. 책이 없으면 null.
 * waiting: 결과가 "완료요청"(검수 대기)이나 "작업중"이라 아직 새 책을 받을 수 없음.
 * "완료"로 바뀌어 봉사시간이 들어와야 다음 책을 할 수 있다 (사용자 2026-12-15, 2026-12-24).
 */
export function latestBook(html) {
  const tds = rows(html).find((r) => r.length >= 9);
  if (!tds) return null;
  const result = cellText(tds[8]).replace(/\s+/g, '').replace(/\(.*$/, '');
  return { title: cellText(tds[2]).split('\n')[0], result, waiting: /작업중|완료요청/.test(result) };
}

/** 마이픽이 새 책을 받아 주지 않을 때의 알림 글인지 (WP517 "작업 요청 완료한 도서 입니다") */
export const isDoneTodayNotice = (text) => /작업\s*요청\s*완료한\s*도서|WP517/.test(String(text || ''));
