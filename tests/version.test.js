// 설정 화면에 보이는 앱 버전이 설치 파일 버전과 같은지
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_VERSION } from '../app/lib/version.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('앱 버전 = desktop/package.json 버전 (설치 파일·태블릿 APK)', () => {
  const pkg = JSON.parse(read('desktop/package.json'));
  const lock = JSON.parse(read('desktop/package-lock.json'));
  assert.equal(APP_VERSION, pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
});

test('설정 창 왼쪽 목록 아래에 버전 칸', () => {
  const html = read('app/sidepanel.html');
  const at = html.indexOf('id="appVersion"');
  assert.ok(at > html.indexOf('class="set-nav"'), '설정 목록 안');
  assert.ok(at < html.indexOf('id="setBody"'), '목록 맨 아래 (내용보다 앞)');
  assert.match(read('app/sidepanel.js'), /\$\('appVersion'\)\.textContent = `Silo \$\{APP_VERSION\}`/);
});
