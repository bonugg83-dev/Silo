import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeFirebase } from './fake-firebase.mjs';
import { createCloud, idEmail, authPassword, toFields, fromFields, pickSettings, pickProfile, monthFromDoc, OfflineError, cleanName } from '../app/lib/cloud.js';

test('아이디는 대소문자 상관없이 같은 내부 이메일, 한글도 됨', async () => {
  assert.equal(await idEmail(' Kim '), await idEmail('kim'));
  assert.match(await idEmail('김교정'), /^u[0-9a-f]{40}@silo-app\.com$/);
});

test('서버로 가는 비밀번호는 원래 비밀번호가 아님', async () => {
  const a = await authPassword('kim', '1234');
  assert.ok(!a.includes('1234'));
  assert.ok(a.length >= 6, 'Firebase 최소 6자');
  assert.notEqual(a, await authPassword('lee', '1234'));
});

test('Firestore 값 주고받기', () => {
  const o = { a: 1, b: 1.5, c: 'x', d: true, e: null, f: [1, 'y'], g: { h: 2 } };
  assert.deepEqual(fromFields(toFields(o)), o);
});

test('평문 키, 책 진행은 올리지 않음', () => {
  assert.deepEqual(pickSettings({ keys: [{ key: 'sk' }], apiKey: 'sk', verify: true }), { verify: true });
  const p = pickProfile({ id: 'local', name: 'kim', enc: {}, mask: 'm', book: 1 });
  assert.deepEqual(Object.keys(p).sort(), ['enc', 'mask', 'name']);
});

test('한 달 비용 문서 읽기', () => {
  assert.deepEqual(monthFromDoc({ usd: 0.75, u26: 0.75, p26: 3 }), { usd: 0.75, gusd: 0, ousd: 0, days: { 26: { usd: 0.75, pages: 3, gusd: 0, gpages: 0, ousd: 0, opages: 0 } } });
  assert.deepEqual(monthFromDoc({ usd: 0.75, u26: 0.75, p26: 5, gusd: 0.25, g26: 0.25, q26: 2 }), { usd: 0.75, gusd: 0.25, ousd: 0, days: { 26: { usd: 0.75, pages: 5, gusd: 0.25, gpages: 2, ousd: 0, opages: 0 } } }, 'Gemini 몫');
  assert.deepEqual(monthFromDoc({ usd: 0.5, u26: 0.5, p26: 4, ousd: 0.3, o26: 0.3, r26: 1 }), { usd: 0.5, gusd: 0, ousd: 0.3, days: { 26: { usd: 0.5, pages: 4, gusd: 0, gpages: 0, ousd: 0.3, opages: 1 } } }, 'GPT 몫');
  assert.deepEqual(monthFromDoc(null), { usd: 0, gusd: 0, ousd: 0, days: {} });
});

const res = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

test('인터넷이 끊기면 OfflineError', async () => {
  const c = createCloud({ fetch: async () => { throw new TypeError('Failed to fetch'); } });
  await assert.rejects(c.signIn({ id: 'kim', password: '1234' }), OfflineError);
});

test('가입 코드가 틀리면 만든 로그인 계정을 지우고 알림', async () => {
  const calls = [];
  const c = createCloud({
    fetch: async (url) => {
      calls.push(url);
      if (url.includes(':signUp')) return res(200, { localId: 'U', idToken: 'T', refreshToken: 'R', expiresIn: '3600' });
      if (url.includes('/users?documentId=U')) return res(403, { error: { code: 403, message: 'Missing or insufficient permissions.', status: 'PERMISSION_DENIED' } });
      return res(200, {});
    },
  });
  await assert.rejects(c.signUp({ id: 'kim', password: '1234', code: 'x', profile: { name: 'kim' } }), /가입 코드/);
  assert.ok(calls.some((u) => u.includes(':delete')));
});

test('없는 아이디 / 틀린 비밀번호 문구', async () => {
  const c = createCloud({ fetch: async () => res(400, { error: { message: 'INVALID_LOGIN_CREDENTIALS', status: 'INVALID_ARGUMENT' } }) });
  await assert.rejects(c.signIn({ id: 'kim', password: '1' }), /맞지 않아요/);
});

