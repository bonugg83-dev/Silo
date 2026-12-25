// 이 기기에 저장한 로그인과 계정 등급 테스트 (가짜 Firebase, 가짜 마이픽 로그인 화면).
// - A 코드 = 특별 계정, B 코드 = 일반 계정(설정은 다 바꾸고 쪽 넘김만 40~60초 고정, 회색)
// - 설정 → 이 기기에 저장 (마이픽 아이디·비밀번호 같이) → 로그인 화면 왼쪽 목록 → 누르면 Silo와 마이픽 둘 다 로그인
// - 목록에서 누구나 지울 수 있음
// - 마이픽 계정: 가입할 때 마이픽에 로그인해 확인하고 계정에 묶음. 일반 계정은 못 바꾸고, 사이트에서 다른 마이픽으로
//   로그인돼 있으면 교정하기를 막음(아이디가 달라서 교정할 수 없어요). 마이픽이 없는 계정은 로그인하자마자 물어봄
// - 가입 코드는 가려지고(***) API 키는 보임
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
  if (url.pathname === '/member/modify.html') { // 회원정보 수정: 로그인한 아이디가 보임
    const m = /mp=([^;]+)/.exec(cookie);
    return m ? html(`<form action="/member/modify_ok.php"><input name="user_id" value="${m[1]}" readonly></form>`) : html('<h2>로그인</h2><input name="user_id">');
  }
  if (url.pathname === '/member/logout.php') {
    return html(`<script>document.cookie='mp=; Max-Age=0; path=/';location.href='/'</script>`);
  }
  if (url.pathname === '/mypage/book.html') {
    return /mp=/.test(cookie) ? html('<table><tbody><tr><td>봉사실적</td></tr></tbody></table>') : html('<h2>로그인</h2><input name="user_id">');
  }
  return html(/mp=/.test(cookie) ? '<a href="/member/logout.php">로그아웃</a> 마이픽 홈' : '<a href="/member/login.html">로그인</a> 마이픽 홈');
});

// 키 확인 (설정 화면): 모델 목록 조회
await context.route('https://api.anthropic.com/**', (route) => route.fulfill({ status: route.request().headers()['x-api-key'] === KEY ? 200 : 401, contentType: 'application/json', body: '{"data":[]}' }));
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
await panel.evaluate(() => chrome.storage.local.set({ __testMypickCheck: true })); // 마이픽 계정 확인 켬 (진짜 앱처럼)
assert.equal(await panel.getAttribute('#newCode', 'type'), 'password', '가입 코드는 가려짐');
assert.equal(await panel.getAttribute('#newKey', 'type'), 'text', 'API 키는 보임');
assert.equal(await panel.getAttribute('#newKeyValue', 'type'), 'text');
assert.equal(await panel.getAttribute('#newGKey', 'type'), 'text');
const siteCookie = () => site.evaluate(() => document.cookie).catch(() => '');
const waitMypick = async (id, timeout = 30000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if ((await siteCookie()).includes(`mp=${id}`)) return; await new Promise((r) => setTimeout(r, 300)); }
  throw new Error(`마이픽이 ${id}로 로그인되지 않음: ${await siteCookie()}`);
};

async function signup(name, code, mp = 'mp-user', mpPw = 'mp-pass') {
  if (await panel.isVisible('#toSignup')) await panel.click('#toSignup');
  await panel.waitForFunction(() => document.activeElement?.id === 'newDisplayName', null, { timeout: 3000 }).catch(() => {});
  await panel.fill('#newDisplayName', name); await panel.fill('#newName', name);
  await panel.fill('#newPw1', 'pw12'); await panel.fill('#newPw1b', 'pw12');
  await panel.fill('#newCode', code);
  await panel.fill('#newKey', KEY);
  await panel.fill('#newMypickId', mp);
  await panel.fill('#newMypickPw', mpPw);
  await panel.click('#btnSignup');
}
const docOf = (id) => [...fb.docs.entries()].find(([k, v]) => k.startsWith('/users/') && v.name?.stringValue === id)?.[1];

// 틀린 코드
await signup('nobody', 'WRONG');
await panel.waitForFunction(() => /가입 코드가 맞지 않아요/.test(document.querySelector('#gateMsg').textContent));
assert.equal(fb.users.size, 0);

// 마이픽 비밀번호가 틀리면 가입 안 됨 (마이픽에 로그인해 확인)
await signup('badmp', 'BCODE', 'mp-user', 'wrong');
await panel.waitForFunction(() => /마이픽 아이디나 비밀번호가 맞지 않아요/.test(document.querySelector('#gateMsg').textContent), null, { timeout: 40000 });
assert.equal(fb.users.size, 0, '마이픽 확인 전에는 계정을 만들지 않음');

