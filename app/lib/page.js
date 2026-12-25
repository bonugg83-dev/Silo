// 마이픽 편집 화면(make_book.html)에서 실행되는 함수들.
// chrome.scripting.executeScript({ world: 'MAIN', func }) 로 주입되므로
// 각 함수는 바깥 변수를 쓰지 않는 독립 함수여야 한다.
// saveGo('complete')(최종 제출)는 pageSubmit 에서만 부른다: 사용자가 설정에서 "끝나면 자동 제출"을 켰고,
// 자동 모드가 마지막 쪽까지 끝난 뒤 쪽 넘김 간격을 기다린 다음(sidepanel.js submitAfterWait),
// 또는 핸드폰에서 사용자가 "제출하기"를 누르고 확인 창에서 한 번 더 고른 다음에만 (sidepanel.js submitBook).

/** 현재 쪽의 정보를 읽는다. */
export function pageRead() {
  const $q = (s) => document.querySelector(s);
  const out = { ok: true, errors: [] };
  out.url = location.href;
  const m = location.search.match(/[?&]idx=(\d+)/);
  out.bookIdx = m ? m[1] : '';

  try {
    const ed = window.CKEDITOR && window.CKEDITOR.instances && window.CKEDITOR.instances.content;
    out.ocrHtml = ed ? ed.getData() : ($q('#content') ? $q('#content').value : '');
    out.editorFound = !!ed;
  } catch (e) {
    out.errors.push('편집기 읽기 실패: ' + e.message);
    out.ocrHtml = '';
  }

  const img = $q('#book_img');
  out.imgSrc = img ? img.src : '';
  out.imgNatural = img ? { w: img.naturalWidth, h: img.naturalHeight } : null;

  const curr = $q('#curr_page');
  out.currPage = curr ? parseInt(curr.getAttribute('curr-page') || curr.value, 10) : NaN;
  out.minPage = NaN;
  out.maxPage = NaN;
  try {
    const $ = window.jQuery;
    if ($ && $('#slider-range-min').slider) {
      out.minPage = $('#slider-range-min').slider('option', 'min');
      out.maxPage = $('#slider-range-min').slider('option', 'max');
    }
  } catch (e) { /* 슬라이더가 없으면 아래 방법 사용 */ }
  if (isNaN(out.maxPage)) {
    const pg = $q('.paging');
    const mm = pg && pg.textContent.match(/\/\s*(\d+)/);
    if (mm) out.maxPage = parseInt(mm[1], 10);
  }

  const pn = $q('#page_num');
  out.pageField = pn ? pn.value : '';
  out.nonePage = !!($q('#none_page') && $q('#none_page').checked);

  const t = $q('.time');
  out.timeText = t ? t.textContent.trim() : '';
  const tm = out.timeText.match(/(\d+)\s*시간\s*(\d+)\s*분\s*(\d+)\s*초/);
  out.remainingSec = tm ? (+tm[1]) * 3600 + (+tm[2]) * 60 + (+tm[3]) : null;

  const tip = $q('.makeTip');
  if (tip) {
    const c = tip.cloneNode(true);
    c.querySelectorAll('.tipTit, .tipMore, script, style').forEach((n) => n.remove());
    c.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
    c.querySelectorAll('p, div, li').forEach((n) => n.append('\n'));
    out.tipText = c.textContent.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
    if (out.tipText === '-') out.tipText = '';
    out.tipImages = Array.from(c.querySelectorAll('img')).map((i) => i.src).slice(0, 3);
  } else {
    out.tipText = '';
    out.tipImages = [];
  }

  const info = $q('.makeInfor');
  out.bookInfo = info
    ? [info.querySelector('h2')?.textContent?.trim(), ...Array.from(info.querySelectorAll('li')).map((l) => l.textContent.trim())]
      .filter(Boolean).join('\n')
    : '';
  return out;
}

