// 아이패드(웹) 판 흐름 테스트: GitHub Pages에 올릴 폴더(scripts/build-site.mjs)를 만들고,
// 사파리처럼 마이픽 첫 화면에서 shell.js(Userscripts 확장이 넣는 것)를 넣어
//   왼쪽 마이픽 iframe + 오른쪽 패널 iframe 으로 나뉘는지,
//   사이트가 연 팝업(편집 화면)이 왼쪽 칸 안의 탭으로 열리는지,
//   진짜 패널이 가입하고 자동 모드로 마지막 쪽까지 넣고 저장하는지 본다.
// 마이픽·계정 서버·Claude는 가짜. 아이패드 가로 화면 크기.
// 실행: node tests/e2e-ipad.mjs  (Playwright와 Chromium 필요)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { fakeFirebase } from './fake-firebase.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-site-'));
execFileSync(process.execPath, [path.join(here, '../scripts/build-site.mjs'), SITE]);
const mockHtml = fs.readFileSync(path.join(here, 'fixtures/mock_make_book.html'), 'utf8');
const pageImg = fs.readFileSync(path.join(here, 'fixtures/page.jpg'));
const PAGES = 'https://bonugg83-dev.github.io/Silo/';
const FIRST = 151;
const END = 153;
const SHOT = process.env.SILO_SHOT || ''; // 화면 사진을 남길 폴더 (없으면 안 찍음)

const browser = await chromium.launch({ args: ['--disable-web-security'] });
const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: false, deviceScaleFactor: SHOT ? 2 : 1 });
await fakeFirebase('TESTCODE').install(context);

// GitHub Pages (만든 사이트 폴더)
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', png: 'image/png', svg: 'image/svg+xml', json: 'application/json', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', webp: 'image/webp', jpg: 'image/jpeg' };
await context.route(`${PAGES}**`, (route) => {
  let p = decodeURIComponent(new URL(route.request().url()).pathname).replace(/^\/Silo\//, '');
  if (!p || p.endsWith('/')) p += 'index.html';
  const file = path.join(SITE, p);
  if (!file.startsWith(SITE + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
  return route.fulfill({ status: 200, contentType: TYPES[path.extname(file).slice(1)] || 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(file) });
});
await context.route('https://cdn.jsdelivr.net/**', (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));

// 가짜 마이픽: 첫 화면의 "편집하기"는 진짜처럼 popupOpen (빈 창을 먼저 열고 toss.html 로 보냄)
const HOME = `<!doctype html><html><head><meta charset="utf-8"><title>실로암 마이픽</title></head><body>
  <h1>마이픽 첫 화면</h1><a id="go" href="#" onclick="popupOpen('/making/make_book.html?idx=23584&book_page=${FIRST}','pop_making',1446,880);return false;">편집하기</a>
  <a id="blank" href="/notice.html" target="_blank">공지(새 창)</a>
  <script>function popupOpen(u,id,w,h){var pop=window.open('',id,'width='+w+',height='+h);pop.location.href='/toss.html?url='+encodeURIComponent(u);}</script>
  </body></html>`;
const saves = [];
await context.route('https://www.mypickebook.org/**', async (route) => {
  const url = new URL(route.request().url());
  const html = (body) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
  if (url.pathname === '/') return html(HOME);
  if (url.pathname === '/notice.html') return html('<!doctype html><title>공지</title><p>공지</p>');
  if (url.pathname === '/toss.html') return html(`<script>location.replace(${JSON.stringify(url.searchParams.get('url'))})</script>`);
  if (url.pathname === '/making/make_book.html') {
    const page = Number(url.searchParams.get('book_page') || FIRST);
    if (page !== FIRST) await new Promise((r) => setTimeout(r, 400));
    return html(mockHtml.replaceAll('__PAGE__', String(page)).replaceAll('__END__', String(END)).replace('__OCR__', `${page}쪽 OCR 본문`));
  }
  if (url.pathname === '/making/file.php' || url.pathname === '/common/file.php') return route.fulfill({ status: 200, contentType: 'image/jpeg', body: pageImg });
  if (url.pathname === '/module/book/table_of_content.php') return html('<html><body><div class="feed_wrap"><h1>목차</h1><div><img src="/common/file.php?toc=1"></div></div></body></html>');
  // 마이페이지: 사파리(크롬 아닌 브라우저)에 내려 주는 모양. 책 제목을 누르면 browserCheck 가 "크롬만 지원" 창만 띄움
  if (url.pathname === '/mypage/book.html') return html(`<!doctype html><html><head><meta charset="utf-8"><title>마이페이지</title></head><body>
    <table><tbody>${fs.readFileSync(path.join(here, 'fixtures/mypage_book.html'), 'utf8')
      // 사파리에서는 browserCheck 대신 막는 창을 바로 띄우고 data-open-url 도 없는 모양일 수 있음 (크롬용 링크는 주석으로만 남음)
      .replace(/onclick="browserCheck\((\d)\)"/g, (m, n) => (n === '2' ? `onclick="document.getElementById('popBrowser').style.display='block'"` : m))
      .replace(/data-open-url="[^"]*make_book_view\.html\?idx=319542[^"]*"/, '')}</tbody></table>
    <div class="layerPop" id="popBrowser" style="display:none"><p>입력봉사 프로그램은 크롬(Chrome) 브라우저만 지원하고 있습니다.</p></div>
    <script>function popupOpen(u,id,w,h){var pop=window.open('',id,'width='+w+',height='+h);pop.location.href='/toss.html?url='+encodeURIComponent(u);}
    function browserCheck(num) { var open_url = document.querySelector('td[data-num-'+num+']').getAttribute('data-open-url'); document.getElementById('popBrowser').style.display = 'block'; }</script>
    </body></html>`);
  if (url.pathname === '/mypage/make_book_view.html') return html(`<script>location.replace('/making/make_book.html?idx=23584&book_page=${FIRST}')</script>`);
  if (url.pathname === '/mypage/pop_feed.html') return html(fs.readFileSync(path.join(here, 'fixtures/pop_feed.html'), 'utf8'));
  if (url.pathname === '/making/make_save_proc.php') {
    saves.push(JSON.parse(route.request().postData()));
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"result":200}' });
  }
  return route.fulfill({ status: 404, body: '' });
});

let claudeCalls = 0;
await context.route('https://api.anthropic.com/**', async (route) => {
  const cors = { 'access-control-allow-origin': '*' };
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
  if (route.request().method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: '{"data":[]}' });
  const body = JSON.parse(route.request().postData());
  claudeCalls++;
  const reply = (obj) => route.fulfill({
    status: 200, contentType: 'application/json', headers: cors,
    body: JSON.stringify({ model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }], usage: { input_tokens: 3000, output_tokens: 500 } }),
  });
  if (/차례\(목차\) 페이지 이미지/.test(body.system[0].text)) return reply({ toc: '@@[1부 시작 140\n@@{1. 첫 장 145', notes: '' });
  const userText = body.messages.at(-1).content.at(-1).text;
  if (/2차 검수/.test(userText)) return reply({ fixes: [], flags: [] });
  const page = Number((userText.match(/작업 쪽: (\d+)/) || [])[1]);
  return reply({ text: `@@{${page}쪽 제목\n본문 ${page}`, page_number: String(page), page_kind: 'body', is_blank_page: false, has_poem_or_quote: false, visuals: [], flags: [], notes: '' });
});