// B 코드 = 일반 계정 (마이픽 mp-user 로 묶임)
await signup('basic1', 'BCODE');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'), null, { timeout: 40000 });
assert.equal(docOf('basic1').tier.stringValue, 'basic', '서버에 일반 등급');
assert.equal(docOf('basic1').mypickId.stringValue, 'mp-user', '마이픽 아이디가 계정에 묶임');
assert.ok(docOf('basic1').menc?.mapValue, '마이픽 비밀번호는 잠가서 저장');
assert.ok(!JSON.stringify(docOf('basic1')).includes('mp-pass'), '마이픽 비밀번호 글자는 서버에 없음');
await waitMypick('mp-user');
let st = await panel.evaluate(() => chrome.storage.local.get(null));
assert.equal(st.profiles[0].tier, 'basic');
assert.equal(st.settings.pacing, false, '일반 계정도 기본은 쪽 넘김 간격 없음 (0.5.19)');
await panel.click('#btnOpenSettings');
await panel.waitForTimeout(500);
await panel.click('.set-tab[data-tab="setCheck"]'); // 설정 → 검수 (AI · 작업 · 비용)
await panel.evaluate(() => document.querySelector('[data-fold="moreBox"][aria-expanded="false"]')?.click()); // 세부 설정 펼치기 (0.5.24)
for (const id of ['pacing', 'paceMinSec', 'paceMaxSec']) assert.ok(!(await panel.isDisabled(`#${id}`)), `${id}도 일반 계정이 바꿈 (0.5.19)`);
for (const id of ['ai1', 'ai2', 'zoom']) assert.ok(!(await panel.isDisabled(`#${id}`)), `${id}는 일반 계정도 바꿈`);
assert.ok(await panel.isVisible('#ai2Row') && await panel.isVisible('#gemKeyArea'), '2순위 AI와 Gemini 키 칸도 보임');
assert.ok((await panel.$$eval('#ai1 option', (o) => o.length)) > 2, '모델도 다 고름');
assert.equal(await panel.inputValue('#paceMinSec'), '30');
assert.equal(await panel.inputValue('#paceMaxSec'), '55');
await panel.click('.set-tab[data-tab="setAcct"]');
assert.match(await panel.textContent('#meSub'), /일반 계정/);
assert.equal(await panel.textContent('#claudeKeyState'), '유효', '키 글자 대신 상태만');
assert.ok(!(await panel.textContent('#settings')).includes('TESTKEY'));
for (const id of ['changePwBox', 'nameBox', 'saveDeviceBox', 'deleteBox']) assert.ok(!(await panel.evaluate((x) => document.getElementById(x).classList.contains('open'), id)), `${id}는 접혀 있음`);
assert.ok(!(await panel.textContent('#settings')).includes('한 쪽에 약'), '옵션별 비용 안내 없음');

// 프로필 사진: 가운데를 잘라 작게, 계정(서버)에 저장
const png = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '../app/icon128.png'));
await panel.setInputFiles('#photoFile', { name: 'me.png', mimeType: 'image/png', buffer: png });
await panel.waitForFunction(() => /프로필 사진을 바꿨어요/.test(document.querySelector('#settingsMsg').textContent));
assert.match(docOf('basic1').photo?.stringValue || '', /^data:image\/jpeg;base64,/, '사진이 계정 문서에 저장됨');
assert.match(await panel.evaluate(() => document.getElementById('meAvatar').style.backgroundImage), /data:image\/jpeg/);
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

// 일반 계정: 마이픽 아이디는 회색으로 못 바꿈, 서버도 거절
assert.equal(logins.at(-1).id, 'mp-user');
assert.equal(logins.at(-1).keep, null, '로그인 상태 유지는 체크하지 않음');
await panel.click('.fold[data-fold="mypickAcctBox"]');
assert.match(await panel.textContent('#mypickInfo'), /mp-user/);
assert.ok(await panel.isDisabled('#mypickId'), '일반 계정은 마이픽 아이디 잠김');
assert.equal(await panel.inputValue('#mypickId'), 'mp-user');
assert.ok(!(await panel.isVisible('#mypickAutoOpt')), '일반 계정은 늘 자동 로그인');
const r2 = fb.handle(`https://firestore.googleapis.com/v1/projects/p/databases/(default)/documents/users/${ses.uid}?updateMask.fieldPaths=mypickId`, 'PATCH',
  { fields: { mypickId: { stringValue: 'mp-other' } } }, `Bearer ${ses.idToken}`);