/** 이미지 URL(같은 사이트, 로그인 쿠키 포함)을 data URL로 가져온다. */
export async function pageFetchImage(src) {
  try {
    const res = await fetch(src, { credentials: 'include' });
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
    const blob = await res.blob();
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
    return { ok: true, dataUrl, type: blob.type, size: blob.size };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * [목차보기] 팝업은 목차를 쪽마다 이미지로 보여 준다(?page=1,2,...).
 * 모든 목차 쪽의 이미지를 data URL로 가져오고, 글자가 있으면 글자도 함께 돌려준다.
 */
export async function pageFetchToc(bookIdx) {
  const base = '/module/book/table_of_content.php?book_idx=' + encodeURIComponent(bookIdx);
  const toDataUrl = (blob) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
  async function getPage(n) {
    const res = await fetch(base + (n > 1 ? '&page=' + n : ''), { credentials: 'include' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const wrap = doc.querySelector('.feed_wrap') || doc.body;
    let maxPage = 1;
    wrap.querySelectorAll('.page a[href*="page="]').forEach((a) => {
      const m = a.getAttribute('href').match(/[?&]page=(\d+)/);
      if (m) maxPage = Math.max(maxPage, parseInt(m[1], 10));
    });
    wrap.querySelectorAll('.page a').forEach((a) => {
      const n2 = parseInt(a.textContent.trim(), 10);
      if (!isNaN(n2)) maxPage = Math.max(maxPage, n2);
    });
    const imgs = Array.from(wrap.querySelectorAll('img'))
      .filter((i) => !i.closest('.page') && !/ic_page_/.test(i.getAttribute('src') || ''))
      .map((i) => new URL(i.getAttribute('src'), location.origin + base).href);
    const clone = wrap.cloneNode(true);
    clone.querySelectorAll('.page, script, style, h1').forEach((x) => x.remove());
    const text = clone.textContent.replace(/\s+/g, ' ').trim();
    return { maxPage, imgs, text };
  }
  try {
    const first = await getPage(1);
    const pages = [first];
    const last = Math.min(first.maxPage, 20);
    for (let n = 2; n <= last; n++) pages.push(await getPage(n));
    const images = [];
    for (const p of pages) {
      for (const src of p.imgs.slice(0, 4)) {
        const res = await fetch(src, { credentials: 'include' });
        if (res.ok) images.push(await toDataUrl(await res.blob()));
      }
    }
    const text = pages.map((p) => p.text).filter(Boolean).join('\n').slice(0, 20000);
    return { ok: true, pageCount: pages.length, images: images.slice(0, 20), text };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** 이미지 자르기 창이 쓰는 원본(고해상도) 쪽 이미지를 가져온다. */
export async function pageFetchOriginal(bookIdx, fnum) {
  try {
    const url = '/upload/book/file.php?book_idx=' + encodeURIComponent(bookIdx) + '&fnum=' + encodeURIComponent(fnum) + '&type=u';
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
    const blob = await res.blob();
    if (!/^image\//.test(blob.type) && blob.size < 2000) return { ok: false, error: '이미지가 아니에요' };
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
    return { ok: true, dataUrl };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** 잘라낸 그림을 사이트의 이미지 자르기 창과 같은 방식으로 올린다. */
export async function pageUploadCrop(dataUrl, bookIdx, fnum) {
  try {
    const fd = new FormData();
    fd.append('crop_file', dataUrl);
    fd.append('book_idx', String(bookIdx));
    fd.append('fnum', String(fnum));
    const res = await fetch('/module/book/cropbox_upload_proc.php', { method: 'POST', body: fd, credentials: 'include' });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch (e) { return { ok: false, error: '업로드 응답을 읽지 못했어요' }; }
    if (data.result == 200 && data.img_path) return { ok: true, src: data.img_path };
    return { ok: false, error: data.message || ('업로드 실패(' + data.result + ')') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** 편집기에 내용과 쪽 번호를 넣는다. data는 "줄<br>\n줄" 형식. */
export function pageApply(data, pageNum, nonePage) {
  return new Promise((resolve) => {
    const ed = window.CKEDITOR && window.CKEDITOR.instances && window.CKEDITOR.instances.content;
    if (!ed) { resolve({ ok: false, error: 'CKEditor(content)를 찾지 못했어요.' }); return; }
    if (/&lt;|&gt;|chrome-extension|<script/i.test(data)) {
      resolve({ ok: false, error: '사이트가 막는 문자(< >, script 등)가 들어 있어요.' });
      return;
    }
    const nb = document.querySelector('#none_page');
    const pn = document.querySelector('#page_num');
    if (nb && nb.checked !== !!nonePage) nb.click();
    if (pn && !nonePage && pageNum !== null && pageNum !== undefined && String(pageNum) !== '') {
      pn.value = String(pageNum);
      pn.dispatchEvent(new Event('input', { bubbles: true }));
      pn.dispatchEvent(new Event('change', { bubbles: true }));
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try { ed.updateElement(); } catch (e) { /* ignore */ }
      resolve({ ok: true, data: ed.getData() });
    };
    ed.setData(data, { callback: finish });
    setTimeout(finish, 3000);
  });
}

/**
 * 저장. mode는 'temp'(임시저장) 또는 'next'(저장 후 다음 쪽)만 허용.
 * 저장 결과 알림창(alert)은 잠시 가로채서 내용을 돌려준다.
 */
export function pageSave(mode) {
  return new Promise((resolve) => {
    if (mode !== 'temp' && mode !== 'next') { resolve({ ok: false, error: '허용되지 않은 저장 방식' }); return; }
    if (typeof window.saveGo !== 'function') { resolve({ ok: false, error: 'saveGo 함수를 찾지 못했어요.' }); return; }
    const messages = [];
    const origAlert = window.alert;
    let restored = false;
    const restore = () => { if (!restored) { window.alert = origAlert; restored = true; } };
    window.alert = (msg) => { messages.push(String(msg)); };
    let ret;
    try {
      ret = window.saveGo(mode);
    } catch (e) {
      restore();
      resolve({ ok: false, error: e.message, messages });
      return;
    }
    if (ret === false) {
      // 폼 검사에서 막힘 (쪽 번호 비었음, 산괄호 등)
      restore();
      resolve({ ok: false, error: messages.join(' / ') || '저장이 거부됐어요.', messages });
      return;
    }
    const started = Date.now();
    const poll = () => {
      if (messages.length || Date.now() - started > 15000) {
        restore();
        const ok = mode === 'next' ? !messages.length : messages.some((m) => m.includes('저장 되었습니다'));
        resolve({ ok, messages, error: ok ? '' : (messages.join(' / ') || '저장 응답이 없어요.') });
        return;
      }
      setTimeout(poll, 150);
    };
    if (mode === 'next') {
      // 성공하면 페이지가 이동한다. 이동 전에 알림이 오면 실패.
      window.addEventListener('pagehide', () => { restore(); resolve({ ok: true, navigating: true, messages }); }, { once: true });
    }
    poll();
  });
}

/**
 * 최종 제출: 사이트의 saveGo('complete'). 확인 창(confirm)은 "예"로 답하고, 알림창(alert) 글은 모아서 돌려준다.
 * 쪽이 넘어가면(제출되어 다른 화면으로) navigating. 사용자가 켠 "끝나면 자동 제출"에서만 부른다.
 */
export function pageSubmit() {
  return new Promise((resolve) => {
    if (typeof window.saveGo !== 'function') { resolve({ ok: false, error: 'saveGo 함수를 찾지 못했어요.' }); return; }
    const messages = [];
    const asked = [];
    const oldAlert = window.alert;
    const oldConfirm = window.confirm;
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      window.alert = oldAlert;
      window.confirm = oldConfirm;
      resolve({ ...r, messages, asked });
    };
    window.alert = (m) => { messages.push(String(m)); };
    window.confirm = (m) => { asked.push(String(m)); return true; };
    window.addEventListener('pagehide', () => finish({ ok: true, navigating: true }), { once: true });
    let ret;
    try { ret = window.saveGo('complete'); } catch (e) { finish({ ok: false, error: e.message }); return; }
    if (ret === false && !asked.length) { finish({ ok: false, error: messages.join(' / ') || '제출이 거부됐어요.' }); return; }
    const started = Date.now();
    const poll = () => {
      if (done) return;
      const said = messages.join(' / ');
      if (/완료|제출|감사/.test(said)) { finish({ ok: true }); return; }
      if (said && Date.now() - started > 3000) { finish({ ok: false, error: said }); return; }
      if (Date.now() - started > 20000) { finish({ ok: false, error: said || '제출 응답이 없어요.' }); return; }
      setTimeout(poll, 200);
    };
    poll();
  });
}

/** 같은 책의 다른 쪽으로 이동한다(검수할 때). 나가기 확인 창이 막지 않게 한다. */
export function pageGoto(bookPage) {
  try { window.checkUnload = false; } catch (e) { /* ignore */ }
  try { if (window.jQuery) window.jQuery(window).off('beforeunload unload'); } catch (e) { /* ignore */ }
  window.onbeforeunload = null;
  const u = new URL(location.href);
  u.searchParams.set('book_page', String(bookPage));
  setTimeout(() => { location.href = u.href; }, 50);
  return { ok: true, url: u.href };
}

// ---------- 마이픽 자동 로그인 (이 기기에 저장한 마이픽 아이디·비밀번호로) ----------

/** 마이픽 로그인 상태 {loggedIn, loginPage} (사이트 창에서 실행). 마이페이지를 읽어 보고 로그인 화면으로 가면 로그아웃 상태 */
export async function pageMypickState() {
  const loginPage = /\/member\/login/i.test(location.pathname) || !!document.querySelector('input[type="password"]');
  try {
    const res = await fetch('/mypage/book.html', { credentials: 'include' });
    const h = await res.text();
    const out = (res.redirected && /member\/login/i.test(res.url))
      || (/member\/login|name="user_id"|로그인\s*<\/h/i.test(h) && !/feed_btn|봉사실적/.test(h));
    return { loggedIn: !out, loginPage };
  } catch (e) {
    return { loggedIn: false, loginPage, error: String((e && e.message) || e) };
  }
}

/** 사이트 창을 다른 주소로 (마이픽 로그인 화면으로 갈 때) */
export function pageOpenUrl(url) {
  setTimeout(() => { location.href = url; }, 50);
  return { ok: true };
}

/**
 * 마이픽 로그인 화면에 아이디·비밀번호를 넣고 로그인 버튼을 누른다 (사이트 창에서 실행).
 * 로그인 화면 모양을 몰라도 되게: 비밀번호 칸을 찾고, 그 칸을 감싼 폼(없으면 글 칸이 같이 든 가장 가까운 상자)에서
 * 아이디 칸(user_id 또는 비밀번호 칸 앞의 글 칸), "로그인 상태 유지" 체크(켜져 있으면 끔), 로그인 버튼을 찾는다.
 * 쪽이 넘어가도 답을 잃지 않게 버튼은 잠깐 뒤에 누른다.
 */
export function pageMypickLogin(id, pw) {
  const pwEl = [...document.querySelectorAll('input[type="password"]')].find((x) => x.offsetParent !== null)
    || document.querySelector('input[type="password"]');
  if (!pwEl) return { ok: false, error: '마이픽 로그인 칸을 찾지 못했어요.' };
  const isText = (x) => /^(text|email|tel|)$/i.test(x.getAttribute('type') || '') && !x.disabled;
  let scope = pwEl.form;
  if (!scope) {
    scope = pwEl.parentElement;
    while (scope && scope !== document.body && ![...scope.querySelectorAll('input')].some(isText)) scope = scope.parentElement;
    scope = scope || document.body;
  }
  const texts = [...scope.querySelectorAll('input')].filter(isText);
  const before = texts.filter((x) => x.compareDocumentPosition(pwEl) & Node.DOCUMENT_POSITION_FOLLOWING);
  const idEl = scope.querySelector('input[name="user_id"]') || before[before.length - 1] || texts[0];
  if (!idEl) return { ok: false, error: '마이픽 아이디 칸을 찾지 못했어요.' };
  const setVal = (el, v) => {
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    d.set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  setVal(idEl, id);
  setVal(pwEl, pw);
  const labelOf = (c) => ((c.closest('label') && c.closest('label').textContent) || '')
    + ((c.id && document.querySelector('label[for="' + c.id + '"]') && document.querySelector('label[for="' + c.id + '"]').textContent) || '');
  const keep = [...scope.querySelectorAll('input[type="checkbox"]')].find((c) => /유지|자동\s*로그인/.test(labelOf(c)));
  // "로그인 상태 유지"는 끈 채로 (여러 사람이 같은 기기를 쓰므로 마이픽 로그인을 남기지 않게. 사용자 결정 2026-12-03)
  if (keep && keep.checked) keep.click();
  const words = (b) => [b.textContent, b.value, b.alt, b.title, ...[...b.querySelectorAll('img')].map((i) => i.alt)]
    .filter(Boolean).join('').replace(/\s+/g, '');
  const btn = scope.querySelector('button[type="submit"], input[type="submit"], input[type="image"]')
    || (pwEl.form && pwEl.form.querySelector('button:not([type])'))
    || [...scope.querySelectorAll('button, a, input[type="button"], [onclick]')]
      .find((b) => /로그인|login/i.test(words(b)) && !/회원|가입|찾기|join|find/i.test(words(b)));
  setTimeout(() => {
    if (btn) btn.click();
    else if (pwEl.form) { if (pwEl.form.requestSubmit) pwEl.form.requestSubmit(); else pwEl.form.submit(); }
    else pwEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, which: 13, bubbles: true }));
  }, 80);
  return { ok: true, how: btn ? 'button' : 'form' };
}

/**
 * 마이픽 로그아웃 (사이트 창에서 실행). 화면에서 "로그아웃" 링크·버튼을 찾아 누르거나 그 주소로 간다.
 * 이 화면에 없으면 {ok: false} → 앱이 마이픽 첫 화면으로 옮긴 뒤 다시 부른다.
 * 일반 계정이 남의 마이픽으로 교정하지 못하게, 묶인 마이픽으로 다시 로그인하기 전에 쓴다.
 */
export function pageMypickLogout() {
  const say = (el) => [el.textContent, el.value, el.title, el.alt, el.getAttribute('href'), el.getAttribute('onclick'),
    ...[...el.querySelectorAll('img')].map((i) => i.alt)].filter(Boolean).join(' ');
  const el = [...document.querySelectorAll('a, button, input[type="button"], [onclick]')]
    .find((x) => /로그아웃|log\s*-?out/i.test(say(x)));
  if (!el) return { ok: false };
  const h = el.getAttribute('href');
  setTimeout(() => {
    if (h && !/^\s*(javascript:|#)/i.test(h)) location.href = new URL(h, location.href).href;
    else el.click();
  }, 50);
  return { ok: true };
}

/**
 * 지금 로그인된 마이픽 아이디 읽기 (사이트 창에서 실행). {id: 읽은 아이디 또는 '', hasBound: 화면에 묶인 아이디가 보이는지}
 * 마이픽 화면 모양을 정확히 몰라서 몇 군데(첫 화면, 마이페이지, 회원정보 수정)를 읽어
 * 아이디 칸(input name=user_id 등의 value), "아이디 : xxx" 꼴, "xxx님"을 찾는다. 못 찾으면 id는 ''.
 */
export async function pageMypickWho(bound) {
  const urls = ['/', '/mypage/book.html', '/member/modify.html', '/mypage/modify.html', '/member/member_modify.html', '/mypage/info.html', '/member/mypage.html'];
  const esc = (x) => String(x || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const boundRe = bound ? new RegExp('(^|[^A-Za-z0-9_.@-])' + esc(bound) + '($|[^A-Za-z0-9_.@-])', 'i') : null;
  let hasBound = false;
  for (const u of urls) {
    let h = '';
    try {
      const res = await fetch(u, { credentials: 'include' });
      if (!res.ok || (res.redirected && /member\/login/i.test(res.url))) continue;
      h = await res.text();
    } catch { continue; }
    const doc = new DOMParser().parseFromString(h, 'text/html');
    for (const s of doc.querySelectorAll('script, style')) s.remove();
    const inp = doc.querySelector('input[name="user_id"][value], input[name="userid"][value], input[name="mem_id"][value], input[name="id"][readonly][value]');
    const fromInput = inp && inp.getAttribute('value').trim();
    if (fromInput && !inp.closest('form[action*="login" i]')) return { id: fromInput, hasBound: !!boundRe && boundRe.test(fromInput) };
    const text = (doc.body && doc.body.textContent || '').replace(/\s+/g, ' ');
    const m = /아이디\s*[:：]?\s*([A-Za-z0-9_.@-]{3,40})/.exec(text);
    if (m && !/^(찾기|저장|입력)/.test(m[1])) return { id: m[1], hasBound: !!boundRe && boundRe.test(m[1]) };
    if (boundRe && boundRe.test(text)) hasBound = true;
  }
  return { id: '', hasBound };
}

// ---------- 책 자동 가져오기 (입력자원봉사 목록 /making/book_list.html 에서 실행) ----------

/** 목록 화면의 책 목록 HTML과 로그인 여부. 다른 화면이면 onList false */
export function pageBookList() {
  const onList = /\/making\/book_list\.html/.test(location.pathname);
  const box = document.querySelector('.listTypeB');
  const say = (el) => (el.textContent || '').replace(/\s+/g, '');
  const loggedIn = [...document.querySelectorAll('a, button')].some((a) => /로그아웃/.test(say(a)));
  return { onList, loggedIn, html: box ? box.outerHTML : '' };
}

/**
 * 책 하나의 상세 창 글(제한시간을 읽으려고). 사람이 하듯 목록에서 그 책 쪽으로 내려가 상세 창을 열고(layerOpen),
 * 잠깐 읽은 뒤 닫는다 (사용자 2026-12-16: 목록의 책을 다 열어서 시간을 보고, 매크로처럼 빠르지 않게).
 * 창에서 "시간"을 못 찾으면 사이트가 상세 창을 채울 때 쓰는 호출(book_view.html)로 한 번 더 읽는다.
 * 한 권에 4~8초쯤 걸린다. 앱이 책마다 따로 부르고 책 사이에도 쉰다.
 * @param {number} idx → 상세 창 글
 */
export async function pageReadBookDetail(idx) {
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (lo, hi) => lo + Math.random() * (hi - lo);
  const wait = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await nap(200); } return null; };
  const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none' && el.textContent.trim() !== '';
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const say = (b) => [b.textContent, b.value, b.title, b.alt, b.className].filter(Boolean).join(' ');
  const ajax = () => new Promise((resolve) => {
    const done = (h) => resolve(String(h || ''));
    setTimeout(() => done(''), 8000);
    try {
      if (window.AJ && typeof window.AJ.callAjax === 'function') { window.AJ.callAjax('book_view.html', { idx }, done, 'html', 'get'); return; }
    } catch { /* 아래로 */ }
    fetch('/making/book_view.html?idx=' + encodeURIComponent(idx), { credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' } })
      .then((r) => r.text()).then(done, () => done(''));
  }).then((h) => {
    const doc = new DOMParser().parseFromString(h, 'text/html');
    for (const s of doc.querySelectorAll('script, style')) s.remove();
    return clean(doc.body ? doc.body.textContent : h);
  });
  let text = '';
  const pop = document.getElementById('popDetail');
  if (pop && typeof window.layerOpen === 'function') {
    const item = document.querySelector(`[onclick*="(${idx})"], [onclick*="('${idx}')"]`);
    if (item) { item.scrollIntoView({ block: 'center', behavior: 'smooth' }); await nap(rand(700, 1500)); }
    const before = shown(pop) ? clean(pop.innerText) : '';
    window.layerOpen(idx);
    await wait(() => shown(pop) && clean(pop.innerText) !== before, 8000);
    await nap(rand(1800, 3500)); // 읽는 시간
    text = shown(pop) ? clean(pop.innerText) : '';
    const close = [...pop.querySelectorAll('a, button, [onclick]')].find((b) => /닫기|close|btn_?x|×/i.test(say(b)));
    if (close) close.click();
    await nap(rand(600, 1400));
  }
  if (!/시간/.test(text)) text = clean(text + ' ' + (await ajax()));
  return text.slice(0, 4000);
}

/**
 * 책 하나에 제작 참여하기: 사람이 하는 그대로 상세 창을 열고(layerOpen) "제작 참여하기"를 누른 뒤,
 * 확인 창(#popPart)이 뜨면 동의 체크를 켜고 확인 버튼을 누른다. 그러면 사이트가 편집 화면을 연다.
 * 결과: {ok, step: 'detail'|'confirm', text} 또는 {ok: false, error, text}
 */
export async function pageClaimBook(idx) {
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  const wait = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await nap(200); } return null; };
  const say = (b) => [b.textContent, b.value, b.title, b.alt].filter(Boolean).join('').replace(/\s+/g, '');
  // 마이픽 팝업(#popDetail·#popPart)은 position: fixed 라 offsetParent 가 늘 null: 화면에 그려졌는지(getClientRects)와 display 로 본다
  // (0.5.14까지 offsetParent 로 봐서 상세 창이 떠 있어도 "제작 참여하기 버튼을 못 찾았어요"가 났다)
  const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none' && el.textContent.trim() !== '';
  const clickables = (root) => [...root.querySelectorAll('a, button, input[type="button"], input[type="submit"], [onclick]')];
  // 사람 손 빠르기로: 단계마다 1~4초쯤 쉰다 (사용자 2026-12-16: 너무 빨라 매크로처럼 보임)
  const human = (lo, hi) => nap(lo + Math.random() * (hi - lo));
  if (typeof window.layerOpen !== 'function') return { ok: false, error: '입력자원봉사 목록 화면이 아니에요.' };
  const item = document.querySelector(`[onclick*="(${idx})"], [onclick*="('${idx}')"]`);
  if (item) { item.scrollIntoView({ block: 'center', behavior: 'smooth' }); await human(800, 1800); }
  const pop = document.getElementById('popDetail');
  // 바로 전에 본 다른 책의 창이 아직 떠 있을 수 있음: 사이트가 창 안을 통째로 새로 채우므로, 전부터 있던 버튼은 누르지 않음
  // (안 그러면 고른 책이 아니라 마지막에 본 책에 참여함)
  const old = new Set(pop ? clickables(pop) : []);
  window.layerOpen(idx);
  const btn = await wait(() => shown(pop) && clickables(pop).find((b) => !old.has(b) && /제작참여|참여하기|제작하러/.test(say(b))), 8000);
  if (!btn) return { ok: false, error: '상세 창에서 "제작 참여하기" 버튼을 못 찾았어요.', text: (pop && pop.innerText || '').slice(0, 600) };
  await human(2000, 4000); // 상세 창을 읽고
  const part = document.getElementById('popPart');
  const oldPart = new Set(part ? clickables(part) : []); // 지난번에 거절된 책의 확인 창
  btn.click();
  // 확인 창: "도서 제작에 참여해주셔서 감사합니다 … 계속 진행하시겠습니까?" [돌아가기] [계속 진행] (2026-12-15 갤탭 화면)
  const go = (b) => !/취소|닫기|아니|돌아가기|뒤로/.test(say(b));
  const ok = await wait(() => {
    if (!shown(part)) return null;
    const bs = clickables(part).filter((b) => !oldPart.has(b) && go(b));
    return bs.find((b) => /계속진행|계속/.test(say(b))) || bs.find((b) => /확인|참여|시작|제작|동의|진행|^예$/.test(say(b)));
  }, 6000);
  if (!ok) return { ok: true, step: 'detail', text: (part && part.innerText || '').slice(0, 600) };
  await human(1500, 3000); // 확인 창 글을 읽고
  for (const c of part.querySelectorAll('input[type="checkbox"]')) if (!c.checked) { c.click(); await human(500, 1200); }
  await human(800, 1800);
  const text = part.innerText.slice(0, 600);
  // 사이트가 알림창(alert)으로 거절하면(예: 이미 진행 중인 책이 있음) 그 글을 받아 앱에 알린다. 알림창은 띄우지 않음
  const said = [];
  const oldAlert = window.alert;
  const oldConfirm = window.confirm;
  window.alert = (m) => { said.push(String(m)); };
  window.confirm = (m) => { said.push(String(m)); return true; };
  try {
    ok.click();
    await wait(() => said.length > 0, 3000);
  } finally {
    setTimeout(() => { window.alert = oldAlert; window.confirm = oldConfirm; }, 2000);
  }
  if (said.length) return { ok: false, refused: said.join(' / ').slice(0, 300), text };
  return { ok: true, step: 'confirm', text };
}

/** 마이페이지 봉사실적 표 (첫 쪽, 최근 책이 위). 로그인 화면이면 loggedIn false */
export async function pageMyBooks() {
  const res = await fetch('/mypage/book.html', { credentials: 'include' });
  const h = await res.text();
  const out = (res.redirected && /member\/login/i.test(res.url)) || (/member\/login|name="user_id"/i.test(h) && !/봉사실적|<tbody/i.test(h));
  return { loggedIn: !out, html: h };
}

// ---------- 핸드폰: 편집 화면을 세로 화면 폭에 맞춤 ----------
/**
 * 핸드폰 앱에서만. 마이픽 편집 화면은 PC 폭(1200px 넘게)이라 세로 화면에는 원본 사진을 위, 글 칸을 아래에 나눠 보이거나(both) 하나만 꽉 채운다.
 * 쪽의 내용은 건드리지 않고 스타일만 얹는다: 저장, 넣기 같은 다른 함수는 그대로 돈다.
 * 앱은 쪽이 그려지기 전에 이 함수를 한 번 돌리고(문서 시작 스크립트, opts 없음 → 마지막에 정한 모습), 바꿀 때마다 opts로 다시 부른다.
 * @param {{view: 'both'|'photo'|'text', bar?: boolean, at?: 'top'|'bottom'}|null} opts bar: 사이트의 쪽 이동 줄과 저장 버튼도 보임
 */
export function pagePhone(opts) {
  if (!/\/(making\/make_book|practice\/practice)\.html$/.test(location.pathname)) return { ok: false };
  const KEY = 'siloPhone';
  let o = opts || null;
  try {
    if (o) sessionStorage.setItem(KEY, JSON.stringify({ ...o, at: 'top' }));
    else o = JSON.parse(sessionStorage.getItem(KEY) || 'null');
  } catch (e) { /* 저장소가 막혀 있으면 기본 모습 */ }
  o = o || { view: 'both' };
  const root = document.documentElement;
  if (!root) return { ok: false };
  root.setAttribute('data-silo', o.view);
  root.setAttribute('data-silo-bar', o.bar ? '1' : '0');
  const css = `
    html[data-silo], html[data-silo] body { margin: 0 !important; height: 100% !important; overflow: hidden !important; background: #fff !important; }
    #makeBook { position: fixed !important; inset: 0 !important; width: 100% !important; height: 100% !important; min-width: 0 !important; min-height: 0 !important; }
    #makeBook .makeBox { position: static !important; width: 100% !important; height: 100% !important; padding: 0 !important; }
    #makeBook .makeSide, #makeBook .makeContral, #makeBook .imgContral, #makeBook .zoomImg, #makeBook .makeTop .time, #makeBook .makeTop .bookmark { display: none !important; }
    #makeBook .makeTop, #makeBook .makeBotm { display: none !important; box-sizing: border-box !important; background: #fff !important; z-index: 20 !important; }
    #makeBook .makeCon { position: absolute !important; inset: 0 !important; display: block !important; width: auto !important; height: auto !important; border: 0 !important; }
    #makeBook .lfImg, #makeBook .rtEdit { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; border: 0 !important; box-sizing: border-box !important; -webkit-overflow-scrolling: touch; }
    #makeBook .lfImg { overflow: auto !important; background: #f3f2ef !important; text-align: left !important; }
    #makeBook .lfImg::after, #makeBook .rtEdit::after { display: none !important; }
    #makeBook .lfImg #zoom { display: block !important; position: static !important; width: 114% !important; height: auto !important; max-width: none !important; transform: none !important; overflow: visible !important; }
    #makeBook .lfImg #book_img { display: block !important; position: static !important; width: 100% !important; max-width: none !important; height: auto !important; margin: 0 !important; transform: none !important; }
    #makeBook .lfImg > #book_img { width: 114% !important; }
    #makeBook .rtEdit { overflow: hidden !important; background: #fff !important; }
    html[data-silo="photo"] #makeBook .rtEdit, html[data-silo="text"] #makeBook .lfImg { visibility: hidden !important; }
    html[data-silo="both"] #makeBook .lfImg { bottom: 50% !important; height: 50% !important; }
    html[data-silo="both"] #makeBook .rtEdit { top: 50% !important; height: 50% !important; border-top: 4px solid #030303 !important; }
    #makeBook .rtEdit > textarea, #makeBook .rtEdit .cke { width: 100% !important; height: 100% !important; box-sizing: border-box !important; border: 0 !important; }
    #makeBook .rtEdit .cke_inner { display: flex !important; flex-direction: column !important; height: 100% !important; }
    #makeBook .rtEdit .cke_top { flex: none !important; padding: 4px !important; overflow-x: auto !important; overflow-y: hidden !important; }
    #makeBook .rtEdit .cke_toolbox { display: flex !important; flex-wrap: nowrap !important; width: max-content !important; }
    #makeBook .rtEdit .cke_toolbar { flex: none !important; }
    #makeBook .rtEdit .cke_toolbar_break, #makeBook .rtEdit .cke_bottom { display: none !important; }
    #makeBook .rtEdit .cke_contents { flex: 1 1 auto !important; height: auto !important; min-height: 0 !important; }
    html[data-silo="both"] #makeBook .rtEdit .cke_top { display: none !important; }
    html[data-silo-bar="1"] #makeBook .makeTop { display: block !important; position: absolute !important; top: 0 !important; left: 0 !important; width: 100% !important; height: 72px !important; padding: 4px 0 0 !important; text-align: center !important; border-bottom: 1px solid #ddd !important; }
    html[data-silo-bar="1"] #makeBook .makeTop .contral { margin: 0 0 6px !important; }
    html[data-silo-bar="1"] #makeBook .makeTop .contral button { width: 72px !important; height: 40px !important; }
    html[data-silo-bar="1"] #makeBook .makeTop .contral .paging { font-size: 14px !important; }
    html[data-silo-bar="1"] #makeBook .makeTop .contral .paging input { width: 44px !important; height: 28px !important; font-size: 16px !important; }
    html[data-silo-bar="1"] #makeBook .makeTop .bar { padding: 0 52px !important; }
    html[data-silo-bar="1"] #makeBook .makeTop .bar .pg { left: 10px !important; }
    html[data-silo-bar="1"] #makeBook .makeTop .bar .totalPg { right: 10px !important; }
    html[data-silo-bar="1"] #makeBook .makeCon { top: 73px !important; }
    html[data-silo-bar="1"][data-silo="text"] #makeBook .makeBotm { display: block !important; position: absolute !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100% !important; height: 100px !important; padding: 4px 10px !important; line-height: 40px !important; border-top: 1px solid #ddd !important; }
    html[data-silo-bar="1"] #makeBook .makeBotm .btn { position: static !important; display: flex !important; gap: 8px !important; }
    html[data-silo-bar="1"] #makeBook .makeBotm .btn input[type="button"] { flex: 1 1 0 !important; min-width: 0 !important; width: auto !important; height: 44px !important; margin: 0 !important; font-size: 15px !important; }
    html[data-silo-bar="1"][data-silo="text"] #makeBook .makeCon { bottom: 101px !important; }`;
  let st = document.getElementById('siloPhoneCss');
  if (!st) { st = document.createElement('style'); st.id = 'siloPhoneCss'; st.textContent = css; }
  if (!st.isConnected) (document.head || root).appendChild(st);
  // 원본 사진: 책 여백을 조금 덜어 글이 화면 폭에 차게(114%), 가운데부터. 쪽 번호를 볼 때는 맨 아래부터
  const placePhoto = () => {
    const pane = document.querySelector('#makeBook .lfImg');
    if (!pane) return;
    pane.scrollLeft = (pane.scrollWidth - pane.clientWidth) / 2;
    pane.scrollTop = o.at === 'bottom' ? pane.scrollHeight : 0;
  };
  const finish = () => {
    // 손가락으로 벌려 더 크게 볼 수 있게 (사이트는 확대를 막아 둠)
    let m = document.querySelector('meta[name="viewport"]');
    if (!m) { m = document.createElement('meta'); m.name = 'viewport'; document.head.appendChild(m); }
    const want = 'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=5, user-scalable=yes';
    if (m.content !== want) m.content = want;
    const img = document.querySelector('#book_img');
    if (img && !img.complete) img.addEventListener('load', placePhoto, { once: true });
    placePhoto();
    // 편집기 글자를 핸드폰에서 읽을 크기로 (보이는 모습만, 저장되는 글에는 들어가지 않음)
    const big = (ed) => {
      try {
        const d = ed.document && ed.document.$;
        if (!d || !d.head || d.getElementById('siloPhoneCss')) return;
        const s = d.createElement('style');
        s.id = 'siloPhoneCss';
        s.textContent = 'body{font-size:16px!important;line-height:1.8!important;margin:12px 16px 40px!important}img{max-width:100%!important;height:auto!important}';
        d.head.appendChild(s);
      } catch (e) { /* 편집기가 아직 준비 중 */ }
    };
    let left = 40;
    const wait = () => {
      const ed = window.CKEDITOR && window.CKEDITOR.instances && window.CKEDITOR.instances.content;
      if (!ed) { if (left-- > 0) setTimeout(wait, 250); return; }
      if (typeof ed.on === 'function' && !ed.siloPhone) { ed.siloPhone = true; ed.on('contentDom', () => big(ed)); }
      big(ed);
    };
    wait();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', finish, { once: true });
  else finish();
  return { ok: true, view: o.view };
}
