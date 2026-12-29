import platform from './lib/platform.js';
import { applyRules } from './lib/rules.js';
import {
  buildWriteMessage, buildVerifyMessage, buildBookBlock, buildTocMessage, TOC_SYSTEM_PROMPT, TOC_SCHEMA, VERIFY_SCHEMA, SPACING_RETRY,
} from './lib/prompt.js';
import { callClaude, estimateCostUsd, MODELS } from './lib/claude.js';
import { costSplit, settleGemini } from './lib/costs.js';
import {
  pageRead, pageFetchImage, pageFetchToc, pageFetchOriginal, pageUploadCrop, pageApply, pageSave, pageGoto,
  pageMypickState, pageMypickLogin, pageOpenUrl, pageMypickLogout, pageMypickWho,
  pageBookList, pageReadBookDetail, pageClaimBook, pageMyBooks, pageSubmit,
} from './lib/page.js';
import {
  parseMakingList, parseLimitHours, decidePick, explainPick, isOpen,
} from './lib/bookpick.js';
import {
  findLinks, putNoteAtMarker, removeNoteLine, markUnlinked, deriveFootnotes, isNoteOnOtherPage, softenOtherPageNotes, dropOwnNextNotes,
} from './lib/footnotes.js';
import { editorHtmlToText, downscaleImage, imageSize, displayText } from './lib/convert.js';
import { alignHeadings } from './lib/headings.js';
import { fixPageKind, tableFlags, hasSubscriptNote } from './lib/special.js';
import { parseTables } from './lib/tables.js';
import { latestBook, isDoneTodayNotice } from './lib/mypage.js';
import { pickMenu, CHECK } from './lib/menu.js';
import { pressEffect } from './lib/press.js';
import { findOmissions, suspiciousSpecial, repeatsPrevEnd } from './lib/omission.js';
import { brokenSpacing, spreadRun, brokenPages } from './lib/spacing.js';
import { APP_VERSION, BASE_VERSION } from './lib/version.js';
import { PATCH_NOTES } from './lib/patchnotes.js';
import { MAX_TIMES, wakeTimes, nextTime, timeText, timeLabel, dueWake } from './lib/waketimes.js';
import { makeWheel } from './lib/wheel.js';
import { tidyMessage, sortReview, reviewCounts } from './lib/issues.js';
import { applyFixes } from './lib/fixes.js';
import { startsInsideParen, reopenPrevEnd, pickOcr } from './lib/pagelink.js';
import {
  parseVisualBlocks, buildEditorData, existingFigures, cropImage, boxToFraction, box2dToFraction, IMAGE_KINDS, sharedFileGroups, overwrittenFigures, figureFileKey,
} from './lib/visuals.js';
import { staleBookKeys } from './lib/cleanup.js';
import { isGemini, isGeminiKey, verifyGeminiKey, geminiTierOf, isFreeTierError } from './lib/gemini.js';
import { isGpt, isGptKey, verifyGptKey } from './lib/gpt.js';
import { aiOrder, isLimitError, limitRestMs, migrateModels, normalizeAiSettings, providerOf, AI_NAME } from './lib/routing.js';
import { playSplash } from './lib/splash.js';
import {
  makeProfile, encryptKey, decryptKey, isApiKey, maskKey, checkPassword,
  bookKey, tocKey, costKey, costPagesKey, costMonthKey, geminiCostKey, geminiPagesKey, geminiMonthKey, geminiTierKey, gptCostKey, gptPagesKey, gptMonthKey, runLockKey, today, thisMonth, legacyMigration, profileDataKeys, runLockedByOther,
} from './lib/profiles.js';
import { createCloud, OfflineError, CloudError, cleanName } from './lib/cloud.js';
import { tierOf, applyTier, migratePace, LOCKED_INPUTS, TIER_LABEL } from './lib/tier.js';
import { parseSaved, findSaved, upsertSaved, removeSaved, touchSaved } from './lib/saved-logins.js';
import { PHONE, initPhone } from './lib/phone.js';
import { TEST_APP, isPracticeUrl } from './lib/practice.js';
import { pickDefaultAvatar, needsDefaultAvatar, isPhoto, photoFromFile } from './lib/avatars.js';

const $ = (id) => document.getElementById(id);
const TOC_VERSION = 2;

// 새로 쓰는 사람의 기본값 (사용자 2026-12-18): 1순위 Gemini(무료 키로 되는 모델), 2순위 Claude, 확대 끔,
// 끝나면 자동 제출 켬(새 계정만, NEW_ACCOUNT_AUTO_SUBMIT). 이미 쓰던 사람의 설정은 바꾸지 않는다(LEGACY_DEFAULTS).
const DEFAULT_SETTINGS = {
  keys: [], // 예전 버전(계정 없던 때)의 평문 키. 회원가입 때 골라 쓰면 지움
  model: 'gemini-3-flash-preview',
  priority: 'gemini',
  geminiModel: 'gemini-3-flash-preview',
  second: 'claude',
  claudeModel: 'claude-opus-5-6',
  gptModel: 'gpt-6.2-sol',
  modelRev: 2, // Gemini 기본 모델을 3 Flash로 되돌렸음 (lib/routing.js migrateModels)
  fallback: true,
  effort: 'high',
  zoom: false, // 불확실한 글자·누락 의심·작은 글씨가 있는 쪽만 위·아래 반쪽 확대본으로 다시 확인
  settingsRev: 2,
  useToc: true,
  imageMax: 2000,
  dashSpacing: 'attach',
  unitSymbols: true,
  stopOnVisuals: true,
  stopOnSpecial: true,
  stopOnPageGuess: true,
  stopOnWarnings: false,
  timeWarnMin: 20,
  showCost: true,
  runThrough: true,
  pacing: false, // 0.5.19: 기본 간격 없음 (켜면 30~55초)
  paceMinSec: 30,
  paceMaxSec: 55,
  paceRev: 2,
};
// 0.5.22 전의 기본값: 이미 저장된 설정에 칸이 비어 있으면 새 기본값 대신 이것으로 채워, 쓰던 사람의 설정이 바뀌지 않게 한다
// (priority가 없으면 model로 정함, routing.js normalizeAiSettings)
const LEGACY_DEFAULTS = { model: 'claude-opus-5-6', priority: undefined, geminiModel: undefined, claudeModel: undefined, second: undefined, gptModel: undefined, zoom: true };
const NEW_ACCOUNT_AUTO_SUBMIT = true; // 새로 가입한 계정은 이 기기에서 "끝나면 자동 제출" 켬

let settings = { ...DEFAULT_SETTINGS };
const pickNewDefaults = () => {
  const { model, priority, second, geminiModel, claudeModel, gptModel, fallback, zoom } = DEFAULT_SETTINGS;
  return { model, priority, second, geminiModel, claudeModel, gptModel, fallback, zoom };
};
let usedBefore = false; // 켤 때 이 기기에 계정이 있었음 (패치노트)
let current = null;
let phone = null; // 핸드폰 화면 (lib/phone.js). 다른 기기에서는 늘 null
let autoRunning = false;
let running = false; // 교정하기가 도는 중 (한 쪽 또는 자동모드)
let appMoving = false; // 앱이 직접 쪽을 옮기는 중 (검수 열기 등) → 쪽 따라가기 안 함
let stopReq = false; // 교정 중에 교정하기를 한 번 더 눌러 멈추기를 요청함
let abort = null;
let pasted = false; // 지금 결과를 편집기에 붙여 넣었는지 (강조를 검수로 넘길 때)

// 안내 문구에 쓰는 버튼 이름. 버튼 이름을 바꾸면 여기도 같이 바꾼다
const LABEL = { fix: '교정하기', practice: '테스트', toc: '목차' };

/**
 * 흰 버튼(강조)은 늘 하나. 교정이 도는 동안에는 네온만 (흰색 없음).
 * 자동모드: 교정하기만. 직접 할 때: 교정하기 → 붙여넣기 → 검수.
 */
// 지금 편집 화면의 쪽이 이미 교정된 쪽인지 (책 기록에 있음). 그러면 교정하기를 강조하지 않음 (다시 누르면 비용이 또 듦)
let pageDone = null; // {page, reviewed} 또는 null
function autoOn() { return $('btnAuto').getAttribute('aria-checked') === 'true'; }
function updateEmphasis() {
  const stage = running ? 'run' : (autoOn() || !current) ? 'fix' : pasted ? 'review' : 'paste';
  $('btnAnalyze').classList.toggle('white', stage === 'fix' && !pageDone);
  $('btnApply').classList.toggle('white', stage === 'paste');
  $('btnReview').classList.toggle('sec', stage !== 'review');
  phone?.paint();
}

/** 앱 안 확인 창. 취소가 먼저 포커스를 받고 Esc로 닫힌다. 고르면 true */
function ask({ title, body = '', ok = '확인', danger = false }) {
  const dlg = $('askDlg');
  $('askTitle').textContent = title;
  $('askBody').textContent = body;
  $('askOk').textContent = ok;
  $('askOk').className = `pill ${danger ? 'danger-solid' : 'white'}`;
  dlg.returnValue = '';
  return new Promise((res) => {
    dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true });
    dlg.showModal();
    $('askCancel').focus();
  });
}
// ---------- 교정자 프로필 (lib/profiles.js) ----------
let profiles = []; // platform.storage.local "profiles"
let unlocked = null; // {pid, key, gkey, okey, lastUsed} (platform.storage.session "unlock"). gkey: Gemini 키, okey: GPT 키 (넣었으면)
let runPid = ''; // 교정이 도는 동안 고정한 프로필과 키
let runKey = '';
let runGKey = '';
let runOKey = '';
const PANEL_ID = crypto.randomUUID();

const pid = () => runPid || unlocked?.pid || '';
const me = () => profiles.find((p) => p.id === pid());
/** 지금 계정의 등급 (lib/tier.js). 등급이 생기기 전 계정은 특별 계정 */
const myTier = () => tierOf(me());
// 온라인 계정 (lib/cloud.js). 로그인 세션은 platform.storage.session "cloud" 에 (브라우저를 닫으면 사라짐)
const cloud = createCloud();
let cloudSes = null; // {pid, uid, idToken, refreshToken, exp}
const online = () => (cloudSes && cloudSes.pid === pid() ? cloudSes : null);
async function keepSession() { if (cloudSes) await platform.storage.session.set({ cloud: cloudSes }); }
/** 온라인 저장: 인터넷이 안 되면 조용히 넘어감 (다음에 다시 올림) */
async function quietly(f) {
  const s = online();
  if (!s) return false;
  try { await f(s); await keepSession(); return true; } catch (e) { console.warn('온라인 저장 실패', e); return false; }
}
async function saveProfiles() {
  await platform.storage.local.set({ profiles });
  const p = me();
  if (p?.uid) quietly((s) => cloud.saveProfile(s, p));
}
/** 동그라미: 프로필 사진 → 기본 그림 → 이름 첫 글자 */
function paintAvatar(el, p) {
  if (!el) return;
  const pic = isPhoto(p?.photo) ? p.photo : p?.avatar ? platform.runtime.getURL(`avatars/${p.avatar}`) : '';
  el.style.backgroundImage = pic ? `url("${pic}")` : '';
  el.style.backgroundSize = 'cover';
  el.style.backgroundPosition = 'center';
  el.textContent = pic ? '' : (p?.displayName || p?.name || '?').trim().slice(0, 1);
}
async function setLockState(on) {
  const st = on ? { activeProfileId: unlocked.pid, lockState: { pid: unlocked.pid, unlocked: true, at: Date.now() } }
    : { lockState: { pid: (await platform.storage.local.get('activeProfileId')).activeProfileId || '', unlocked: false, at: Date.now() } };
  await platform.storage.local.set(st);
}
async function openProfile(p, apiKey, ses = null, gkey = '', mpw = '', siloPw = '', okey = '') {
  unlocked = { pid: p.id, key: apiKey, gkey, okey, mpw, lastUsed: Date.now() };
  siloPwHeld = siloPw; // 마이픽 계정이 없으면 바로 물어볼 때 다시 묻지 않게 (화면에만, 저장 안 함)
  mypickVerified = '';
  // Gemini 키만 있는 계정인데 Claude 모델이 골라져 있으면 Gemini로
  if (!apiKey && gkey && settings.priority !== 'gemini') settings = normalizeAiSettings({ ...settings, priority: 'gemini' });
  // GPT 키만 있는 계정이면 GPT로
  if (!apiKey && !gkey && okey && settings.priority !== 'gpt') settings = normalizeAiSettings({ ...settings, priority: 'gpt' });
  settings = applyTier(settings, tierOf(p)); // 일반 계정 고정값 (0.5.19부터 없음)
  await platform.storage.local.set({ settings });
  cloudSes = ses ? { ...ses, pid: p.id } : null;
  await platform.storage.session.set({ unlock: unlocked, cloud: cloudSes });
  await setLockState(true);
  await platform.storage.local.set({ lastLoginId: p.name });
  showGate(false);
  fillForms();
  showTodayCost();
  refreshStatus();
  if (cloudSes) syncCost();
  if (cloudSes) keepRecovery(p, mpw, siloPw);
  // 이름 없이 가입한 예전 계정: 로그인한 뒤 한 번 물어봄 ('나중에'를 누르면 다음 로그인 때 다시)
  if (cloudSes && !p.displayName) setTimeout(() => { if (me()?.id === p.id && !me().displayName) askName(); }, 400);
  maybeShowNotes().catch(() => {});
  afterLoginSaved(p).catch((e) => console.warn('저장한 로그인 처리 실패', e));
  afterLoginMypick(p).catch((e) => console.warn('마이픽 로그인 처리 실패', e));
  grabSchedule(5000); // 오늘 찾기가 도는 중이었으면 이어서
  if (needsDefaultAvatar(p)) setPhoto({ photo: '', avatar: pickDefaultAvatar() }).catch(() => {});
}
async function lock() {
  if (running) { msg('settingsMsg', '교정이 끝난 뒤 로그아웃할 수 있어요.'); return; }
  unlocked = null;
  cloudSes = null;
  grabSchedule();
  siloPwHeld = '';
  mypickVerified = '';
  if ($('mypickDlg').open) $('mypickDlg').close();
  await platform.storage.session.remove(['unlock', 'cloud']);
  await setLockState(false);
  setSettingsOpen(false);
  resetBox();
  showGate(true);
}
let lastTouch = 0;
function touch() {
  if (!unlocked || Date.now() - lastTouch < 20000) return;
  lastTouch = unlocked.lastUsed = Date.now();
  platform.storage.session.set({ unlock: unlocked });
}
async function restoreUnlock() {
  const r = await platform.storage.session.get(['unlock', 'cloud']);
  const u = r.unlock;
  const p = profiles.find((x) => x.id === u?.pid);
  if (u && p) { unlocked = u; cloudSes = r.cloud?.pid === u.pid ? r.cloud : null; }
  else if (u) await platform.storage.session.remove(['unlock', 'cloud']);
}

// ---------- 이 기기에 저장한 로그인 (lib/saved-logins.js) ----------
// 설정의 "이 기기에 저장"을 누른 계정만 로그인 화면 왼쪽 목록에 뜨고, 누르면 비밀번호 없이 바로 들어온다.
// 마이픽 아이디·비밀번호도 같이 저장해 두면(마이픽도 자동 로그인) 마이픽까지 로그인한다.
// 목록은 기기의 안전 저장소(platform.vault)에만 있다. 이 기기를 쓰는 사람은 누구나 목록에서 지울 수 있다.
let saved = [];
const vault = () => platform.vault || null;
async function loadSaved() {
  const v = vault();
  if (!v) { saved = []; return saved; }
  try { saved = parseSaved(await v.get()); } catch (e) { console.warn('저장한 로그인 읽기 실패', e); saved = []; }
  return saved;
}
async function storeSaved(list) {
  const v = vault();
  if (!v) throw new Error('이 기기에서는 로그인을 저장할 수 없어요.');
  await v.set(JSON.stringify(list));
  saved = list;
  renderSavedList();
}
/** 자동로그인 창의 드래그 바: 넘칠 때만 보이고, 끌면 목록이 움직임 */
function paintSavedBar() {
  const it = $('savedItems');
  const thumb = $('savedBar').firstElementChild;
  const long = it.scrollHeight > it.clientHeight + 1;
  $('savedBar').hidden = !long;
  $('savedWin').classList.toggle('long', long);
  $('savedWin').classList.toggle('more', long && it.scrollTop + it.clientHeight < it.scrollHeight - 2);
  if (!long) return;
  const track = $('savedBar').clientHeight;
  const h = Math.max(44, (track * it.clientHeight) / it.scrollHeight);
  thumb.style.height = `${h}px`;
  thumb.style.top = `${(track - h) * (it.scrollTop / (it.scrollHeight - it.clientHeight))}px`;
}
{
  const it = $('savedItems');
  const thumb = $('savedBar').firstElementChild;
  let from = null; // 끌기 시작한 자리
  it.addEventListener('scroll', paintSavedBar, { passive: true });
  new ResizeObserver(paintSavedBar).observe(it);
  thumb.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    thumb.setPointerCapture(e.pointerId);
    thumb.classList.add('on');
    from = { y: e.clientY, top: it.scrollTop };
  });
  thumb.addEventListener('pointermove', (e) => {
    if (!from) return;
    const room = $('savedBar').clientHeight - thumb.offsetHeight;
    it.scrollTop = from.top + ((e.clientY - from.y) / room) * (it.scrollHeight - it.clientHeight);
  });
  for (const t of ['pointerup', 'pointercancel']) thumb.addEventListener(t, () => { from = null; thumb.classList.remove('on'); });
}
function renderSavedList() {
  const box = $('savedList');
  if (!box) return;
  const items = $('savedItems');
  items.innerHTML = '';
  for (const e of saved) {
    const row = document.createElement('div');
    row.className = 'saved-row';
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'saved-go';
    const av = document.createElement('span');
    av.className = 'avatar';
    av.setAttribute('aria-hidden', 'true');
    paintAvatar(av, { displayName: e.name, name: e.id, color: e.color, photo: e.photo, avatar: e.avatar });
    const txt = document.createElement('span');
    txt.className = 'saved-txt';
    const nm = document.createElement('b');
    nm.textContent = e.name || e.id;
    const sub = document.createElement('span');
    sub.className = 'note';
    sub.textContent = e.mypick.auto ? `${e.id} · 마이픽도 로그인` : e.id;
    txt.append(nm, sub);
    go.append(av, txt);
    go.setAttribute('aria-label', `${e.name || e.id}(으)로 로그인`);
    go.addEventListener('click', () => quickLogin(e));
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon saved-del';
    del.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3 3 13"/></svg>';
    del.setAttribute('aria-label', `${e.name || e.id} 저장 지우기`);
    del.addEventListener('click', () => forgetSaved(e));
    row.append(go, del);
    items.append(row);
  }
  box.classList.toggle('hidden', !saved.length);
  document.body.classList.toggle('has-saved', !!saved.length);
  paintSavedBar();
}
let quickBusy = false;
async function quickLogin(e) {
  if (quickBusy) return;
  quickBusy = true;
  try {
    $('loginId').value = e.id;
    await login({ id: e.id, pw: e.pw });
    if (!unlocked && /비밀번호|LOGIN|PASSWORD/i.test($('gateMsg').textContent)) {
      gateSay('저장한 비밀번호가 맞지 않아요. 비밀번호를 넣어 로그인한 뒤 설정에서 다시 저장해 주세요.');
      phone?.typeLogin();
      $('loginPw').focus();
    }
  } finally {
    quickBusy = false;
  }
}
async function forgetSaved(e) {
  if (!(await ask({ title: `“${e.name || e.id}” 저장을 지울까요?`, body: '이 기기의 목록에서만 빠져요. 계정과 기록은 그대로이고, 다음에는 아이디와 비밀번호로 로그인하면 돼요.', ok: '지우기', danger: true }))) return;
  try { await storeSaved(removeSaved(saved, e.id)); } catch (err) { gateSay(err.message); }
}
/** 로그인한 뒤: 저장한 계정이면 목록 맨 위로 (이름·사진도 새것으로) */
async function afterLoginSaved(p) {
  await loadSaved();
  const e = findSaved(saved, p.name);
  if (!e) return;
  const name = p.displayName || p.name;
  await storeSaved(upsertSaved(touchSaved(saved, p.name), { ...e, name, color: p.color || 0, photo: p.photo || '', avatar: p.avatar || '', mypick: { auto: !!p.mypickId, id: '', pw: '' } }));
}
function renderSavedInfo() {
  const p = me();
  if (!p) return;
  const e = findSaved(saved, p.name);
  const can = !!vault();
  $('savedInfo').textContent = can ? '' : '이 기기에서는 쓸 수 없어요';
  $('autoLoginSw').setAttribute('aria-checked', String(!!e));
  $('autoLoginSw').disabled = !can;
  $('btnSaveDeviceGo').disabled = !can;
  $('saveSiloPwFld').classList.toggle('hidden', !!e);
  renderMypickInfo();
}
async function saveDevice() {
  const p = me();
  if (!p) return;
  const cur = findSaved(saved, p.name);
  let pw = $('saveSiloPw').value;
  if (!cur || pw) {
    if (!pw) { fieldErr('saveDeviceBox', 'Silo 비밀번호를 넣어 주세요.'); return; }
    if (!(await unlockKeys(p, pw))) { fieldErr('saveDeviceBox', 'Silo 비밀번호가 맞지 않아요.'); return; }
  } else pw = cur.pw;
  try {
    // 마이픽 아이디·비밀번호는 계정(서버)에 있으므로 여기에는 Silo 로그인만
    await storeSaved(upsertSaved(saved, { id: p.name, name: p.displayName || p.name, color: p.color || 0, photo: p.photo || '', avatar: p.avatar || '', pw, mypick: { auto: !!p.mypickId, id: '', pw: '' } }));
  } catch (e) {
    fieldErr('saveDeviceBox', `저장하지 못했어요: ${e.message || e}`);
    return;
  }
  $('saveSiloPw').value = '';
  toggleBox('saveDeviceBox', null, false);
  renderSavedInfo();
  msg('settingsMsg', p.mypickId ? '자동로그인을 켰어요. 다음부터 로그인 화면에서 누르면 마이픽까지 로그인해요.' : '자동로그인을 켰어요. 다음부터 로그인 화면에서 누르기만 하면 돼요.');
}
async function forgetDevice() {
  const p = me();
  if (!p) return;
  try { await storeSaved(removeSaved(saved, p.name)); } catch (e) { msg('settingsMsg', e.message); return; }
  toggleBox('saveDeviceBox', null, false);
  renderSavedInfo();
  msg('settingsMsg', '자동로그인을 껐어요.');
}

// ---------- 마이픽 계정 (Silo 계정 하나에 마이픽 계정 하나) ----------
// 계정 문서에 마이픽 아이디(mypickId)와 Silo 비밀번호로 잠근 마이픽 비밀번호(menc)를 둔다. 어느 기기에서나 같음.
// 넣을 때는 마이픽에 실제로 로그아웃 → 로그인해 보고 맞을 때만 저장한다.
// 일반 계정: 한 번 묶은 마이픽 아이디는 못 바꾸고(서버 규칙도 막음), 교정하기 전에 앱이 그 마이픽으로 직접 로그인한
//   상태인지 본다. 누가 사이트에서 로그아웃·다른 아이디로 로그인하면(로그인·로그아웃 주소로 가면) 다시 로그인한다.
//   → 남이 저장된 목록으로 들어와 자기 마이픽으로 바꿔 이 계정의 AI 키로 교정할 수 없음
const MYPICK_HOME = 'https://www.mypickebook.org/';
const MYPICK_LOGIN_URL = 'https://www.mypickebook.org/member/login.html';
const MYPICK_RE = /^https:\/\/(www\.)?mypickebook\.org\//;
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
let mypickBusy = 0;       // 앱이 직접 마이픽 로그인·로그아웃하는 중 (그동안 주소가 바뀌어도 사용자가 한 것으로 보지 않음)
let mypickQuietUntil = 0; // 끝난 뒤 늦게 오는 주소 바뀜도 잠깐은 무시
let mypickVerified = '';  // 앱이 이 Silo 계정(pid)의 마이픽으로 직접 로그인한 상태면 그 pid
let siloPwHeld = '';      // 방금 로그인할 때 쓴 Silo 비밀번호 (마이픽 비밀번호를 잠그려고 잠깐만, 화면에만 둠)
const mustCheckMypick = async () => { try { return platform.mypickCheck ? !!(await platform.mypickCheck()) : true; } catch { return true; } };
const mypickSiteTab = async () => (await platform.tabs.query({}))
  .find((x) => MYPICK_RE.test(x.url || '') && !/make_book\.html/.test(x.url || ''));
// 사이트에서 로그인·로그아웃 주소로 가면 → 앱이 확인한 로그인이 아님
platform.tabs.onUpdated.addListener((id, change) => {
  if (!mypickVerified || mypickBusy || Date.now() < mypickQuietUntil) return;
  if (change.url && MYPICK_RE.test(change.url) && /log_?in|log_?out/i.test(change.url)) mypickVerified = '';
});

/**
 * 마이픽 자동 로그인: 사이트 창이 로그아웃 상태면 로그인 화면으로 가서 아이디·비밀번호를 넣고 로그인을 누른다.
 * Silo 계정을 바꾸면 앱이 마이픽 창을 새로 여니(계정마다 마이픽 로그인이 따로), 창이 다 열릴 때까지 기다리며 몇 번 본다.
 * anyone: 로그인 전(가입 화면)에도 하기. quiet: 결과를 알림 줄에 적지 않기
 */
let mypickJob = 0;
async function mypickAutoLogin(cred, { anyone = false, quiet = false } = {}) {
  const job = ++mypickJob;
  const who = pid();
  const alive = () => job === mypickJob && (anyone || (unlocked && pid() === who));
  mypickBusy++;
  try {
    let submits = 0;
    for (let i = 0; i < 14 && alive(); i++) {
      await nap(i ? 2500 : 1500);
      if (!alive()) return false;
      const t = await mypickSiteTab().catch(() => null);
      if (!t || t.status === 'loading') continue;
      let st;
      try { st = await runInPageNow(t.id, pageMypickState); } catch { continue; }
      if (!st) continue;
      if (st.loggedIn) {
        if (submits && !quiet) setProgress('마이픽에도 로그인했어요.');
        return true;
      }
      if (!st.loginPage) { await runInPageNow(t.id, pageOpenUrl, [MYPICK_LOGIN_URL]).catch(() => {}); continue; }
      if (submits >= 2) break;
      const r = await runInPageNow(t.id, pageMypickLogin, [cred.id, cred.pw]).catch((e) => ({ ok: false, error: e.message }));
      if (r?.ok) submits++;
      else if (r?.error) console.debug('마이픽 자동 로그인:', r.error);
    }
    if (alive() && !quiet) setProgress('마이픽 자동 로그인을 못 했어요. 설정 → 계정 → 마이픽 계정에서 아이디·비밀번호를 확인해 주세요.');
    return false;
  } finally {
    mypickBusy--;
    mypickQuietUntil = Date.now() + 3000;
  }
}
/** 마이픽 로그아웃 (이미 로그아웃이면 바로 true) */
async function mypickLogout(alive) {
  for (let i = 0; i < 10 && alive(); i++) {
    const t = await mypickSiteTab().catch(() => null);
    if (!t || t.status === 'loading') { await nap(1000); continue; }
    let st;
    try { st = await runInPageNow(t.id, pageMypickState); } catch { await nap(1000); continue; }
    if (!st) { await nap(1000); continue; }
    if (!st.loggedIn) return true;
    const r = await runInPageNow(t.id, pageMypickLogout).catch(() => null);
    if (!r?.ok) await runInPageNow(t.id, pageOpenUrl, [MYPICK_HOME]).catch(() => {}); // 이 화면엔 로그아웃이 없음: 첫 화면에서 다시
    await nap(2000);
  }
  return false;
}
/** 마이픽을 이 아이디로: 로그아웃한 뒤 그 아이디·비밀번호로 로그인. 맞으면 {ok: true} */
async function mypickSwitch(cred, { anyone = false } = {}) {
  const who = pid();
  const alive = () => anyone || (unlocked && pid() === who);
  mypickBusy++;
  try {
    if (!(await mypickSiteTab().catch(() => null))) return { ok: false, error: '마이픽 화면이 열려 있지 않아요.' };
    if (!(await mypickLogout(alive))) return { ok: false, error: '마이픽에서 로그아웃하지 못했어요. 잠시 뒤 다시 해 주세요.' };
    if (!alive()) return { ok: false, error: '' };
    return (await mypickAutoLogin(cred, { anyone, quiet: true })) ? { ok: true } : { ok: false, error: '마이픽 아이디나 비밀번호가 맞지 않아요.' };
  } finally {
    mypickBusy--;
    mypickQuietUntil = Date.now() + 3000;
  }
}
/** 로그인한 뒤: 마이픽 계정이 없으면 물어보고, 있으면 마이픽도 로그인 (일반 계정은 늘 묶인 아이디로 다시) */
async function afterLoginMypick(p) {
  const check = await mustCheckMypick();
  if (!p.mypickId || !unlocked?.mpw) {
    if (check && online()) setTimeout(() => { if (me()?.id === p.id && !me().mypickId) askMypick(); }, 500);
    return;
  }
  if (!check) return;
  if (tierOf(p) === 'basic') {
    // 이미 이 계정의 마이픽이면 그대로, 로그아웃이면 로그인만, 다른(또는 모르는) 마이픽이면 Silo 로그인 때 한 번 바꿔 로그인
    const w = await mypickWho(p);
    if (w.state === 'same') { mypickVerified = p.id; return; }
    if (w.state === 'out') {
      if (await mypickAutoLogin({ id: p.mypickId, pw: unlocked.mpw }) && me()?.id === p.id) mypickVerified = p.id;
      return;
    }
    const r = await mypickSwitch({ id: p.mypickId, pw: unlocked.mpw });
    if (me()?.id !== p.id) return;
    if (r.ok) { mypickVerified = p.id; setProgress('마이픽에도 로그인했어요.'); } else if (r.error) setProgress(`마이픽 자동 로그인을 못 했어요: ${r.error}`);
  } else if (settings.mypickAuto !== false) mypickAutoLogin({ id: p.mypickId, pw: unlocked.mpw });
}
/** 지금 사이트에 로그인된 마이픽이 이 계정에 묶인 것인지: same·other(id)·out(로그아웃)·unknown(아이디를 못 읽음)·nosite */
async function mypickWho(p) {
  const t = await mypickSiteTab().catch(() => null);
  if (!t) return { state: 'nosite' };
  let st;
  try { st = await runInPageNow(t.id, pageMypickState); } catch { return { state: 'unknown' }; }
  if (!st) return { state: 'unknown' };
  if (!st.loggedIn) return { state: 'out' };
  let w = null;
  try { w = await runInPageNow(t.id, pageMypickWho, [p.mypickId]); } catch { /* 못 읽음 */ }
  if (w?.hasBound || (w?.id && w.id.toLowerCase() === p.mypickId.toLowerCase())) return { state: 'same' };
  if (w?.id) return { state: 'other', id: w.id };
  return { state: 'unknown' };
}
/**
 * 교정하기 전 (일반 계정): 이 계정에 묶인 마이픽으로 로그인된 상태여야 함.
 * 다른 마이픽이면 다시 로그인하지 않고 막기만 한다 (사용자 결정 2026-12-03). 로그아웃 상태면 묶인 마이픽으로 로그인만.
 */