assert.equal(r2.status, 403, '일반 계정은 마이픽 아이디를 서버에서도 못 바꿈');

// 남이 사이트에서 다른 마이픽으로 로그인 → 교정하기를 누르면 다시 로그인하지 않고 막기만
await site.goto('https://www.mypickebook.org/member/logout.php');
await site.goto('https://www.mypickebook.org/member/login.html');
await site.fill('input[name="user_id"]', 'mp-other');
await site.fill('input[name="user_pw"]', 'mp-pass');
await site.click('button[type="submit"]');
await waitMypick('mp-other');
await panel.click('#btnCloseSettings');
await panel.waitForTimeout(400);
await panel.click('#btnAnalyze');
await panel.waitForFunction(() => /^등록된 마이픽 아이디와 달라 교정할 수 없어요\.$/.test(document.querySelector('#error').textContent), null, { timeout: 20000 });
assert.match(await siteCookie(), /mp=mp-other/, '남의 마이픽을 로그아웃시키지 않음');
// 마이픽에서 로그아웃한 뒤 누르면 연결된 마이픽으로 로그인만 하고 교정 시작
await site.goto('https://www.mypickebook.org/member/logout.php');
await site.waitForFunction(() => !/mp=/.test(document.cookie));
await panel.click('#btnAnalyze');
await waitMypick('mp-user', 40000);
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on') && !/달라/.test(document.querySelector('#error').textContent), null, { timeout: 20000 });
await panel.click('#btnOpenSettings');
await panel.waitForTimeout(400);

// 자동로그인 (예전 '이 기기에 저장', Silo 로그인만, 마이픽은 계정에 있음)
assert.equal(await panel.getAttribute('#autoLoginSw', 'aria-checked'), 'false');
await panel.click('#autoLoginSw');
await panel.fill('#saveSiloPw', 'nope');
await panel.click('#btnSaveDeviceGo');
await panel.waitForFunction(() => /비밀번호가 맞지 않아요/.test(document.querySelector('#settingsMsg').textContent));
await panel.fill('#saveSiloPw', 'pw12');
await panel.click('#btnSaveDeviceGo');
await panel.waitForFunction(() => /자동로그인을 켰어요.*마이픽까지/.test(document.querySelector('#settingsMsg').textContent));
const vaultText = (await panel.evaluate(() => chrome.storage.local.get('__testVault'))).__testVault;
assert.ok(!vaultText.includes('mp-pass'), '기기에는 마이픽 비밀번호를 두지 않음');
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
assert.match(await panel.evaluate(() => document.querySelector('#savedItems .avatar').style.backgroundImage), /data:image\/jpeg/, '목록에도 프로필 사진');
await panel.click('#savedItems .saved-go');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'));
await waitMypick('mp-user');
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

// 계정이 많으면(0.5.24): 창 높이는 그대로, 창 안에서만 위아래로. 드래그 바를 끌어도 움직임
{
  const keep = (await panel.evaluate(() => chrome.storage.local.get('__testVault'))).__testVault;
  const names = ['김하늘', '박서준', '이도윤', '최지우', '정민서', '한예린', '오태양', '윤가람', '서은우'];
  const setN = async (n) => {
    const list = names.slice(0, n).map((name, i) => ({ id: `silo0${i + 1}`, name, color: i, pw: 'x', savedAt: 1, mypick: {} }));
    await panel.evaluate((v) => chrome.storage.local.set({ __testVault: v }), JSON.stringify(list));
    await panel.reload();
    await panel.waitForFunction((k) => document.querySelectorAll('.saved-row').length === k, n);
    await panel.waitForFunction(() => !document.body.classList.contains('splashing'), null, { timeout: 8000 }).catch(() => {});
  };
  const shot = async (name) => { if (process.env.SHOTS) { await panel.waitForTimeout(400); await panel.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); } };
  const m = () => panel.evaluate(() => {
    const it = document.querySelector('#savedItems');
    const gate = document.querySelector('#gate');
    return { h: it.clientHeight, top: it.scrollTop, max: it.scrollHeight - it.clientHeight, bar: !document.querySelector('#savedBar').hidden, page: gate.scrollHeight - gate.clientHeight };
  });
  await panel.setViewportSize({ width: 1152, height: 720 });
  await setN(3);
  assert.equal((await m()).bar, false, '적으면 드래그 바 없음');
  await shot('list-3');
  await setN(9);
  let s = await m();
  assert.ok(s.bar && s.max > 0 && s.page <= 0, `창 안에서만 움직이고 로그인 화면은 안 늘어남 ${JSON.stringify(s)}`);
  await shot('list-9');
  const b = await panel.locator('#savedBar span').boundingBox();
  await panel.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await panel.mouse.down();
  await panel.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 400, { steps: 5 });
  await panel.mouse.up();
  s = await m();
  assert.ok(s.top >= s.max - 1, '드래그 바를 끝까지 끌면 맨 아래');
  assert.ok(!(await panel.evaluate(() => document.querySelector('#savedWin').classList.contains('more'))));
  await shot('list-9-end');
  await panel.setViewportSize({ width: 420, height: 860 });
  await panel.evaluate(() => { document.querySelector('#savedItems').scrollTop = 0; });
  assert.ok((await m()).bar && (await m()).h <= 238, '좁은 화면에서는 더 낮게');
  await shot('list-9-narrow');
  await panel.setViewportSize({ width: 1280, height: 820 });
  await panel.evaluate((v) => chrome.storage.local.set({ __testVault: v }), keep);
  await panel.reload();
  await panel.waitForFunction(() => document.querySelectorAll('.saved-row').length === 1);
}

