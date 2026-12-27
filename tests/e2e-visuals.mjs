// 한 쪽에 그림이 둘일 때 (크롬에 올려서): 모의 편집 화면 + 가짜 Claude 응답.
// 모의 사이트는 올린 그림 파일 이름을 책·쪽·올린 시각(초)으로 지어, 같은 초에 같은 쪽 그림이 또 오면 앞 파일을 덮어쓴다.
// 예전에는 두 그림을 잇달아 올려 둘 다 같은 파일(뒤 그림)을 가리켰다: 가 그림 자리에도 나 그림.
// 실행: node tests/e2e-visuals.mjs  (Playwright와 Chromium 필요)
import { appForChrome } from './harness.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { fakeFirebase } from './fake-firebase.mjs';
import { existingFigures } from '../app/lib/visuals.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const extPath = appForChrome();
const mockHtml = fs.readFileSync(path.join(here, 'fixtures/mock_make_book.html'), 'utf8');
const pageImg = fs.readFileSync(path.join(here, 'fixtures/page.jpg')); // 보내는 쪽 이미지 800×1200 (box 좌표 기준)
const PAGE = 45;

const TEXT = [
  '본문 첫 줄',
  '[그림] 가 그림', '@@i', '가 설명', '[그림 끝]',
  '가운데 본문',
  '[사진] 나 사진', '@@i', '나 설명', '[사진 끝]',
  '끝 본문',
  '[표 1] 가 표', '@@t', '가 | 나', '다 | --', 't@@', '[표 끝]',
].join('\n');
const RESULT = {
  text: TEXT, page_number: String(PAGE), page_kind: 'body', is_blank_page: false, has_poem_or_quote: false,
  visuals: [
    { kind: '그림', title: '가 그림', box: { x: 100, y: 100, width: 300, height: 200 } },
    { kind: '사진', title: '나 사진', box: { x: 150, y: 700, width: 500, height: 300 } },
  ],
  footnotes_without_note: [], notes_without_marker: [], flags: [], notes: '',
};