const errors = [];
const page = await context.newPage();
page.on('pageerror', (e) => errors.push(e.message));
const popups = [];
page.on('popup', (p) => popups.push(p.url()));

// ---------------------------------------------------------------- 사파리에서 마이픽을 열고 shell.js 넣기 (Userscripts가 하는 일)
await page.goto('https://www.mypickebook.org/');
const userJs = fs.readFileSync(path.join(SITE, 'ipad/silo.user.js'), 'utf8');
assert.match(userJs, /@match\s+https:\/\/www\.mypickebook\.org\/\*/);
await page.evaluate(userJs);
await page.waitForSelector('#silo-panel');
const panelFrame = async () => {
  for (let i = 0; i < 100; i++) {
    const f = page.frames().find((x) => x.url().startsWith(`${PAGES}app/sidepanel.html`));
    if (f) return f;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('패널 iframe 이 없어요');
};
const panel = await panelFrame();
await panel.waitForFunction(() => window.siloWeb?.inShell === true, null, { timeout: 10000 });
// 테스트용 가짜 마이픽에는 로그인 화면이 없음 → 마이픽 계정 확인은 끔 (태블릿 테스트와 같음)
await panel.evaluate(() => { window.siloPlatform.mypickCheck = async () => false; });

// 로그인 화면 동안은 패널이 화면 전체
await panel.waitForFunction(() => document.body.classList.contains('auth-open'), null, { timeout: 20000 });
await page.waitForFunction(() => document.getElementById('silo-root').classList.contains('full'));
if (SHOT) await page.screenshot({ path: path.join(SHOT, 'ipad-1-login.png') });

// 가입
await panel.click('#toSignup');
await panel.fill('#newDisplayName', '홍길동');
await panel.fill('#newName', '아이패드');
await panel.fill('#newPw1', '1234');
await panel.fill('#newPw1b', '1234');
await panel.fill('#newKey', 'sk-ant-api03-IPADKEY_abcdefghijklmnopqrstuvwxyz1234567');
await panel.fill('#newCode', 'TESTCODE');
await panel.click('#btnSignup');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'), null, { timeout: 20000 });
await page.waitForFunction(() => !document.getElementById('silo-root').classList.contains('full'), null, { timeout: 10000 });
const widths = await page.evaluate(() => ({ left: document.getElementById('silo-left').clientWidth, panel: document.getElementById('silo-panel').clientWidth }));
assert.ok(widths.left > 600 && widths.panel >= 340, `화면이 둘로 나뉨 ${JSON.stringify(widths)}`);
// 저장소는 패널 쪽(GitHub Pages 주소)에만, 마이픽 페이지에는 Silo 저장 글이 없음
assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('silo:')).length), 0);
await page.waitForFunction(() => !!localStorage.getItem('siloKeep:local:profiles'), null, { timeout: 5000 }); // 마이픽 주소 저장소에도 맡김 (shell.js)
assert.ok(await panel.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('silo:'))));
assert.ok(await panel.evaluate(() => !!window.siloPlatform.vault), '이 기기 저장(자동로그인) 가능');