// 목록에서 지우기 (누구나)
await panel.click('#savedItems .saved-del');
await panel.waitForSelector('#askDlg[open]');
await panel.click('#askOk');
await panel.waitForSelector('#savedList', { state: 'hidden' });
assert.equal(JSON.parse((await panel.evaluate(() => chrome.storage.local.get('__testVault'))).__testVault).length, 0);

// A 코드 = 특별 계정: 다 바꿀 수 있음
await signup('prem1', 'ACODE', 'mp-prem');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'), null, { timeout: 40000 });
assert.equal(docOf('prem1').tier.stringValue, 'premium');
await waitMypick('mp-prem');
await panel.click('#btnOpenSettings');
await panel.waitForTimeout(400);
await panel.click('.set-tab[data-tab="setCheck"]');
for (const id of ['ai1', 'ai2', 'zoom', 'pacing']) assert.ok(!(await panel.isDisabled(`#${id}`)), `${id} 바꿀 수 있음`);
assert.ok(await panel.isVisible('#ai2Row'), '특별 계정은 2순위 AI');
assert.ok((await panel.$$eval('#ai1 option', (o) => o.length)) > 2);
assert.match(await panel.textContent('#meSub'), /특별 계정/);
if (process.env.SHOTS) {
  await panel.click('.set-tab[data-tab="setAcct"]');
  await panel.click('.fold[data-fold="changePwBox"]');
  await panel.setViewportSize({ width: 420, height: 1300 });
  await panel.waitForTimeout(600);
  await panel.screenshot({ path: path.join(process.env.SHOTS, 'premium-settings.png') });
  await panel.click('.set-tab[data-tab="setCheck"]');
}
await panel.selectOption('#ai2', '');
assert.equal((await panel.evaluate(() => chrome.storage.local.get('settings'))).settings.fallback, false, '2순위 없음');
await panel.click('.set-tab[data-tab="setAcct"]');

// 마이픽 계정이 없는 예전 계정: 로그인하자마자 연결 창
await panel.click('#btnLogout');
await panel.waitForFunction(() => document.body.classList.contains('auth-open'));
const premKey = [...fb.docs.keys()].find((k) => fb.docs.get(k).name?.stringValue === 'prem1');
const pd = fb.docs.get(premKey); delete pd.mypickId; delete pd.menc;
await panel.evaluate(() => chrome.storage.local.get('profiles').then(({ profiles }) => {
  for (const p of profiles) if (p.name === 'prem1') { delete p.mypickId; delete p.menc; }
  return chrome.storage.local.set({ profiles });
}));
await panel.reload();
await panel.waitForFunction(() => document.body.classList.contains('auth-open'));
await panel.fill('#loginId', 'prem1');
await panel.fill('#loginPw', 'pw12');
await panel.click('#btnLogin');
await panel.waitForSelector('#mypickDlg[open]', { timeout: 10000 });
assert.ok(!(await panel.isVisible('#mypickDlgSiloPw')), '방금 로그인했으니 Silo 비밀번호는 다시 안 물음');
await panel.fill('#mypickDlgId', 'mp-prem2');
await panel.fill('#mypickDlgPw', 'wrong');
await panel.click('#mypickOk');
await panel.waitForFunction(() => /맞지 않아요/.test(document.querySelector('#mypickMsg').textContent), null, { timeout: 40000 });
await panel.fill('#mypickDlgPw', 'mp-pass');
await panel.click('#mypickOk');
await panel.waitForSelector('#mypickDlg', { state: 'hidden', timeout: 40000 });
assert.equal(fb.docs.get(premKey).mypickId.stringValue, 'mp-prem2', '연결한 마이픽이 계정에 저장됨');
await waitMypick('mp-prem2');

