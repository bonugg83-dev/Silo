# Silo 데스크톱 앱

모든 플랫폼이 같이 쓰는 앱 코드(`../app`)를 Electron 창 안에서 돌리는 윈도·맥 앱입니다.
앱 코드는 플랫폼 창구(`app/lib/platform.js`)로만 플랫폼에 부탁하고, 이 데스크톱 앱이 그 창구를 만들어 줍니다.

## 화면 (시안 A "나란히")

- **위쪽 막대**: Silo 로고, 뒤로·앞으로·새로고침, 지금 위치(“마이픽 · 전자도서 제작 › 편집 화면 151쪽”), 패치노트(0.5.8, 예전 테스트 버튼 자리), 패널 접기
- **왼쪽**: 마이픽 사이트. 로그인이 앱에 저장되어 다음에 켜도 유지됩니다.
- **오른쪽**: Silo 패널(`app/sidepanel.html`). 가운데 막대를 끌어 폭을 바꿀 수 있고(360~900px), 폭은 기억됩니다.
- **편집하기와 사이트 팝업**: 사이트가 여는 창(편집 화면, 검수 확인, 기록 확인 등)은 따로 뜨지 않고 앱 안 왼쪽 칸에 겹쳐 열립니다. 위쪽 창 목록 줄(마이픽 / 편집 화면 151쪽 / 기록 …)에서 창을 골라 보고, —로 내리고(마이픽 화면 보기), ×로 닫습니다. 사이트가 스스로 창을 닫으면 목록에서도 빠집니다. 같은 로그인으로 열리며, 빈 창을 먼저 열고 주소를 넣거나 폼을 보내는 방식도 됩니다. 패널은 편집 화면 창을 알아서 찾고, 위쪽 막대에 “편집 화면 연결됨 · 151쪽”이 보입니다.
- **Claude 호출**: 앱 화면(silo://)에서 Claude API를 바로 부르면 컴퓨터에 따라 "Failed to fetch"로 막힐 수 있습니다. 그래서 패널의 Claude API 호출은 앱 본체가 대신 보냅니다(`preload-shim.js`의 fetch, `main.js`의 `api:fetch`). 연결이 안 되면 진짜 이유(net::ERR_…)를 오류 글에 붙입니다.
- **문제 찾기**: 위쪽 막대의 ? 버튼은 앱이 아는 창과 주소, 최근 연결 오류를 클립보드에 복사합니다. 사이트 창에서 F12를 누르면 개발자 도구가 열립니다.
- **검수**: 패널에서 검수를 열면 패널이 창 전체로 넓어지고(시안 C), 돌아가기를 누르면 원래 배치로 돌아옵니다.
- **시작 모션**: 앱을 켜면 다른 것보다 먼저 창이 검정으로 뜨고(사이트·패널은 준비될 때까지 감춤), 화면이 보인 뒤 앱의 시작 모션이 창 전체에서 검정 바탕으로 재생됩니다(누르면 건너뜀, 켤 때마다). 끝나면 Silo가 왼쪽 위에 자리 잡습니다. 모션은 화면이 보인 뒤에 창 크기를 읽으므로 로고 크기·도착 자리가 틀어지지 않습니다.
- **로그인**: 앱의 로그인·회원가입 화면이 떠 있는 동안(`body.auth-open`) 패널이 창 전체가 되고 사이트와 위쪽 막대는 숨겨집니다. 로그인해야 사이트가 보입니다.
- **사람마다 마이픽 로그인 따로**: 앱이 `storage.local`의 `activeProfileId`에 지금 로그인한 사람을 적으면, 사이트 쿠키도 그 사람 것으로 바뀝니다(`persist:mypick-<id>`). 앞사람이 열어 둔 편집 화면 창은 닫습니다.

## 구조

| 파일 | 하는 일 |
|---|---|
| `main.js` | 창 배치, 사이트 화면·팝업 관리, 플랫폼 창구 기능의 실제 처리 |
| `preload-shim.js` | 패널·테스트 화면에만 들어가 플랫폼 창구 `window.siloPlatform`을 만듦 (사이트 페이지에는 안 들어감) |
| `preload-ui.js`, `ui/` | 위쪽 막대, 가운데 막대 |
| `test/` | 가짜 마이픽 화면(`../tests/fixtures`)과 가짜 Claude 응답으로 하는 전체 흐름 테스트(`e2e.mjs`), 회원가입·로그인·사람마다 마이픽 로그인 테스트(`e2e-accounts.mjs`) |

| 플랫폼 창구 (`app/lib/platform.js`) | 데스크톱에서 |
|---|---|
| `scripting.executeScript({world:'MAIN', func, args})` | `webContents.executeJavaScript('(func)(...args)')` |
| `storage.local` | 앱 데이터 폴더의 `storage.json` |
| `storage.session` | 메모리 (앱을 닫으면 사라짐) |
| `storage.onChanged` | 같은 모양으로 알림 (`local`/`session`) |
| `tabs.*`, `windows.update` | 사이트 화면, 사이트가 연 창, 테스트 화면 창 |
| `runtime.sendMessage/onMessage` | 패널 ↔ 테스트 화면 |
| `runtime.getURL(…)` | `silo://ext/…` |

사이트로 보내는 브라우저 정보(UA)에서는 `Electron` 표시를 빼서 평범한 크롬처럼 보입니다. 최종 제출(`saveGo('complete')`)은 부르지 않습니다.

앱이 창구에 새 기능을 더하면 `app/lib/platform.js`의 목록과 `preload-shim.js`·`main.js`에 같이 추가해야 합니다.

## 개발

```
cd desktop
npm install
npm start               # 저장소의 ../app 을 불러 실행
npm test                # 전체 흐름 + 계정 + 팝업 + 자동 업데이트 + 테스트 묶음 가져오기 (Playwright 필요, 리눅스 서버에서는 xvfb-run -a npm test)
npm run dist:win        # dist/Silo-Setup-<버전>.exe (설치 파일, 배포는 안 함). 앱 폴더는 resources/silo-app 으로 들어감
```

## 설치와 자동 업데이트 (윈도)

- **처음 한 번**: [Releases](https://github.com/bonugg83-dev/Silo/releases/latest)에서 `Silo-Setup-<버전>.exe`를 받아 실행합니다. 관리자 권한 없이 내 계정에 설치되고(`%LOCALAPPDATA%\Programs\Silo`), 시작 메뉴·바탕화면에 아이콘이 생깁니다. 예전 zip판에서 쓰던 계정·설정·마이픽 로그인은 그대로 이어집니다(`%APPDATA%\Silo`). zip판 폴더는 지워도 됩니다.
- **그다음부터**: 앱을 켜면 8초 뒤, 그리고 켜 둔 동안 4시간마다 Releases에 새 버전이 있는지 확인하고 뒤에서 받아 둡니다. 다 받으면 위쪽 막대에 **새 버전 x.y.z · 다시 시작** 버튼이 뜹니다. 누르면 조용히 설치하고 다시 켭니다. 누르지 않아도 앱을 닫을 때 설치되어 다음에 켜면 새 버전입니다. 교정이 도는 중에는 눌러도 다시 시작하지 않습니다.
- zip을 풀어 쓰는 앱과 개발 중(`npm start`)에는 업데이트를 확인하지 않습니다.

### 테스트 앱과 정식 앱

코드는 하나이고 앱은 두 가지로 나갑니다. 한 기기에 둘 다 깔 수 있고 저장 폴더도 따로입니다(`%APPDATA%\Silo Test`).

| | Silo Test | Silo (정식) |
|---|---|---|
| 언제 나가나 | 기본 브랜치에 머지할 때마다 | `desktop/release.json`을 맞췄을 때만 |
| 받는 곳 | [silo-test 릴리스](https://github.com/bonugg83-dev/Silo/releases/tag/silo-test) (소개 웹페이지에는 올리지 않음) | [최신 릴리스](https://github.com/bonugg83-dev/Silo/releases/latest), 소개 웹페이지 |
| 버전 | `0.5.24-test.168` (끝은 빌드 번호) | `0.5.24` |

- 테스트 앱은 `scripts/make-test.mjs`가 CI에서 이름, 아이콘, 앱 ID, 업데이트 주소를 바꿔 만듭니다.
- 계정 서버(Firebase)와 마이픽 사이트는 두 앱이 같이 씁니다. 테스트 앱에서 저장·제출한 것도 진짜로 저장됩니다.
- 아이패드(웹) 판은 테스트 판이 없고, 늘 최신 정식 릴리스의 코드로 올라갑니다.

### 정식으로 내보내기

1. 고칠 때마다 `desktop/package.json`(과 lock, `app/lib/version.js`)의 버전과 패치노트를 올리는 것은 전과 같습니다. **이것만으로는 사용자에게 나가지 않습니다.**
2. 정식으로 내보내기로 했을 때만 `desktop/release.json`의 `version`을 `desktop/package.json`과 같게 고쳐 머지합니다. 그때까지 쌓인 수정이 한 번에 나갑니다.
3. GitHub Actions(`.github/workflows/desktop.yml`)가 설치 파일과 APK를 Releases에 `v<버전>`으로 올리고, 설치한 앱들이 받아 갑니다.

다른 브랜치에서는 테스트 앱만 만들어 Actions 결과물(Silo-Test-Windows, Silo-Test-Android)로 남기고 배포하지 않습니다.

서명하지 않은 빌드라 처음 실행할 때 윈도가 “Windows의 PC 보호” 경고를 띄웁니다. **추가 정보 → 실행**을 누르면 열립니다.

## 아직 남은 것

- 실제 마이픽 사이트에서 로그인·편집하기 팝업 확인 (가짜 화면으로만 시험함)
- 코드 서명 (없으면 처음 설치할 때 윈도 경고), 맥 자동 업데이트 (애플 서명이 있어야 함)
- 안드로이드 태블릿 앱 (같은 구조로 WebView에 올리기)
