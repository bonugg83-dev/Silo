// 연습 페이지: 마이픽 편집 화면(make_book.html)을 흉내 낸다.
// 사이트로는 아무것도 보내지 않는다. 저장·그림 올리기·목차는 이 컴퓨터 안에서 흉내 낸다.
// 도우미 패널은 실제 사이트에서 쓰는 함수(lib/page.js)를 이 페이지 안에서 그대로 실행한다.
import platform from '../lib/platform.js';
import { tocKey } from '../lib/profiles.js';
import { EXAMPLES, EXAMPLE_BOOK } from './examples/examples.js';
import {
  pageRead, pageFetchImage, pageFetchToc, pageFetchOriginal, pageUploadCrop, pageApply, pageSave, pageGoto, pageSubmit, pagePhone,
} from '../lib/page.js';

const $ = (id) => document.getElementById(id);
const FNS = { pageRead, pageFetchImage, pageFetchToc, pageFetchOriginal, pageUploadCrop, pageApply, pageSave, pageGoto, pageSubmit };
const BOOK_IDX = '0';
const K_SAVED = 'practice:saved';
const K_CUSTOM = 'practice:custom';
const K_DEADLINE = 'practice:deadline';


const store = {
  async get(key, def) { const r = await platform.storage.local.get(key); return r[key] ?? def; },
  async set(key, val) { await platform.storage.local.set({ [key]: val }); },
};

const escHtml = (l) => String(l).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const samples = EXAMPLES.map((s) => ({
  ...s, src: platform.runtime.getURL(`practice/examples/${s.file}`), ocr: s.ocr.map(escHtml).join('<br>'), book: EXAMPLE_BOOK,
}));

const params = new URLSearchParams(location.search);
const START = params.has('start'); // 핸드폰: 예시를 고르고 시작하는 첫 화면
let pages = [];
let pageNo = 1;
let page = null;

// ---------- 편집기 흉내 (CKEditor 4의 content 인스턴스) ----------
window.CKEDITOR = {
  instances: {
    content: {
      _data: '',
      getData() { return this._data; },
      setData(d, opt) {
        this._data = String(d);
        showPreview();
        setTimeout(() => opt && opt.callback && opt.callback(), 30);
      },
      updateElement() { $('content').value = this._data; },
    },
  },
};
function showPreview() {
  const html = window.CKEDITOR.instances.content._data;
  // 연습 화면 보기용: 편집기 데이터를 그대로 그린다 (스크립트는 확장 프로그램 보안 정책상 실행되지 않음)
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  doc.querySelectorAll('script, iframe, object').forEach((n) => n.remove());
  $('preview').replaceChildren(...doc.body.firstChild.childNodes);
  $('content').value = html;
}
$('content').addEventListener('input', () => { window.CKEDITOR.instances.content._data = $('content').value; showPreview(); });
// 진짜 편집기처럼 글을 눌러 바로 고침
$('preview').addEventListener('input', () => { window.CKEDITOR.instances.content._data = $('preview').innerHTML; $('content').value = $('preview').innerHTML; });

// 사이트의 쪽 이동 막대(슬라이더): 맡은 쪽이 몇 쪽부터 몇 쪽까지인지 lib/page.js 가 여기서 읽음
window.jQuery = () => ({ slider: (_, k) => (k === 'min' ? 1 : Math.max(1, pages.length)), off() {} });