async function ensureMypickForRun() {
  const p = me();
  if (!p || tierOf(p) !== 'basic' || !(await mustCheckMypick())) return true;
  if (!p.mypickId || !unlocked?.mpw) {
    setError('마이픽 계정을 먼저 연결해 주세요.');
    askMypick();
    return false;
  }
  const differ = () => '등록된 마이픽 아이디와 달라 교정할 수 없어요.';
  const w = await mypickWho(p);
  if (w.state === 'same') { mypickVerified = p.id; return true; }
  if (w.state === 'other') { mypickVerified = ''; setError(differ()); return false; }
  if (w.state === 'out') {
    setProgress(`연결된 마이픽(${p.mypickId})으로 로그인하는 중…`);
    const ok = await mypickAutoLogin({ id: p.mypickId, pw: unlocked.mpw }, { quiet: true });
    setProgress('');
    if (!ok) { setError(`연결된 마이픽(${p.mypickId})으로 로그인하지 못했어요. 설정 → 계정 → 마이픽 계정에서 비밀번호를 확인해 주세요.`); return false; }
    mypickVerified = p.id;
    return true;
  }
  // 아이디를 못 읽었으면: Silo가 직접 로그인한 그대로일 때만
  if (mypickVerified === p.id) return true;
  setError(`${differ()} 마이픽에서 로그아웃한 뒤 다시 누르면 등록된 마이픽으로 로그인해요.`);
  return false;
}
/**
 * 마이픽 계정 넣기·바꾸기: 마이픽에 로그인해 확인한 뒤 계정에 저장. 안 되면 까닭, 되면 ''.
 * siloPw: 마이픽 비밀번호를 잠글 Silo 비밀번호 (방금 로그인했으면 그때 것)
 */
async function linkMypick({ id, pw, siloPw }, say) {
  const p = me();
  if (!p) return '로그인해 주세요.';
  id = (id || '').trim();
  if (!id || !pw) return '마이픽 아이디와 비밀번호를 넣어 주세요.';
  if (tierOf(p) === 'basic' && p.mypickId && p.mypickId !== id) return `일반 계정은 연결한 마이픽 아이디(${p.mypickId})를 바꿀 수 없어요.`;
  const s = online();
  if (!s) return NEED_NET;
  siloPw = siloPw || siloPwHeld;
  if (!siloPw) return 'Silo 비밀번호를 넣어 주세요.';
  if (!(await unlockKeys(p, siloPw))) return 'Silo 비밀번호가 맞지 않아요.';
  if (await mustCheckMypick()) {
    say?.('마이픽에 로그인해 확인하는 중… (몇 초 걸려요)');
    const r = await mypickSwitch({ id, pw });
    if (!r.ok) return r.error || '마이픽 확인이 끊겼어요.';
    mypickVerified = p.id;
  }
  const menc = await encryptKey(pw, siloPw);
  try {
    await cloud.setMypick(s, { mypickId: id, menc });
    await keepSession();
  } catch (e) {
    return e instanceof OfflineError ? NEED_NET
      : e instanceof CloudError && /PERMISSION|403/.test(e.code) ? '서버가 받아 주지 않았어요. 일반 계정은 마이픽 아이디를 바꿀 수 없어요.' : e.message;
  }
  // 비밀번호 찾기도 새 마이픽 계정으로 (예전 것으로는 더 찾을 수 없게)
  if (p.mypickId && unlocked.mpw && (p.mypickId !== id || unlocked.mpw !== pw)) {
    cloud.dropRecovery({ id: p.name, mypickId: p.mypickId, mypickPw: unlocked.mpw }).catch((e) => console.warn('예전 비밀번호 찾기 기록 지우기 실패', e));
  }
  p.mypickId = id;
  p.menc = menc;
  unlocked.mpw = pw;
  keepRecovery(p, pw, siloPw);
  await platform.storage.local.set({ profiles });
  await platform.storage.session.set({ unlock: unlocked });
  siloPwHeld = '';
  renderMypickInfo();
  // 이 기기에 저장한 목록의 "마이픽도 로그인" 표시도
  const sv = findSaved(saved, p.name);
  if (sv) await storeSaved(upsertSaved(saved, { ...sv, mypick: { auto: true, id: '', pw: '' } })).catch(() => {});
  return '';
}
function askMypick() {
  const dlg = $('mypickDlg');
  const p = me();
  if (dlg.open || !p) return;
  const basic = tierOf(p) === 'basic';
  $('mypickBody').textContent = basic
    ? '연결한 마이픽 계정으로만 교정할 수 있고, 나중에 다른 계정으로 바꿀 수 없어요.'
    : '연결해 두면 Silo에 로그인할 때 마이픽도 같이 로그인해요.';
  // 예전 버전에서 이 기기에 저장해 둔 마이픽 아이디가 있으면 미리 채움
  const old = findSaved(saved, p.name)?.mypick;
  $('mypickDlgId').value = old?.id || '';
  $('mypickDlgPw').value = old?.pw || '';
  $('mypickDlgSiloPw').value = '';
  $('mypickDlgSiloPw').classList.toggle('hidden', !!siloPwHeld);
  $('mypickMsg').textContent = '';
  dlg.showModal();
  setTimeout(() => $(old?.id ? 'mypickDlgPw' : 'mypickDlgId').focus(), 30);
}
async function saveMypickDlg(e) {
  e.preventDefault();
  $('mypickOk').disabled = true;
  try {
    const err = await linkMypick({ id: $('mypickDlgId').value, pw: $('mypickDlgPw').value, siloPw: $('mypickDlgSiloPw').value }, (t) => { $('mypickMsg').textContent = t; });
    if (err) { $('mypickMsg').textContent = err; if (/Silo 비밀번호/.test(err)) $('mypickDlgSiloPw').classList.remove('hidden'); return; }
    $('mypickDlg').close('ok');
    setProgress('마이픽 계정을 연결했어요.');
  } finally { $('mypickOk').disabled = false; }
}
/** 설정 → 계정 → 마이픽 계정 */
function renderMypickInfo() {
  const p = me();
  if (!p) return;
  const basic = tierOf(p) === 'basic';
  $('mypickInfo').textContent = p.mypickId || '연결 안 함';
  $('mypickNote').textContent = !p.mypickId ? '마이픽 아이디와 비밀번호를 넣으면 마이픽에 로그인해 맞는지 확인하고 계정에 저장해요. 어느 기기에서나 같아요.'
    : basic ? '일반 계정은 연결한 마이픽 아이디를 바꿀 수 없어요. 마이픽 비밀번호를 바꿨을 때만 새 비밀번호를 넣어 주세요.'
      : '다른 마이픽 계정으로 바꾸거나, 마이픽 비밀번호를 바꿨을 때 넣어 주세요.';
  if (!$('mypickId').matches(':focus')) $('mypickId').value = p.mypickId || '';
  const lockId = basic && !!p.mypickId;
  // 일반 계정은 아이디를 못 바꿈
  document.querySelector('[data-fold="mypickAcctBox"] .when-closed').textContent = lockId ? '비밀번호 바꾸기' : p.mypickId ? '바꾸기' : '연결';
  $('mypickId').disabled = lockId;
  $('mypickId').classList.toggle('locked', lockId);
  $('mypickPw').placeholder = p.mypickId ? '마이픽 비밀번호 (바꿀 때만)' : '마이픽 비밀번호';
  $('mypickAutoOpt').classList.toggle('hidden', basic || !p.mypickId); // 일반 계정은 늘 자동 로그인
  $('mypickAuto').checked = settings.mypickAuto !== false;
}
async function saveMypickSettings() {
  const b = $('btnSaveMypick');
  b.disabled = true;
  try {
    const err = await linkMypick({ id: $('mypickId').value, pw: $('mypickPw').value, siloPw: $('mypickSiloPw').value }, (t) => msg('settingsMsg', t));
    if (err) { fieldErr('mypickAcctBox', err); return; }
    $('mypickPw').value = '';
    $('mypickSiloPw').value = '';
    toggleBox('mypickAcctBox', null, false);
    msg('settingsMsg', '마이픽 계정을 확인하고 저장했어요.');
  } finally { b.disabled = false; }
}

/** 일반 계정: 고정된 설정은 회색으로, 바꿀 수 없게 */
function paintTierLocks() {
  const basic = myTier() === 'basic';
  for (const id of LOCKED_INPUTS) {
    const el = $(id);
    el.disabled = basic;
    (el.closest('.opt') || el).classList.toggle('locked', basic);
    document.querySelector(`label[for="${id}"]`)?.classList.toggle('locked', basic);
  }
}

// 로그인 · 회원가입 화면 (로그인해야 앱을 쓸 수 있음)
$('loginPw').addEventListener('input', () => { if ($('loginPw').hasAttribute('aria-invalid')) gateSay(''); });
const findAccount = (id) => profiles.find((p) => p.name.toLowerCase() === (id || '').trim().toLowerCase());
/** 로그인·가입 버튼 바로 위 한 줄: 진행 중(…)이면 회색, 아니면 빨강 */
function gateSay(text) {
  $('gateMsg').textContent = text;
  const busy = /…|몇 초 걸려요/.test(text);
  $('gateMsg').classList.toggle('busy', busy);
  $('loginPw').toggleAttribute('aria-invalid', !busy && /비밀번호가 맞지 않/.test(text));
}
function gateStep(step) {
  $('gateLogin').classList.toggle('hidden', step !== 'login');
  $('gateSignup').classList.toggle('hidden', step !== 'signup');
  $('gate').classList.toggle('signup', step === 'signup');
  $('gateForgot').classList.toggle('hidden', step !== 'forgot');
  $({ login: 'btnLogin', signup: 'btnSignup', forgot: 'btnReset' }[step]).before($('gateMsg'));
  gateSay('');
  if (step === 'signup') prepSignup();
  if (step === 'forgot') $('forgotId').value = $('loginId').value.trim();
  setTimeout(() => (step === 'login' ? ($('loginId').value ? $('loginPw') : $('loginId'))
    : step === 'forgot' ? ($('forgotId').value ? $('forgotMypickId') : $('forgotId')) : $('newDisplayName')).focus(), 50);
}
function showGate(on) {
  document.body.classList.toggle('auth-open', on);
  $('gate').inert = !on;
  $('gate').setAttribute('aria-hidden', String(!on));
  $('work').inert = on || document.body.classList.contains('settings-open');
  if (!on) return;
  $('loginPw').value = '';
  platform.storage.local.get('lastLoginId').then((r) => { if (!$('loginId').value) $('loginId').value = r.lastLoginId || ''; });
  $('loginTitle').textContent = profiles.length ? '다시 오셨네요' : 'Silo에 로그인';
  gateStep('login');
  renderSavedList();
  loadSaved().then(renderSavedList).catch(() => {});
}
function prepSignup() {
  // 예전 버전에 그냥 저장해 둔 키가 있으면 골라 쓸 수 있게
  const sel = $('legacyKey');
  sel.innerHTML = '';
  for (const k of settings.keys) sel.add(new Option(`예전에 저장한 키: ${k.name} (${maskKey(k.key)})`, k.id));
  if (settings.keys.length) sel.add(new Option('새 키 넣기', ''));
  $('legacyFld').classList.toggle('hidden', !settings.keys.length);
  $('newKeyFld').classList.toggle('hidden', !!settings.keys.length && !!sel.value);
}
const NEED_NET = '인터넷 연결이 필요해요. 연결한 뒤 다시 해 주세요.';
/**
 * 비밀번호로 계정의 키를 풂. Claude 키(enc)·Gemini 키(genc)·GPT 키(oenc) 중 하나만 있는 계정도 있음.
 * 비밀번호가 틀리면 null, 맞으면 {key, gkey, okey} (없는 쪽은 '')
 */
async function unlockKeys(p, pw) {
  const key = p.enc ? await decryptKey(p.enc, pw) : '';
  const gkey = p.genc ? await decryptKey(p.genc, pw) : '';
  const okey = p.oenc ? await decryptKey(p.oenc, pw) : '';
  if (p.enc ? !key : p.genc ? !gkey : !okey) return null;
  const mpw = p.menc ? await decryptKey(p.menc, pw) : '';
  return { key: key || '', gkey: gkey || '', okey: okey || '', mpw: mpw || '' };
}
/** 풀린 키들을 새 비밀번호로 다시 잠금 (있는 것만) */
async function lockKeys(ks, pw) {
  const out = {};
  for (const [from, to] of [['key', 'enc'], ['gkey', 'genc'], ['okey', 'oenc'], ['mpw', 'menc']]) {
    if (ks[from]) out[to] = await encryptKey(ks[from], pw);
  }
  return out;
}
/** 비밀번호 찾기 준비 (뒤에서 조용히). 안 되면 다음 로그인 때 다시 */
function keepRecovery(p, mypickPw, password) {
  if (!p.uid || !p.mypickId || !mypickPw || !password) return;
  cloud.saveRecovery({ id: p.name, mypickId: p.mypickId, mypickPw, password }).catch((e) => console.warn('비밀번호 찾기 준비 실패', e));
}
/** 비밀번호 찾기: 연결한 마이픽 계정이 맞으면 새 비밀번호로 바꾸고 바로 로그인 */
async function resetPassword() {
  const id = $('forgotId').value.trim();
  const mypickId = $('forgotMypickId').value.trim();
  const mypickPw = $('forgotMypickPw').value;
  const pw = $('forgotPw').value;
  const bad = !id ? 'Silo 아이디를 넣어 주세요.'
    : !mypickId || !mypickPw ? '마이픽 아이디와 비밀번호를 넣어 주세요.' : checkPassword(pw, $('forgotPw2').value);
  if (bad) { gateSay(bad); return; }
  gateSay('확인하는 중…');
  try {
    const old = await cloud.findPassword({ id, mypickId, mypickPw });
    if (!old) { gateSay('맞는 계정을 찾지 못했어요. Silo에 연결할 때 넣은 마이픽 아이디와 비밀번호인지 확인해 주세요. 그래도 안 되면 관리자에게 말해 주세요.'); return; }
    const { session, profile } = await cloud.signIn({ id, password: old });
    const ks = profile && await unlockKeys(profile, old);
    if (!ks) { gateSay('계정 기록을 열지 못했어요. 관리자에게 말해 주세요.'); return; }
    await cloud.changePassword(session, { id, password: pw, ...(await lockKeys(ks, pw)) });
  } catch (e) {
    gateSay(e instanceof OfflineError ? NEED_NET
      : /LOGIN|INVALID_PASSWORD/.test(e.code) ? '비밀번호를 찾지 못했어요. 관리자에게 말해 주세요.' : e.message);
    return;
  }
  // 이 기기에 저장해 둔 비밀번호도 새것으로
  const sv = findSaved(saved, id);
  if (sv) await storeSaved(upsertSaved(saved, { ...sv, pw })).catch(() => {});
  for (const f of ['forgotMypickId', 'forgotMypickPw', 'forgotPw', 'forgotPw2']) $(f).value = '';
  await login({ id, pw });
}
/** 처음 계정일 때: 계정이 없던 때의 책·비용 기록을 이 계정 것으로 */
async function adoptLegacy(p) {
  const plan = legacyMigration(await platform.storage.local.get(null), p.id);
  if (Object.keys(plan.set).length) await platform.storage.local.set(plan.set);
  if (plan.remove.length) await platform.storage.local.remove(plan.remove);
}
async function signup() {
  const displayName = cleanName($('newDisplayName').value);
  const name = $('newName').value.trim();
  const code = $('newCode').value.trim();
  const legacy = settings.keys.find((k) => k.id === $('legacyKey').value);
  const typed = legacy ? legacy.key : $('newKey').value.trim();
  // 키 모양으로 Claude(sk-ant-)인지 GPT(sk-)인지 Gemini인지 가림: 하나만 있으면 가입할 수 있음
  const apiKey = isApiKey(typed) ? typed : '';
  const geminiKey = !apiKey && isGeminiKey(typed) ? typed : '';
  const gptKey = isGptKey(typed) ? typed : '';
  const pw = $('newPw1').value;
  const mypickId = $('newMypickId').value.trim();
  const mypickPw = $('newMypickPw').value;
  const checkMypick = await mustCheckMypick();
  const bad = !displayName ? '이름을 넣어 주세요.'
    : !/^[A-Za-z0-9가-힣_.-]{2,20}$/.test(name) ? '아이디는 영문, 숫자, 한글로 2~20자예요.'
    : findAccount(name) ? '이 컴퓨터에 이미 있는 아이디예요. 로그인해 주세요.'
      : checkPassword(pw, $('newPw1b').value)
        || (!code ? '가입 코드를 넣어 주세요.' : '')
        || (!apiKey && !geminiKey && !gptKey ? 'API 키 형식이 아니에요. Claude 키(sk-ant-…), Gemini 키, GPT 키(sk-…) 중 하나를 띄어쓰기 없이 붙여 넣어 주세요.' : '')
        || (checkMypick && (!mypickId || !mypickPw) ? '마이픽 아이디와 비밀번호를 넣어 주세요.' : '');
  if (bad) { gateSay(bad); return; }
  if (geminiKey) {
    // Gemini 키는 진짜 되는지 구글에 물어봄 (비용 없음)
    gateSay('Gemini 키를 확인하는 중…');
    const v = await verifyGeminiKey(geminiKey);
    if (!v.ok) { gateSay(v.offline ? NEED_NET : `구글이 이 키를 받지 않아요: ${v.reason}`); return; }
    settings = normalizeAiSettings({ ...settings, priority: 'gemini' }); // Claude 키가 없으니 처음부터 Gemini 먼저
  }
  if (gptKey) {
    gateSay('GPT 키를 확인하는 중…');
    const v = await verifyGptKey(gptKey);
    if (!v.ok) { gateSay(v.offline ? NEED_NET : `OpenAI가 이 키를 받지 않아요: ${v.reason}`); return; }
  }
  if (checkMypick) {
    // 마이픽에 실제로 로그인해 보고 맞을 때만 가입 (오타로 엉뚱한 아이디가 묶이면 일반 계정은 못 바꿈)
    gateSay('마이픽에 로그인해 확인하는 중… (몇 초 걸려요)');
    const r = await mypickSwitch({ id: mypickId, pw: mypickPw }, { anyone: true });
    if (!r.ok) { gateSay(r.error || '마이픽 확인이 끊겼어요. 다시 해 주세요.'); return; }
    // 확인용 로그인은 지금 열린 마이픽 창(앞사람 것일 수 있음)에 남기지 않음. 가입이 끝나면 새 계정으로 다시 로그인
    await mypickLogout(() => true).catch(() => {});
  }
  gateSay('계정을 만드는 중…');
  // 새 계정은 새 기본값으로 시작 (이 기기를 앞사람이 쓰던 설정이 있어도). 쪽 넘김 간격 같은 나머지는 이 기기 것 그대로
  // (Claude 키만 있어도 1순위는 Gemini: 키가 없는 AI는 건너뛰므로 Claude로 교정하고, 나중에 Gemini 키를 넣으면 Gemini가 먼저)
  settings = normalizeAiSettings({ ...settings, ...pickNewDefaults() });
  const first = !profiles.length;
  const p = await makeProfile({ name, apiKey, geminiKey, gptKey, password: pw, index: profiles.length });
  if (mypickId && mypickPw) { p.mypickId = mypickId; p.menc = await encryptKey(mypickPw, pw); }
  p.displayName = displayName;
  p.avatar = pickDefaultAvatar(); // 사진을 고르기 전까지 쓸 기본 그림 (계정에 저장)
  let ses;
  try {
    // 일반(B) 가입 코드는 Claude 키가 있어야 함: Gemini 키만 있으면 특별 계정으로만 시도
    ses = await cloud.signUp({ id: name, password: pw, code, profile: p, settings, tiers: ['premium', 'basic'] });
  } catch (e) {
    gateSay(e instanceof OfflineError ? NEED_NET
      : e.message);
    return;
  }
  p.id = p.uid = ses.uid;
  p.tier = ses.tier || 'premium';
  profiles.push(p);
  if (NEW_ACCOUNT_AUTO_SUBMIT) await platform.storage.local.set({ [`autoSubmit:${p.id}`]: true });
  await platform.storage.local.set({ profiles });
  if (first) { await adoptLegacy(p); await uploadLocalCosts(p, ses); }
  if (legacy) {
    settings.keys = settings.keys.filter((k) => k.id !== legacy.id);
    await platform.storage.local.set({ settings });
  }
  for (const id of ['newDisplayName', 'newName', 'newPw1', 'newPw1b', 'newKey', 'newCode', 'newMypickId', 'newMypickPw']) $(id).value = '';
  if (geminiKey) await platform.storage.local.set({ settings });
  await openProfile(p, apiKey, ses, geminiKey, p.mypickId ? mypickPw : '', pw, gptKey);
}
/** 서버의 계정 기록을 이 컴퓨터에 반영 (없으면 새로 둠) */
function mergeCloudProfile(local, remote, uid) {
  if (local) { Object.assign(local, remote, { uid }); return local; }
  const p = { ...remote, id: uid, uid };
  profiles.push(p);
  return p;
}
/** 로그인. cred 가 있으면 칸 대신 그 아이디·비밀번호로 (이 기기에 저장한 계정을 눌렀을 때) */
async function login(cred = null) {
  const id = cred ? cred.id : $('loginId').value.trim();
  const pw = cred ? cred.pw : $('loginPw').value;
  if (!id) { gateSay('아이디를 넣어 주세요.'); return; }
  const local = findAccount(id);
  gateSay('로그인하는 중…');
  let r;
  try {
    r = await cloud.signIn({ id, password: pw });
  } catch (e) {
    if (e instanceof OfflineError) {
      // 인터넷이 안 되면 이 컴퓨터에 남은 계정으로
      if (!local) { gateSay(`${NEED_NET} (이 컴퓨터에서 처음 로그인하는 아이디예요)`); return; }
      const k = await unlockKeys(local, pw);
      if (!k) { gateSay('비밀번호가 맞지 않아요.'); $('loginPw').select(); return; }
      await openProfile(local, k.key, null, k.gkey, k.mpw, '', k.okey);
      msg('settingsMsg', '인터넷이 안 돼서 이 컴퓨터에 남은 기록으로 들어왔어요.');
      return;
    }
    if (e instanceof CloudError && /LOGIN|PASSWORD|NOT_FOUND/.test(e.code) && local && !local.uid) return moveOnline(local, pw);
    gateSay(e.message);
    return;
  }
  if (!r.profile) { gateSay('계정 기록이 없어요. 관리자에게 계정 삭제를 부탁한 뒤 다시 가입해 주세요.'); return; }
  const k = await unlockKeys(r.profile, pw);
  if (!k) { gateSay('API 키를 풀지 못했어요. 다시 가입해 주세요.'); return; }
  const first = !profiles.length;
  const p = mergeCloudProfile(local, r.profile, r.session.uid);
  await platform.storage.local.set({ profiles });
  if (first) await adoptLegacy(p);
  if (r.settings) {
    settings = migratePace(migrateModels(normalizeAiSettings({ ...settings, ...LEGACY_DEFAULTS, ...r.settings, keys: settings.keys, paceRev: r.settings.paceRev || 0, modelRev: r.settings.modelRev || 0 })));
    await platform.storage.local.set({ settings });
  }
  await openProfile(p, k.key, r.session, k.gkey, k.mpw, pw, k.okey);
}
/** 예전에 이 컴퓨터에만 만든 계정: 비밀번호가 맞으면 가입 코드를 받아 온라인으로 옮김 */
async function moveOnline(p, pw) {
  const k = await decryptKey(p.enc, pw);
  if (!k) { gateSay('비밀번호가 맞지 않아요.'); $('loginPw').select(); return; }
  const code = $('loginCode').value.trim();
  if (!code) {
    $('loginCodeFld').classList.remove('hidden');
    gateSay('이 계정은 아직 이 컴퓨터에만 있어요. 가입 코드를 넣고 로그인하면 온라인으로 옮겨요.');
    $('loginCode').focus();
    return;
  }
  gateSay('계정을 온라인으로 옮기는 중…');
  let ses;
  try {
    ses = await cloud.signUp({ id: p.name, password: pw, code, profile: p, settings });
  } catch (e) {
    gateSay(e instanceof OfflineError ? NEED_NET : e.message);
    return;
  }
  p.uid = ses.uid; // 책·비용 기록 키는 예전 id 그대로
  p.tier = ses.tier || 'premium';
  await platform.storage.local.set({ profiles });
  $('loginCode').value = '';
  $('loginCodeFld').classList.add('hidden');
  await uploadLocalCosts(p, ses);
  await openProfile(p, k, ses, '', '', pw);
}
/** 이 컴퓨터에만 쌓인 비용 기록을 서버로 (온라인으로 옮길 때 한 번) */
async function uploadLocalCosts(p, ses) {
  const all = await platform.storage.local.get(null);
  const re = new RegExp(`^(cost|costpages|costg|costgpages|costo|costopages):${p.id}:(\\d{4}-\\d{2}-\\d{2})$`);
  const days = {};
  for (const [key, v] of Object.entries(all)) {
    const m = re.exec(key);
    if (m) (days[m[2]] ||= {})[{ cost: 'usd', costpages: 'pages', costg: 'gusd', costgpages: 'gpages', costo: 'ousd', costopages: 'opages' }[m[1]]] = Number(v) || 0;
  }
  try {
    for (const [day, c] of Object.entries(days)) await cloud.addCost(ses, { ...c, day });
  } catch (e) {
    // 못 올린 건 다음에 다시
    const list = Object.entries(days).map(([day, c]) => ({ ...c, day }));
    await platform.storage.local.set({ [pendKey(p.id)]: list });
  }
}

