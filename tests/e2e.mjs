// 앱 전체 흐름 테스트 (크롬에 올려서): 모의 편집 화면 + 가짜 Claude 응답.
// 실행: node tests/e2e.mjs  (Playwright와 Chromium 필요)
import { appForChrome, APP_DIR } from './harness.mjs';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { fakeFirebase } from './fake-firebase.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const extPath = appForChrome(); // app/을 크롬에 올릴 수 있게 복사 (tests/harness.mjs)
const mockHtml = fs.readFileSync(path.join(here, 'fixtures/mock_make_book.html'), 'utf8');
const pageImg = fs.readFileSync(path.join(here, 'fixtures/page.jpg'));
const originalImg = fs.readFileSync(path.join(here, 'fixtures/original.png'));

const OCR151 = '오라 벌거벗은 가슴의 밤이여— 오라 매력과 자양의 밤이여!/남풍의 밤이 여- 큰 별<br>\n52<br>\n—이영걸 옮김,『19세기 美詩」, 탐구당, 1990； 윤명옥 옮김';

// 13번: 글자마다 띄어 쓴 답을 spreadLeft 번 준다
let spreadLeft = 0;
const LONG = '비가 그친 뒤에도 고양이는 떠나지 않았고 할 수 없이 나는 문을 조금 열어 두었다. '.repeat(4).trim();
function resultFor(page) {
  if (spreadLeft > 0) {
    spreadLeft--;
    return { text: LONG.replace(/([가-힣])(?=[가-힣])/g, '$1 '), page_number: String(page), page_kind: 'body', is_blank_page: false, has_poem_or_quote: false, visuals: [], flags: [], notes: '' };
  }
  if (page === 151) {
    return {
      // 일부러 규칙 위반을 섞어 규칙 검사기가 고치는지 본다
      text: '오라 벌거벗은 가슴의 밤이여— 오라 "매력"과 자양의 밤이여!\n남풍의 밤이여― 큰 별\n52\n―이영걸 옮김,『19세기 美詩』, 탐구당, 1990; 윤명옥 옮김\n\n<자원봉사론> 이야기 A & B',
      page_number: '151', page_kind: 'body', is_blank_page: false, has_poem_or_quote: true, visuals: [],
      flags: [{ kind: 'uncertain_text', message: '매력 글자가 흐려요', quote: '매력', needs_review: false }],
      notes: '1차 작성',
    };
  }
  if (page === 153) {
    return { text: '@@{153쪽 제목\n[그림] 꽃 그림(Flower)\n@@i\n설명 첫 줄\n설명 둘째 줄\n[그림 끝]\n본문 153', page_number: '153', page_kind: 'body',
      is_blank_page: false, has_poem_or_quote: false,
      visuals: [{ kind: '그림', title: '꽃 그림(Flower)', box: { x: 90, y: 140, width: 420, height: 320 } }],
      flags: [], notes: '' };
  }
  if (page === 152) {
    // 미주: 설명이 책 뒤에 있어 번호만 넣음. 모델이 "다음 쪽에 미주가 보이지 않음"을 빨강으로 달아도 검수에서는 노랑(참고)
    return { text: '@@{152쪽 제목\n본문 152[미주1]', page_number: '152', page_kind: 'body', is_blank_page: false, has_poem_or_quote: false, visuals: [],
      footnotes_without_note: [{ label: '미주1' }], flags: [{ kind: 'footnote', message: '다음 쪽에 미주가 보이지 않음', quote: '', needs_review: true }], notes: '' };
  }
  return { text: `@@{${page}쪽 제목\n본문 ${page}`, page_number: String(page), page_kind: 'body', is_blank_page: false, has_poem_or_quote: false, visuals: [], flags: [], notes: '' };
}
function verifyFor(page) {
  if (page === 151) {
    return { fixes: [
      { find: '큰 별', replace: '큰 별이여', reason: '원본에 “이여”가 있음' },
      { find: '없는 구절', replace: 'x', reason: '테스트' },
    // 1차의 불확실 표시는 2차가 다시 보면 지워지고, 2차도 모르겠다고 한 것만 남는다
    ], flags: [{ kind: 'uncertain_text', message: '매력 글자가 흐려요(확대본으로도)', quote: '매력', needs_review: false }] };
  }
  // 1차의 주석 표시는 2차가 다시 보고, 2차가 다시 단 것만 남는다
  if (page === 152) return { fixes: [], flags: [{ kind: 'footnote', message: '다음 쪽에 미주가 보이지 않음', quote: '', needs_review: true }] };
  return { fixes: [], flags: [] };
}

