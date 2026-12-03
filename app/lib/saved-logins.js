// 이 기기에 저장한 로그인 (로그인 화면 왼쪽 목록).
// 목록 전체를 JSON 한 덩어리로 기기의 안전 저장소(platform.vault)에 넣는다:
//   데스크톱: 윈도 암호화(Electron safeStorage, DPAPI)  태블릿: 안드로이드 Keystore(AES-GCM)
// 그 기기의 그 사용자만 풀 수 있고, 파일을 다른 기기로 옮겨도 풀리지 않는다.
// 항목: {id(Silo 아이디), name(이름), color, photo·avatar(프로필 사진·기본 그림), pw(Silo 비밀번호), mypick: {auto, id, pw}, savedAt}

const norm = (id) => String(id || '').trim().toLowerCase();

/** 저장소에서 읽은 글 → 목록 (깨졌으면 빈 목록) */
export function parseSaved(text) {
  let v;
  try { v = JSON.parse(text || '[]'); } catch { return []; }
  if (!Array.isArray(v)) return [];
  return v.filter((x) => x && typeof x.id === 'string' && x.id && typeof x.pw === 'string')
    .map((x) => ({
      id: x.id, name: String(x.name || ''), color: Number(x.color) || 0, pw: x.pw, savedAt: Number(x.savedAt) || 0,
      photo: typeof x.photo === 'string' ? x.photo : '', avatar: typeof x.avatar === 'string' ? x.avatar : '',
      mypick: {
        auto: !!x.mypick?.auto && !!x.mypick?.id && !!x.mypick?.pw,
        id: String(x.mypick?.id || ''), pw: String(x.mypick?.pw || ''),
      },
    }));
}

export const findSaved = (list, id) => list.find((x) => norm(x.id) === norm(id)) || null;

/** 같은 아이디가 있으면 바꾸고, 없으면 맨 위에 더한다 */
export function upsertSaved(list, entry) {
  const rest = list.filter((x) => norm(x.id) !== norm(entry.id));
  return [{ ...entry, savedAt: entry.savedAt || Date.now() }, ...rest];
}

export const removeSaved = (list, id) => list.filter((x) => norm(x.id) !== norm(id));

/** 방금 로그인한 계정을 목록 맨 위로 (자주 쓰는 사람이 위에) */
export function touchSaved(list, id) {
  const e = findSaved(list, id);
  return e ? [e, ...list.filter((x) => x !== e)] : list;
}