const userDataDir = fs.mkdtempSync('/tmp/claude-0/e2e-vis-');
const context = await chromium.launchPersistentContext(userDataDir, {
  headless: true, channel: 'chromium',
  args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`],
});
await fakeFirebase('TESTCODE').install(context);

// 원본(고해상도) 쪽 이미지 1600×2400: 위에 빨간 동그라미(가 그림), 아래에 파란 네모(나 사진)
const draw = await context.newPage();
const originalImg = Buffer.from((await draw.evaluate(() => {
  const c = document.createElement('canvas');
  c.width = 1600;
  c.height = 2400;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#d22';
  g.beginPath();
  g.arc(500, 400, 170, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#23c';
  g.fillRect(360, 1460, 880, 480);
  return c.toDataURL('image/png');
})).split(',')[1], 'base64');
await draw.close();

// 사이트 흉내: 그림 올리기는 파일 이름을 짓고(같은 이름이면 덮어씀) 그 주소를 돌려준다
let naming = 'second'; // 'second': 책_쪽_올린시각(초).png, 'page': 책_쪽.png (시각과 상관없이 같은 이름)
const files = new Map(); // 파일 이름 → 올린 그림(data URL)
const uploads = []; // {at, name, crop}
let editorOcr = `${PAGE}쪽 OCR 본문`;
await context.route('https://www.mypickebook.org/**', async (route) => {
  const url = new URL(route.request().url());
  if (url.pathname === '/making/make_book.html') {
    const html = mockHtml.replaceAll('__PAGE__', String(PAGE)).replaceAll('__END__', String(PAGE)).replace('__OCR__', editorOcr);
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
  }
  if (url.pathname === '/making/file.php') return route.fulfill({ status: 200, contentType: 'image/jpeg', body: pageImg });
  if (url.pathname === '/upload/book/file.php') return route.fulfill({ status: 200, contentType: 'image/png', body: originalImg });
  if (url.pathname === '/module/book/cropbox_upload_proc.php') {
    const body = (route.request().postDataBuffer() || Buffer.alloc(0)).toString('latin1');
    const field = (n) => (body.match(new RegExp(`name="${n}"\\r\\n\\r\\n([^\\r]*)`)) || [])[1] || '';
    const crop = field('crop_file');
    assert.match(crop, /^data:image\/png;base64,/);
    const name = naming === 'second'
      ? `${field('book_idx')}_${field('fnum')}_${Math.floor(Date.now() / 1000)}.png`
      : `${field('book_idx')}_${field('fnum')}.png`;
    files.set(name, crop);
    uploads.push({ at: Date.now(), name, crop });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ result: 200, img_path: `/upload/crop/${name}` }) });
  }
  if (url.pathname.startsWith('/upload/crop/')) {
    const crop = files.get(url.pathname.slice('/upload/crop/'.length));
    if (!crop) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(crop.split(',')[1], 'base64') });
  }
  return route.fulfill({ status: 404, body: '' }); // 목차·피드백 등은 이 테스트에서 안 봄
});
await context.route('https://api.anthropic.com/**', async (route) => {
  if (route.request().method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"data":[]}' }); // 설정 화면 키 확인
  const body = JSON.parse(route.request().postData());
  const userText = body.messages.at(-1).content.at(-1).text || '';
  const obj = /2차 검수/.test(userText) ? { fixes: [], flags: [] } : RESULT;
  return route.fulfill({
    status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify({ model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }], usage: { input_tokens: 3000, output_tokens: 1500 } }),
  });
});

let [sw] = context.serviceWorkers();
if (!sw) sw = await context.waitForEvent('serviceworker');
const extId = new URL(sw.url()).host;
const errors = [];
const editor = await context.newPage();
editor.on('pageerror', (e) => errors.push('editor: ' + e.message));
await editor.goto(`https://www.mypickebook.org/making/make_book.html?idx=23584&book_page=${PAGE}`);
const panel = await context.newPage();
panel.on('pageerror', (e) => errors.push('panel: ' + e.message));
panel.on('dialog', (d) => d.accept());
await panel.goto(`chrome-extension://${extId}/sidepanel.html`);

await panel.waitForFunction(() => document.body.classList.contains('auth-open'));
await panel.click('#toSignup');
await panel.waitForFunction(() => document.activeElement?.id === 'newDisplayName', null, { timeout: 3000 }).catch(() => {});
await panel.fill('#newDisplayName', '홍길동');
await panel.fill('#newName', '교정A');
await panel.fill('#newPw1', '1234');
await panel.fill('#newPw1b', '1234');
await panel.fill('#newKey', 'sk-ant-api03-TESTKEY_abcdefghijklmnopqrstuvwxyz1234');
await panel.fill('#newCode', 'TESTCODE');
await panel.click('#btnSignup');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'));

/** 자동모드를 끄고 교정하기 (이미 교정한 쪽이면 '다시 교정') → 결과가 나올 때까지 */
async function fix() {
  await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'));
  await panel.evaluate(() => window.__siloPaceReset()); // 수동 모드 쪽 넘김 간격은 건너뜀 (e2e.mjs에서 확인)
  if ((await panel.getAttribute('#btnAuto', 'aria-checked')) === 'true') await panel.click('#btnAuto'); // 이 쪽만, 넣기는 직접
  await panel.click('#btnAnalyze');
  const which = await panel.waitForFunction(() => (document.querySelector('#askDlg')?.open ? 'ask' : document.querySelector('#btnAnalyze').classList.contains('on') ? 'on' : null), null, { timeout: 20000 });
  if ((await which.jsonValue()) === 'ask') {
    await panel.click('#askOk');
    await panel.waitForFunction(() => document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 20000 });
  }
  await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 60000 });
  assert.ok(await panel.isHidden('#error'), await panel.textContent('#error'));
  assert.equal(await panel.getAttribute('#result', 'data-state'), 'done');
}
/** 편집기에 넣기 → 편집기에 들어간 그림들 */
async function apply() {
  await panel.waitForFunction(() => !document.querySelector('#btnApply').classList.contains('full'));
  await panel.click('#btnApply');
  await panel.waitForFunction(() => document.querySelector('#btnApply').classList.contains('full') || !document.querySelector('#error').classList.contains('hidden'), null, { timeout: 30000 });
  assert.ok(await panel.isHidden('#error'), await panel.textContent('#error'));
  return existingFigures(await editor.evaluate(() => CKEDITOR.instances.content.getData()));
}
const thumbs = () => panel.$$eval('#outputView .vthumb img', (a) => a.map((x) => x.getAttribute('src')));
const fileOf = (src) => files.get(src.replace(/^\/upload\/crop\//, ''));

// 1. 그림 두 장: 각 자리에 제 그림 (예전: 둘 다 같은 파일 → 둘 다 나 사진)
await fix();
const [cropA, cropB] = await thumbs();
assert.ok(cropA.startsWith('data:image/png') && cropB.startsWith('data:image/png') && cropA !== cropB, '원본에서 두 그림을 따로 잘라 보여 줌');
const figs1 = await apply();
assert.equal(uploads.length, 2);
assert.equal(figs1.length, 2, '두 그림 모두 들어감');
assert.notEqual(figs1[0].src, figs1[1].src, '두 그림이 서로 다른 파일');
assert.equal(fileOf(figs1[0].src), cropA, '가 그림 자리에는 가 그림');
assert.equal(fileOf(figs1[1].src), cropB, '나 사진 자리에는 나 사진');
assert.ok(uploads[1].at - uploads[0].at >= 1000, `앞 그림을 올리고 1초가 지난 뒤에 다음 그림 (${uploads[1].at - uploads[0].at}ms)`);
const data1 = await editor.evaluate(() => CKEDITOR.instances.content.getData());
assert.ok(data1.includes('<p>[그림] 가 그림</p><p>@@i</p><figure class="image">') && data1.includes('<figcaption>가 설명</figcaption>'));
assert.ok(data1.includes('<p>[사진] 나 사진</p><p>@@i</p><figure class="image">') && data1.includes('<figcaption>나 설명</figcaption>'));
// 표는 @@t·t@@ 사이에 편집기 표로 그려 넣고, 빨간 표시는 없음
assert.ok(data1.includes('<p>@@t</p><table border="1" cellpadding="1" cellspacing="1" style="width:500px"><tbody><tr><td>가</td><td>나</td></tr><tr><td>다</td><td>--</td></tr></tbody></table><p>t@@</p>'), data1);
assert.ok(!/표 그리기/.test(await panel.textContent('#why')), '그린 표에는 빨간 표시 없음');

// 2. 예전 버전이 넣은 쪽 (두 그림이 같은 파일 = 뒤 그림): 다시 교정하면 앞 그림만 다시 잘라 올리고 뒤 그림은 그대로 씀
const legacy = '23584_45_1700000000.png';
files.set(legacy, cropB);
editorOcr = `<p>[그림] 가 그림</p><p>@@i</p><figure class="image"><img src="/upload/crop/${legacy}"><figcaption>가 설명</figcaption></figure><p>[그림 끝]</p>`
  + `<p>[사진] 나 사진</p><p>@@i</p><figure class="image"><img src="/upload/crop/${legacy}"><figcaption>나 설명</figcaption></figure><p>[사진 끝]</p>`;
await editor.evaluate((d) => { CKEDITOR.instances.content._data = d; }, editorOcr);
await fix();
const t2 = await thumbs();
assert.equal(t2[0], cropA, '덮어써진 앞 그림은 다시 잘라 보여 줌');
assert.match(t2[1], new RegExp(`/upload/crop/${legacy}$`), '뒤 그림은 편집기 그림 그대로');
assert.ok(!/같은 사진/.test(await panel.textContent('#why')), '다시 자르면 빨간 표시 없음');
const figs2 = await apply();
assert.equal(uploads.length, 3, '앞 그림 하나만 새로 올림');
assert.deepEqual(figs2.map((f) => fileOf(f.src)), [cropA, cropB], '고친 뒤: 가 그림, 나 사진');
assert.equal(figs2[1].src, `/upload/crop/${legacy}`);

// 3. 예전에 그림 자동 넣기를 꺼 둔 사람도 다시 켜면 자동으로 넣음 (설정 없앰)
await panel.evaluate(async () => {
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, autoVisuals: false, verify: true, verifyFull: true } });
});
await panel.reload();
await panel.waitForFunction(() => !document.body.classList.contains('auth-open') && !document.body.classList.contains('splashing'));
const kept = (await panel.evaluate(() => chrome.storage.local.get('settings'))).settings;
assert.deepEqual([kept.autoVisuals, kept.verify, kept.verifyFull], [true, false, false]);