// ---------- 비용 (프로필별) ----------
// 비용 기록 읽고-더하고-쓰기는 한 번에 하나씩 (목차 비용·쪽 비용·무료 키 맞추기가 겹쳐도 빠지지 않게)
let costChain = Promise.resolve();
function costLock(fn) {
  const job = costChain.then(fn);
  costChain = job.catch(() => {});
  return job;
}
/** 저장소에서 넣은 값만큼 더함 (0보다 작아지지 않게). 돌려주는 것: 새 값 */
async function bumpLocal(adds, extra = {}) {
  const r = await platform.storage.local.get(Object.keys(adds));
  const set = Object.fromEntries(Object.entries(adds).filter(([, n]) => n).map(([k, n]) => [k, Math.max(0, (r[k] || 0) + n)]));
  await platform.storage.local.set({ ...set, ...extra });
  return { ...r, ...set };
}
// Gemini 키가 무료인지 유료인지 (계정마다 이 기기에 적어 둠). 모르면 유료 값으로 계산
const gTier = { pid: '', mask: '', tier: 'unknown', at: 0 };
const geminiTier = () => (gTier.pid === pid() && gTier.mask === me()?.gmask ? gTier.tier : 'unknown');
async function setGeminiTier(tier, p = me()) {
  if (!p?.gmask) return;
  const rec = { mask: p.gmask, tier, at: Date.now() };
  await platform.storage.local.set({ [geminiTierKey(p.id)]: rec });
  if (pid() !== p.id) return;
  Object.assign(gTier, { pid: p.id, ...rec });
  await settleGeminiCost(p.id, tier);
  paintKeyStates();
  showTodayCost();
}
/** 키 종류 알아보기: 유료로 확인된 키는 7일에 한 번, 나머지는 로그인할 때마다 (중간에 결제를 연결할 수 있어서) */
async function checkGeminiTier(p, key) {
  const old = (await platform.storage.local.get(geminiTierKey(p.id)))[geminiTierKey(p.id)];
  if (old?.mask === p.gmask) {
    if (pid() === p.id) Object.assign(gTier, { pid: p.id, ...old });
    if (old.tier === 'paid' && Date.now() - old.at < 7 * 86400e3) { await settleGeminiCost(p.id, old.tier); paintKeyStates(); showTodayCost(); return; }
  }
  const tier = await geminiTierOf(key);
  // 확인하지 못하면(인터넷·구글 과부하) 전에 알던 것을 그대로
  await setGeminiTier(tier === 'unknown' && old?.mask === p.gmask ? old.tier : tier, p);
}
/** 이번 달 쪽 기록을 키 종류에 맞춤: 무료 키인데 유료 값으로 더한 비용은 빼고, 나누기 전 기록은 Gemini 몫으로 */
async function settleGeminiCost(id, tier) {
  const changed = await costLock(async () => {
    if (pid() !== id) return {};
    const { usageLog = [] } = await platform.storage.local.get('usageLog');
    const { log, days } = settleGemini(usageLog, { pid: id, tier, month: thisMonth(), dayOf: (at) => today(new Date(at)) });
    if (!Object.keys(days).length) return days;
    const adds = {};
    const plus = (k, n) => { adds[k] = (adds[k] || 0) + n; };
    for (const [day, d] of Object.entries(days)) {
      plus(costKey(id, day), d.usd); plus(costMonthKey(id), d.usd);
      plus(geminiCostKey(id, day), d.gusd); plus(geminiMonthKey(id), d.gusd); plus(geminiPagesKey(id, day), d.gpages);
    }
    await bumpLocal(adds, { usageLog: log });
    return days;
  });
  if (!Object.keys(changed).length) return;
  await Promise.all(Object.entries(changed).map(([day, d]) => pushCost({ ...d, day })));
  if (online()) await syncCost(); // 로그인하면서 받아 온 예전 합계가 덮어썼을 수 있어 다시 받음
}
async function addCost(usd, provider = 'claude') {
  if (!usd || !pid()) return;
  const k = costKey(pid());
  const mk = costMonthKey(pid());
  const gem = provider === 'gemini';
  const gpt = provider === 'gpt';
  await costLock(() => bumpLocal({ [k]: usd, [mk]: usd,
    ...(gem ? { [geminiCostKey(pid())]: usd, [geminiMonthKey(pid())]: usd } : {}),
    ...(gpt ? { [gptCostKey(pid())]: usd, [gptMonthKey(pid())]: usd } : {}) }));
  pushCost({ usd, ...(gem ? { gusd: usd } : {}), ...(gpt ? { ousd: usd } : {}) });
  showTodayCost();
}
/** 쪽 하나 교정이 끝날 때: 쪽당 평균과 토큰 기록 (비용 비교용, 최근 300쪽) */
async function logPage(entry) {
  const id = pid();
  const gem = isGemini(entry.model);
  const gpt = isGpt(entry.model);
  await costLock(async () => {
    const { usageLog = [] } = await platform.storage.local.get('usageLog');
    const log = [...usageLog, { at: Date.now(), pid: id, ...entry }].slice(-300);
    await bumpLocal({ [costPagesKey(id)]: 1, ...(gem ? { [geminiPagesKey(id)]: 1 } : {}), ...(gpt ? { [gptPagesKey(id)]: 1 } : {}) }, { usageLog: log });
  });
  pushCost({ pages: 1, ...(gem ? { gpages: 1 } : {}), ...(gpt ? { opages: 1 } : {}) });
  showTodayCost();
}
// 비용 합계는 온라인에도 (여러 컴퓨터 합계). 올리지 못한 건 모아 두었다가 다음에 올림
const pendKey = (id) => `cloudpending:${id}`;
// 대기 목록 읽고-쓰기는 한 번에 하나씩 (비용·쪽 수가 동시에 들어오면 하나가 지워지지 않게)
let pendChain = Promise.resolve();
function pushCost(c) {
  const id = pid();
  if (!me()?.uid) return Promise.resolve();
  const k = pendKey(id);
  const entry = { day: today(), ...c };
  const job = pendChain.then(async () => {
    const list = [...((await platform.storage.local.get(k))[k] || []), entry];
    await platform.storage.local.set({ [k]: list });
  });
  pendChain = job.catch(() => {});
  return job.then(() => flushCost());
}
let flushing = false;
async function flushCost() {
  const k = pendKey(pid());
  if (flushing || !online()) return;
  flushing = true;
  try {
    const list = (await platform.storage.local.get(k))[k] || [];
    let done = 0;
    for (const c of list) {
      if (!(await quietly((s) => cloud.addCost(s, c)))) break;
      done++;
    }
    // 주의: 서버에는 더해졌는데 응답만 못 받으면 다음에 다시 보내 두 번 더해질 수 있다 (드묾. 막으려면 서버 구조를 바꿔야 함)
    if (done) {
      await (pendChain = pendChain.then(async () => {
        const now = (await platform.storage.local.get(k))[k] || [];
        await platform.storage.local.set({ [k]: now.slice(done) });
      }).catch(() => {}));
    }
  } finally { flushing = false; }
}
/** 로그인할 때: 다른 컴퓨터에서 쓴 비용까지 합친 이번 달·오늘 합계를 받아 옴 */
async function syncCost() {
  const id = pid();
  await flushCost();
  if ((((await platform.storage.local.get(pendKey(id)))[pendKey(id)]) || []).length) return; // 못 올린 게 남으면 덮어쓰지 않음
  let m;
  if (!(await quietly(async (s) => { m = await cloud.monthCost(s, thisMonth()); }))) return;
  if (!Object.keys(m.days).length) return; // 이번 달에 아직 쓴 게 없음 (무료 Gemini만 썼으면 비용은 0, 쪽 수만 있음)
  const dd = today().slice(8, 10);
  const day = m.days[dd] || {};
  const pos = (n) => Math.max(0, n || 0);
  await platform.storage.local.set({
    [costMonthKey(id)]: pos(m.usd), [costKey(id)]: pos(day.usd), [costPagesKey(id)]: pos(day.pages),
    [geminiMonthKey(id)]: pos(m.gusd), [geminiCostKey(id)]: pos(day.gusd), [geminiPagesKey(id)]: pos(day.gpages),
    [gptMonthKey(id)]: pos(m.ousd), [gptCostKey(id)]: pos(day.ousd), [gptPagesKey(id)]: pos(day.opages),
  });
  showTodayCost();
}
const won = (usd) => `약 ${Math.round(usd * 1450).toLocaleString()}원`;
async function showTodayCost() {
  if (!pid()) return;
  const r = await platform.storage.local.get([costKey, costPagesKey, costMonthKey, geminiCostKey, geminiPagesKey, geminiMonthKey, gptCostKey, gptPagesKey, gptMonthKey].map((f) => f(pid())));
  const usd = r[costKey(pid())] || 0;
  const month = r[costMonthKey(pid())] || 0;
  $('costToday').textContent = `$${usd.toFixed(2)}`;
  $('costTodayWon').textContent = usd > 0 ? won(usd) : ''; // 0원은 적지 않음
  $('costMonth').textContent = `$${month.toFixed(2)}`;
  $('costMonthWon').textContent = month > 0 ? won(month) : '';
  // 회사별로 나눠 보여 줌: Claude와 GPT는 쓴 만큼, Gemini는 무료 키면 0원
  const split = costSplit({
    usd, month, pages: r[costPagesKey(pid())] || 0,
    gusd: r[geminiCostKey(pid())] || 0, gpages: r[geminiPagesKey(pid())] || 0, gmonth: r[geminiMonthKey(pid())] || 0,
    ousd: r[gptCostKey(pid())] || 0, opages: r[gptPagesKey(pid())] || 0, omonth: r[gptMonthKey(pid())] || 0,
  }, { tier: geminiTier() });
  $('todayCost').textContent = split.today;
  $('monthSplit').textContent = split.month;
}

// ---------- 설정 ----------
async function loadSettings() {
  const s = await platform.storage.local.get(['settings', 'profiles']);
  const raw = s.settings || {};
  const fresh = !Object.keys(raw).length; // 이 기기에 저장된 설정이 없음 = 새로 쓰는 사람
  profiles = s.profiles || [];
  // 먼저 쓸 AI·회사별 모델 (예전 설정은 고른 모델 하나로 정함)
  settings = migrateModels(normalizeAiSettings({ ...DEFAULT_SETTINGS, ...(fresh ? {} : { ...LEGACY_DEFAULTS, modelRev: 0 }), ...raw }));
  // 예전 버전: 키 하나(apiKey) → 이름 붙은 키 목록 (프로필로 옮기기 전까지만 둠)
  if (raw.apiKey && !(raw.keys && raw.keys.length)) {
    settings.keys = [{ id: crypto.randomUUID(), name: '내 키', key: raw.apiKey }];
  }
  delete settings.apiKey;
  delete settings.activeKeyId;
  // 화면에서 뺀 설정은 기본값으로 고정
  // 줄표 앞뒤는 원칙대로 항상 붙여 씀 (설정 없앰)
  Object.assign(settings, { effort: 'high', useToc: true, imageMax: 2000, unitSymbols: true, runThrough: true, timeWarnMin: 0, dashSpacing: 'attach' });
  // 화면에서 없앤 설정: 한 번 더 확인은 하지 않고 그림은 늘 자동으로 넣음. 예전 버전이 같은 설정을 읽어도 똑같이 움직이게 값은 남겨 둠
  Object.assign(settings, { verify: false, verifyFull: false, autoVisuals: true });
  if (!fresh && (raw.settingsRev || 0) < 2) { settings.zoom = true; settings.settingsRev = 2; }
  settings = migratePace({ ...settings, paceRev: raw.paceRev || 0 }); // 0.5.8: 예전 기본 쪽 넘김 간격(60~90초·40~60초)이면 30~55초로
  await platform.storage.local.set({ settings });
}
async function persist() {
  settings = applyTier(settings, myTier());
  await platform.storage.local.set({ settings });
  if (me()?.uid) quietly((s) => cloud.saveSettings(s, settings));
}
const needKeyMsg = () => (!unlocked ? '로그인해 주세요.' : '설정에서 AI 키를 넣어 주세요.');
/** 지금 쓸 수 있는 키 (교정 중에는 시작할 때의 키) */
const keysNow = () => ({ claude: runKey || unlocked?.key || '', gemini: runGKey || unlocked?.gkey || '', gpt: runOKey || unlocked?.okey || '' });
/** 한도에 걸린 AI를 쉬게 할 끝 시각 (이 창에서만 기억) */
const limitedUntil = {};
/** 그 AI를 왜 쉬게 했는지 (메모 문구용): '한도에 걸려서' | '답이 늦어서' | '바빠서' */
const restWhy = {};
/** 넘긴 까닭: 한도가 아닌데 '한도'라고 하지 않게 */
const switchWhy = (e) => (e?.badSpacing ? '띄어쓰기가 깨진 글을 줘서' : e?.status === 504 ? '답이 늦어서' : [500, 502, 503, 529].includes(e?.status) ? '바빠서' : '한도에 걸려서');
/** 이번에 쓸 AI 순서: 먼저 쓸 AI → 다른 AI (키 없는 AI는 빠짐, 한도로 쉬는 AI는 뒤로) */
const aiPlan = () => aiOrder(applyTier(settings, myTier()), keysNow(), limitedUntil);
/** 키가 하나라도 있으면 그 키 (교정을 시작할 수 있는지 볼 때) */
function activeKey() {
  return aiPlan()[0]?.key || '';
}
/**
 * task(ai)를 먼저 쓸 AI로 하고, 한도·크레딧·과부하 오류면 그 AI를 쉬게 한 뒤 다음 AI로 처음부터 다시 한다.
 * ai = {provider, model, key, switchedFrom?}
 */
/** 결과 메모 한 줄: 먼저 쓸 AI가 아닌 AI로 교정했으면 그 까닭 */
function aiNote(ai) {
  if (ai.provider === settings.priority) return '';
  const name = MODELS.find((m) => m.id === ai.model)?.label.split(' · ')[0] || ai.model;
  const first = AI_NAME[settings.priority];
  if (ai.switchedFrom) return `${AI_NAME[ai.switchedFrom]} ${restWhy[ai.switchedFrom] || '한도에 걸려서'} 이 쪽은 ${name}로 처음부터 다시 교정했어요.`;
  const why = restWhy[settings.priority];
  const resting = !why || why === '한도에 걸려서' ? `${first}가 한도에 걸려 쉬는 중이라` : `${first}가 조금 전 ${why} 잠시 쉬는 중이라`;
  return keysNow()[settings.priority] ? `${resting} 이 쪽은 ${name}로 교정했어요.` : `${first} 키가 없어서 이 쪽은 ${name}로 교정했어요.`;
}
async function withAi(task, { onSwitch } = {}) {
  const plan = aiPlan();
  if (!plan.length) throw new Error(needKeyMsg());
  let from = '';
  for (let i = 0; i < plan.length; i++) {
    const ai = { ...plan[i], switchedFrom: from };
    try {
      return await task(ai);
    } catch (e) {
      if (ai.provider === 'gemini' && e?.status === 429 && isFreeTierError(e.message)) setGeminiTier('free').catch(() => {}); // 무료 한도에 걸렸으니 무료 키
      if (!isLimitError(e) || i === plan.length - 1) throw e;
      limitedUntil[ai.provider] = Date.now() + limitRestMs(e);
      restWhy[ai.provider] = switchWhy(e);
      from = ai.provider;
      onSwitch?.(ai, plan[i + 1], e);
    }
  }
}

function renderMe() {
  const p = me();
  if (!p) return;
  paintAvatar($('meAvatar'), p);
  $('meName').textContent = p.displayName || p.name;
  $('meName2').textContent = p.displayName || p.name;
  $('meSub').textContent = TIER_LABEL[tierOf(p)];
  if (!$('nameInline').matches(':focus')) $('nameInline').value = p.displayName || '';
  paintKeyStates();
  $('btnDelGKey').classList.toggle('hidden', !p.gmask);
  $('btnDelOKey').classList.toggle('hidden', !p.omask);
  renderSavedInfo();
}
/** 이름 넣기·바꾸기 창: 계정 문서(displayName)와 로그인 계정에 같이 저장 */
function askName() {
  const dlg = $('nameDlg');
  if (dlg.open) return;
  const p = me();
  if (!p) return;
  $('nameTitle').textContent = p.displayName ? '이름 바꾸기' : '이름을 알려 주세요';
  $('nameInput').value = p.displayName || '';
  $('nameMsg').textContent = '';
  dlg.showModal();
  setTimeout(() => $('nameInput').focus(), 30);
}
/** 이름 저장 (계정 문서와 로그인 계정). 안 되면 까닭, 되면 '' */
async function setDisplayName(raw, say) {
  const p = me();
  const n = cleanName(raw);
  if (!n) return '이름을 넣어 주세요.';
  const s = online();
  if (!s) return NEED_NET;
  say?.('저장하는 중…');
  try {
    await cloud.setName(s, n);
    await keepSession();
  } catch (err) {
    return err instanceof OfflineError ? NEED_NET : err.message;
  }
  p.displayName = n;
  await platform.storage.local.set({ profiles });
  // 이 기기에 저장한 목록의 이름도
  const sv = findSaved(saved, p.name);
  if (sv) await storeSaved(upsertSaved(saved, { ...sv, name: n })).catch(() => {});
  renderMe();
  return '';
}
async function saveName(e) {
  e.preventDefault();
  const err = await setDisplayName($('nameInput').value, (t) => { $('nameMsg').textContent = t; });
  if (err) { $('nameMsg').textContent = err; return; }
  $('nameDlg').close('ok');
  msg('settingsMsg', '이름을 저장했어요.');
}
async function saveNameInline() {
  const err = await setDisplayName($('nameInline').value);
  if (err) { fieldErr('nameBox', err); return; }
  toggleBox('nameBox', null, false);
  msg('settingsMsg', '이름을 저장했어요.');
}
/** 접힌 칸 펼치기·접기. ▸ 버튼(.fold[data-fold=칸 id])의 화살표도 같이 */
function toggleBox(box, btn, on = !$(box).classList.contains('open')) {
  if (!on && $(box).contains($('settingsMsg'))) clearFieldErr();
  $(box).classList.toggle('open', on);
  if (btn) $(btn).classList.toggle('white', on);
  for (const b of document.querySelectorAll(`.fold[data-fold="${box}"]`)) b.setAttribute('aria-expanded', String(on));
  // 이 칸에 바로 있는 입력칸으로만 (안에 접혀 있는 다른 칸의 입력칸은 건너뜀)
  if (on) setTimeout(() => [...$(box).querySelectorAll('input:not([type=file]):not([type=checkbox])')].find((i) => i.closest('.adv') === $(box))?.focus(), 50);
}
for (const b of document.querySelectorAll('.fold[data-fold]')) b.addEventListener('click', () => {
  toggleBox(b.dataset.fold);
  showBox(b.dataset.fold);
});
/** 펼친 칸이 화면 아래로 숨었으면 다 보일 만큼만 올림 (다 펼쳐진 뒤에 재고, 화면보다 긴 칸은 그대로 둠) */
function showBox(box) {
  setTimeout(() => {
    const el = $(box);
    if (el.classList.contains('open') && el.offsetHeight < innerHeight * .7) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, 380);
}
async function changeKey() {
  const p = me();
  const apiKey = $('newKeyValue').value.trim();
  if (!isApiKey(apiKey)) { fieldErr('changeKeyBox', 'API 키 형식이 아니에요. sk-ant- 로 시작하는 키를 붙여 넣어 주세요.'); return; }
  const pw = $('changeKeyPw').value;
  if (!(await unlockKeys(p, pw))) { fieldErr('changeKeyBox', 'Silo 비밀번호가 맞지 않아요.'); return; }
  const had = !!p.mask;
  p.enc = await encryptKey(apiKey, pw);
  p.mask = maskKey(apiKey);
  await saveProfiles();
  unlocked.key = apiKey;
  await platform.storage.session.set({ unlock: unlocked });
  $('newKeyValue').value = '';
  $('changeKeyPw').value = '';
  toggleBox('changeKeyBox', null, false);
  keyCheck.pid = ''; // 새 키를 다시 확인
  renderMe();
  msg('settingsMsg', had ? '키를 바꿨어요.' : 'Claude 키를 넣었어요.');
}
/** Gemini 키 넣기·바꾸기: Claude 키처럼 로그인 비밀번호로 잠가 저장 (온라인 계정에도) */
async function setGeminiKey() {
  const p = me();
  const gk = $('newGKey').value.trim();
  if (!isGeminiKey(gk)) {
    fieldErr('gKeyBox', /^sk-/.test(gk) ? '이건 Gemini 키가 아니에요. 구글 AI Studio에서 받은 Gemini 키를 넣어 주세요.' : 'Gemini 키를 띄어쓰기 없이 통째로 붙여 넣어 주세요.');
    return;
  }
  const pw = $('gKeyPw').value;
  if (!(await unlockKeys(p, pw))) { fieldErr('gKeyBox', 'Silo 비밀번호가 맞지 않아요.'); return; }
  // 키가 진짜 되는지 구글에 물어봄 (비용 없음). 인터넷이 안 되면 일단 저장
  msg('settingsMsg', 'Gemini 키를 확인하는 중…');
  const v = await verifyGeminiKey(gk);
  if (!v.ok && !v.offline) { fieldErr('gKeyBox', `구글이 이 키를 받지 않아요: ${v.reason}`); return; }
  p.genc = await encryptKey(gk, pw);
  p.gmask = maskKey(gk);
  await saveProfiles();
  unlocked.gkey = gk;
  await platform.storage.session.set({ unlock: unlocked });
  $('newGKey').value = '';
  $('gKeyPw').value = '';
  toggleBox('gKeyBox', null, false);
  keyCheck.pid = '';
  renderMe();
  msg('settingsMsg', 'Gemini 키를 넣었어요. 1순위나 2순위 AI에서 Gemini를 고르면 써요.');
}
async function deleteGeminiKey() {
  const p = me();
  if (!p.enc && !p.oenc) { fieldErr('gKeyBox', '키가 하나는 있어야 해요. 다른 AI 키를 먼저 넣은 뒤 지워 주세요.'); return; }
  if (!(await ask({ title: 'Gemini 키를 지울까요?', body: '지우면 Gemini 모델로 교정할 수 없어요.', ok: '지우기', danger: true }))) return;
  p.genc = '';
  p.gmask = '';
  await saveProfiles();
  unlocked.gkey = '';
  await platform.storage.session.set({ unlock: unlocked });
  keyCheck.pid = '';
  renderMe();
  msg('settingsMsg', 'Gemini 키를 지웠어요.');
}
/** GPT 키 넣기·바꾸기: 다른 키처럼 로그인 비밀번호로 잠가 저장 (온라인 계정에도) */
async function setGptKey() {
  const p = me();
  const ok = $('newOKey').value.trim();
  if (!isGptKey(ok)) {
    fieldErr('oKeyBox', /^sk-ant-/.test(ok) ? '이건 Claude 키예요. OpenAI에서 받은 키를 넣어 주세요.' : 'GPT 키 형식이 아니에요. sk- 로 시작하는 키를 붙여 넣어 주세요.');
    return;
  }
  const pw = $('oKeyPw').value;
  if (!(await unlockKeys(p, pw))) { fieldErr('oKeyBox', 'Silo 비밀번호가 맞지 않아요.'); return; }
  // 키가 진짜 되는지 OpenAI에 물어봄 (비용 없음). 인터넷이 안 되면 일단 저장
  msg('settingsMsg', 'GPT 키를 확인하는 중…');
  const v = await verifyGptKey(ok);
  if (!v.ok && !v.offline) { fieldErr('oKeyBox', `OpenAI가 이 키를 받지 않아요: ${v.reason}`); return; }
  p.oenc = await encryptKey(ok, pw);
  p.omask = maskKey(ok);
  await saveProfiles();
  unlocked.okey = ok;
  await platform.storage.session.set({ unlock: unlocked });
  $('newOKey').value = '';
  $('oKeyPw').value = '';
  toggleBox('oKeyBox', null, false);
  keyCheck.pid = '';
  renderMe();
  showTodayCost();
  msg('settingsMsg', 'GPT 키를 넣었어요. 1순위나 2순위 AI에서 GPT를 고르면 써요.');
}
async function deleteGptKey() {
  const p = me();
  if (!p.enc && !p.genc) { fieldErr('oKeyBox', '키가 하나는 있어야 해요. 다른 AI 키를 먼저 넣은 뒤 지워 주세요.'); return; }
  if (!(await ask({ title: 'GPT 키를 지울까요?', body: '지우면 GPT 모델로 교정할 수 없어요.', ok: '지우기', danger: true }))) return;
  p.oenc = '';
  p.omask = '';
  await saveProfiles();
  unlocked.okey = '';
  await platform.storage.session.set({ unlock: unlocked });
  keyCheck.pid = '';
  renderMe();
  showTodayCost();
  msg('settingsMsg', 'GPT 키를 지웠어요.');
}
async function changePassword() {
  const p = me();
  const ks = await unlockKeys(p, $('oldPw').value);
  if (!ks) { fieldErr('changePwBox', '지금 비밀번호가 맞지 않아요.'); return; }
  const bad = checkPassword($('newPw').value, $('newPw2').value);
  if (bad) { fieldErr('changePwBox', bad); return; }
  const locked = await lockKeys(ks, $('newPw').value);
  if (p.uid) {
    // 온라인 계정은 서버 비밀번호도 같이 바꿔야 함 (인터넷 필요)
    if (!online()) { fieldErr('changePwBox', '비밀번호를 바꾸려면 인터넷이 될 때 다시 로그인해 주세요.'); return; }
    try {
      await cloud.changePassword(online(), { id: p.name, password: $('newPw').value, ...locked });
      await keepSession();
    } catch (e) {
      fieldErr('changePwBox', e instanceof OfflineError ? NEED_NET : e.message);
      return;
    }
  }
  Object.assign(p, locked);
  keepRecovery(p, ks.mpw, $('newPw').value);
  await saveProfiles();
  // 이 기기에 저장해 둔 비밀번호도 새것으로
  const sv = findSaved(saved, p.name);
  if (sv) await storeSaved(upsertSaved(saved, { ...sv, pw: $('newPw').value })).catch(() => {});
  for (const id of ['oldPw', 'newPw', 'newPw2']) $(id).value = '';
  toggleBox('changePwBox', null, false);
  msg('settingsMsg', '비밀번호를 바꿨어요.');
}
async function deleteProfile() {
  const p = me();
  if (!p || running) return;
  if (p.uid && !online()) { fieldErr('deleteBox', '계정을 지우려면 인터넷이 될 때 다시 로그인해 주세요.'); return; }
  if (!(await ask({ title: `“${p.name}” 계정을 지울까요?`, body: '온라인 계정과 이 컴퓨터의 키·책 진행 기록이 모두 지워져요. 되돌릴 수 없어요.', ok: '지우기', danger: true }))) return;
  if (p.uid) {
    try { await cloud.deleteAccount(online()); } catch (e) { fieldErr('deleteBox', e instanceof OfflineError ? NEED_NET : e.message); return; }
    if (p.mypickId && unlocked.mpw) await cloud.dropRecovery({ id: p.name, mypickId: p.mypickId, mypickPw: unlocked.mpw }).catch((e) => console.warn('비밀번호 찾기 기록 지우기 실패', e));
  }
  await platform.storage.local.remove(pendKey(p.id));
  await platform.storage.local.remove(profileDataKeys(await platform.storage.local.get(null), p.id));
  profiles = profiles.filter((x) => x.id !== p.id);
  if (findSaved(saved, p.name)) await storeSaved(removeSaved(saved, p.name)).catch(() => {});
  await saveProfiles();
  await lock();
}

const ADV_FIELDS = {
  zoom: 'checked', pacing: 'checked', paceMinSec: 'value', paceMaxSec: 'value',
};
/** 프로필 사진 바꾸기: 계정 문서에 올려 어느 기기에서나 보이게, 이 기기에 저장한 목록에도 */
async function setPhoto({ photo, avatar }) {
  const p = me();
  if (!p) return;
  p.photo = photo;
  p.avatar = avatar;
  await platform.storage.local.set({ profiles });
  const s = online();
  if (s) await cloud.setPhoto(s, { photo, avatar }).then(keepSession).catch((e) => console.warn('사진 온라인 저장 실패', e));
  const sv = findSaved(saved, p.name);
  if (sv) await storeSaved(upsertSaved(saved, { ...sv, photo, avatar })).catch(() => {});
  renderMe();
  return !!s;
}
async function pickPhoto() {
  const f = $('photoFile').files?.[0];
  $('photoFile').value = '';
  if (!f) return;
  if (!online()) { msg('settingsMsg', NEED_NET); return; }
  let photo;
  try { photo = await photoFromFile(f); } catch (e) { msg('settingsMsg', e.message); return; }
  await setPhoto({ photo, avatar: me().avatar || '' });
  msg('settingsMsg', '프로필 사진을 바꿨어요.');
}

/** 1순위·2순위 AI 고르기 칸 */
function fillAiSelects() {
  const s1 = $('ai1');
  s1.innerHTML = '';
  for (const m of MODELS) s1.add(new Option(m.label, m.id));
  s1.value = settings.model;
  const s2 = $('ai2');
  s2.innerHTML = '';
  s2.add(new Option('없음 (1순위만 씀)', ''));
  for (const m of MODELS.filter((x) => providerOf(x.id) !== settings.priority)) s2.add(new Option(m.label, m.id));
  s2.value = settings.fallback === false ? '' : settings[`${settings.second}Model`];
  if (me()) paintNeedKey(me());
}
for (const id of ['ai1', 'ai2', 'legacyKey']) pickMenu($(id));
// 고른 AI의 키가 없으면 그 자리에서 알림 (키 칸은 세부 설정 안에 있음). 교정할 AI가 하나도 없을 때만 빨강
const KEY_BOX = { claude: 'changeKeyBox', gemini: 'gKeyBox', gpt: 'oKeyBox' };
let needKeyOf = '';
function paintNeedKey(p) {
  const has = { claude: p.mask, gemini: p.gmask, gpt: p.omask };
  for (const o of document.querySelectorAll('#ai1 option, #ai2 option')) o.dataset.note = o.value && !has[providerOf(o.value)] ? '키 없음' : '';
  const first = !has[settings.priority];
  needKeyOf = first ? settings.priority : settings.fallback !== false && !has[settings.second] ? settings.second : '';
  $('needKey').classList.toggle('hidden', !needKeyOf);
  const runs = aiPlan()[0]?.provider; // 실제로 교정할 AI
  $('needKey').classList.toggle('err', !runs);
  if (needKeyOf) {
    $('needKeyTxt').textContent = !runs ? `${AI_NAME[needKeyOf]} 키가 없어요`
      : first ? `${AI_NAME[needKeyOf]} 키가 없어서 ${AI_NAME[runs]}로 교정해요` : `${AI_NAME[needKeyOf]} 키가 없어서 2순위는 쉬어요`;
  }
}
$('btnNeedKey').addEventListener('click', () => {
  toggleBox('moreBox', null, true);
  toggleBox(KEY_BOX[needKeyOf], null, true);
  setTimeout(() => $(KEY_BOX[needKeyOf])?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 360);
});
// 키 상태: 키 글자 대신 "키 유효 / 키 없음"만. 유효한지는 로그인한 뒤 한 번 회사에 물어봄 (비용 없음)
const keyCheck = { pid: '', claude: '', gemini: '', gpt: '' }; // '', 'checking', 'ok', 'bad', 'unknown'
const KEY_LABEL = { '': '있음', checking: '확인하는 중…', ok: '유효', bad: '맞지 않아요', unknown: '있음 (확인 못 함)', lost: '다시 넣어 주세요' };
function paintKeyStates() {
  const p = me();
  if (!p) return;
  const one = (el, has, st) => {
    $(el).textContent = has ? KEY_LABEL[st] : '없음';
    $(el).nextElementSibling.querySelector('.when-closed').textContent = has ? '바꾸기' : '넣기';
    $(el).dataset.state = has ? (st || 'has') : 'none';
  };
  one('claudeKeyState', !!p.mask, keyCheck.claude);
  one('geminiKeyState', !!p.gmask, keyCheck.gemini);
  // GPT 칸을 모르는 예전 앱에서 비밀번호를 바꾸면 GPT 키만 옛 비밀번호로 잠긴 채 남아 못 풂
  one('gptKeyState', !!p.omask, unlocked && !unlocked.okey ? 'lost' : keyCheck.gpt);
  if (p.gmask && keyCheck.gemini === 'ok') $('geminiKeyState').textContent += { free: ' · 무료 키', paid: ' · 유료 키' }[geminiTier()] || '';
  paintNeedKey(p);
  if (keyCheck.pid !== p.id) checkKeys();
}
async function verifyClaudeKey(key) {
  try {
    const res = await fetch('https://api.anthropic.com/v1/models?limit=1', {
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    });
    if (res.ok) return 'ok';
    return res.status === 401 || res.status === 403 ? 'bad' : 'unknown';
  } catch {
    return 'unknown';
  }
}
async function checkKeys() {
  const p = me();
  if (!p || !unlocked) return;
  Object.assign(keyCheck, { pid: p.id, claude: unlocked.key ? 'checking' : '', gemini: unlocked.gkey ? 'checking' : '', gpt: unlocked.okey ? 'checking' : '' });
  paintKeyStates();
  const state = (v) => (v.ok ? 'ok' : v.offline ? 'unknown' : 'bad');
  const [c, g, o] = await Promise.all([
    unlocked.key ? verifyClaudeKey(unlocked.key) : '',
    unlocked.gkey ? verifyGeminiKey(unlocked.gkey).then(state) : '',
    unlocked.okey ? verifyGptKey(unlocked.okey).then(state) : '',
  ]);
  if (keyCheck.pid !== p.id) return;
  Object.assign(keyCheck, { claude: c, gemini: g, gpt: o });
  paintKeyStates();
  if (g === 'ok') checkGeminiTier(p, unlocked.gkey).catch((e) => console.warn('Gemini 키 종류 확인 실패', e));
}
function fillForms() {
  fillAiSelects();
  for (const [id, prop] of Object.entries(ADV_FIELDS)) $(id)[prop] = settings[id];
  $('paceBox').classList.toggle('open', !!settings.pacing);
  paintTierLocks();
  renderMe();
  if (typeof paintWake === 'function') paintWake().catch(() => {});
  if (typeof paintAutoSubmit === 'function') paintAutoSubmit().catch(() => {});
}
/**
 * 상세 설정은 바꾸는 즉시 저장 (저장 버튼 없음).
 * typing: 숫자 칸에 입력하는 중 — 칸 값을 고쳐 쓰지 않고 저장만. 칸을 벗어나면(change) 최소·최대를 맞춰 보여 줌
 */
async function saveAdvanced({ typing = false } = {}) {
  for (const [id, prop] of Object.entries(ADV_FIELDS)) {
    let v = $(id)[prop];
    if (['imageMax', 'timeWarnMin', 'paceMinSec', 'paceMaxSec'].includes(id)) v = Math.max(0, Number(v) || 0);
    settings[id] = v;
  }
  if (settings.paceMaxSec < settings.paceMinSec) settings.paceMaxSec = settings.paceMinSec;
  if (!typing) fillForms();
  await persist();
  msg('advancedMsg', '저장했어요.');
}
let advTimer;
for (const [id, prop] of Object.entries(ADV_FIELDS)) {
  $(id).addEventListener('change', () => { clearTimeout(advTimer); saveAdvanced(); });
  if (prop === 'value') $(id).addEventListener('input', () => { clearTimeout(advTimer); advTimer = setTimeout(() => saveAdvanced({ typing: true }), 600); });
}
function msg(id, text) {
  if (id === 'settingsMsg') clearFieldErr();
  $(id).textContent = text;
  clearTimeout(msg[id]);
  msg[id] = setTimeout(() => { $(id).textContent = ''; }, 3000);
}

/** 설정에서 잘못 넣은 칸 바로 아래에 빨간 글로 알림. 칸을 고치거나 접으면 사라짐 */
function fieldErr(box, text) {
  const el = $('settingsMsg');
  clearTimeout(msg.settingsMsg);
  clearFieldErr();
  el.textContent = text;
  el.className = 'err-line';
  const bad = $(box).querySelector(/비밀번호/.test(text) ? 'input[type=password]' : 'input:not([type=checkbox])');
  bad?.setAttribute('aria-invalid', 'true');
  const keyFld = bad?.closest('.keyset > .fld:first-child');
  if (keyFld) { keyFld.after(el); bad.focus({ preventScroll: true }); } // 키가 틀리면 비밀번호 칸 밑이 아니라 키 칸 바로 밑에
  else $(box).querySelector('.adv-in').append(el);
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function clearFieldErr() {
  const el = $('settingsMsg');
  if (el.className !== 'err-line') return;
  el.textContent = '';
  el.className = 'set-msg';
  for (const i of $('setBody').querySelectorAll('[aria-invalid]')) i.removeAttribute('aria-invalid');
  $('advancedMsg').before(el);
}
$('setBody').addEventListener('input', clearFieldErr);

// ---------- 공통 ----------
function setProgress(text) {
  $('progress').classList.toggle('hidden', !text);
  $('progress').textContent = text || '';
  phone?.paint();
}
function setError(text) {
  $('error').classList.toggle('hidden', !text);
  placeError();
  // 빈 칸 가운데에 뜰 때는 문장마다 한 줄
  const inBox = $('result').contains($('error'));
  $('error').textContent = inBox ? (text || '').replace(/([.!?]) /g, '$1\n') : text || '';
  phone?.onError(text || '');
}
/** 오류 글 자리: 결과가 없으면 빈 칸 가운데(칸이 밀리지 않게), 있으면 칸 위 */
function placeError() {
  if (PHONE) return; // 핸드폰은 늘 아래 조작 줄 위
  const inBox = $('result').dataset.state === 'empty';
  if (inBox === $('result').contains($('error'))) return;
  if (inBox) $('placeholder').after($('error'));
  else $('progress').before($('error'));
}
new MutationObserver(placeError).observe($('result'), { attributes: true, attributeFilter: ['data-state'] });
/** 교정 중이면 결과 칸 한 줄로, 아니면 작은 알림 줄로 */
function status(text) {
  if (stepper.active) stepper.note(text);
  else if ($('result').dataset.state === 'busy') showStepLine(text); // 자동 모드 시작 전 목차 읽기: 결과 칸에
  else setProgress(text);
}
function setBusy(busy) {
  for (const id of ['btnAnalyze', 'btnApply', 'btnReviewed']) $(id).disabled = busy || (running && id !== 'btnAnalyze');
  $('btnAuto').disabled = busy || running;
  phone?.onBusy(busy);
}

// ---------- 교정 중 한 줄 표시 ----------
// 실제로 그 일을 시작하면 바뀌는 단계만 보여 준다. AI 답을 기다리는 동안에는 지난 시간만 한 줄로.
const STEPS = [
  ['read', '편집 화면 읽는 중'],
  ['pageno', '쪽 번호 확인하는 중'],
  ['image', '원본 이미지 가져오는 중'],
  ['enhance', '원본 이미지 개선 중'],
  ['watermark', '워터마크 걸러내는 중'],
  ['send', 'AI에게 원본 보내는 중'],
  ['foot', '각주 찾는 중'],
  ['verify', '작은 글씨 다시 확인하는 중'],
  ['check', '오류 검증 중'],
  ['visual', '시각자료 자르는 중'],
  ['format', '서식 맞추는 중'],
  ['insert', '편집기에 넣는 중'],
];
const STEP_AT = Object.fromEntries(STEPS.map(([k], i) => [k, i]));
const MIN_MS = 250; // 따라잡을 때 한 단계 최소 표시

function showStepLine(text, { live = false } = {}) {
  const line = $('stepLine');
  const old = line.firstElementChild;
  // 경과 시간처럼 같은 줄이 1초마다 바뀌면 글자만 바꾼다 (흔들리지 않게)
  if (live && old?.dataset.live) { old.textContent = text; return; }
  const span = document.createElement('span');
  span.textContent = live ? text : `${text}…`;
  if (live) span.dataset.live = '1';
  line.replaceChildren(span);
  $('result').dataset.state = 'busy';
}
const clock = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const stepper = {
  active: false,
  start() {
    Object.assign(this, { active: true, shown: -1, target: -1, at: 0, aiFrom: 0, skip: new Set(), text: {}, waiters: [], pending: '' });
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 50);
  },
  reach(k, text) {
    if (!this.active) return;
    if (text) this.text[k] = text;
    this.skip.delete(k);
    this.target = Math.max(this.target, STEP_AT[k]);
    this.tick();
  },
  skipStep(k) { if (this.active) this.skip.add(k); },
  /** 단계 목록에 없는 한 줄 (목차 읽기 등). 표시가 지금 하는 일까지 따라잡은 뒤에 보여 준다 */
  note(text) { this.pending = text; this.tick(); },
  tick() {
    if (!this.active) return;
    const now = Date.now();
    if (this.shown < this.target && (this.shown < 0 || now - this.at >= MIN_MS)) {
      this.pending = '';
      let i = this.shown + 1;
      while (i < this.target && this.skip.has(STEPS[i][0])) i++;
      this.shown = i;
      this.at = now;
      const [k, t] = STEPS[i];
      showStepLine(this.text[k] || t);
    } else if (this.pending && this.shown >= this.target && now - this.at >= MIN_MS) {
      showStepLine(this.pending);
      this.pending = '';
      this.at = now;
    } else if (this.aiFrom && this.shown === STEP_AT.send && this.target <= this.shown && now - this.at >= MIN_MS) {
      showStepLine(`AI가 읽고 고치는 중 · ${clock(now - this.aiFrom)}`, { live: true });
    }
    this.waiters = this.waiters.filter((w) => !w());
  },
  /** k 단계까지 보여 준 뒤에 끝난다 */
  until(k) {
    this.reach(k);
    return new Promise((res) => {
      const chk = () => {
        if (this.active && !(this.shown >= STEP_AT[k] && Date.now() - this.at >= MIN_MS)) return false;
        res();
        return true;
      };
      if (!chk()) this.waiters.push(chk);
    });
  },
  stop() {
    this.active = false;
    clearInterval(this.timer);
    for (const w of this.waiters || []) w();
    this.waiters = [];
  },
};

/** 결과 칸 비우기 (교정 전 상태) */
function resetBox() {
  current = null;
  $('result').dataset.state = 'empty';
  updateEmphasis();
}
/** 교정이 실패하면 전에 보이던 대로 */
function restoreBox() {
  $('result').dataset.state = current ? 'done' : 'empty';
}

async function getEditorTab() {
  const isEditor = (t) => /mypickebook\.org\/making\/make_book\.html/.test(t?.url || '') || isPracticeUrl(t?.url);
  const [tab] = await platform.tabs.query({ active: true, currentWindow: true });
  if (isEditor(tab)) return tab;
  const all = (await platform.tabs.query({})).filter(isEditor);
  if (all.length === 1) return all[0];
  throw new Error(all.length > 1
    ? '편집 화면이 여러 개 열려 있어요. 작업할 편집 화면 탭을 선택한 상태에서 눌러 주세요.'
    : `마이픽 편집 화면(make_book.html)을 열고 눌러 주세요.${TEST_APP ? ` 시험해 보려면 “${LABEL.practice}”를 눌러 주세요.` : ''}`);
}
// 편집 화면에서 바로 끝나는 함수(읽기, 넣기, 저장, 쪽 이동)를 기다리는 최대 시간. 지나면 오류로 끝낸다.
// 플랫폼 쪽 답이 끝내 오지 않아도 자동 모드가 한 단계(예: "편집기에 넣는 중")에서 멈춰 있지 않게 하는 안전장치.
// 사이트에서 이미지·목차를 받아 오는 함수는 인터넷 사정에 따라 오래 걸릴 수 있어 여기서 끊지 않는다.
const PAGE_LIMIT_MS = { pageRead: 15000, pageGoto: 15000, pageApply: 20000, pageSave: 30000 };
async function runInPage(tabId, func, args = []) {
  const ms = PAGE_LIMIT_MS[func.name];
  if (!ms) return runInPageNow(tabId, func, args);
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`편집 화면이 ${ms / 1000}초 동안 답하지 않았어요.`)), ms);
  });
  try {
    return await Promise.race([runInPageNow(tabId, func, args), late]);
  } finally {
    clearTimeout(timer);
  }
}
async function runInPageNow(tabId, func, args) {
  const tab = await platform.tabs.get(tabId);
  if (isPracticeUrl(tab.url)) {
    // 연습 페이지는 확장 프로그램 안의 페이지라 같은 함수를 그 페이지가 직접 실행한다
    const r = await platform.runtime.sendMessage({ practiceCall: true, tabId, fn: func.name, args });
    if (!r) throw new Error('테스트 화면이 아직 준비되지 않았어요.');
    if (!r.ok) throw new Error(r.error);
    return r.result;
  }
  const [r] = await platform.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args });
  return r?.result;
}
function fmtTime(sec) {
  if (sec == null) return '?';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h ? `${h}시간 ${m}분` : `${m}분`;
}