const apiCalls = [];
const tocPagesFetched = [];
let tocCalls = 0;
let tocFail = true; // 처음에는 목차 팝업이 실패
const saves = [];
const uploads = [];
const userDataDir = fs.mkdtempSync('/tmp/claude-0/e2e-');
const context = await chromium.launchPersistentContext(userDataDir, {
  headless: true,
  channel: 'chromium',
  args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`],
});
await fakeFirebase('TESTCODE').install(context);

await context.route('https://www.mypickebook.org/**', async (route) => {
  const url = new URL(route.request().url());
  if (url.pathname === '/making/make_book.html') {
    const page = Number(url.searchParams.get('book_page') || 151);
    const ocr = page === 151 ? OCR151 : `${page}쪽 OCR 본문`;
    const html = mockHtml.replaceAll('__PAGE__', String(page)).replaceAll('__END__', '153').replace('__OCR__', ocr.replace(/</g, '&lt;'));
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
  }
  if (url.pathname === '/making/file.php') return route.fulfill({ status: 200, contentType: 'image/jpeg', body: pageImg });
  if (url.pathname === '/upload/book/file.php') {
    assert.equal(url.searchParams.get('type'), 'u');
    return route.fulfill({ status: 200, contentType: 'image/png', body: originalImg });
  }
  if (url.pathname === '/module/book/cropbox_upload_proc.php') {
    const body = route.request().postData() || '';
    uploads.push(body);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ result: 200, img_path: `/upload/crop/${uploads.length}.png` }) });
  }
  if (/^\/upload\/crop\/\d+\.png$/.test(url.pathname)) return route.fulfill({ status: 200, contentType: 'image/png', body: originalImg });
  if (url.pathname === '/module/book/table_of_content.php') {
    if (tocFail) return route.fulfill({ status: 500, body: '' });
    // 실제 목차 팝업처럼: 쪽 이동 링크 + 목차 이미지 한 장
    const p = Number(url.searchParams.get('page') || 1);
    tocPagesFetched.push(p);
    const body = `<html><body><div class="feed_wrap"><h1 class="title2">목차</h1><div class="page"><div class="num">
      <a href="javascript:;"><img src="/img/ic_page_before.png" alt="이전"></a><a class="on">1</a>
      <a href="/module/book/table_of_content.php?page=2&amp;book_idx=23584">2</a>
      <a href="javascript:;"><img src="/img/ic_page_next.png" alt="다음"></a></div></div>
      <div><img src="/common/file.php?toc=${p}" style="max-width:100%;"></div></div></body></html>`;
    return route.fulfill({ status: 200, contentType: 'text/html', body });
  }
  // 관리자 피드백: 마이페이지 봉사실적 표와 피드백 팝업 (실제 저장본)
  if (url.pathname === '/mypage/book.html') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: fs.readFileSync(path.join(here, 'fixtures/mypage_book.html')) });
  if (url.pathname === '/common/file.php') return route.fulfill({ status: 200, contentType: 'image/jpeg', body: pageImg });
  if (url.pathname === '/making/make_save_proc.php') {
    saves.push({ ...JSON.parse(route.request().postData()), at: Date.now() });
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"result":200}' });
  }
  return route.fulfill({ status: 404, body: '' });
});

let lastPage = NaN;
await context.route('https://api.anthropic.com/**', async (route) => {
  const req = route.request();
  // 설정 화면의 키 확인 (모델 목록, 비용 없음)
  if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"data":[]}' });
  const body = JSON.parse(req.postData());
  const headers = req.headers();
  const reply = (obj, usage = { input_tokens: 3000, output_tokens: 1500, cache_read_input_tokens: 5000 }) => route.fulfill({
    status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify({ model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }], usage }),
  });
  if (/차례\(목차\) 페이지 이미지/.test(body.system[0].text)) {
    tocCalls++;
    assert.equal(body.messages[0].content.filter((c) => c.type === 'image').length, 2, '목차 이미지 2장');
    return reply({ toc: '@@[06. 대지와 민중을 사랑한 국민시인 휘트먼 140\n@@{1. 풀잎 145', notes: '' }, { input_tokens: 4000, output_tokens: 500 });
  }
  const userText = body.messages.at(-1).content.at(-1).text;
  const isVerify = /2차 검수/.test(userText);
  const page = isVerify ? lastPage : Number((userText.match(/작업 쪽: (\d+)/) || [])[1]);
  lastPage = page;
  apiCalls.push({ page, call: isVerify ? 2 : 1, body, headers }); if (process.env.DEBUG) console.log(userText.slice(0, 1500));
  if (isVerify) {
    assert.ok(body.output_config.format.schema.properties.fixes, '2차 검증은 고칠 곳만 받는 형식');
    assert.equal(body.messages.length, 3, '2차 검증은 1차 대화에 이어서');
    assert.equal(body.messages[1].role, 'assistant');
    assert.equal(body.messages[2].content.filter((c) => c.type === 'image').length, 0, '이미지는 다시 붙이지 않음(캐시)');
    return reply(verifyFor(page), { input_tokens: 3000, output_tokens: 200 });
  }
  return reply(resultFor(page));
});
let [sw] = context.serviceWorkers();
if (!sw) sw = await context.waitForEvent('serviceworker');
const extId = new URL(sw.url()).host;

const editor = await context.newPage();
const errors = [];
editor.on('pageerror', (e) => errors.push('editor: ' + e.message));
await editor.goto('https://www.mypickebook.org/making/make_book.html?idx=23584');

const panel = await context.newPage();

// 교정하기: 이미 교정한 쪽이면 '다시 교정' 확인 창에 답하고, 교정이 시작될 때까지 기다림. 확인 창이 떴으면 true
let pacedSeen = false; // 수동 모드: 한 쪽을 교정한 뒤 쪽 넘김 간격 동안 교정하기가 막힘 (0.5.8)
let one = false; // true면 자동모드를 끄고 시작 (이 쪽만)
async function fix() {
  if (await panel.evaluate(() => document.querySelector('#btnAnalyze').classList.contains('paced'))) {
    pacedSeen = true;
    assert.equal(await panel.getAttribute('#btnAnalyze', 'aria-disabled'), 'true', '간격 동안은 못 누름');
    assert.match(await panel.textContent('#wait'), /^\d+s$/, '남은 초 표시');
    await panel.evaluate(() => window.__siloPaceReset());
  }
  if ((await panel.getAttribute('#btnAuto', 'aria-checked')) !== String(!one)) await panel.click('#btnAuto');
  await panel.click('#btnAnalyze');
  const which = await panel.waitForFunction(() => document.querySelector('#askDlg')?.open ? 'ask' : document.querySelector('#btnAnalyze').classList.contains('on') ? 'on' : null, null, { timeout: 20000 });
  if ((await which.jsonValue()) !== 'ask') return false;
  await panel.click('#askOk');
  await panel.waitForFunction(() => document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 20000 });
  return true;
}

panel.on('pageerror', (e) => errors.push('panel: ' + e.message));
// 계정 서버가 400/404로, OpenAI가 401로 답하는 건 정상(틀린 비밀번호, 아직 없는 비용 문서, 틀린 키)이라 브라우저가 찍는 오류 줄은 뺌
const cloudFails = new Set();
panel.on('response', (r) => { if (/googleapis\.com|api\.openai\.com/.test(r.url()) && r.status() >= 400) cloudFails.add(r.status()); });
panel.on('console', (m) => {
  if (m.type() !== 'error') return;
  const st = /status of (\d+)/.exec(m.text());
  if (st && cloudFails.has(Number(st[1]))) return;
  errors.push('panel console: ' + m.text());
});
await panel.goto(`chrome-extension://${extId}/sidepanel.html`);

panel.on('dialog', (d) => d.accept());

// 1. 로그인 전에는 로그인·회원가입 화면만 (처음에도 로그인부터: 다른 컴퓨터에서 만든 계정일 수 있음)
await panel.waitForFunction(() => document.body.classList.contains('auth-open'));
assert.ok(await panel.isVisible('#gateLogin'));
await panel.click('#toSignup'); await panel.waitForFunction(() => document.activeElement?.id === 'newDisplayName', null, { timeout: 3000 }).catch(() => {}); // 가입 화면은 0.05초 뒤 이름 칸으로 포커스를 옮김
assert.ok(await panel.isVisible('#gateSignup'));
assert.equal(await panel.getAttribute('#btnAuto', 'aria-checked'), 'true', '자동모드 기본 켜짐');
assert.equal(await panel.locator('#btnToggleEdit, #tgOcr').count(), 0, '수정하기·OCR과 다른 곳 없음 (0.5.24)');
assert.equal(await panel.getAttribute('.hd .brand', 'aria-label'), 'Silo');

// 2. 회원가입 · 로그아웃 · 다른 계정 · 다시 로그인
const KEY_A = 'sk-ant-api03-TESTKEY_abcdefghijklmnopqrstuvwxyz1234';
const KEY_B = 'sk-ant-api03-OTHERKEY_abcdefghijklmnopqrstuvwxyz9999';
async function signup(id, pw, key) {
  await panel.fill('#newDisplayName', '홍길동'); await panel.fill('#newName', id);
  await panel.fill('#newPw1', pw);
  await panel.fill('#newPw1b', pw);
  await panel.fill('#newKey', key);
  await panel.fill('#newCode', 'TESTCODE');
  await panel.click('#btnSignup');
  await panel.waitForFunction(() => !document.body.classList.contains('auth-open'));
}
await panel.fill('#newDisplayName', '홍길동'); await panel.fill('#newName', '교정A');
await panel.fill('#newPw1', '1234');
await panel.fill('#newPw1b', '9999');
await panel.fill('#newKey', KEY_A);
await panel.fill('#newCode', 'TESTCODE');
await panel.click('#btnSignup');
assert.match(await panel.textContent('#gateMsg'), /달라/);
await signup('교정A', '1234', KEY_A);
let all = await panel.evaluate(() => chrome.storage.local.get(null));
assert.equal(all.profiles.length, 1);
assert.ok(!JSON.stringify(all).includes('TESTKEY'), '키는 암호화해서만 저장');
assert.equal(all.activeProfileId, all.profiles[0].id);
assert.equal(all.lockState.unlocked, true);
const pidA = all.profiles[0].id;
await panel.click('#btnOpenSettings');
await panel.waitForFunction(() => document.body.classList.contains('settings-open'));
assert.equal(await panel.textContent('#meName'), '홍길동', '이름이 먼저 보임');
assert.match(await panel.textContent('#meSub'), /특별 계정/, '계정 칸에는 이름·등급만');
assert.equal(all.profiles[0].displayName, '홍길동', '가입할 때 넣은 이름');
await panel.waitForFunction(() => document.querySelector('#claudeKeyState').textContent === '유효');
assert.ok(!(await panel.textContent('#settings')).includes('sk-ant-a…'), '키 글자는 안 보임');
await panel.click('#btnLogout');
await panel.waitForFunction(() => document.body.classList.contains('auth-open') && !document.body.classList.contains('settings-open'));
assert.ok(await panel.isVisible('#gateLogin'), '계정이 있으면 로그인');
assert.equal(await panel.inputValue('#loginId'), '교정A', '마지막 아이디');
await panel.click('#toSignup'); await panel.waitForFunction(() => document.activeElement?.id === 'newDisplayName', null, { timeout: 3000 }).catch(() => {}); // 가입 화면은 0.05초 뒤 이름 칸으로 포커스를 옮김
await panel.fill('#newDisplayName', '홍길동'); await panel.fill('#newName', '교정a');
await panel.fill('#newPw1', '5678');
await panel.fill('#newPw1b', '5678');
await panel.fill('#newKey', KEY_B);
await panel.fill('#newCode', 'TESTCODE');
await panel.click('#btnSignup');
assert.match(await panel.textContent('#gateMsg'), /이미 있는/, '아이디는 대소문자 구분 없이 하나');
await signup('교정B', '5678', KEY_B);
all = await panel.evaluate(() => chrome.storage.local.get(null));
assert.equal(all.profiles.length, 2);
assert.ok(!JSON.stringify(all).includes('OTHERKEY'));
await panel.click('#btnOpenSettings');
assert.notEqual((await panel.evaluate(() => chrome.storage.local.get('activeProfileId'))).activeProfileId, pidA, '교정B로 바뀜');
await panel.click('#btnLogout');
await panel.waitForFunction(() => document.body.classList.contains('auth-open'));
await panel.fill('#loginId', '교정A');
await panel.fill('#loginPw', '0000');
await panel.click('#btnLogin');
await panel.waitForFunction(() => /맞지 않아요/.test(document.querySelector('#gateMsg').textContent));
await panel.fill('#loginPw', '1234');
await panel.press('#loginPw', 'Enter');
await panel.waitForFunction(() => !document.body.classList.contains('auth-open'));
const sess = await panel.evaluate(() => chrome.storage.session.get('unlock'));
assert.equal(sess.unlock.pid, pidA);
await panel.click('#btnOpenSettings');
await panel.waitForFunction(() => document.body.classList.contains('settings-open'));
assert.equal(await panel.locator('#btnClearBook').count(), 0, '이 책 기록 지우기 없음');
// 새 계정 기본값 (0.5.22). 이 테스트는 확대 확인을 보고, 자동 제출은 12번에서 직접 켜 보므로 여기서 바꿔 둠
await panel.click('.set-tab[data-tab="setCheck"]');
await panel.evaluate(() => document.querySelector('[data-fold="moreBox"][aria-expanded="false"]')?.click()); // 세부 설정 펼치기 (0.5.24)
assert.ok(!(await panel.isChecked('#zoom')), '새 계정은 확대 꺼짐');
for (const id of ['verify', 'verifyFull', 'autoVisuals', 'btnFeedback', 'monthlyLimit', 'limitBar']) assert.equal(await panel.locator(`#${id}`).count(), 0, `${id} 없앰`);
assert.ok(await panel.isChecked('#autoSubmit'), '새 계정은 끝나면 자동 제출 켜짐');
await panel.click('label:has(#autoSubmit)');
await panel.click('label:has(#zoom)');
assert.equal(await panel.inputValue('#ai1'), 'gemini-3-flash-preview', '새 계정 1순위 Gemini 3 Flash');
assert.equal(await panel.inputValue('#ai2'), 'claude-opus-5-6', '새 계정 2순위 Claude');
await panel.selectOption('#ai1', 'claude-opus-5-6'); // 이 테스트는 Claude 키로 교정하고 11번에서 Gemini 1순위를 다시 봄
await panel.selectOption('#ai2', 'gemini-3-flash-preview');
await panel.click('#btnCloseSettings');
// 자동모드를 끄면 이 쪽만 교정
one = true;

// 3. 151쪽 교정 (목차 팝업 실패 → 알림, 교정은 계속)
await fix();
assert.ok(await panel.isDisabled('#btnAuto'), '교정 중에는 스위치 못 바꿈');
assert.ok(await panel.evaluate(() => document.querySelector('#btnAnalyze').classList.contains('on')), '교정 중 네온');
await panel.waitForFunction(() => document.querySelector('#result').dataset.state === 'busy' && document.querySelector('#stepLine').textContent.length > 0);
const seen = new Set();
const watch = setInterval(async () => { try { seen.add(await panel.textContent('#stepLine')); } catch {} }, 60);
await panel.waitForSelector('#result[data-state="done"]', { timeout: 30000 });
clearInterval(watch);
console.log('단계 표시:', [...seen].join(' / '));
assert.ok([...seen].some((t) => t.startsWith('편집 화면 읽는 중')), '첫 단계');
assert.ok([...seen].some((t) => /다시 (대조|확인)하는 중/.test(t)), '2차 검증 단계');
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'));
assert.ok(await panel.isVisible('#tocAlert'), '목차 실패 알림');
assert.equal(tocCalls, 0);
const out = await panel.inputValue('#output');
console.log('--- 151쪽 결과 ---\n' + out);
assert.equal(apiCalls.length, 2, '1차 작성 + 2차 검증(고칠 곳만)');
const c1 = apiCalls[0];
assert.equal(c1.headers['x-api-key'], KEY_A, '로그인한 계정의 키 사용');
assert.equal(c1.body.model, 'claude-opus-5-6');
assert.equal(c1.body.output_config.effort, 'high');
assert.equal(c1.body.output_config.format.type, 'json_schema');
assert.equal(c1.body.fallbacks, 'default');
assert.equal(c1.headers['anthropic-dangerous-direct-browser-access'], 'true');
assert.equal(c1.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
assert.equal(c1.body.messages[0].content[0].type, 'image');
assert.match(c1.body.system[1].text, /미주는 '주석'으로/); // 제작 Tip: 책마다 같은 부분은 시스템 뒤에 따로 캐시
assert.ok(c1.body.system[1].cache_control);
assert.ok(!/production_tip/.test(c1.body.messages[0].content[1].text));
assert.match(c1.body.messages[0].content[1].text, /남풍의 밤이 여- 큰 별/); // OCR 텍스트
assert.match(c1.body.messages[0].content[1].text, /가로 800px, 세로 1200px/);
assert.ok(c1.body.messages[0].content[1].cache_control, '1차 질문 캐시');
assert.doesNotMatch(apiCalls[1].body.messages[2].content[0].text, /<ocr_vs_draft_differences>/, '한 번 더 확인은 없앰: OCR과 다른 곳은 다시 묻지 않음');
assert.match(apiCalls[1].body.messages[2].content[0].text, /목록의 곳/); // 작은 글씨·불확실한 곳만, 원본 전체를 다시 보지 않음
assert.match(apiCalls[1].body.messages[2].content[0].text, /uncertain_spots/, '불확실한 곳도 다시 확인');
assert.ok(out.includes('큰 별이여'), '2차 검증 수정 적용');
assert.ok(out.includes('밤이여―오라 “매력”과'), '줄표/따옴표 교정');
assert.ok(out.includes('옮김, 『19세기'), '겹낫표 앞 띄우기');
assert.ok(out.includes('〈자원봉사론〉'), '산괄호');
assert.ok(!/[<>]/.test(out));
assert.equal(await panel.inputValue('#pageNum'), '151');
// 확인할 것: 본문에 칠함(노랑), 위치 없는 것은 쪽 번호 옆 점(빨강)
assert.equal(await panel.textContent('#outputView mark'), '매력');
assert.equal(await panel.getAttribute('#outputView mark', 'class'), 'warn');
assert.match(await panel.getAttribute('#outputView mark', 'title'), /매력 글자가 흐려요/);
assert.ok(await panel.isVisible('#pageDot'));
assert.match(await panel.getAttribute('#pageDot', 'title'), /2차 검증 수정 못 함/);
// 이유는 툴팁 말고 화면에도: 표시 번호 + 결과 칸 아래 목록, 쪽 번호 옆 짧은 글자
assert.equal(await panel.textContent('#outputView sup.mk'), '1');
assert.ok(await panel.isVisible('#why'));
assert.match(await panel.textContent('#why'), /매력 글자가 흐려요/);
assert.match(await panel.textContent('#why'), /2차 검증 수정 못 함/);
assert.ok((await panel.textContent('#pageDotTxt')).length > 0);
assert.equal(await panel.locator('#flags').count(), 0, '확인할 것 칸 없음');
if (process.env.SHOTR) { await panel.setViewportSize({ width: 420, height: 800 }); await panel.screenshot({ path: process.env.SHOTR, fullPage: true }); }
// 목차: 누르면 펼쳐지고 다시 누르면 접힘
await panel.click('#tgToc');
assert.ok(await panel.isVisible('#tocPanel'));
await panel.click('#tgToc');
await panel.waitForFunction(() => document.querySelector('#tocPanel').classList.contains('hidden'));

// 4. 목차 다시 읽기 → 성공, 다시 교정하면 목차가 전달됨
tocFail = false;
await panel.click('#btnTocRetry');
await panel.waitForFunction(() => document.querySelector('#progress').textContent.includes('목차를 다시 읽었어요'), null, { timeout: 20000 });
assert.ok(!(await panel.isVisible('#tocAlert')));
assert.equal(tocCalls, 1);
assert.deepEqual(tocPagesFetched, [1, 2]);
await panel.click('#tgToc');
assert.match(await panel.inputValue('#tocText'), /@@\[06\./);
// 목차는 기기에서 계정과 상관없이 함께 씀: 이 계정의 책 기록에서 목차를 지워도(다른 계정처럼) 다시 읽지 않고 함께 쓰는 목차를 씀
{
  const k = `book:${pidA}:23584`;
  const st = await panel.evaluate((k) => chrome.storage.local.get([k, 'toc:23584']), k);
  assert.match(st['toc:23584']?.toc || '', /@@\{1\. 풀잎 145/, '기기 목차에 저장됨');
  await panel.evaluate(([k, b]) => chrome.storage.local.set({ [k]: b }), [k, { ...st[k], toc: null, tocNotes: '', tocVersion: 0 }]);
}
await fix();
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 30000 });
assert.match(apiCalls.at(-2).body.system[1].text, /@@\{1\. 풀잎 145/);
assert.equal(apiCalls.at(-1).body.system[1].text, apiCalls.at(-2).body.system[1].text, '2차 검증도 같은 책 블록(캐시)');
assert.equal(tocCalls, 1, '함께 쓰는 목차가 있어 목차를 다시 읽지 않음');

// 5. 복붙하기 (저장은 하지 않음): 흰 물이 차오름
await panel.click('#btnApply');
await panel.waitForSelector('#btnApply.full', { timeout: 20000 });
const ed1 = await editor.evaluate(() => CKEDITOR.instances.content.getData());
assert.ok(ed1.includes('<br>\n52<br>'), '줄마다 <br>');
assert.ok(ed1.includes('A &amp; B'));
assert.equal(saves.length, 0, '넣기만, 저장 안 함');
for (const id of ['btnApplySave', 'btnApplyNext', 'pageStatus', 'timeWarn', 'visualsBox']) assert.equal(await panel.locator('#' + id).count(), 0, id + ' 없음');

// 6. 자동 모드: 151 → 152 → 153(마지막, 그림 자동 넣기)까지 멈추지 않음
await panel.click('#btnOpenSettings');
await panel.click('.set-tab[data-tab="setCheck"]'); // 설정 → 검수 (AI · 작업 · 비용)
await panel.evaluate(() => document.querySelector('[data-fold="moreBox"][aria-expanded="false"]')?.click()); // 세부 설정 펼치기 (0.5.24)
assert.ok(!(await panel.isChecked('#pacing')), '기본으로 꺼짐 (0.5.19)');
await panel.click('label:has(#pacing)'); // 켜서 시험
assert.equal(await panel.inputValue('#paceMinSec'), '30');
assert.equal(await panel.inputValue('#paceMaxSec'), '55');
await panel.fill('#paceMinSec', '8');
await panel.fill('#paceMaxSec', '9');
await panel.press('#paceMaxSec', 'Tab'); // 칸을 벗어나면 바로 저장 (저장 버튼 없음)
await panel.waitForFunction(() => /저장했어요/.test(document.querySelector('#advancedMsg').textContent));
assert.match(await panel.textContent('#costToday'), /^\$0\.\d\d$/);
assert.match(await panel.textContent('#todayCost'), /Claude 2쪽, 쪽당 약/);
const costKeys = Object.keys(await panel.evaluate(() => chrome.storage.local.get(null))).filter((k) => k.startsWith('cost'));
assert.ok(costKeys.length === 3 && costKeys.every((k) => k.includes(`:${pidA}:`)), '비용은 계정별');
const bookKeys = Object.keys(await panel.evaluate(() => chrome.storage.local.get(null))).filter((k) => k.startsWith('book:'));
assert.ok(bookKeys.includes(`book:${pidA}:23584`) && bookKeys.every((k) => /^book:[A-Za-z0-9-]{2,40}:23584$/.test(k)), '책 기록도 계정별');
const bookA = (await panel.evaluate((k) => chrome.storage.local.get(k), `book:${pidA}:23584`))[`book:${pidA}:23584`];
const bookB = (await panel.evaluate((k) => chrome.storage.local.get(k), bookKeys.find((k) => !k.includes(pidA))))[bookKeys.find((k) => !k.includes(pidA))] || { pages: {} };
assert.ok(Object.keys(bookA.pages).length >= 1 && Object.keys(bookB.pages).length === 0, '다른 계정의 진행은 섞이지 않음');
await panel.click('#btnCloseSettings');
one = false; // 자동모드 켬
assert.equal(apiCalls.length, 4);
const autoStart = Date.now();
await fix();
assert.equal(await panel.textContent('#btnAnalyze'), '교정하기', '글자는 그대로');
await panel.waitForFunction(() => /^\d+s$/.test(document.querySelector('#wait').textContent) && !document.querySelector('#wait').hidden, null, { timeout: 30000 });
await panel.waitForFunction(() => document.querySelector('#progress').textContent.includes('마지막 쪽') || !document.querySelector('#error').classList.contains('hidden'), null, { timeout: 90000 });
console.log('자동 모드:', await panel.textContent('#progress'), await panel.textContent('#error'));
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'));
assert.ok(!(await panel.isDisabled('#btnAuto')));
assert.match(editor.url(), /book_page=153/);
const save151 = saves.find((s) => s.page === 151 && s.gubun === 'next');
assert.ok(save151.at - autoStart >= 2000, `쪽당 최소 2초 대기 (${save151.at - autoStart}ms)`);
assert.ok(saves.some((s) => s.page === 152 && s.gubun === 'next' && s.content.includes('@@{152쪽 제목')));
const call152 = apiCalls.find((c) => c.page === 152 && c.call === 1);
assert.match(call152.body.messages[0].content[1].text, /previous_page_ending/);
const call153 = apiCalls.find((c) => c.page === 153 && c.call === 1);
assert.match(call153.body.messages[0].content[1].text, /152쪽: @@\{152쪽 제목/);
assert.equal(tocCalls, 1, '목차는 책마다 한 번만');
// 153쪽: 그림을 원본에서 잘라 올리고 figure로 넣고 임시저장
assert.equal(uploads.length, 1);
assert.match(uploads[0], /name="crop_file"\r\n\r\ndata:image\/png;base64,/);
assert.match(uploads[0], /name="fnum"\r\n\r\n153/);
const s3 = saves.at(-1);
console.log('--- 153쪽 저장 데이터 ---\n' + s3.content);
assert.equal(s3.page, 153);
assert.equal(s3.gubun, 'temp');
assert.ok(s3.content.includes('<p>[그림] 꽃 그림(Flower)</p><p>@@i</p><figure class="image"><img src="/upload/crop/1.png" style="max-width:500px;"><figcaption>설명 첫 줄<br>설명 둘째 줄</figcaption></figure><p>[그림 끝]</p>'));
// 끝나면 긴 검수 버튼만 나타남 (창은 자동으로 열지 않음)
assert.ok(await panel.isVisible('#btnReview'));
assert.ok(!(await panel.evaluate(() => document.body.classList.contains('review-open'))));

// 7. 153쪽 다시 교정 → 그림이 본문 @@i 자리에 보이고, 눌러서 영역 고치기
one = true; // 이 쪽만
// 이미 교정한 쪽: 교정하기를 강조하지 않고, 누르면 비용이 또 든다고 한 번 물음. 취소하면 아무것도 안 함
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('white'), null, { timeout: 20000 });
const callsBeforeAsk = apiCalls.length;
await panel.click('#btnAnalyze');
await panel.waitForSelector('#askDlg[open]');
assert.match(await panel.textContent('#askTitle'), /153쪽은 이미 교정했어요/);
assert.match(await panel.textContent('#askBody'), /비용이 또/);
await panel.click('#askCancel');
await panel.waitForTimeout(300);
assert.equal(apiCalls.length, callsBeforeAsk, '취소하면 교정하지 않음');
assert.ok(!(await panel.evaluate(() => document.querySelector('#btnAnalyze').classList.contains('on'))));
assert.equal(await fix(), true, '다시 교정을 고르면 교정');
await panel.waitForSelector('#result[data-state="done"]', { timeout: 30000 });
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 30000 });
assert.equal(await panel.locator('#outputView .vthumb img').count(), 1, '본문 안 그림');
// 편집기에 이미 그림이 있어 그대로 다시 씀 (영역 고치기 없음) → 그림을 지우고 새로 자르는 경우를 보려고 편집기를 OCR로 되돌림
await editor.evaluate(() => { CKEDITOR.instances.content._data = '153쪽 OCR 본문'; });
await fix();
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on') && document.querySelector('#outputView .vthumb img'), null, { timeout: 30000 });
await panel.setViewportSize({ width: 420, height: 900 });
await panel.click('#outputView .vthumb');
await panel.waitForSelector('#cropModal:not(.hidden)');
await panel.waitForFunction(() => document.querySelector('#cropBox').getBoundingClientRect().width > 50);
await panel.locator('#cropBox .se').scrollIntoViewIfNeeded();
const hb = await panel.locator('#cropBox .se').boundingBox();
const before = await panel.evaluate(() => document.querySelector('#outputView .vthumb img').naturalWidth);
await panel.mouse.move(hb.x + 7, hb.y + 7);
await panel.mouse.down();
await panel.mouse.move(hb.x - 60, hb.y - 40, { steps: 5 });
await panel.mouse.up();
await panel.click('#btnCropApply');
await panel.waitForFunction((b) => document.querySelector('#outputView .vthumb img')?.naturalWidth && document.querySelector('#outputView .vthumb img').naturalWidth !== b, before);
await panel.waitForFunction(() => /임시저장했어요/.test(document.querySelector('#progress').textContent), null, { timeout: 20000 });
assert.equal(uploads.length, 2, '새로 자른 그림만, 붙여넣기를 따로 누르지 않아도 올림');

// 8. 검수: 아래에서 올라오는 창. 빨간 쪽 먼저, 줄을 누르면 그 쪽이 열림 → 확인함
await panel.click('#btnReview');
await panel.waitForFunction(() => document.body.classList.contains('review-open'));
await panel.waitForTimeout(500);
assert.ok(Math.abs((await panel.locator('#sheet').boundingBox()).y) < 2, '검수 창이 올라옴');
assert.equal(await panel.locator('#sheet #btnAnalyze, #sheet #btnAuto').count(), 0, '검수 창에는 교정하기·자동모드 없음');
await panel.waitForFunction(() => document.querySelectorAll('#reviewPages .rv-row').length > 0);
assert.equal(await panel.locator('#reviewPages .rv-row').first().locator('.rv-pg').textContent(), '151쪽');
assert.match(await panel.textContent('#reviewPages .rv-sum'), /1꼭 볼 쪽1참고/, '맨 위 요약: 남은 빨간 쪽 수 (미주만 있는 152쪽은 노랑)');
assert.ok(await panel.locator('#reviewPages .rv-row').first().locator('.rv-first').count() === 1, '첫 문제 한 줄');
assert.ok(await panel.evaluate(() => document.querySelector('#reviewPages .rv-row').classList.contains('t1')), '빨간 쪽');
assert.ok(!/확인이 필요|확인하세요/.test(await panel.textContent('#reviewPages')), '군더더기 문장 없음');
if (process.env.SHOTV) { await panel.setViewportSize({ width: 420, height: 800 }); await panel.screenshot({ path: process.env.SHOTV }); }
// 정렬: 확인한 쪽도 보기 → 문제 없는 쪽(3순위)까지
await panel.click('#btnSort');
await panel.waitForSelector('#sortMenu.open');
await panel.click('#btnShowAll');
await panel.waitForFunction(() => document.querySelectorAll('#reviewPages .rv-row').length === 3);
assert.deepEqual(await panel.$$eval('#reviewPages .rv-pg', (a) => a.map((x) => x.textContent)), ['151쪽', '152쪽', '153쪽']);
assert.deepEqual(await panel.$$eval('#reviewPages .rv-row', (a) => a.map((r) => r.className.match(/\bt\d\b/)[0])), ['t1', 't2', 't3'], '152쪽(미주만)은 노랑');
const book152 = (await panel.evaluate((k) => chrome.storage.local.get(k), `book:${pidA}:23584`))[`book:${pidA}:23584`].pages[152];
assert.deepEqual(book152.issues.map((x) => [x.cls, x.text]), [['warn', '[주석] 다음 쪽에 미주가 보이지 않음']], '모델이 단 주석 표시만 남고, 각주 잇기가 달던 "설명을 다음 쪽에서 찾지 못함"은 없음');
await panel.click('#sortMenu [data-order="desc"]');
await panel.waitForFunction(() => [...document.querySelectorAll('#reviewPages .rv-pg')].pop().textContent === '151쪽');
if (process.env.SHOTS) { await panel.screenshot({ path: process.env.SHOTS }); }
await panel.click('#sortMenu [data-order="asc"]');
await panel.click('#btnShowAll');
await panel.click('#btnSort');
const savesBefore = saves.length;
await panel.locator('#reviewPages .rv-row').first().locator('.rv-main').click();
await panel.waitForFunction(() => document.querySelector('#progress').textContent.includes('151쪽을 열었어요'), null, { timeout: 30000 });
assert.match(editor.url(), /book_page=151/);
assert.ok(await panel.isVisible('#btnReviewed'));
await panel.click('#btnReviewed');
await panel.waitForFunction(() => document.querySelector('#progress').textContent.includes('151쪽 확인함'), null, { timeout: 20000 });
assert.equal(saves.length, savesBefore, '고친 게 없으면 저장하지 않음');
await panel.waitForFunction(() => document.body.classList.contains('review-open'));
// 빨간 쪽을 다 보면 노란 쪽(152쪽, 미주)만 남음
await panel.waitForFunction(() => [...document.querySelectorAll('#reviewPages .rv-pg')].map((x) => x.textContent).join() === '152쪽');
assert.match(await panel.textContent('#reviewPages .rv-sum'), /0꼭 볼 쪽1참고/);
// 돌아가기 → 창이 내려감
await panel.click('#btnSheetBack');
await panel.waitForFunction(() => !document.body.classList.contains('review-open'));
await panel.waitForTimeout(500);

// 8-1. 사이트에서 쪽을 옮기면 패널도 그 쪽 교정 결과로 따라감
await editor.goto(editor.url().replace(/book_page=\d+/, 'book_page=152'));
await panel.waitForFunction(() => document.querySelector('#progress').textContent.includes('152쪽 교정 결과'), null, { timeout: 30000 });
assert.equal(await panel.getAttribute('#result', 'data-state'), 'done');
await editor.goto(editor.url().replace(/book_page=\d+/, 'book_page=151'));
await panel.waitForFunction(() => document.querySelector('#progress').textContent.includes('151쪽 교정 결과'), null, { timeout: 30000 });

// 8-2. 설정: 쪽 넘김 간격을 끄면 기다리는 시간 칸이 접힘, 줄표 설정 없음
await panel.click('#btnOpenSettings');
await panel.waitForFunction(() => document.body.classList.contains('settings-open'));
await panel.click('.set-tab[data-tab="setCheck"]');
await panel.evaluate(() => document.querySelector('[data-fold="moreBox"][aria-expanded="false"]')?.click()); // 세부 설정 펼치기 (0.5.24)
assert.equal(await panel.locator('#dashSpacing').count(), 0, '줄표 설정 없음');
await panel.waitForTimeout(500);
assert.ok(await panel.evaluate(() => document.querySelector('#paceBox').classList.contains('open')));
await panel.click('label:has(#pacing)');
assert.ok(!(await panel.evaluate(() => document.querySelector('#paceBox').classList.contains('open'))), '끄면 접힘');
await panel.click('label:has(#pacing)');
assert.ok(await panel.evaluate(() => document.querySelector('#paceBox').classList.contains('open')), '켜면 내려옴');
await panel.click('#btnCloseSettings');
assert.equal(await panel.textContent('#btnApply'), '붙여넣기성공');

// 9. 자동모드로 시작한 뒤 교정하기를 한 번 더 누르면: 어두워지고, 하던 쪽만 끝내고 멈춤 (다음 쪽으로 안 감)
one = false;
const nextSaves = saves.filter((s) => s.gubun === 'next').length;
const callsBefore = apiCalls.length;
await fix();
await panel.waitForFunction(() => document.querySelector('#result').dataset.state === 'busy');
await panel.click('#btnAnalyze');
assert.ok(await panel.evaluate(() => document.querySelector('#btnAnalyze').classList.contains('stopping')), '멈추기 요청: 어둡게');
await panel.click('#btnAnalyze'); // 어두운 동안엔 더 눌러도 그대로
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 30000 });
assert.equal(await panel.getAttribute('#result', 'data-state'), 'done', '하던 쪽 결과는 보여 줌');
assert.equal(saves.filter((s) => s.gubun === 'next').length, nextSaves, '다음 쪽으로 넘어가지 않음');
assert.ok(apiCalls.length > callsBefore && apiCalls.length <= callsBefore + 2, '한 쪽만 교정');
assert.ok(!(await panel.evaluate(() => document.querySelector('#btnAnalyze').classList.contains('stopping'))));

