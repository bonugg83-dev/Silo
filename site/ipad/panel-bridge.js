// 아이패드(웹) 판 Silo 플랫폼 창구. 패널(app/sidepanel.html)이 시작되기 전에 들어간다 (scripts/build-site.mjs 가 <head>에 넣음).
// 모양은 app/lib/platform.js 에 적힌 것과 같다.
//
// 구조: 사파리에서 마이픽(www.mypickebook.org)을 열면 Userscripts 확장(또는 북마크)이 shell.js 를 마이픽 페이지에 넣는다.
//   shell.js 가 화면을 둘로 나눠 왼쪽에 마이픽(같은 주소의 iframe), 오른쪽에 이 패널(GitHub Pages의 iframe)을 띄운다.
//   패널은 다른 주소라 마이픽 화면을 직접 만질 수 없으므로, 탭·함수 실행은 postMessage 로 shell.js 에 부탁한다.
//   저장소(storage.local/session)와 이 기기 저장(vault)은 패널 쪽에 둔다 (풀린 API 키가 마이픽 페이지에 닿지 않게).
(function () {
  if (window.siloPlatform) return;
  const SHELL_ORIGIN = 'https://www.mypickebook.org';
  const inShell = window.parent !== window;
  let seq = 0;
  const waiting = new Map();
  const L = { updated: [], activated: [], message: [], storage: [] };

  const post = (m) => { if (inShell) window.parent.postMessage(m, SHELL_ORIGIN); };
  window.addEventListener('message', (e) => {
    if (e.source !== window.parent || e.origin !== SHELL_ORIGIN) return;
    const m = e.data;
    if (!m || m.silo !== 1) return;
    if (m.type === 'res') {
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      if (m.ok) w.res(m.value); else w.rej(new Error(String(m.value)));
    } else if (m.type === 'evt') {
      for (const f of (L[m.name] || []).slice()) { try { f(...(m.args || [])); } catch (err) { console.error(err); } }
    }
  });
  const call = (method, ...args) => new Promise((res, rej) => {
    if (!inShell) { rej(new Error('마이픽 화면 안에서 열어야 해요. 아이패드 안내 페이지를 봐 주세요.')); return; }
    const id = `${Date.now().toString(36)}_${++seq}`;
    waiting.set(id, { res, rej });
    post({ silo: 1, type: 'req', id, method, args });
  });
  const cb = (p, done) => (typeof done === 'function' ? p.then(done) : p);
  const event = (k) => ({
    addListener: (f) => { L[k].push(f); },
    removeListener: (f) => { const i = L[k].indexOf(f); if (i >= 0) L[k].splice(i, 1); },
    hasListener: (f) => L[k].includes(f),
  });

  // ---- 저장소: 패널 주소의 localStorage / sessionStorage (JSON) ----
  const PREFIX = 'silo:';
  const fire = (changes, name) => {
    if (!Object.keys(changes).length) return;
    for (const f of L.storage.slice()) { try { f(changes, name); } catch (err) { console.error(err); } }
  };
  function area(name) {
    const s = name === 'local' ? window.localStorage : window.sessionStorage;
    const read = (k) => { const v = s.getItem(PREFIX + k); if (v == null) return undefined; try { return JSON.parse(v); } catch { return undefined; } };
    const allKeys = () => Object.keys(s).filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length));
    const get = async (keys) => {
      const out = {};
      if (keys == null) { for (const k of allKeys()) out[k] = read(k); return out; }
      if (typeof keys === 'string') keys = [keys];
      if (Array.isArray(keys)) { for (const k of keys) { const v = read(k); if (v !== undefined) out[k] = v; } return out; }
      for (const [k, d] of Object.entries(keys)) { const v = read(k); out[k] = v === undefined ? d : v; }
      return out;
    };
    const set = async (items) => {
      const changes = {};
      for (const [k, v] of Object.entries(items || {})) {
        const oldValue = read(k);
        if (v === undefined) continue;
        s.setItem(PREFIX + k, JSON.stringify(v));
        changes[k] = { oldValue, newValue: v };
      }
      fire(changes, name);
    };
    const remove = async (keys) => {
      const changes = {};
      for (const k of [].concat(keys)) {
        const oldValue = read(k);
        if (oldValue === undefined) continue;
        s.removeItem(PREFIX + k);
        changes[k] = { oldValue };
      }
      fire(changes, name);
    };
    const clear = async () => remove(allKeys());
    return {
      get: (k, done) => cb(get(k), done),
      set: (items, done) => cb(set(items), done),
      remove: (k, done) => cb(remove(k), done),
      clear: (done) => cb(clear(), done),
      onChanged: { addListener: (f) => L.storage.push(f.__area = (c, a) => { if (a === name) f(c); }) },
    };
  }

  // ---- 이 기기에 저장한 로그인 (vault) ----
  // 내보낼 수 없는(non-extractable) AES-GCM 키를 이 기기 브라우저(IndexedDB)에만 두고 그 키로 잠근다.
  // 키 자체는 꺼낼 수 없어서, 잠긴 글을 복사해 가도 다른 기기에서는 풀리지 않는다.
  const idb = () => new Promise((res, rej) => {
    const r = indexedDB.open('silo-vault', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const idbDo = async (mode, f) => {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction('kv', mode);
      const req = f(tx.objectStore('kv'));
      tx.oncomplete = () => res(req?.result);
      tx.onerror = () => rej(tx.error);
    });
  };
  async function vaultKey() {
    let key = await idbDo('readonly', (st) => st.get('key'));
    if (!key) {
      key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await idbDo('readwrite', (st) => st.put(key, 'key'));
    }
    return key;
  }
  const b64 = (u8) => btoa(String.fromCharCode(...u8));
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const vault = {
    async get() {
      const blob = await idbDo('readonly', (st) => st.get('blob'));
      if (!blob) return null;
      try {
        const key = await vaultKey();
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.data));
        return new TextDecoder().decode(plain);
      } catch { return null; }
    },
    async set(text) {
      const key = await vaultKey();
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(String(text))));
      await idbDo('readwrite', (st) => st.put({ iv: b64(iv), data: b64(data) }, 'blob'));
    },
  };

  // ---- 교정 중 화면 꺼짐 막기 (run) ----
  // 아이패드 사파리는 화면이 꺼지거나 다른 앱으로 가면 페이지를 멈추므로, 교정하는 동안은 화면이 꺼지지 않게 한다.
  let lock = null;
  let keepOn = false;
  const grab = async () => {
    if (!keepOn || lock || document.visibilityState !== 'visible') return;
    try { lock = await navigator.wakeLock?.request('screen'); lock?.addEventListener('release', () => { lock = null; }); } catch { lock = null; }
  };
  document.addEventListener('visibilitychange', grab);
  const run = {
    keep: async (on, text, alarm) => {
      keepOn = !!on;
      if (keepOn) await grab(); else { try { await lock?.release(); } catch {} lock = null; }
      call('run.keep', !!on, String(text || ''), !!alarm).catch(() => {});
    },
    note: async (text) => { call('run.note', String(text || '')).catch(() => {}); },
  };

  const appBase = new URL('./', location.href);
  window.siloPlatform = {
    storage: { local: area('local'), session: area('session'), onChanged: event('storage') },
    tabs: {
      query: (q, done) => cb(call('tabs.query', q || {}), done),
      get: (id, done) => cb(call('tabs.get', id), done),
      getCurrent: (done) => cb(Promise.resolve(undefined), done), // 패널은 탭이 아님
      create: (p, done) => cb(call('tabs.create', p || {}), done),
      update: (id, p, done) => cb(call('tabs.update', id, p || {}), done),
      onUpdated: event('updated'),
      onActivated: event('activated'),
    },
    windows: { update: (id, p, done) => cb(Promise.resolve({ id }), done) },
    vault: window.indexedDB && window.crypto?.subtle ? vault : undefined,
    mypickCheck: async () => true,
    run,
    scripting: {
      // func 는 바깥 변수를 쓰지 않는 독립 함수(app/lib/page.js)라서 소스 문자열로 넘겨도 된다
      executeScript: ({ target, func, args }, done) =>
        cb(call('exec', target.tabId, func.toString(), args || []).then((o) => [{ result: o === undefined ? null : o, frameId: 0 }]), done),
    },
    runtime: {
      getURL: (p) => new URL(String(p).replace(/^\//, ''), appBase).href,
      sendMessage: (msg, done) => cb(Promise.resolve(undefined), done), // 테스트 화면이 없음
      onMessage: event('message'),
    },
  };
  window.siloWeb = { version: 1, inShell };

  // ---- 화면 배치: 로그인 화면(auth-open)과 시작 모션(splashing) 동안은 패널이 화면 전체 ----
  let last = '';
  const report = () => {
    const c = document.body.classList;
    const mode = { auth: c.contains('auth-open'), splash: c.contains('splashing'), review: c.contains('review-open') };
    const k = JSON.stringify(mode);
    if (k === last) return;
    last = k;
    post({ silo: 1, type: 'layout', mode });
  };
  window.addEventListener('DOMContentLoaded', () => {
    new MutationObserver(report).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    report();
    post({ silo: 1, type: 'hello' });
  });
})();