test('이름: 가입 때 계정 문서와 로그인 계정에 같이 남기고, 나중에 바꿀 수 있음', async () => {
  const calls = [];
  const c = createCloud({
    fetch: async (url, init) => {
      calls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
      if (url.includes(':signUp')) return res(200, { localId: 'U', idToken: 'T', refreshToken: 'R', expiresIn: '3600' });
      return res(200, {});
    },
  });
  const s = await c.signUp({ id: 'kim', password: '1234', code: 'ok', profile: { name: 'kim', displayName: '김교정' } });
  const upd = calls.find((x) => x.url.includes(':update'));
  assert.equal(upd.body.displayName, '김교정');
  const create = calls.find((x) => x.url.includes('/users?documentId=U'));
  assert.equal(create.body.fields.displayName.stringValue, '김교정');
  assert.equal(create.body.fields.name.stringValue, 'kim');
  calls.length = 0;
  await c.setName(s, '김바름');
  assert.ok(calls.some((x) => x.url.includes('updateMask.fieldPaths=displayName') && x.body.fields.displayName.stringValue === '김바름'));
  assert.ok(calls.some((x) => x.url.includes(':update') && x.body.displayName === '김바름'));
});

test('이름 다듬기', () => {
  assert.equal(cleanName('  김   교정 '), '김 교정');
  assert.equal(cleanName(''), '');
});

test('가입 등급: 특별(A)로 먼저 만들어 보고, 서버가 거절하면 일반(B)으로', async () => {
  const tiers = [];
  const c = createCloud({
    fetch: async (url, init) => {
      if (url.includes(':signUp')) return res(200, { localId: 'U', idToken: 'T', refreshToken: 'R', expiresIn: '3600' });
      if (url.includes('/users?documentId=U')) {
        const t = JSON.parse(init.body).fields.tier.stringValue;
        tiers.push(t);
        return t === 'basic' ? res(200, {}) : res(403, { error: { code: 403, message: 'x', status: 'PERMISSION_DENIED' } });
      }
      return res(200, {});
    },
  });
  const s = await c.signUp({ id: 'kim', password: '1234', code: 'B코드', profile: { name: 'kim' } });
  assert.deepEqual(tiers, ['premium', 'basic']);
  assert.equal(s.tier, 'basic');
});

test('등급은 계정 저장 때 올리지 않음 (서버가 정한 값)', async () => {
  const calls = [];
  const c = createCloud({ fetch: async (url, init) => { calls.push({ url, body: init?.body ? JSON.parse(init.body) : null }); return res(200, {}); } });
  await c.saveProfile({ uid: 'U', idToken: 'T', exp: Date.now() + 3600e3 }, { name: 'kim', tier: 'basic', monthlyLimit: 5 });
  assert.ok(calls.length && calls.every((x) => !x.url.includes('fieldPaths=tier') && !('tier' in (x.body?.fields || {}))));
  assert.equal(pickProfile({ name: 'kim', tier: 'basic' }).tier, 'basic');
});

test('비밀번호 찾기: 연결한 마이픽 계정이 맞을 때만, 바꾸면 새 비밀번호, 지우면 못 찾음', async () => {
  const fb = fakeFirebase();
  const c = createCloud({
    recoverIter: 1000,
    fetch: async (url, init) => {
      const r = fb.handle(url, init.method, JSON.parse(init.body), init.headers.Authorization);
      return res(r.status, r.body);
    },
  });
  const mp = { id: 'Kim', mypickId: 'mp-kim', mypickPw: 'mp-pass' };
  assert.equal(await c.findPassword(mp), null, '준비 전');
  await c.saveRecovery({ ...mp, password: '비밀1234' });
  assert.equal(await c.findPassword({ ...mp, id: 'kim', mypickId: 'MP-Kim' }), '비밀1234', '아이디는 대소문자 상관없음');
  assert.equal(await c.findPassword({ ...mp, mypickPw: 'x' }), null);
  assert.equal(await c.findPassword({ ...mp, id: 'lee' }), null);
  const server = JSON.stringify([...fb.users]);
  assert.ok(!server.includes('비밀1234') && !server.includes('mp-pass') && !server.includes('mp-kim'));
  await c.saveRecovery({ ...mp, password: 'new5678' });
  assert.equal(await c.findPassword(mp), 'new5678');
  assert.equal(fb.users.size, 1);
  assert.equal(await c.saveRecovery({ ...mp, password: '가'.repeat(80) }), false, '서버 칸(256자)보다 길면 두지 않음');
  await c.saveRecovery({ ...mp, password: '가'.repeat(40) });
  assert.ok([...fb.users.values()][0].displayName.length <= 256);
  await c.dropRecovery(mp);
  assert.equal(await c.findPassword(mp), null);
});
