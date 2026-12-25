// 앱 아이콘(Si)을 로고 윤곽선(app/brand/logo.js)에서 모두 다시 만든다. 로고 모양을 바꾸면 한 번 돌리고 결과를 커밋한다.
//   node scripts/make-icons.mjs   (Playwright 필요)
// 만드는 것: 확장·창 아이콘(app/icon*.png), 윈도(desktop/build), 테스트 앱(desktop/build/test), 안드로이드 전경, 설치 페이지 탭
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { LOGO } from '../app/brand/logo.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const at = (p) => path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', p);

const BG = '#121212', INK = '#F4F4F2', DOT = '#4F9DFF', TEST = '#FF8A00';
const [S, I] = LOGO.word.split(/(?=M)/); // S, 점 없는 i
const LETTERS = S + I;
const BOX = { x: 53, y: -780, w: 938, h: 790 }; // Si 가 차지하는 자리
const BIG_DOT = 'M721.5 -692a112 112 0 1 0 224 0a112 112 0 1 0 -224 0Z'; // 32px 이하: 점과 줄기 사이가 붙어 보이지 않게 조금 띄움

// "TEST" 를 네모 획으로 (글꼴 없이 안드로이드 벡터에서도 같은 모양). 한 글자 6x9, 사이 2
const rect = (x, y, w, h) => `M${x} ${y}h${w}v${h}h${-w}Z`;
const T = (x) => rect(x, 0, 6, 2) + rect(x + 2, 2, 2, 7);
const E = (x) => rect(x, 0, 2, 9) + rect(x + 2, 0, 4, 2) + rect(x + 2, 3.5, 3, 2) + rect(x + 2, 7, 4, 2);
const Z = (x) => rect(x, 0, 6, 2) + rect(x, 2, 2, 1.5) + rect(x, 3.5, 6, 2) + rect(x + 4, 5.5, 2, 1.5) + rect(x, 7, 6, 2);
const TEST_WORD = T(0) + E(8) + Z(16) + T(24); // 30x9

// size 칸 안에서 Si 를 너비 w, 가운데 (cx, cy) 에 놓는 값
const place = (w, cx, cy) => {
  const k = w / BOX.w;
  return { k, x: cx - (BOX.x + BOX.w / 2) * k, y: cy - (BOX.y + BOX.h / 2) * k };
};

function svg({ w, dot = LOGO.dot, test = false }) {
  const p = test ? place(56, 50, 36) : place(w, 50, 50);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><clipPath id="r"><rect width="100" height="100" rx="22"/></clipPath><g clip-path="url(#r)"><path fill="${BG}" d="M0 0h100v100H0Z"/>`
    + `<g transform="translate(${p.x.toFixed(3)} ${p.y.toFixed(3)}) scale(${p.k.toFixed(6)})"><path fill="${INK}" d="${LETTERS}"/><path fill="${DOT}" d="${dot}"/></g>`
    + (test ? `<path fill="${TEST}" d="M0 68h100v32H0Z"/><path fill="#fff" transform="translate(20 75) scale(2)" d="${TEST_WORD}"/>` : '')
    + '</g></svg>\n';
}

// 안드로이드 적응형 아이콘의 전경: 108x108 중 가운데 지름 66 원 안에 글자가 다 들어와야 어떤 모양으로 잘려도 안전하다
function androidForeground(test) {
  const p = test ? place(37, 54, 48) : place(49, 54, 54);
  const one = (color, d) => `        <path android:fillColor="${color}" android:pathData="${d}" />\n`;
  return '<?xml version="1.0" encoding="utf-8"?>\n<!-- scripts/make-icons.mjs 가 만든 파일 -->\n'
    + '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">\n'
    + `    <group android:translateX="${p.x.toFixed(3)}" android:translateY="${p.y.toFixed(3)}" android:scaleX="${p.k.toFixed(6)}" android:scaleY="${p.k.toFixed(6)}">\n`
    + one(INK, S) + one(INK, I) + one(DOT, LOGO.dot) + '    </group>\n'
    + (test ? `    <path android:fillColor="${TEST}" android:pathData="M0 68h108v40H0Z" />\n    <group android:translateX="39" android:translateY="72">\n${one('#FFFFFF', TEST_WORD)}    </group>\n` : '')
    + '</vector>\n';
}

// PNG 들을 담은 .ico
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, data }, i) => {
    const o = 6 + 16 * i;
    head[o] = head[o + 1] = size % 256; // 256 은 0 으로 적는다
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(data.length, o + 8); head.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.data)]);
}

const browser = await chromium.launch();
const page = await browser.newPage();
async function png(size, test) {
  const small = size <= 32;
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>` + svg({ w: small ? 82 : 70, dot: small ? BIG_DOT : LOGO.dot, test }));
  return { size, data: await page.screenshot({ omitBackground: true }) };
}
const SIZES = [16, 32, 48, 128, 256];
const main = [], test = [];
for (const s of SIZES) { main.push(await png(s, false)); test.push(await png(s, true)); }
await browser.close();

for (const { size, data } of main) if (size <= 128) fs.writeFileSync(at(`app/icon${size}.png`), data);
fs.writeFileSync(at('desktop/build/icon.ico'), ico(main));
fs.writeFileSync(at('desktop/build/test/icon.ico'), ico(test));
fs.writeFileSync(at('desktop/build/test/icon128.png'), test.find((p) => p.size === 128).data);
fs.writeFileSync(at('site/favicon.svg'), svg({ w: 82, dot: BIG_DOT }));
fs.writeFileSync(at('android/app/src/main/res/drawable/ic_silo_foreground.xml'), androidForeground(false));
fs.writeFileSync(at('desktop/build/test/ic_silo_foreground.xml'), androidForeground(true));
