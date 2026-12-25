// 온라인 계정 (Firebase, 무료 요금제): 어느 컴퓨터에서나 같은 아이디·비밀번호로 로그인한다.
// - SDK 없이 REST로 부른다 (확장은 원격 코드를 못 싣고, 데스크톱 앱도 같은 코드를 쓴다).
// - 로그인 비밀번호는 그대로 보내지 않고 해시로 바꿔 보낸다. API 키는 원래 비밀번호로 잠가(profiles.js)
//   잠긴 채로만 올린다. 그래서 서버(구글)나 관리자는 키를 풀 수 없다.
// - 가입 코드는 서버 규칙(config/signup)이 확인한다. 코드 값은 앱에 들어 있지 않다.
// - 올리는 것: 계정(아이디, 이름, 잠긴 키, 키 앞뒤 일부, 색, 자동 로그아웃, 월 한도), 설정, 비용 합계.
//   책 진행은 컴퓨터마다 따로 (올리지 않음).
// - 비밀번호 찾기: Silo 비밀번호를 연결한 마이픽 아이디·비밀번호로 잠가 따로 둔다 (아래 recoveryKeys).
//   마이픽 비밀번호를 아는 본인만 풀 수 있고, 서버나 관리자는 풀 수 없다.
// 화면 없는 함수만 두어 node 테스트로 확인할 수 있게 한다. fetch는 바꿔 끼울 수 있다.

import { encryptKey, decryptKey, PBKDF2_ITER } from './profiles.js';

export const FIREBASE = {
  apiKey: 'AIzaSyAsWaQ_zM55ZwMA0GlodGXKR_eri3cJsSU',
  projectId: 'silo-42aa5',
};
const AUTH = 'https://identitytoolkit.googleapis.com/v1/accounts';
const TOKEN = 'https://securetoken.googleapis.com/v1/token';
const DOCS = `https://firestore.googleapis.com/v1/projects/${FIREBASE.projectId}/databases/(default)/documents`;

/** 인터넷이 안 될 때 나는 오류 (오프라인 로그인으로 넘어감) */
export class OfflineError extends Error {}
/** 화면에 그대로 보여 줄 오류 */
export class CloudError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = (s) => crypto.subtle.digest('SHA-256', enc.encode(s));

export const normId = (id) => (id || '').trim().toLowerCase();
/** 아이디 → Firebase에 쓰는 내부 이메일 (한글 아이디도 되게 해시로) */
export async function idEmail(id) {
  return `u${hex(await sha256(`silo-id:${normId(id)}`)).slice(0, 40)}@silo-app.com`;
}
/** 로그인용 비밀번호: 원래 비밀번호를 해시로 바꿔 보낸다 (키를 잠근 비밀번호가 서버로 가지 않게) */
export async function authPassword(id, pw) {
  return `s1-${hex(await sha256(`silo-auth:${normId(id)}:${pw}`))}`;
}

/**
 * 비밀번호 찾기에 쓰는 보조 로그인 계정의 주소·비밀번호와, 거기 둔 글을 푸는 열쇠.
 * 셋 다 Silo 아이디 + 마이픽 아이디 + 마이픽 비밀번호에서 천천히(PBKDF2) 뽑는다: 주소만 보고 마이픽 비밀번호를 맞혀 보기 어렵게.
 */
async function recoveryKeys({ id, mypickId, mypickPw }, iter) {
  const base = await crypto.subtle.importKey('raw', enc.encode(mypickPw), 'PBKDF2', false, ['deriveBits']);
  const salt = enc.encode(JSON.stringify(['silo-recover', normId(id), normId(mypickId)]));
  const h = hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, 768));
  return { email: `r${h.slice(0, 40)}@silo-app.com`, password: `r1-${h.slice(64, 128)}`, lock: h.slice(128) };
}
const LOCK_ITER = 1000; // 열쇠(lock)가 이미 길고 무작위라 여러 번 돌릴 필요가 없음
const NAME_MAX = 256; // 서버가 받는 표시 이름 길이

