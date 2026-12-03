// 계정 등급: 특별(premium, A 가입 코드)과 일반(basic, B 가입 코드).
// 등급은 가입할 때 서버(Firestore 규칙)가 가입 코드로 정하고, 가입한 뒤에는 본인이 바꿀 수 없다.
// 등급 칸이 없는 계정(등급이 생기기 전에 가입한 계정)은 특별 계정이다.
// 일반 계정은 아래 고정값을 화면에서 바꿀 수 없다(회색으로 보임). 나머지 설정은 각자 정한다.

export const TIER_LABEL = { premium: '특별 계정', basic: '일반 계정' };

/** 계정 기록 → 'premium' | 'basic' */
export const tierOf = (p) => (p?.tier === 'basic' ? 'basic' : 'premium');

/** 일반 계정이 고를 수 있는 Claude 모델 (Sonnet·Opus) */
export const BASIC_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5'];

/** 일반 계정 고정값: Claude만, 2차 검증·확대 보기 켬, 쪽 넘김 50~70초 */
export const BASIC_FIXED = { priority: 'claude', verify: true, zoom: true, pacing: true, paceMinSec: 50, paceMaxSec: 70 };

/** 일반 계정에서 잠기는 설정 칸 (sidepanel.html id) */
// (2순위 AI와 Gemini 키 칸은 일반 계정에서 아예 숨김)
export const LOCKED_INPUTS = ['verify', 'zoom', 'pacing', 'paceMinSec', 'paceMaxSec'];

/** 등급에 맞춘 설정 (특별 계정이면 그대로) */
export function applyTier(settings, tier) {
  if (tier !== 'basic') return settings;
  const s = { ...settings, ...BASIC_FIXED };
  if (!BASIC_MODELS.includes(s.claudeModel)) s.claudeModel = BASIC_MODELS[0];
  s.model = s.claudeModel;
  return s;
}

/** 등급에 맞춘 키: 일반 계정은 Gemini 키를 쓰지 않는다 */
export const tierKeys = (keys, tier) => (tier === 'basic' ? { ...keys, gemini: '' } : keys);
