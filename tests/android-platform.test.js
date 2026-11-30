// 태블릿 플랫폼 창구(android/.../res/raw/silo_platform.js)를 가짜 안드로이드 다리(SiloNative)로 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../android/app/src/main/res/raw/silo_platform.js', import.meta.url), 'utf8');

/**
 * 사이트 탭(웹뷰) 흉내. 쪽(문서)마다 새 전역을 만들고, evaluateJavascript 처럼 스크립트를 돌려 그 값을 JSON 글자로 답한다.
 * 진짜 웹뷰(2026년부터)는 쪽을 넘기는 동안 보낸 실행의 답(콜백)을 말없이 버린다: swapping 동안은 실행도 답도 없음.
 * loseNext: 다음 실행 몇 번은 돌기는 하지만 답이 버려짐.
 */
function fakeSite() {
  const site = { doc: null, swapping: false, loseNext: 0, sent: 0, dropped: 0 };
  site.open = () => {
    const pagehide = [];
    const g = {
      JSON, Promise, Error, String,
      setTimeout: (f, ms) => setTimeout(f, ms),
      addEventListener: (type, f) => { if (type === 'pagehide') pagehide.push(f); },
      ran: 0,
      // 다음 쪽으로: 옛 문서 pagehide → swapMs 동안 넘어가는 중 → 새 문서
      navigate(swapMs) {
        for (const f of pagehide) f();
        site.swapping = true;
        setTimeout(() => { site.swapping = false; site.open(); }, swapMs);
      },
    };
    g.window = g;
    site.doc = vm.createContext(g);
  };
  site.eval = (script, callback) => {
    site.sent++;
    if (site.swapping) { site.dropped++; return; }
    let v = null;
    try { v = vm.runInContext(script, site.doc); } catch { /* 웹뷰는 오류면 null */ }
    if (site.loseNext > 0) { site.loseNext--; site.dropped++; return; }
    const raw = JSON.stringify(v === undefined ? null : v);
    setTimeout(() => callback(raw), 1);
  };
  site.open();
  return site;
}

function load({ path = '/assets/sidepanel.html', androidAnswers = true } = {}) {
  const calls = [];
  const layouts = [];
  const store = { local: {}, session: {} };
  const site = fakeSite();
  const panelPage = path.endsWith('/sidepanel.html');
  const win = {
    location: { origin: 'https://appassets.androidplatform.net', pathname: path },
    localStorage: { getItem: () => null, removeItem() {} },
    matchMedia: () => ({ matches: false }),
    addEventListener() {},
    // 패널은 시작 모션 타이머(4초)가 시험을 붙잡지 않게 가짜 타이머, 다른 페이지는 진짜 타이머
    setTimeout: panelPage ? () => 0 : (f, ms) => setTimeout(f, ms),
    clearTimeout: panelPage ? () => {} : (t) => clearTimeout(t),
    document: { getElementById: () => ({ getBoundingClientRect: () => ({ left: 10, top: 5, width: 40, height: 20 }) }) },
  };
  win.window = win;
  // 안드로이드 쪽 흉내: 저장은 바로 답하고, 바뀌면 storage 알림
  win.SiloNative = {
    call(id, method, argsJson) {
      const a = JSON.parse(argsJson);
      calls.push({ method, a });
      const ok = (v) => queueMicrotask(() => win.__siloNative.resolve(id, true, v));
      if (method === 'storage.get') {
        const s = store[a[0]];
        ok(a[1] === null ? { ...s } : Object.fromEntries([].concat(a[1]).filter((k) => k in s).map((k) => [k, s[k]])));
      } else if (method === 'storage.set') {
        const changes = {};
        for (const [k, v] of Object.entries(a[1])) { changes[k] = { oldValue: store[a[0]][k], newValue: v }; store[a[0]][k] = v; }
        ok(null);
        queueMicrotask(() => win.__siloNative.emit('storage', changes, a[0]));
      } else if (method === 'site.eval') {
        // MainActivity.evalInSite 와 같게: delayMs 뒤에 한 번 실행, waitMs 안에 답이 없으면 {lost: true}, 늦은 답은 버림
        if (!androidAnswers) return;
        const [tabId, script, delayMs, waitMs] = a;
        setTimeout(() => {
          if (tabId !== 3) return win.__siloNative.resolve(id, false, `No tab with id: ${tabId}.`);
          let answered = false;
          const answer = (v) => { if (!answered) { answered = true; win.__siloNative.resolve(id, true, v); } };
          site.eval(script, (raw) => answer({ v: JSON.parse(raw) }));
          setTimeout(() => answer({ lost: true }), waitMs);
        }, delayMs);
      } else if (method === 'runtime.send') {
        ok({ echoed: a[0] });
      } else if (method === 'tabs.create') {
        queueMicrotask(() => win.__siloNative.resolve(id, false, '다음 버전'));
      } else ok([]);
    },
    responses: [],
    respond(reqId, json) { this.responses.push([reqId, JSON.parse(json)]); },
    firstLoad: () => true,
    dockShift: () => JSON.stringify({ dx: 800, dy: 48 }),
    layoutMode: (j) => layouts.push(JSON.parse(j)),
  };
  vm.runInNewContext(src, win);
  return { win, calls, layouts, site, p: win.siloPlatform };
}

