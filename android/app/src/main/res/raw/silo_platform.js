// 태블릿(안드로이드)의 Silo 플랫폼 창구. 앱 페이지(패널, 테스트 화면)가 시작되기 전에 들어간다 (MainActivity: 문서 시작 스크립트).
// 모양은 app/lib/platform.js 에 적힌 것과 같다. 실제 일은 안드로이드 쪽(SiloNative 다리)이 한다:
//   SiloNative.call(id, method, argsJson)  →  window.__siloNative.resolve(id, ok, value) 로 답이 옴
//   안드로이드 → 패널 알림: window.__siloNative.emit(name, ...)
(function () {
  if (window.siloPlatform || typeof SiloNative === 'undefined') return;
  let seq = 0;
  const waiting = new Map();
  const L = { updated: [], activated: [], message: [], storage: [], wake: [], dialog: [], update: [] };

  window.__siloNative = {
    resolve(id, ok, value) {
      const w = waiting.get(id);
      if (!w) return;
      waiting.delete(id);
      if (ok) w.res(value); else w.rej(new Error(String(value)));
    },
    emit(name, a, b, c) {
      if (name === 'message') return onMessage(a, b, c);
      for (const f of (L[name] || []).slice()) {
        try { f(a, b, c); } catch (e) { console.error(e); }
      }
    },
  };
  // ms 가 있으면 그 안에 안드로이드 쪽 답이 없을 때 late() 값으로 끝낸다 (답이 끝내 오지 않는 일을 막는 마지막 안전장치)
  const ask = (method, args, ms = 0, late = null) => new Promise((res, rej) => {
    const id = String(++seq);
    let timer = 0;
    const settle = (f) => (v) => { clearTimeout(timer); f(v); };
    waiting.set(id, { res: settle(res), rej: settle(rej) });
    if (ms) timer = setTimeout(() => { if (waiting.delete(id)) res(late()); }, ms);
    SiloNative.call(id, method, JSON.stringify(args));
  });
  const call = (method, ...args) => ask(method, args);

  // ---- 편집 화면(사이트 탭)에서 함수 실행 ----
  // 웹뷰의 evaluateJavascript 는 페이지의 Promise를 기다려 주지 않고, 쪽이 넘어가는 순간에 보낸 실행은
  // 답(콜백)을 말없이 버린다 (웹뷰가 쪽마다 페이지 틀(RenderFrameHost)을 새로 만듦: RenderDocument, 2026년부터 기본).
  // 그래서 함수 결과는 그 페이지에 적어 두게 하고(__siloRes) 0.1초마다 읽는다. 한 번 묻고 2초 안에 답이 없으면
  // 답을 잃어버린 것으로 보고 다시 묻는다 (결과는 페이지에 남아 있어서 다시 읽힘. 페이지가 바빠 늦는 것이면
  // 기다리는 시간을 4·8·16·32초로 늘려 감). 기다린다는 표시(__siloWait)가 페이지에서 사라졌으면 쪽이 넘어간 것이라
  // 오류로 끝낸다 (앱의 save()는 이걸 "쪽이 넘어감"으로 받음). 3분이 지나도 결과가 없으면 오류로 끝낸다.
  // 예전에는 답을 한 번 잃어버리면 끝없이 기다려서 자동 모드가 "편집기에 넣는 중"에서 멈췄다.
  const EXEC = { pollMs: 100, lostMs: 2000, limitMs: 180000, spareMs: 5000 };
  const GONE = '__SILO_PAGE_GONE__';
  const runId = Math.random().toString(36).slice(2, 8); // 패널을 다시 열어도 예전 실행 번호와 겹치지 않게
  let execSeq = 0;
  /** 사이트 탭에서 스크립트를 한 번 실행: {v: 값} 또는 {lost: true} (waitMs 안에 답이 없음) */
  const evalInSite = (tabId, script, delayMs, waitMs) =>
    ask('site.eval', [tabId, script, delayMs, waitMs], delayMs + waitMs + EXEC.spareMs, () => ({ lost: true }));
  async function execInSite(tabId, src, args) {
    const T = JSON.stringify(`silo_${runId}_${++execSeq}`);
    const run = `(function(){var T=${T},R=window.__siloRes=window.__siloRes||{},W=window.__siloWait=window.__siloWait||{};W[T]=1;` +
      'function done(o){try{R[T]=JSON.stringify(o);}catch(e){R[T]=JSON.stringify({ok:false,error:String(e&&e.message||e)});}return R[T];}' +
      `try{var r=(${src}).apply(null,${JSON.stringify(args)});` +
      "if(r&&typeof r.then==='function'){r.then(function(v){done({ok:true,result:v===undefined?null:v});}," +
      "function(e){done({ok:false,error:String(e&&e.message||e)});});return 'PENDING';}" +
      'return done({ok:true,result:r===undefined?null:r});' +
      '}catch(e){return done({ok:false,error:String(e&&e.message||e)});}})()';
    const poll = `(function(){var R=window.__siloRes||{},W=window.__siloWait||{},r=R[${T}];return r!==undefined?r:W[${T}]?null:${JSON.stringify(GONE)};})()`;
    const forget = `(function(){var R=window.__siloRes,W=window.__siloWait;if(R)delete R[${T}];if(W)delete W[${T}];})()`;
    const started = Date.now();
    let lost = 0; // 잇달아 답을 잃어버린 횟수
    try {
      let a = await evalInSite(tabId, run, 0, EXEC.lostMs);
      for (;;) {
        if (a.lost) lost++;
        else {
          lost = 0;
          if (a.v === GONE) throw new Error('편집 화면이 다른 쪽으로 넘어갔어요.');
          if (typeof a.v === 'string' && a.v !== 'PENDING') return JSON.parse(a.v);
        }
        if (Date.now() - started > EXEC.limitMs) throw new Error('편집 화면에서 답이 없어요.');
        a = await evalInSite(tabId, poll, lost ? 0 : EXEC.pollMs, EXEC.lostMs * 2 ** Math.min(lost, 4));
      }
    } finally {
      evalInSite(tabId, forget, 0, EXEC.lostMs).catch(() => {}); // 페이지에 적어 둔 결과 지우기 (쪽이 넘어갔으면 할 일 없음)
    }
  }
  // 다른 앱 페이지가 보낸 메시지(패널 ↔ 테스트 화면). 답은 한 번만, 아무도 답하지 않으면 빈 답
  function onMessage(msg, sender, reqId) {
    let done = false;
    let async = false;
    const sendResponse = (r) => { if (!done) { done = true; SiloNative.respond(reqId, JSON.stringify(r === undefined ? null : r)); } };
    for (const f of L.message.slice()) {
      try { if (f(msg, sender || { id: 'silo' }, sendResponse) === true) async = true; } catch (e) { console.error(e); }
    }
    if (!async && !done) { done = true; SiloNative.respond(reqId, 'null'); }
  }
  const cb = (p, done) => (typeof done === 'function' ? p.then(done) : p);
  const event = (k) => ({
    addListener: (f) => { L[k].push(f); },
    removeListener: (f) => { const i = L[k].indexOf(f); if (i >= 0) L[k].splice(i, 1); },
    hasListener: (f) => L[k].includes(f),
  });
  const area = (name) => ({
    get: (k, done) => cb(call('storage.get', name, k === undefined ? null : k), done),
    set: (items, done) => cb(call('storage.set', name, items || {}), done),
    remove: (k, done) => cb(call('storage.remove', name, k), done),
    clear: (done) => cb(call('storage.clear', name), done),
    onChanged: { addListener: (f) => L.storage.push(f.__area = (c, a) => { if (a === name) f(c); }) },
  });

  window.siloPlatform = {
    storage: { local: area('local'), session: area('session'), onChanged: event('storage') },
    tabs: {
      query: (q, done) => cb(call('tabs.query', q || {}), done),
      get: (id, done) => cb(call('tabs.get', id), done),
      getCurrent: (done) => cb(call('tabs.getCurrent'), done), // 테스트 화면이면 그 탭, 패널이면 없음
      create: (p, done) => cb(call('tabs.create', p || {}), done),
      update: (id, p, done) => cb(call('tabs.update', id, p || {}), done),
      onUpdated: event('updated'),
      onActivated: event('activated'),
    },
    windows: { update: (id, p, done) => cb(Promise.resolve({ id }), done) },
    // 이 기기에 저장한 로그인: 안드로이드 Keystore로 잠근 글 한 덩어리 (Vault.kt). 패널에서만
    vault: { get: () => call('vault.get'), set: (text) => call('vault.set', String(text)) },
    // 교정 중 앱을 내려도 계속 (RunService.kt): keep(true) 시작, keep(false, 끝난 이유) 끝. 패널에서만
    mypickCheck: () => call('mypick.check'), // 마이픽 계정 확인을 할지 (앱은 항상 true, 테스트에서 끔)
    // 평일 정해진 시각에 Silo 켜기 (WakeAlarm.kt). get() → {on, times: [{hour, minute}], overlay, fullScreen}, set({on, times}),
    // launched() → 알람으로 켜졌는지 (한 번 묻고 나면 false), onWake: 앱이 떠 있는 동안 알람이 울리면
    wake: {
      get: () => call('wake.get'),
      set: (o) => call('wake.set', o || {}),
      launched: () => call('wake.launched'),
      onWake: event('wake'),
    },
    // 사이트 창이 띄운 알림창(alert) 글 (MainActivity SiteChrome.onJsAlert). 알림창은 그대로 뜸
    siteDialog: { onDialog: event('dialog') },
    run: {
      keep: (on, text, alarm) => call('run.keep', !!on, String(text || ''), !!alarm),
      note: (text) => call('run.note', String(text || '')), // 알림줄 "5/15 교정 중"
    },
    scripting: {
      // func 는 바깥 변수를 쓰지 않는 독립 함수(app/lib/page.js)라서 소스 문자열로 넘겨도 된다
      executeScript: ({ target, func, args }, done) =>
        cb(execInSite(target.tabId, func.toString(), args || []).then((o) => {
          if (!o.ok) throw new Error(o.error || '편집 화면에서 오류가 났어요.');
          return [{ result: o.result === undefined ? null : o.result, frameId: 0 }];
        }), done),
    },
    runtime: {
      getURL: (p) => `${location.origin}/assets/${String(p).replace(/^\//, '')}`,
      sendMessage: (msg, done) => cb(call('runtime.send', msg), done), // 다른 앱 페이지(패널 ↔ 테스트 화면)로
      onMessage: event('message'),
    },
  };
  window.siloTablet = { version: 1, exec: EXEC }; // exec: 기다리는 시간 (테스트에서 줄여 씀)
  // 핸드폰: 패널이 화면 전체, 마이픽은 패널이 정한 자리에 (app/lib/phone.js, MainActivity placeSite)
  if (typeof SiloNative.phone === 'function' && SiloNative.phone()) {
    window.siloPlatform.phone = {
      on: true,
      place: (r) => call('site.place', r),
      back: () => call('site.back'),
      reload: () => call('site.reload'),
      siteScript: (src) => call('site.script', src),
      install: () => call('update.install'),
      onUpdate: event('update'),
    };
  }

  // ---- 시작 모션과 화면 배치 (패널에서만) ----
  if (!/\/sidepanel\.html$/.test(location.pathname)) return;
  // 앱을 켤 때마다 시작 모션 (확장 시절의 "하루 한 번" 기록을 지움)
  try { if (SiloNative.firstLoad()) localStorage.removeItem('silo-splash-day'); } catch {}
  // 시작 모션이 끝나는 자리 = 오른쪽 패널로 줄어든 뒤의 패널 머리 로고 자리
  window.__siloDockRect = () => {
    const b = document.getElementById('brand');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    let s = { dx: 0, dy: 0 };
    try { s = JSON.parse(SiloNative.dockShift()); } catch {}
    return { left: r.left + s.dx, top: r.top + s.dy, width: r.width, height: r.height };
  };
  // 로그인 화면(auth-open)과 시작 모션(splashing) 동안은 패널이 화면 전체
  let expectSplash = false;
  try {
    expectSplash = localStorage.getItem('silo-splash-day') !== new Date().toLocaleDateString('sv')
      && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {}
  let last = '';
  let sawSplash = false;
  const send = (mode) => {
    const k = JSON.stringify(mode);
    if (k === last) return;
    last = k;
    try { SiloNative.layoutMode(k); } catch {}
  };
  if (expectSplash) send({ review: false, auth: false, splash: true });
  const report = () => {
    const c = document.body.classList;
    if (c.contains('splashing')) sawSplash = true;
    send({ review: c.contains('review-open'), auth: c.contains('auth-open'), splash: c.contains('splashing') || (expectSplash && !sawSplash), wide: c.contains('wide-host') });
  };
  setTimeout(() => { expectSplash = false; if (document.body) report(); }, 4000); // 모션이 끝내 시작되지 않으면
  window.addEventListener('DOMContentLoaded', () => {
    new MutationObserver(report).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    report();
  });
})();
