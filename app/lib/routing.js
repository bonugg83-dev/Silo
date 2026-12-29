// 어느 AI(Claude / Gemini / GPT)로 교정할지 정하고, 한도에 걸리면 다음 AI로 넘기는 규칙.
// 설정: priority(1순위 AI의 회사), second(2순위 AI의 회사), claudeModel, geminiModel, gptModel, fallback(false면 2순위 없음). settings.model 은 먼저 쓸 AI의 모델(비용 표시 등 예전 코드용).
import { MODELS } from './claude.js';
import { isGemini } from './gemini.js';
import { isGpt } from './gpt.js';

export const providerOf = (model) => (isGemini(model) ? 'gemini' : isGpt(model) ? 'gpt' : 'claude');
export const AI_NAME = { claude: 'Claude', gemini: 'Gemini', gpt: 'GPT' };
const PROVIDERS = Object.keys(AI_NAME);
// Gemini 기본은 3 Flash: 무료 키로 되고 실제 쪽으로 시험해 본 모델 (사용자 결정 2026-12-25, Helium 대신)
export const DEFAULT_MODEL = { claude: 'claude-opus-5-6', gemini: 'gemini-3-flash-preview', gpt: 'gpt-6.2-sol' };

/** 목록에서 뺀 모델 → 대신 쓸 모델 (저장된 설정에 남아 있을 때) */
const REPLACED = {
  'claude-opus-5-5': 'claude-opus-5-6',
  'claude-sonnet-5-5': 'claude-sonnet-5-6',
  'claude-fable-5-2': 'claude-opus-5-6',
  'gemini-3.1-pro-preview': 'gemini-4-carbon',
};
const current = (id) => REPLACED[id] || id;

/** 테스트 앱이 3 Flash에서 Helium으로 바꿔 둔 설정(modelRev 1)을 3 Flash로 한 번만 되돌림. 그 뒤에 Helium을 고르면 그대로 (modelRev 2면 이미 되돌림) */
export function migrateModels(s) {
  if ((s.modelRev || 0) >= 2) return s;
  const back = (id) => (id === 'gemini-helium' ? DEFAULT_MODEL.gemini : id);
  return normalizeAiSettings({ ...s, model: back(s.model), geminiModel: back(s.geminiModel), modelRev: 2 });
}

const known = (provider, id) => MODELS.some((m) => m.id === id && providerOf(m.id) === provider);

/** 예전 설정(model 하나)을 먼저 쓸 AI + 회사별 모델로. 모르는 값은 기본값으로 */
export function normalizeAiSettings(s0 = {}) {
  const s = { ...s0, model: current(s0.model) };
  const out = { ...s };
  for (const p of PROVIDERS) {
    const k = `${p}Model`;
    out[k] = current(out[k]);
    if (!known(p, out[k])) out[k] = known(p, s.model) ? s.model : DEFAULT_MODEL[p];
  }
  if (!PROVIDERS.includes(out.priority)) out.priority = s.model ? providerOf(s.model) : 'claude';
  // 2순위 회사 (GPT가 생기기 전 설정에는 없음: Claude와 Gemini가 서로의 2순위였음)
  if (!PROVIDERS.includes(out.second) || out.second === out.priority) out.second = out.priority === 'claude' ? 'gemini' : 'claude';
  out.model = out[`${out.priority}Model`];
  return out;
}

/**
 * 이번에 쓸 AI 순서. 키가 없는 AI는 빼고, 한도에 걸려 쉬는 중인 AI는 맨 뒤로(다른 AI도 막히면 마지막으로 시도).
 * @param {{claude: string, gemini: string, gpt?: string}} keys
 * @param {{claude?: number, gemini?: number, gpt?: number}} limitedUntil  한도로 쉬는 끝 시각(ms)
 */
export function aiOrder(settings, keys, limitedUntil = {}, now = Date.now()) {
  const s = normalizeAiSettings(settings);
  // fallback === false: 2순위 없음 (1순위 AI만)
  let withKey = (s.fallback === false ? [s.priority] : [s.priority, s.second]).filter((p) => keys?.[p]);
  // 고른 두 AI의 키가 다 없으면 키가 있는 나머지 AI로 (키가 하나뿐이면 그 키로 교정)
  if (!withKey.length && s.fallback !== false) withKey = PROVIDERS.filter((p) => keys?.[p]);
  const resting = (p) => (limitedUntil[p] || 0) > now;
  return [...withKey.filter((p) => !resting(p)), ...withKey.filter(resting)]
    .map((p) => ({ provider: p, model: s[`${p}Model`], key: keys[p] }));
}

/** 한도·크레딧·과부하처럼 다른 AI로 넘기면 되는 오류인지 */
export function isLimitError(e) {
  if (!e || e.name === 'AbortError') return false;
  if (e.badSpacing) return true; // 띄어쓰기가 깨진 글을 두 번 줌 (lib/spacing.js)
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