// ---------- 책별 기록 ----------
async function getBook(bookIdx) {
  const key = bookKey(pid(), bookIdx);
  const s = await platform.storage.local.get([key, tocKey(bookIdx)]);
  const book = s[key] || { pages: {}, toc: null };
  // 목차는 이 기기의 모든 계정이 함께 씀: 다른 계정이 읽었거나 고친 목차가 있으면 그것을 씀
  const shared = s[tocKey(bookIdx)];
  if (shared?.toc && shared.tocVersion === TOC_VERSION) {
    book.toc = shared.toc;
    book.tocNotes = shared.tocNotes || '';
    book.tocVersion = shared.tocVersion;
    book.tocError = '';
    book.tocTries = 0;
  }
  softenOtherPageNotes(book); // 예전 버전이 빨강으로 저장한 "다음 쪽에 설명 없음" 주석 표시는 노랑으로
  dropOwnNextNotes(book); // 예전 버전이 번호마다 달던 "설명을 다음 쪽에서 찾지 못함"은 지움 (미주 책 도배)
  // 첫 버전이 저장한 엉뚱한 목차(단계 표시 없음)는 버린다
  if (book.toc && (book.tocVersion !== TOC_VERSION || !/@@/.test(book.toc))) {
    book.toc = null;
    book.tocNotes = '';
  }
  return book;
}
async function putBook(bookIdx, book) {
  book.lastOpened = Date.now();
  const set = { [bookKey(pid(), bookIdx)]: book };
  if (book.toc) set[tocKey(bookIdx)] = { toc: book.toc, tocNotes: book.tocNotes || '', tocVersion: book.tocVersion, lastOpened: book.lastOpened };
  await platform.storage.local.set(set);
}
/** 2일 동안 열지 않은 책의 기록을 지운다 */
async function cleanupBooks() {
  const stale = staleBookKeys(await platform.storage.local.get(null));
  if (stale.length) await platform.storage.local.remove(stale);
}
function headingsSoFar(book, currPage) {
  const lines = [];
  for (const p of Object.keys(book.pages).map(Number).filter((p) => p < currPage).sort((a, b) => a - b)) {
    for (const line of book.pages[p].text.split('\n')) {
      if (/^@@(\[|\{|\(|H4\(|H5\()/.test(line)) lines.push(`${p}쪽: ${line}`);
    }
  }
  return lines.slice(-30).join('\n');
}
/** 앞쪽들에서 쓴 주석 이름(각주/미주/주석…)과 시각자료 제목 줄 (같은 책 안에서 같은 형식을 쓰게) */
function earlierPages(book, currPage) {
  return Object.keys(book.pages).map(Number).filter((p) => p < currPage).sort((a, b) => a - b).map((p) => [p, book.pages[p].text || '']);
}
function noteLabelsSoFar(book, currPage) {
  const names = new Set();
  for (const [, t] of earlierPages(book, currPage)) for (const m of t.matchAll(/\[(각주|미주|주석|후주|주)(\d+|\*+)/g)) names.add(m[1]);
  return [...names].join(', ');
}
/** 배정 범위 안 앞쪽에서 첨자 제작자 주를 이미 썼는지 (배정 15쪽에 한 번만) */
function subscriptNoteUsed(book, info) {
  const from = isNaN(info.minPage) ? -Infinity : info.minPage;
  return earlierPages(book, info.currPage).some(([p, t]) => p >= from && hasSubscriptNote(t));
}
function visualTitlesSoFar(book, currPage) {
  const out = [];
  for (const [p, t] of earlierPages(book, currPage)) {
    for (const line of t.split('\n')) if (/^\[(그림|사진|그래프|도표|지도|표|글상자)\]/.test(line)) out.push(`${p}쪽: ${line}`);
  }
  return out.slice(-6).join('\n');
}

// ---------- 화면 상태 ----------
let lastStatusError = '';
async function refreshStatus() {
  try {
    const tab = await getEditorTab();
    const info = await runInPage(tab.id, pageRead);
    const book = await getBook(info.bookIdx);
    const rec = book.pages[info.currPage];
    pageDone = rec ? { page: info.currPage, reviewed: !!rec.reviewed } : null;
    updateEmphasis();
    // 연 책은 기록이 지워지지 않게 표시 (한 시간에 한 번만 쓴다)
    if (!running && Date.now() - (book.lastOpened || 0) > 3600 * 1000) await putBook(info.bookIdx, book);
    showTocState(book);
    updateReviewBadge(book);
    lastStatusError = '';
    await followEditorPage(tab, info).catch(() => {});
    phone?.onStatus({ tab, info, book });
    return { tab, info };
  } catch (e) {
    lastStatusError = e.message;
    phone?.onStatus(null);
    return null;
  }
}

function showTocState(book) {
  const failed = settings.useToc && !book.toc && book.tocError;
  $('tocAlert').classList.toggle('hidden', !failed);
  $('tocStatus').textContent = book.toc ? '' : (book.tocError ? `목차 읽기 실패: ${book.tocError}` : '');
  if (!$('tocText').matches(':focus')) $('tocText').value = book.toc || '';
  $('tocNotes').textContent = book.tocNotes || '';
}

// ---------- 목차 ----------
async function ensureToc(tab, info, book, signal) {
  // 실패하면 한 번 더 시도하고, 그래도 안 되면 “다시 읽기” 전까지 두지 않음
  if (!settings.useToc || book.toc || (book.tocError && (book.tocTries || 0) >= 2)) return;
  status('목차 이미지를 가져오는 중 (책마다 처음 한 번)');
  try {
    const toc = await runInPage(tab.id, pageFetchToc, [info.bookIdx]);
    if (!toc?.ok) throw new Error(toc?.error || '목차 페이지를 열지 못함');
    if (!toc.images?.length) throw new Error('목차 이미지가 없음');
    status(`목차 ${toc.images.length}쪽을 읽고 단계를 정리하는 중`);
    const imgs = [];
    for (const u of toc.images) imgs.push((await downscaleImage(u, 1800)).dataUrl);
    const rt = await withAi(async (ai) => {
      const r = await callClaude({
        apiKey: ai.key, model: ai.model, effort: settings.effort,
        images: imgs, userText: buildTocMessage(info.bookInfo, toc.text), signal, onWait: status,
        system: TOC_SYSTEM_PROMPT, schema: TOC_SCHEMA,
      });
      addCost(estimateCostUsd(ai.model, r.usage, { free: ai.provider === 'gemini' && geminiTier() === 'free' }), ai.provider);
      return r;
    }, { onSwitch: (a, b, e) => status(`${AI_NAME[a.provider]} ${switchWhy(e)} 목차를 ${AI_NAME[b.provider]}로 다시 읽는 중`) });
    if (!/@@/.test(rt.result.toc || '')) throw new Error('정리 결과에 단계 표시가 없음');
    book.toc = rt.result.toc.trim();
    book.tocNotes = rt.result.notes || '';
    book.tocVersion = TOC_VERSION;
    book.tocError = '';
    book.tocTries = 0;
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    book.tocError = e.message || String(e);
    book.tocTries = (book.tocTries || 0) + 1;
  }
  await putBook(info.bookIdx, book);
  showTocState(book);
}

// ---------- 교정 ----------
async function analyze() {
  setError('');
  if (reviewOpen()) await showReview(false);
  const tab = await getEditorTab();
  if (!activeKey()) throw new Error(needKeyMsg());
  abort = new AbortController();
  setProgress('');
  stepper.start();
  stepper.reach('read');
  const info = await runInPage(tab.id, pageRead);
  if (!info.editorFound) throw new Error('편집기를 찾지 못했어요. 페이지가 다 열렸는지 확인해 주세요.');
  if (!info.imgSrc) throw new Error('원본 이미지(#book_img)를 찾지 못했어요.');
  // OCR 원문: 쪽을 처음 열 때 저장해 두고 다시 교정해도 그것으로 비교 (편집기에 이미 넣은 결과는 OCR이 아님)
  const ocrPick = await (async () => {
    const b = await getBook(info.bookIdx);
    const p = pickOcr(editorHtmlToText(info.ocrHtml), b.ocr?.[info.currPage], b.pages[info.currPage]?.text);
    if (p.save) {
      b.ocr = { ...(b.ocr || {}), [info.currPage]: p.text };
      await putBook(info.bookIdx, b);
    }
    return p;
  })();
  // 띄어쓰기가 깨진 글(예전에 잘못 넣은 쪽 등)은 AI가 따라 쓰지 않게 빼고 이미지만 보냄
  const ocrText = brokenSpacing(ocrPick.text) ? '' : ocrPick.text;

  stepper.reach('image');
  const img = await runInPage(tab.id, pageFetchImage, [info.imgSrc]);
  if (!img?.ok) throw new Error('원본 이미지를 가져오지 못했어요: ' + (img?.error || ''));
  stepper.reach('enhance');
  // 첫 교정은 확대본 없이. 확대본은 필요한 쪽에서만 2차 확인 때 보낸다
  const sent = await downscaleImage(img.dataUrl, 2000);

  const page = async (ai) => {
    let zoomImgs = [];
    const book = await getBook(info.bookIdx);
    await ensureToc(tab, info, book, abort.signal);

    const prev = book.pages[info.currPage - 1];
    const linked = new Set((book.links || []).map((l) => `${l.from}:${l.label}`));
    const pendingFootnotes = [info.currPage - 2, info.currPage - 1]
      .flatMap((p) => (book.pages[p]?.footMissing || []).filter((l) => !linked.has(`${p}:${l}`)).map((l) => `${p}쪽 [${l}]`))
      .join(', ');
    const ctx = {
      bookInfo: info.bookInfo,
      tip: info.tipText + (info.tipImages?.length ? '\n(제작 Tip에 이미지가 있어요. 이미지 내용은 볼 수 없으니 관련 판단이 필요하면 flags에 적으세요.)' : ''),
      toc: settings.useToc ? book.toc : '',
      headingsSoFar: headingsSoFar(book, info.currPage),
      noteLabels: noteLabelsSoFar(book, info.currPage),
      visualTitles: visualTitlesSoFar(book, info.currPage),
      prevTail: prev && !brokenSpacing(prev.text) ? prev.text.slice(-600) : '',
      currPage: info.currPage,
      pageField: info.nonePage ? '페이지번호 없음' : info.pageField,
      pageTotal: isNaN(info.minPage) ? '' : `${info.minPage}~${info.maxPage}쪽`,
      ocrText,
      dashSpacing: settings.dashSpacing,
      pendingFootnotes,
      subscriptNoteUsed: subscriptNoteUsed(book, info),
      imageWidth: sent.width,
      imageHeight: sent.height,
      zoomed: false,
      box2d: ai.provider === 'gemini', // 그림 영역을 0~1000 눈금으로 받음 (GEMINI_RESULT_SCHEMA)
    };
    const bookBlock = buildBookBlock(ctx);
    const call = (extra) => callClaude({
      apiKey: ai.key, model: ai.model, effort: settings.effort, signal: abort.signal, bookBlock, onWait: status, ...extra,
    });

    let cost = 0;
    const tier = ai.provider === 'gemini' ? geminiTier() : undefined; // 이 쪽은 처음에 안 키 종류로 끝까지
    const costOf = (usage) => estimateCostUsd(ai.model, usage, { free: tier === 'free' });
    stepper.reach('send');
    stepper.aiFrom = Date.now();
    // 확대 확인을 같은 대화에 이어 보내므로 1차 질문(이미지 포함)을 캐시해 둔다
    let r1 = await call({ images: [sent.dataUrl], userText: buildWriteMessage(ctx), cacheUser: !!settings.zoom });
    // 비용은 부를 때마다 바로 더한다 (뒤에서 오류가 나도 이미 쓴 돈은 기록)
    const addUsage = (usage) => { const c = costOf(usage); cost += c; addCost(c, ai.provider); };
    addUsage(r1.usage);
    // 띄어쓰기가 깨진 답이면 버리고 한 번 새로 묻는다. 쪽 전체가 또 깨졌으면 다음 AI로 넘기고, 그것도 안 되면 넣지 않고 멈춤
    let r0usage = null;
    const badSpacing = () => Object.assign(new Error('AI가 띄어쓰기가 깨진 글을 줘서 이 쪽을 넣지 않았어요. 다시 교정하거나 설정에서 다른 AI로 바꿔 주세요.'), { badSpacing: true });
    if (brokenSpacing(r1.result.text) || spreadRun(r1.result.text)) {
      status('띄어쓰기가 깨진 답이라 다시 받는 중');
      r0usage = r1.usage;
      r1 = await call({ images: [sent.dataUrl], userText: buildWriteMessage(ctx) + SPACING_RETRY, cacheUser: !!settings.zoom });
      addUsage(r1.usage);
      if (brokenSpacing(r1.result.text)) throw badSpacing();
    }
    stepper.aiFrom = 0;
    stepper.reach('foot');
    const result = r1.result;
    const ruleOpts = { dashSpacing: settings.dashSpacing, unitSymbols: settings.unitSymbols, allowBlankLines: !!result.has_poem_or_quote };
    let checked = applyRules(result.text, ruleOpts);
    const extraFlags = [];
    const noteLines = [];
    const skipOmission = ['toc', 'index_ad'].includes(result.page_kind);
    let r2usage = null;
    // 2차 검증이 다시 보고 판단한 것 (1차의 불확실 표시, OCR에만 있는 구절)
    const checkedByVerify = new Set();
    stepper.skipStep('verify');
    const omitted0 = skipOmission ? [] : findOmissions(ocrText, checked.text);
    // 확대본이 필요한 쪽: 불확실한 글자·각주 표시가 있거나, 누락 의심이 있거나, 작은 글씨(각주·미주)가 있음
    const unsure = (result.flags || []).filter((f) => ['uncertain_text', 'footnote'].includes(f.kind));
    const needZoom = !!settings.zoom && (unsure.length > 0 || omitted0.length > 0 || /\[(각주|미주|주석|후주|주)\d/.test(checked.text));
    if (needZoom) {
      zoomImgs = await zoomHalves(img.dataUrl).catch(() => []);
      stepper.reach('verify', zoomImgs.length ? '확대 이미지로 작은 글씨·불확실한 곳 다시 확인하는 중' : '작은 글씨·불확실한 곳 다시 확인하는 중');
      const r2 = await call({
        prior: r1.turn, images: zoomImgs, schema: VERIFY_SCHEMA,
        userText: buildVerifyMessage(ctx, checked.text, [], omitted0, {
          full: false, zoomed: zoomImgs.length > 0, unsure: unsure.map((f) => f.quote || f.message).filter(Boolean),
        }),
      });
      const c2 = costOf(r2.usage);
      cost += c2;
      addCost(c2, ai.provider);
      r2usage = r2.usage;
      // 2차가 원본(확대본)으로 다시 본 곳은 1차 표시를 떼고, 2차가 여전히 모르겠다고 한 것만 남긴다
      for (const f of unsure) checkedByVerify.add(f);
      const fx = applyFixes(checked.text, r2.result.fixes, (x) => applyRules(x, { ...ruleOpts, allowBlankLines: true }).text);
      for (const f of fx.failed) {
        extraFlags.push({ kind: 'uncertain_text', needs_review: true, quote: '',
          message: `2차 검증 수정 못 함: “${f.fix.find}” → “${f.fix.replace}”` });
      }
      for (const f of r2.result.flags || []) extraFlags.push(f);
      noteLines.push(fx.applied.length
        ? `2차 검증에서 ${fx.applied.length}곳 고침:\n${fx.applied.map((f) => `· ${f.find} → ${f.replace} (${f.reason})`).join('\n')}`
        : '2차 검증: 고칠 곳 없음');
      checked = applyRules(fx.text, ruleOpts);
    }

    if (brokenSpacing(checked.text)) throw badSpacing();
    const spread = spreadRun(checked.text);
    if (spread) extraFlags.push({ kind: 'uncertain_text', needs_review: true, quote: spread, message: '글자마다 띄어 쓴 곳' });

    // 제목 단계는 목차에 있는 제목이면 목차대로
    if (book.toc && !['toc', 'book_cover'].includes(result.page_kind)) {
      const al = alignHeadings(checked.text, book.toc);
      if (al.changes.length) {
        checked = { ...checked, text: al.text };
        noteLines.push(`목차에 맞춰 제목 단계 ${al.changes.length}곳 고침: ${al.changes.map((c) => `${c.from || '(없음)'}→${c.to} ${c.line}`).join(', ')}`);
      }
    }

    // 책 표지·차례 쪽 손질 (표지 제목엔 단계 표시 없음, 차례 제목엔 @@[, 쪽 번호 앞 0 삭제)
    {
      const pk = fixPageKind(checked.text, result.page_kind);
      if (pk.changes.length) {
        checked = { ...checked, text: pk.text };
        noteLines.push(pk.changes.slice(0, 3).join(', ') + (pk.changes.length > 3 ? ` 외 ${pk.changes.length - 3}곳` : ''));
      }
    }
    // 표: 칸을 나눈 표는 넣을 때 편집기 표로 그려진다. 그릴 수 없거나 칸 수가 다른 표만 빨간 표시
    extraFlags.push(...tableFlags(checked.text));

    // 누락 경보(OCR에 있는데 결과에 없음, OCR보다 짧음)는 띄우지 않는다: 거의 다 각주·표·그림 속 글자라 오류가 아니었음 (사용자 2026-12-15).
    // OCR에만 있는 구절은 위 2차 검증에 넘겨 AI가 원본으로 다시 보게만 한다.
    // 쪽을 넘는 괄호: 이 쪽 첫 줄이 앞쪽 괄호 안에서 이어지면, 앞쪽 끝에서 닫아 버린 괄호를 연다 (자동 모드 끝에 고침)
    let parenLink = null;
    if (startsInsideParen(checked.text)) {
      const ro = prev?.text ? reopenPrevEnd(prev.text) : null;
      if (ro?.state === 'fixed') {
        parenLink = { kind: 'paren', label: '괄호', from: info.currPage - 1, to: info.currPage, note: `${ro.from} → ${ro.to}`, done: false };
        extraFlags.push({ kind: 'other', needs_review: false, quote: '',
          message: `앞쪽 끝 괄호가 이 쪽으로 이어짐: 앞쪽 “${ro.from}”을 “${ro.to}”로 (자동 모드 끝에 고침)` });
      } else if (ro?.state !== 'open') {
        extraFlags.push({ kind: 'other', needs_review: true, quote: '',
          message: prev?.text ? '첫 줄이 앞쪽 괄호 안에서 이어지는데 앞쪽 끝 괄호를 찾지 못함' : '첫 줄이 앞쪽 괄호 안에서 이어짐 (앞쪽 끝 괄호 확인)' });
      }
    }
    if (prev?.text && repeatsPrevEnd(prev.text, checked.text)) {
      extraFlags.push({ kind: 'other', needs_review: true, quote: '', message: '앞쪽 끝 문장이 이 쪽 처음에 다시 나옴' });
    }
    if (suspiciousSpecial(ocrText, result.page_kind)) {
      extraFlags.push({ kind: 'other', needs_review: true, quote: '', message: `${PAGE_KIND[result.page_kind]}로 처리했는데 OCR 글자가 많음` });
    }
    stepper.reach('check');
    const sumUsage = (...us) => us.filter(Boolean).reduce((a, u) => ({
      in: a.in + (u.input_tokens || 0), cw: a.cw + (u.cache_creation_input_tokens || 0),
      cr: a.cr + (u.cache_read_input_tokens || 0), out: a.out + (u.output_tokens || 0),
    }), { in: 0, cw: 0, cr: 0, out: 0 });
    logPage({ model: ai.model, ...(tier ? { tier } : {}), usd: cost, calls: 1 + (r0usage ? 1 : 0) + (r2usage ? 1 : 0), zoom: zoomImgs.length > 0,
      ...sumUsage(r0usage, r1.usage, r2usage) });

    // 다른 쪽에 걸친 각주: 모델이 알려 준 것 + 결과 글에서 직접 찾은 것 (모델마다 알려 주는 정도가 달라서)
    const { missing: footMissing, orphans: footOrphans } = deriveFootnotes(checked.text,
      (result.footnotes_without_note || []).map((f) => f.label).filter(Boolean),
      (result.notes_without_marker || []).filter((f) => f.label));
    // 설명 없는 번호(footMissing)는 표시하지 않음: 다음 쪽 각주면 자동 모드 끝에 잇고(검수 창 "쪽을 넘는 각주"에 나옴),
    // 미주면 설명이 책 뒤에 있어 번호마다 생겨 검수 목록을 도배하기 때문
    for (const o of footOrphans) {
      extraFlags.push({ kind: 'footnote', needs_review: true, quote: `[${o.label}:`,
        message: `앞쪽 ${o.label}의 설명 (자동 모드 끝에 앞쪽으로 옮김)` });
    }

    // 시각자료
    stepper.skipStep('visual');
    const visuals = await prepareVisuals(tab, info, checked.text, result.visuals || [], sent);

    if (noteLines.length) console.debug('교정 메모\n' + noteLines.join('\n')); // 화면에는 안 보임
    current = {
      tabId: tab.id, info, ocrText, result, cost, sentImage: sent,
      text: checked.text, ruleChanges: checked.changes, ruleWarnings: checked.warnings,
      // AI가 단 누락 표시도 빼 둔다 (각주·표·그림 속 글자를 빠졌다고 잡는 일이 대부분)
      flags: [...(result.flags || []).filter((f) => !checkedByVerify.has(f)), ...extraFlags].filter((f) => f?.kind !== 'omission').map(sortFlag).filter(Boolean),
      aiNote: aiNote(ai),
      visuals, book, footMissing, footOrphans, parenLink,
    };
    current.page = decidePageNumber(info, result, book);
    await stepper.until('format');
    stepper.stop();
    render();
    return current;
  };
  return withAi(page, {
    // 한도에 걸리면 이 쪽에서 하던 것을 버리고 다음 AI로 처음부터 (이미 쓴 비용은 기록돼 있음)
    onSwitch: (a, b, e) => status(`${AI_NAME[a.provider]} ${switchWhy(e)} 이 쪽을 ${AI_NAME[b.provider]}로 처음부터 다시 교정하는 중`),
  });
}

async function prepareVisuals(tab, info, text, aiVisuals, sent) {
  const blocks = parseVisualBlocks(text);
  if (!blocks.length) return [];
  const existing = existingFigures(info.ocrHtml);
  const aligned = existing.length === blocks.length;
  // 편집기에 있던 그림이 뒤 그림과 같은 파일이면(예전 버전이 한 쪽 그림을 잇달아 올려 덮어써진 것) 틀린 사진이라,
  // 다시 잘라 올린다
  const stale = new Set(aligned ? overwrittenFigures(existing) : []);
  let original = null;
  const list = [];
  for (let i = 0; i < blocks.length; i++) {
    const v = aiVisuals[i];
    // 편집기에 있던 그림이라도 주소가 비었으면(그림 자리만 있는 것) 없는 것으로 보고 새로 자른다
    const ex = aligned && existing[i]?.src && !stale.has(i) ? existing[i] : null;
    const item = { kind: blocks[i].kind, include: true, crop: null, src: ex?.src || '', width: ex?.width || 0, reused: !!ex, box: null,
      error: '' };
    item.box = v?.box_2d ? box2dToFraction(v.box_2d, sent.width, sent.height) : boxToFraction(v?.box, sent.width, sent.height);
    list.push(item);
  }
  stepper.reach('visual');
  try {
    const o = await runInPage(tab.id, pageFetchOriginal, [info.bookIdx, info.currPage]);
    original = o?.ok ? o.dataUrl : sent.dataUrl;
  } catch {
    original = sent.dataUrl;
  }
  for (const item of list) {
    item.original = original;
    if (item.reused) continue;
    if (!item.box) { item.error = 'AI가 그림 영역을 주지 않음 (그림을 눌러 지정)'; continue; }
    try {
      item.crop = await cropImage(original, item.box);
    } catch (e) {
      // 사이트 원본을 못 풀면(이미지가 아닌 답 등) AI에 보낸 이미지에서 다시 자른다
      if (original !== sent.dataUrl) {
        try { item.crop = await cropImage(sent.dataUrl, item.box); item.original = sent.dataUrl; continue; } catch { /* 아래 오류 */ }
      }
      item.error = `자르지 못함: ${e.message} (그림을 눌러 지정)`;
    }
  }
  return list;
}
/** 편집기에 있던 그림이 뒤 그림 파일을 가리킬 때(예전 버전) 알림 */
function staleFigureMsg() {
  return `뒤 그림과 같은 사진이 들어 있음 (이 쪽을 다시 교정하면 고쳐짐)`;
}

/** 원본이 크면 위·아래 반쪽(조금 겹침) 확대본을 만든다. 작은 글씨·각주 번호·낫표 획 확인용 */
async function zoomHalves(dataUrl) {
  const { width, height } = await imageSize(dataUrl);
  if (Math.max(width, height) < 1800) return [];
  const out = [];
  for (const box of [{ x: 0, y: 0, w: 1, h: 0.55 }, { x: 0, y: 0.45, w: 1, h: 0.55 }]) {
    const c = await cropImage(dataUrl, box, { pad: 0, trim: false });
    out.push((await downscaleImage(c.dataUrl, 2576)).dataUrl);
  }
  return out;
}

/**
 * 검수에 올릴 표시만 남긴다.
 * 제목 단계·시각자료(표 제외) 판단은 검수하지 않고, 추측성 [기타]는 노랑으로.
 */
function sortFlag(f) {
  if (!f || !f.message) return null;
  if (f.kind === 'heading') return null;
  if (f.kind === 'visual' && !/표/.test(f.message)) return null;
  const out = { ...f, message: tidyMessage(f.message) };
  if (f.kind === 'other' && !/짧음|OCR 글자가 많음|다시 나옴/.test(f.message)) out.needs_review = false;
  // 설명이 다른 쪽에 있는 주석(미주, 다음 쪽 각주)은 노랑: 모델이 "다음 쪽에 미주가 보이지 않음"처럼 빨강으로 달아도
  if (f.kind === 'footnote' && isNoteOnOtherPage(f.message)) out.needs_review = false;
  return out;
}

function decidePageNumber(info, result, book) {
  const printed = String(result.page_number || '').trim();
  const prevNum = Number(book.pages[info.currPage - 1]?.pageNumber);
  if (printed && /^\d{1,4}$/.test(printed)) {
    const note = info.pageField && info.pageField !== printed ? `쪽 번호: 칸은 ${info.pageField}, 원본은 ${printed}` : '';
    return { value: printed, none: false, note, guessed: !!note };
  }
  if (printed) return { value: info.pageField || '', none: false, note: `쪽 번호가 숫자가 아님(“${printed}”)`, guessed: true };
  // 인쇄된 번호가 없으면 앞쪽 번호로 추정 (페이지번호 없음은 체크하지 않음)
  const guess = Number.isFinite(prevNum) && prevNum > 0 ? String(prevNum + 1) : (info.pageField || String(info.currPage));
  // 앞쪽 번호+1과 사이트 쪽 번호 칸이 같으면 맞는 것으로 본다 (장 표지 등 번호 없는 쪽)
  if (info.pageField && guess === info.pageField) return { value: guess, none: false, note: '', guessed: false };
  return { value: guess, none: false, note: `쪽 번호 추정 (${guess})`, guessed: true, soft: true };
}

// ---------- 화면 그리기 ----------
const KIND_LABEL = { omission: '[누락 의심]', visual: '[시각자료]', footnote: '[주석]', heading: '[제목 단계]', uncertain_text: '[불확실한 글자]', layout: '[배치]', other: '[기타]' };
const PAGE_KIND = { book_cover: '책 표지', chapter_cover: '장 표지', visual_only: '사진·그림만 있는 쪽', blank: '빈 면', toc: '차례', endnotes: '미주 설명', index_ad: '색인·광고' };

/**
 * 편집기에 그림이 들어가지 않을(않은) @@i 자리마다 검수 항목 하나.
 * 예전에는 잘라내다 오류가 난 것만 적어서, 자동 넣기가 꺼졌거나 그림 정보가 어긋난 쪽은
 * 사진이 빠졌는데도 검수 탭에 아무것도 남지 않았다.
 */
function visualProblem(v) {
  if (!v) return '그림 정보가 없어 넣지 못함 (이 쪽을 다시 교정)';
  if (v.error) return v.error;
  if (v.reused && v.src) return '';
  if (v.crop || v.uploadedSrc) return '';
  if (!v.include) return '그림이 편집기에 없음';
  return '잘라 둔 그림이 없어 넣지 못함 (그림을 눌러 지정)';
}
function visualIssues(c) {
  return parseVisualBlocks(c.text || '').map((b, i) => visualProblem(c.visuals[i]))
    .map((why, i) => (why ? { cls: 'review', text: `[그림 ${i + 1}] ${why}`, quote: '' } : null)).filter(Boolean);
}

function allIssues() {
  const items = [];
  const c = current;
  if (c.storedIssues) {
    items.push(...c.storedIssues);
    items.push(...visualIssues(c));
    return items;
  }
  if (c.page.note) items.push({ cls: c.page.soft ? 'warn' : 'review', text: c.page.note, quote: '' });
  for (const f of c.flags) items.push({ cls: f.needs_review ? 'review' : 'warn', text: `${KIND_LABEL[f.kind] || '[확인]'} ${f.message}`, quote: f.quote || '' });
  for (const w of c.ruleWarnings) items.push({ cls: 'warn', text: `[규칙] ${tidyMessage(w.message)}`, quote: w.quote || '' });
  items.push(...visualIssues(c));
  return items;
}

function render() {
  const c = current;
  $('result').dataset.state = 'done';
  $('pageNum').value = c.page.value;
  $('nonePage').checked = c.page.none;
  $('output').value = c.text;
  renderOutputView();
  $('btnReviewed').classList.toggle('hidden', !c.reviewing);
  pasted = false;
  updateEmphasis();

  $('notes').textContent = c.aiNote || ''; // 먼저 쓸 AI가 아닌 AI로 교정했을 때만
  updateLiveWarn();
}

/**
 * 작성 결과에 확인할 곳을 칠한다. 빨강(꼭 확인)과 노랑(참고)이 겹치면 빨강 하나로.
 * 본문에 위치가 없는 항목은 쪽 번호 옆 빨간 점으로. 그림은 @@i 자리에 작게 보여 준다.
 */
function renderOutputView() {
  const text = current.text;
  const raw = [];
  const unplaced = [];
  for (const it of allIssues()) {
    const at = it.quote ? text.indexOf(it.quote) : -1;
    if (at === -1) { unplaced.push(it); continue; }
    raw.push({ start: at, end: at + it.quote.length, titles: [it.text], red: it.cls === 'review' });
  }
  raw.sort((a, b) => a.start - b.start);
  const ranges = [];
  for (const r of raw) {
    const last = ranges.at(-1);
    if (last && r.start < last.end) {
      last.end = Math.max(last.end, r.end);
      last.titles.push(...r.titles);
      last.red = last.red || r.red;
    } else ranges.push({ ...r, titles: [...r.titles] });
  }
  // 쪽 번호 옆 점 + 짧은 글자 (자세한 이유는 결과 칸 아래 목록에)
  const dot = $('pageDot');
  dot.classList.toggle('hidden', !unplaced.length);
  dot.classList.toggle('warn', unplaced.length > 0 && !unplaced.some((u) => u.cls === 'review'));
  $('pageDotTxt').textContent = unplaced.length === 1 && /^쪽 번호 추정/.test(unplaced[0].text) ? '추정' : `확인 ${unplaced.length}`;
  dot.title = unplaced.map((u) => u.text).join('\n');

  // 그림 자리: 각 시각자료 블록의 "@@i" 줄 끝
  const blocks = parseVisualBlocks(text);
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
  const imgAt = new Map();
  blocks.forEach((b, i) => {
    const rel = text.split('\n').slice(b.start + 1, b.end).findIndex((l) => l.trim() === '@@i');
    if (rel === -1) return;
    const ln = b.start + 1 + rel;
    const end = (lineStarts[ln + 1] ?? text.length + 1) - 1;
    imgAt.set(end, i);
  });
  const view = $('outputView');
  view.innerHTML = '';
  const emit = (from, to, parent) => {
    let pos = from;
    for (const [at, i] of [...imgAt].filter(([at]) => at >= from && at < to).sort((a, b) => a[0] - b[0])) {
      parent.append(document.createTextNode(displayText(text.slice(pos, at))));
      parent.append(visualThumb(i));
      pos = at;
    }
    parent.append(document.createTextNode(displayText(text.slice(pos, to))));
  };
  let pos = 0;
  // 표시마다 번호를 달고, 이유는 결과 칸 아래 목록에 그대로 보여 준다 (마우스 없이도 읽히게)
  const why = $('why');
  why.replaceChildren();
  const addWhy = (k, red, quote, msgs) => {
    const li = document.createElement('li');
    if (!red) li.className = 'warn';
    li.append(Object.assign(document.createElement('span'), { className: 'k', textContent: k }));
    const t = document.createElement('span');
    if (quote) t.append(Object.assign(document.createElement('b'), { textContent: quote.length > 24 ? `${quote.slice(0, 24)}…` : quote }), ' ');
    t.append(msgs.join(' · '));
    li.append(t);
    why.append(li);
  };
  ranges.forEach((r, i) => {
    emit(pos, r.start, view);
    const m = document.createElement('mark');
    if (!r.red) m.className = 'warn';
    m.title = r.titles.join('\n');
    emit(r.start, r.end, m);
    view.append(m);
    view.append(Object.assign(document.createElement('sup'), { className: r.red ? 'mk' : 'mk warn', textContent: String(i + 1) }));
    addWhy(String(i + 1), r.red, displayText(text.slice(r.start, r.end)).trim(), r.titles);
    pos = r.end;
  });
  for (const u of unplaced) addWhy('쪽', u.cls === 'review', '', [u.text]);
  why.classList.toggle('hidden', !why.children.length);
  emit(pos, text.length, view);
  // 본문 끝에 있는 그림 자리
  if (imgAt.has(text.length)) view.append(visualThumb(imgAt.get(text.length)));
}

function visualThumb(i) {
  const v = current.visuals[i];
  const span = document.createElement('span');
  span.className = 'vthumb';
  if (!v) { span.textContent = `[그림 없음: ${visualProblem(v)}]`; span.classList.add('missing'); return span; }
  const src = v.crop ? v.crop.dataUrl : (v.src ? new URL(v.src, 'https://www.mypickebook.org/').href : '');
  if (src && v.include) {
    const im = document.createElement('img');
    im.src = src;
    im.alt = `그림 ${i + 1}`;
    im.title = current.sentImage ? '눌러서 영역 고치기' : '이미 들어 있는 그림';
    span.append(im);
  } else {
    // 태블릿에는 마우스 말풍선이 없으니 이유를 바로 옆에 적는다
    const why = visualProblem(v);
    span.textContent = why ? `[그림 없음: ${why}]` : '[그림 없음]';
    span.classList.add('missing');
    span.title = why;
  }
  if (current.sentImage) span.addEventListener('click', () => openCropEditor(i));
  return span;
}

function updateLiveWarn() {
  const text = current ? current.text : '';
  const msgs = [];
  if (/[<>]/.test(text)) msgs.push('자판 < > 가 있어요. 사이트가 저장을 막아요(〈 〉 또는 ＜ ＞ 사용).');
  if (/chrome-extension|<script/i.test(text)) msgs.push('사이트가 막는 문자열이 있어요.');
  if (/^\s*\n|\n\s*$/.test(text)) msgs.push('첫 줄이나 마지막 줄이 빈 줄이에요.');
  $('liveWarn').textContent = msgs.join(' ');
  return msgs;
}

// ---------- 영역 고치기 ----------
let cropIndex = -1;
let cropBoxFrac = null;
function openCropEditor(i) {
  if (running) return; // 교정 중에는 쪽이 바뀜
  const v = current.visuals[i];
  cropIndex = i;
  cropBoxFrac = { ...(v.box || { x: 0.1, y: 0.1, w: 0.8, h: 0.3 }) };
  const img = $('cropPage');
  img.onload = () => requestAnimationFrame(placeCropBox);
  $('cropModal').classList.remove('hidden');
  if (img.src === current.sentImage.dataUrl && img.complete) requestAnimationFrame(placeCropBox);
  else img.src = current.sentImage.dataUrl;
}
function placeCropBox() {
  const st = $('cropStage');
  const W = st.clientWidth;
  const H = st.clientHeight;
  const b = $('cropBox');
  b.style.left = `${cropBoxFrac.x * W}px`;
  b.style.top = `${cropBoxFrac.y * H}px`;
  b.style.width = `${cropBoxFrac.w * W}px`;
  b.style.height = `${cropBoxFrac.h * H}px`;
}
(function setupCropDrag() {
  let drag = null;
  const stage = () => $('cropStage');
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#cropBox')) return;
    const handle = e.target.classList.contains('h') ? [...e.target.classList].find((c) => c !== 'h') : 'move';
    drag = { handle, x: e.clientX, y: e.clientY, start: { ...cropBoxFrac } };
    e.preventDefault();
  });
  document.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const W = stage().clientWidth;
    const H = stage().clientHeight;
    const dx = (e.clientX - drag.x) / W;
    const dy = (e.clientY - drag.y) / H;
    const s = drag.start;
    let { x, y, w, h } = s;
    if (drag.handle === 'move') { x = s.x + dx; y = s.y + dy; }
    if (drag.handle.includes('w')) { x = s.x + dx; w = s.w - dx; }
    if (drag.handle.includes('e')) { w = s.w + dx; }
    if (drag.handle.includes('n')) { y = s.y + dy; h = s.h - dy; }
    if (drag.handle.includes('s') && drag.handle !== 'move') { h = s.h + dy; }
    w = Math.max(0.02, Math.min(1, w));
    h = Math.max(0.02, Math.min(1, h));
    x = Math.max(0, Math.min(1 - w, x));
    y = Math.max(0, Math.min(1 - h, y));
    cropBoxFrac = { x, y, w, h };
    placeCropBox();
  });
  document.addEventListener('pointerup', () => { drag = null; });
  window.addEventListener('resize', () => { if (cropBoxFrac && !$('cropModal').classList.contains('hidden')) placeCropBox(); });
}());
$('btnCropClose').addEventListener('click', () => $('cropModal').classList.add('hidden'));
$('btnCropApply').addEventListener('click', guard(async () => {
  const v = current.visuals[cropIndex];
  $('cropModal').classList.add('hidden');
  setProgress('');
  try {
    v.box = { ...cropBoxFrac };
    v.crop = await cropImage(v.original || current.sentImage.dataUrl, v.box, { pad: 0, trim: true });
    v.uploadedSrc = '';
    v.reused = false; // 편집기에 있던 그림도 새로 자른 것으로 바꿈
    v.error = '';
    v.include = true;
  } catch (e) {
    v.error = e.message;
    render();
    return;
  }
  render();
  await insertCrop(cropIndex);
  renderOutputView();
  pasted = true;
  updateEmphasis();
  phone?.onPasted();
  setProgress('고른 영역으로 그림을 넣고 임시저장했어요.');
}));

/**
 * 새로 자른 그림을 바로 올려 편집기에 넣고 임시저장한다 (예전: 앱 안의 작은 그림만 바뀌어서 붙여넣기를 따로 눌러야 했음).
 * 이미 넣은 쪽이면 사용자가 편집기에서 고친 글과 다른 그림은 그대로 두고 이 그림만 바꾼다.
 */
async function insertCrop(i) {
  if (!current.applied) { await save('temp'); return; }
  const tab = await getEditorTab();
  const info = await runInPage(tab.id, pageRead);
  if (tab.id !== current.tabId || info.bookIdx !== current.info.bookIdx || info.currPage !== current.info.currPage) {
    throw new Error(`편집 화면이 ${current.info.currPage}쪽이 아니라서 그림을 넣지 않았어요.`);
  }
  const text = editorHtmlToText(info.ocrHtml);
  const blocks = parseVisualBlocks(text);
  if (blocks.length !== current.visuals.length) throw new Error('편집기의 그림 자리 수가 교정 결과와 달라 넣지 않았어요. 사이트의 이미지 자르기로 넣어 주세요.');
  const inEditor = existingFigures(info.ocrHtml);
  const keyOf = (src) => figureFileKey(src) || src;
  // 그림 자리마다 지금 들어 있는 그림: 수가 같으면 차례대로, 빠진 그림이 있으면 앱이 넣은 주소로 찾음
  const figures = inEditor.length === blocks.length ? [...inEditor]
    : current.visuals.map((v, j) => inEditor.find((f) => f.src && keyOf(f.src) === keyOf(j === i ? current.applied[i] : v.uploadedSrc || v.src)) || null);
  if (figures.filter(Boolean).length < inEditor.length) throw new Error('편집기에 직접 넣은 그림이 있어 자리를 알 수 없어요. 사이트의 이미지 자르기로 넣어 주세요.');
  const v = current.visuals[i];
  await uploadVisual(tab.id, v, i + 1, info);
  if (figures.some((f, j) => j !== i && f && keyOf(f.src) === keyOf(v.uploadedSrc))) {
    throw new Error('사이트가 다른 그림과 같은 파일로 올려서 넣지 않았어요. 사이트의 이미지 자르기로 넣어 주세요.');
  }
  figures[i] = { src: v.uploadedSrc, width: v.crop.width };
  const r = await runInPage(tab.id, pageApply, [buildEditorData(text, figures), info.pageField, info.nonePage]);
  if (!r?.ok) throw new Error('편집기에 넣지 못했어요: ' + (r?.error || ''));
  current.applied[i] = v.uploadedSrc;
  const sv = await runInPage(tab.id, pageSave, ['temp']);
  if (!sv?.ok) throw new Error('임시저장 실패: ' + (sv?.error || ''));
}

// ---------- 넣기 / 저장 ----------
// 잘라낸 그림은 사이트의 이미지 자르기 창과 같은 곳으로 올린다. 사이트는 올린 그림의 파일 이름을 올린 시각(초 단위)으로
// 짓는 것으로 보여서, 같은 쪽 그림 두 장을 1초 안에 잇달아 올리면 같은 이름이 되어 뒤 그림이 앞 그림 파일을 덮어쓴다
// (한 쪽 두 그림이 둘 다 뒤 그림으로 들어갔음. 사람이 자르기 창으로 넣을 때는 1초 안에 두 번 올릴 일이 없다).
// 그래서 앞 그림 올리기가 끝나고 UPLOAD_GAP_MS가 지난 뒤에 다음 그림을 올린다. 사이트 시계로도 1초 넘게 벌어진다
// (앞 그림 이름을 지은 때 < 답을 받은 때 < 다음 요청을 보낸 때 < 다음 그림 이름을 짓는 때).
const UPLOAD_GAP_MS = 1200;
let lastUploadAt = 0;
let uploadCount = 0;
async function uploadVisual(tabId, v, n, info) {
  setProgress(`시각자료 ${n}을 올리는 중…`);
  const wait = lastUploadAt + UPLOAD_GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  let up;
  try {
    up = await runInPage(tabId, pageUploadCrop, [v.crop.dataUrl, info.bookIdx, info.currPage]);
  } finally {
    lastUploadAt = Date.now();
  }
  if (!up?.ok) throw new Error(`시각자료 ${n} 올리기 실패: ${up?.error || ''}`);
  v.uploadedSrc = up.src;
  v.uploadSeq = ++uploadCount; // 올린 차례: 같은 파일을 가리키는 그림이 생기면 나중에 올린 것이 파일에 남은 것
}

async function applyToEditor({ reviewed = true } = {}) {
  if (!current) throw new Error(`먼저 “${LABEL.fix}”를 눌러 주세요.`);
  const text = current.text.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
  if (updateLiveWarn().some((m) => m.includes('< >') || m.includes('막는'))) {
    throw new Error('사이트가 막는 문자가 있어 넣지 않았어요. 결과를 고친 뒤 다시 눌러 주세요.');
  }
  const tab = await getEditorTab();
  if (tab.id !== current.tabId) throw new Error('교정한 탭과 지금 탭이 달라요.');
  const info = await runInPage(tab.id, pageRead);
  if (info.currPage !== current.info.currPage) throw new Error(`교정한 쪽(${current.info.currPage})과 지금 쪽(${info.currPage})이 달라요. 다시 교정해 주세요.`);
  const nonePage = $('nonePage').checked;
  const pageNum = $('pageNum').value.trim();
  if (!nonePage && !/^\d{1,4}$/.test(pageNum)) throw new Error('쪽 번호는 숫자 1~4자리로 넣어 주세요(로마숫자 쪽은 직접 입력).');

  // 시각자료: 넣을 그림을 올린다 (이미 올렸거나 편집기에 있던 그림은 다시 올리지 않음)
  const blocks = parseVisualBlocks(text);
  const figures = [];
  for (let i = 0; i < blocks.length; i++) {
    const v = current.visuals[i];
    if (!v || !v.include) { figures.push(null); continue; }
    if (v.reused && v.src) { figures.push({ src: v.src, width: v.width || 0 }); continue; }
    if (!v.crop) { figures.push(null); continue; }
    if (!v.uploadedSrc) await uploadVisual(tab.id, v, i + 1, info);
    figures.push({ src: v.uploadedSrc, width: v.crop.width });
  }
  // 안전장치: 그래도 두 그림이 한 파일을 가리키면(사이트가 같은 주소를 줌) 그 파일에는 나중에 올린 그림만 남아 있다.
  // 덮어써진 그림을 넣으면 틀린 사진이 조용히 들어가므로 넣지 않고 빨간 표시로 남긴다.
  // 편집기에 원래 있던 그림끼리 겹친 것(예전 버전)은 불러올 때 표시했으니 그대로 둔다.
  for (const group of sharedFileGroups(figures)) {
    const seq = (i) => current.visuals[i].uploadSeq || 0;
    if (!group.some(seq)) continue;
    const kept = group.reduce((a, b) => (seq(b) >= seq(a) ? b : a));
    for (const i of group) {
      if (i === kept) continue;
      figures[i] = null;
      current.visuals[i].error = `그림 ${kept + 1}번과 같은 파일로 올라가 넣지 않음 (사이트의 이미지 자르기로 넣기)`;
    }
  }
  const data = buildEditorData(text, figures);
  const expectFig = figures.filter(Boolean).length;
  const r = await runInPage(tab.id, pageApply, [data, pageNum, nonePage]);
  if (!r?.ok) throw new Error('편집기에 넣지 못했어요: ' + (r?.error || ''));
  const gotFig = (String(r.data).match(/<figure/gi) || []).length;
  if (gotFig < expectFig) throw new Error(`그림 ${expectFig}개 중 ${gotFig}개만 편집기에 들어갔어요. 편집기를 확인해 주세요.`);
  const expectTable = parseTables(text).filter((t) => t.ok).length;
  const gotTable = (String(r.data).match(/<table/gi) || []).length;
  if (gotTable < expectTable) throw new Error(`표 ${expectTable}개 중 ${gotTable}개만 편집기에 들어갔어요. 편집기를 확인해 주세요.`);
  current.applied = figures.map((f) => f?.src || ''); // 이 쪽을 편집기에 넣음 (그림 자리마다 넣은 주소)
  renderOutputView();

  const book = await getBook(info.bookIdx);
  const old = book.pages[info.currPage] || {};
  const issues = allIssues().map((x) => ({ cls: x.cls, text: x.text, quote: x.quote || '' }));
  book.pages[info.currPage] = {
    text, pageNumber: nonePage ? '' : pageNum, at: Date.now(), issues,
    reviewed: reviewed || !issues.length,
    footMissing: current.footMissing ?? old.footMissing ?? [],
    footOrphans: current.footOrphans ?? old.footOrphans ?? [],
  };
  // 새로 교정한 쪽이면 이 쪽이 걸린 지난 각주 연결은 버림 (지난 글 기준이라, 남아 있으면 다시 잇지 않음)
  if (!current.reviewing) book.links = (book.links || []).filter((l) => l.from !== info.currPage && l.to !== info.currPage);
  if (current.footOrphans?.length) findLinks(book, info.currPage, current.footOrphans);
  if (current.parenLink) (book.links ||= []).push(current.parenLink);
  await putBook(info.bookIdx, book);
  updateReviewBadge(book);
  setProgress('');
  return { tab, info };
}

function waitForPageLoad(tabId, expectedPage, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { platform.tabs.onUpdated.removeListener(listener); reject(new Error('다음 쪽이 열리지 않았어요.')); }, timeoutMs);
    function listener(id, change, tab) {
      if (id !== tabId || change.status !== 'complete') return;
      if (expectedPage && !new RegExp(`book_page=${expectedPage}(\\D|$)`).test(tab.url || '')) return;
      clearTimeout(timer);
      platform.tabs.onUpdated.removeListener(listener);
      resolve();
    }
    platform.tabs.onUpdated.addListener(listener);
  });
}
async function waitForEditor(tabId, expectedPage, timeoutMs = 30000) {
  const until = Date.now() + timeoutMs; // 읽기 한 번이 오래 걸려도 전체는 이 시간 안에 끝냄
  do {
    try {
      const info = await runInPage(tabId, pageRead);
      if (info.editorFound && info.currPage === expectedPage && info.imgSrc) return info;
    } catch { /* 로딩 중 */ }
    await new Promise((r) => setTimeout(r, 500));
  } while (Date.now() < until);
  throw new Error('다음 쪽 편집기가 준비되지 않았어요.');
}

