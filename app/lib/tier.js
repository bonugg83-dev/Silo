// 계정 등급: 특별(premium, A 가입 코드)과 일반(basic, B 가입 코드).
// 등급은 가입할 때 서버(Firestore 규칙)가 가입 코드로 정하고, 가입한 뒤에는 본인이 바꿀 수 없다.
// 등급 칸이 없는 계정(등급이 생기기 전에 가입한 계정)은 특별 계정이다.
// 0.5.2부터 일반 계정도 설정을 다 바꿀 수 있다. 쪽 넘김 간격은 0.5.18까지 일반 계정만 30~55초로 고정이었는데,
// 0.5.19부터 일반 계정도 직접 바꿀 수 있다(사용자 2026-12-16). 기본은 모두 간격 없음.

export const TIER_LABEL = { premium: '특별 계정', basic: '일반 계정' };

/** 계정 기록 → 'premium' | 'basic' */
export const tierOf = (p) => (p?.tier === 'basic' ? 'basic' : 'premium');

/** 일반 계정 고정값: 없음 (0.5.19부터. 전에는 쪽 넘김 30~55초) */
export const BASIC_FIXED = {};

/** 쪽 넘김 간격을 켰을 때 기본 초 */
export const PACE_DEFAULT = { paceMinSec: 30, paceMaxSec: 55 };

/**
 * 0.5.8: 예전 기본값(특별 60~90초, 일반 40~60초)을 그대로 쓰던 설정은 새 기본값 30~55초로 한 번 바꾼다.
 * 직접 다른 값으로 바꿔 둔 설정은 그대로 둔다. paceRev 1이면 이미 바꿈.
 */
export function migratePace(settings) {
  const rev = settings.paceRev || 0;
  if (rev >= 2) return settings;
  let s = settings;
  if (rev < 1) {
    const old = [[60, 90], [40, 60]].some(([a, b]) => Number(s.paceMinSec) === a && Number(s.paceMaxSec) === b);
    s = { ...s, ...(old ? PACE_DEFAULT : {}) };
  }
  // 0.5.19: 모든 계정의 쪽 넘김 간격을 한 번 끔 (기본 간격 없음, 사용자 2026-12-16). 그 뒤에 직접 켜면 그대로
  return { ...s, pacing: false, paceRev: 2 };
}

/** 일반 계정에서 잠기는 설정 칸 (sidepanel.html id) */
export const LOCKED_INPUTS = []; // 0.5.19부터 없음

/** 등급에 맞춘 설정 (특별 계정이면 그대로) */
export function applyTier(settings, tier) {
  if (tier !== 'basic') return settings;
  return { ...settings, ...BASIC_FIXED };
}