// 다른 주소 iframe 안에서도 기기 저장(vault)이 풀리는지
await panel.evaluate(() => window.siloPlatform.vault.set('비밀 글'));
assert.equal(await panel.evaluate(() => window.siloPlatform.vault.get()), '비밀 글');

// 사이트의 새 창 링크(target=_blank)도 왼쪽 칸 탭으로
const site = page.frames().find((f) => f !== page.mainFrame() && f.url() === 'https://www.mypickebook.org/');
await site.click('#blank');
await page.waitForFunction(() => document.querySelectorAll('#silo-left iframe').length === 2);
await page.click('#silo-tabs .tab:nth-child(2) .x');
await page.waitForFunction(() => document.querySelectorAll('#silo-left iframe').length === 1);

// 마이페이지에서 책 제목 → (사파리면 "크롬만 지원" 창이 뜨는 자리) → 팝업(빈 창 → toss.html → 편집 화면)이 왼쪽 칸 탭으로 열림
await site.goto('https://www.mypickebook.org/mypage/book.html');
await site.click('text=임헌영의 미국문학기행');
await page.waitForFunction(() => /편집 화면 151쪽/.test(document.getElementById('silo-tabs').textContent), null, { timeout: 10000 });
assert.deepEqual(popups, [], '사파리 새 탭은 열리지 않음');
assert.equal(await site.evaluate(() => document.getElementById('popBrowser').style.display), 'none', '"크롬만 지원" 창이 뜨지 않음');
// 진단 버튼: 책 목록 링크를 모아 복사 (사파리 화면 구조를 받아 보려고)
await page.evaluate(() => { window.__copied = ''; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
await page.click('[data-cmd="diag"]');
await page.waitForFunction(() => window.__copied.includes('책 링크'));
if (SHOT) await page.screenshot({ path: path.join(SHOT, 'ipad-2-editor.png') });

// 쪽 넘김 간격: 기본 꺼짐 (0.5.19)
await panel.click('#btnOpenSettings');
await panel.waitForFunction(() => document.body.classList.contains('settings-open'));
if (SHOT) { await new Promise((r) => setTimeout(r, 700)); await page.screenshot({ path: path.join(SHOT, 'ipad-3-settings.png') }); }
await panel.click('.set-tab[data-tab="setCheck"]');
await panel.evaluate(() => document.querySelector('[data-fold="moreBox"][aria-expanded="false"]')?.click()); // 세부 설정 펼치기 (0.5.24)
assert.ok(!(await panel.isChecked('#pacing')), '쪽 넘김 간격 기본 꺼짐');
// 새 계정 기본값 (0.5.22): 한 번 더 확인·확대 끔, 시각자료 자동, 끝나면 자동 제출 켬. 이 테스트는 제출 없이 끝까지 보므로 자동 제출만 끔
assert.ok(!(await panel.isChecked('#verify')) && !(await panel.isChecked('#zoom')) && (await panel.isChecked('#autoVisuals')), '새 계정 기본값');
assert.ok(await panel.isChecked('#autoSubmit'), '새 계정은 끝나면 자동 제출 켜짐');
await panel.click('label:has(#autoSubmit)');
assert.ok(!(await panel.isChecked('#autoSubmit')));
// 아이패드는 Silo를 스스로 켤 수 없으니: 창이 켜져 있으면 평일 정한 시각에 책 찾기 시작
assert.ok(await panel.isVisible('#wakeGrab'), '아이패드에도 정한 시각에 책 찾기 칸이 보임');
assert.match(await panel.textContent('#wakeRow'), /정한 시각에 책 가져오기/);
const kNow = new Date(Date.now() + 9 * 3600 * 1000);
await panel.click('#wakeTimes .pill');
for (const [id, v, n] of [['#whHour', kNow.getUTCHours(), 24], ['#whMin', kNow.getUTCMinutes(), 60]]) {
  await panel.$eval(id, (el, [v, n]) => { el.scrollTop = (v + n) * el.firstElementChild.offsetHeight; }, [v, n]);
  await panel.waitForFunction(([id, v]) => document.querySelector(id).getAttribute('aria-valuenow') === String(v), [id, v]);
}
await panel.click('#timeOk');
await panel.click('#wakeGrab');
await panel.waitForFunction(() => /Silo 창이 켜져 있으면 책을 가져올게요/.test(document.querySelector('#advancedMsg').textContent));
if (kNow.getUTCDay() >= 1 && kNow.getUTCDay() <= 5) {
  await panel.waitForFunction(() => !!localStorage.getItem('silo:webWakeDay'), null, { timeout: 30000 });
  await panel.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('silo:grabSess:')), null, { timeout: 15000 });
}
await panel.click('#wakeGrab'); // 끄기 (아래 교정 시험과 섞이지 않게)
await panel.click('#btnCloseSettings');
assert.equal(await panel.getAttribute('#btnAuto', 'aria-checked'), 'true', '자동 모드');

