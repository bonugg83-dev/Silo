// 앱 버전: 설정 화면 맨 아래에 작게 보여 준다.
// desktop/package.json의 version(설치 파일·태블릿 APK 버전)과 같아야 한다 (tests/version.test.js가 확인).
export const APP_VERSION = '0.5.24';
/** 테스트 앱(0.5.24-test.168)이면 앞의 버전(0.5.24)만: 패치노트는 버전마다 한 번만 띄운다 */
export const BASE_VERSION = APP_VERSION.split('-')[0];