// ---------- 사이트 주소 흉내 ----------
const realFetch = window.fetch.bind(window);
let tocImage = '';
window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href);
  if (url.origin === location.origin) {
    if (url.pathname === '/upload/book/file.php') return realFetch(page.src);
    if (url.pathname === '/module/book/cropbox_upload_proc.php') {
      // 실제로 올리지 않고, 잘린 그림을 그대로 그림 주소로 쓴다
      const crop = init.body && init.body.get ? init.body.get('crop_file') : '';
      if (!/^data:image\//.test(crop || '')) return json({ result: 400, message: '그림이 없어요' });
      return json({ result: 200, img_path: crop });
    }
    if (url.pathname === '/module/book/table_of_content.php') {
      return new Response(`<html><body><div class="feed_wrap"><h1>목차</h1><div><img src="${tocImage}"></div></div></body></html>`,
        { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
  }
  return realFetch(input, init);
};
const json = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });

function makeTocImage() {
  const lines = ['차례', '', '1부 느린 강 ···································· 149', '    1. 강가의 작은 도서관 ···················· 151', '2부 목소리를 모으는 사람들 ·········· 155'];
  const c = document.createElement('canvas');
  c.width = 900;
  c.height = 80 + lines.length * 48;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#111';
  lines.forEach((t, i) => {
    g.font = i === 0 ? 'bold 34px "Malgun Gothic", sans-serif' : '26px "Malgun Gothic", sans-serif';
    g.fillText(t, 40, 60 + i * 48);
  });
  return c.toDataURL('image/png');
}

// ---------- 저장 흉내 ----------
window.saveGo = function saveGo(gubun) {
  window.CKEDITOR.instances.content.updateElement();
  const v = $('content').value;
  if (v.indexOf('&gt;') > -1 || v.indexOf('&lt;') > -1) { alert('산괄호(</>), 부등호 기호는 유니코드를 사용해 주세요.'); return false; }
  if (!$('none_page').checked && !$('page_num').value.trim()) { alert('페이지번호를 입력해 주세요.'); return false; }
  if (gubun === 'next' && pageNo >= pages.length) { alert('다음 페이지가 없습니다.'); return false; }
  setTimeout(async () => {
    const saved = await store.get(K_SAVED, {});
    saved[pageNo] = { content: v, pageNum: $('page_num').value, none: $('none_page').checked, at: Date.now() };
    await store.set(K_SAVED, saved);
    if (gubun === 'next') {
      // lib/page.js pageSave 는 쪽이 넘어갈 때(pagehide) 답하는데, 앱에서는 넘어가며 보낸 답이 사라질 수 있어 조금 먼저 알림
      window.dispatchEvent(new Event('pagehide'));
      setTimeout(() => goTo(pageNo + 1), 150);
    } else alert(gubun === 'complete' ? '제출 되었습니다. (테스트라 마이픽으로는 보내지 않았어요)' : '저장 되었습니다.');
  }, 300);
  return undefined;
};
function goTo(n) {
  location.href = `practice.html?idx=${BOOK_IDX}&book_page=${n}`;
}
$('btnTemp').addEventListener('click', () => window.saveGo('temp'));
$('btnNext').addEventListener('click', () => window.saveGo('next'));
$('btnPrev').addEventListener('click', () => { if (pageNo > 1) goTo(pageNo - 1); });

// ---------- 남은 시간 ----------
async function startTimer() {
  let deadline = await store.get(K_DEADLINE, 0);
  if (!deadline || deadline < Date.now()) {
    deadline = Date.now() + 3 * 3600 * 1000;
    await store.set(K_DEADLINE, deadline);
  }
  const tick = () => {
    const s = Math.max(0, Math.floor((deadline - Date.now()) / 1000));
    const p = (n) => String(n).padStart(2, '0');
    document.querySelector('.time').textContent = `${p(Math.floor(s / 3600))}시간 ${p(Math.floor((s % 3600) / 60))}분 ${p(s % 60)}초`;
  };
  tick();
  setInterval(tick, 1000);
}

// ---------- 내 원본 넣기 ----------
async function fileToJpeg(file, maxSide = 2000) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88);
}
$('btnAddCustom').addEventListener('click', async () => {
  const files = Array.from($('customFile').files || []);
  if (!files.length) { $('customMsg').textContent = '이미지를 먼저 골라 주세요.'; return; }
  $('customMsg').textContent = '넣는 중…';
  const custom = await store.get(K_CUSTOM, []);
  const ocr = $('customOcr').value.replace(/\r\n?/g, '\n').split('\n')
    .map((l) => l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')).join('<br>');
  for (const [i, f] of files.entries()) {
    try {
      custom.push({ src: await fileToJpeg(f), ocr: i === 0 ? ocr : '', pageNum: i === 0 ? $('customPageNum').value.trim() : '', label: `내 쪽: ${f.name}` });
    } catch (e) {
      $('customMsg').textContent = `${f.name}을 읽지 못했어요: ${e.message}`;
      return;
    }
  }
  await store.set(K_CUSTOM, custom);
  $('customMsg').textContent = `${files.length}장을 넣었어요.`;
  $('customFile').value = '';
  $('customOcr').value = '';
  $('customPageNum').value = '';
  await init(false);
});
// ---------- 테스트 묶음 가져오기 ----------
// 파일 모양: { type: 'silo-test-pack', version: 1, name, pages: [{ label, pageNum, image: 'data:image/…', ocr: ['줄', …], book?: { title, author, publisher } }] }
function packToPages(pack) {
  if (!pack || pack.type !== 'silo-test-pack' || !Array.isArray(pack.pages)) throw new Error('Silo 테스트 묶음 파일이 아니에요.');
  const name = String(pack.name || '테스트 묶음');
  return pack.pages.map((p, i) => {
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(p?.image || '')) throw new Error(`${i + 1}번째 쪽 이미지가 없어요.`);
    const ocr = Array.isArray(p.ocr) ? p.ocr : String(p.ocr || '').replace(/\r\n?/g, '\n').split('\n');
    return {
      src: p.image, ocr: ocr.map(escHtml).join('<br>'), pageNum: String(p.pageNum ?? ''),
      label: `${name}: ${p.label || `${i + 1}번째 쪽`}`, pack: name, book: p.book || pack.book || null,
    };
  });
}
$('btnImportPack').addEventListener('click', async () => {
  const f = $('packFile').files?.[0];
  if (!f) { $('packMsg').textContent = '묶음 파일을 먼저 골라 주세요.'; return; }
  $('packMsg').textContent = '가져오는 중…';
  try {
    const add = packToPages(JSON.parse(await f.text()));
    const old = await store.get(K_CUSTOM, []);
    // 같은 묶음을 다시 가져오면 바꿔 넣음 (그 쪽들의 저장 내용은 지움)
    const keep = old.filter((c) => c.pack !== add[0]?.pack);
    if (keep.length !== old.length) await store.set(K_SAVED, {});
    await store.set(K_CUSTOM, [...keep, ...add]);
    // 가져온 첫 쪽으로 넘어가면(페이지를 다시 읽음) 안내를 다시 보여 줌
    try { sessionStorage.setItem('packMsg', `${add.length}쪽을 가져왔어요.`); } catch {}
    goTo(samples.length + keep.length + 1);
  } catch (e) {
    $('packMsg').textContent = `가져오지 못했어요: ${e.message}`;
  }
});

