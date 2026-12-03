// 이 기기에 저장한 로그인과 계정 등급 테스트 (가짜 Firebase, 가짜 마이픽 로그인 화면).
// - A 코드 = 특별 계정(설정 다 바꿈), B 코드 = 일반 계정(Sonnet·Opus만, 2차 검증·확대 켬, 50~70초, Gemini 안 씀, 회색)
// - 설정 → 이 기기에 저장 (마이픽 아이디·비밀번호 같이) → 로그인 화면 왼쪽 목록 → 누르면 Silo와 마이픽 둘 다 로그인
// - 목록에서 누구나 지울 수 있음
// 실행: node tests/e2e-saved-logins.mjs  (SHOTS=폴더 를 주면 스크린숏)
import { appForChrome } from './harness.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fakeFirebase } from './fake-firebase.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const extPath = appForChrome();
const KEY = 'sk-ant-api03-TESTKEY_abcdefghijklmnopqrstuvwxyz1234';
const userDataDir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'e2e-saved-'));
const context = await chromium.launchPersistentContext(userDataDir, {
  headless: true, channel: 'chromium',
  args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`],
});
const fb = fakeFirebase({ premium: 'ACODE', basic: 'BCODE' });
await fb.install(context);

// 가짜 마이픽: 로그인 화면(아이디·비밀번호·로그인 상태 유지·로그인 버튼), 로그인하면 쿠키 mp=<아이디>
const logins = [];
await context.route('https://www.mypickebook.org/**', async (route) => {
  const req = route.request();
  const url = new URL(req.url());
  const cookie = req.headers().cookie || '';
  const html = (b) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta charset="utf-8"><body>${b}</body>` });
  if (url.pathname === '/member/login.html') {
    return html(`<a href="/member/login.html">로그인</a><div class="login_box"><h2>LOGIN</h2>
      <form method="post" action="/member/login_ok.php"><input type="text" name="user_id" placeholder="아이디"><input type="password" name="user_pw">
      <label><input type="checkbox" name="keep"> 로그인 상태 유지</label><button type="submit">로그인</button></form>
      <a href="/member/join.html">회원가입</a></div>`);
  }
  if (url.pathname === '/member/login_ok.php') {
    const f = new URLSearchParams(req.postData() || '');
    logins.push({ id: f.get('user_id'), pw: f.get('user_pw'), keep: f.get('keep') });
    if (f.get('user_pw') !== 'mp-pass') return html('<script>alert("비밀번호가 틀렸습니다");history.back()</script>');
    return html(`<script>document.cookie='mp=${f.get('user_id')};path=/';location.href='/'</script>`);
  }
  if (url.pathname === '/mypage/book.html') {
    return /mp=/.test(cookie) ? html('<table><tbody><tr><td>봉사실적</td></tr></tbody></table>') : html('<h2>로그인</h2><input name="user_id">');
  }
  return html(/mp=/.test(cookie) ? '<a href="/member/logout.php">로그아웃</a> 마이픽 홈' : '<a href="/member/login.html">로그인</a> 마이픽 홈');
});

let [sw] = context.serviceWorkers();
if (!sw) sw = await context.waitForEvent('serviceworker');
const extId = new URL(sw.url()).host;
const errors = [];
const site = await context.newPage();
await site.goto('https://www.mypickebook.org/');
const panel = await context.newPage();
panel.on('pageerror', (e) => errors.push(e.message));
await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
await panel.waitForFunction(() => document.body.classList.contains('auth-open'));
assert.ok(!(await panel.isVisible('#savedList')), '저장한 계정이 없으면 목록 없음');

async function signup(name, code) {
  if (await panel.isVisible('#toSignup')) await panel.click('#toSignup');
  await panel.waitForFunction(() => document.activeElement?.id === 'newDisplayName', null, { timeout: 3000 }).catch(() => {});
  await panel.fill('#newDisplayName', name); await panel.fill('#newName', name);
  await panel.fill('#newPw1', 'pw12'); await panel.fill('#newPw1b', 'pw12');
  await panel.fill('#newCode', code);
  await panel.fill('#newKey', KEY);
  await panel.click('#btnSignup');
}
const docOf = (id) => [...fb.docs.entries()].find(([k, v]) => k.startsWith('/users/') && v.name?.stringValue === id)?.[1];

