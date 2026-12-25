// 태블릿 앱 흐름 테스트: 진짜 패널(app/sidepanel.html)을 태블릿 창구(android/.../res/raw/silo_platform.js)로 열고,
// 안드로이드 쪽(MainActivity)이 하는 일은 여기서 흉내 낸다. 사이트 탭은 모의 편집 화면.
// 2026년 웹뷰처럼, 사이트 탭이 다음 쪽으로 넘어가는 동안 보낸 실행의 답(evaluateJavascript 콜백)은 버린다 (RenderDocument).
// 0.4.11까지는 이 답 하나를 잃으면 자동 모드가 "편집기에 넣는 중"에서 영영 멈췄다.
// 실행: node tests/e2e-tablet.mjs  (Playwright와 Chromium 필요)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { fakeFirebase } from './fake-firebase.mjs';
import { APP_DIR } from './harness.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE = fs.readFileSync(path.join(here, '../android/app/src/main/res/raw/silo_platform.js'), 'utf8');
const mockHtml = fs.readFileSync(path.join(here, 'fixtures/mock_make_book.html'), 'utf8');
const pageImg = fs.readFileSync(path.join(here, 'fixtures/page.jpg'));
const APP_ORIGIN = 'https://appassets.androidplatform.net';
const SITE_ID = 1;
const FIRST = 151;
const END = 153;
const TURN_MS = 400; // 다음 쪽 요청에 걸리는 시간 (이 동안 보낸 실행의 답이 버려짐)

// 계정 서버(가짜)와 Claude(가짜)는 다른 주소라, 크롬의 교차 출처 검사는 끈다 (진짜 서버는 허용 머리글을 보냄)
const browser = await chromium.launch({ args: ['--disable-web-security'] });
const context = await browser.newContext({ viewport: { width: 420, height: 900 } });
await fakeFirebase('TESTCODE').install(context);

// 앱 파일: 태블릿처럼 https://appassets.androidplatform.net/assets/ 아래에서 연다 (WebViewAssetLoader)
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', svg: 'image/svg+xml', json: 'application/json', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf' };
await context.route(`${APP_ORIGIN}/**`, (route) => {
  const p = decodeURIComponent(new URL(route.request().url()).pathname).replace(/^\/assets\//, '');
  const file = path.join(APP_DIR, p);
  if (!file.startsWith(APP_DIR + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
  return route.fulfill({ status: 200, contentType: TYPES[path.extname(file).slice(1)] || 'application/octet-stream', body: fs.readFileSync(file) });
});

const saves = [];
await context.route('https://www.mypickebook.org/**', async (route) => {
  const url = new URL(route.request().url());
  if (url.pathname === '/making/make_book.html') {
    const page = Number(url.searchParams.get('book_page') || FIRST);
    if (page !== FIRST) await new Promise((r) => setTimeout(r, TURN_MS));
    const html = mockHtml.replaceAll('__PAGE__', String(page)).replaceAll('__END__', String(END)).replace('__OCR__', `${page}쪽 OCR 본문`);
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
  }
  if (url.pathname === '/making/file.php' || url.pathname === '/common/file.php') return route.fulfill({ status: 200, contentType: 'image/jpeg', body: pageImg });
  if (url.pathname === '/module/book/table_of_content.php') {
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body><div class="feed_wrap"><h1>목차</h1><div><img src="/common/file.php?toc=1"></div></div></body></html>' });
  }
  if (url.pathname === '/mypage/book.html') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: fs.readFileSync(path.join(here, 'fixtures/mypage_book.html')) });
  if (url.pathname === '/mypage/pop_feed.html') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: fs.readFileSync(path.join(here, 'fixtures/pop_feed.html')) });
  if (url.pathname === '/making/make_save_proc.php') {
    saves.push(JSON.parse(route.request().postData()));
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"result":200}' });
  }
  return route.fulfill({ status: 404, body: '' });
});

let claudeCalls = 0;
await context.route('https://api.anthropic.com/**', async (route) => {
  if (route.request().method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"data":[]}' }); // 설정 화면 키 확인
  const body = JSON.parse(route.request().postData());
  claudeCalls++;
  const reply = (obj) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }], usage: { input_tokens: 3000, output_tokens: 500 } }),
  });
  if (/차례\(목차\) 페이지 이미지/.test(body.system[0].text)) return reply({ toc: '@@[1부 시작 140\n@@{1. 첫 장 145', notes: '' });
  const userText = body.messages.at(-1).content.at(-1).text;
  if (/2차 검수/.test(userText)) return reply({ fixes: [], flags: [] });
  const page = Number((userText.match(/작업 쪽: (\d+)/) || [])[1]);
  return reply({ text: `@@{${page}쪽 제목\n본문 ${page}`, page_number: String(page), page_kind: 'body', is_blank_page: false, has_poem_or_quote: false, visuals: [], flags: [], notes: '' });
});

