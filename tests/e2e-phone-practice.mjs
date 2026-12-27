// 핸드폰 테스트 앱: 책 고르기 → 테스트 → 예시 고르기 → 자동 교정 → 검수 → 제출(흉내). 마이픽으로는 아무 요청도 가지 않아야 한다.
// 진짜 패널과 진짜 테스트 화면을 안드로이드 창구(silo_platform.js)로 열고, MainActivity가 하는 일(저장, 탭, 페이지 사이 메시지)만 흉내 낸다.
// 실행: node tests/e2e-phone-practice.mjs  (SHOTS=폴더 면 화면을 찍음)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { fakeFirebase } from './fake-firebase.mjs';
import { APP_DIR } from './harness.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE = fs.readFileSync(path.join(here, '../android/app/src/main/res/raw/silo_platform.js'), 'utf8');
const ORIGIN = 'https://appassets.androidplatform.net';
const [HOME, PRACTICE] = [1, 2];

const browser = await chromium.launch({ args: ['--disable-web-security'] });
const context = await browser.newContext({ viewport: { width: 360, height: 756 }, hasTouch: true, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
await fakeFirebase('TESTCODE').install(context);
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', woff2: 'font/woff2' };
await context.route(`${ORIGIN}/**`, (route) => {
  const p = decodeURIComponent(new URL(route.request().url()).pathname).replace(/^\/assets\//, '');
  const file = path.join(APP_DIR, p);
  if (!file.startsWith(APP_DIR + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
  let body = fs.readFileSync(file);
  if (p === 'lib/version.js') body = body.toString().replace(/(APP_VERSION = '[^']+)'/, "$1-test.1'"); // 테스트 앱 (scripts/make-test.mjs)
  return route.fulfill({ status: 200, contentType: TYPES[path.extname(file).slice(1)] || 'application/octet-stream', body });
});
const siteRequests = [];
await context.route(/mypickebook\.org/, (route) => { siteRequests.push(route.request().url()); return route.abort(); });
const asked = [];
await context.route('https://api.anthropic.com/**', async (route) => {
  const send = (o) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
  if (route.request().method() === 'GET') return send({ data: [] });
  const body = JSON.parse(route.request().postData());
  const reply = (o) => send({ model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(o) }], usage: { input_tokens: 3000, output_tokens: 500 } });
  if (/차례\(목차\) 페이지 이미지/.test(body.system[0].text)) return reply({ toc: '@@[1부 느린 강 149\n@@{1. 강가의 작은 도서관 151', notes: '' });
  const t = body.messages.at(-1).content.at(-1).text;
  if (/2차 검수/.test(t)) return reply({ fixes: [], flags: [] });
  const page = Number(t.match(/작업 쪽: (\d+)/)[1]);
  asked.push(page);
  return reply({ text: `교정한 ${page}쪽 본문${page === 5 ? '\n[사진] 강\n@@i\n[사진 끝]' : ''}`, page_number: page === 5 ? '' : String(150 + page), page_kind: 'body', is_blank_page: false, has_poem_or_quote: false, visuals: page === 5 ? [{ kind: '사진', title: '강', box: { x: 100, y: 100, width: 400, height: 300 } }] : [], footnotes_without_note: [], notes_without_marker: [],
    flags: page === 1 ? [{ kind: 'uncertain_text', message: '글자가 흐려요', quote: '1쪽 본문', needs_review: true }] : [], notes: '' });
});

// ---------------------------------------------------------------- MainActivity 흉내
const errors = [];
const store = { local: {}, session: {} };
let active = HOME;
let practice = null;
let place = { show: false };
const pages = () => [panel, practice].filter(Boolean);
const run = (pg, fn, arg) => pg.evaluate(fn, arg).catch(() => {});
const emit = (...a) => Promise.all(pages().map((pg) => run(pg, (x) => window.__siloNative?.emit(...x), a)));
const info = (id) => ({ id, url: id === HOME ? 'https://www.mypickebook.org/' : practice.url(), title: '', status: 'complete', active: active === id, windowId: id });
const tabs = () => [info(HOME), ...(practice ? [info(PRACTICE)] : [])];
const show = (id) => { active = id; emit('activated', { tabId: id, windowId: id }); };
const waiting = new Map();
let seq = 0;
const handlers = {
  'mypick.check': () => false,
  'storage.get': (_, [area, keys]) => {
    const a = store[area];
    if (keys == null) return a;
    if (typeof keys === 'string') keys = [keys];
    return Array.isArray(keys) ? Object.fromEntries(keys.filter((k) => k in a).map((k) => [k, a[k]])) : { ...keys, ...Object.fromEntries(Object.keys(keys).filter((k) => k in a).map((k) => [k, a[k]])) };
  },
  'storage.set': (_, [area, items]) => {
    const ch = Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { oldValue: store[area][k], newValue: v }]));
    Object.assign(store[area], items);
    emit('storage', ch, area);
  },
  'storage.remove': (_, [area, keys]) => { for (const k of [].concat(keys ?? [])) delete store[area][k]; },
  'tabs.query': (_, [q]) => tabs().filter((t) => q?.active === undefined || t.active === q.active),
  'tabs.get': (_, [id]) => tabs().find((t) => t.id === id),
  'tabs.getCurrent': (pg) => (pg === practice ? info(PRACTICE) : null),
  'tabs.update': (_, [id, p]) => { if (p?.active) show(id); return info(id); },
  'tabs.create': async (_, [{ url }]) => {
    if (!practice) {
      practice = await context.newPage();
      await connect(practice);
      practice.on('dialog', (d) => d.accept());
      practice.on('framenavigated', (f) => emit('updated', PRACTICE, { status: 'loading', url: f.url() }, info(PRACTICE)));
      practice.on('load', () => emit('updated', PRACTICE, { status: 'complete' }, info(PRACTICE)));
      if (place.w) await practice.setViewportSize({ width: Math.round(place.w), height: Math.round(place.h) });
    }
    await practice.goto(url);
    show(PRACTICE);
    return info(PRACTICE);
  },
  'site.place': async (_, [r]) => {
    place = r;
    if (r.show && practice) await practice.setViewportSize({ width: Math.round(r.w), height: Math.round(r.h) });
  },
  'site.eval': async (_, [id, script, delay]) => {
    if (id !== PRACTICE) return { v: null };
    await new Promise((r) => setTimeout(r, delay));
    return practice.evaluate(script).then((v) => ({ v: v ?? null }), () => ({ lost: true }));
  },
  'runtime.send': (pg, [msg]) => new Promise((res) => {
    const to = pages().find((x) => x !== pg);
    if (!to) return res(null);
    const id = `m${++seq}`;
    waiting.set(id, res);
    return run(to, ([m, i]) => window.__siloNative.emit('message', m, { id: 'silo' }, i), [msg, id]);
  }),
};
async function connect(pg) {
  pg.on('pageerror', (e) => errors.push(`${pg === panel ? 'panel' : 'practice'}: ${e.message}`));
  await pg.exposeFunction('__androidCall', async (id, method, args) => {
    let ok = true;
    let v;
    try { v = (await handlers[method]?.(pg, JSON.parse(args))) ?? null; } catch (e) { ok = false; v = e.message; }
    run(pg, (x) => window.__siloNative?.resolve(...x), [id, ok, v]);
  });
  // 진짜 다리(JavascriptInterface)는 그 자리에서 바로 전해져서, 쪽이 넘어가는 순간(pagehide)의 답도 간다. 콘솔이 그와 같다
  pg.on('console', (m) => {
    const [, id, json] = m.text().match(/^__respond (\S+) (.*)$/s) || [];
    if (id) { waiting.get(id)?.(JSON.parse(json)); waiting.delete(id); }
  });
  await pg.addInitScript({ content: `window.SiloNative = { call: (...a) => { window.__androidCall(...a); }, respond: (id, json) => { console.debug('__respond ' + id + ' ' + json); },
    firstLoad: () => false, dockShift: () => '{"dx":0,"dy":0}', layoutMode: () => {}, phone: () => true };\n${BRIDGE}` });
}
const panel = await context.newPage();
await connect(panel);

