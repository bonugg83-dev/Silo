// 책 자동 가져오기: 마이픽 "입력자원봉사" 목록(/making/book_list.html)에서 가져올 책 고르기
//
// 고르는 기준 (사용자, 2026-12-15)
//  1. 제한시간이 긴 책이 무조건 먼저. 책마다 3시간(가장 짧음)~5시간(가장 김)이고, 5시간짜리가 봉사시간을 많이 준다.
//  2. 완성도(목록의 %)는 5~80%가 좋다 (2026-12-16 사용자: 10% → 5%로 내림). 봉사시간은 글자 수로 주는데 0% 근처는 책 첫머리, 90%를 넘으면 끝머리라 글이 적다.
//     그래서 5% 미만과 90% 이상은 아예 고르지 않는다(0%짜리는 기다리면 5%를 넘으니 다음 확인 때 잡힌다).
//     81~89%는 좋은 책이 없을 때만 고른다.
//  3. 같은 제한시간·같은 구간이면 45%에 가까운 책(책 한가운데)부터.
//  4. 더 긴 책이 아직 5% 미만이면 짧은 책을 잡지 않고 기다린다 (5→4→3시간 순서, 2026-12-16).
//     그래서 목록의 책은 0%짜리까지 모두 상세 창을 열어 제한시간을 본다.
// 이미 다 나눠진 책("분배완료")과 100%인 책은 가져올 수 없으니 뺀다.
// 새 책은 평일 18시에 한꺼번에 0%로 올라온다. 기다렸다가 5%를 넘으면 잡는다(사용자). 그래서 평일 저녁엔 자주 확인한다.

export const GOOD_MIN = 5;
export const GOOD_MAX = 80;
export const OK_MAX = 89;
const MIDDLE = 45;

const decode = (s) => String(s)
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/\s+/g, ' ').trim();

/**
 * 목록 페이지 HTML → [{ idx, title, percent, badge, cover }]
 * 목록 한 칸: <li><a onclick="browserCheck(24874);"> … <span class="altxt"><span>분배완료</span></span> …
 *   <div class="tit">제목</div> … <span class="num">100%</span></a></li>
 */
export function parseMakingList(html) {
  const out = [];
  const items = String(html).split(/<li[\s>]/i).slice(1);
  for (const raw of items) {
    const li = raw.split(/<\/li>/i)[0];
    const idx = li.match(/(?:browserCheck|layerOpen)\(\s*'?(\d+)'?\s*\)/)?.[1];
    if (!idx) continue;
    const title = decode(li.match(/class="tit"[^>]*>([\s\S]*?)<\/div>/i)?.[1] || '');
    const pct = li.match(/class="num"[^>]*>\s*([\d.]+)\s*%/i)?.[1];
    const badge = decode(li.match(/class="altxt"[^>]*>([\s\S]*?)<\/span>\s*<\/span>/i)?.[1] || '');
    const cover = li.match(/<img[^>]+src="([^"]+)"/i)?.[1] || '';
    out.push({ idx: Number(idx), title, percent: pct == null ? null : Number(pct), badge, cover });
  }
  return out;
}

/**
 * 책 상세 글에서 제한시간(시간) 찾기. "제한시간 5시간", "제한 시간 : 4시간 30분", "작업시간 3시간" 같은 모양.
 * 못 찾으면 null.
 */
export function parseLimitHours(text) {
  const t = decode(text);
  const m = t.match(/(?:제한\s*시간|작업\s*시간|입력\s*시간|소요\s*시간)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*시간(?:\s*(\d+)\s*분)?/)
    || t.match(/(?:제한\s*시간|작업\s*시간)\s*[:：]?\s*(\d+)\s*(?:h|H)\b/)
    || t.match(/(?:제한\s*시간|작업\s*시간)\s*[:：]?\s*(\d+)\s*분/);
  if (!m) return null;
  if (/분$/.test(m[0]) && !/시간/.test(m[0])) return Number(m[1]) / 60;
  return Number(m[1]) + (m[2] ? Number(m[2]) / 60 : 0);
}

/** 가져올 수 있는 책인가 (다 나눠진 책, 100%인 책은 안 됨) */
export function isOpen(book) {
  if (!book) return false;
  if (/분배\s*완료|마감|완료|종료/.test(book.badge || '')) return false;
  return book.percent == null || book.percent < 100;
}

/** 완성도 구간: 2 좋음(5~80), 1 괜찮음(81~89), 0 안 고름 */
export function percentTier(p) {
  if (p == null || Number.isNaN(p)) return 0;
  if (p >= GOOD_MIN && p <= GOOD_MAX) return 2;
  if (p > GOOD_MAX && p <= OK_MAX) return 1;
  return 0;
}

