// 아이패드(웹) 판 Silo 화면 틀. 마이픽 페이지(https://www.mypickebook.org) 안에서 돈다.
// Userscripts 확장(silo.user.js)이 이 파일을 마이픽 페이지에 넣는다.
//
// 하는 일 (데스크톱 앱 desktop/main.js, 태블릿 앱 MainActivity.kt 와 같은 역할):
//   - 지금 마이픽 페이지를 비우고 화면을 둘로 나눔: 왼쪽 = 마이픽(같은 주소의 iframe), 오른쪽 = Silo 패널(GitHub Pages의 iframe)
//   - 사이트가 여는 창(편집 화면 팝업 등)은 새 사파리 탭 대신 왼쪽 칸에 겹쳐 열고, 위쪽 줄 목록에서 고르거나 닫음
//   - 패널의 부탁(postMessage)을 받아 탭 목록·쪽 이동·편집 화면에서 함수 실행을 대신 함 (마이픽 iframe은 같은 주소라 만질 수 있음)
// 패널 쪽 창구는 panel-bridge.js. 패널의 저장소·풀린 API 키는 패널 쪽에만 있고 이 페이지로 오지 않는다.
(function () {
  'use strict';
  if (window.top !== window || window.__siloShell) return;
  if (!/(^|\.)mypickebook\.org$/.test(location.hostname)) {
    if (confirm('Silo는 마이픽 사이트에서 켜져요. 마이픽으로 갈까요?')) location.href = 'https://www.mypickebook.org/';
    return;
  }
  window.__siloShell = true;

  const me = document.currentScript?.src || [...document.scripts].map((s) => s.src).find((s) => /\/ipad\/shell\.js/.test(s)) || '';
  const BASE = me ? new URL('../', me).href : 'https://bonugg83-dev.github.io/Silo/';
  const PANEL_URL = new URL('app/sidepanel.html', BASE).href;
  const PANEL_ORIGIN = new URL(PANEL_URL).origin;
  const START_URL = location.href;
  const isEditorUrl = (u) => /mypickebook\.org\/making\/make_book\.html/.test(u || '');
  const pageOf = (u) => (String(u || '').match(/[?&]book_page=(\d+)/) || [])[1] || '';
  const prefs = (() => { try { return JSON.parse(localStorage.getItem('silo-shell') || '{}'); } catch { return {}; } })();
  const savePrefs = () => { try { localStorage.setItem('silo-shell', JSON.stringify(prefs)); } catch {} };
  if (prefs.fit === undefined) prefs.fit = true;

  // ---------- 페이지 비우고 틀 만들기 ----------
  try { window.stop(); } catch {}
  const html = document.documentElement;
  while (html.firstChild) html.removeChild(html.firstChild);
  for (const a of [...html.attributes]) html.removeAttribute(a.name);
  html.setAttribute('lang', 'ko');
  const head = document.createElement('head');
  const body = document.createElement('body');
  html.append(head, body);
  head.innerHTML = '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">'
    + '<meta name="theme-color" content="#030303"><title>Silo · 마이픽</title>';
  const css = document.createElement('style');
  css.textContent = `
    html, body { margin: 0; height: 100%; background: #030303; overflow: hidden; -webkit-text-size-adjust: 100%; }
    body { font: 14px/1.3 -apple-system, "Apple SD Gothic Neo", "Pretendard", sans-serif; color: #f4f4f2;
      padding: env(safe-area-inset-top, 0) env(safe-area-inset-right, 0) env(safe-area-inset-bottom, 0) env(safe-area-inset-left, 0); box-sizing: border-box; }
    #silo-root { position: relative; height: 100%; display: flex; flex-direction: column; }
    #silo-bar { flex: 0 0 auto; height: 44px; display: flex; align-items: center; gap: 6px; padding: 0 8px; background: #030303; border-bottom: 1px solid #222; }
    #silo-bar button { height: 34px; min-width: 34px; padding: 0 10px; border-radius: 9px; border: 1px solid #2a2a2a; background: #161616; color: #f4f4f2; font: inherit; }
    #silo-bar button:active { background: #262626; }
    #silo-bar .brand { font-weight: 800; letter-spacing: -.02em; margin: 0 6px 0 2px; font-size: 17px; }
    #silo-bar .brand i { color: #4f9dff; font-style: normal; }
    #silo-tabs { flex: 1 1 auto; display: flex; gap: 6px; overflow-x: auto; min-width: 0; scrollbar-width: none; }
    #silo-tabs::-webkit-scrollbar { display: none; }
    #silo-tabs .tab { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
    #silo-tabs .tab.on { border-color: #4f9dff; background: #0f2236; }
    #silo-tabs .tab .x { opacity: .7; padding-left: 4px; }
    #silo-note { color: #9a9a96; font-size: 12px; white-space: nowrap; }
    #silo-main { position: relative; flex: 1 1 auto; display: flex; min-height: 0; }
    #silo-left { position: relative; flex: 1 1 auto; overflow: hidden; background: #fff; }
    #silo-left iframe { position: absolute; top: 0; left: 0; border: 0; background: #fff; transform-origin: 0 0; visibility: hidden; }
    #silo-left iframe.on { visibility: visible; }
    #silo-panel { flex: 0 0 auto; width: clamp(340px, 36vw, 520px); border: 0; border-left: 1px solid #222; background: #030303; }
    #silo-root.full #silo-left { flex: 0 0 0; }
    #silo-root.full #silo-panel { flex: 1 1 auto; width: auto; border-left: 0; }
    #silo-root.full #silo-bar .site { display: none; }
    #silo-root.nopanel #silo-panel { display: none; }
    #silo-toast { position: absolute; left: 50%; bottom: 24px; transform: translateX(-50%); background: #1d1d1d; color: #fff; padding: 10px 16px;
      border-radius: 12px; border: 1px solid #333; box-shadow: 0 6px 24px rgba(0,0,0,.4); opacity: 0; transition: opacity .2s; pointer-events: none; z-index: 5; }
    #silo-toast.on { opacity: 1; }
  `;
  head.appendChild(css);
  body.innerHTML = `
    <div id="silo-root" class="full">
      <div id="silo-bar">
        <span class="brand">Sil<i>o</i></span>
        <button type="button" class="site" data-cmd="back" aria-label="뒤로">‹</button>
        <button type="button" class="site" data-cmd="reload" aria-label="새로고침">↻</button>
        <div id="silo-tabs" class="site"></div>
        <span id="silo-note"></span>
        <button type="button" class="site" data-cmd="diag" aria-label="진단 정보 복사">진단</button>
        <button type="button" class="site" data-cmd="fit" id="silo-fit"></button>
        <button type="button" data-cmd="panel" id="silo-ptoggle">패널</button>
      </div>
      <div id="silo-main">
        <div id="silo-left"></div>
        <iframe id="silo-panel" title="Silo" allow="screen-wake-lock; clipboard-read; clipboard-write"></iframe>
      </div>
      <div id="silo-toast"></div>
    </div>`;
  const $ = (id) => document.getElementById(id);
  const root = $('silo-root');
  const left = $('silo-left');
  const panel = $('silo-panel');
  let toastTimer = 0;
  const toast = (t, ms = 3500) => { const e = $('silo-toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => e.classList.remove('on'), ms); };

  // ---------- 탭 (왼쪽 칸의 마이픽 화면과 사이트가 연 창) ----------
  const tabs = new Map(); // id -> {id, frame, name, openerId, status, url, title}
  let nextId = 1;
  let shown = 1;
  const MAIN = 1;
  function info(t) {
    return { id: t.id, url: t.url, title: t.title, status: t.status, active: t.id === shown, windowId: 1, index: t.id };
  }
  function emit(name, ...args) {
    panel.contentWindow?.postMessage({ silo: 1, type: 'evt', name, args }, PANEL_ORIGIN);
  }
  function readUrl(t) {
    try { return t.frame.contentWindow.location.href; } catch { return t.url; }
  }

  function makeTab(url, name, openerId) {
    const id = nextId++;
    const frame = document.createElement('iframe');
    frame.setAttribute('allow', 'clipboard-read; clipboard-write; fullscreen');
    if (name) frame.name = name;
    const t = { id, frame, name: name || '', openerId: openerId || 0, status: 'loading', url: url || 'about:blank', title: '' };
    tabs.set(id, t);
    frame.addEventListener('load', () => hook(t));
    if (url) frame.src = url;
    left.appendChild(frame);
    sizeFrames();
    return t;
  }

  // 새로 열린 문서마다: window.open·close 바꿔 끼우기, 새 창으로 가는 링크 붙잡기, 쪽이 다 열렸다고 패널에 알림
  function hook(t) {
    let w;
    try { w = t.frame.contentWindow; void w.document.body; } catch {
      // 다른 주소(우편번호 찾기 등)로 갔으면 만질 수 없음
      t.status = 'complete';
      emit('updated', t.id, { status: 'complete' }, info(t));
      renderBar();
      return;
    }
    t.url = w.location.href;
    t.title = w.document.title || '';
    if (t.url === 'about:blank' && t.frame.getAttribute('src') && t.frame.getAttribute('src') !== 'about:blank') return; // 아직 첫 빈 문서
    patch(t, w);
    t.status = 'complete';
    emit('updated', t.id, { status: 'complete', url: t.url }, info(t));
    renderBar();
  }

  // 문서 하나에 한 번: window.open·close 바꿔 끼우기, 크롬 전용 막기 풀기, 새 창으로 가는 링크 붙잡기.
  // 다 열리기(load) 전에 누르는 일도 있어서, 쪽이 넘어가면 새 문서의 글이 다 읽히는 즉시(interactive) 한다.
  function patch(t, w) {
    try {
      if (w.__siloPatched) return;
      w.__siloPatched = true;
      w.open = function (url, name) { return openFromSite(t, url, name); };
      w.close = function () { setTimeout(() => closeTab(t.id), 0); };
      unblockBrowser(w);
      if (w.document.readyState === 'loading') w.document.addEventListener('DOMContentLoaded', () => unblockBrowser(w));
      if (t.openerId && tabs.has(t.openerId)) { try { w.opener = tabs.get(t.openerId).frame.contentWindow; } catch {} }
      w.addEventListener('pagehide', () => {
        t.status = 'loading';
        emit('updated', t.id, { status: 'loading' }, info(t));
        watchNext(t, w.document);
      });
      w.document.addEventListener('click', (e) => openBookInstead(w, e), true);
      w.document.addEventListener('click', (e) => {
        const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if (!a) return;
        const target = (a.getAttribute('target') || '').toLowerCase();
        const href = a.href;
        if (!target || target === '_self' || /^javascript:/i.test(href)) return;
        let same = false;
        try { same = new URL(href).origin === location.origin; } catch {}
        if (target === '_top' || target === '_parent') { e.preventDefault(); if (same) w.location.href = href; else window.open(href, '_blank'); return; }
        if (!same) return; // 다른 사이트 링크는 사파리 새 탭으로
        e.preventDefault();
        openFromSite(t, href, target === '_blank' ? '' : target);
      }, true);
    } catch (err) { console.warn('Silo: 창 연결 실패', err); }
  }
  /** 쪽이 넘어가는 동안: 새 문서가 생기면 load 를 기다리지 않고 바로 patch */
  function watchNext(t, oldDoc) {
    const until = Date.now() + 60000;
    const tick = () => {
      if (!tabs.has(t.id) || Date.now() > until) return;
      try {
        const w = t.frame.contentWindow;
        const d = w.document;
        if (d !== oldDoc && d.readyState !== 'loading' && w.location.href !== 'about:blank') { patch(t, w); return; }
      } catch { return; } // 다른 사이트로 감
      setTimeout(tick, 50);
    };
    setTimeout(tick, 50);
  }

  // 마이픽의 "크롬만 지원" 막기: 마이페이지에서 책 제목을 누르면 browserCheck(n)이 불린다.
  // 서버가 브라우저(User-Agent)를 보고, 크롬이면 eval(그 줄의 data-open-url) → 편집 화면 팝업,
  // 사파리 등이면 "입력봉사 프로그램은 크롬 브라우저만 지원" 창(#popBrowser)만 띄우도록 이 함수를 다르게 내려 준다.
  // 편집 화면 주소(data-open-url)는 어느 브라우저에나 들어 있으므로, 크롬일 때와 똑같이 그 주소를 연다.
  function unblockBrowser(w) {
    if (typeof w.browserCheck !== 'function') return;
    w.browserCheck = function (num) {
      const td = w.document.querySelector(`td[data-num-${Number(num)}]`);
      const open = td && td.getAttribute('data-open-url');
      if (!open) return;
      const pop = w.document.getElementById('popBrowser');
      if (pop) pop.style.display = 'none';
      w.eval(open); // 사이트가 크롬에서 하는 일 그대로 (popupOpen('/mypage/make_book_view.html?…', 'pop_making', …))
    };
  }

  // 책 제목을 눌렀는데 사이트가 크롬 검사로 막는 경우(browserCheck 가 아닌 다른 모양이어도):
  // 누른 곳의 onclick 이 크롬 검사·막는 창을 부르면, 그 줄(tr)에서 편집 화면을 여는 popupOpen(…make_book…)을 찾아 대신 실행.
  // 찾는 곳: data-open-url, 그 줄의 HTML(주석으로 남겨 둔 크롬용 링크 포함)
  const BLOCK_RE = /browserCheck|popBrowser|chrome|크롬/i;
  function findOpenCall(el) {
    const own = el.closest('[data-open-url]');
    if (own) return own.getAttribute('data-open-url');
    const row = el.closest('tr, li, .item, .bookItem') || el.parentElement;
    if (!row) return '';
    const tagged = row.querySelector('[data-open-url]');
    if (tagged) return tagged.getAttribute('data-open-url');
    const m = row.innerHTML.replace(/&amp;/g, '&').match(/popupOpen\(\s*(['"])[^'"]*make_book[^'"]*\1[^)]*\)/);
    return m ? m[0] : '';
  }
  function openBookInstead(w, e) {
    const el = e.target && e.target.closest ? e.target.closest('[onclick], a[href^="javascript"]') : null;
    if (!el) return;
    const code = (el.getAttribute('onclick') || '') + ' ' + (el.getAttribute('href') || '');
    if (!BLOCK_RE.test(code) || /popupOpen\(/.test(code)) return;
    const call = findOpenCall(el);
    if (!call) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const pop = w.document.getElementById('popBrowser');
    if (pop) pop.style.display = 'none';
    w.eval(call);
  }

  // 진단: 사파리에서 마이픽이 어떻게 생겼는지(책 목록 링크, 크롬 검사 함수)를 복사해 채팅에 붙여 넣게
  function diagnostics() {
    const lines = [`Silo 아이패드 웹 · ${navigator.userAgent}`, `열린 창: ${[...tabs.values()].map((t) => `${tabTitle(t)} ${readUrl(t)}`).join(' | ')}`];
    const t = tabs.get(shown);
    try {
      const w = t.frame.contentWindow;
      const d = w.document;
      lines.push(`보이는 창: ${w.location.href}`, `browserCheck: ${typeof w.browserCheck === 'function' ? String(w.browserCheck).slice(0, 600) : '없음'}`);
      const pop = d.getElementById('popBrowser');
      lines.push(`popBrowser: ${pop ? getComputedStyle(pop).display : '없음'}`);
      const links = [...d.querySelectorAll('[onclick], a[href^="javascript"]')]
        .filter((el) => /browserCheck|popupOpen|popBrowser|make_book|chrome|크롬/i.test((el.getAttribute('onclick') || '') + (el.getAttribute('href') || '')))
        .slice(0, 5);
      lines.push(`책 링크 ${links.length}개`);
      for (const el of links) lines.push('---', (el.closest('td, li') || el).outerHTML.replace(/\s+/g, ' ').slice(0, 900));
    } catch (err) { lines.push(`읽기 실패: ${err.message}`); }
    return lines.join('\n');
  }
  function copyText(text) {
    const done = () => toast('진단 정보를 복사했어요. 채팅에 붙여 넣어 주세요.', 5000);
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:5%;top:15%;width:90%;height:60%;z-index:9;font:12px monospace';
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch {}
      if (ok) { ta.remove(); done(); } else { toast('글을 길게 눌러 전체 선택 후 복사해 주세요. 바깥을 누르면 닫혀요.', 8000); ta.addEventListener('blur', () => ta.remove()); }
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
  }

  function openFromSite(opener, url, name) {
    name = name && !/^_(blank|self|top|parent)$/i.test(name) ? String(name) : '';
    let abs = '';
    if (url) { try { abs = new URL(String(url), opener.frame.contentWindow.location.href).href; } catch { abs = String(url); } }
    if (abs && !/^https?:|^about:/i.test(abs)) return null;
    if (abs) {
      let same = false;
      try { same = new URL(abs).origin === location.origin; } catch {}
      if (!same) return window.open(abs, '_blank'); // 다른 사이트는 사파리 새 탭
    }
    let t = name ? [...tabs.values()].find((x) => x.name === name) : null;
    if (t) { if (abs) t.frame.contentWindow.location.href = abs; }
    else t = makeTab(abs, name, opener.id);
    show(t.id);
    return t.frame.contentWindow;
  }

  function closeTab(id) {
    const t = tabs.get(id);
    if (!t || id === MAIN) return;
    tabs.delete(id);
    t.frame.remove();
    if (shown === id) show([...tabs.keys()].at(-1) || MAIN);
    renderBar();
  }
  function show(id) {
    if (!tabs.has(id)) id = MAIN;
    shown = id;
    for (const t of tabs.values()) t.frame.classList.toggle('on', t.id === id);
    emit('activated', { tabId: id, windowId: 1 });
    renderBar();
  }

  // 왼쪽 칸이 좁으면 PC 화면 폭으로 그리고 줄여서 보여 줌 (마이픽 편집 화면은 PC용 배치)
  const VIRTUAL_W = 1100;
  function sizeFrames() {
    const W = left.clientWidth;
    const H = left.clientHeight;
    const scale = prefs.fit && W > 0 && W < VIRTUAL_W ? W / VIRTUAL_W : 1;
    for (const t of tabs.values()) {
      t.frame.style.width = `${Math.round(W / scale)}px`;
      t.frame.style.height = `${Math.round(H / scale)}px`;
      t.frame.style.transform = scale === 1 ? '' : `scale(${scale})`;
    }
    $('silo-fit').textContent = prefs.fit ? '실제 크기' : '화면 맞춤';
  }
  addEventListener('resize', sizeFrames);
  new ResizeObserver(sizeFrames).observe(left);

  function tabTitle(t) {
    if (t.id === MAIN) return '마이픽';
    if (isEditorUrl(t.url)) { const n = pageOf(t.url); return n ? `편집 화면 ${n}쪽` : '편집 화면'; }
    return t.title && !/^(https?:|about:)/.test(t.title) ? t.title.slice(0, 18) : '새 창';
  }
  function renderBar() {
    const box = $('silo-tabs');
    box.textContent = '';
    for (const t of tabs.values()) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `tab${t.id === shown ? ' on' : ''}`;
      b.textContent = tabTitle(t);
      b.onclick = () => show(t.id);
      if (t.id !== MAIN) {
        const x = document.createElement('span');
        x.className = 'x';
        x.textContent = '×';
        x.setAttribute('aria-label', '닫기');
        x.onclick = (e) => { e.stopPropagation(); closeTab(t.id); };
        b.appendChild(x);
      }
      box.appendChild(b);
    }
  }
  $('silo-bar').addEventListener('click', (e) => {
    const cmd = e.target.closest('button[data-cmd]')?.dataset.cmd;
    const t = tabs.get(shown);
    if (cmd === 'back') { try { t.frame.contentWindow.history.back(); } catch {} }
    if (cmd === 'reload') { try { t.frame.contentWindow.location.reload(); } catch { t.frame.src = t.url; } }
    if (cmd === 'diag') copyText(diagnostics());
    if (cmd === 'fit') { prefs.fit = !prefs.fit; savePrefs(); sizeFrames(); }
    if (cmd === 'panel') { root.classList.toggle('nopanel'); requestAnimationFrame(sizeFrames); }
  });

  // ---------- 패널의 부탁 ----------
  function tabOrThrow(id) {
    const t = tabs.get(id);
    if (!t) throw new Error(`No tab with id: ${id}.`);
    return t;
  }
  function patternsMatch(q, url) {
    if (!q.url) return true;
    return [].concat(q.url).some((p) => new RegExp('^' + String(p).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(url));
  }
  const GONE = '편집 화면이 다른 쪽으로 넘어갔어요.';
  async function exec(tabId, src, args) {
    const t = tabOrThrow(tabId);
    const w = t.frame.contentWindow;
    try { void w.document; } catch { throw new Error('이 창은 마이픽 화면이 아니라 열 수 없어요.'); }
    // 그 페이지의 Function 으로 만들어야 페이지의 document·location·CKEDITOR 를 그대로 씀 (크롬 확장의 world: 'MAIN')
    const fn = new w.Function('a', `return (${src}).apply(null, a);`);
    let r = fn(w.JSON.parse(JSON.stringify(args || [])));
    if (r && typeof r.then === 'function') {
      r = await new Promise((res, rej) => {
        const gone = () => rej(new Error(GONE));
        try { w.addEventListener('pagehide', gone, { once: true }); } catch {}
        r.then((v) => { try { w.removeEventListener('pagehide', gone); } catch {} res(v); },
          (e) => { try { w.removeEventListener('pagehide', gone); } catch {} rej(new Error(String(e && e.message || e))); });
      });
    }
    return r === undefined ? null : JSON.parse(JSON.stringify(r));
  }
  const handlers = {
    'tabs.query': (q = {}) => {
      for (const t of tabs.values()) t.url = readUrl(t);
      let list = [...tabs.values()];
      if (q.active) list = [tabs.get(shown) || tabs.get(MAIN)];
      return list.filter((t) => patternsMatch(q, t.url)).map(info);
    },
    'tabs.get': (id) => { const t = tabOrThrow(id); t.url = readUrl(t); return info(t); },
    'tabs.create': ({ url } = {}) => {
      const t = tabs.get(MAIN);
      if (url && /^https:\/\/(www\.)?mypickebook\.org\//.test(url)) { t.frame.contentWindow.location.href = url; show(MAIN); return info(t); }
      if (url) window.open(url, '_blank');
      return info(t);
    },
    'tabs.update': (id, p = {}) => {
      const t = tabOrThrow(id);
      if (p.url) { t.status = 'loading'; try { t.frame.contentWindow.location.href = p.url; } catch { t.frame.src = p.url; } }
      if (p.active) show(id);
      return info(t);
    },
    exec,
    'run.keep': (on, text) => { $('silo-note').textContent = on ? '교정 중' : ''; if (!on && text) toast(text); return true; },
    'run.note': (text) => { $('silo-note').textContent = text; return true; },
    // 패널 저장 글을 마이픽 주소 저장소에도 맡겨 둠 (사파리가 패널 쪽 저장소를 정리해도 되살리게, panel-bridge.js 참고)
    keep: (op, key, value) => {
      const K = 'siloKeep:';
      const ls = window.localStorage;
      if (op === 'ping') return true;
      if (op === 'get') return ls.getItem(K + key);
      if (op === 'set') { ls.setItem(K + key, String(value)); return true; }
      if (op === 'del') { ls.removeItem(K + key); return true; }
      if (op === 'all') {
        const out = {};
        for (const k of Object.keys(ls)) if (k.startsWith(K + key)) out[k.slice(K.length)] = ls.getItem(k);
        return out;
      }
      throw new Error('모르는 일');
    },
  };
  window.addEventListener('message', async (e) => {
    if (e.source !== panel.contentWindow || e.origin !== PANEL_ORIGIN) return;
    const m = e.data;
    if (!m || m.silo !== 1) return;
    if (m.type === 'layout') {
      root.classList.toggle('full', !!(m.mode && (m.mode.auth || m.mode.splash)));
      if (root.classList.contains('full')) root.classList.remove('nopanel');
      requestAnimationFrame(sizeFrames);
      return;
    }
    if (m.type === 'hello') {
      for (const t of tabs.values()) if (t.status === 'complete') emit('updated', t.id, { status: 'complete', url: readUrl(t) }, info(t));
      return;
    }
    if (m.type !== 'req') return;
    let reply;
    try {
      const f = handlers[m.method];
      if (!f) throw new Error(`Silo 웹에 없는 기능: ${m.method}`);
      reply = { ok: true, value: await f(...(m.args || [])) };
    } catch (err) {
      reply = { ok: false, value: String(err && err.message || err) };
    }
    try { panel.contentWindow.postMessage({ silo: 1, type: 'res', id: m.id, ...reply }, PANEL_ORIGIN); }
    catch { panel.contentWindow.postMessage({ silo: 1, type: 'res', id: m.id, ok: false, value: '결과를 보낼 수 없어요.' }, PANEL_ORIGIN); }
  });

  // ---------- 시작 ----------
  makeTab(START_URL, '', 0);
  show(MAIN);
  panel.src = PANEL_URL;
  renderBar();
  sizeFrames();
})();