async function save(mode, { reviewed = true } = {}) {
  const { tab, info } = await applyToEditor({ reviewed });
  if (mode === 'next' && info.currPage >= info.maxPage) mode = 'temp';
  if (mode === 'temp') {
    const r = await runInPage(tab.id, pageSave, ['temp']);
    if (!r?.ok) throw new Error('임시저장 실패: ' + (r?.error || ''));
    return { moved: false, info, last: info.currPage >= info.maxPage };
  }
  const expected = info.currPage + 1;
  const loaded = waitForPageLoad(tab.id, expected);
  loaded.catch(() => {}); // 저장이 거부돼 여기서 끝나도, 남은 기다림이 나중에 처리 안 된 오류로 남지 않게
  let r;
  try {
    r = await runInPage(tab.id, pageSave, ['next']);
  } catch {
    r = { ok: true, navigating: true };
  }
  if (r && r.ok === false) throw new Error('저장 실패: ' + (r.error || ''));
  await loaded;
  await waitForEditor(tab.id, expected);
  current = null;
  return { moved: true, info };
}

// ---------- 자동 모드 ----------
// 자동 제출 (기기에 계정별로: local "autoSubmit:<pid>"). 켜져 있으면 자동 모드가 쪽마다 멈추지 않고 끝까지 간 뒤
// 간격을 기다렸다 saveGo('complete')로 제출한다 (사용자 결정 2026-12-15).
let submitAfter = false;
const autoSubmitKey = () => `autoSubmit:${pid()}`;
async function autoSubmitOn() {
  if (!pid()) return false;
  const k = autoSubmitKey();
  return !!(await platform.storage.local.get(k))[k];
}

