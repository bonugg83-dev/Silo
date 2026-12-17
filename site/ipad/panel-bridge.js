// 아이패드(웹) 판 Silo 플랫폼 창구. 패널(app/sidepanel.html)이 시작되기 전에 들어간다 (scripts/build-site.mjs 가 <head>에 넣음).
// 모양은 app/lib/platform.js 에 적힌 것과 같다.
//
// 구조: 사파리에서 마이픽(www.mypickebook.org)을 열면 Userscripts 확장이 shell.js 를 마이픽 페이지에 넣는다.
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
    if (m.type === 'storeRes') {
      const w = storeWait.get(m.id);
      if (!w) return;
      storeWait.delete(m.id);
      w(m.ok ? m.value : null);
      return;
    }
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

  // ---- Userscripts 확장 저장소 (silo.user.js 1.1, 2026-12-17) ----
  // 사파리는 직접 들어가지 않은 사이트(이 패널 주소)의 저장소를 7일쯤 뒤 지운다. 그래서 저장 글(책 기록 빼고)과
  // 이 기기 자동로그인을 확장 저장소에도 맡겨 두고, 패널 저장소가 비어 있으면 거기서 되살린다.
  // 스크립트가 1.0(예전)이면 답이 없으니 예전처럼 패널 저장소만 쓴다.
  const storeWait = new Map();
  let storeSeq = 0;
  const store = (op, key, value, ms = 3000) => new Promise((res) => {
    if (!inShell) { res(null); return; }
    const id = `s${Date.now().toString(36)}_${++storeSeq}`;
    storeWait.set(id, res);
    setTimeout(() => { if (storeWait.delete(id)) res(null); }, ms);
    window.parent.postMessage({ silo: 1, type: 'store', id, op, key, value, prefix: op === 'all' ? key : undefined }, SHELL_ORIGIN);
  });
  const storeOn = store('ping', '', undefined, 1500).then((v) => v === true);
  const mirrored = (k) => !/^(book|toc):/.test(k); // 책 기록은 크고 다시 만들 수 있어 빼고
  const mirror = (k, v) => { storeOn.then((on) => { if (on && mirrored(k)) store(v === undefined ? 'del' : 'set', 'local:' + k, v === undefined ? undefined : JSON.stringify(v)); }); };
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
  // 패널 저장소에 Silo 글이 하나도 없으면(사파리가 지웠으면) 확장 저장소에서 되살린 뒤에 읽고 쓴다
  const restored = (async () => {
    if (Object.keys(window.localStorage).some((k) => k.startsWith(PREFIX))) return;
    if (!(await storeOn)) return;
    const all = await store('all', 'local:', undefined, 5000);
    for (const [k, v] of Object.entries(all || {})) if (typeof v === 'string') window.localStorage.setItem(PREFIX + k.slice('local:'.length), v);
  })().catch(() => {});
  function area(name) {
    const s = name === 'local' ? window.localStorage : window.sessionStorage;
    const local = name === 'local';
    const read = (k) => { const v = s.getItem(PREFIX + k); if (v == null) return undefined; try { return JSON.parse(v); } catch { return undefined; } };
    const allKeys = () => Object.keys(s).filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length));
    const get = async (keys) => {
      if (local) await restored;
      const out = {};
      if (keys == null) { for (const k of allKeys()) out[k] = read(k); return out; }
      if (typeof keys === 'string') keys = [keys];
      if (Array.isArray(keys)) { for (const k of keys) { const v = read(k); if (v !== undefined) out[k] = v; } return out; }
      for (const [k, d] of Object.entries(keys)) { const v = read(k); out[k] = v === undefined ? d : v; }
      return out;
    };
    const set = async (items) => {
      if (local) await restored;
      const changes = {};
      for (const [k, v] of Object.entries(items || {})) {
        const oldValue = read(k);
        if (v === undefined) continue;
        s.setItem(PREFIX + k, JSON.stringify(v));
        if (local) mirror(k, v);
        changes[k] = { oldValue, newValue: v };
      }
      fire(changes, name);
    };
    const remove = async (keys) => {
      if (local) await restored;
      const changes = {};
      for (const k of [].concat(keys)) {
        const oldValue = read(k);
        if (oldValue === undefined) continue;
        s.removeItem(PREFIX + k);
        if (local) mirror(k, undefined);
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
      let text = null;
      const blob = await idbDo('readonly', (st) => st.get('blob')).catch(() => null);
      if (blob) {
        try {
          const key = await vaultKey();
          const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(blob.iv) }, key, unb64(blob.data));
          text = new TextDecoder().decode(plain);
        } catch { text = null; }
      }
      if (text == null && (await storeOn)) {
        // 사파리가 패널 저장소를 지웠으면 확장 저장소에 맡겨 둔 것으로 되살림
        const kept = await store('get', 'vault');
        if (typeof kept === 'string') { text = kept; await this.save(kept).catch(() => {}); }
      } else if (text != null && (await storeOn)) {
        store('set', 'vault', text); // 1.1 스크립트를 처음 깐 기기: 지금 있는 것도 맡겨 둠
      }
      return text;
    },
    async set(text) {
      await this.save(text);
      if (await storeOn) await store('set', 'vault', String(text));
    },
    async save(text) {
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