// 4. 안전장치: 사이트가 시각과 상관없이 같은 이름을 주면(쪽마다 한 파일) 덮어써진 앞 그림은 넣지 않고 빨간 표시
naming = 'page';
editorOcr = `${PAGE}쪽 OCR 본문`;
await editor.evaluate((d) => { CKEDITOR.instances.content._data = d; }, editorOcr);
await fix();
const figs4 = await apply();
assert.equal(uploads.length, 5);
assert.equal(uploads[3].name, uploads[4].name);
assert.equal(figs4.length, 1, '틀린 사진은 넣지 않음');
assert.equal(fileOf(figs4[0].src), cropB, '남은 파일 = 나중에 올린 나 사진');
const data4 = await editor.evaluate(() => CKEDITOR.instances.content.getData());
assert.ok(data4.includes('[그림] 가 그림<br>') && data4.includes('<figcaption>나 설명</figcaption>'), '가 그림 블록은 글자로 남음');
assert.match(await panel.textContent('#why'), /\[그림 1\] 그림 2번과 같은 파일로 올라가 넣지 않음/);

// 5. Gemini는 그림 영역을 0~1000 눈금 [ymin, xmin, ymax, xmax]로 답함: 두 그림 모두 끝까지 잘림 (예전: 픽셀로 읽어 반토막)
naming = 'second';
let asked = null;
await context.route('https://generativelanguage.googleapis.com/**', (route) => {
  if (route.request().method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"models":[]}' });
  const body = JSON.parse(route.request().postData());
  if (!body.systemInstruction) return route.fulfill({ status: 429, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"error":{"message":"free_tier"}}' }); // 무료 키인지 확인
  asked = body;
  const visuals = [
    { kind: '그림', title: '가 그림', box_2d: [95, 206, 238, 419] },
    { kind: '사진', title: '나 사진', box_2d: [608, 225, 808, 775] },
  ];
  return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({
    candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: JSON.stringify({ ...RESULT, visuals }) }] } }], usageMetadata: {}, modelVersion: 'gemini-3-flash-preview' }) });
});
await panel.click('#btnOpenSettings');
await panel.click('.set-tab[data-tab="setCheck"]');
await panel.selectOption('#ai1', 'gemini-3-flash-preview');
await panel.evaluate(async (g) => { const { unlock } = await chrome.storage.session.get('unlock'); await chrome.storage.session.set({ unlock: { ...unlock, gkey: g } }); }, 'AIzaSyTESTGEMINIKEY_abcdefghijklmnop123');
await panel.waitForTimeout(300);
await panel.click('#btnCloseSettings');
await editor.evaluate((d) => { CKEDITOR.instances.content._data = d; }, editorOcr);
await fix();
assert.ok(asked.generationConfig.responseJsonSchema.properties.visuals.items.properties.box_2d);
const sizes = await panel.$$eval('#outputView .vthumb img', (a) => Promise.all(a.map(async (x) => { await x.decode(); return [x.naturalWidth, x.naturalHeight]; })));
sizes.forEach(([w, h], i) => {
  const [W, H] = [[340, 340], [880, 480]][i]; // 원본에 그린 크기 (둘레 여백은 4px씩 남음)
  assert.ok(Math.abs(w - W) <= 12 && Math.abs(h - H) <= 12, `그림 ${i + 1} 전체가 잘림: ${w}×${h}, 원본 ${W}×${H}`);
});