/**
 * 가져올 책 고르기. books 는 parseMakingList 결과에 hours(제한시간, 모르면 null)를 붙인 것.
 * 결과: { pick: 고른 책 또는 null, why: 못 골랐을 때 까닭 한 줄 }
 * opts.skip: 고르지 않을 idx 목록(이미 실패한 책 등)
 *
 * 5시간 → 4시간 → 3시간 순서를 지킨다 (사용자 2026-12-16):
 *  - 더 긴 책이 아직 5% 미만이면(곧 5%를 넘을 책) 짧은 책이 먼저 5%를 넘었다고 잡지 않고 그 책을 기다린다.
 *    (예전에는 18시 뒤 3시간짜리가 먼저 10%를 넘으면 5시간짜리가 7%여도 바로 잡았다)
 *  - 고를 수 있거나 곧 고를 수 있는 책 가운데 제한시간을 못 읽은 책이 있으면 순서를 모르니 고르지 않는다.
 */
export function decidePick(books, opts = {}) {
  const skip = new Set((opts.skip || []).map(Number));
  const open = (books || []).filter((b) => isOpen(b) && !skip.has(Number(b.idx)));
  const cands = open.filter((b) => percentTier(b.percent) > 0);
  const pending = open.filter((b) => b.percent != null && !Number.isNaN(b.percent) && b.percent < GOOD_MIN);
  const unknown = [...cands, ...pending].filter((b) => b.hours == null);
  if (unknown.length) {
    return { pick: null, why: `제한시간을 못 읽은 책이 ${unknown.length}권 있어요(「${unknown[0].title}」). 순서를 지키려고 고르지 않았어요` };
  }
  if (!cands.length) {
    if (pending.length) {
      const top = [...pending].sort((a, b) => b.hours - a.hours || b.percent - a.percent)[0];
      return { pick: null, why: `${top.hours}시간짜리 「${top.title}」가 아직 ${top.percent}%라 ${GOOD_MIN}%를 넘으면 잡을게요` };
    }
    return { pick: null, why: explainPick(books, null) };
  }
  cands.sort((a, b) =>
    b.hours - a.hours
    || percentTier(b.percent) - percentTier(a.percent)
    || Math.abs(a.percent - MIDDLE) - Math.abs(b.percent - MIDDLE)
    || a.idx - b.idx);
  const best = cands[0];
  const longer = pending.filter((b) => b.hours > best.hours).sort((a, b) => b.hours - a.hours || b.percent - a.percent)[0];
  if (longer) {
    return { pick: null, why: `${longer.hours}시간짜리 「${longer.title}」가 아직 ${longer.percent}%예요. ${best.hours}시간짜리는 잡지 않고 ${GOOD_MIN}%를 넘을 때까지 기다릴게요` };
  }
  return { pick: best, why: '' };
}

/** decidePick 의 책만 (고를 책이 없거나 기다려야 하면 null) */
export function pickBook(books, opts = {}) {
  return decidePick(books, opts).pick;
}

/** 왜 그 책인지 / 왜 못 골랐는지 한 줄 */
export function explainPick(books, picked) {
  const open = (books || []).filter(isOpen);
  if (picked) {
    const h = picked.hours == null ? '제한시간 모름' : `${picked.hours}시간`;
    return `「${picked.title}」 (${h}, ${picked.percent}%)`;
  }
  if (!open.length) return '지금 가져올 수 있는 책이 없어요';
  return `가져올 수 있는 책 ${open.length}권이 모두 완성도 ${GOOD_MIN}% 미만이거나 ${OK_MAX + 1}% 이상이에요`;
}

/**
 * 다음 확인까지 기다릴 시간(ms). 한국 시간 기준.
 * 평일 17:55~20:00: 20초 (18시에 올라온 책이 5%를 넘는 순간을 잡으려고)
 * 평일 20:00~23:00: 1분     그 밖: 5분
 */
export function grabDelayMs(now = new Date()) {
  const k = new Date(now.getTime() + 9 * 3600 * 1000); // UTC+9 로 옮겨 UTC 필드로 읽음
  const day = k.getUTCDay();
  const min = k.getUTCHours() * 60 + k.getUTCMinutes();
  const weekday = day >= 1 && day <= 5;
  if (weekday && min >= 17 * 60 + 55 && min < 20 * 60) return 20 * 1000;
  if (weekday && min >= 20 * 60 && min < 23 * 60) return 60 * 1000;
  return 5 * 60 * 1000;
}