// 10. 설정은 아래에서 올라와 가운데에 섬 (0.5.8)
await panel.click('#btnOpenSettings');
await panel.waitForTimeout(500);
const sb = await panel.locator('#settings .set-dlg').boundingBox();
const vw = await panel.evaluate(() => innerWidth);
assert.ok(Math.abs(sb.x + sb.width / 2 - vw / 2) < 2, '설정 창이 가운데');
assert.equal(await panel.getAttribute('.set-tab[data-tab="setAcct"]', 'aria-pressed'), 'true', '열면 계정부터');
await panel.click('.set-tab[data-tab="setCheck"]');
await panel.evaluate(() => document.querySelector('[data-fold="moreBox"][aria-expanded="false"]')?.click()); // 세부 설정 펼치기 (0.5.24)
// ⓘ 설명: 누르면 말풍선이 뜨고 스위치는 그대로, 다시 누르거나 Esc면 닫힘 (설정 창은 그대로)
{
  const before = await panel.isChecked('#autoSubmit');
  await panel.click('label:has(#autoSubmit) .info');
  assert.match(await panel.textContent('#tip'), /8분쯤/);
  assert.ok(await panel.isVisible('#tip'));
  assert.equal(await panel.isChecked('#autoSubmit'), before, 'ⓘ를 눌러도 스위치는 안 바뀜');
  await panel.keyboard.press('Escape');
  assert.ok(await panel.isHidden('#tip'));
  assert.ok(await panel.evaluate(() => document.body.classList.contains('settings-open')), 'Esc는 말풍선만 닫음');
}
// 모델 고르기: 운영체제 목록 대신 앱 모양 목록. Esc는 목록만 닫고, 고르면 저장됨
{
  const before = await panel.inputValue('#ai1');
  await panel.click('#ai1Btn');
  await panel.waitForSelector('.menu.open');
  assert.equal(await panel.locator('.menu-row').count(), await panel.locator('#ai1 option').count());
  assert.equal(await panel.getAttribute('.menu-row[aria-selected="true"]', 'data-value'), before);
  await panel.keyboard.press('Escape');
  await panel.waitForSelector('.menu', { state: 'detached' });
  assert.ok(await panel.evaluate(() => document.body.classList.contains('settings-open')), 'Esc는 목록만 닫음');
  assert.equal(await panel.evaluate(() => document.activeElement.id), 'ai1Btn', '버튼으로 돌아옴');
  await panel.click('#ai1Btn');
  await panel.click('.menu-row[data-value="claude-sonnet-5-6"]');
  await panel.waitForFunction(() => /1순위 AI를 바꿨어요/.test(document.querySelector('#settingsMsg').textContent));
  assert.equal(await panel.inputValue('#ai1'), 'claude-sonnet-5-6');
  // 움직임이 끝나면 새 이름만 남음. 옛 이름이 남으면 설정을 다시 열 때마다 바뀌는 움직임이 또 나옴
  await panel.waitForFunction(() => document.querySelector('#ai1Btn .pick-t').innerHTML === 'Claude Sonnet 5.6');
  await panel.evaluate(() => {
    window.pickMoves = 0;
    document.addEventListener('animationstart', (e) => { if (/^pick/.test(e.animationName)) window.pickMoves++; });
  });
  await panel.click('#btnCloseSettings');
  await panel.click('#btnOpenSettings');
  await panel.click('.set-tab[data-tab="setCheck"]');
  await panel.waitForTimeout(300);
  assert.equal(await panel.textContent('#ai1Btn .pick-t'), 'Claude Sonnet 5.6');
  assert.equal(await panel.evaluate(() => window.pickMoves), 0, '설정을 다시 열어도 움직이지 않음');
  // 바깥을 누르면 목록만 닫힘
  await panel.click('#ai1Btn');
  await panel.waitForSelector('.menu.open');
  await panel.mouse.click(3, 3);
  await panel.waitForSelector('.menu', { state: 'detached' });
  assert.ok(await panel.evaluate(() => document.body.classList.contains('settings-open')), '설정 창은 그대로');
  // 키보드로 처음 것으로 되돌림
  await panel.focus('#ai1Btn');
  await panel.keyboard.press('ArrowDown');
  await panel.waitForSelector('.menu.open');
  await panel.keyboard.press('Home');
  await panel.keyboard.press('Enter');
  await panel.waitForFunction((v) => document.querySelector('#ai1').value === v, before);
}
await panel.click('#btnCloseSettings');