/** 앱에서 보이는 그대로: 패널의 마이픽 자리에 테스트 화면을 얹은 사진 */
async function shot(name) {
  if (!process.env.SHOTS) return;
  await panel.waitForTimeout(500);
  const web = practice && place.show ? (await practice.screenshot()).toString('base64') : '';
  await panel.evaluate(([b, r]) => { if (!b) return; const i = Object.assign(new Image(), { id: 'tmpShot', src: 'data:image/png;base64,' + b }); i.style.cssText = `position:fixed;z-index:99;left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`; document.body.append(i); return i.decode(); }, [web, place]);
  await panel.screenshot({ path: path.join(process.env.SHOTS, `practice-${name}.png`) });
  await panel.evaluate(() => document.querySelector('#tmpShot')?.remove());
}
const phase = (p) => panel.waitForFunction((x) => document.body.dataset.ph === x, p, { timeout: 15000 });

// ---------------------------------------------------------------- 흐름
await panel.goto(`${ORIGIN}/assets/sidepanel.html`);
await panel.waitForFunction(() => document.body.classList.contains('auth-open'), null, { timeout: 20000 });
await panel.click('#toSignup');
await panel.waitForFunction(() => document.activeElement?.id === 'newDisplayName', null, { timeout: 3000 }).catch(() => {});
for (const [k, v] of Object.entries({ newDisplayName: '홍길동', newName: '핸드폰', newPw1: '1234', newPw1b: '1234', newKey: 'sk-ant-api03-PHONEKEY_abcdefghijklmnopqrstuvwxyz1234', newCode: 'TESTCODE' })) await panel.fill(`#${k}`, v);
await panel.click('#btnSignup');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'), null, { timeout: 20000 });
await panel.click('#btnOpenSettings');
await panel.click('.set-tab[data-tab="setCheck"]');
await panel.click('label:has(#autoSubmit)'); // 끝나면 자동 제출을 끔: 검수까지 보려고
await panel.click('#btnCloseSettings');
siteRequests.length = 0;