// 쪽마다 책 정보가 다르면 (가져온 묶음) 오른쪽 책 정보 칸도 바꿔 보여 줌
const defaultInfoHtml = document.querySelector('.makeInfor').innerHTML;
function showBookInfo(book) {
  const box = document.querySelector('.makeInfor');
  if (!book?.title) { box.innerHTML = defaultInfoHtml; return; }
  box.innerHTML = '';
  const h = document.createElement('h2');
  h.textContent = `${book.title} (테스트)`;
  const ul = document.createElement('ul');
  for (const [k, v] of [['지은이', book.author], ['출판사', book.publisher]]) {
    if (!v) continue;
    const li = document.createElement('li');
    li.textContent = `${k} : ${v}`;
    ul.append(li);
  }
  box.append(h, ul);
}

function renderCustomList(samplesCount, custom) {
  const ul = $('customList');
  ul.innerHTML = '';
  custom.forEach((c, i) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = `practice.html?idx=${BOOK_IDX}&book_page=${samplesCount + i + 1}`;
    a.textContent = `${samplesCount + i + 1}번째 쪽 · ${c.label}`;
    const del = document.createElement('button');
    del.textContent = '지우기';
    del.addEventListener('click', async () => {
      const list = await store.get(K_CUSTOM, []);
      list.splice(i, 1);
      await store.set(K_CUSTOM, list);
      const saved = await store.get(K_SAVED, {});
      delete saved[samplesCount + i + 1];
      await store.set(K_SAVED, saved);
      await init(false);
    });
    li.append(a, ' ', del);
    ul.appendChild(li);
  });
}
$('btnReset').addEventListener('click', async () => {
  if (!confirm('테스트로 저장한 내용과 남은 시간, Silo가 기억한 테스트 책 기록을 지울까요? (넣은 쪽 이미지는 남아요)')) return;
  await forget();
  goTo(1);
});
async function forget() {
  // 도우미의 책 기록은 계정마다 book:<계정 id>:<책 번호>
  const books = Object.keys(await platform.storage.local.get(null)).filter((k) => k.startsWith('book:') && k.endsWith(`:${BOOK_IDX}`));
  await platform.storage.local.remove([K_SAVED, K_DEADLINE, `book:${BOOK_IDX}`, tocKey(BOOK_IDX), ...books]);
}