/** 제출 전 기다릴 시간(초): 책을 다 끝낸 뒤 8분 ±1분(7~9분), 쪽 넘김 간격과 상관없이 (사용자 2026-12-16) */
function pickSubmitWaitSec() {
  if (Number.isFinite(window.__siloSubmitWaitSec)) return window.__siloSubmitWaitSec; // 테스트에서만
  return 420 + Math.random() * 120;
}

/**
 * 마지막 쪽까지 끝난 뒤: 8분 ±1분을 기다렸다가 제출한다.
 * 따로 AI 검수는 하지 않는다: 교정 때 같은 AI가 1차·2차로 이미 봤고, 빨강은 그 AI도 확신하지 못한 곳이라
 * 다시 읽혀도 나아지지 않음. 이 앱이 표·그림까지 다 넣으면 작은 오류가 있어도 합격이라 제출은 무조건 (사용자 2026-12-15).
 */
async function submitAfterWait(bookIdx) {
  const head = $('progress').textContent;
  const tab = await getEditorTab();
  if (!autoRunning) return;
  // 제출은 되돌릴 수 없으니, 띄어쓰기가 깨진 쪽(예전 버전으로 교정한 쪽 등)이 있으면 제출하지 않음
  const broken = brokenPages((await getBook(bookIdx)).pages);
  if (broken.length) {
    setProgress(`${head} 띄어쓰기가 깨진 쪽이 있어 제출하지 않았어요: ${broken.join(', ')}쪽. 그 쪽을 다시 교정한 뒤 제출해 주세요.`);
    return;
  }
  const waitSec = pickSubmitWaitSec();
  setProgress(`${head} ${Math.round(waitSec / 60) || 1}분쯤 뒤 제출해요.`);
  // 태블릿 알림줄: "마지막 쪽 교정 중" 대신 "N분 기다리고 자동 제출할게요" (사용자 2026-12-17). 1분마다 남은 분을 바꿈
  const t0 = Date.now();
  const note = () => platform.run?.note?.(`${Math.max(1, Math.ceil((waitSec - (Date.now() - t0) / 1000) / 60))}분 기다리고 자동 제출할게요`)?.catch?.(() => {});
  note();
  const noteTimer = setInterval(note, 60000);
  let waited;
  try { waited = await waitPace(t0, waitSec); } finally { clearInterval(noteTimer); }
  if (!waited) { setProgress(`${head} 제출 전에 멈췄어요. 편집 화면에서 직접 제출해 주세요.`); return; }
  platform.run?.note?.('자동 제출하는 중')?.catch?.(() => {});
  showStepLine('제출하는 중');
  const r = await runInPage(tab.id, pageSubmit).catch(() => ({ ok: true, navigating: true })); // 제출되며 쪽이 넘어가면 답이 끊김
  restoreBox();
  console.info('자동 제출', r);
  if (r?.ok) {
    const b = await getBook(bookIdx);
    b.submittedAt = Date.now();
    await putBook(bookIdx, b);
    setProgress(`${head} 제출했어요.`);
    phone?.onSent().catch(() => {});
  } else {
    setProgress(`${head} 제출하지 못했어요: ${r?.error || '이유 모름'}. 편집 화면에서 직접 제출해 주세요.`);
  }
}
if ($('autoSubmit')) {
  $('autoSubmit').addEventListener('change', async () => {
    const on = $('autoSubmit').checked;
    if (on && !(await ask({
      title: '끝나면 자동 제출을 켤까요?',
      body: '자동 모드가 마지막 쪽까지 끝나면 8분쯤(7~9분) 기다린 뒤 "제출하기"까지 눌러요. 검수할 쪽이 남아 있어도 제출해요. 제출은 되돌릴 수 없어요.',
      ok: '켜기',
    }))) { $('autoSubmit').checked = false; return; }
    if (!pid()) return;
    if (on) await platform.storage.local.set({ [autoSubmitKey()]: true });
    else await platform.storage.local.remove(autoSubmitKey());
  });
}
async function paintAutoSubmit() { if ($('autoSubmit')) $('autoSubmit').checked = await autoSubmitOn(); }
function needsStop() {
  const c = current;
  const reasons = [];
  if (settings.runThrough || submitAfter) return ''; // 끝까지 진행하고 검수 탭에서 한 번에 확인 (자동 제출이면 AI가 검수)
  if (c.flags.some((f) => f.needs_review)) reasons.push('확인할 항목이 있어요');
  if (visualIssues(c).length) reasons.push('잘라내지 못한 시각자료가 있어요');
  if (settings.stopOnPageGuess && c.page.guessed) reasons.push('쪽 번호를 추정했어요');
  if (settings.stopOnSpecial && PAGE_KIND[c.result.page_kind]) reasons.push(`특수한 쪽(${PAGE_KIND[c.result.page_kind]})이에요`);
  if (settings.stopOnVisuals && c.visuals.length) reasons.push('시각자료가 있어요');
  if (settings.stopOnWarnings && c.ruleWarnings.length) reasons.push('규칙 경고가 있어요');
  return reasons.join(', ');
}

/** 이번 쪽에 머물 시간(초): 켜짐이면 최소~최대 사이 무작위, 꺼짐이면 2~5초 안팎 무작위 */
function pickPaceSec() {
  const s = applyTier(settings, myTier());
  if (!s.pacing) return 2 + Math.random() * 3;
  const lo = Number(s.paceMinSec) || 0;
  const hi = Math.max(lo, Number(s.paceMaxSec) || 0);
  return lo + Math.random() * (hi - lo);
}
/** 쪽을 연 때부터 targetSec가 지날 때까지 기다린다. 자동 모드를 멈추면 false */
async function waitPace(openedAt, targetSec) {
  const w = $('wait');
  try {
    while (autoRunning) {
      const left = Math.ceil(targetSec - (Date.now() - openedAt) / 1000);
      if (left <= 0) return true;
      w.textContent = `${left}s`;
      w.hidden = false;
      await new Promise((r) => setTimeout(r, Math.min(1000, left * 1000)));
    }
    return false;
  } finally {
    w.hidden = true;
  }
}
let mypickLocked = false; // 이번 교정은 일반 계정이라 마이픽 계정이 바뀌면 멈춤
/** 태블릿 알림줄: "5/15 교정 중" (앱을 내려 둬도 몇 쪽째인지 보이게) */
function runNote(info) {
  const cur = info?.currPage;
  if (!cur) return;
  const max = Number(info.maxPage);
  platform.run?.note?.(Number.isFinite(max) && max > 0 ? `${cur}/${max} 교정 중` : `${cur}쪽 교정 중`)?.catch?.(() => {});
}

// 쪽 넘김 간격 잠금: 한 쪽을 교정한 뒤 간격이 지날 때까지(교정하기 오른쪽 타이머가 도는 동안) 교정하기를 못 누름.
// 수동·자동 모두 (사용자 2026-12-16): 자동 모드가 간격을 기다리는 중에 멈추고 수동으로 바로 다시 누르거나,
// 자동 모드를 켰다 껐다 해서 간격을 건너뛰지 못하게. 앱을 다시 열어도 남은 간격은 이어짐 (local "paceUntil").
let paceUntil = 0;
const paceLeft = () => Math.ceil((paceUntil - Date.now()) / 1000);
const paceLocked = () => !running && paceLeft() > 0;
function setPaceUntil(t) {
  paceUntil = t;
  platform.storage.local.set({ paceUntil: t }).catch?.(() => {});
}
platform.storage.local.get('paceUntil').then((r) => { if (Number(r?.paceUntil) > Date.now()) paceUntil = Math.max(paceUntil, Number(r.paceUntil)); }).catch(() => {});
function paintPaceLock() {
  const b = $('btnAnalyze');
  const on = paceLocked();
  b.classList.toggle('paced', on);
  b.setAttribute('aria-disabled', String(on));
  b.title = on ? '쪽 넘김 간격이 지나면 누를 수 있어요' : '';
  if (running) return; // 자동 모드 대기 표시는 waitPace 가 함
  const w = $('wait');
  if (on) { w.textContent = `${paceLeft()}s`; w.hidden = false; } else if (paceUntil) { w.hidden = true; setPaceUntil(0); }
}
setInterval(paintPaceLock, 500);
window.__siloPaceReset = () => { setPaceUntil(0); paintPaceLock(); }; // 테스트에서 쪽 넘김 간격을 건너뛸 때만
async function autoLoop() {
  autoRunning = true;
  submitAfter = await autoSubmitOn();
  mypickLocked = myTier() === 'basic' && !!me()?.mypickId && (await mustCheckMypick());
  await showReview(false);
  // 시작 전에 목차부터 (없으면 제목 단계가 틀리기 쉬움)
  const st0 = await refreshStatus();
  if (!st0) throw new Error(lastStatusError || '편집 화면을 찾지 못했어요.');
  if (!activeKey()) throw new Error(needKeyMsg());
  if (settings.useToc) {
    abort = new AbortController();
    const book0 = await getBook(st0.info.bookIdx);
    if (!book0.toc) {
      // 결과 칸의 "교정하기를 눌러 주세요"를 바로 "목차 인식 중…"으로 (목차를 읽는 동안 멈춘 것처럼 보이지 않게)
      showStepLine('목차 인식 중');
      try {
        await ensureToc(st0.tab, st0.info, book0, abort.signal);
        if (!book0.toc) await ensureToc(st0.tab, st0.info, book0, abort.signal); // 한 번 더
      } finally {
        restoreBox();
      }
      // 목차를 못 읽으면 묻지 않고 그대로 진행 (사용자 2026-12-17: 그런 책은 실제로 목차가 없는 책이고, 편집 화면 참고사항에 안내가 있음)
      if (!book0.toc) console.info('목차 없이 진행', book0.tocError || '');
    }
  }
  while (autoRunning) {
    const openedAt = Date.now();
    const paceSec = pickPaceSec();
    const st = await refreshStatus();
    if (!st) throw new Error(lastStatusError || '편집 화면을 찾지 못했어요.');
    runNote(st.info);
    await analyze();
    // 이 쪽의 간격: 여기서 멈춰도(멈추기, 확인할 항목 등) 간격이 지나기 전에는 다시 교정하기를 못 누름
    if (applyTier(settings, myTier()).pacing) setPaceUntil(openedAt + paceSec * 1000);
    if (!autoRunning) break; // 멈추기를 눌렀으면 이 쪽 결과를 보여 주고 끝
    const stop = needsStop();
    if (stop) {
      setProgress(`${current.info.currPage}쪽에서 멈췄어요: ${stop}`);
      break;
    }
    if (!(await waitPace(openedAt, paceSec))) break;
    if (mypickLocked && mypickVerified !== pid()) {
      setProgress(`${current.info.currPage}쪽에서 멈췄어요: 등록된 마이픽 아이디와 달라 교정할 수 없어요.`);
      break;
    }
    showStepLine(STEPS[STEP_AT.insert][1]);
    const r = await save('next', { reviewed: false });
    resetBox();
    if (!r.moved) {
      const linked = await linkFootnotes(r.info.bookIdx);
      setProgress(`마지막 쪽(${r.info.currPage}쪽)까지 저장했어요.${linked}`);
      if (submitAfter && autoRunning) await submitAfterWait(r.info.bookIdx);
      break;
    }
  }
}

// ---------- 이벤트 ----------
function guard(fn) {
  return async () => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message || String(e));
      setProgress('');
    } finally {
      setBusy(false);
      refreshStatus();
    }
  };
}

/** 교정하기: 자동모드가 켜져 있으면 쪽을 넘기며 계속, 꺼져 있으면 이 쪽만 */
async function startRun() {
  if (!unlocked) { showGate(true); return; }
  // 교정이 도는 동안은 계정과 키를 고정 (중간에 다른 계정으로 바뀌어도 이 책은 이 키로)
  const lockKey = runLockKey(unlocked.pid);
  const other = (await platform.storage.session.get(lockKey))[lockKey];
  if (runLockedByOther(other, PANEL_ID)) { setError('다른 창에서 이 계정으로 교정하고 있어요. 그 창의 교정이 끝난 뒤 눌러 주세요.'); return; }
  // 일반 계정: 이 계정에 묶인 마이픽으로 로그인된 상태에서만 (남의 마이픽으로 이 계정의 키를 쓰지 못하게)
  setError('');
  if (!(await ensureMypickForRun())) return;
  // 이미 교정한 쪽이면 한 번 묻기 (실수로 다시 눌러 비용이 또 나가지 않게)
  const st = await refreshStatus();
  if (st && pageDone && !(await ask({
    title: `${pageDone.page}쪽은 이미 교정했어요`,
    body: `${pageDone.reviewed ? '검수까지 끝난 쪽이에요. ' : ''}다시 교정하면 AI 비용이 또 들어요.${autoOn() ? ' 자동 모드는 이 쪽부터 다시 시작해요.' : ''}`,
    ok: '다시 교정',
  }))) return;
  runPid = unlocked.pid;
  runKey = unlocked.key;
  runGKey = unlocked.gkey || '';
  runOKey = unlocked.okey || '';
  const beat = () => platform.storage.session.set({ [lockKey]: { owner: PANEL_ID, at: Date.now() } });
  await beat();
  const beatTimer = setInterval(() => { beat(); touch(); }, 20000);
  running = true;
  if (!grab.starting) endGrab('직접 교정을 시작했어요').catch(() => {}); // 사용자가 직접 시작했으면 남은 찾기를 끝냄
  stopReq = false;
  setError('');
  setProgress('');
  // 태블릿: 앱을 내려도(유튜브를 봐도, 화면이 꺼져도) 교정이 계속 돌게. 알림줄에 "Silo 교정 중"
  platform.run?.keep(true).catch(() => {});
  $('btnAnalyze').classList.add('on');
  $('btnReview').classList.add('hidden');
  updateEmphasis();
  setBusy(false);
  let wasAuto = false;
  try {
    if (autoOn()) { wasAuto = true; await autoLoop(); } else {
      const t0 = Date.now();
      runNote(st?.info);
      await analyze();
      // 수동 모드: 이 쪽을 연 때부터 쪽 넘김 간격이 지날 때까지 다음 교정하기를 막음
      if (applyTier(settings, myTier()).pacing) setPaceUntil(t0 + pickPaceSec() * 1000);
    }
  } catch (e) {
    stepper.stop();
    restoreBox();
    if (e.name !== 'AbortError') setError(e.message || String(e));
  } finally {
    clearInterval(beatTimer);
    // 앱을 내려 둔 사이 끝났으면 태블릿이 이 글로 알림을 띄움 (화면을 보고 있으면 알림 없음)
    const why = $('error').textContent || $('progress').textContent
      || (current?.info?.currPage ? `${current.info.currPage}쪽까지 교정했어요.` : '교정이 끝났어요.');
    platform.run?.keep(false, why, wasAuto).catch(() => {}); // 자동 모드가 끝나면 화면을 보고 있어도 소리·진동 알림
    platform.storage.session.remove(lockKey);
    if (unlocked) { unlocked.lastUsed = Date.now(); platform.storage.session.set({ unlock: unlocked }); }
    runPid = '';
    runKey = '';
    runGKey = '';
    runOKey = '';
    running = false;
    autoRunning = false;
    stopReq = false;
    $('wait').hidden = true;
    $('btnAnalyze').classList.remove('on', 'stopping');
    updateEmphasis();
    setBusy(false);
    paintPaceLock(); // 수동 모드: 바로 간격 표시
    holdGrab().catch(() => {}); // 교정하는 사이 정한 시각이 되어 찾기가 시작됐으면 이어서 붙잡음
    refreshStatus();
  }
}
$('btnAnalyze').addEventListener('click', () => {
  if (stopReq) return; // 멈추는 중에는 더 눌러도 그대로
  if (!running && paceLocked()) return; // 쪽 넘김 간격(타이머) 동안은 수동·자동 모두 시작 못 함
  if (!running) {
    // 시작 전 확인(이미 교정한 쪽인지 등)하는 사이 또 눌러도 두 번 시작하지 않게
    if (startRun.busy) return;
    startRun.busy = true;
    startRun().finally(() => { startRun.busy = false; });
    return;
  }
  // 교정 중에 한 번 더 누르면: 하던 쪽까지만 하고 멈춤
  stopReq = true;
  autoRunning = false;
  $('btnAnalyze').classList.add('stopping');
  phone?.paint();
});
$('btnAuto').addEventListener('click', () => {
  if (running || $('btnAuto').disabled) return;
  $('btnAuto').setAttribute('aria-checked', String(!autoOn()));
  updateEmphasis();
});

// 누르면 닿은 곳에서 빛이 퍼짐
pressEffect();

// 붙여넣기: 흰 물이 차오르며 '성공', 잠깐 뒤 가라앉음
let copyTimer;
$('btnApply').addEventListener('click', guard(async () => {
  await applyToEditor();
  pasted = true;
  updateEmphasis();
  phone?.onPasted();
  const b = $('btnApply');
  clearTimeout(copyTimer);
  b.classList.add('full');
  copyTimer = setTimeout(() => b.classList.remove('full'), 350 + 400);
}));
$('btnReviewed').addEventListener('click', guard(markReviewed));
// 쪽 넘김 간격을 끄면 기다리는 시간 칸이 위로 접힘
$('pacing').addEventListener('change', () => $('paceBox').classList.toggle('open', $('pacing').checked));

// 목차: 아래로 늘어나며 펼쳐짐
function showToc(open) {
  if (PHONE) { $('dw').classList.toggle('open', open); $('tocPanel').classList.toggle('hidden', !open); return; }
  const dw = $('dw');
  const from = dw.getBoundingClientRect().height;
  clearTimeout(showToc.timer);
  // 결과 칸은 남는 높이를 다 쓰므로, 펼친 동안은 지금 높이로 묶어 줄어들지 않게 (화면이 아래로 늘어남)
  const res = $('result');
  if (open && !res.style.flex) res.style.flex = `0 0 ${res.getBoundingClientRect().height}px`;
  if (open) {
    $('tocPanel').classList.remove('hidden');
    dw.classList.add('open');
  }
  const to = open ? $('tocPanel').getBoundingClientRect().height : 0;
  dw.style.height = `${from}px`;
  void dw.offsetWidth;
  dw.style.height = `${to}px`;
  showToc.timer = setTimeout(() => {
    if (open) { dw.style.height = 'auto'; dw.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
    res.style.flex = '';
    dw.classList.remove('open');
    $('tocPanel').classList.add('hidden');
  }, 360);
}
$('tgToc').addEventListener('click', () => {
  const open = $('tgToc').getAttribute('aria-expanded') !== 'true';
  $('tgToc').setAttribute('aria-expanded', String(open));
  showToc(open);
});
$('pageNum').addEventListener('input', () => {
  const v = $('pageNum').value.replace(/\D/g, '').slice(0, 4);
  if (v !== $('pageNum').value) $('pageNum').value = v;
});

// ---------- 가운데 창: 설정 · 패치노트 (0.5.8) ----------
// 화면 아래에서 올라와 가운데에 서고 뒤는 흐려진다. 앱(데스크톱·태블릿)에서는 그동안 패널을 창 전체로 넓히고(body.wide),
// 앱이 마이픽 화면을 찍어 보내면(__siloWideShot) 왼쪽에 깔아서, 흐린 뒤 배경이 원래 화면처럼 보이게 한다.
// 작업 화면은 원래 폭(--pw)으로 오른쪽에 그대로 둔다.
const overlays = new Set();
const hostWidens = () => !!(window.siloDesktop || window.siloTablet);
// 깜빡임 막기 (0.5.9): 넓힐 때는 사진을 먼저 받아 그려 둔 뒤에 앱이 패널을 넓히고,
// 좁힐 때는 앱이 패널을 원래 폭으로 되돌린 뒤에야 패널 안 배치(body.wide)를 푼다.
// body.wide = 패널 안 배치(작업 화면을 오른쪽 --pw 폭에 고정), body.wide-host = 앱에 넓혀 달라는 신호
let wideWait = null;
let narrowTimer = 0;
const isWideNow = () => innerWidth > (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pw')) || innerWidth) + 2;
/** 앱이 마이픽 화면을 찍어 보냄. 사진을 다 풀어 둔 뒤에 끝나므로, 앱은 이걸 기다렸다가 패널을 넓힌다 */
window.__siloWideShot = async (d) => {
  const img = $('siteShot');
  if (d && d.shot) {
    img.src = d.shot;
    try { await img.decode(); } catch {}
  } else img.removeAttribute('src');
  return true;
};
addEventListener('resize', () => { if (wideWait && isWideNow()) { const w = wideWait; wideWait = null; w(); } });
/** 패널을 넓힘. 앱이 넓혀 줄 때까지 기다릴 게 있으면 Promise, 없으면 null */
function goWide() {
  if (PHONE) return null; // 패널이 이미 화면 전체
  const c = document.body.classList;
  clearTimeout(narrowTimer);
  if (c.contains('wide') && (c.contains('wide-host') || !hostWidens())) return null;
  if (!c.contains('wide')) {
    document.documentElement.style.setProperty('--pw', `${innerWidth}px`);
    $('siteShot').removeAttribute('src');
    c.add('wide'); // 아직 패널 폭 그대로라 화면은 안 바뀜 (사진 칸 폭 0)
  }
  if (!hostWidens() || c.contains('auth-open')) return null;
  c.add('wide-host');
  if (isWideNow()) return null; // 좁히던 중 다시 염: 아직 넓음
  // 앱이 화면을 찍어 보내고 패널을 넓히면 resize가 옴. 안 오면 잠시 뒤 그냥 염
  return new Promise((res) => { wideWait = res; setTimeout(() => { if (wideWait === res) { wideWait = null; res(); } }, 900); });
}
/** 원래 폭으로. 앱이 패널을 줄인 뒤(resize)에 패널 안 배치를 풂 — 먼저 풀면 넓은 채로 작업 화면이 한 번 다시 그려져 번쩍임 */
function goNarrow() {
  const c = document.body.classList;
  if (overlays.size || !c.contains('wide')) return;
  const done = () => {
    removeEventListener('resize', onResize);
    clearTimeout(narrowTimer);
    if (overlays.size) return;
    c.remove('wide');
    $('siteShot').removeAttribute('src');
  };
  const onResize = () => { if (!isWideNow()) done(); };
  if (!c.contains('wide-host')) { done(); return; }
  addEventListener('resize', onResize);
  c.remove('wide-host');
  narrowTimer = setTimeout(done, 900);
}
function openOverlay(id) {
  if (overlays.has(id)) return;
  overlays.add(id);
  const show = () => {
    if (!overlays.has(id)) return; // 넓히는 사이 닫음
    $(id).setAttribute('aria-hidden', 'false');
    $(id).inert = false;
    $('work').inert = true;
    // 창은 visibility로만 숨겨 두므로(자리는 그려져 있음) 클래스만 붙여도 아래에서 올라옴
    document.body.classList.add(`${id}-open`);
  };
  const wait = goWide();
  // 앱이 패널을 넓힌 직후에는 한 박자 쉬고 올림 (넓어지는 동안 움직임이 끊기지 않게)
  if (wait) wait.then(() => requestAnimationFrame(() => requestAnimationFrame(show))); else show();
}
function closeOverlay(id) {
  closeTip();
  if (!overlays.delete(id)) return;
  document.body.classList.remove(`${id}-open`);
  $(id).setAttribute('aria-hidden', 'true');
  $(id).inert = true;
  $('work').inert = overlays.size > 0 || document.body.classList.contains('auth-open');
  // 내려가는 움직임이 끝난 뒤 패널을 원래 폭으로
  clearTimeout(narrowTimer);
  narrowTimer = setTimeout(goNarrow, 460);
}
function setSettingsOpen(on) {
  if (on) openOverlay('settings'); else closeOverlay('settings');
}
/** 설정 안 목록: 계정 / 검수(AI · 작업 · 비용) */
function showSetTab(id) {
  for (const t of document.querySelectorAll('.set-tab')) t.setAttribute('aria-pressed', String(t.dataset.tab === id));
  for (const pg of document.querySelectorAll('.set-page')) pg.hidden = pg.id !== id;
  $('setBody').scrollTop = 0;
}
for (const t of document.querySelectorAll('.set-tab')) t.addEventListener('click', () => showSetTab(t.dataset.tab));
for (const sc of document.querySelectorAll('.set-scrim[data-close]')) sc.addEventListener('click', () => closeOverlay(sc.dataset.close));
// ⓘ: 누르면 그 옆에 설명 말풍선. 밖을 누르거나 화면을 밀거나 Esc를 누르면 닫힘
let tipFor = null;
function closeTip() {
  tipFor?.setAttribute('aria-expanded', 'false');
  tipFor = null;
  $('tip').hidden = true;
}
function openTip(b) {
  closeTip();
  tipFor = b;
  b.setAttribute('aria-expanded', 'true');
  const tip = $('tip');
  tip.textContent = b.querySelector('.info-txt').textContent.trim();
  tip.hidden = false;
  const r = b.getBoundingClientRect();
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  tip.style.left = `${Math.max(24, Math.min(r.left + r.width / 2 - 28, innerWidth - w - 24))}px`;
  tip.style.top = `${r.bottom + 8 + h > innerHeight - 8 ? r.top - h - 8 : r.bottom + 8}px`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('.info');
  if (!b) { closeTip(); return; }
  e.preventDefault(); // 스위치 줄(label) 안이라도 스위치는 안 바뀌게
  if (tipFor === b) closeTip(); else openTip(b);
});
document.addEventListener('scroll', closeTip, true);
window.addEventListener('resize', closeTip);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && tipFor) { const b = tipFor; closeTip(); b.focus(); return; }
  if (e.key !== 'Escape' || !overlays.size || document.querySelector('dialog[open]')) return;
  closeOverlay([...overlays].pop());
});
$('btnOpenSettings').addEventListener('click', () => { showSetTab('setAcct'); setSettingsOpen(true); }); // 열 때마다 계정부터
$('appVersion').textContent = `Silo ${APP_VERSION}`;
$('btnCloseSettings').addEventListener('click', () => setSettingsOpen(false));

