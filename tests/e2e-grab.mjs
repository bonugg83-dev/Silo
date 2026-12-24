// 책 자동 가져오기 테스트 (가짜 Firebase, 가짜 마이픽 입력자원봉사 목록).
// 설정 → 작업 → 책 가져오기를 켜면: 마이픽 창을 목록으로 옮겨 책을 보고, 상세 창에서 제한시간을 읽어
// 제한시간이 가장 긴 책 중 완성도 5~80%인 책에 제작 참여(상세 창 → 제작 참여하기 → 확인 창 확인)한다.
// 편집 화면이 열리면 스위치를 끈다.
// 실행: node tests/e2e-grab.mjs
import { appForChrome } from './harness.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fakeFirebase } from './fake-firebase.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const extPath = appForChrome();
const SHOT = process.env.SHOT || '';
const KEY = 'sk-ant-api03-TESTKEY_abcdefghijklmnopqrstuvwxyz1234';
const userDataDir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'e2e-grab-'));
const context = await chromium.launchPersistentContext(userDataDir, {
  headless: true, channel: 'chromium', deviceScaleFactor: SHOT ? 2 : 1,
  args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`],
});
const fb = fakeFirebase({ premium: 'ACODE', basic: 'BCODE' });
await fb.install(context);

// 책: [idx, 제목, 완성도, 제한시간, 표시]
const BOOKS = [
  [11, '첫머리 5시간', 0, 5, ''],
  [12, '3시간 한가운데', 50, 3, ''],
  [13, '5시간 좋은 책', 40, 5, ''],
  [14, '끝머리 5시간', 95, 5, ''],
  [15, '다 나눔', 100, 5, '분배완료'],
];
let allZero = false; // 목록의 책이 모두 0% (막 올라온 때)
let fiveLow = false; // 5시간 좋은 책(13)이 아직 3%: 3시간짜리(12)가 먼저 5%를 넘은 때
let myResult = '완료요청'; // 마이페이지 맨 위 책의 결과: 완료요청이면 새 책을 못 받음
let myDate = '2026.11.30'; // 그 책의 등록일
let wp517 = false; // 계속 진행 뒤 새 창이 WP517 "작업 요청 완료한 도서" 알림창을 띄움
const todayDot = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '.');
const claims = [];
const mockEditor = fs.readFileSync(new URL('./fixtures/mock_make_book.html', import.meta.url), 'utf8');
const views = [];
await context.route('https://www.mypickebook.org/**', async (route) => {
  const url = new URL(route.request().url());
  const html = (b) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: b });
  const page = (b) => html(`<!doctype html><meta charset="utf-8"><body><a href="/member/logout.php">로그아웃</a>${b}</body>`);
  if (url.pathname === '/making/book_list.html') {
    const lis = BOOKS.map(([idx, t, p0, , badge]) => [idx, t, allZero && !badge ? 0 : fiveLow && idx === 13 ? 3 : p0, null, badge]).map(([idx, t, p, , badge]) => `<li><a href="javascript:;" onclick="browserCheck(${idx});"><div class="book">${badge ? `<span class="arlim2"><span class="altxt"><span>${badge}</span></span></span>` : ''}<div class="img"><img src="/c/${idx}.jpg" alt=""></div></div><div class="tit">${t}</div><div class="grap"><span class="line"><span style="width:${p}%"></span></span><span class="num">${p}%</span></div></a></li>`).join('');
    return page(`<div class="listTypeB"><ul>${lis}</ul></div>
      <div class="layerPop" id="popDetail" style="display:none;position:fixed;top:0;left:0"></div><div class="layerPop" id="popPart" style="display:none;position:fixed;top:0;left:0"></div>
      <script>
        window.AJ = { callAjax(u, data, cb) { fetch(u + '?idx=' + data.idx, { headers: { 'X-Requested-With': 'XMLHttpRequest' } }).then((r) => r.text()).then(cb); } };
        function browserCheck(i) { layerOpen(i); }
        function layerOpen(i) { AJ.callAjax('book_view.html', { idx: i }, (h) => { const d = document.getElementById('popDetail'); d.innerHTML = h; d.style.display = 'block'; }); }
        function layerOpen2(i) { AJ.callAjax('book_reconfirm.html', { idx: i }, (h) => { const d = document.getElementById('popPart'); d.innerHTML = h; d.style.display = 'block'; }); }
        function layerClose2() { document.getElementById('popPart').style.display = 'none'; }
        function goMake(i) { if (!document.getElementById('agree').checked) { alert('동의해 주세요'); return; } window.open('/making/make_book.html?book_idx=' + i + '&book_page=1'); }
      </script>`);
  }
  if (url.pathname === '/making/book_view.html') {
    const b = BOOKS.find((x) => x[0] === Number(url.searchParams.get('idx')));
    views.push(b[0]);
    return html(`<div class="bookInfo"><h3>${b[1]}</h3><div class="time">제작제한시간<br>${b[3]}시간</div><p>책 소개</p>
      <a href="javascript:;" class="progress-btn" onclick="layerOpen2(${b[0]})">제작 참여하기 →</a></div>`);
  }
  if (url.pathname === '/making/book_reconfirm.html') {
    const i = url.searchParams.get('idx');
    // 실제 확인 창 (2026-12-15 갤탭): [돌아가기] [계속 진행]
    return html(`<h3>도서 제작에 참여해주셔서 감사합니다.</h3><p>주어진 자료를 제한시간 안에 입력편집 완료해주시 바랍니다.</p><p>계속 진행하시겠습니까?</p>
      <input type="checkbox" id="agree" style="display:none">
      <a href="javascript:;" class="btn" onclick="layerClose2()">돌아가기</a><a href="javascript:;" class="btn on" onclick="document.getElementById('agree').checked=true;goMake(${i})"><span>계속 진행</span></a>`);
  }
  if (url.pathname === '/mypage/book.html') {
    return page(`<h3>봉사실적</h3><table><tbody><tr><td>19</td><td>사회</td><td class="left"><a href="javascript:;">염승환의 ETF 완전 정복</a></td><td>염승환 지음</td><td>한즈미디어</td><td>도서제작</td><td>46 ~ 60</td><td>-</td><td>${myResult}</td><td>${myDate}</td><td></td></tr></tbody></table>`);
  }
  if (url.pathname === '/making/make_book.html') {
    claims.push(url.searchParams.get('book_idx'));
    if (wp517) return page(`<script>alert('작업 요청 완료한 도서 입니다.\\n빠른 시간안에 검토 하겠습니다.\\n- 오류 코드 : WP517 [Windows | Chrome | PC]')</script>`);
    // 진짜 편집 화면 흉내 (가져온 뒤 교정하기까지 누르는지 보려고)
    return html(mockEditor.replaceAll('__PAGE__', '1').replaceAll('__END__', '3').replace('__OCR__', '1쪽 OCR 본문'));
  }
  if (url.pathname === '/making/file.php') return route.fulfill({ status: 200, contentType: 'image/jpeg', body: fs.readFileSync(new URL('./fixtures/page.jpg', import.meta.url)) });
  return page('마이픽 홈');
});
await context.route('https://api.anthropic.com/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[]}' }));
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
await panel.click('#toSignup');
await panel.waitForFunction(() => document.activeElement?.id === 'newDisplayName', null, { timeout: 3000 }).catch(() => {});
await panel.fill('#newDisplayName', '봉사자'); await panel.fill('#newName', 'grabber');
await panel.fill('#newPw1', 'pw12'); await panel.fill('#newPw1b', 'pw12');
await panel.fill('#newCode', 'ACODE');
await panel.fill('#newKey', KEY);
if (await panel.isVisible('#newMypickId')) { await panel.fill('#newMypickId', 'mp-user'); await panel.fill('#newMypickPw', 'mp-pass'); }
await panel.click('#btnSignup');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'), null, { timeout: 40000 });
assert.ok(!(await panel.isVisible('#grabLine')), '처음엔 안 찾음');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sess = () => panel.evaluate(() => chrome.storage.local.get(null).then((all) => Object.entries(all).find(([k]) => k.startsWith('grabSess:'))?.[1] || null));
await sleep(7000);
assert.deepEqual([claims, views], [[], []], '그냥 앱을 켰을 때는 책을 찾지 않음');

await panel.click('#btnOpenSettings');
await panel.waitForTimeout(500);
await panel.click('.set-tab[data-tab="setCheck"]');

// 가장 최근 책이 완료요청이면 목록도 안 보고 10분마다 다시 확인 (완료로 바뀌면 찾기 시작)
await panel.evaluate(() => window.__siloStartGrab()); // 정한 시각이 된 것처럼
await panel.waitForFunction(() => /아직 완료요청이에요\. 완료되면 새 책을 찾을게요/.test(document.querySelector('#grabLine').textContent), null, { timeout: 20000 });
assert.deepEqual([claims, views], [[], []], '완료요청 중엔 책을 안 봄');
assert.equal((await sess()).state, 'active', '완료될 때까지 계속 확인');

// 완료면 오늘 이미 한 권 했어도 새 책을 찾음 (하루 두 권도 가능, 사용자 2026-12-24)
myResult = '완료<br>(2026.12.15)';
myDate = todayDot;

// 완료가 됐는데 책이 다 0%면 10분 뒤 다시 (찾기는 계속)
allZero = true;
await panel.evaluate(() => window.__siloStartGrab()); // 정한 시각이 된 것처럼
// 책을 보는 사이에 다음 정한 시각이 되면 앞 찾기는 버리고 처음부터 새로
while (!views.length) await sleep(200);
await panel.evaluate(() => window.__siloStartGrab());
await panel.waitForFunction(() => /10분 뒤 다시/.test(document.querySelector('#grabLine').textContent), null, { timeout: 90000 });
assert.equal((await sess()).state, 'active', '0%뿐이면 찾기는 계속');
assert.deepEqual(claims, []);
// 0%짜리까지 가져올 수 있는 책은 모두 상세 창을 열어 제한시간을 봄 (분배완료는 안 봄)
assert.deepEqual([...new Set(views)].sort(), [11, 12, 13, 14], `열어 본 책: ${views}`);
assert.match(await panel.textContent('#grabLine'), /5시간짜리 「(첫머리 5시간|5시간 좋은 책|끝머리 5시간)」가 아직 0%/);

// 3시간짜리가 먼저 5%를 넘어도 5시간짜리가 아직 5% 미만이면 기다림 (5→4→3시간 순서)
allZero = false;
fiveLow = true;
views.length = 0;
await panel.evaluate(() => window.__siloStartGrab()); // 정한 시각이 된 것처럼
await panel.waitForFunction(() => /5시간짜리 「5시간 좋은 책」가 아직 3%예요\. 3시간짜리는 잡지 않고/.test(document.querySelector('#grabLine').textContent), null, { timeout: 60000 });
assert.deepEqual(claims, [], '3시간짜리를 잡지 않음');
assert.deepEqual(views, [], '한 번 읽은 제한시간은 다시 열지 않음');
fiveLow = false;

// 계속 진행 뒤 새 창이 WP517 "작업 요청 완료한 도서"를 띄우면 10분 뒤 다시가 아니라 이번 찾기는 끝
allZero = false;
wp517 = true;
context.on('page', (p) => p.on('dialog', async (d) => {
  const text = d.message();
  await d.accept();
  await panel.evaluate((t) => chrome.storage.local.set({ __testDialog: { text: t, at: Date.now() } }), text); // 태블릿의 onJsAlert 흉내
}));
await panel.evaluate(() => window.__siloStartGrab()); // 정한 시각이 된 것처럼
await panel.waitForFunction(() => /작업 요청 완료한 도서.*다음 정한 시각에 다시 찾을게요/.test(document.querySelector('#progress').textContent), null, { timeout: 90000 });
assert.equal((await sess()).state, 'done', 'WP517 이면 오늘 찾기 끝');
assert.ok(!/10분 뒤 다시/.test(await panel.textContent('#progress')));
for (const p of context.pages()) if (/make_book/.test(p.url())) await p.close();
wp517 = false;
claims.length = 0;

// 5%를 넘은 뒤 (여기서는 다시 눌러 바로 확인) → 5시간·40% 책(13)에 참여, 확인 창 계속 진행까지
await panel.evaluate(() => window.__siloStartGrab()); // 정한 시각이 된 것처럼
views.length = 0;
const end = Date.now() + 90000;
while (!claims.length && Date.now() < end) await sleep(300);
assert.deepEqual(claims, ['13'], `5시간·40% 책을 가져옴 (가져간 것: ${claims}, 줄: ${await panel.textContent('#grabLine')})`);
assert.deepEqual(views, [13], '고른 책의 상세 창만 다시 열어 참여 (나머지는 이미 읽음)');
await panel.waitForFunction(() => /가져왔어요/.test(document.querySelector('#progress').textContent), null, { timeout: 30000 });
assert.equal((await sess()).state, 'done', '가져오면 오늘 찾기 끝');
// 편집 화면이 열리면 교정하기까지 누름 (자동 모드). 목차가 없어도 묻지 않고 교정이 돌기 시작
await panel.waitForFunction(() => document.querySelector('#askDlg')?.open || document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 90000 });
assert.ok(!(await panel.evaluate(() => document.querySelector('#askDlg')?.open)), '목차 없이 계속할지 묻지 않음');
assert.equal(await panel.getAttribute('#btnAuto', 'aria-checked'), 'true', '자동 모드로 시작');

// 다시 켜도(예: 21시) 찾지 않음
await panel.reload();
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'), null, { timeout: 30000 });
await sleep(7000);
assert.deepEqual(claims, ['13'], '오늘 찾기가 끝났으면 다시 켜도 안 찾음');
await panel.click('#btnOpenSettings');
await panel.waitForTimeout(500);
await panel.click('.set-tab[data-tab="setCheck"]');

// 평일 정해진 시각에 켜기 (태블릿, 시각은 고름): 자동로그인으로 저장한 계정이어야 켤 수 있음
assert.ok(await panel.isVisible('#wakeGrab'), '태블릿(wake 있음)이면 19시 켜기 칸이 보임');
await panel.click('#wakeGrab');
await panel.waitForFunction(() => /자동로그인을 켜 주세요/.test(document.querySelector('#advancedMsg').textContent));
assert.equal(await panel.isChecked('#wakeGrab'), false, '저장한 로그인이 없으면 못 켬');
await panel.evaluate(() => chrome.storage.local.set({ __testVault: JSON.stringify([{ id: 'grabber', name: '봉사자', pw: 'pw12', mypick: {} }]) }));
await panel.reload();
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'), null, { timeout: 30000 });
await panel.click('#btnOpenSettings');
await panel.waitForTimeout(500);
await panel.click('.set-tab[data-tab="setCheck"]');
const times = () => panel.$$eval('#wakeTimes .pill', (bs) => bs.map((b) => b.dataset.time));
const spin = async (h, m) => { // 룰렛을 그 숫자까지 돌림 (보이는 다음 숫자로 조금씩이 아니라 한 번에 밀기)
  await panel.waitForFunction(() => document.querySelector('#timeDlg').open);
  for (const [id, v, n] of [['#whHour', h, 24], ['#whMin', m, 60]]) {
    await panel.$eval(id, (el, [v, n]) => { el.scrollTop = (v + n) * el.firstElementChild.offsetHeight; }, [v, n]);
    await panel.waitForFunction(([id, v]) => document.querySelector(id).getAttribute('aria-valuenow') === String(v), [id, v]);
  }
  await sleep(400); // 멈춘 뒤 가운데 벌로 옮겨도 숫자는 그대로
};
assert.deepEqual(await times(), ['19:00'], '기본 19시');
await panel.click('#wakeTimes .pill');
await spin(13, 0);
assert.equal(await panel.textContent('#timeTitle'), '오후 1:00');
if (SHOT) await panel.screenshot({ path: path.join(SHOT, 'time-wheel.png') });
await panel.click('#timeOk');
await panel.waitForFunction(() => document.querySelector('#wakeTimes .pill').dataset.time === '13:00');
await panel.click('#wakeGrab');
await panel.waitForFunction(() => /평일 오후 1:00에 Silo를 켜서/.test(document.querySelector('#advancedMsg').textContent));
let w = await panel.evaluate(() => chrome.storage.local.get(['__testWake', 'wakeGrab']));
assert.deepEqual(w.__testWake, { on: true, times: [{ hour: 13, minute: 0 }] }, '고른 시각으로 알람');
// + 로 시각 더하기
await panel.click('#wakeAdd');
await spin(18, 5);
await panel.keyboard.press('Escape');
assert.deepEqual(await times(), ['13:00'], '취소하면 그대로');
await panel.click('#wakeAdd');
await spin(18, 5);
await panel.focus('#whMin');
await panel.keyboard.press('ArrowUp');
await panel.waitForFunction(() => document.querySelector('#timeTitle').textContent === '오후 6:04');
await panel.click('#timeOk');
await panel.waitForFunction(() => /오후 1:00, 오후 6:04에 켜도록 바꿨어요/.test(document.querySelector('#advancedMsg').textContent));
assert.deepEqual(await times(), ['13:00', '18:04']);
if (SHOT) { await sleep(400); await panel.screenshot({ path: path.join(SHOT, 'time-list.png') }); }
assert.deepEqual(await panel.evaluate(() => chrome.storage.local.get('__testWake').then((r) => r.__testWake)), { on: true, times: [{ hour: 13, minute: 0 }, { hour: 18, minute: 4 }] });
// 지우기: 하나 남으면 지우기 버튼이 없음
await panel.click('[aria-label="오후 1:00 지우기"]');
await panel.waitForFunction(() => document.querySelectorAll('#wakeTimes .pill').length === 1);
assert.deepEqual([await times(), await panel.locator('.wake-del').count()], [['18:04'], 0]);
assert.equal(w.wakeGrab.account, 'grabber');

// 알람으로 켜짐: 로그인이 풀려 있어도 저장한 계정으로 로그인하고 책 가져오기를 켬
// (다음 날처럼: 오늘 찾기 기록을 지움. 앞에서 가져온 책이 검수 대기라 완료되기를 기다림)
await panel.evaluate(() => chrome.storage.local.get(null).then((all) => chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('grabSess:')))));
myResult = '완료요청';
await panel.evaluate(() => Promise.all([chrome.storage.session.clear(), chrome.storage.local.set({ __testWakeLaunched: true })]));
await panel.reload();
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'), null, { timeout: 40000 });
await panel.waitForFunction(() => /책 찾는 중 · .*아직 완료요청이에요/.test(document.querySelector('#grabLine').textContent), null, { timeout: 40000 });
assert.equal((await sess())?.state, 'active', '알람으로 켜지면 그날 찾기를 시작함');

// 찾기가 남아 있을 때 (사용자 2026-12-24: 껐는데도 다시 켜면 책을 다시 찾음)
const openCheck = async () => {
  await panel.click('#btnOpenSettings');
  await panel.waitForTimeout(500);
  await panel.click('.set-tab[data-tab="setCheck"]');
};
const reopen = async () => {
  await panel.evaluate(() => chrome.storage.local.remove('__testWakeLaunched'));
  await panel.reload();
  await panel.waitForFunction(() => !document.body.classList.contains('auth-open'), null, { timeout: 40000 });
};
// 1) 직접 교정하기를 누르면 그날 찾기는 끝
await reopen();
await panel.waitForFunction(() => /책 찾는 중/.test(document.querySelector('#grabLine').textContent), null, { timeout: 20000 });
await panel.evaluate(() => window.__siloPaceReset());
// 앞에서 앱이 시작한 교정을 새로고침으로 끊었으니, 그 창이 남긴 교정 잠금은 지움
await panel.evaluate(() => chrome.storage.session.get(null).then((all) => chrome.storage.session.remove(Object.keys(all).filter((k) => /^runLock/i.test(k)))));
await panel.click('#btnAnalyze');
await panel.waitForFunction(() => document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 30000 })
  .catch(async (e) => { throw new Error(`교정이 시작되지 않음: ${await panel.textContent('#error')} | ${await panel.textContent('#progress')} | ${await panel.textContent('#askTitle')} | ${e.message}`); });
await panel.waitForFunction(() => document.querySelector('#grabLine').classList.contains('hidden'), null, { timeout: 10000 });
assert.equal((await sess()).state, 'done', '직접 교정을 시작하면 오늘 찾기 끝');
// 2) 정한 시각에 켜기를 끄면 돌던 찾기도 멈추고, 편집 화면을 닫고 다시 켜도 찾지 않음
await panel.evaluate(() => chrome.storage.local.get(null).then((all) => {
  const k = Object.keys(all).find((x) => x.startsWith('grabSess:'));
  return chrome.storage.local.set({ [k]: { ...all[k], state: 'active' } });
}));
await reopen();
await panel.waitForFunction(() => /책 찾는 중/.test(document.querySelector('#grabLine').textContent), null, { timeout: 20000 });
await openCheck();
assert.equal(await panel.isChecked('#wakeGrab'), true);
await panel.click('#wakeGrab');
await panel.waitForFunction(() => /켜기를 껐어요/.test(document.querySelector('#advancedMsg').textContent));
assert.equal(await sess(), null, '끄면 찾기 기록도 지움');
claims.length = 0;
views.length = 0;
myResult = '완료<br>(2026.12.15)';
await reopen();
await sleep(12000);
assert.deepEqual([claims, views, await panel.isVisible('#grabLine')], [[], [], false], '끈 뒤 다시 켜도 찾지 않음');
// 3) 검수가 완료로 바뀌면, 지난 책의 편집 화면이 열려 있어도 새 책을 찾아 가져옴
assert.equal(context.pages().filter((p) => /make_book/.test(p.url())).length, 1);
await openCheck();
await panel.evaluate(() => window.__siloStartGrab()); // 정한 시각이 된 것처럼
await panel.waitForFunction(() => /가져왔어요/.test(document.querySelector('#progress').textContent), null, { timeout: 90000 });
assert.deepEqual(claims, ['13'], '완료로 바뀌면 새 책을 가져옴');
assert.equal(context.pages().filter((p) => /make_book/.test(p.url())).length, 1, '지난 편집 화면은 목록으로 돌려놓음');

// 패치노트: 버튼은 최근 3개 버전 + 이전 버전 보기, 업데이트 뒤 처음엔 지난번 본 버전 뒤로 바뀐 것만
const notes = await panel.evaluate(async () => {
  const { PATCH_NOTES } = await import('./lib/patchnotes.js');
  const count = () => document.querySelectorAll('#notesList section').length;
  window.__siloOpenNotes();
  const a = [count(), !!document.querySelector('#btnNotesMore')];
  document.querySelector('#btnNotesMore').click();
  const b = count();
  document.querySelector('#btnCloseNotes').click();
  return { a, b, total: PATCH_NOTES.length };
});
assert.deepEqual(notes.a, [3, true]);
assert.equal(notes.b, notes.total, '이전 버전 보기를 누르면 다 보임');

assert.deepEqual(errors, []);
console.log('통과: 책 자동 가져오기', claims, await panel.textContent('#progress'));
await context.close();