// 책 고르기 → 테스트 → 예시 고르기
await phase('book');
await panel.click('#phWeb button:has-text("테스트")');
while (!practice) await panel.waitForTimeout(50);
await practice.waitForFunction(() => document.querySelectorAll('#startPages button').length === 5);
assert.equal(await panel.evaluate(() => document.body.dataset.ph), 'book', '예시를 고르기 전');
assert.ok(await practice.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '첫 화면이 옆으로 넘치지 않음');
await shot('1-start');
await practice.click('#startPages button:nth-child(3)');
await phase('idle');
await practice.waitForFunction(() => document.documentElement.dataset.silo === 'both' && document.querySelector('#book_img').naturalWidth > 0);
assert.equal(await practice.inputValue('#curr_page'), '3');
await panel.waitForFunction(() => /1~5쪽/.test(document.querySelector('#phLine').textContent));
await shot('2-photo');
await panel.click('#phTools .ph-view [data-view="text"]');
await practice.waitForFunction(() => document.documentElement.dataset.silo === 'text');
await shot('3-text');
await panel.click('#phTools .ph-view [data-view="photo"]');

// 책 고르기로 나갔다가 테스트를 다시 누르면 첫 화면부터, 처음부터 새로 시작 → 1쪽
await panel.click('.ph-tabs button:nth-child(1)');
await phase('book');
await panel.click('#phWeb button:has-text("테스트")');
await practice.waitForFunction(() => document.querySelectorAll('#startPages button').length === 5);
await phase('book');
await practice.click('#btnFresh');
await phase('idle');
await practice.waitForFunction(() => document.querySelector('#curr_page')?.value === '1');

// 자동 교정 5쪽
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').disabled);
await panel.click('#btnAnalyze');
await phase('busy');
await panel.waitForFunction(() => document.querySelectorAll('#phRun span').length === 5);
await shot('4-busy');
await panel.waitForFunction(() => document.querySelector('#progress').textContent.includes('마지막 쪽') || !document.querySelector('#error').classList.contains('hidden'), null, { timeout: 90000 });
assert.equal(await panel.textContent('#error'), '');
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'));
assert.deepEqual([...new Set(asked)], [1, 2, 3, 4, 5]);
assert.deepEqual(Object.keys(store.local['practice:saved']), ['1', '2', '3', '4', '5']);
assert.match(store.local['practice:saved'][4].content, /교정한 4쪽 본문/);