const AUTH_MSG = {
  EMAIL_EXISTS: '이미 있는 아이디예요.',
  EMAIL_NOT_FOUND: '없는 아이디예요. 처음이면 회원가입을 눌러 주세요.',
  INVALID_PASSWORD: '아이디나 비밀번호가 맞지 않아요.',
  INVALID_LOGIN_CREDENTIALS: '아이디나 비밀번호가 맞지 않아요.',
  USER_DISABLED: '쓸 수 없게 된 계정이에요.',
  TOO_MANY_ATTEMPTS_TRY_LATER: '너무 여러 번 시도했어요. 잠시 뒤에 다시 해 주세요.',
  TOKEN_EXPIRED: '다시 로그인해 주세요.',
  INVALID_REFRESH_TOKEN: '다시 로그인해 주세요.',
  USER_NOT_FOUND: '계정이 지워졌어요. 다시 가입해 주세요.',
};

// ---------- Firestore 값 바꾸기 ----------
export function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  return { mapValue: { fields: toFields(v) } };
}
export const toFields = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toValue(v)]));
export function fromValue(v) {
  if (!v || 'nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('mapValue' in v) return fromFields(v.mapValue.fields);
  return null;
}
export const fromFields = (f) => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, fromValue(v)]));

/** 계정 문서에 올리는 칸 (책 진행·풀린 키는 절대 넣지 않음) */
// name: 아이디, displayName: 사람 이름 (관리자가 콘솔에서 누구 계정인지 알아보게)
// genc·gmask: Gemini 키(잠금). oenc·omask: GPT 키(잠금). tier: 계정 등급(premium·basic, 가입 때 서버가 가입 코드로 정함. 없으면 특별 계정)
// photo: 프로필 사진(작은 data URL), avatar: 기본 그림 파일 이름 (lib/avatars.js). 따로 올림(setPhoto)
// mypickId·menc: 이 계정에 묶인 마이픽 아이디와 (Silo 비밀번호로 잠근) 마이픽 비밀번호. 일반 계정은 한 번 묶으면 아이디를 못 바꿈(서버 규칙)
export const PROFILE_FIELDS = ['name', 'displayName', 'color', 'enc', 'mask', 'genc', 'gmask', 'oenc', 'omask', 'lockAfterMin', 'monthlyLimit', 'createdAt', 'tier', 'photo', 'avatar', 'mypickId', 'menc'];
export const pickProfile = (p) => Object.fromEntries(PROFILE_FIELDS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
/** 사람 이름: 앞뒤 빈칸을 없애고 1~20자 */
export const cleanName = (n) => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 20);
/** 설정 중 올리는 것 (예전 평문 키 목록은 절대 올리지 않음) */
// autoGrab(책 자동 가져오기)은 기기마다 따로라 올리지 않는다: 같은 계정이 여러 기기에 있어도 켠 기기에서만 돎
export const pickSettings = (s) => { const { keys, apiKey, activeKeyId, autoGrab, ...rest } = s || {}; return rest; };

