// 핸드폰 화면 (안드로이드 앱, 세로). 태블릿·PC·아이패드에서는 이 파일이 아무 일도 하지 않는다.
//
// 세로 화면은 좁아서 마이픽과 Silo를 나란히 두지 않고 한 번에 하나씩, 이 패널 하나가 화면 전체를 쓴다.
//   위: 책 고르기 · 교정 · 검수   가운데: 마이픽이 보이는 자리(#phSlot)   아래: 지금 하는 일과 다음에 누를 버튼 하나
// 마이픽 웹뷰는 앱(MainActivity.kt)이 #phSlot 자리에 얹는다: 자리가 바뀔 때마다 platform.phone.place 로 알려 준다.
// 편집 화면은 원본 사진(위)과 글(아래)을 같이 보이고, 하나만 크게 볼 수도 있다 (lib/page.js pagePhone).
//
// 화면(body[data-ph]): book 마이픽에서 책 고르기 · idle 교정 전후 · busy 교정 중 · done 한 쪽 결과 · check 원본과 대조
import { sortReview, tidyMessage } from './issues.js';
import { displayText } from './convert.js';
import { pagePhone, pageOpenUrl } from './page.js';
import { APP_VERSION } from './version.js';
import { TEST_APP, isPracticeUrl } from './practice.js';

const platform = globalThis.siloPlatform; // 안드로이드 앱에만 있음 (다른 곳에서는 이 파일이 아무 일도 하지 않음)
export const PHONE = !!platform?.phone?.on;

const LIST_URL = 'https://www.mypickebook.org/making/book_list.html';
const isEditor = (t) => /mypickebook\.org\/making\/make_book\.html/.test(t?.url || '') || isPracticeUrl(t?.url);
const $ = (id) => document.getElementById(id);
const el = (tag, cls = '', text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
const button = (cls, text, onClick) => {
  const b = Object.assign(el('button', cls, text), { type: 'button' });
  b.addEventListener('click', onClick);
  return b;
};
const svg = (d) => `<svg class="ph-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const BACK = 'M15 5l-7 7 7 7';
const TRY = 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3M7.5 15h9';
const RELOAD = 'M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5';
const CHECK = '<svg class="check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3L13 5"/></svg>';

/** 이유 목록에 쓸 표시: 표시된 낱말을 앞뒤 글과 함께. 글에 자리가 없는 이유(쪽 번호 등)는 이유만 */
export function markList(text, issues) {
  const placed = [];
  const rest = [];
  for (const it of issues) {
    const page = /쪽 번호/.test(it.text) && !it.quote;
    const why = page ? '맞는지 확인해 주세요' : tidyMessage(it.text).replace(/^\[[^\]]+\]\s*/, (m) => (/그림/.test(m) ? m : ''));
    const at = it.quote ? text.indexOf(it.quote) : -1;
    if (at < 0) { rest.push({ red: it.cls === 'review', page, why, ...(it.quote ? { before: '', word: displayText(it.quote), after: '' } : {}) }); continue; } // 글을 고쳐 그 말이 없어졌어도 무엇이었는지는 보임
    const end = at + it.quote.length;
    // 같은 줄 안에서 앞뒤로 조금만: 문장이 시작하는 곳이 가까우면 거기부터
    const line = text.lastIndexOf('\n', at - 1) + 1;
    let from = Math.max(line, at - 14);
    const stop = Math.max(...['. ', '? ', '! ', '” '].map((s) => text.lastIndexOf(s, at - 1)));
    if (stop >= from) from = stop + 2;
    const nl = text.indexOf('\n', end);
    const to = Math.min(nl < 0 ? text.length : nl, end + 14);
    placed.push({
      at, red: it.cls === 'review', why,
      before: (from > line && stop + 2 !== from ? '…' : '') + displayText(text.slice(from, at)),
      word: displayText(it.quote),
      after: displayText(text.slice(end, to)) + (to < (nl < 0 ? text.length : nl) ? '…' : ''),
    });
  }
  return [...placed.sort((a, b) => a.at - b.at), ...rest];
}

/** 맡은 쪽마다 한 칸: done 끝남 · red/yellow 볼 쪽 · now 지금 쪽 */
export function runCells(first, last, pages, now) {
  if (!(last >= first) || last - first > 79) return [];
  const flagged = new Map(sortReview(pages).map((x) => [x.n, x.tier === 1 ? 'red' : 'yellow']));
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const n = first + i;
    if (n === now) return 'now';
    return flagged.get(n) || (pages?.[n] ? 'done' : '');
  });
}

export const leftText = (sec) => {
  if (!Number.isFinite(sec)) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${h ? `${h}시간 ` : ''}${m}분 남음`;
};

