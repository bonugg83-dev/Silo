// 어느 AI(Claude / Gemini)로 교정할지 정하고, 한도에 걸리면 다음 AI로 넘기는 규칙.
// 설정: priority(1순위 AI의 회사), claudeModel, geminiModel, fallback(false면 2순위 없음). settings.model 은 먼저 쓸 AI의 모델(비용 표시 등 예전 코드용).
import { MODELS } from './claude.js';
import { isGemini } from './gemini.js';

export const providerOf = (model) => (isGemini(model) ? 'gemini' : 'claude');
export const AI_NAME = { claude: 'Claude', gemini: 'Gemini' };
// Gemini 기본은 3 Flash: 무료 키로 쓸 수 있는 모델 (3.1 Pro는 무료 한도가 0)
export const DEFAULT_MODEL = { claude: 'claude-opus-5-5', gemini: 'gemini-3-flash-preview' };

const known = (provider, id) => MODELS.some((m) => m.id === id && providerOf(m.id) === provider);

/** 예전 설정(model 하나)을 먼저 쓸 AI + 회사별 모델로. 모르는 값은 기본값으로 */
export function normalizeAiSettings(s = {}) {
  const out = { ...s };
  if (!known('claude', out.claudeModel)) out.claudeModel = known('claude', s.model) ? s.model : DEFAULT_MODEL.claude;
  if (!known('gemini', out.geminiModel)) out.geminiModel = known('gemini', s.model) ? s.model : DEFAULT_MODEL.gemini;
  if (!['claude', 'gemini'].includes(out.priority)) out.priority = s.model ? providerOf(s.model) : 'claude';
  out.model = out.priority === 'gemini' ? out.geminiModel : out.claudeModel;
  return out;
}

/**
 * 이번에 쓸 AI 순서. 키가 없는 AI는 빼고, 한도에 걸려 쉬는 중인 AI는 맨 뒤로(다른 AI도 막히면 마지막으로 시도).
 * @param {{claude: string, gemini: string}} keys
 * @param {{claude?: number, gemini?: number}} limitedUntil  한도로 쉬는 끝 시각(ms)
 */
export function aiOrder(settings, keys, limitedUntil = {}, now = Date.now()) {
  const s = normalizeAiSettings(settings);
  const order = s.priority === 'gemini' ? ['gemini', 'claude'] : ['claude', 'gemini'];
  // fallback === false: 2순위 없음 (1순위 AI만)
  const withKey = (s.fallback === false ? order.slice(0, 1) : order).filter((p) => keys?.[p]);
  const resting = (p) => (limitedUntil[p] || 0) > now;
  return [...withKey.filter((p) => !resting(p)), ...withKey.filter(resting)]
    .map((p) => ({ provider: p, model: p === 'gemini' ? s.geminiModel : s.claudeModel, key: keys[p] }));
}

/** 한도·크레딧·과부하처럼 다른 AI로 넘기면 되는 오류인지 */
export function isLimitError(e) {
  if (!e || e.name === 'AbortError') return false;
  if ([402, 429, 500, 502, 503, 504, 529].includes(e.status)) return true; // 504: 답이 너무 늦어 끊음
  return /크레딧|credit balance|quota|rate.?limit|overloaded/i.test(e.message || '');
}

/** 미국 서부(구글 하루 한도 기준) 다음 자정까지 남은 ms */
export function msUntilPacificMidnight(now = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(now)).map((p) => [p.type, Number(p.value)]));
  const passed = ((parts.hour * 60 + parts.minute) * 60 + parts.second) * 1000 + (now % 1000);
  return Math.max(60e3, 86400e3 - passed);
}

/** 한도에 걸린 AI를 얼마 동안 뒤로 미룰지 (ms) */
export function limitRestMs(e, now = Date.now()) {
  if (e?.perDay) return e.retryAfterMs > 0 ? e.retryAfterMs : msUntilPacificMidnight(now);
  if (e?.retryAfterMs > 0) return Math.max(60e3, e.retryAfterMs);
  if (e?.status === 402 || /크레딧|credit balance/i.test(e?.message || '')) return 6 * 3600e3;
  return 60e3;
}
