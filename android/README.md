# Silo 태블릿 앱 (안드로이드)

모든 플랫폼이 같이 쓰는 앱 코드(`../app`)를 안드로이드 웹뷰 안에서 돌리는 태블릿 앱입니다. 데스크톱 앱과 같은 버전 번호(`desktop/package.json`의 version)를 쓰고, 같은 릴리스에 `Silo-<버전>.apk`로 올라갑니다.

## 화면

- **가로 고정**. 위쪽 줄: 뒤로, 새로고침, 열린 창 목록(마이픽 / 편집 화면 151쪽 ×), 패치노트(0.5.8, 예전 테스트 버튼 자리), 패널 접기·펴기.
- **알림** (0.5.8): 앱을 내려 둔 채 교정하면 알림줄에 "Silo 5/15 교정 중"처럼 몇 쪽째인지 보이고, 자동 모드가 끝나면(화면을 보고 있어도) 소리·진동 알림이 한 번 울립니다(알림 채널 '교정 끝 알림', 태블릿의 소리·진동 설정을 따름).
- **테스트 화면**: 0.5.8에서 위쪽 줄의 **테스트** 버튼을 없애 앱 화면에서는 열지 않습니다(개발용 테스트에서만). 테스트 묶음 파일(.json)은 태블릿에 받아 둔 뒤 **테스트 쪽 가져오기**에서 고릅니다.
- **왼쪽**: 마이픽 사이트(PC 크롬처럼 접속). 사이트가 여는 창(편집 화면 등)은 따로 뜨지 않고 왼쪽 칸에 겹쳐 열립니다.
- **오른쪽**: Silo 패널(`app/sidepanel.html`). 화면 폭의 약 34%(360~520dp).
- 로그인 화면과 시작 모션 동안은 패널이 화면 전체입니다. 켤 때부터 바탕은 검정입니다.
- 안드로이드 15의 화면 끝까지 그리기(edge-to-edge)에 맞춰, 시간·배터리 표시줄과 아래 제스처 막대, 화면 키보드 자리만큼 앱 화면을 안쪽으로 비웁니다.
- **핸드폰** (0.5.24, 짧은 쪽 600dp 미만): 가로 고정은 같고, 시간·배터리 표시줄과 제스처 막대를 숨기고(가장자리를 쓸면 잠깐 나옴) 카메라 자리까지 그립니다. 위쪽 줄은 48 → 36dp, 패널은 화면 폭의 약 39%(300~340dp). 구멍이 패널 쪽(오른쪽)에 오면 그만큼만 비웁니다. 접는 폰은 펴면 태블릿 배치로 바뀝니다(`MainActivity.kt`의 `phone`, `fitPhone`). 패널 안 여백과 버튼은 `app/sidepanel.css` 맨 아래의 `max-device-height: 500px` 묶음.
- 손가락으로 쓰는 화면에서는 버튼·입력칸이 조금 커집니다(`app/sidepanel.css`의 `pointer: coarse`). 화면 키보드가 올라오면 화면이 줄어 입력칸이 가려지지 않습니다.
- 다른 사람이 이 태블릿에서 자기 Silo 계정으로 로그인하면, 앞사람의 마이픽 로그인(쿠키)을 지우고 마이픽 첫 화면을 다시 엽니다. 책 진행 기록은 Silo 계정마다 따로 저장됩니다.

## 구조

| 파일 | 하는 일 |
|---|---|
| `app/src/main/java/org/silo/tablet/MainActivity.kt` | 화면 배치, 사이트·팝업 웹뷰, 패널 웹뷰, 플랫폼 창구의 실제 처리 |
| `app/src/main/java/org/silo/tablet/Store.kt` | 창구 `storage.local`(앱 데이터 폴더의 `storage.json`) / `storage.session`(메모리) |
| `app/src/main/java/org/silo/tablet/Vault.kt` | 창구 `vault`: 이 기기에 저장한 로그인을 안드로이드 Keystore 키(AES-GCM)로 잠가 `vault.bin`에 둠. 다른 기기·백업에서는 풀리지 않음 |
| `app/src/main/res/raw/silo_platform.js` | 앱 페이지(패널, 테스트 화면)가 시작되기 전에 넣는 `window.siloPlatform` (모양은 `app/lib/platform.js`). 패널 ↔ 테스트 화면 메시지도 이 다리로 |

- 앱 코드는 APK의 assets로 들어가 `https://appassets.androidplatform.net/assets/`에서 열립니다(테스트 예시 쪽 이미지는 뺌).
- 편집 화면에서 함수 실행(`scripting.executeScript`): 창구가 함수 결과를 그 페이지에 적어 두게 하고 0.1초마다 읽습니다(안드로이드 웹뷰는 Promise를 기다려 주지 않음). 안드로이드 쪽은 스크립트를 한 번 실행해 값을 돌려주는 일(`site.eval`)만 합니다.
  - 2026년 웹뷰부터는 쪽마다 페이지 틀을 새로 만들어(RenderDocument), 쪽이 넘어가는 순간에 보낸 실행의 답(콜백)이 말없이 버려집니다. 그래서 2초 안에 답이 없으면 잃어버린 것으로 보고 다시 읽습니다(결과는 페이지에 남아 있어 함수는 다시 돌지 않음. 페이지가 바쁜 것이면 4·8·16·32초로 늘려 기다림). 기다린다는 표시가 페이지에서 사라졌으면 쪽이 넘어간 것으로 보고 곧바로 알리고, 3분이 지나면 오류로 끝냅니다.
  - 0.4.11까지는 답을 한 번 잃으면 끝없이 기다려서, 자동 모드가 쪽을 넘길 때 가끔 "편집기에 넣는 중"에서 멈췄습니다(멈추기도 안 돼 앱을 껐다 켜야 했음). 앱 쪽(`app/sidepanel.js`)도 읽기·넣기·저장·쪽 이동은 15~30초 안에 답이 없으면 오류로 끝냅니다.
