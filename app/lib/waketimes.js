// 책을 찾기 시작하는 시각 목록 (평일). 한 시각은 {hour, minute}. 정한 시각마다 찾기를 처음부터 새로 시작한다.
// 태블릿은 안드로이드(WakeAlarm.kt)가, 스스로 켤 수 없는 기기(아이패드 웹 등)는 sidepanel.js 의 webWake 가 이 목록을 본다.

export const MAX_TIMES = 6;
export const DEFAULT_TIME = { hour: 19, minute: 0 };
const pad = (n) => String(n).padStart(2, '0');
const mins = (t) => t.hour * 60 + t.minute;

/** {hour, minute} → "18:05" */
export const timeText = (t) => `${pad(t.hour)}:${pad(t.minute)}`;
/** {hour, minute} → "오후 6:05" */
export const timeLabel = (t) => `${t.hour < 12 ? '오전' : '오후'} ${t.hour % 12 || 12}:${pad(t.minute)}`;

/** 저장된 설정 → 이른 순서로, 겹치는 것 없이. times 가 없으면 예전 모양(hour·minute 하나)에서 */
export function wakeTimes(st) {
  const raw = Array.isArray(st?.times) && st.times.length ? st.times : [{ hour: st?.hour ?? DEFAULT_TIME.hour, minute: st?.minute ?? DEFAULT_TIME.minute }];
  const ok = raw.map((t) => ({ hour: Number(t?.hour), minute: Number(t?.minute) }))
    .filter((t) => Number.isInteger(t.hour) && Number.isInteger(t.minute) && t.hour >= 0 && t.hour < 24 && t.minute >= 0 && t.minute < 60)
    .sort((a, b) => mins(a) - mins(b))
    .filter((t, i, all) => !i || mins(t) !== mins(all[i - 1]));
  return ok.length ? ok.slice(0, MAX_TIMES) : [{ ...DEFAULT_TIME }];
}

/** + 를 눌렀을 때 처음 보일 시각: 마지막 시각의 한 시간 뒤 (이미 있으면 그다음 빈 시각) */
export function nextTime(times) {
  const last = times[times.length - 1] || DEFAULT_TIME;
  const used = new Set(times.map(mins));
  let m = (mins(last) + 60) % 1440;
  while (used.has(m)) m = (m + 60) % 1440;
  return { hour: Math.floor(m / 60), minute: m % 60 };
}

/**
 * 지금 시작할 시각의 표시 "2026-12-24 18:00", 없으면 ''. 평일, 한국 시간. 정한 시각부터 1시간 안에만.
 * 여러 개가 걸리면 가장 늦은 것. lastTag(마지막에 시작한 표시)와 같거나 앞선 시각은 다시 시작하지 않는다.
 */
export function dueWake(times, lastTag = '', now = Date.now()) {
  const k = new Date(now + 9 * 3600 * 1000);
  const day = k.getUTCDay();
  if (day < 1 || day > 5) return '';
  const min = k.getUTCHours() * 60 + k.getUTCMinutes();
  const t = times.filter((x) => min >= mins(x) && min < mins(x) + 60).pop();
  if (!t) return '';
  const tag = `${k.toISOString().slice(0, 10)} ${timeText(t)}`;
  return tag > String(lastTag || '') ? tag : '';
}
