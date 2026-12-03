// 프로필 사진 (0.5.1)
// - photo: 사용자가 고른 사진. 가운데를 정사각형으로 잘라 128px JPEG data URL로 줄여 계정 문서(Firestore)에 저장 → 어느 기기에서나 보임
// - avatar: 사진을 안 고른 사람의 기본 그림 (app/avatars/ 의 파일 이름). 처음 한 번 무작위로 골라 계정에 저장해서 매번 바뀌지 않게
// 기본 그림이 하나도 없으면 예전처럼 이름 첫 글자 + 색

/** 기본 그림 파일 (app/avatars/). 사용자가 줄 그림을 여기에 더한다 */
export const DEFAULT_AVATARS = [];

export const PHOTO_SIZE = 128;
export const PHOTO_MAX_CHARS = 60000; // data URL 길이 상한 (약 45KB)

/** 무작위 기본 그림 (없으면 '') */
export function pickDefaultAvatar(rand = Math.random) {
  return DEFAULT_AVATARS.length ? DEFAULT_AVATARS[Math.floor(rand() * DEFAULT_AVATARS.length)] : '';
}

/** 계정에 맞는 기본 그림이 없어서 새로 골라야 하나 (사진이 있으면 필요 없음) */
export const needsDefaultAvatar = (p) => !!p && !p.photo && DEFAULT_AVATARS.length > 0 && !DEFAULT_AVATARS.includes(p.avatar);

export const isPhoto = (v) => typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(v) && v.length <= PHOTO_MAX_CHARS;

/** 사진 파일 → 가운데 정사각형 128px JPEG data URL (브라우저에서) */
export async function photoFromFile(file, size = PHOTO_SIZE) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('사진을 읽지 못했어요.'));
      i.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (!side) throw new Error('사진을 읽지 못했어요.');
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    for (const q of [0.85, 0.7, 0.55]) {
      const d = c.toDataURL('image/jpeg', q);
      if (d.length <= PHOTO_MAX_CHARS) return d;
    }
    throw new Error('사진이 너무 커요.');
  } finally {
    URL.revokeObjectURL(url);
  }
}