- **마이픽 인증서** (0.5.23): 마이픽 인증서의 루트(Sectigo Public Server Authentication Root R46)는 안드로이드 15부터 시스템에 들어 있습니다. 크롬은 자기 목록을 따로 쓰지만 웹뷰는 시스템 목록을 써서, 그 전 버전 태블릿에서는 마이픽이 흰 화면이었습니다. `res/xml/network_security.xml`이 마이픽 주소에서만 이 루트(`res/raw/sectigo_root_r46.pem`)를 함께 믿게 합니다. 인증서 문제로 연결이 막히면 흰 화면 대신 안내를 띄웁니다(`MainActivity.kt`의 `updateSiteNotice`). 마이픽이 다른 인증 기관으로 바꾸면 다시 볼 곳입니다.
- 사이트 페이지에는 다리(`SiloNative`)도 창구도 들어가지 않습니다.

## 앱을 내려도 교정 계속 (0.5.3부터)

교정하기를 누르면 알림줄에 "Silo 교정 중"이 뜨고(RunService.kt, 포그라운드 서비스 + 화면이 꺼져도 CPU 깨워 두기),
앱을 내려 유튜브를 보거나 화면이 꺼져도 교정이 계속 돈다. 웹뷰는 가려져도 "보이는 중"으로 두어(SiloWebView.kt)
크롬이 안 보이는 페이지의 타이머를 늦추지 않게 한다. 교정이 끝나거나 멈추면 알림이 사라지고, 앱을 내려 둔
상태였으면 "Silo 교정이 끝났어요" 알림을 한 번 띄운다. 안드로이드 13부터는 처음 교정할 때 알림 허락을 묻는다
(거절해도 교정은 계속 돎, 알림만 안 보임).

## 자동 업데이트 (0.4.2부터)

- 테스트 앱(Silo Test, `org.silo.tablet.test`)은 정식 앱과 따로 깔리고, 아래와 같은 방식으로 [silo-test 릴리스](https://github.com/bonugg83-dev/Silo/releases/tag/silo-test)의 `Silo-Test-<버전>.apk`를 받습니다. 두 앱을 내보내는 방법은 [`desktop/README.md`](../desktop/README.md)를 보세요.
- 켜고 10초 뒤, 그리고 켜 둔 동안 4시간마다 [Releases](https://github.com/bonugg83-dev/Silo/releases/latest)의 최신 버전을 확인하고, 새 버전의 `Silo-<버전>.apk`를 뒤에서 받아 둡니다(`Updater.kt`).
- 다 받으면 위쪽 줄에 파란 테두리의 **새 버전 x · 설치** 버튼이 뜹니다. 누르면 안드로이드 설치 화면이 뜨고 **설치**를 한 번 누르면 됩니다. 같은 서명 키라 덮어 설치되고 계정·기록은 남습니다.
- 처음 한 번은 "Silo에서 앱 설치 허용"을 켜야 합니다(누르면 그 설정 화면으로 데려감).
- 교정이 도는 중에는 눌러도 설치하지 않습니다. 업데이트 뒤 처음 켜면 "새 버전 x로 업데이트했어요"가 잠깐 뜹니다.
- 0.4.1 이하에는 이 기능이 없어서 0.4.2는 한 번 직접 받아 설치해야 합니다.

## 설치 (처음 한 번)

1. 태블릿에서 [Releases](https://github.com/bonugg83-dev/Silo/releases/latest)를 열고 `Silo-<버전>.apk`를 받습니다.
2. 받은 파일을 누르면 "출처를 알 수 없는 앱" 허용을 묻습니다. 브라우저(또는 내 파일)에 허용하고 설치합니다.

## 개발

```
cd android
echo "sdk.dir=/경로/android-sdk" > local.properties
./gradlew assembleDebug      # app/build/outputs/apk/debug/app-debug.apk (시험용 키)
./gradlew assembleRelease    # SILO_KEYSTORE_FILE·SILO_KEYSTORE_PASSWORD·SILO_KEY_ALIAS·SILO_KEY_PASSWORD 가 있으면 그 키로 서명
```

서명 키는 저장소에 두지 않습니다. GitHub Actions는 저장소 Secrets(`SILO_KEYSTORE_B64` 등)로 서명하고, 비밀 값이 없으면 시험용 키로 만들어 Releases에는 올리지 않습니다. **키를 잃으면 이후 업데이트를 덮어 설치할 수 없으니 따로 보관하세요.**

창구 다리(`silo_platform.js`)는 `npm test`의 `tests/android-platform.test.js`가 가짜 안드로이드 쪽으로 시험합니다. `npm run e2e`의 `tests/e2e-tablet.mjs`는 진짜 패널을 이 창구로 열고(안드로이드 쪽은 흉내), 쪽이 넘어갈 때 답을 잃는 웹뷰에서 자동 모드가 끝까지 가는지 봅니다.