/** 편집 화면 함수 실행 시험용: 기다리는 시간을 줄인 창구 (진짜는 0.1초마다 읽고, 2초 안에 답이 없으면 다시 물음) */
function loadExec(opts) {
  const t = load({ path: '/assets/practice/practice.html', ...opts });
  Object.assign(t.win.siloTablet.exec, { pollMs: 5, lostMs: 40, limitMs: 1500, spareMs: 20 });
  t.run = (func, args = [], tabId = 3) => t.p.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args });
  t.evals = () => t.calls.filter((c) => c.method === 'site.eval').length;
  return t;
}

test('저장: set → get, 바뀌면 storage 알림 (local/session 구분)', async () => {
  const { p } = load();
  const seen = [];
  p.storage.onChanged.addListener((c, area) => seen.push([Object.keys(c), area]));
  let localOnly = 0;
  p.storage.local.onChanged.addListener(() => localOnly++);
  await p.storage.local.set({ a: 1 });
  await p.storage.session.set({ b: 2 });
  assert.equal(JSON.stringify(await p.storage.local.get('a')), '{"a":1}');
  assert.equal(JSON.stringify(await p.storage.session.get(null)), '{"b":2}');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(seen, [[['a'], 'local'], [['b'], 'session']]);
  assert.equal(localOnly, 1);
});

test('편집 화면에서 함수 실행: 함수를 소스 글자로 넘기고 [{result}] 모양으로 받음, 페이지에 남긴 것은 지움', async () => {
  const { run, calls, site } = loadExec();
  function pageRead(x) { window.ran++; return { page: x, title: '책' }; }
  const r = await run(pageRead, [7]);
  assert.equal(JSON.stringify(r), JSON.stringify([{ result: { page: 7, title: '책' }, frameId: 0 }]));
  assert.equal(calls[0].a[0], 3, '그 탭에서');
  assert.equal(site.doc.ran, 1);
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(JSON.stringify([site.doc.__siloRes, site.doc.__siloWait]), '[{},{}]', '적어 둔 결과와 표시를 지움');
  function nothing() {}
  assert.equal((await run(nothing))[0].result, null, '돌려준 값이 없으면 null');
});

test('기다려야 하는 함수(Promise)는 결과를 페이지에 적어 두고 읽어 옴', async () => {
  const { run, site } = loadExec();
  function pageApply(text) { window.ran++; return new Promise((res) => setTimeout(() => res({ ok: true, data: text + '!' }), 30)); }
  const r = await run(pageApply, ['넣기']);
  assert.equal(JSON.stringify(r[0].result), '{"ok":true,"data":"넣기!"}');
  assert.equal(site.doc.ran, 1);
});

test('함수의 오류는 오류로 (바로 난 오류, Promise 오류, 없는 탭)', async () => {
  const { run } = loadExec();
  function boom() { throw new Error('편집기 없음'); }
  function later() { return Promise.reject(new Error('저장 실패')); }
  await assert.rejects(run(boom), /편집기 없음/);
  await assert.rejects(run(later), /저장 실패/);
  await assert.rejects(run(boom, [], 9), /No tab with id: 9/);
});

test('답을 잃어버려도 다시 물어 결과를 받음, 함수는 한 번만 실행', async () => {
  const { run, site } = loadExec();
  site.loseNext = 3; // 실행의 답, 그 뒤 읽기의 답 두 번이 버려짐
  function pageRead() { window.ran++; return { ok: 1 }; }
  const r = await run(pageRead);
  assert.equal(JSON.stringify(r[0].result), '{"ok":1}');
  assert.equal(site.doc.ran, 1, '다시 실행하지 않음 (결과는 페이지에 남아 있음)');
  assert.equal(site.dropped, 3);
});

