// ==UserScript==
// @name         Silo (아이패드)
// @namespace    https://bonugg83-dev.github.io/Silo/
// @description  마이픽(mypickebook.org)을 열면 왼쪽은 마이픽, 오른쪽은 Silo 교정 패널로 화면을 나눕니다.
// @version      1.1
// @match        https://www.mypickebook.org/*
// @match        https://mypickebook.org/*
// @noframes
// @run-at       document-end
// @inject-into  content
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @grant        GM.listValues
// ==/UserScript==
// 이 파일은 Silo 화면 틀(shell.js)을 마이픽 페이지에 넣고, Silo 패널의 저장 글을 Userscripts 확장 저장소에도 맡아 둡니다.
// Silo 본체는 늘 최신판을 받아 와서 이 스크립트는 다시 설치할 필요가 없습니다(1.1: 저장소 맡기 생김).
//
// 왜 확장 저장소에도 두나 (2026-12-17): 패널은 다른 주소(GitHub Pages)의 iframe 이라, 사파리가 직접 들어가지 않은
// 사이트의 저장소를 7일쯤 뒤 지우면서 이 기기 자동로그인·설정이 사라졌다. 확장 저장소는 사파리가 지우지 않는다.
// 패널 주소(PANEL)에서 온 메시지에만 답한다(마이픽 페이지의 스크립트는 다른 주소로 보낼 수 없어 읽지 못함).
(function () {
  if (window.top !== window) return;
  var PANEL = 'https://bonugg83-dev.github.io';
  var G = typeof GM !== 'undefined' ? GM : null;
  if (G && G.getValue && !window.__siloStore) {
    window.__siloStore = true;
    window.addEventListener('message', function (e) {
      var m = e.data;
      if (e.origin !== PANEL || !m || m.silo !== 1 || m.type !== 'store' || !e.source) return;
      var reply = function (ok, value) {
        try { e.source.postMessage({ silo: 1, type: 'storeRes', id: m.id, ok: ok, value: value }, PANEL); } catch (err) { /* 패널이 닫힘 */ }
      };
      var job;
      if (m.op === 'ping') job = Promise.resolve(true);
      else if (m.op === 'get') job = G.getValue(m.key, null);
      else if (m.op === 'set') job = G.setValue(m.key, m.value);
      else if (m.op === 'del') job = G.deleteValue(m.key);
      else if (m.op === 'all') {
        job = Promise.resolve(G.listValues()).then(function (keys) {
          var out = {};
          return Promise.all((keys || []).filter(function (k) { return k.indexOf(m.prefix || '') === 0; })
            .map(function (k) { return Promise.resolve(G.getValue(k, null)).then(function (v) { out[k] = v; }); }))
            .then(function () { return out; });
        });
      } else job = Promise.reject(new Error('모르는 일'));
      Promise.resolve(job).then(function (v) { reply(true, v === undefined ? null : v); }, function (err) { reply(false, String(err && err.message || err)); });
    });
  }
  if (document.getElementById('silo-root')) return;
  var s = document.createElement('script');
  s.src = 'https://bonugg83-dev.github.io/Silo/ipad/shell.js?v=' + Math.floor(Date.now() / 60000);
  (document.body || document.documentElement).appendChild(s);
})();