// 11. 먼저 쓸 AI = Gemini: 하루 한도(429)에 걸리면 그 쪽을 Claude로 처음부터 다시, 다음 쪽부터는 바로 Claude
one = true; // 이 쪽만
const GKEY = 'AIzaSyTESTGEMINIKEY_abcdefghijklmnop123';
const geminiCalls = [];
await context.route(/generativelanguage\.googleapis\.com/, (route) => {
  geminiCalls.push({ url: route.request().url(), key: route.request().headers()['x-goog-api-key'] });
  return route.fulfill({ status: 429, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify({ error: { code: 429, message: 'You exceeded your current quota, please check your plan and billing details.', status: 'RESOURCE_EXHAUSTED',
      details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] },
        { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '3600s' }] } }) });
});
await panel.click('#btnOpenSettings');
await panel.waitForFunction(() => document.body.classList.contains('settings-open'));
await panel.click('.set-tab[data-tab="setCheck"]');
assert.match(await panel.textContent('#ai2'), /Gemini 3 Flash · 무료/, 'Gemini 3 Flash는 무료로 표시');
assert.equal(await panel.inputValue('#ai1'), 'claude-opus-5-6', '앞에서 Claude를 1순위로 바꿈');
assert.equal(await panel.inputValue('#ai2'), 'gemini-3-flash-preview', '2순위 Gemini 기본은 무료 키로 되는 3 Flash');
await panel.selectOption('#ai1', 'gemini-3-flash-preview');
await panel.waitForFunction(() => /Gemini 키가 없어요/.test(document.querySelector('#settingsMsg').textContent));
assert.equal(await panel.inputValue('#ai2'), 'claude-opus-5-6', '1순위를 Gemini로 바꾸면 2순위는 Claude');
let st11 = await panel.evaluate(() => chrome.storage.local.get('settings'));
assert.equal(st11.settings.priority, 'gemini');
assert.equal(st11.settings.model, 'gemini-3-flash-preview', '비용 표시는 먼저 쓸 AI 모델로');
await panel.evaluate(async (g) => { const { unlock } = await chrome.storage.session.get('unlock'); await chrome.storage.session.set({ unlock: { ...unlock, gkey: g } }); }, GKEY);
await panel.waitForTimeout(300);
await panel.click('#btnCloseSettings');
const claudeBefore = apiCalls.length;
await fix();
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 30000 });
assert.equal(await panel.textContent('#error'), '', '한도는 오류로 멈추지 않음');
assert.equal(geminiCalls.length, 1, 'Gemini 하루 한도는 다시 시도하지 않고 바로 넘김');
assert.match(geminiCalls[0].url, /gemini-3-flash-preview:generateContent/);
assert.equal(geminiCalls[0].key, GKEY);
assert.ok(apiCalls.length > claudeBefore, 'Claude로 다시 교정');
assert.equal(apiCalls[claudeBefore].call, 1, 'Claude는 1차 작성부터 처음부터');
assert.equal(apiCalls[claudeBefore].headers['x-api-key'], KEY_A);
assert.match(await panel.textContent('#notes'), /Gemini 한도에 걸려서 이 쪽은 Claude Opus 5\.6로 처음부터 다시 교정했어요/);
// 같은 창에서 다음 교정: Gemini는 한도가 풀릴 때까지 건너뜀
const claudeBefore2 = apiCalls.length;
await fix();
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 30000 });
assert.equal(geminiCalls.length, 1, '쉬는 동안 Gemini를 부르지 않음');
assert.ok(apiCalls.length > claudeBefore2);
assert.match(await panel.textContent('#notes'), /Gemini가 한도에 걸려 쉬는 중이라/);