export function createCloud({ fetch: f = (...a) => globalThis.fetch(...a), now = () => Date.now(), recoverIter = PBKDF2_ITER } = {}) {
  async function call(url, init) {
    let res;
    try {
      res = await f(url, init);
    } catch (e) {
      throw new OfflineError(e?.message || '인터넷 연결 없음');
    }
    const text = await res.text();
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { /* 빈 몸 */ }
    if (!res.ok) {
      const m = String(body?.error?.message || '');
      // 로그인 쪽은 message에 코드(EMAIL_EXISTS 등), 저장소 쪽은 status에 코드(PERMISSION_DENIED 등)
      const code = /^[A-Z_]+( |$)/.test(m) ? m.split(' ')[0] : String(body?.error?.status || res.status);
      if (res.status >= 500) throw new OfflineError(`서버 오류 ${res.status}`);
      throw new CloudError(AUTH_MSG[code] || (res.status === 403 ? '서버가 거절했어요.' : `서버 오류 (${code})`), code);
    }
    return body;
  }
  const json = (method, body, token) => ({
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const auth = (path, body) => call(`${AUTH}:${path}?key=${FIREBASE.apiKey}`, json('POST', body));
  const toSession = (r) => ({ uid: r.localId, idToken: r.idToken, refreshToken: r.refreshToken, exp: now() + (Number(r.expiresIn) || 3600) * 1000 });

  /** 토큰이 곧 끝나면 새로 받는다. session 객체를 고쳐서 돌려준다. */
  async function fresh(s) {
    if (s.idToken && s.exp - now() > 120000) return s;
    const r = await call(`${TOKEN}?key=${FIREBASE.apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(s.refreshToken)}`,
    });
    Object.assign(s, { uid: r.user_id, idToken: r.id_token, refreshToken: r.refresh_token, exp: now() + (Number(r.expires_in) || 3600) * 1000 });
    return s;
  }
  /** 비밀번호 찾기용 보조 계정으로 로그인. 없으면 null */
  async function openRecovery(k) {
    try {
      return await auth('signInWithPassword', { email: k.email, password: k.password, returnSecureToken: true });
    } catch (e) {
      if (e instanceof CloudError && /LOGIN|INVALID_PASSWORD|NOT_FOUND/.test(e.code)) return null;
      throw e;
    }
  }
  async function readRecovery(k, text) {
    const [salt, iv, data] = String(text || '').split('.');
    return data ? decryptKey({ salt, iv, data, iter: LOCK_ITER }, k.lock) : null;
  }
  const doc = (s, path = '') => `${DOCS}/users/${s.uid}${path}`;
  async function getDoc(s, path) {
    await fresh(s);
    try {
      return fromFields((await call(doc(s, path), json('GET', undefined, s.idToken))).fields);
    } catch (e) {
      if (e.code === 'NOT_FOUND' || e.code === '404') return null;
      throw e;
    }
  }
  async function patch(s, path, data) {
    await fresh(s);
    const mask = Object.keys(data).map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
    await call(`${doc(s, path)}?${mask}`, json('PATCH', { fields: toFields(data) }, s.idToken));
  }

  return {
    fresh,
    /**
     * 회원가입: 가입 코드가 틀리면 만든 로그인 계정을 바로 지운다.
     * tiers: 시도할 등급 순서. 앱은 가입 코드가 어느 등급인지 모르므로(코드는 서버만 앎) 특별 → 일반 순으로
     * 계정 문서를 만들어 보고, 서버 규칙이 받아 준 등급이 그 계정의 등급이 된다. 돌려주는 세션에 tier가 붙는다.
     */
    async signUp({ id, password, code, profile, settings, tiers = ['premium', 'basic'] }) {
      const r = await auth('signUp', { email: await idEmail(id), password: await authPassword(id, password), returnSecureToken: true });
      const s = toSession(r);
      // 로그인 계정에도 이름을 붙여 둔다 (실패해도 가입은 계속: 계정 문서의 displayName이 기준)
      if (profile?.displayName) await auth('update', { idToken: s.idToken, displayName: profile.displayName, returnSecureToken: false }).catch(() => {});
      const denied = (e) => e instanceof CloudError && (e.code === 'PERMISSION_DENIED' || e.code === '403');
      for (const tier of tiers) {
        try {
          await call(`${DOCS}/users?documentId=${s.uid}`, json('POST', {
            fields: toFields({ ...pickProfile(profile), tier, signupCode: (code || '').trim(), settings: settings ? JSON.stringify(pickSettings(settings)) : '' }),
          }, s.idToken));
          return Object.assign(s, { tier });
        } catch (e) {
          if (denied(e) && tier !== tiers[tiers.length - 1]) continue; // 다음 등급으로 다시
          await auth('delete', { idToken: s.idToken }).catch(() => {});
          if (denied(e)) throw new CloudError('가입 코드가 맞지 않아요.', 'BAD_CODE');
          throw e;
        }
      }
      throw new CloudError('가입 코드가 맞지 않아요.', 'BAD_CODE');
    },
    /** 로그인: 세션과 계정 문서(없으면 null)를 돌려준다 */
    async signIn({ id, password }) {
      const s = toSession(await auth('signInWithPassword', { email: await idEmail(id), password: await authPassword(id, password), returnSecureToken: true }));
      const d = await getDoc(s, '');
      return { session: s, profile: d && pickProfile(d), settings: d?.settings ? safeParse(d.settings) : null };
    },
    async load(s) {
      const d = await getDoc(s, '');
      return d && { profile: pickProfile(d), settings: d.settings ? safeParse(d.settings) : null };
    },
    async saveProfile(s, p) {
      // 등급(tier)은 가입할 때 서버가 정한 것: 올리지 않는다 (서버 규칙도 바꾸기를 막음)
      // 사진은 클 수 있어서 바뀔 때만 따로 올림 (setPhoto)
      // 마이픽 계정은 바뀔 때만 따로 (setMypick)
      const { genc, gmask, oenc, omask, tier, photo, avatar, mypickId, menc, ...base } = pickProfile(p);
      await patch(s, '', base);
      // Gemini 키는 따로 (서버가 이 칸을 받지 않아도 나머지 저장은 되게)
      if (genc !== undefined || gmask !== undefined) {
        await patch(s, '', { genc: genc || '', gmask: gmask || '' }).catch((e) => console.warn('Gemini 키 온라인 저장 실패', e));
      }
      if (oenc !== undefined || omask !== undefined) {
        await patch(s, '', { oenc: oenc || '', omask: omask || '' }).catch((e) => console.warn('GPT 키 온라인 저장 실패', e));
      }
    },
    /** 이름 넣기·바꾸기: 계정 문서와 로그인 계정 둘 다 */
    async setName(s, displayName) {
      await patch(s, '', { displayName });
      await auth('update', { idToken: s.idToken, displayName, returnSecureToken: false }).catch(() => {});
    },
    /** 프로필 사진·기본 그림 저장 (어느 기기에서나 보이게) */
    setPhoto: (s, { photo = '', avatar = '' }) => patch(s, '', { photo, avatar }),
    /** 마이픽 계정 묶기·비밀번호 바꾸기 (일반 계정은 아이디가 이미 있으면 서버가 다른 아이디를 거절) */
    setMypick: (s, { mypickId, menc }) => patch(s, '', { mypickId, menc }),
    saveSettings: (s, settings) => patch(s, '', { settings: JSON.stringify(pickSettings(settings)) }),
    /** 비밀번호 바꾸기 (로그인 비밀번호와 키 잠금을 같이) */
    async changePassword(s, { id, password, enc, genc, oenc, menc }) {
      await fresh(s);
      const r = await auth('update', { idToken: s.idToken, password: await authPassword(id, password), returnSecureToken: true });
      Object.assign(s, toSession({ ...r, localId: s.uid }));
      if (enc) await patch(s, '', { enc }); // Gemini 키만 있는 계정은 Claude 키 칸이 없음
      // Gemini 키는 따로 (서버가 이 칸을 받지 않아도 비밀번호 바꾸기는 끝나게)
      if (genc) await patch(s, '', { genc }).catch((e) => console.warn('Gemini 키 온라인 저장 실패', e));
      if (oenc) await patch(s, '', { oenc }).catch((e) => console.warn('GPT 키 온라인 저장 실패', e));
      if (menc) await patch(s, '', { menc }).catch((e) => console.warn('마이픽 비밀번호 온라인 저장 실패', e));
    },
    /** 비밀번호 찾기 준비: 지금 Silo 비밀번호를 마이픽 계정으로 잠가 둔다 (이미 같은 값이면 그대로) */
    async saveRecovery({ id, mypickId, mypickPw, password }) {
      const k = await recoveryKeys({ id, mypickId, mypickPw }, recoverIter);
      const rec = await encryptKey(password, k.lock, LOCK_ITER);
      const text = [rec.salt, rec.iv, rec.data].join('.');
      if (text.length > NAME_MAX) return false; // 아주 긴 비밀번호는 둘 수 없음
      const r = await openRecovery(k) || await auth('signUp', { email: k.email, password: k.password, returnSecureToken: true });
      if (await readRecovery(k, r.displayName) === password) return true;
      await auth('update', { idToken: r.idToken, displayName: text, returnSecureToken: false });
      return true;
    },
    /** 비밀번호 찾기: 마이픽 아이디·비밀번호가 맞으면 Silo 비밀번호, 아니면 null */
    async findPassword({ id, mypickId, mypickPw }) {
      const k = await recoveryKeys({ id, mypickId, mypickPw }, recoverIter);
      return readRecovery(k, (await openRecovery(k))?.displayName);
    },
    /** 비밀번호 찾기 기록 지우기 (마이픽 계정을 바꾸거나 계정을 지울 때) */
    async dropRecovery({ id, mypickId, mypickPw }) {
      const r = await openRecovery(await recoveryKeys({ id, mypickId, mypickPw }, recoverIter));
      if (r) await auth('delete', { idToken: r.idToken });
    },
    /** 비용 더하기: 여러 컴퓨터에서 동시에 더해도 안 섞이게 서버에서 더한다 */
    async addCost(s, { usd = 0, pages = 0, gusd = 0, gpages = 0, ousd = 0, opages = 0, day }) {
      await fresh(s);
      const month = day.slice(0, 7);
      const dd = day.slice(8, 10);
      const name = `projects/${FIREBASE.projectId}/databases/(default)/documents/users/${s.uid}/cost/${month}`;
      const inc = (fieldPath, n) => ({ fieldPath, increment: Number.isInteger(n) ? { integerValue: String(n) } : { doubleValue: n } });
      const t = [];
      if (usd) t.push(inc('usd', usd), inc(`u${dd}`, usd));
      if (pages) t.push(inc(`p${dd}`, pages));
      // 그중 Gemini 몫
      if (gusd) t.push(inc('gusd', gusd), inc(`g${dd}`, gusd));
      if (gpages) t.push(inc(`q${dd}`, gpages));
      // 그중 GPT 몫
      if (ousd) t.push(inc('ousd', ousd), inc(`o${dd}`, ousd));
      if (opages) t.push(inc(`r${dd}`, opages));
      if (!t.length) return;
      await call(`${DOCS}:commit`, json('POST', { writes: [{ transform: { document: name, fieldTransforms: t } }] }, s.idToken));
    },
    /** 한 달 비용 {usd, gusd, ousd, days: {dd: {usd, pages, gusd, gpages, ousd, opages}}} (g: 그중 Gemini, o: 그중 GPT) */
    async monthCost(s, month) {
      const d = await getDoc(s, `/cost/${month}`);
      return monthFromDoc(d);
    },
    async deleteAccount(s) {
      await fresh(s);
      await call(doc(s, ''), json('DELETE', undefined, s.idToken)).catch(() => {});
      await auth('delete', { idToken: s.idToken });
    },
  };
}


function safeParse(t) { try { return JSON.parse(t); } catch { return null; } }

export function monthFromDoc(d) {
  const out = { usd: Number(d?.usd) || 0, gusd: Number(d?.gusd) || 0, ousd: Number(d?.ousd) || 0, days: {} };
  const NAME = { u: 'usd', p: 'pages', g: 'gusd', q: 'gpages', o: 'ousd', r: 'opages' };
  for (const [k, v] of Object.entries(d || {})) {
    const m = /^([upgqor])(\d\d)$/.exec(k);
    if (!m) continue;
    const day = (out.days[m[2]] ||= { usd: 0, pages: 0, gusd: 0, gpages: 0, ousd: 0, opages: 0 });
    day[NAME[m[1]]] = Number(v) || 0;
  }
  return out;
}