const errors = [];
const editor = await context.newPage(); // 사이트 탭 (id 1)
editor.on('pageerror', (e) => errors.push('editor: ' + e.message));
const panel = await context.newPage(); // 오른쪽 패널
panel.on('pageerror', (e) => errors.push('panel: ' + e.message));

// ---------------------------------------------------------------- 안드로이드 쪽 흉내 (MainActivity)
const store = { local: {}, session: {} };
const nav = { pending: false, commits: 0 };
const stats = { evals: 0, dropped: 0 };
const toPanel = (fn, arg) => panel.evaluate(fn, arg).catch(() => {});
const resolve = (id, ok, value) => toPanel(([i, o, v]) => window.__siloNative && window.__siloNative.resolve(i, o, v), [id, ok, value]);
const emit = (...args) => toPanel(([n, a, b, c]) => window.__siloNative && window.__siloNative.emit(n, a, b, c), args);
const tabInfo = () => ({ id: SITE_ID, url: editor.url(), title: '편집', status: nav.pending ? 'loading' : 'complete', active: true, windowId: SITE_ID });
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));

// 사이트 탭의 쪽 이동: 요청 → (넘어감, commit: onPageStarted) → 다 열림 (onPageFinished)
editor.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === editor.mainFrame()) nav.pending = true; });
editor.on('framenavigated', (f) => {
  if (f !== editor.mainFrame()) return;
  nav.pending = false;
  nav.commits++;
  emit('updated', SITE_ID, { status: 'loading', url: f.url() }, { ...tabInfo(), status: 'loading', url: f.url() });
});
editor.on('load', () => emit('updated', SITE_ID, { status: 'complete' }, tabInfo()));

/** WebView.evaluateJavascript 흉내: 쪽이 넘어가는 동안 보낸 실행은 돌기는 해도 답이 오기 전에 옛 페이지 틀이 사라져 답이 버려진다 */
const DROPPED = Symbol('dropped');
async function webEval(script) {
  stats.evals++;
  const commits = nav.commits;
  const pending = nav.pending;
  let v;
  try { v = await editor.evaluate(script); } catch { stats.dropped++; return DROPPED; }
  if (pending || nav.pending || nav.commits !== commits) { stats.dropped++; return DROPPED; }
  return v === undefined ? null : v;
}

const handlers = {
  'mypick.check'(ok) { ok(false); }, // 가짜 마이픽 로그인 화면이 없는 테스트
  'storage.get'(ok, [area, keys]) {
    const a = store[area === 'session' ? 'session' : 'local'];
    if (keys === null || keys === undefined) return ok({ ...a });
    if (typeof keys === 'string') return ok(keys in a ? { [keys]: a[keys] } : {});
    if (Array.isArray(keys)) return ok(Object.fromEntries(keys.filter((k) => k in a).map((k) => [k, a[k]])));
    return ok(Object.fromEntries(Object.keys(keys).map((k) => [k, k in a ? a[k] : keys[k]])));
  },
  'storage.set'(ok, [area, items]) {
    const a = store[area === 'session' ? 'session' : 'local'];
    const changes = {};
    for (const [k, v] of Object.entries(items || {})) { changes[k] = k in a ? { oldValue: a[k], newValue: v } : { newValue: v }; a[k] = v; }
    ok(null);
    if (Object.keys(changes).length) emit('storage', changes, area);
  },
  'storage.remove'(ok, [area, keys]) {
    const a = store[area === 'session' ? 'session' : 'local'];
    const changes = {};
    for (const k of [].concat(keys ?? [])) if (k in a) { changes[k] = { oldValue: a[k] }; delete a[k]; }
    ok(null);
    if (Object.keys(changes).length) emit('storage', changes, area);
  },
  'storage.clear'(ok, [area]) {
    const name = area === 'session' ? 'session' : 'local';
    const changes = Object.fromEntries(Object.entries(store[name]).map(([k, v]) => [k, { oldValue: v }]));
    store[name] = {};
    ok(null);
    if (Object.keys(changes).length) emit('storage', changes, area);
  },
  'tabs.query'(ok, [q]) { ok(q && q.active === false ? [] : [tabInfo()]); },
  'tabs.get'(ok, [id], fail) { return id === SITE_ID ? ok(tabInfo()) : fail(`No tab with id: ${id}.`); },
  'tabs.getCurrent'(ok) { ok(null); },
  'tabs.update'(ok, [id], fail) { return id === SITE_ID ? ok(tabInfo()) : fail(`No tab with id: ${id}.`); },
  'tabs.create'(ok, a, fail) { fail('앱 안의 화면만 열 수 있어요.'); },
  'runtime.send'(ok) { ok(null); }, // 다른 앱 페이지(테스트 화면)가 없음
  // MainActivity.evalInSite: delayMs 뒤 한 번 실행, waitMs 안에 답이 없으면 {lost: true}, 늦은 답은 버림
  'site.eval'(ok, [tabId, script, delayMs, waitMs], fail) {
    setTimeout(async () => {
      if (tabId !== SITE_ID) return fail(`No tab with id: ${tabId}.`);
      let answered = false;
      const answer = (v) => { if (!answered) { answered = true; ok(v); } };
      setTimeout(() => answer({ lost: true }), clamp(waitMs, 200, 60000));
      const v = await webEval(script);
      if (v !== DROPPED) answer({ v });
    }, clamp(delayMs, 0, 60000));
  },
};
await panel.exposeFunction('__androidCall', (id, method, argsJson) => {
  const ok = (v) => resolve(id, true, v);
  const fail = (m) => resolve(id, false, m);
  try {
    const h = handlers[method];
    if (!h) return fail('모르는 기능: ' + method);
    h(ok, JSON.parse(argsJson), fail);
  } catch (e) { fail(e.message); }
});
// 문서 시작 스크립트: 다리(SiloNative) → 창구(silo_platform.js)
await panel.addInitScript({
  content: `window.SiloNative = {
    call: (id, method, args) => { window.__androidCall(id, method, args); },
    respond: () => {},
    firstLoad: () => false,
    dockShift: () => '{"dx":0,"dy":0}',
    layoutMode: () => {},
  };\n${BRIDGE}`,
});

