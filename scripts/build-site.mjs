// GitHub Pages에 올릴 폴더를 만든다: site/ + 아이패드(웹) 판 Silo 패널(app/).
//   node scripts/build-site.mjs [출력 폴더, 기본 _site]
// app/ 은 그대로 복사하고, 패널(sidepanel.html)의 <head> 맨 앞에 웹 판 창구(ipad/panel-bridge.js)를 넣는다.
// 테스트 화면의 예시 쪽(app/practice/samples, 저작권 있는 책 스캔)은 올리지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(root, '_site'));
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'site'), out, { recursive: true });
fs.cpSync(path.join(root, 'app'), path.join(out, 'app'), {
  recursive: true,
  filter: (src) => !/[\\/]practice[\\/]samples([\\/]|$)/.test(src) && !/\.DS_Store$/.test(src),
});
const panel = path.join(out, 'app', 'sidepanel.html');
const html = fs.readFileSync(panel, 'utf8');
if (!/<head>/.test(html)) throw new Error('sidepanel.html 에 <head> 가 없어요');
fs.writeFileSync(panel, html.replace('<head>', '<head>\n  <script src="../ipad/panel-bridge.js"></script>'));
console.log(`사이트 폴더: ${out}`);