// 자동 모드: 151 → 152 → 153(마지막)
await panel.click('#btnAnalyze');
const finished = await panel.waitForFunction(
  () => document.querySelector('#progress').textContent.includes('마지막 쪽') || !document.querySelector('#error').classList.contains('hidden'),
  null, { timeout: 120000 },
).then(() => true, () => false);
console.log('자동 모드:', await panel.textContent('#progress'), '|', await panel.textContent('#error'));
if (SHOT) await page.screenshot({ path: path.join(SHOT, 'ipad-4-done.png') });
assert.ok(finished, '자동 모드가 끝남');
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 20000 });
assert.equal(await panel.textContent('#error'), '', '오류 없이 끝남');
assert.deepEqual(saves.map((s) => `${s.page}:${s.gubun}`), ['151:next', '152:next', '153:temp']);
assert.ok(saves[0].content.includes('@@{151쪽 제목') && saves[1].content.includes('@@{152쪽 제목'));
assert.match(await page.textContent('#silo-tabs'), /편집 화면 153쪽/);
assert.ok(claudeCalls >= 3);

// 사파리가 패널 저장소(localStorage·IndexedDB)를 지워도 마이픽 주소 저장소에서 자동로그인과 설정이 되살아남
assert.ok(await page.evaluate(() => !!localStorage.getItem('siloKeep:vault') && !Object.keys(localStorage).some((k) => k.startsWith('siloKeep:local:book:'))), '자동로그인은 맡기고 책 기록은 안 맡김');
const panelOld = panel;
await panelOld.evaluate(() => new Promise((r) => { Object.keys(localStorage).forEach((k) => localStorage.removeItem(k)); sessionStorage.clear(); const q = indexedDB.deleteDatabase('silo-vault'); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
await page.goto('https://www.mypickebook.org/');
await page.evaluate(userJs);
await page.waitForSelector('#silo-panel');
await new Promise((r) => setTimeout(r, 1000));
const panel2 = await panelFrame();
await panel2.waitForFunction(() => window.siloWeb?.inShell === true, null, { timeout: 10000 });
await panel2.waitForFunction(() => !!localStorage.getItem('silo:profiles'), null, { timeout: 10000 });
assert.equal(await panel2.evaluate(() => window.siloPlatform.vault.get()), '비밀 글', '자동로그인 되살아남');
assert.ok(await panel2.evaluate(() => window.siloPlatform.storage.local.get('settings').then((r) => !!r.settings)), '설정 되살아남');

assert.deepEqual(errors, []);
console.log('\n통과: 아이패드(웹) 판이 마이픽 안에서 화면을 나누고, 팝업을 탭으로 열고, 자동 모드로 끝까지 감');
await browser.close();
fs.rmSync(SITE, { recursive: true, force: true });