/**
 * @param app sidepanel.js 가 넘겨 주는 것: running() current() pasted() pageDone() issues() reviewOpen() desc()
 *   showReview(on) openPage(n) confirm() leave() submit()
 */
export function initPhone(app) {
  const body = document.body;
  body.classList.add('phone');
  $('phoneCss').media = 'all';

  let tab = 'book'; // book | fix
  let editor = null; // {tabId, info}
  let book = null; // 지금 책 기록
  let check = 0; // 검수에서 연 쪽
  let checkAt = 'top';
  let view = 'both'; // 마이픽 편집 화면에서 보이는 것: 둘 다 | 원본 사진 | 글
  let opened = false; // 편집 화면이 열려 있음
  let sent = ''; // 방금 제출한 책 이름

  // ---------------------------------------------------------------- 뼈대
  const head = el('header');
  head.id = 'phHead';
  const nav = el('nav', 'ph-tabs');
  nav.setAttribute('aria-label', '화면');
  const tabs = {
    book: button('', '책 고르기', () => goBook()),
    fix: button('', '교정', () => goFix()),
    review: button('', '검수', () => goReview()),
  };
  tabs.review.append($('reviewBadge'));
  nav.append(tabs.book, tabs.fix, tabs.review);
  head.append($('brand'), nav, $('btnOpenSettings'));

  // 검수에서 연 쪽의 머리: ‹ 목록 · 153쪽 · 1/3
  const step = el('header');
  step.id = 'phStep';
  const stepBack = button('ph-to', '', () => app.leave());
  stepBack.innerHTML = `${svg(BACK)}목록`;
  const stepPage = el('b');
  const stepNth = el('i');
  step.append(stepBack, stepPage, stepNth);
  body.prepend(head, step);

  const slot = el('div');
  slot.id = 'phSlot';

  const run = el('div');
  run.id = 'phRun';
  run.setAttribute('role', 'img');
  const line = el('div');
  line.id = 'phLine';
  const lineName = el('b');
  const lineWhat = el('span', 'ph-what');
  const lineEnd = el('span', 'ph-end');
  line.append(lineName, lineWhat, $('stepLine'), $('wait'), lineEnd);

  const viewPick = () => {
    const g = el('div', 'ph-view');
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', '마이픽에서 볼 것');
    for (const [v, t] of [['both', '둘 다'], ['photo', '원본'], ['text', '글']]) {
      const b = button('', t, () => { view = v; checkAt = 'top'; paint(); });
      b.dataset.view = v;
      g.append(b);
    }
    return g;
  };
  const tools = el('div');
  tools.id = 'phTools';
  tools.append($('btnAuto'), $('btnApply'), $('tgToc'), viewPick());
  const pageBox = document.querySelector('.pg');
  tools.append(pageBox);

  const marks = el('ol');
  marks.id = 'phMarks';
  const okBtn = button('pill white ph-big', '', () => app.confirm());
  okBtn.id = 'phOk';
  const checkRow = el('div', 'ph-two ph-check');
  checkRow.append(viewPick(), okBtn);

  const two = el('div', 'ph-two ph-go');
  $('btnReview').replaceChildren('검수하기');
  two.append($('btnAnalyze'), $('btnReview'));

  const web = el('div');
  web.id = 'phWeb';
  const nb = (d, t, f) => { const b = button('', '', f); b.innerHTML = svg(d) + t; return b; };
  web.append(nb(BACK, '뒤로', () => platform.phone.back()), nb(RELOAD, '새로고침', () => platform.phone.reload()));
  // 테스트 앱에만: 마이픽 배정 없이 예시 쪽으로 교정해 보는 화면
  if (TEST_APP) web.append(nb(TRY, '테스트', () => platform.tabs.create({ url: platform.runtime.getURL('practice/practice.html?start=1') })));

  const foot = el('div');
  foot.id = 'phFoot';
  foot.append(run, $('tocAlert'), $('grabLine'), $('progress'), $('error'), line, marks, $('dw'), tools, two, checkRow, web);

  // 화면에 안 나오지만 다른 코드가 쓰는 것
  const spare = el('div');
  spare.hidden = true;
  spare.append($('pageDot'), $('nonePage'), $('btnReviewed'), $('btnSheetBack'));

  $('work').replaceChildren(slot, $('workMain'), foot, spare);
  $('workMain').replaceChildren($('result'), $('why'), $('liveWarn'), $('notes'));

  // 검수 목록: 셈과 정렬은 아래, 그 밑에 다음에 누를 버튼
  const sheetFoot = el('div');
  sheetFoot.id = 'phSheetFoot';
  const count = el('div', 'rv-nums');
  const sheetGo = button('pill white ph-big', '', () => (sheetGo.dataset.page ? app.openPage(Number(sheetGo.dataset.page)) : app.submit()));
  const sheetHd = document.querySelector('.sheet-hd');
  sheetHd.prepend(count);
  const sheetErr = el('div', 'alert error');
  sheetFoot.append(sheetErr, sheetHd, sheetGo);
  const end = el('div');
  end.id = 'phEnd';
  $('sheet').prepend(end);
  $('sheet').append(sheetFoot);

  // 설정: 접힌 칸 없이 한 화면에 이어서, 계정 지우기는 맨 끝
  document.querySelector('.set-tab[data-tab="setCheck"]').textContent = '교정 설정'; // 작업 화면의 "교정", "검수"와 다른 곳이라 다른 말
  $('moreBox').classList.add('open');
  document.querySelector('.srow:has([data-fold="moreBox"])').hidden = true;
  $('setCheck').append($('moreBox'));
  const notes = button('x-row', '패치노트', () => window.__siloOpenNotes());
  notes.append(el('span', 'note', APP_VERSION));
  const update = button('x-row', '', () => platform.phone.install());
  update.hidden = true;
  $('setAcct').append(notes, update, document.querySelector('.srow:has([data-fold="deleteBox"])'), $('deleteBox'));
  platform.phone.onUpdate.addListener((v) => {
    update.hidden = false;
    update.replaceChildren('새 버전', el('span', 'note', `${v} 설치`));
  });

  // ---------------------------------------------------------------- 화면 고르기
  const siteTabs = async () => platform.tabs.query({});
  async function goBook() {
    if (app.reviewOpen()) await app.showReview(false);
    tab = 'book';
    paint();
    const all = await siteTabs();
    const other = all.find((t) => !isEditor(t));
    if (other) await platform.tabs.update(other.id, { active: true });
    else if (all[0] && !app.running()) {
      await platform.scripting.executeScript({ target: { tabId: all[0].id }, world: 'MAIN', func: pageOpenUrl, args: [LIST_URL] });
    }
  }
  async function goFix() {
    if (app.reviewOpen()) await app.showReview(false);
    const eds = (await siteTabs()).filter(isEditor);
    const t = eds.find((x) => x.id === editor?.tabId) || eds.at(-1); // 테스트 화면과 진짜 편집 화면이 같이 열려 있으면 보던 것으로
    if (!t) return;
    tab = 'fix';
    sent = '';
    paint();
    await platform.tabs.update(t.id, { active: true });
  }
  async function goReview() {
    await goFix();
    await app.showReview(true);
    paint();
  }

  /** 앞에 나온 마이픽 창이 편집 화면이면 교정으로, 아니면 책 고르기로 (책을 고르면 편집 화면이 새 창으로 뜬다) */
  async function follow() {
    const all = await siteTabs();
    const act = all.find((t) => t.active);
    opened = all.some(isEditor);
    if (!opened && !app.running()) { editor = null; book = null; check = 0; }
    if (isEditor(act)) {
      if (tab !== 'fix') { tab = 'fix'; sent = ''; }
    } else if (act && !app.running()) {
      tab = 'book';
      check = 0;
      if (app.reviewOpen()) await app.showReview(false);
    }
    paint();
  }
  platform.tabs.onActivated.addListener(() => { follow().catch(() => {}); });
  platform.tabs.onUpdated.addListener((id, change) => {
    if (change.status !== 'complete') return;
    applied = ''; // 새 쪽: 모습을 다시 얹음
    follow().catch(() => {});
  });

  // ---------------------------------------------------------------- 마이픽 자리와 모습
  let placed = '';
  let queued = false;
  const covered = () => /(^|\s)(auth-open|splashing|settings-open|patchNotes-open|review-open)(\s|$)/.test(body.className)
    || !!document.querySelector('dialog[open]') || !$('cropModal').classList.contains('hidden');
  function place() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      const r = slot.getBoundingClientRect();
      const show = !covered() && r.height > 0;
      const s = JSON.stringify(show ? { show, x: r.left, y: r.top, w: r.width, h: r.height } : { show });
      if (s === placed) return;
      placed = s;
      platform.phone.place(JSON.parse(s));
    });
  }
  new ResizeObserver(place).observe(slot);
  new MutationObserver(place).observe(body, { attributes: true, attributeFilter: ['class', 'data-ph'] });
  for (const d of [...document.querySelectorAll('dialog'), $('cropModal')]) new MutationObserver(place).observe(d, { attributes: true, attributeFilter: ['open', 'class'] });

  let applied = '';
  function dressSite(phase) {
    if (!editor || phase === 'book') return;
    const o = { view, bar: phase === 'idle', at: phase === 'check' ? checkAt : 'top' };
    const k = `${editor.tabId}:${editor.info.currPage}:${JSON.stringify(o)}`;
    if (k === applied) return;
    applied = k;
    platform.scripting.executeScript({ target: { tabId: editor.tabId }, world: 'MAIN', func: pagePhone, args: [o] }).catch(() => { applied = ''; });
  }
  platform.phone.siteScript(`(${pagePhone})(null)`);

  // ---------------------------------------------------------------- 그리기
  const phaseNow = () => {
    if (tab === 'book') return 'book';
    if (app.running()) return 'busy';
    if (check) return 'check';
    const c = app.current();
    return c && !c.reviewing && !app.pasted() ? 'done' : 'idle';
  };
  const range = () => {
    const { minPage: a, maxPage: b } = editor?.info || {};
    return Number.isFinite(b) ? Number.isFinite(a) ? `${a}~${b}쪽` : `${b}쪽까지` : '';
  };
  const title = () => String(editor?.info.bookInfo || '').split('\n')[0] || '마이픽 책';
  const hasPages = () => Object.keys(book?.pages || {}).length > 0;
  const allDone = () => {
    const { minPage: a, maxPage: b } = editor?.info || {};
    if (!Number.isFinite(a) || !Number.isFinite(b) || !book) return false;
    for (let n = a; n <= b; n++) if (!book.pages[n]) return false;
    return true;
  };

  function paint() {
    if (app.running()) check = 0;
    const phase = phaseNow();
    const info = editor?.info;
    body.dataset.ph = phase;
    const review = app.reviewOpen();
    const at = review ? 'review' : tab;
    for (const [k, b] of Object.entries(tabs)) { if (k === at) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
    tabs.fix.disabled = !editor && !opened;
    tabs.review.disabled = !editor || app.running() || !hasPages(); // 볼 쪽은 교정이 끝나야 열린다
    for (const b of document.querySelectorAll('.ph-view button')) b.setAttribute('aria-pressed', String(b.dataset.view === view));

    // 한 줄: 무슨 책, 어디까지 / 교정 중이면 지금 쪽과 하는 일
    const stepping = $('result').dataset.state === 'busy';
    const stopping = $('btnAnalyze').classList.contains('stopping');
    $('stepLine').hidden = phase !== 'busy' || !stepping || stopping;
    lineWhat.hidden = phase !== 'busy' || !$('stepLine').hidden;
    lineWhat.textContent = stopping ? '이 쪽까지만 하고 멈춰요' : $('progress').classList.contains('hidden') ? '다음 쪽으로 넘어가는 중' : '';
    line.classList.toggle('sent', phase === 'book');
    if (phase === 'book') {
      line.hidden = !sent;
      lineName.textContent = sent;
      lineEnd.innerHTML = `${CHECK}제출함`;
    } else if (info) {
      line.hidden = phase === 'check';
      lineName.textContent = phase === 'busy' ? `${info.currPage}쪽` : title();
      const nth = Number.isFinite(info.minPage) ? `${info.currPage - info.minPage + 1}/${info.maxPage - info.minPage + 1}` : `${info.currPage}/${info.maxPage}`;
      const tail = phase === 'done' ? `${info.currPage}쪽 결과` : allDone() ? '교정 끝' : leftText(info.remainingSec);
      lineEnd.textContent = phase === 'busy' ? nth : [range(), tail].filter(Boolean).join(' · ');
    } else line.hidden = true;

    const cells = phase === 'busy' && info ? runCells(info.minPage, info.maxPage, book?.pages, info.currPage) : [];
    run.hidden = !cells.length;
    run.replaceChildren(...cells.map((c) => el('span', c)));
    if (cells.length) run.setAttribute('aria-label', `${cells.length}쪽 가운데 ${cells.indexOf('now') + 1}번째`);

    // 다음에 누를 버튼 하나만 흰색: 지금 쪽이 이미 교정한 쪽이면 검수하기
    if (phase === 'idle' || phase === 'done') $('btnReview').classList.toggle('sec', !(app.pageDone() || app.pasted()) || ['btnAnalyze', 'btnApply'].some((id) => $(id).classList.contains('white')));
    if (phase === 'check') paintCheck();
    dressSite(phase);
    place();
  }

  /** 검수에서 연 쪽: 원본 바로 밑에 볼 말과 이유 */
  function paintCheck() {
    const c = app.current();
    if (!c || !book) return;
    const flagged = Object.entries(book.pages).filter(([, r]) => r.issues?.length);
    const left = sortReview(book.pages, { desc: app.desc() });
    const seen = flagged.filter(([, r]) => r.reviewed).length;
    const again = !!book.pages[check]?.reviewed;
    stepPage.textContent = `${check}쪽`;
    stepNth.textContent = again ? '확인함' : `${Math.min(seen + 1, flagged.length)}/${flagged.length}`;
    okBtn.textContent = left.filter((x) => x.n !== check).length ? '확인하고 다음 쪽' : '확인하고 검수 마치기';
    const list = markList(c.text, app.issues());
    let k = 0;
    let boxed = false;
    marks.replaceChildren(...list.map((m) => {
      const li = el('li', m.red ? '' : 'warn');
      li.append(m.word ? el('i', '', String(++k)) : el('i', 'pt'));
      const t = el('span');
      if (m.word) t.append(m.before, el('mark', '', m.word), m.after);
      else t.append(m.page ? '쪽 번호' : m.why);
      li.append(t);
      if (m.word || m.page) li.append(el('small', '', m.why));
      if (m.page && !boxed) { boxed = true; li.append(pageBox); li.classList.add('has-pg'); }
      return li;
    }));
    if (!boxed) tools.append(pageBox);
    marks.hidden = !list.length;
  }

  // 로그인: 저장된 계정이 있으면 고르기부터, "다른 계정으로 로그인"을 누르면 직접 넣는 칸
  const other = button('', '', () => { body.classList.add('ph-other'); $('loginId').value = ''; $('loginId').focus(); });
  other.id = 'phOther';
  other.innerHTML = `<span class="avatar">${svg('M12 5v14M5 12h14')}</span>다른 계정으로 로그인`;
  $('gateLogin').append(other);
  const acct = el('div');
  acct.id = 'phAcct';
  const toList = button('ph-to', '', () => { $('forgotBack').click(); body.classList.remove('ph-other'); });
  toList.innerHTML = `${svg(BACK)}계정`;
  acct.append(toList);
  document.querySelector('.auth-card').prepend(acct);
  const classes = () => {
    const c = body.classList;
    const pick = c.contains('has-saved') && !c.contains('ph-other');
    if (c.contains('ph-pick') !== pick) c.toggle('ph-pick', pick);
    if (!c.contains('auth-open') && c.contains('ph-other')) c.remove('ph-other');
    head.inert = /auth-open|settings-open|patchNotes-open/.test(body.className);
  };
  new MutationObserver(classes).observe(body, { attributes: true, attributeFilter: ['class'] });
  classes();

  // 글자판이 올라와 화면이 낮아진 동안: 이유를 한 줄로 줄여 고칠 자리를 넓힘
  let tall = innerHeight;
  const fit = () => { tall = Math.max(tall, innerHeight); body.classList.toggle('kb', innerHeight < tall * 0.78); };
  addEventListener('resize', fit);
  new MutationObserver(paint).observe($('result'), { attributes: true, attributeFilter: ['data-state'] });

  /** 안드로이드의 뒤로 가기. 앱이 이 답을 보고 'site'면 마이픽을 뒤로, 'out'이면 앱을 내린다 */
  window.__siloBack = () => {
    const dlg = document.querySelector('dialog[open]');
    if (dlg) { dlg.close(); return 'done'; }
    if (!$('cropModal').classList.contains('hidden')) { document.querySelector('#cropModal button.icon, #cropModal .pill')?.click(); return 'done'; }
    if (body.classList.contains('auth-open') && body.classList.contains('ph-other') && body.classList.contains('has-saved')) { toList.click(); return 'done'; }
    if (body.classList.contains('auth-open') || body.classList.contains('splashing')) return 'out';
    if (body.classList.contains('patchNotes-open')) { $('btnCloseNotes').click(); return 'done'; }
    if (body.classList.contains('settings-open')) { $('btnCloseSettings').click(); return 'done'; }
    if (app.reviewOpen()) { goFix(); return 'done'; }
    if (tab === 'book') return 'site';
    if (check) { app.leave(); return 'done'; }
    return 'out';
  };

  paint();
  return {
    paint,
    /** 편집 화면을 새로 읽음 (없으면 null) */
    onStatus(st) {
      if (st) {
        editor = { tabId: st.tab.id, info: st.info };
        book = st.book;
        if (check && st.info.currPage !== check) check = 0;
      }
      paint();
      follow().catch(() => {});
    },
    onBook(b) { book = b; paint(); },
    /** 검수에서 쪽을 엶 */
    onCheck(n, tabNow, info) {
      check = n;
      editor = { tabId: tabNow.id, info };
      view = 'both';
      checkAt = app.issues().some((it) => it.quote) || !app.issues().some((it) => /쪽 번호/.test(it.text)) ? 'top' : 'bottom';
      paint();
    },
    onMoving(n) { if (app.reviewOpen()) sheetGo.textContent = `${n}쪽으로 가는 중`; },
    onBusy(on) { okBtn.disabled = on; sheetGo.disabled = on; stepBack.disabled = on; },
    /** 검수 목록 한 줄: 볼 낱말과 이유를 번호와 함께, 확인한 쪽은 표시만 */
    onRow(row, rec) {
      const ul = row.querySelector('.rv-reasons');
      const list = markList(rec.text || '', rec.issues || []);
      if (ul && list.length) {
        ul.classList.add('ph-why');
        ul.replaceChildren(...list.slice(0, ul.children.length).map((m, i) => {
          const li = el('li', m.red ? '' : 'warn');
          const t = el('span');
          if (m.word) t.append(el('mark', '', m.word));
          t.append(el('small', '', m.page ? '쪽 번호가 맞는지 확인해 주세요' : m.why));
          li.append(el('i', '', list.length > 1 ? String(i + 1) : ''), t);
          return li;
        }));
      }
      const ok = row.querySelector('.rv-ok');
      if (rec.reviewed) { const s = el('span', 'ph-st'); s.innerHTML = `${CHECK}확인함`; ok.replaceWith(s); } else ok.remove();
      row.insertAdjacentHTML('beforeend', '<svg class="pick-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>');
    },
    /** 저장한 로그인이 안 맞음: 직접 넣는 칸으로 */
    typeLogin() { body.classList.add('ph-other'); },
    endCheck() { check = 0; view = 'both'; paint(); },
    /** 붙여넣은 뒤에는 마이픽에 들어간 글을 보여 줌 */
    onPasted() { view = 'both'; paint(); },
    onError(text) {
      sheetErr.textContent = app.reviewOpen() ? text : '';
      if (text && sheetGo.dataset.page) sheetGo.textContent = `${sheetGo.dataset.page}쪽부터 보기`;
    },
    /** 검수 목록을 다 그린 뒤: 셈, 다음 버튼, 다 봤으면 제출할 차례 */
    onReview(b, info) {
      book = b;
      editor = { tabId: editor?.tabId, info };
      const left = sortReview(b.pages, { desc: app.desc() });
      const red = left.filter((x) => x.tier === 1).length;
      const links = (b.links || []).filter((l) => !l.done).length;
      const num = (cls, label, n) => { const s = el('span', cls, `${label} `); s.append(el('b', '', `${n}쪽`)); return s; };
      count.replaceChildren(...(left.length ? [num('nr', '꼭 확인', red), num('ny', '참고', left.length - red)] : []));
      sheetHd.hidden = !left.length;
      const finished = !left.length && !links;
      sheetGo.hidden = !left.length && !!links;
      sheetGo.textContent = left.length ? `${left[0].n}쪽부터 보기` : '제출하기';
      if (left.length) sheetGo.dataset.page = left[0].n; else delete sheetGo.dataset.page;
      end.hidden = !finished;
      const seen = Object.values(b.pages).filter((r) => r.issues?.length).length;
      const ok = el('span', 'ph-ok');
      ok.innerHTML = `${CHECK}${seen ? `${seen}쪽 확인함` : '확인할 쪽 없음'}`;
      end.replaceChildren(el('b', '', title()), ok, el('small', '', [range(), leftText(info.remainingSec)].filter(Boolean).join(' · ')));
      document.querySelector('#reviewPages .rv-row:not(.done)')?.classList.add('next');
      paint();
    },
    /** 제출함: 책 고르기로, 방금 낸 책은 아래 한 줄로 */
    async onSent() {
      const name = title();
      check = 0;
      await app.showReview(false);
      await goBook();
      sent = name;
      paint();
    },
  };
}