// 틀린 코드
await signup('nobody', 'WRONG');
await panel.waitForFunction(() => /가입 코드가 맞지 않아요/.test(document.querySelector('#gateMsg').textContent));
assert.equal(fb.users.size, 0);

// B 코드 = 일반 계정
await signup('basic1', 'BCODE');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'));
assert.equal(docOf('basic1').tier.stringValue, 'basic', '서버에 일반 등급');
let st = await panel.evaluate(() => chrome.storage.local.get(null));
assert.equal(st.profiles[0].tier, 'basic');
assert.deepEqual([st.settings.priority, st.settings.verify, st.settings.zoom, st.settings.pacing, st.settings.paceMinSec, st.settings.paceMaxSec], ['claude', true, true, true, 50, 70]);
await panel.click('#btnOpenSettings');
await panel.waitForTimeout(500);
assert.ok(await panel.isVisible('#tierNote'), '일반 계정 안내');
for (const id of ['aiPriority', 'geminiModel', 'verify', 'zoom', 'pacing', 'paceMinSec', 'paceMaxSec', 'btnSetGKey']) {
  assert.ok(await panel.isDisabled(`#${id}`), `${id} 잠김`);
}
assert.deepEqual(await panel.$$eval('#claudeModel option', (o) => o.map((x) => x.value)), ['claude-opus-5-5', 'claude-sonnet-5-5'], 'Sonnet·Opus만');
assert.ok(!(await panel.isDisabled('#claudeModel')), 'Sonnet·Opus 사이는 고를 수 있음');
assert.ok(!(await panel.isDisabled('#autoVisuals')), '나머지는 각자');
assert.match(await panel.textContent('#meTier'), /일반 계정/);
assert.ok(!(await panel.isVisible('#lockAfter')), '자동 로그아웃 설정은 없어짐');
// 등급은 본인이 못 바꿈 (서버 규칙)
const ses = (await panel.evaluate(() => chrome.storage.session.get('cloud'))).cloud;
const r = fb.handle(`https://firestore.googleapis.com/v1/projects/p/databases/(default)/documents/users/${ses.uid}?updateMask.fieldPaths=tier`, 'PATCH',
  { fields: { tier: { stringValue: 'premium' } } }, `Bearer ${ses.idToken}`);
assert.equal(r.status, 403, '일반 → 특별로 스스로 못 올림');
if (process.env.SHOTS) {
  await panel.setViewportSize({ width: 420, height: 900 });
  await panel.waitForTimeout(400);
  await panel.screenshot({ path: path.join(process.env.SHOTS, 'basic-settings.png') });
}

// 이 기기에 저장 + 마이픽도 자동 로그인
await panel.click('#btnSaveDevice');
await panel.fill('#saveSiloPw', 'nope');
await panel.click('#btnSaveDeviceGo');
await panel.waitForFunction(() => /비밀번호가 맞지 않아요/.test(document.querySelector('#settingsMsg').textContent));
await panel.fill('#saveSiloPw', 'pw12');
await panel.check('#mypickAuto');
await panel.click('#btnSaveDeviceGo');
await panel.waitForFunction(() => /마이픽 아이디와 비밀번호/.test(document.querySelector('#settingsMsg').textContent));
await panel.fill('#mypickId', 'mp-user');
await panel.fill('#mypickPw', 'mp-pass');
await panel.click('#btnSaveDeviceGo');
await panel.waitForFunction(() => /이 기기에 저장했어요/.test(document.querySelector('#settingsMsg').textContent));
assert.match(await panel.textContent('#savedInfo'), /마이픽도 자동 로그인/);
// 저장하자마자 마이픽 로그인
await site.waitForFunction(() => /mp=mp-user/.test(document.cookie), null, { timeout: 20000 });
assert.equal(logins.at(-1).id, 'mp-user');
assert.equal(logins.at(-1).keep, 'on', '로그인 상태 유지도 체크');
const vaultText = (await panel.evaluate(() => chrome.storage.local.get('__testVault'))).__testVault;
assert.ok(vaultText.includes('mp-user'));
assert.ok(!(await panel.evaluate(() => JSON.stringify(Object.entries(localStorage)))).includes('pw12'), '비밀번호를 다른 데 남기지 않음');