// 사진을 눌러 영역을 다시 고르면 바로 편집기에 들어가고 저장됨
const figSrc = () => (store.local['practice:saved'][5].content.match(/<img[^>]* src="([^"]+)"/) || [])[1];
const oldSrc = figSrc();
assert.ok(oldSrc);
await panel.click('#btnAuto'); // 이 쪽만 다시 교정하면 편집기에 있던 사진이 보임
await panel.click('#btnAnalyze');
await panel.waitForFunction(() => document.querySelector('#askDlg').open);
await panel.click('#askOk');
await phase('done');
await panel.setViewportSize({ width: 360, height: 616 });
await panel.click('#outputView .vthumb');
await panel.waitForFunction(() => document.querySelector('#cropBox').getBoundingClientRect().width > 20);
const go = await panel.locator('#btnCropApply').boundingBox();
assert.ok(go.y + go.height <= 616, '넣기 버튼이 밀지 않아도 보임');
await shot('5a-crop');
const se = await panel.locator('#cropBox .se').boundingBox();
await panel.mouse.move(se.x + 7, se.y + 7);
await panel.mouse.down();
await panel.mouse.move(se.x + 60, se.y + 80, { steps: 4 });
await panel.mouse.up();
await panel.click('#btnCropApply');
await panel.waitForFunction(() => /임시저장했어요/.test(document.querySelector('#progress').textContent) || document.querySelector('#error').textContent, null, { timeout: 15000 });
assert.equal(await panel.textContent('#error'), '');
assert.ok(figSrc() && figSrc() !== oldSrc, '고른 영역의 사진이 저장됨');
await shot('5b-crop-done');
await panel.setViewportSize({ width: 360, height: 756 });
await panel.click('#btnAuto');

// 검수: 글을 테스트 화면에서 바로 고치고 확인 → 저장
await panel.click('.ph-tabs button:nth-child(3)');
await panel.waitForFunction(() => document.querySelectorAll('.rv-row').length > 0);
await shot('5-review');
await panel.click('#phSheetFoot .ph-big');
await phase('check');
await panel.waitForFunction(() => document.querySelector('#phStep b').textContent === '1쪽');
await shot('6-check');
await panel.click('.ph-check .ph-view [data-view="text"]');
await practice.waitForFunction(() => document.documentElement.dataset.silo === 'text');
await practice.click('#preview');
await practice.keyboard.press('Control+End');
await practice.keyboard.type(' 고침');
for (let i = 0; i < 6; i++) { // 볼 쪽이 없어질 때까지 확인
  await panel.waitForFunction(() => !document.querySelector('#phOk').disabled);
  if (await panel.evaluate(() => document.body.classList.contains('review-open'))) break;
  const was = await panel.textContent('#phStep b');
  await panel.click('#phOk');
  await panel.waitForFunction((w) => document.body.classList.contains('review-open') || document.querySelector('#phStep b').textContent !== w, was, { timeout: 15000 });
}
assert.match(store.local['practice:saved'][1].content, /고침/);
await panel.waitForFunction(() => document.querySelector('#phSheetFoot .ph-big').textContent === '제출하기' && !document.querySelector('#phSheetFoot .ph-big').disabled);

// 제출(흉내)
await panel.click('#phSheetFoot .ph-big');
await panel.waitForFunction(() => document.querySelector('#askDlg').open);
await panel.click('#askOk');
await phase('book');
await panel.waitForFunction(() => /느린 강의 도서관.*제출함/.test(document.querySelector('#phLine').textContent), null, { timeout: 20000 });
assert.equal(await panel.textContent('#error'), '');
assert.deepEqual(siteRequests, [], '마이픽으로는 아무 요청도 없음');
assert.deepEqual(errors, []);
console.log('통과: 핸드폰 테스트 앱에서 예시 쪽으로 교정, 검수, 제출(흉내)까지');
await browser.close();