// 11-2. GPT: 설정에서 키를 넣고 1순위로 고르면 GPT로 교정, 비용은 따로
const OKEY = 'sk-proj-TESTGPTKEY_abcdefghijklmnop123';
const gptCalls = [];
await context.route('https://api.openai.com/**', (route) => {
  const req = route.request();
  const headers = { 'access-control-allow-origin': '*' };
  if (req.headers().authorization !== `Bearer ${OKEY}`) return route.fulfill({ status: 401, contentType: 'application/json', headers, body: JSON.stringify({ error: { message: 'Incorrect API key provided' } }) });
  if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', headers, body: '{"data":[]}' });
  const body = JSON.parse(req.postData());
  gptCalls.push(body);
  const text = body.input.at(-1).content.at(-1).text;
  const out = /2차 검수/.test(text) ? verifyFor(lastPage) : resultFor(lastPage = Number((text.match(/작업 쪽: (\d+)/) || [])[1]));
  return route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify({ status: 'completed', model: body.model,
    output: [{ type: 'reasoning', encrypted_content: 'LOCKED', summary: [] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(out) }] }],
    usage: { input_tokens: 10000, output_tokens: 3000 } }) });
});
await panel.click('#btnOpenSettings');
await panel.waitForFunction(() => document.body.classList.contains('settings-open'));
await panel.click('.set-tab[data-tab="setCheck"]');
assert.equal(await panel.textContent('#gptKeyState'), '없음');
await panel.click('.fold[data-fold="oKeyBox"]');
await panel.fill('#newOKey', 'sk-proj-WRONGWRONGWRONGWRONG'); await panel.fill('#oKeyPw', '1234');
await panel.click('#btnSaveOKey');
await panel.waitForFunction(() => /받지 않아요/.test(document.querySelector('#settingsMsg').textContent));
await panel.fill('#newOKey', OKEY);
await panel.click('#btnSaveOKey');
await panel.waitForFunction(() => document.querySelector('#gptKeyState').textContent === '유효');
await panel.selectOption('#ai1', 'gpt-6.2-sol');
await panel.waitForFunction(() => /1순위 AI를 바꿨어요/.test(document.querySelector('#settingsMsg').textContent));
assert.equal(await panel.inputValue('#ai2'), 'claude-opus-5-6', '2순위는 그대로');
assert.ok(!(await panel.textContent('#ai2')).includes('GPT'), '2순위에는 다른 회사 AI만');
await panel.click('#btnCloseSettings');
const claudeBefore3 = apiCalls.length;
await fix();
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 30000 });
assert.equal(await panel.textContent('#error'), '');
assert.ok(gptCalls.length >= 1 && gptCalls.every((c) => c.model === 'gpt-6.2-sol'), 'GPT로 교정');
assert.equal(apiCalls.length, claudeBefore3, 'Claude는 부르지 않음');
const gptUsd = gptCalls.length * 0.05; // 입력 1만×$2 + 출력 3천×$10
await panel.waitForFunction((t) => document.querySelector('#monthSplit').textContent.endsWith(t), `GPT $${gptUsd.toFixed(2)}`);
assert.match(await panel.textContent('#todayCost'), /GPT 1쪽, 쪽당/);
await panel.click('#btnOpenSettings');
await panel.waitForFunction(() => document.body.classList.contains('settings-open'));
await panel.click('.set-tab[data-tab="setCheck"]');
await panel.waitForTimeout(600);
if (process.env.SHOT_GPT) await panel.screenshot({ path: process.env.SHOT_GPT });
await panel.selectOption('#ai1', 'claude-opus-5-6');
assert.equal(await panel.inputValue('#ai2'), 'gpt-6.2-sol', '2순위였던 Claude를 1순위로 올리면 자리를 바꿈');
await panel.click('#btnCloseSettings');
await panel.waitForTimeout(300);

