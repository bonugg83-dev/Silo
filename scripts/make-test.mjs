// 저장소를 테스트 앱(Silo Test)으로 바꾼다. CI가 테스트 앱을 만들기 직전에 받아 온 코드에만 돌린다 (바뀐 것은 커밋하지 않음).
//   node scripts/make-test.mjs <빌드 번호>
// 코드는 정식 앱과 똑같고 이름, 아이콘, 앱 ID, 버전(0.5.24-test.168), 업데이트를 받는 곳만 다르다.
// 그래서 한 기기에 둘 다 깔리고, 저장 폴더(%APPDATA%\Silo Test)도 따로다.
// 태블릿은 android/app/build.gradle.kts 가 버전의 "-test."를 보고 이름과 패키지를 바꾼다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => path.join(root, p);
const build = process.argv[2];
if (!/^[1-9]\d*$/.test(build || '')) throw new Error('빌드 번호가 필요해요: node scripts/make-test.mjs 168');

const pkgFile = at('desktop/package.json');
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
if (pkg.version.includes('-')) throw new Error(`이미 테스트 앱으로 바꾼 코드예요: ${pkg.version}`);
const version = `${pkg.version}-test.${build}`;

pkg.name = 'silo-test-desktop'; // 설치 폴더와 업데이트 받는 폴더 이름
pkg.productName = 'Silo Test';
pkg.version = version;
Object.assign(pkg.build, { appId: 'org.silo.desktop.test', productName: 'Silo Test' });
Object.assign(pkg.build.win, { icon: 'build/test/icon.ico', artifactName: 'Silo-Test-Setup-${version}.${ext}' });
pkg.build.nsis.shortcutName = 'Silo Test';
// 늘 같은 자리(silo-test 릴리스)의 latest.yml 을 본다
pkg.build.publish = [{ provider: 'generic', url: 'https://github.com/bonugg83-dev/Silo/releases/download/silo-test/', channel: 'latest' }];
fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n');

const verFile = at('app/lib/version.js');
const src = fs.readFileSync(verFile, 'utf8');
const out = src.replace(/(APP_VERSION = ')[^']+'/, `$1${version}'`);
if (out === src) throw new Error('app/lib/version.js 에서 APP_VERSION 을 찾지 못했어요');
fs.writeFileSync(verFile, out);

fs.copyFileSync(at('desktop/build/test/icon128.png'), at('app/icon128.png'));
fs.copyFileSync(at('desktop/build/test/ic_silo_foreground.xml'), at('android/app/src/main/res/drawable/ic_silo_foreground.xml'));
console.log(version);
