import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseVisualBlocks, buildEditorData, existingFigureSrcs, existingFigures, figureFileKey, sharedFileGroups, overwrittenFigures, boxToFraction, box2dToFraction,
} from '../app/lib/visuals.js';
import { applyFixes } from '../app/lib/fixes.js';
import { editorHtmlToText } from '../app/lib/convert.js';

test('시각자료 블록: 제목 위치가 달라도 찾고, @@i 없는 블록(도표 글자만)은 건너뜀', () => {
  const t = '본문\n[그림] 제목 A\n@@i\n설명\n[그림 끝]\n[표 1]\n가|나\n[표 끝]\n[사진 2-4]\n@@i\n[사진 끝]\n[지도 서울 지도(Seoul)]\n@@i\n[지도 끝]\n[도표]\n글자만\n[도표 끝]';
  const b = parseVisualBlocks(t);
  assert.deepEqual(b.map((x) => x.kind), ['그림', '사진', '지도']);
  assert.equal(b[0].headLine, '[그림] 제목 A');
  assert.deepEqual(b[0].captionLines, ['설명']);
  assert.deepEqual(b[1].captionLines, []);
});

test('편집기 데이터: 그림이 준비된 블록만 figure로, 나머지는 줄마다 <br>', () => {
  const t = '첫 줄 <A&B>\n[그림] 제목\n@@i\n설명1\n설명2\n[그림 끝]\n[사진]\n@@i\n[사진 끝]\n끝 줄';
  const d = buildEditorData(t, [{ src: '/upload/a.png', width: 300 }, null]);
  assert.equal(d, '첫 줄 &lt;A&amp;B&gt;\n<p>[그림] 제목</p><p>@@i</p><figure class="image"><img src="/upload/a.png"><figcaption>설명1<br>설명2</figcaption></figure><p>[그림 끝]</p>\n[사진]<br>\n@@i<br>\n[사진 끝]<br>\n끝 줄');
  assert.deepEqual(existingFigureSrcs(d), ['/upload/a.png']);
  // 다시 읽으면 같은 줄들로 돌아옴
  assert.equal(editorHtmlToText(d), t.replace('<A&B>', '<A&B>'));
});

test('같은 파일 그림: 사이트 안 주소는 앞부분이 달라도 같은 파일, ?뒤가 다르면 다른 파일, data: 주소는 파일 아님', () => {
  assert.equal(figureFileKey('/upload/crop/a.png'), figureFileKey('https://www.mypickebook.org/upload/crop/a.png'));
  assert.equal(figureFileKey('/upload/x.php?f=1&amp;t=2'), 'https://www.mypickebook.org/upload/x.php?f=1&t=2');
  assert.notEqual(figureFileKey('/upload/x.php?f=1'), figureFileKey('/upload/x.php?f=2'));
  assert.equal(figureFileKey('data:image/png;base64,AAAA'), '');
  assert.equal(figureFileKey(''), '');
  assert.deepEqual(sharedFileGroups([{ src: '/u/1.png' }, null, { src: '/u/2.png' }, { src: 'https://www.mypickebook.org/u/1.png' }, { src: '' }]), [[0, 3]]);
  // 테스트 화면: 잘린 그림이 곧 주소라 같아도 덮어쓴 게 아님
  assert.deepEqual(sharedFileGroups([{ src: 'data:image/png;base64,AA' }, { src: 'data:image/png;base64,AA' }]), []);
});

test('한 쪽 두 그림이 같은 파일(예전 버전: 뒤 그림이 앞 그림 파일을 덮어씀): 마지막 것 말고는 틀린 사진', () => {
  const html = '<p>[그림] 가</p><p>@@i</p><figure class="image"><img src="/upload/crop/23584_45_103512.png"><figcaption>가 설명</figcaption></figure><p>[그림 끝]</p>\n'
    + '<p>[사진] 나</p><p>@@i</p><figure class="image"><img src="/upload/crop/23584_45_103512.png"><figcaption>나 설명</figcaption></figure><p>[사진 끝]</p>\n'
    + '<p>[그림] 다</p><p>@@i</p><figure class="image"><img src="/upload/crop/23584_45_103520.png"></figure><p>[그림 끝]</p>';
  assert.deepEqual(overwrittenFigures(existingFigures(html)), [0]);
  assert.deepEqual(overwrittenFigures([{ src: '/a.png' }, { src: '/a.png' }, { src: '/a.png' }, { src: '/b.png' }]), [0, 1]);
  assert.deepEqual(overwrittenFigures([{ src: '/a.png' }, { src: '/b.png' }]), [], '다른 파일이면 그대로');
});

test('2차 검증 수정: 한 곳에만 있는 구절만 고침', () => {
  const r = applyFixes('가나다 라마 가나', [
    { find: '라마', replace: '라마바', reason: '' },
    { find: '가나', replace: 'X', reason: '' },
    { find: '없음', replace: 'Y', reason: '' },
    { find: '$&', replace: 'Z', reason: '' },
  ]);
  assert.equal(r.text, '가나다 라마바 가나');
  assert.equal(r.applied.length, 1);
  assert.deepEqual(r.failed.map((f) => f.why), ['같은 구절이 2곳에 있음', '고칠 구절을 찾지 못함', '고칠 구절을 찾지 못함']);
});

test('그림 영역: 픽셀·0~1 비율·0~1000 비율을 모두 0~1 비율로, 못 쓰는 영역은 null', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
  const px = boxToFraction({ x: 200, y: 300, width: 800, height: 1000 }, 1400, 2000);
  near(px.x, 200 / 1400); near(px.y, 0.15); near(px.w, 800 / 1400); near(px.h, 0.5);
  const fr = boxToFraction({ x: 0.15, y: 0.1, width: 0.5, height: 0.45 }, 1400, 2000);
  near(fr.x, 0.15); near(fr.y, 0.1); near(fr.w, 0.5); near(fr.h, 0.45);
  // 작은 이미지에서 1000을 넘지 않는 좌표인데 이미지 밖으로 나가면 0~1000 비율로 본다
  const k = boxToFraction({ x: 150, y: 100, width: 500, height: 450 }, 600, 800);
  near(k.x, 0.15); near(k.w, 0.5); near(k.h, 0.45);
  assert.equal(boxToFraction(null, 1400, 2000), null);
  assert.equal(boxToFraction({ x: 0, y: 0, width: 0, height: 0 }, 1400, 2000), null);
  assert.equal(boxToFraction({ x: 'a', y: 0, width: 10, height: 10 }, 1400, 2000), null);
  assert.equal(boxToFraction({ x: 10, y: 10, width: 5, height: 5 }, 1400, 2000), null); // 1%도 안 되는 영역
});

test('Gemini 그림 영역(0~1000 눈금): 1000px보다 큰 쪽에서도 사진 전체 (예전: 픽셀로 읽어 반토막)', () => {
  // 1229×2000으로 보낸 쪽의 사진: 가로 20~84%, 세로 9~64%
  const f = box2dToFraction([93, 200, 639, 835], 1229, 2000);
  assert.deepEqual(Object.values(f).map((n) => Math.round(n * 1000)), [200, 93, 635, 546]);
  // 1000을 넘으면 픽셀로 답한 것
  const p = box2dToFraction([186, 246, 1278, 1026], 1229, 2000);
  assert.deepEqual(Object.values(p).map((n) => Math.round(n * 100)), [20, 9, 63, 55]);
  assert.equal(box2dToFraction([1, 2, 3], 1229, 2000), null);
  assert.equal(box2dToFraction([600, 200, 100, 800], 1229, 2000), null);
});
