// 테스트 화면(practice/practice.html) 주소. 여는 버튼은 테스트 앱(Silo Test)에만 있다.
import { APP_VERSION } from './version.js';

export const TEST_APP = /-test\./.test(APP_VERSION);
/** 편집 화면을 흉내 낸 쪽인지: 예시를 고르는 첫 화면(?start=1)은 아님 */
export const isPracticeUrl = (u) => /\/practice\/practice\.html\?.*\bbook_page=/.test(String(u || '')) && !/^https?:\/\/(www\.)?mypickebook\.org/.test(u);