test('쪽이 넘어가는 순간 답이 버려져도 멈추지 않음: "쪽이 넘어감" 오류로 끝 (저장하고 다음 쪽)', async () => {
  // 0.4.11까지: 여기서 버려진 답 하나 때문에 확인이 끊겨 "편집기에 넣는 중"에서 영영 멈춤
  const { run, site } = loadExec();
  function pageSave() {
    window.ran++;
    return new Promise((res) => {
      window.addEventListener('pagehide', () => res({ ok: true, navigating: true }));
      setTimeout(() => window.navigate(120), 30); // 사이트의 saveGo: 저장하고 다음 쪽으로
    });
  }
  const started = Date.now();
  await assert.rejects(run(pageSave), /편집 화면이 다른 쪽으로 넘어갔어요/);
  assert.ok(site.dropped >= 1, `넘어가는 동안 답이 버려짐 (${site.dropped}번)`);
  assert.ok(Date.now() - started < 1000, '곧바로 끝남');
  assert.equal(site.doc.ran, 0, '새 쪽');
});

test('안드로이드 쪽 답이 아예 오지 않아도 정해진 시간 안에 오류로 끝남', async () => {
  const { run, win, evals } = loadExec({ androidAnswers: false });
  win.siloTablet.exec.limitMs = 200;
  function pageRead() { return 1; }
  const started = Date.now();
  await assert.rejects(run(pageRead), /편집 화면에서 답이 없어요/);
  const took = Date.now() - started;
  assert.ok(took >= 200 && took < 1500, `${took}ms`);
  assert.ok(evals() >= 3, '다시 물어봄');
});

test('실패는 오류로, 콜백 방식도 됨, 앱 파일 주소', async () => {
  const { p } = load();
  await assert.rejects(p.tabs.create({ url: 'x' }), /다음 버전/); // (가짜 쪽이 거절하면 오류로 받음)
  const got = await new Promise((res) => p.tabs.query({}, res));
  assert.deepEqual(got, []);
  assert.equal(p.runtime.getURL('practice/practice.html'), 'https://appassets.androidplatform.net/assets/practice/practice.html');
});

test('시작 모션: 처음부터 패널 전체, 모션이 끝나는 자리는 오른쪽 패널 기준으로 옮김', () => {
  const { win, layouts } = load();
  assert.equal(JSON.stringify(layouts[0]), JSON.stringify({ review: false, auth: false, splash: true }));
  assert.equal(JSON.stringify(win.__siloDockRect()), JSON.stringify({ left: 810, top: 53, width: 40, height: 20 }));
});

test('app/lib/platform.js 가 요구하는 기능을 모두 갖춤', async () => {
  const { p } = load();
  const req = fs.readFileSync(new URL('../app/lib/platform.js', import.meta.url), 'utf8').match(/const REQUIRED = \[([\s\S]*?)\];/)[1]
    .match(/'([^']+)'/g).map((s) => s.slice(1, -1));
  const missing = req.filter((k) => typeof k.split('.').reduce((o, x) => o?.[x], p) !== 'function');
  assert.deepEqual(missing, []);
});

test('패널 ↔ 테스트 화면 메시지: 보내기는 안드로이드로, 받으면 한 번만 답함', async () => {
  const { win, p } = load();
  assert.equal(JSON.stringify(await p.runtime.sendMessage({ practiceCall: true, fn: 'pageRead' })), '{"echoed":{"practiceCall":true,"fn":"pageRead"}}');
  // 받는 쪽: 비동기로 답하는 리스너
  p.runtime.onMessage.addListener((msg, sender, sendResponse) => { setTimeout(() => { sendResponse({ ok: true, got: msg.fn }); sendResponse('두 번째는 무시'); }, 0); return true; });
  win.__siloNative.emit('message', { fn: 'pageApply' }, { id: 'silo' }, 'm1');
  await new Promise((r) => setTimeout(r, 5));
  // 아무도 받지 않는 페이지는 곧바로 빈 답
  const other = load();
  other.win.__siloNative.emit('message', { fn: 'x' }, { id: 'silo' }, 'm2');
  assert.equal(JSON.stringify(win.SiloNative.responses), JSON.stringify([['m1', { ok: true, got: 'pageApply' }]]));
  assert.equal(JSON.stringify(other.win.SiloNative.responses), JSON.stringify([['m2', null]]));
});

test('테스트 화면에서는 화면 배치를 보내지 않음 (패널만)', () => {
  const win = { location: { origin: 'https://appassets.androidplatform.net', pathname: '/assets/practice/practice.html' },
    localStorage: { getItem: () => null, removeItem() {} }, matchMedia: () => ({ matches: false }), addEventListener() {}, setTimeout: () => 0 };
  win.window = win;
  const layouts = [];
  win.SiloNative = { call() {}, firstLoad: () => false, dockShift: () => '{}', layoutMode: (j) => layouts.push(j), respond() {} };
  vm.runInNewContext(src, win);
  assert.ok(win.siloPlatform);
  assert.equal(layouts.length, 0);
});