// 12. 끝나면 자동 제출 (설정, 이 기기만): 마지막 쪽까지 간 뒤 검수할 쪽이 남아 있어도 간격을 기다렸다 제출 (AI 검수는 따로 안 함)
assert.ok(!saves.some((s) => s.gubun === 'complete'), '설정을 켜기 전에는 제출하지 않음');
await panel.click('#btnOpenSettings');
await panel.waitForFunction(() => document.body.classList.contains('settings-open'));
await panel.click('.set-tab[data-tab="setCheck"]');
assert.equal(await panel.isChecked('#autoSubmit'), false, '앞에서 끔');
await panel.click('label:has(#autoSubmit)');
await panel.waitForFunction(() => document.querySelector('#askDlg')?.open);
assert.match(await panel.textContent('#askBody'), /되돌릴 수 없어요/);
await panel.click('#askOk');
await panel.waitForFunction(async () => Object.entries(await chrome.storage.local.get(null)).some(([k, v]) => k.startsWith('autoSubmit:') && v === true));
await panel.click('#btnCloseSettings');
one = false; // 끝까지
await panel.evaluate(() => { window.__siloSubmitWaitSec = 3; }); // 진짜는 8분 ±1분: 테스트에서는 3초
await editor.goto('https://www.mypickebook.org/making/make_book.html?idx=23584&book_page=153');
await panel.waitForTimeout(800);
const callsSubmit = apiCalls.length;
await fix();
await panel.waitForFunction(() => /분쯤 뒤 제출해요/.test(document.querySelector('#progress').textContent) || !document.querySelector('#error').classList.contains('hidden'), null, { timeout: 90000 });
assert.ok(!saves.some((s) => s.gubun === 'complete'), '간격을 기다리는 동안은 아직 제출 안 함');
await panel.waitForFunction(() => /제출했어요|제출하지/.test(document.querySelector('#progress').textContent) || !document.querySelector('#error').classList.contains('hidden'), null, { timeout: 90000 });
console.log('자동 제출:', await panel.textContent('#progress'), await panel.textContent('#error'));
assert.match(await panel.textContent('#progress'), /마지막 쪽\(153쪽\)까지 저장했어요\..* 제출했어요/);
assert.equal(saves.filter((s) => s.gubun === 'complete').length, 1, '제출 한 번');
assert.ok(apiCalls.length - callsSubmit <= 2, '제출 전에 AI를 따로 부르지 않음 (153쪽 교정만)');
await panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 30000 });