// 패치노트: 업데이트 뒤 처음 켤 때 한 번, 위쪽 막대의 패치노트 버튼(앱이 __siloOpenNotes 호출)으로 언제든
const verNum = (v) => String(v || '0').split('.').reduce((a, x) => a * 1000 + (Number(x) || 0), 0);
const NOTES_SHOWN = 3; // 패치노트 버튼: 최근 3개 버전만, 나머지는 "이전 버전 보기"로
/** since 가 있으면 그 버전보다 새 것만 (업데이트 뒤 처음 켤 때: 새로 바뀐 것만) */
function renderNotes(since = null) {
  const box = $('notesList');
  box.replaceChildren();
  const list = since ? PATCH_NOTES.filter((n) => verNum(n.version) > verNum(since)) : PATCH_NOTES;
  const section = (n) => {
    const sec = document.createElement('section');
    const h = document.createElement('h3');
    h.append(`Silo ${n.version}`, Object.assign(document.createElement('span'), { className: 'note', textContent: n.date }));
    const ul = document.createElement('ul');
    for (const t of n.items) ul.append(Object.assign(document.createElement('li'), { textContent: t }));
    sec.append(h, ul);
    return sec;
  };
  const first = since ? list : list.slice(0, NOTES_SHOWN);
  for (const n of first) box.append(section(n));
  const rest = since ? [] : list.slice(NOTES_SHOWN);
  if (rest.length) {
    const more = Object.assign(document.createElement('button'), { type: 'button', className: 'link', textContent: `이전 버전 보기 (${rest.length}개)` });
    more.id = 'btnNotesMore';
    more.addEventListener('click', () => { more.remove(); for (const n of rest) box.append(section(n)); });
    box.append(more);
  }
}
function openNotes(since = null) {
  renderNotes(typeof since === 'string' ? since : null);
  openOverlay('patchNotes');
}
window.__siloOpenNotes = () => openNotes();
$('btnCloseNotes').addEventListener('click', () => closeOverlay('patchNotes'));
let notesChecked = false;
/** 새 버전으로 처음 켰을 때 한 번 (처음 설치한 기기에서는 띄우지 않음) */
async function maybeShowNotes() {
  if (notesChecked) return;
  notesChecked = true;
  const { notesSeen } = await platform.storage.local.get('notesSeen');
  if (notesSeen === BASE_VERSION) return;
  await platform.storage.local.set({ notesSeen: BASE_VERSION });
  if (!notesSeen && !usedBefore) return;
  if (PATCH_NOTES[0]?.version !== BASE_VERSION) return;
  // 시작 모션과 로그인 뒤 배치가 끝난 다음에
  await new Promise((r) => { const t = () => (document.body.classList.contains('splashing') ? setTimeout(t, 300) : r()); t(); });
  await new Promise((r) => setTimeout(r, 1200));
  if (unlocked && !document.body.classList.contains('auth-open')) openNotes(notesSeen || null); // 지난번에 본 버전 뒤로 바뀐 것만
}
$('btnSaveGKey').addEventListener('click', setGeminiKey);
$('gKeyPw').addEventListener('keydown', (e) => { if (e.key === 'Enter') setGeminiKey(); });
$('btnDelGKey').addEventListener('click', deleteGeminiKey);
$('btnSaveOKey').addEventListener('click', setGptKey);
$('oKeyPw').addEventListener('keydown', (e) => { if (e.key === 'Enter') setGptKey(); });
$('btnDelOKey').addEventListener('click', deleteGptKey);
$('btnSaveKey').addEventListener('click', changeKey);
$('changeKeyPw').addEventListener('keydown', (e) => { if (e.key === 'Enter') changeKey(); });
$('btnSavePw').addEventListener('click', changePassword);
$('btnLogout').addEventListener('click', lock);
$('btnSaveDeviceGo').addEventListener('click', saveDevice);
// 자동로그인 스위치: 켜져 있으면 끄고, 꺼져 있으면 Silo 비밀번호 칸을 펼침 (켜기 버튼으로 켬)
$('autoLoginSw').addEventListener('click', () => {
  if ($('autoLoginSw').getAttribute('aria-checked') === 'true') forgetDevice();
  else toggleBox('saveDeviceBox');
});
$('mypickAuto').addEventListener('change', () => { settings.mypickAuto = $('mypickAuto').checked; persist(); });
$('btnSaveMypick').addEventListener('click', saveMypickSettings);
$('mypickForm').addEventListener('submit', saveMypickDlg);
$('mypickLater').addEventListener('click', () => { $('mypickDlg').close(); siloPwHeld = ''; });
$('btnDeleteProfile').addEventListener('click', deleteProfile);
// 로그인 · 회원가입
$('gateLogin').addEventListener('submit', (e) => { e.preventDefault(); login(); });
$('gateSignup').addEventListener('submit', (e) => { e.preventDefault(); signup(); });
$('gateForgot').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('btnReset').disabled) return;
  $('btnReset').disabled = true;
  try { await resetPassword(); } finally { $('btnReset').disabled = false; }
});
$('toSignup').addEventListener('click', () => gateStep('signup'));
$('nameForm').addEventListener('submit', saveName);
$('btnSaveNameInline').addEventListener('click', saveNameInline);
$('btnPickPhoto').addEventListener('click', () => $('photoFile').click());
$('meAvatarBtn').addEventListener('click', () => $('photoFile').click());
$('photoFile').addEventListener('change', pickPhoto);
$('nameInline').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveNameInline(); });
$('nameLater').addEventListener('click', () => $('nameDlg').close());
$('toLogin').addEventListener('click', () => gateStep('login'));
$('toForgot').addEventListener('click', () => gateStep('forgot'));
$('forgotBack').addEventListener('click', () => gateStep('login'));
$('legacyKey').addEventListener('change', () => $('newKeyFld').classList.toggle('hidden', !!$('legacyKey').value));
// (안 쓰면 자동 로그아웃은 0.5.0에서 없앰: 이 기기에 저장한 계정 목록으로 바로 다시 들어옴)
// 다른 창에서 로그아웃·로그인하면 이 창도 따라감 (교정 중인 창은 끝날 때까지 그대로)
platform.storage.onChanged.addListener((ch, area) => {
  if (area === 'local' && ch.profiles) profiles = ch.profiles.newValue || [];
  if (area === 'session' && ch.cloud) cloudSes = ch.cloud.newValue || null;
  if (area !== 'session' || !ch.unlock) return;
  const u = ch.unlock.newValue;
  if (u?.pid === unlocked?.pid && u?.key === unlocked?.key) { unlocked = u; return; }
  unlocked = u && profiles.some((p) => p.id === u.pid) ? u : null;
  if (unlocked) { showGate(false); fillForms(); showTodayCost(); } else if (!running) { setSettingsOpen(false); showGate(true); }
});
// 1순위·2순위 AI: 1순위가 한도에 걸리면 그 쪽을 2순위로 처음부터 다시 교정 (2순위는 다른 회사 AI 또는 없음)
$('ai1').addEventListener('change', async () => {
  const v = $('ai1').value;
  const prov = providerOf(v);
  // 2순위였던 AI를 1순위로 올리면 둘이 자리를 바꿈
  const second = settings.second === prov ? settings.priority : settings.second;
  settings = normalizeAiSettings({ ...settings, priority: prov, second, [`${prov}Model`]: v });
  await persist();
  fillAiSelects();
  paintKeyStates();
  const has = { claude: !!unlocked?.key, gemini: !!unlocked?.gkey, gpt: !!unlocked?.okey };
  msg('settingsMsg', has[prov] ? '1순위 AI를 바꿨어요.' : `${AI_NAME[prov]} 키가 없어요.`);
});
$('ai2').addEventListener('change', async () => {
  const v = $('ai2').value;
  const prov = v ? providerOf(v) : '';
  settings = normalizeAiSettings({ ...settings, fallback: !!v, ...(v ? { second: prov, [`${prov}Model`]: v } : {}) });
  await persist();
  paintKeyStates();
  const has = { claude: !!unlocked?.key, gemini: !!unlocked?.gkey, gpt: !!unlocked?.okey };
  msg('settingsMsg', !v ? '2순위 AI를 없앴어요. 1순위가 한도에 걸리면 멈춰요.' : has[prov] ? '2순위 AI를 바꿨어요.' : `${AI_NAME[prov]} 키가 없어요.`);
});

async function editorBook() {
  const tab = await getEditorTab();
  const info = await runInPage(tab.id, pageRead);
  return { info, book: await getBook(info.bookIdx) };
}
$('btnSaveToc').addEventListener('click', guard(async () => {
  const { info, book } = await editorBook();
  book.toc = $('tocText').value.trim() || null;
  book.tocVersion = TOC_VERSION;
  book.tocError = '';
  await putBook(info.bookIdx, book);
  setProgress('목차를 저장했어요.');
}));
async function rebuildToc() {
  const { info, book } = await editorBook();
  book.toc = null;
  book.tocNotes = '';
  book.tocError = '';
  book.tocTries = 0;
  await platform.storage.local.remove(tocKey(info.bookIdx)); // 다시 읽을 때는 함께 쓰는 목차도 버림
  await putBook(info.bookIdx, book);
  $('tocText').value = '';
  showTocState(book);
  if (!activeKey()) throw new Error(needKeyMsg());
  abort = new AbortController();
  const tab = await getEditorTab();
  await ensureToc(tab, info, book, abort.signal);
  setProgress(book.toc ? `목차를 다시 읽었어요. “${LABEL.toc}”에서 확인해 주세요.` : '');
  if (!book.toc && book.tocError) throw new Error(`목차를 읽지 못했어요: ${book.tocError}`);
}
$('btnRebuildToc').addEventListener('click', guard(rebuildToc));
$('btnTocRetry').addEventListener('click', guard(rebuildToc));

// ---------- 검수 (아래에서 올라오는 창) ----------
let reviewShowAll = false;
const rvExpanded = new Set(); // 이유를 펼쳐 둔 쪽
let reviewDesc = false;
const reviewOpen = () => document.body.classList.contains('review-open');
function updateReviewBadge(book) {
  // 숫자는 꼭 볼 쪽(빨강)만: 노랑(참고)은 검수 창에 표시만 하고 세지 않음 (사용자 2026-12-15)
  const left = sortReview(book.pages).filter((x) => x.tier === 1).length + (book.links || []).filter((l) => !l.done).length;
  $('reviewBadge').textContent = String(left);
  $('reviewBadge').classList.toggle('hidden', !left);
  // 교정이 끝난 뒤, 이 책에 처리한 쪽이 있으면 긴 검수 버튼을 보여 준다
  $('btnReview').classList.toggle('hidden', running || !Object.keys(book.pages || {}).length);
  phone?.onBook(book);
  updateEmphasis();
}

/** 검수 창 맨 위: 남은 빨강·노랑 쪽 수 */
function reviewSummary(c) {
  const sum = document.createElement('div');
  sum.className = 'rv-sum';
  const nums = document.createElement('div');
  nums.className = 'rv-nums';
  const num = (cls, n, label) => {
    const sp = Object.assign(document.createElement('span'), { className: cls });
    sp.append(Object.assign(document.createElement('b'), { textContent: n }), label);
    return sp;
  };
  nums.append(num('nr', c.red, '꼭 볼 쪽'), num('ny', c.yellow, '참고'), num('', c.done, `/ ${c.total} 끝`));
  sum.append(nums);
  return sum;
}

async function renderReview() {
  let info;
  try {
    const tab = await getEditorTab();
    info = await runInPage(tab.id, pageRead);
  } catch (e) {
    $('reviewPages').innerHTML = '';
    $('reviewPages').append(Object.assign(document.createElement('div'), { className: 'note', textContent: e.message }));
    return;
  }
  const book = await getBook(info.bookIdx);
  updateReviewBadge(book);
  const links = (book.links || []).filter((l) => !l.done);

  $('reviewLinksBox').classList.toggle('hidden', !links.length);
  const lb = $('reviewLinks');
  lb.innerHTML = '';
  for (const link of links) {
    const row = document.createElement('div');
    row.className = 'rv-link';
    const t = document.createElement('div');
    t.textContent = link.kind === 'paren' ? `${link.from}쪽 끝 괄호 → ${link.to}쪽으로 이어짐` : `${link.from}쪽 [${link.label}] ← ${link.to}쪽 맨 위 설명`;
    const note = document.createElement('div');
    note.className = 'note';
    note.textContent = link.note.length > 120 ? `${link.note.slice(0, 120)}…` : link.note;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill sm';
    btn.textContent = '반영';
    btn.addEventListener('click', guard(async () => { await applyLink(link); await renderReview(); }));
    row.append(t, note, btn);
    if (link.error) {
      const er = document.createElement('div');
      er.className = 'err';
      er.textContent = link.error;
      row.append(er);
    }
    lb.appendChild(row);
  }

  const box = $('reviewPages');
  box.innerHTML = '';
  box.append(reviewSummary(reviewCounts(book.pages)));
  let list = sortReview(book.pages, { desc: reviewDesc, showAll: reviewShowAll });
  // 핸드폰: 다 봤으면 확인한 쪽을 보여 줌 (다시 열어 볼 수 있게). 볼 것이 없던 쪽은 넣지 않음
  if (PHONE) list = sortReview(book.pages, { desc: reviewDesc, showAll: reviewShowAll || !list.length }).filter((x) => x.rec.issues?.length);
  if (!list.length) {
    box.append(Object.assign(document.createElement('div'), { className: 'rv-empty', textContent: '확인할 쪽이 없어요' }));
  }
  for (const { n, rec, tier } of list) {
    const row = document.createElement('div');
    row.className = `rv-row t${tier}${rec.reviewed ? ' done' : ''}`;
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    const main = document.createElement('div');
    main.className = 'rv-main';
    const top = document.createElement('div');
    top.className = 'rv-top';
    top.append(Object.assign(document.createElement('span'), { className: 'rv-pg', textContent: `${n}쪽` }));
    if (rec.pageNumber) top.append(Object.assign(document.createElement('span'), { className: 'note', textContent: `쪽 번호 ${rec.pageNumber}` }));
    main.append(top);
    // 가장 중요한 문제(빨강 먼저) 두 줄까지, 나머지는 "이유 N개 더 보기"를 누르면 그 자리에 펼쳐진다
    const iss = [...(rec.issues || [])].sort((x, y) => (x.cls === 'review' ? 0 : 1) - (y.cls === 'review' ? 0 : 1));
    const msgs = iss.map((it) => (/^쪽 번호 추정/.test(it.text) ? '쪽 번호가 맞는지 확인해 주세요' : tidyMessage(it.text)));
    if (msgs.length) {
      const open = rvExpanded.has(n);
      const ul = document.createElement('ul');
      ul.className = 'rv-reasons';
      (open ? msgs : msgs.slice(0, 2)).forEach((t, i) => ul.append(Object.assign(document.createElement('li'), { className: i ? 'rv-x' : 'rv-first', textContent: t })));
      main.append(ul);
      if (msgs.length > 2) {
        const more = Object.assign(document.createElement('button'), { type: 'button', className: 'rv-more', textContent: open ? '접기' : `이유 ${msgs.length - 2}개 더 보기` });
        more.setAttribute('aria-expanded', String(open));
        more.addEventListener('click', (e) => {
          e.stopPropagation();
          if (open) rvExpanded.delete(n); else rvExpanded.add(n);
          renderReview();
        });
        main.append(more);
      }
    }
    row.setAttribute('aria-label', `${n}쪽 열기${msgs.length ? `. ${msgs.join(', ')}` : ''}`);
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'pill sm rv-ok';
    ok.textContent = rec.reviewed ? '확인함' : '확인';
    if (rec.reviewed) ok.insertAdjacentHTML('afterbegin', CHECK);
    ok.setAttribute('aria-pressed', String(!!rec.reviewed));
    ok.addEventListener('click', async (e) => {
      e.stopPropagation();
      const b = await getBook(info.bookIdx);
      if (!b.pages[n]) return;
      b.pages[n].reviewed = !b.pages[n].reviewed;
      await putBook(info.bookIdx, b);
      renderReview();
    });
    const open = guard(() => openPageForReview(n));
    row.addEventListener('click', open);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === row) open(); });
    row.append(main, ok);
    box.appendChild(row);
    phone?.onRow(row, rec);
  }
  phone?.onReview(book, info);
}

/** 편집 화면을 n쪽으로 옮긴다 (이미 그 쪽이면 그대로) */
async function gotoPage(tab, n) {
  const info = await runInPage(tab.id, pageRead);
  if (info.currPage === n) return info;
  if (!isNaN(info.maxPage) && (n > info.maxPage || (!isNaN(info.minPage) && n < info.minPage))) throw new Error(`${n}쪽은 배정 범위 밖이에요.`);
  const loaded = waitForPageLoad(tab.id, n);
  try { await runInPage(tab.id, pageGoto, [n]); } catch { /* 이동 중 */ }
  await loaded;
  return waitForEditor(tab.id, n);
}

/** 저장해 둔 쪽을 다시 열어 패널에 보여 준다 (편집기 내용 기준) */
async function openPageForReview(n) {
  if (running) throw new Error('교정이 끝난 뒤에 열어 주세요.');
  const tab = await getEditorTab();
  setProgress(`${n}쪽으로 가는 중…`);
  phone?.onMoving(n);
  appMoving = true;
  let info;
  try { info = await gotoPage(tab, n); } finally { appMoving = false; }
  followEditorPage.seen = `${info.bookIdx}:${info.currPage}`;
  showStoredPage(tab, info, await getBook(info.bookIdx));
  setSettingsOpen(false);
  await showReview(false);
  setProgress(`${n}쪽을 열었어요.`);
  phone?.onCheck(n, tab, info);
}

/** 편집기에 열린 쪽의 교정 결과를 패널에 보여 준다 (편집기 내용 기준) */
function showStoredPage(tab, info, book) {
  const n = info.currPage;
  const rec = book.pages[n] || {};
  const text = editorHtmlToText(info.ocrHtml);
  const figs = existingFigures(info.ocrHtml);
  const blocks = parseVisualBlocks(text);
  const aligned = figs.length === blocks.length;
  const stale = new Set(aligned ? overwrittenFigures(figs) : []);
  const visuals = blocks.map((b, i) => {
    const f = aligned && figs[i]?.src ? figs[i] : null;
    return { kind: b.kind, include: !!f, crop: null, src: f?.src || '', width: f?.width || 0, reused: !!f, box: null,
      error: !f ? '그림이 편집기에 없음' : stale.has(i) ? staleFigureMsg() : '' };
  });
  current = {
    tabId: tab.id, info, ocrText: text, result: { page_kind: 'body', notes: '' }, cost: 0, sentImage: null,
    text, ruleChanges: [], ruleWarnings: [], flags: [], storedIssues: rec.issues || [], aiNote: '',
    visuals, book, reviewing: true, footMissing: rec.footMissing, footOrphans: rec.footOrphans,
    page: { value: info.nonePage ? '' : info.pageField, none: info.nonePage, note: '', guessed: false },
  };
  render();
}

/**
 * 교정이 끝난 뒤 사용자가 왼쪽 사이트에서 쪽을 옮기면 패널도 그 쪽 결과로 따라간다.
 * 교정한 적 없는 쪽이면 결과 칸을 비운다.
 */
async function followEditorPage(tab, info) {
  if (!info?.bookIdx || !Number.isFinite(info.currPage)) return;
  // 쪽이 바뀌었을 때만 (교정·자동 모드·검수 열기처럼 앱이 옮긴 쪽은 따라가지 않고 기억만)
  const key = `${info.bookIdx}:${info.currPage}`;
  const moved = followEditorPage.seen && followEditorPage.seen !== key;
  followEditorPage.seen = key;
  if (!moved || running || autoRunning || appMoving) return;
  if (current?.info?.currPage === info.currPage && current?.info?.bookIdx === info.bookIdx) return;
  const book = await getBook(info.bookIdx);
  if (book.pages[info.currPage]) {
    showStoredPage(tab, info, book);
    setProgress(`${info.currPage}쪽 교정 결과예요.`);
  } else if (current) {
    current = null;
    $('result').dataset.state = 'empty';
    setProgress(`${info.currPage}쪽은 아직 교정하지 않았어요.`);
  }
}

/** 편집기의 지금 내용을 text로 바꿔 넣고 임시저장 (그림은 그대로 둔다) */
async function rewritePage(tab, n, change) {
  const info = await gotoPage(tab, n);
  const text = editorHtmlToText(info.ocrHtml);
  const r = change(text);
  if (!r.ok) throw new Error(`${n}쪽: ${r.why}`);
  const figs = existingFigures(info.ocrHtml);
  const blocks = parseVisualBlocks(r.text);
  if (figs.length !== blocks.length) throw new Error(`${n}쪽: 그림 개수가 맞지 않아 자동으로 고치지 않았어요. 직접 고쳐 주세요.`);
  const data = buildEditorData(r.text, figs);
  const a = await runInPage(tab.id, pageApply, [data, info.pageField, info.nonePage]);
  if (!a?.ok) throw new Error(`${n}쪽 넣기 실패: ${a?.error || ''}`);
  const sv = await runInPage(tab.id, pageSave, ['temp']);
  if (!sv?.ok) throw new Error(`${n}쪽 임시저장 실패: ${sv?.error || ''}`);
  return { info, text: r.text };
}

/** 자동 모드 끝: 쪽을 넘는 각주를 모두 이어 붙인다 */
async function linkFootnotes(bookIdx) {
  const pending = ((await getBook(bookIdx)).links || []).filter((l) => !l.done);
  // 짝이 없는 각주(배정 범위 끝 등)는 "이어 붙임" 대신 사실대로 표시
  {
    const b = await getBook(bookIdx);
    if (markUnlinked(b)) await putBook(bookIdx, b);
  }
  if (!pending.length) return '';
  let ok = 0;
  const why = [];
  appMoving = true; // 각주를 잇느라 앱이 쪽을 옮김 (사용자가 옮긴 것으로 보고 끝 안내를 덮어쓰지 않게)
  try {
    for (const [i, link] of pending.entries()) {
      showStepLine(`쪽을 넘는 각주·괄호 잇는 중 (${i + 1}/${pending.length})`);
      try { await applyLink(link, { inRun: true }); ok++; } catch (e) { why.push(`${link.from}쪽 ${link.kind === 'paren' ? '끝 괄호' : `[${link.label}]`}: ${e.message}`); } // 검수 창에도 남김
    }
    // 지금 편집 화면의 쪽을 "본 쪽"으로 기억 (끝난 뒤 상태 확인이 이 쪽 결과를 띄우며 끝 안내를 지우지 않게)
    try {
      const tab = await getEditorTab();
      const info = await runInPage(tab.id, pageRead);
      followEditorPage.seen = `${info.bookIdx}:${info.currPage}`;
    } catch { /* 편집 화면이 닫혔으면 그만 */ }
  } finally { appMoving = false; }
  $('result').dataset.state = 'empty';
  const what = pending.every((l) => l.kind === 'paren') ? '괄호' : pending.some((l) => l.kind === 'paren') ? '각주·괄호' : '각주';
  return ok === pending.length ? ` 쪽을 넘는 ${what} ${ok}개도 이었어요.`
    : ` ${what} ${pending.length - ok}개는 잇지 못했어요(검수에서 반영). ${why.join(' / ')}`;
}

async function applyLink(link, { inRun = false } = {}) {
  if (running && !inRun) throw new Error('교정이 끝난 뒤에 반영해 주세요.');
  const tab = await getEditorTab();
  const info0 = await runInPage(tab.id, pageRead);
  const bookIdx = info0.bookIdx;
  const mark = async (patch) => {
    const b = await getBook(bookIdx);
    const l = (b.links || []).find((x) => x.from === link.from && x.label === link.label);
    if (l) Object.assign(l, patch);
    await putBook(bookIdx, b);
    return b;
  };
  if (link.kind === 'paren') {
    // 쪽을 넘는 괄호: 앞쪽 끝에서 닫아 버린 괄호만 연다 (뒤 쪽은 이미 닫는 괄호로 맞게 들어가 있음)
    try {
      setProgress(`${link.from}쪽 끝 괄호를 다음 쪽으로 이어지게 고치는 중…`);
      const a = await rewritePage(tab, link.from, (t) => {
        const r = reopenPrevEnd(t);
        if (r.state === 'open') return { ok: true, text: t };
        return r.state === 'fixed' ? { ok: true, text: r.text } : { ok: false, why: '끝 괄호를 찾지 못했어요. 직접 고쳐 주세요.' };
      });
      const b = await mark({ done: true, error: '' });
      if (b.pages[link.from]) b.pages[link.from].text = a.text;
      if (b.pages[link.to]) b.pages[link.to].issues = (b.pages[link.to].issues || []).filter((x) => !/앞쪽 끝 괄호가 이 쪽으로 이어짐/.test(x.text));
      await putBook(bookIdx, b);
      setProgress(`${link.from}쪽 끝 괄호를 고치고 임시저장했어요.`);
    } catch (e) {
      await mark({ error: e.message });
      throw e;
    }
    return;
  }
  try {
    setProgress(`${link.from}쪽 [${link.label}] 자리에 설명을 넣는 중…`);
    const a = await rewritePage(tab, link.from, (t) => putNoteAtMarker(t, link.label, link.note));
    setProgress(`${link.to}쪽 맨 위의 설명을 지우는 중…`);
    // 다음 쪽의 설명 줄은 그 쪽에 붙은 번호로 찾음 (모델이 번호를 다르게 붙였으면 toLabel)
    const toLabel = link.toLabel || link.label;
    const b2 = await rewritePage(tab, link.to, (t) => removeNoteLine(t, toLabel));
    const b = await mark({ done: true, error: '' });
    const drop = (rec, label) => { if (rec) rec.issues = (rec.issues || []).filter((x) => !x.quote || !x.quote.includes(label)); };
    if (b.pages[link.from]) {
      b.pages[link.from].text = a.text;
      b.pages[link.from].footMissing = (b.pages[link.from].footMissing || []).filter((l) => l !== link.label);
      drop(b.pages[link.from], link.label);
    }
    if (b.pages[link.to]) {
      b.pages[link.to].text = b2.text;
      b.pages[link.to].footOrphans = (b.pages[link.to].footOrphans || []).filter((o) => o.label !== toLabel);
      drop(b.pages[link.to], toLabel);
    }
    await putBook(bookIdx, b);
    setProgress(`${link.from}쪽 [${link.label}]에 설명을 옮기고 두 쪽을 임시저장했어요.`);
  } catch (e) {
    await mark({ error: e.message });
    throw e;
  }
}

