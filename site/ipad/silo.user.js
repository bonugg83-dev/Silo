// ==UserScript==
// @name         Silo (아이패드)
// @namespace    https://bonugg83-dev.github.io/Silo/
// @description  마이픽(mypickebook.org)을 열면 왼쪽은 마이픽, 오른쪽은 Silo 교정 패널로 화면을 나눕니다.
// @version      1.0
// @match        https://www.mypickebook.org/*
// @match        https://mypickebook.org/*
// @noframes
// @run-at       document-end
// @inject-into  page
// ==/UserScript==
// 이 파일은 Silo 화면 틀(shell.js)을 마이픽 페이지에 넣기만 합니다. Silo 본체는 늘 최신판을 받아 와서
// 이 스크립트는 다시 설치할 필요가 없습니다.
(function () {
  if (window.top !== window || window.__siloShell) return;
  var s = document.createElement('script');
  s.src = 'https://bonugg83-dev.github.io/Silo/ipad/shell.js?v=' + Math.floor(Date.now() / 60000);
  (document.body || document.documentElement).appendChild(s);
})();