// 13. 글자마다 띄어 쓴 답 (2026-12-29 재제작): 한 번이면 다시 받아 넣고, 계속이면 다른 AI까지 해 보고 넣지도 제출하지도 않음
const completes = () => saves.filter((s) => s.gubun === 'complete').length;
const open153 = async () => { await editor.goto('https://www.mypickebook.org/making/make_book.html?idx=23584&book_page=153'); await panel.waitForTimeout(800); };
const idle = () => panel.waitForFunction(() => !document.querySelector('#btnAnalyze').classList.contains('on'), null, { timeout: 90000 });
await open153();
spreadLeft = 1;
let n13 = apiCalls.length;
await fix();
await idle();
assert.equal(await panel.textContent('#error'), '');
assert.match(apiCalls[n13 + 1].body.messages[0].content.at(-1).text, /띄어쓰기가 깨져 있어 버렸습니다/, '같은 쪽을 새로 물음');
assert.match(JSON.stringify(saves.at(-2)), /본문 153/, '다시 받은 글을 저장');
assert.equal(completes(), 2, '고쳐졌으면 제출');
await open153();
spreadLeft = 99;
n13 = apiCalls.length;
const gpt13 = gptCalls.length;
const saves13 = saves.length;
await fix();
await idle();
assert.match(await panel.textContent('#error'), /띄어쓰기가 깨진 글을 줘서 이 쪽을 넣지 않았어요/);
assert.equal(apiCalls.length - n13, 2, 'Claude 두 번');
assert.equal(gptCalls.length - gpt13, 2, '2순위 GPT도 두 번');
assert.equal(saves.length, saves13, '저장도 제출도 안 함');
// 예전 버전으로 넣은 깨진 쪽이 남아 있으면 자동 제출하지 않음
spreadLeft = 0;
await panel.evaluate(async (bad) => {
  const all = await chrome.storage.local.get(null);
  const k = Object.keys(all).find((x) => x.startsWith('book:') && all[x].pages?.[153]);
  all[k].pages[152] = { ...all[k].pages[152], text: bad };
  await chrome.storage.local.set({ [k]: all[k] });
}, LONG.replace(/([가-힣])(?=[가-힣])/g, '$1 '));
await fix();
await idle();
assert.match(await panel.textContent('#progress'), /띄어쓰기가 깨진 쪽이 있어 제출하지 않았어요: 152쪽/);
assert.equal(completes(), 2);

if (process.env.SHOT) { await panel.screenshot({ path: process.env.SHOT, fullPage: true }); }
assert.deepEqual(errors, []);
assert.ok(pacedSeen, "수동 모드 쪽 넘김 간격 동안 교정하기 막힘을 봄");
console.log(`\n통과: API 호출 ${apiCalls.length}회, 저장 ${saves.length}회, 그림 올리기 ${uploads.length}회`);
await context.close();