$('btnApplyAllLinks').addEventListener('click', guard(async () => {
  const tab = await getEditorTab();
  const info = await runInPage(tab.id, pageRead);
  const book = await getBook(info.bookIdx);
  let fail = 0;
  for (const link of (book.links || []).filter((l) => !l.done)) {
    try { await applyLink(link); } catch { fail++; }
  }
  await renderReview();
  if (fail) throw new Error(`${fail}개는 반영하지 못했어요. 목록의 빨간 글씨를 보고 직접 고쳐 주세요.`);
}));
$('btnReview').addEventListener('click', () => showReview(true));
$('btnSheetBack').addEventListener('click', () => showReview(false));
async function showReview(on) {
  if (on === reviewOpen()) { if (on) await renderReview(); return; }
  document.body.classList.toggle('review-open', on);
  $('sheet').setAttribute('aria-hidden', String(!on));
  $('sheet').inert = !on;
  $('work').inert = on;
  if (!on) setSortMenu(false);
  if (on) await renderReview();
}
function setSortMenu(on) {
  $('sortMenu').classList.toggle('open', on);
  $('btnSort').setAttribute('aria-expanded', String(on));
}
$('btnSort').addEventListener('click', () => setSortMenu(!$('sortMenu').classList.contains('open')));
document.querySelectorAll('#sortMenu [data-order]').forEach((b) => b.addEventListener('click', () => {
  reviewDesc = b.dataset.order === 'desc';
  document.querySelectorAll('#sortMenu [data-order]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  renderReview();
}));
$('btnShowAll').addEventListener('click', () => {
  reviewShowAll = !reviewShowAll;
  $('btnShowAll').setAttribute('aria-checked', String(reviewShowAll));
  renderReview();
});

/** 검수로 연 쪽을 확인함으로. 고친 게 있으면 넣고 임시저장까지 한다. */
async function markReviewed() {
  if (!current?.reviewing) return;
  const n = current.info.currPage;
  const changed = current.text !== current.ocrText || $('pageNum').value.trim() !== String(current.page.value);
  if (changed) {
    await save('temp');
  } else {
    const book = await getBook(current.info.bookIdx);
    if (book.pages[n]) book.pages[n].reviewed = true;
    await putBook(current.info.bookIdx, book);
    updateReviewBadge(book);
  }
  current.reviewing = false;
  $('btnReviewed').classList.add('hidden');
  resetBox();
  setProgress(changed ? `${n}쪽 고친 내용을 넣고 임시저장했어요.` : `${n}쪽 확인함.`);
  await showReview(true);
}

/**
 * 핸드폰 검수: 연 쪽을 마이픽에서 바로 고쳤거나 쪽 번호를 바꿨으면 임시저장하고 기록도 맞춘다.
 * reviewed면 확인함으로. 고친 것이 없으면 사이트에는 아무것도 하지 않음
 */
async function keepChecked(reviewed) {
  const n = current.info.currPage;
  const tab = await getEditorTab();
  const info = await runInPage(tab.id, pageRead);
  if (info.currPage !== n || info.bookIdx !== current.info.bookIdx) throw new Error(`${n}쪽이 아닌 다른 쪽이 열려 있어요. 목록에서 다시 열어 주세요.`);
  const num = $('pageNum').value.trim();
  const renumbered = num !== String(current.page.value);
  const edited = info.ocrHtml !== current.info.ocrHtml;
  if (renumbered) {
    if (!/^\d{1,4}$/.test(num)) throw new Error('쪽 번호는 숫자 1~4자리로 넣어 주세요.');
    const r = await runInPage(tab.id, pageApply, [info.ocrHtml, num, false]);
    if (!r?.ok) throw new Error('쪽 번호를 넣지 못했어요: ' + (r?.error || ''));
  }
  if (renumbered || edited) {
    const r = await runInPage(tab.id, pageSave, ['temp']);
    if (!r?.ok) throw new Error('임시저장 실패: ' + (r?.error || ''));
  }
  const book = await getBook(info.bookIdx);
  const rec = book.pages[n];
  if (rec) {
    if (edited) rec.text = editorHtmlToText(info.ocrHtml);
    if (renumbered) rec.pageNumber = num;
    if (reviewed) rec.reviewed = true;
    await putBook(info.bookIdx, book);
  }
  updateReviewBadge(book);
  return book;
}
/** 핸드폰 검수: 확인하고 다음 볼 쪽으로. 더 없으면 검수 목록(제출하기)으로 */
async function confirmChecked() {
  if (!current?.reviewing) return;
  const book = await keepChecked(true);
  const next = sortReview(book.pages, { desc: reviewDesc })[0];
  if (next) { await openPageForReview(next.n); return; }
  await leaveChecked();
}
async function leaveChecked() {
  resetBox();
  setProgress('');
  phone.endCheck();
  await showReview(true);
}
/** 핸드폰: 검수를 마친 뒤 제출하기. 확인 창에서 고른 다음에만 마지막 쪽으로 가서 사이트의 제출을 누른다 */
async function submitBook() {
  const tab = await getEditorTab();
  const info = await runInPage(tab.id, pageRead);
  const book = await getBook(info.bookIdx);
  if (!Number.isFinite(info.maxPage)) throw new Error('맡은 쪽이 어디까지인지 읽지 못했어요. 마이픽 화면에서 직접 제출해 주세요.');
  let missing = 0;
  if (Number.isFinite(info.minPage)) for (let n = info.minPage; n <= info.maxPage; n++) if (!book.pages[n]) missing++;
  const broken = brokenPages(book.pages);
  if (!(await ask({
    title: '이 책을 제출할까요?',
    body: `${broken.length ? `띄어쓰기가 깨진 쪽이 있어요(${broken.join(', ')}쪽). 그대로 내면 재제작이 될 수 있어요. ` : ''}${missing ? `아직 교정하지 않은 쪽이 ${missing}쪽 있어요. ` : ''}제출하면 되돌릴 수 없어요.`,
    ok: '제출하기',
    danger: missing > 0 || broken.length > 0,
  }))) return;
  appMoving = true;
  try { await gotoPage(tab, info.maxPage); } finally { appMoving = false; }
  const r = await runInPage(tab.id, pageSubmit).catch(() => ({ ok: true, navigating: true })); // 제출되며 쪽이 넘어가면 답이 끊김
  if (!r?.ok) throw new Error(`제출하지 못했어요: ${r?.error || '이유 모름'}. 마이픽 화면에서 직접 제출해 주세요.`);
  book.submittedAt = Date.now();
  await putBook(info.bookIdx, book);
  await phone.onSent();
}

// ---------- 책 자동 가져오기 ----------
// 정해진 시각에만 찾는다: 태블릿은 알람이 앱을 켤 때, 그 밖의 기기는 그 시각에 창이 켜져 있을 때 ("지금 한 번 찾기"는 0.5.24에서 없앰).
// 한 번 찾기 = 그날의 "찾기"(이 기기·이 계정, local grabSess:<계정 id> = {day, state, why}):
//   가장 최근 책이 아직 완료요청(검수 대기)·작업중 → 10분마다 다시 확인, 완료로 바뀌면 책을 찾음 (사용자 2026-12-24)
//   책을 가져옴 → 끝
//   찾는 중에 사용자가 직접 교정을 시작함 → 끝. 정한 시각에 찾기를 끔 → 찾기 기록을 지움 (사용자 2026-12-24)
//   가져올 책이 없음(다 0% 등)·실패 → 10분 뒤 다시 (그날 안에서만)
// 끝난 뒤에도, 찾는 중이어도, 다음 정한 시각이 되면 처음부터 새로 시작한다 (시각은 여러 개, 하루 두 권도 가능. 사용자 2026-12-24).
// 그 밖에 앱을 켤 때(예: 교정을 끝내고 21시에 켬)는 찾지 않는다. 날이 바뀌면 찾기도 끝.
// 찾을 때는 마이픽 창을 입력자원봉사 목록으로 옮겨 책을 보고, 고르는 기준(lib/bookpick.js)에 맞는 책이 있으면
// 상세 창 → 제작 참여하기 → 확인 창 계속 진행을 누른다. 편집 화면이 열리면 성공.
const GRAB_RETRY_MS = 10 * 60 * 1000;
const kstDay = (t = Date.now()) => new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 10);
const grabSessKey = () => `grabSess:${pid()}`;
async function grabSess() {
  if (!unlocked) return null;
  const { [grabSessKey()]: g } = await platform.storage.local.get(grabSessKey());
  return g && g.day === kstDay() ? g : null;
}
async function setGrabSess(state, why = '') {
  await platform.storage.local.set({ [grabSessKey()]: { day: kstDay(), state, why } });
}
/** 오늘의 찾기 시작 (정한 시각이 됐을 때) */
window.__siloStartGrab = () => startGrab(); // 테스트에서만
async function startGrab() {
  grab.round++; // 앞 시각의 찾기가 아직 돌고 있으면 그 결과는 버림
  await setGrabSess('active');
  grab.failed = {};
  grab.line = ''; // 지난번 확인 글은 지움
  grabSchedule(3000);
}
/** 오늘의 찾기 끝 (사용자가 직접 교정을 시작함): 다시 켜도 이어서 찾지 않게 */
async function endGrab(why) {
  if ((await grabSess())?.state !== 'active') return;
  await setGrabSess('done', why);
  grabSchedule();
}
/** 정한 시각에 찾기를 끔: 이 기기에서 돌던 찾기도 모두 멈춤 (어느 계정 것이든) */
async function cancelGrabs() {
  const keys = Object.keys(await platform.storage.local.get(null)).filter((k) => k.startsWith('grabSess:'));
  if (keys.length) await platform.storage.local.remove(keys);
  grabSchedule();
}
const MYPICK_LIST_URL = 'https://www.mypickebook.org/making/book_list.html';
const isEditorUrl = (u) => /mypickebook\.org\/making\/make_book\.html/.test(u || '');
const grab = { timer: null, busy: false, limits: {}, failed: {}, line: '', claimed: false, held: false, round: 0, starting: false };
function paintGrab(text) {
  if (text != null) grab.line = text;
  grabSess().then((g) => {
    const on = g?.state === 'active';
    $('grabLine').classList.toggle('hidden', !on);
    $('grabLine').textContent = on ? `책 찾는 중${grab.line ? ' · ' + grab.line : ''}` : '';
  }).catch(() => {});
}
/** 태블릿: 찾는 동안 앱을 내려 두거나 화면이 꺼져도 10분마다 볼 수 있게 붙잡아 둠. 교정 중이면 교정 쪽(startRun)이 맡음 */
async function holdGrab() {
  const on = (await grabSess())?.state === 'active';
  if (running) { grab.held = false; return; }
  if (on) {
    grab.held = true;
    await platform.run?.keep(true).catch(() => {});
    platform.run?.note?.('책 찾는 중')?.catch?.(() => {});
  } else if (grab.held) {
    grab.held = false;
    platform.run?.keep(false, '', false).catch(() => {});
  }
}
async function grabSchedule(ms = GRAB_RETRY_MS) {
  clearTimeout(grab.timer);
  grab.timer = null;
  paintGrab();
  await holdGrab();
  if ((await grabSess())?.state !== 'active') return;
  grab.timer = setTimeout(grabTick, ms);
}
async function grabTick() {
  if (grab.busy) return;
  if ((await grabSess())?.state !== 'active') { paintGrab(); holdGrab(); return; } // 날이 바뀜
  grab.busy = true;
  const round = grab.round;
  let out = 'retry';
  try { out = await grabOnce(); } catch (e) { paintGrab(`확인 실패: ${e.message} (${hhmm()}, 10분 뒤 다시)`); } finally { grab.busy = false; }
  if ((await grabSess())?.state !== 'active') { grab.claimed = false; paintGrab(); holdGrab(); return; } // 보는 사이에 끄거나 직접 교정을 시작함
  // 보는 사이에 다음 정한 시각이 되었으면 처음부터 새로 (책을 이미 가져왔으면 그 책을 교정)
  if (round !== grab.round && !grab.claimed) { grabSchedule(3000); return; }
  if (out && out !== 'retry') {
    await setGrabSess('done', out);
    paintGrab();
    // 교정을 시작할 때까지는 계속 붙잡아 두고, 시작하지 못했으면 놓음
    if (grab.claimed) { grab.claimed = false; startAfterGrab().catch((e) => console.warn('가져온 책 교정 시작 실패', e)).finally(holdGrab); } else holdGrab();
    return;
  }
  grabSchedule(GRAB_RETRY_MS);
}
/**
 * 책을 가져와 편집 화면이 열리면 교정하기까지 누른다 (사용자 2026-12-17). 자동 모드로 끝까지.
 * 손으로 누를 때와 같은 길(startRun)이라 일반 계정의 마이픽 아이디 확인·쪽 넘김 간격(타이머)·한도는 그대로 지킨다.
 * 타이머가 돌고 있으면 끝날 때까지 기다렸다 누른다.
 */
async function startAfterGrab() {
  const head = $('progress').textContent;
  let st = null;
  for (let i = 0; i < 20 && !st; i++) { // 편집 화면이 다 뜰 때까지 (최대 1분쯤)
    await nap(3000);
    st = await refreshStatus();
  }
  if (!st) { setProgress(`${head} 편집 화면을 찾지 못해 교정은 시작하지 못했어요. 교정하기를 눌러 주세요.`); return; }
  await humanNap(3000, 6000); // 사람처럼: 편집 화면을 잠깐 본 뒤
  while (paceLocked()) await nap(1000);
  if (!unlocked || running || startRun.busy) return;
  $('btnAuto').setAttribute('aria-checked', 'true');
  updateEmphasis();
  setProgress(`${head} 교정을 시작해요.`);
  startRun.busy = true;
  grab.starting = true;
  try { await startRun(); } finally { startRun.busy = false; grab.starting = false; }
}
const hhmm = () => new Date().toTimeString().slice(0, 5);
const humanNap = (lo, hi) => nap(lo + Math.random() * (hi - lo)); // 책 가져오기: 사람 손 빠르기
function waitTabComplete(tabId, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => { platform.tabs.onUpdated.removeListener(on); resolve(false); }, ms);
    function on(id, change) {
      if (id !== tabId || change.status !== 'complete') return;
      clearTimeout(timer);
      platform.tabs.onUpdated.removeListener(on);
      resolve(true);
    }
    platform.tabs.onUpdated.addListener(on);
  });
}
// 사이트 창이 띄운 알림창 글 (태블릿: platform.siteDialog). "계속 진행" 뒤 새 창에서 뜨는 WP517 을 듣는다
const siteNotices = [];
platform.siteDialog?.onDialog.addListener((text) => { siteNotices.push({ at: Date.now(), text: String(text || '') }); siteNotices.splice(0, siteNotices.length - 10); });
/** "계속 진행" 뒤: 편집 화면이 열리면 true, 마이픽이 WP517 로 거절하면 'doneToday', 아니면 false.
 *  WP517 도 편집 화면 주소로 열린 창에서 뜰 수 있어서, 편집 화면이 보여도 잠깐 더 알림창을 기다린다 */
async function waitClaimResult(ms, since) {
  const said = () => siteNotices.some((n) => n.at >= since && isDoneTodayNotice(n.text));
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (said()) return 'doneToday';
    if ((await platform.tabs.query({})).some((t) => isEditorUrl(t.url))) {
      await nap(3000);
      return said() ? 'doneToday' : true;
    }
    await nap(700);
  }
  return said() ? 'doneToday' : false;
}
function refusedNow(what) {
  const why = `${what}: 마이픽이 "작업 요청 완료한 도서"라며 받아 주지 않았어요`;
  setProgress(`${why}. 이번 찾기는 마치고 다음 정한 시각에 다시 찾을게요.`);
  return why;
}
/** 한 번 보기 → 'retry'(10분 뒤 다시) 또는 이번 찾기가 끝난 이유 */
async function grabOnce() {
  if (running) { paintGrab(`교정 중이라 10분 뒤 다시 볼게요 (${hhmm()})`); return 'retry'; }
  const editors = (await platform.tabs.query({})).filter((x) => isEditorUrl(x.url));
  const t = (await mypickSiteTab()) || editors[0];
  if (!t) { paintGrab(`마이픽 창이 없어요 (${hhmm()}, 10분 뒤 다시)`); return 'retry'; }
  const my = await runInPageNow(t.id, pageMyBooks).catch(() => null);
  // 못 읽으면 이미 받은 책이 있는지 모르니 새 책을 잡지 않음
  if (!my) { paintGrab(`마이페이지를 읽지 못했어요 (${hhmm()}, 10분 뒤 다시)`); return 'retry'; }
  if (!my.loggedIn) { paintGrab(`마이픽에 로그인되어 있지 않아요 (${hhmm()}, 10분 뒤 다시)`); return 'retry'; }
  // 가장 최근 책이 "완료"가 되어야 새 책을 받을 수 있음: 완료요청(검수 대기)·작업중이면 10분마다 다시 확인
  const last = latestBook(my.html);
  if (last?.waiting) {
    paintGrab(`「${last.title}」이 아직 ${last.result}이에요. 완료되면 새 책을 찾을게요 (${hhmm()} 확인, 10분 뒤 다시)`);
    return 'retry';
  }
  if (running || (await grabSess())?.state !== 'active') return 'retry';
  // 이미 완료된 책의 편집 화면이 남아 있으면 목록으로 돌려놓음 (새로 열린 편집 화면과 헷갈리지 않게)
  for (const e of editors) if (e.id !== t.id) await runInPageNow(e.id, pageOpenUrl, [MYPICK_LIST_URL]).catch(() => {});
  const loaded = waitTabComplete(t.id, 20000);
  await runInPageNow(t.id, pageOpenUrl, [MYPICK_LIST_URL]);
  await loaded;
  await humanNap(2000, 4000); // 사람처럼: 목록이 뜨고 잠깐 본 뒤
  if (running) return 'retry';
  const r = await runInPageNow(t.id, pageBookList);
  if (!r?.onList) { paintGrab(`목록 화면을 열지 못했어요 (${hhmm()}, 10분 뒤 다시)`); return 'retry'; }
  if (!r.loggedIn) { paintGrab(`마이픽에 로그인되어 있지 않아요 (${hhmm()}, 10분 뒤 다시)`); return 'retry'; }
  const books = parseMakingList(r.html);
  // 가져올 수 있는 책은 0%짜리까지 모두 상세 창을 열어 제한시간을 본다 (5→4→3시간 순서를 지키려면 아직 5% 미만인 긴 책도 알아야 함).
  // 한 번 읽은 제한시간은 기억해 두고 다시 열지 않는다. 한 권씩 사람 빠르기로 (사용자 2026-12-16)
  const need = books.filter((b) => isOpen(b) && !(b.idx in grab.limits));
  for (let i = 0; i < need.length; i++) {
    if (running || (await grabSess())?.state !== 'active') return 'retry';
    paintGrab(`책 제한시간 보는 중 ${i + 1}/${need.length}`);
    const txt = await runInPageNow(t.id, pageReadBookDetail, [need[i].idx]).catch(() => '');
    const h = parseLimitHours(txt || '');
    if (h != null) grab.limits[need[i].idx] = h;
    else console.warn('책 가져오기: 제한시간을 못 읽음', need[i].idx, need[i].title, String(txt || '').slice(0, 300));
    await humanNap(1000, 3000);
  }
  const now = Date.now();
  const skip = Object.entries(grab.failed).filter(([, at]) => now - at < 10 * 60 * 1000).map(([i]) => i); // 실패한 책은 10분 쉼
  const withH = books.map((b) => ({ ...b, hours: grab.limits[b.idx] ?? null }));
  const { pick, why } = decidePick(withH, { skip });
  if (!pick) { paintGrab(`${why} (${hhmm()} 확인, 10분 뒤 다시)`); return 'retry'; }
  await humanNap(2000, 4000);
  if (running || (await grabSess())?.state !== 'active') return 'retry'; // 그사이 끄거나 직접 교정을 시작함
  const what = explainPick(withH, pick);
  paintGrab(`${what} 참여하는 중…`);
  let c;
  try { c = await runInPageNow(t.id, pageClaimBook, [pick.idx]); } catch { c = { ok: true, step: 'nav' }; } // 쪽이 넘어가면 답이 끊김: 편집 화면으로 확인
  if (!c?.ok && isDoneTodayNotice(c.refused)) return refusedNow(what);
  if (!c?.ok) { grab.failed[pick.idx] = now; paintGrab(`${what}: ${c?.refused ? '마이픽: ' + c.refused : c?.error || '참여하지 못했어요'} (10분 뒤 다시)`); console.warn('책 가져오기 실패', c); return 'retry'; }
  const opened = await waitClaimResult(20000, now);
  if (opened === 'doneToday') return refusedNow(what);
  if (opened) {
    grab.claimed = true; // 오늘 찾기를 마친 뒤 교정하기까지 누름
    setProgress(`${what}을 가져왔어요 (${hhmm()}).`);
    return `${what}을 가져왔어요`;
  }
  grab.failed[pick.idx] = now;
  console.warn('책 가져오기: 편집 화면이 안 열림', c);
  paintGrab(`${what}: 참여를 눌렀는데 편집 화면이 안 열렸어요${c.text ? ` (창 내용: ${c.text.replace(/\s+/g, ' ').slice(0, 80)})` : ''} (10분 뒤 다시)`);
  return 'retry';
}


// ---------- 평일 정해진 시각(기본 19시)에 Silo 켜기 (태블릿만: platform.wake, android WakeAlarm.kt) ----------
// 기기에 하나: local "wakeGrab" = {account: 켠 계정 아이디}. 켜려면 그 계정이 이 기기에 자동로그인으로 저장돼 있어야 함.
// 알람으로 켜지면: 로그인이 풀려 있으면 그 계정으로 자동 로그인 → 그 계정의 책 가져오기를 켬.
const WAKE_KEY = 'wakeGrab';
// 앱을 스스로 켤 수 없는 기기(아이패드 웹 등, platform.wake 없음): Silo 창이 켜져 있으면 평일 정한 시각에 책 찾기를 시작 (사용자 2026-12-16).
// local "webWake" = {on, times}, "webWakeDay" = 마지막에 시작한 시각("2026-12-24 18:00"). 정한 시각부터 1시간 안에만 시작
// (그 뒤에 창을 켜도 찾지 않음: 그냥 앱을 켤 때는 찾지 않는다는 규칙 그대로). 20초마다 시각을 본다 (lib/waketimes.js dueWake).
const webWake = platform.wake ? null : (() => {
  const fns = [];
  const get = async () => ({ on: false, ...((await platform.storage.local.get('webWake')).webWake || {}) });
  const tick = async () => {
    const st = await get();
    if (!st.on) return;
    const tag = dueWake(wakeTimes(st), (await platform.storage.local.get('webWakeDay')).webWakeDay);
    if (!tag) return;
    await platform.storage.local.set({ webWakeDay: tag });
    for (const f of fns.slice()) f();
  };
  setInterval(() => { tick().catch(() => {}); }, 20000);
  return {
    get,
    set: (o) => platform.storage.local.set({ webWake: { on: !!o?.on, times: wakeTimes(o) } }),
    launched: async () => false,
    onWake: { addListener: (f) => fns.push(f) },
  };
})();
const wakeApi = platform.wake || webWake;
let wakeAt = []; // 화면에 보이는 시각들 [{hour, minute}]
const wakeAtText = () => wakeAt.map(timeLabel).join(', ');
/** 시각 고르기 창 (룰렛) → {hour, minute}, 취소면 null */
let wheels = null;
function pickTime(t) {
  const dlg = $('timeDlg');
  const paint = () => { if (wheels) $('timeTitle').textContent = timeLabel({ hour: wheels.h.value, minute: wheels.m.value }); };
  wheels ||= { h: makeWheel($('whHour'), 24, paint), m: makeWheel($('whMin'), 60, paint) };
  dlg.returnValue = '';
  return new Promise((res) => {
    dlg.addEventListener('close', () => res(dlg.returnValue === 'ok' ? { hour: wheels.h.value, minute: wheels.m.value } : null), { once: true });
    dlg.showModal();
    wheels.h.set(t.hour);
    wheels.m.set(t.minute);
    $('whHour').focus({ preventScroll: true });
  });
}
/** 시각 목록을 바꿔 저장 (꺼져 있어도 시각은 기억) */
async function saveWakeTimes(times) {
  const st = await wakeApi.get().catch(() => ({}));
  wakeAt = wakeTimes({ times });
  await wakeApi.set({ on: !!st.on, times: wakeAt });
  if (st.on) msg('advancedMsg', `평일 ${wakeAtText()}에 ${webWake ? '찾도록' : '켜도록'} 바꿨어요.`);
  await paintWake();
}
function paintWakeTimes() {
  const box = $('wakeTimes');
  box.textContent = '';
  wakeAt.forEach((t, i) => {
    const row = document.createElement('div');
    row.className = 'wake-t';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pill sm';
    b.dataset.time = timeText(t);
    b.textContent = timeLabel(t);
    b.setAttribute('aria-label', `${timeLabel(t)} 바꾸기`);
    b.addEventListener('click', async () => {
      const n = await pickTime(t);
      if (n) saveWakeTimes(wakeAt.map((x, j) => (j === i ? n : x)));
    });
    row.append(b);
    if (wakeAt.length > 1) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'wake-del';
      del.setAttribute('aria-label', `${timeLabel(t)} 지우기`);
      del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      del.addEventListener('click', () => saveWakeTimes(wakeAt.filter((_, j) => j !== i)));
      row.append(del);
    }
    box.append(row);
  });
  $('wakeAdd').classList.toggle('hidden', wakeAt.length >= MAX_TIMES);
}
async function paintWake() {
  const w = wakeApi;
  $('wakeRow').classList.toggle('hidden', !w);
  if (!w) return;
  const [st, { [WAKE_KEY]: info }] = await Promise.all([w.get().catch(() => ({})), platform.storage.local.get(WAKE_KEY)]);
  $('wakeGrab').checked = !!st.on;
  wakeAt = wakeTimes(st);
  paintWakeTimes();
  const mine = !info?.account || info.account === me()?.name;
  const at = wakeAtText();
  $('wakeInfo').textContent = `평일 ${at}에 ${webWake ? '책을 찾기 시작해요. Silo 창이 켜져 있어야 해요.' : 'Silo가 켜져서 책을 찾아요.'} 최근 책의 검수가 끝나야 새 책을 받을 수 있어서, 그때까지 10분마다 확인해요.`;
  // 고쳐야 할 것이 있을 때만 화면에 바로 보임
  $('wakeWarn').textContent = !st.on ? ''
    : !mine ? `“${info.account}” 계정으로 켜 두었어요. 끄면 그 설정이 지워져요.`
      : !webWake && st.overlay === false ? '안드로이드 설정 → 애플리케이션 → Silo에서 "다른 앱 위에 표시"를 켜 주세요. 꺼져 있으면 화면이 안 열려요.'
        : !webWake && st.fullScreen === false ? '잠금 화면에서도 열리게 하려면 안드로이드 설정 → 애플리케이션 → Silo에서 전체 화면 알림을 허용해 주세요.' : '';
}
if (wakeApi) {
  $('wakeGrab').addEventListener('change', async () => {
    const on = $('wakeGrab').checked;
    if (on && !webWake && !findSaved(saved, me()?.name)) {
      $('wakeGrab').checked = false;
      msg('advancedMsg', '먼저 설정 → 계정에서 자동로그인을 켜 주세요. 정한 시각에 켜질 때 그 정보로 로그인해요.');
      return;
    }
    await wakeApi.set({ on, times: wakeAt });
    if (on) await platform.storage.local.set({ [WAKE_KEY]: { account: me().name } });
    else { await platform.storage.local.remove(WAKE_KEY); await cancelGrabs(); }
    msg('advancedMsg', on ? (webWake ? `평일 ${wakeAtText()}에 Silo 창이 켜져 있으면 책을 가져올게요.` : `평일 ${wakeAtText()}에 Silo를 켜서 책을 가져올게요.`) : '정한 시각에 켜기를 껐어요.');
    paintWake();
  });
  $('wakeAdd').addEventListener('click', async () => {
    const n = await pickTime(nextTime(wakeAt));
    if (n) saveWakeTimes([...wakeAt, n]);
  });
  const onWake = async () => {
    const { [WAKE_KEY]: info } = await platform.storage.local.get(WAKE_KEY);
    if (!info?.account) return;
    if (!unlocked) {
      await loadSaved();
      const e = findSaved(saved, info.account);
      if (!e) { setProgress(`${webWake ? '정한 시각에 책 찾기' : '자동 켜기'}: 로그인되어 있지 않고 저장한 로그인도 없어 찾지 못했어요.`); return; }
      for (let i = 0; i < 30 && !unlocked && !document.body.classList.contains('auth-open'); i++) await nap(300); // 시작 화면이 끝날 때까지
      if (unlocked) return onWake();
      await quickLogin(e);
    }
    if (!unlocked || me()?.name !== info.account) return;
    await startGrab(); // 알람으로 켜졌을 때만 책을 찾음
  };
  wakeApi.onWake.addListener(() => { wakeApi.launched().catch(() => {}); onWake().catch((e) => console.warn('19시 켜기 처리 실패', e)); });
  // 알람으로 막 켜졌으면 (패널이 뜨기 전에 울림): 시작 처리가 끝난 뒤
  setTimeout(async () => { if (await wakeApi.launched().catch(() => false)) onWake().catch((e) => console.warn('19시 켜기 처리 실패', e)); }, 2500);
}

platform.tabs.onActivated.addListener(() => { if (!running) refreshStatus(); });
platform.tabs.onUpdated.addListener((id, change) => {
  if (change.status !== 'complete') return;
  if (!running) refreshStatus();
});
setInterval(() => { if (!running) refreshStatus(); }, 15000);
setInterval(() => { if (!running) cleanupBooks(); }, 3600 * 1000);

if (PHONE) {
  phone = initPhone({
    running: () => running,
    current: () => current,
    pasted: () => pasted,
    pageDone: () => pageDone,
    issues: allIssues,
    reviewOpen,
    desc: () => reviewDesc,
    showReview,
    openPage: (n) => guard(() => openPageForReview(n))(),
    confirm: guard(confirmChecked),
    leave: guard(async () => { if (current?.reviewing) await keepChecked(false); await leaveChecked(); }),
    submit: guard(submitBook),
  });
}
playSplash($('brand')).catch(() => {});

(async () => {
  updateEmphasis();
  await loadSettings();
  usedBefore = profiles.length > 0; // 이 기기에서 전에 쓰던 흔적 (처음 설치면 패치노트를 띄우지 않음)
  await restoreUnlock();
  await loadSaved();
  fillForms();
  await cleanupBooks();
  if (unlocked) { showTodayCost(); refreshStatus(); maybeShowNotes(); grabSchedule(5000); } else showGate(true);
})();
