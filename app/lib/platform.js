// Silo 플랫폼 창구
//
// 앱(패널 sidepanel.html, 테스트 화면 practice/practice.html)이 플랫폼에 부탁하는 일은 모두 이 창구로만 한다.
// 각 플랫폼이 앱 페이지를 열기 전에 window.siloPlatform 을 아래 모양대로 만들어 둔다.
//   데스크톱(Electron): desktop/preload-shim.js
//   태블릿(안드로이드): (예정)
// 모양은 일부러 크롬 확장 API의 일부와 같게 두었다(옛 확장 코드와 테스트를 그대로 쓰려고). 여기 적힌 것 말고는 쓰지 않는다.
//
// storage.local / storage.session
//   get(keys|null) → {key: value}     set({key: value})     remove(key|[keys])
//   local: 이 기기에 계속 남음. session: 앱을 닫으면 사라짐 (풀린 API 키는 여기에만)
// storage.onChanged.addListener((changes, area) => …)   changes: {key: {newValue, oldValue}}, area: 'local'|'session'
//
// tabs: 마이픽 사이트 화면과 사이트가 연 창(편집 화면 등), 테스트 화면
//   query({}) → [{id, url, title, active, windowId}]     get(id) → tab     getCurrent() → 이 페이지의 tab (테스트 화면)
//   create({url, active}) → tab (테스트 화면 열기)        update(id, {active: true}) → 그 창을 앞으로
//   onUpdated.addListener((id, change, tab) => …)  change.status === 'complete' 이면 쪽이 다 열림
//   onActivated.addListener(({tabId}) => …)
// windows.update(windowId, {focused: true})
// scripting.executeScript({target: {tabId}, world: 'MAIN', func, args}) → [{result}]
//   func 는 바깥 변수를 쓰지 않는 독립 함수(lib/page.js)라서 소스 문자열로 넘겨 실행해도 된다
// vault (없을 수 있음): 이 기기의 안전 저장소에 글 한 덩어리 (이 기기에 저장한 로그인)
//   get() → 글 또는 null     set(글)
//   데스크톱: 윈도 암호화(safeStorage)  태블릿: 안드로이드 Keystore(AES-GCM). 없는 플랫폼에서는 저장 목록을 안 보여 줌
// run (없을 수 있음, 태블릿만): 교정이 도는 동안 앱을 내려도 멈추지 않게
//   keep(true) 교정 시작 → 알림줄 "Silo 교정 중"     keep(false, 끝난 이유, 자동모드였나) 끝 → 앱을 내려 둔 상태면 "끝" 알림
//   (자동 모드가 끝났으면 화면을 보고 있어도 소리·진동 알림)     note(글) → 알림줄 글을 "5/15 교정 중"처럼 바꿈
// wake (없을 수 있음, 태블릿만): 평일 정해진 시각에 앱 켜기 (책 자동 가져오기)
//   get() → {on, hour, minute, overlay, fullScreen}   set({on, hour, minute})   launched() → 알람으로 켜졌는지(한 번만 true)
//   onWake.addListener(f) 앱이 떠 있는 동안 알람이 울리면
// siteDialog (없을 수 있음, 태블릿만): onDialog.addListener(f(글, 주소)) 사이트 창이 알림창(alert)을 띄우면
//   (책 가져오기: "계속 진행" 뒤 새 창의 WP517 "작업 요청 완료한 도서" → 오늘은 그만)
// phone (없을 수 있음, 안드로이드 핸드폰만): 세로 화면. 패널이 화면 전체를 쓰고 마이픽은 패널이 정한 자리에 얹음 (lib/phone.js)
//   on → true     place({show, x, y, w, h}) 마이픽이 보일 자리 (패널의 CSS px)     back() 마이픽 뒤로     reload() 새로고침
//   siteScript(소스) 마이픽 쪽이 그려지기 전에 돌릴 스크립트     install() 새 버전 설치     onUpdate.addListener(f(버전)) 새 버전을 받아 둠
// mypickCheck (없을 수 있음) → true|false: 마이픽 계정 확인(로그아웃·로그인해 보기)을 할지. 없으면 함.
//   테스트에서만 false (가짜 마이픽 화면이 없는 테스트가 가입·로그인할 수 있게)
// runtime.getURL(path) → 앱 안 파일 주소
// runtime.sendMessage(msg) → 응답     runtime.onMessage.addListener((msg, sender, sendResponse) => true|undefined)
//   패널 ↔ 테스트 화면 사이 (테스트 화면은 사이트가 아니라 앱 페이지라 함수 실행을 메시지로 부탁함)

const REQUIRED = [
  'storage.local.get', 'storage.local.set', 'storage.local.remove',
  'storage.session.get', 'storage.session.set', 'storage.session.remove',
  'storage.onChanged.addListener',
  'tabs.query', 'tabs.get', 'tabs.getCurrent', 'tabs.create', 'tabs.update',
  'tabs.onUpdated.addListener', 'tabs.onUpdated.removeListener', 'tabs.onActivated.addListener',
  'windows.update', 'scripting.executeScript',
  'runtime.getURL', 'runtime.sendMessage', 'runtime.onMessage.addListener',
];

/** 브라우저(크롬)에서 테스트로 열 때만: 크롬 확장 API가 곧 창구 (tests/harness.mjs) */
function chromeForTests() {
  const c = globalThis.chrome;
  if (!c?.storage?.local || !c?.tabs) return null;
  // vault: 테스트에서는 storage.local 의 한 칸으로 흉내 (진짜 앱은 기기 암호화 저장소)
  const vault = {
    get: () => c.storage.local.get('__testVault').then((r) => r.__testVault ?? null),
    set: (text) => c.storage.local.set({ __testVault: String(text) }),
  };
  // 마이픽 계정 확인: 테스트가 __testMypickCheck 를 켰을 때만
  const mypickCheck = () => c.storage.local.get('__testMypickCheck').then((r) => !!r.__testMypickCheck);
  // wake: 태블릿의 "평일 19시에 켜기" 흉내. __testWake 에 설정, __testWakeLaunched 가 있으면 알람으로 켜진 것
  const wake = {
    get: () => c.storage.local.get('__testWake').then((r) => ({ on: false, hour: 19, minute: 0, overlay: true, ...(r.__testWake || {}) })),
    set: (o) => c.storage.local.set({ __testWake: { on: !!o?.on, times: o?.times || [] } }),
    launched: async () => { const r = await c.storage.local.get('__testWakeLaunched'); await c.storage.local.remove('__testWakeLaunched'); return !!r.__testWakeLaunched; },
    onWake: { addListener() {} },
  };
  // siteDialog: 테스트가 __testDialog 에 {text} 를 넣으면 사이트 알림창이 뜬 것으로
  const dialogFns = [];
  c.storage.onChanged.addListener((ch, area) => { const v = area === 'local' && ch.__testDialog?.newValue; if (v) for (const f of dialogFns) f(v.text, v.url || ''); });
  const siteDialog = { onDialog: { addListener: (f) => dialogFns.push(f) } };
  return { storage: c.storage, tabs: c.tabs, windows: c.windows, scripting: c.scripting, runtime: c.runtime, vault, mypickCheck, wake, siteDialog };
}

const platform = globalThis.siloPlatform || chromeForTests();
if (!platform) throw new Error('Silo 앱 안에서만 열 수 있어요 (플랫폼 창구 없음).');
const missing = REQUIRED.filter((p) => typeof p.split('.').reduce((o, k) => o?.[k], platform) !== 'function');
if (missing.length) console.error('Silo 플랫폼 창구에 없는 기능:', missing.join(', '));

export default platform;