// 6. 아직 넣지 않은 쪽에서 둘째 그림의 영역을 다시 골라도 바로 올라가고, 두 그림이 제자리에 들어감. 다시 고르면 그 그림만 바뀜
async function recrop(k) {
  const n = uploads.length;
  await panel.locator('#outputView .vthumb').nth(k).click();
  await panel.waitForFunction(() => document.querySelector('#cropBox').getBoundingClientRect().width > 10);
  const h = await panel.locator('#cropBox .se').boundingBox();
  await panel.mouse.move(h.x + 7, h.y + 7);
  await panel.mouse.down();
  await panel.mouse.move(h.x - 25, h.y - 15, { steps: 4 });
  await panel.mouse.up();
  await panel.click('#btnCropApply');
  await panel.waitForFunction(() => /임시저장했어요/.test(document.querySelector('#progress').textContent) || document.querySelector('#error').textContent, null, { timeout: 15000 });
  assert.equal(await panel.textContent('#error'), '');
  return [uploads.length - n, existingFigures(await editor.evaluate(() => CKEDITOR.instances.content.getData()))];
}
const [up6, figs6] = await recrop(1);
assert.equal(up6, 2, '처음 넣을 때는 두 그림 모두 올림');
assert.deepEqual(figs6.map((f) => fileOf(f.src)), await thumbs());
await editor.evaluate(() => { CKEDITOR.instances.content._data = CKEDITOR.instances.content._data.replace('가운데 본문', '직접 고친 본문'); });
const [up7, figs7] = await recrop(0);
assert.equal(up7, 1, '이미 넣은 쪽이면 고른 그림만 올림');
assert.equal(figs7[1].src, figs6[1].src);
const data7 = await editor.evaluate(() => CKEDITOR.instances.content.getData());
assert.ok(data7.includes('직접 고친 본문') && data7.includes('<td>가</td>'), '편집기에서 고친 글과 표는 그대로');
assert.equal(fileOf(figs7[0].src), (await thumbs())[0]);

assert.deepEqual(errors, []);
await context.close();
console.log(`통과: 그림 올리기 ${uploads.length}회, 두 그림 올린 간격 ${uploads[1].at - uploads[0].at}ms`);