// ---------- 쪽 열기 ----------
async function init(first = !START) {
  const custom = await store.get(K_CUSTOM, []);
  pages = [...samples, ...custom];
  renderCustomList(samples.length, custom);
  if (START) await showStart();
  $('pageCount').textContent = String(Math.max(1, pages.length));
  if (!first) return;
  pageNo = Math.min(Math.max(1, parseInt(params.get('book_page') || '1', 10) || 1), pages.length);
  page = pages[pageNo - 1];
  // 저장된 글까지 다 읽은 뒤에 한꺼번에: 쪽 번호가 먼저 보이면 Silo가 빈 글을 읽어 감
  const saved = (await store.get(K_SAVED, {}))[pageNo];
  $('curr_page').value = String(pageNo);
  $('curr_page').setAttribute('curr-page', String(pageNo));
  $('pageLabel').textContent = page.label || '';
  showBookInfo(page.book);
  $('book_img').src = page.src;
  $('page_num').value = saved ? saved.pageNum : (page.pageNum || '');
  $('none_page').checked = !!(saved && saved.none);
  window.CKEDITOR.instances.content._data = saved ? saved.content : (page.ocr || '');
  showPreview();
  document.title = `테스트 ${pageNo}쪽 - Silo`;
}

// ---------- 첫 화면 (핸드폰) ----------
async function showStart() {
  document.body.classList.add('start');
  document.title = '테스트 - Silo';
  const saved = await store.get(K_SAVED, {});
  $('startPages').replaceChildren(...pages.map((p, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    const img = Object.assign(document.createElement('img'), { src: p.src, alt: '' });
    const t = document.createElement('span');
    t.textContent = `${i + 1}. ${p.label}`;
    if (saved[i + 1]) t.append(Object.assign(document.createElement('small'), { textContent: '저장함' }));
    b.append(img, t);
    b.addEventListener('click', () => goTo(i + 1));
    return b;
  }));
  $('btnFresh').onclick = async () => { await forget(); goTo(1); };
}

// ---------- 도우미 패널과 연결 ----------
const me = await platform.tabs.getCurrent();
let setReady;
const ready = new Promise((r) => { setReady = r; });
platform.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.practiceCall !== true || msg.tabId !== me?.id) return undefined;
  const fn = FNS[msg.fn];
  if (!fn) { sendResponse({ ok: false, error: `알 수 없는 함수: ${msg.fn}` }); return undefined; }
  ready // 쪽을 다 읽기 전에 답하면 책 이름 자리에 처음 글('테스트 책')이 감
    .then(() => fn(...(msg.args || [])))
    .then((result) => sendResponse({ ok: true, result }), (e) => sendResponse({ ok: false, error: e?.message || String(e) }));
  return true;
});

try { const m = sessionStorage.getItem('packMsg'); if (m) { $('packMsg').textContent = m; sessionStorage.removeItem('packMsg'); } } catch {}
tocImage = makeTocImage();
await init().finally(setReady);
if (!START) {
  // 핸드폰: 진짜 편집 화면처럼 세로 폭에 맞춤 (원본과 글 가운데 하나만)
  if (platform.phone?.on) pagePhone(null);
  await startTimer();
}