// ---------------------------------------------------------------- 흐름
await editor.goto(`https://www.mypickebook.org/making/make_book.html?idx=23584&book_page=${FIRST}`);
await panel.goto(`${APP_ORIGIN}/assets/sidepanel.html`);
assert.equal(await panel.evaluate(() => window.siloTablet?.version), 1, '태블릿 창구로 열림');

// 가입 (처음에는 로그인·회원가입 화면만)
await panel.waitForFunction(() => document.body.classList.contains('auth-open'), null, { timeout: 20000 });
await panel.click('#toSignup');
await panel.waitForFunction(() => document.activeElement?.id === 'newDisplayName', null, { timeout: 3000 }).catch(() => {});
await panel.fill('#newDisplayName', '홍길동');
await panel.fill('#newName', '태블릿');
await panel.fill('#newPw1', '1234');
await panel.fill('#newPw1b', '1234');
await panel.fill('#newKey', 'sk-ant-api03-TABLETKEY_abcdefghijklmnopqrstuvwxyz1234');
await panel.fill('#newCode', 'TESTCODE');
await panel.click('#btnSignup');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'), null, { timeout: 20000 });

// 쪽 넘김 간격: 기본 꺼짐 (0.5.19)
await panel.click('#btnOpenSettings');
await panel.waitForFunction(() => document.body.classList.contains('settings-open'));
await panel.click('.set-tab[data-tab="setCheck"]');
await panel.evaluate(() => document.querySelector('[data-fold="moreBox"][aria-expanded="false"]')?.click()); // 세부 설정 펼치기 (0.5.24)
assert.ok(!(await panel.isChecked('#pacing')), '쪽 넘김 간격 기본 꺼짐');
// 새 계정 기본값 (0.5.22): 한 번 더 확인·확대 끔, 시각자료 자동, 끝나면 자동 제출 켬. 이 테스트는 제출 없이 끝까지 보므로 자동 제출만 끔
assert.ok(!(await panel.isChecked('#zoom')), '새 계정 기본값');
assert.ok(await panel.isChecked('#autoSubmit'), '새 계정은 끝나면 자동 제출 켜짐');
await panel.click('label:has(#autoSubmit)');
assert.ok(!(await panel.isChecked('#autoSubmit')));
await panel.click('#btnCloseSettings');
assert.equal(await panel.getAttribute('#btnAuto', 'aria-checked'), 'true', '자동 모드');