// 비밀번호 찾기: 연결한 마이픽 계정으로 확인하고 새 비밀번호를 정하면 바로 로그인, API 키는 그대로
const until = async (f, what) => { for (let i = 0; i < 100; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error(what); };
const recoveries = () => [...fb.users].filter(([k, v]) => k.startsWith('r') && v.displayName).length;
await until(() => recoveries() >= 2, '로그인·연결한 뒤 비밀번호 찾기가 준비됨');
assert.ok(!JSON.stringify([...fb.users]).includes('pw12') && !JSON.stringify([...fb.users]).includes('mp-pass'), '서버에 비밀번호 글자는 없음');
await panel.evaluate(() => chrome.storage.session.clear());
await panel.evaluate(() => chrome.storage.local.clear()); // 처음 쓰는 기기
await panel.evaluate(() => chrome.storage.local.set({ __testMypickCheck: true }));
await panel.reload();
await panel.waitForFunction(() => document.body.classList.contains('auth-open'));
await panel.fill('#loginId', 'prem1');
await panel.click('#toForgot');
assert.equal(await panel.inputValue('#forgotId'), 'prem1', '넣어 둔 아이디를 그대로 가져옴');
if (process.env.SHOTS) for (const [w, h] of [[360, 760], [1280, 820]]) {
  await panel.setViewportSize({ width: w, height: h });
  await panel.waitForTimeout(500);
  await panel.screenshot({ path: path.join(process.env.SHOTS, `forgot-${w}.png`) });
}
const reset = async (mp, mpPw, pw, pw2 = pw) => {
  await panel.fill('#forgotMypickId', mp); await panel.fill('#forgotMypickPw', mpPw);
  await panel.fill('#forgotPw', pw); await panel.fill('#forgotPw2', pw2);
  await panel.click('#btnReset');
};
const says = (re) => panel.waitForFunction((r) => new RegExp(r).test(document.querySelector('#gateMsg').textContent), re, { timeout: 15000 });
await reset('mp-prem2', 'mp-pass', 'new34', 'other'); await says('서로 달라요');
await reset('mp-prem2', 'wrong', 'new34'); await says('찾지 못했어요');
await reset('mp-user', 'mp-pass', 'new34'); await says('찾지 못했어요'); // 다른 사람 마이픽
await reset('MP-prem2', 'mp-pass', 'new34');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'), null, { timeout: 15000 });
const un = (await panel.evaluate(() => chrome.storage.session.get('unlock'))).unlock;
assert.equal(un.key, KEY, 'API 키는 다시 안 넣어도 됨');
assert.equal(un.mpw, 'mp-pass', '마이픽 비밀번호도 그대로 풀림');
const { createCloud } = await import('../app/lib/cloud.js');
const direct = createCloud({ fetch: async (url, init) => {
  let body = init.body; try { body = JSON.parse(body); } catch { /* form */ }
  const r = fb.handle(url, init.method, body, init.headers.Authorization);
  return { ok: r.status < 400, status: r.status, text: async () => JSON.stringify(r.body) };
} });
await assert.rejects(direct.signIn({ id: 'prem1', password: 'pw12' }), /맞지 않아요/, '예전 비밀번호로는 못 들어감');
await until(async () => (await direct.findPassword({ id: 'prem1', mypickId: 'mp-prem2', mypickPw: 'mp-pass' })) === 'new34', '다음에 또 찾을 수 있게 새 비밀번호로 준비됨');

// 등급 칸이 없는 예전 계정 = 특별 계정
const { tierOf } = await import('../app/lib/tier.js');
assert.equal(tierOf({ name: 'old' }), 'premium');

assert.deepEqual(errors, []);
console.log('통과: 비밀번호 찾기, A·B 가입 코드 등급, 가입 때 마이픽 확인·묶기, 일반 계정 마이픽 못 바꿈·다른 마이픽이면 교정 막음, 마이픽 없는 계정 연결 창, 이 기기에 저장, 목록 눌러 Silo·마이픽 자동 로그인, 틀린 저장 비밀번호, 목록에서 지우기');
await context.close();