// 로그아웃 → 왼쪽 목록 → 누르면 Silo + 마이픽 로그인
await panel.click('#btnLogout');
await panel.waitForFunction(() => document.body.classList.contains('auth-open'));
await panel.waitForSelector('#savedList:not(.hidden)');
await context.clearCookies();
await site.goto('https://www.mypickebook.org/');
const before = logins.length;
if (process.env.SHOTS) {
  for (const [w, h] of [[1280, 820], [400, 860]]) {
    await panel.setViewportSize({ width: w, height: h });
    await panel.waitForTimeout(400);
    await panel.screenshot({ path: path.join(process.env.SHOTS, `saved-login-${w}.png`) });
  }
}
assert.match(await panel.textContent('#savedItems'), /basic1/);
await panel.click('#savedItems .saved-go');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'));
await site.waitForFunction(() => /mp=mp-user/.test(document.cookie), null, { timeout: 25000 });
assert.ok(logins.length > before, '마이픽 로그인 화면에서 로그인함');

// 저장 비밀번호가 틀려진 경우 (다른 기기에서 비밀번호를 바꿈)
await panel.click('#btnOpenSettings');
await panel.click('#btnLogout');
await panel.waitForFunction(() => document.body.classList.contains('auth-open'));
await panel.evaluate(() => chrome.storage.local.get('__testVault').then((r) => {
  const l = JSON.parse(r.__testVault); l[0].pw = 'old'; return chrome.storage.local.set({ __testVault: JSON.stringify(l) });
}));
await panel.reload();
await panel.waitForSelector('#savedList:not(.hidden)');
await panel.click('#savedItems .saved-go');
await panel.waitForFunction(() => /저장한 비밀번호가 맞지 않아요/.test(document.querySelector('#gateMsg').textContent));
assert.equal(await panel.inputValue('#loginId'), 'basic1', '아이디는 채워 둠');

// 목록에서 지우기 (누구나)
await panel.click('#savedItems .saved-del');
await panel.waitForSelector('#askDlg[open]');
await panel.click('#askOk');
await panel.waitForSelector('#savedList', { state: 'hidden' });
assert.equal(JSON.parse((await panel.evaluate(() => chrome.storage.local.get('__testVault'))).__testVault).length, 0);

// A 코드 = 특별 계정: 다 바꿀 수 있음
await signup('prem1', 'ACODE');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'));
assert.equal(docOf('prem1').tier.stringValue, 'premium');
await panel.click('#btnOpenSettings');
await panel.waitForTimeout(400);
assert.ok(!(await panel.isVisible('#tierNote')));
for (const id of ['aiPriority', 'verify', 'zoom', 'pacing']) assert.ok(!(await panel.isDisabled(`#${id}`)), `${id} 바꿀 수 있음`);
assert.ok((await panel.$$eval('#claudeModel option', (o) => o.length)) > 2);
assert.match(await panel.textContent('#meTier'), /특별 계정/);

// 등급 칸이 없는 예전 계정 = 특별 계정
const { tierOf } = await import('../app/lib/tier.js');
assert.equal(tierOf({ name: 'old' }), 'premium');

assert.deepEqual(errors, []);
console.log('통과: A·B 가입 코드 등급, 일반 계정 잠금, 이 기기에 저장, 목록 눌러 Silo·마이픽 자동 로그인, 틀린 저장 비밀번호, 목록에서 지우기');
await context.close();