// 자동 모드: 151 → 152 → 153(마지막)까지. 단계 표시가 바뀐 때를 적어 둠
await panel.evaluate(() => {
  const el = document.querySelector('#stepLine');
  window.__steps = [];
  new MutationObserver(() => window.__steps.push([Date.now(), el.textContent])).observe(el, { childList: true, characterData: true, subtree: true });
});
const started = Date.now();
await panel.click('#btnAnalyze');
await panel.waitForFunction(() => document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 20000 });
const finished = await panel.waitForFunction(
  () => document.querySelector('#progress').textContent.includes('마지막 쪽') || !document.querySelector('#error').classList.contains('hidden'),
  null, { timeout: 120000 },
).then(() => true, () => false);
const steps = await panel.evaluate(() => window.__steps);
const last = steps.at(-1) || [started, ''];
if (!finished) {
  console.error(`멈춤: "${last[1]}" 에서 ${Math.round((Date.now() - last[0]) / 1000)}초째 그대로, 교정하기 버튼 ${await panel.evaluate(() => document.querySelector('#btnAnalyze').classList.contains('on') ? '켜진 채' : '꺼짐')}`);
  console.error(`사이트 실행 ${stats.evals}번, 답이 버려진 것 ${stats.dropped}번, 저장 ${saves.map((s) => `${s.page}${s.gubun}`).join(' ')}`);
  await browser.close();
  process.exit(1);
}
// "편집기에 넣는 중" 단계가 얼마나 걸렸나 (넣기 + 저장 + 다음 쪽 열림)
const inserts = [];
steps.forEach(([at, text], i) => { if (/편집기에 넣는 중/.test(text)) inserts.push(((steps[i + 1]?.[0] ?? Date.now()) - at) / 1000); });
console.log('자동 모드:', await panel.textContent('#progress'), await panel.textContent('#error'));
console.log(`"편집기에 넣는 중" 단계: ${inserts.map((s) => s.toFixed(1) + '초').join(', ')} / 전체 ${((Date.now() - started) / 1000).toFixed(1)}초`);
console.log(`사이트 실행 ${stats.evals}번 중 답이 버려진 것 ${stats.dropped}번 (쪽이 넘어가는 동안)`);
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 20000 });

assert.equal(await panel.textContent('#error'), '', '오류 없이 끝남');
assert.match(editor.url(), new RegExp(`book_page=${END}`));
assert.deepEqual(saves.map((s) => `${s.page}:${s.gubun}`), ['151:next', '152:next', '153:temp']);
assert.ok(saves[0].content.includes('@@{151쪽 제목') && saves[1].content.includes('@@{152쪽 제목'));
assert.ok(stats.dropped >= END - FIRST, '쪽을 넘길 때마다 답을 잃는 상황을 거침');
assert.ok(inserts.length === END - FIRST + 1 && inserts.every((s) => s < 15), '넣기 단계마다 금방 끝남');
assert.ok(claudeCalls >= 3);

// 핸드폰 (가로 780×360, 패널 304×324): 버튼이 화면 밖으로 밀리지 않는지. 태블릿(화면 높이 800)은 키보드로 낮아져도 그대로
const cdp = await context.newCDPSession(panel);
const phoneView = async (width, height, screenWidth, screenHeight) => {
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, screenWidth, screenHeight, deviceScaleFactor: 2, mobile: false });
  await panel.waitForTimeout(500);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/${width}x${height}-${screenHeight}-${shot++}.png` });
};
let shot = 0;
const inView = (sel) => panel.evaluate((q) => {
  const r = document.querySelector(q).getBoundingClientRect();
  return r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
}, sel);
await phoneView(304, 324, 780, 360);
for (const q of ['#btnOpenSettings', '#btnAnalyze', '#btnAuto', '#btnApply', '#pageNum']) assert.ok(await inView(q), `핸드폰에서 ${q} 가 화면 안에 보임`);
assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth), 304, '옆으로 넘치지 않음');
await phoneView(780, 324, 780, 360);
await panel.click('#btnOpenSettings');
await panel.waitForTimeout(600);
await phoneView(780, 324, 780, 360);
assert.ok(await inView('#btnCloseSettings'));
await panel.click('.set-tab[data-tab="setAcct"]');
await panel.click('#btnLogout');
await panel.waitForTimeout(400);
if (await panel.evaluate(() => document.querySelector('#askDlg').open)) await panel.click('#askOk');
await panel.waitForFunction(() => document.body.classList.contains('auth-open'), null, { timeout: 20000 });
await phoneView(780, 360, 780, 360);
assert.ok(await inView('#gateLogin button.block'), '핸드폰에서 로그인 버튼이 화면 안에 보임');
await phoneView(420, 400, 1280, 800);
assert.equal(await panel.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--h').trim()), '44px', '태블릿은 키보드가 올라와도 태블릿 크기');
assert.deepEqual(errors, []);
console.log('\n통과: 태블릿 자동 모드가 쪽을 넘길 때 답을 잃어도 끝까지 감');
await browser.close();
