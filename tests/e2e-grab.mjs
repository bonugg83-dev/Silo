// 책 자동 가져오기 테스트 (가짜 Firebase, 가짜 마이픽 입력자원봉사 목록).
// 설정 → 작업 → 책 가져오기를 켜면: 마이픽 창을 목록으로 옮겨 책을 보고, 상세 창에서 제한시간을 읽어
// 제한시간이 가장 긴 책 중 완성도 10~80%인 책에 제작 참여(상세 창 → 제작 참여하기 → 확인 창 확인)한다.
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
const KEY = 'sk-ant-api03-TESTKEY_abcdefghijklmnopqrstuvwxyz1234';
const userDataDir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'e2e-grab-'));
const context = await chromium.launchPersistentContext(userDataDir, {
  headless: true, channel: 'chromium',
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
let myResult = '완료요청'; // 마이페이지 맨 위 책의 결과: 완료요청이면 새 책을 못 받음
const claims = [];
const views = [];
await context.route('https://www.mypickebook.org/**', async (route) => {
  const url = new URL(route.request().url());
  const html = (b) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: b });
  const page = (b) => html(`<!doctype html><meta charset="utf-8"><body><a href="/member/logout.php">로그아웃</a>${b}</body>`);
  if (url.pathname === '/making/book_list.html') {
    const lis = BOOKS.map(([idx, t, p, , badge]) => `<li><a href="javascript:;" onclick="browserCheck(${idx});"><div class="book">${badge ? `<span class="arlim2"><span class="altxt"><span>${badge}</span></span></span>` : ''}<div class="img"><img src="/c/${idx}.jpg" alt=""></div></div><div class="tit">${t}</div><div class="grap"><span class="line"><span style="width:${p}%"></span></span><span class="num">${p}%</span></div></a></li>`).join('');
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
    return page(`<h3>봉사실적</h3><table><tbody><tr><td>19</td><td>사회</td><td class="left"><a href="javascript:;">염승환의 ETF 완전 정복</a></td><td>염승환 지음</td><td>한즈미디어</td><td>도서제작</td><td>46 ~ 60</td><td>-</td><td>${myResult}</td><td>2026.12.15</td><td></td></tr></tbody></table>`);
  }
  if (url.pathname === '/making/make_book.html') { claims.push(url.searchParams.get('book_idx')); return page('편집 화면'); }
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
assert.ok(!(await panel.isVisible('#grabLine')), '처음엔 꺼져 있음');

await panel.click('#btnOpenSettings');
await panel.waitForTimeout(500);
await panel.click('.set-tab[data-tab="setCheck"]');
assert.equal(await panel.isChecked('#autoGrab'), false);
await panel.click('#autoGrab');
await panel.waitForFunction(() => /책 자동 가져오기 켜짐/.test(document.querySelector('#grabLine').textContent));

// 마이페이지에 완료요청인 책이 있으면 목록도 안 보고 쉼
await panel.waitForFunction(() => /완료요청이라 쉬어요/.test(document.querySelector('#grabLine').textContent), null, { timeout: 20000 }).catch(async (e) => { console.log('줄:', await panel.textContent('#grabLine')); throw e; });
assert.deepEqual([claims, views], [[], []], '완료요청 중엔 책을 안 봄');
myResult = '완료<br>(2026.12.15)';
await panel.evaluate(() => { document.querySelector('#autoGrab').click(); }); // 껐다 켜서 바로 다시 확인
await panel.evaluate(() => { document.querySelector('#autoGrab').click(); });

// 5초 안에 첫 확인 → 5시간·40% 책(13)에 참여
const end = Date.now() + 40000;
while (!claims.length && Date.now() < end) await new Promise((r) => setTimeout(r, 300));
assert.deepEqual(claims, ['13'], `5시간·40% 책을 가져옴 (가져간 것: ${claims}, 줄: ${await panel.textContent('#grabLine')})`);
assert.ok(!views.includes(11) && !views.includes(14) && !views.includes(15), '0%·95%·분배완료 책은 상세도 안 봄');
await panel.waitForFunction(() => /가져왔어요/.test(document.querySelector('#progress').textContent), null, { timeout: 30000 });
const st = await panel.evaluate(() => chrome.storage.local.get(null));
const saved = Object.entries(st).find(([k, v]) => k.startsWith('settings') && v && 'autoGrab' in v);
assert.equal(saved?.[1].autoGrab, false, '한 권 가져오면 꺼짐');
assert.equal(await panel.isChecked('#autoGrab'), false);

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
assert.equal(await panel.inputValue('#wakeTime'), '19:00', '기본 19시');
await panel.fill('#wakeTime', '17:30');
await panel.click('#wakeGrab');
await panel.waitForFunction(() => /평일 17:30에 Silo를 켜서/.test(document.querySelector('#advancedMsg').textContent));
let w = await panel.evaluate(() => chrome.storage.local.get(['__testWake', 'wakeGrab']));
assert.deepEqual([w.__testWake.on, w.__testWake.hour, w.__testWake.minute], [true, 17, 30], '고른 시각으로 알람');
await panel.fill('#wakeTime', '18:05');
await panel.dispatchEvent('#wakeTime', 'change');
await panel.waitForFunction(() => /18:05에 켜도록 바꿨어요/.test(document.querySelector('#advancedMsg').textContent));
assert.deepEqual(await panel.evaluate(() => chrome.storage.local.get('__testWake').then((r) => [r.__testWake.hour, r.__testWake.minute])), [18, 5], '켜 둔 채 시각만 바꿈');
assert.equal(w.wakeGrab.account, 'grabber');

// 알람으로 켜짐: 로그인이 풀려 있어도 저장한 계정으로 로그인하고 책 가져오기를 켬
await panel.evaluate(() => Promise.all([chrome.storage.session.clear(), chrome.storage.local.set({ __testWakeLaunched: true })]));
await panel.reload();
await panel.waitForFunction(() => /책 자동 가져오기 켜짐/.test(document.querySelector('#grabLine').textContent), null, { timeout: 40000 });
const st2 = await panel.evaluate(() => chrome.storage.local.get(null));
assert.equal(Object.entries(st2).find(([k, v]) => k.startsWith('settings') && v && 'autoGrab' in v)?.[1].autoGrab, true, '알람으로 켜지면 가져오기가 켜짐');

// 패치노트: 버튼은 최근 3개 버전 + 이전 버전 보기, 업데이트 뒤 처음엔 지난번 본 버전 뒤로 바뀐 것만
const notes = await panel.evaluate(async () => {
  const { PATCH_NOTES } = await import('./lib/patchnotes.js');
  const count = () => document.querySelectorAll('#notesList section').length;
  window.__siloOpenNotes();
  const a = [count(), !!document.querySelector('#btnNotesMore')];
  document.querySelector('#btnNotesMore').click();
  const b = count();
  document.querySelector('#btnNotesOk').click();
  return { a, b, total: PATCH_NOTES.length };
});
assert.deepEqual(notes.a, [3, true]);
assert.equal(notes.b, notes.total, '이전 버전 보기를 누르면 다 보임');

assert.deepEqual(errors, []);
console.log('통과: 책 자동 가져오기', claims, await panel.textContent('#progress'));
await context.close();
