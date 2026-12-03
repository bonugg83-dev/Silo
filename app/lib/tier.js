// 계정 등급: 특별(premium, A 가입 코드)과 일반(basic, B 가입 코드).
// 등급은 가입할 때 서버(Firestore 규칙)가 가입 코드로 정하고, 가입한 뒤에는 본인이 바꿀 수 없다.
// 등급 칸이 없는 계정(등급이 생기기 전에 가입한 계정)은 특별 계정이다.
// 0.5.2부터 일반 계정도 설정을 다 바꿀 수 있고, 자동 모드 쪽 넘김 간격만 40~60초로 고정이다(설정에서 회색).

export const TIER_LABEL = { premium: '특별 계정', basic: '일반 계정' };

/** 계정 기록 → 'premium' | 'basic' */
export const tierOf = (p) => (p?.tier === 'basic' ? 'basic' : 'premium');

/** 일반 계정 고정값: 쪽 넘김 40~60초 */
export const BASIC_FIXED = { pacing: true, paceMinSec: 40, paceMaxSec: 60 };

/** 일반 계정에서 잠기는 설정 칸 (sidepanel.html id) */
export const LOCKED_INPUTS = ['pacing', 'paceMinSec', 'paceMaxSec'];

/** 등급에 맞춘 설정 (특별 계정이면 그대로) */
export function applyTier(settings, tier) {
  if (tier !== 'basic') return settings;
  return { ...settings, ...BASIC_FIXED };
}
