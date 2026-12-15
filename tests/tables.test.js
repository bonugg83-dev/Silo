import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTables, tableHtml, splitRow } from '../app/lib/tables.js';
import { buildEditorData, parseVisualBlocks } from '../app/lib/visuals.js';
import { editorHtmlToText } from '../app/lib/convert.js';
import { findOmissions } from '../app/lib/omission.js';

const T = '본문 줄\n[표 4-1] 칸트의 분류\n@@t\n인식능력 | 인식대상 | 의지의 상태\n이성 | 의무 | 자율\n감성 | -- | 타율\nt@@\n의지: 출처 설명\n[표 끝]\n끝 줄';

test('칸 나누기: 앞뒤 공백 정리, 빈 칸은 --', () => {
  assert.deepEqual(splitRow(' 가 나 |  | 다 '), ['가 나', '--', '다']);
});

test('표 찾기: 칸 수가 다르면 짧은 줄 끝을 --로 채움, 칸 구분 없는 줄이 있으면 그리지 않음', () => {
  const [t] = parseTables(T);
  assert.equal(t.ok, true);
  assert.equal(t.uneven, false);
  assert.deepEqual(t.rows[2], ['감성', '--', '타율']);
  const [u] = parseTables('@@t\n가 | 나 | 다\n라 | 마\nt@@');
  assert.equal(u.uneven, true);
  assert.deepEqual(u.rows[1], ['라', '마', '--']);
  assert.equal(parseTables('@@t\n가 나 다\nt@@')[0].ok, false);
  assert.equal(parseTables('@@t\nt@@')[0].ok, false);
  assert.deepEqual(parseTables('@@t\n가 | 나\n(t@@ 없음)'), [], '닫는 t@@가 없으면 표 아님');
});

test('편집기 데이터: 표는 @@t·t@@ 사이 편집기 표로, 다시 읽으면 같은 줄들', () => {
  const d = buildEditorData(T, []);
  assert.equal(d, '본문 줄<br>\n[표 4-1] 칸트의 분류\n'
    + '<p>@@t</p><table border="1" cellpadding="1" cellspacing="1" style="width:500px"><tbody>'
    + '<tr><td>인식능력</td><td>인식대상</td><td>의지의 상태</td></tr><tr><td>이성</td><td>의무</td><td>자율</td></tr><tr><td>감성</td><td>--</td><td>타율</td></tr>'
    + '</tbody></table><p>t@@</p>\n의지: 출처 설명<br>\n[표 끝]<br>\n끝 줄');
  assert.equal(editorHtmlToText(d), T);
});

test('칸 구분이 없는 표(예전 결과)는 글 그대로 넣음', () => {
  const t = '[표]\n@@t\n가 나\nt@@\n[표 끝]';
  assert.equal(buildEditorData(t, []), '[표]<br>\n@@t<br>\n가 나<br>\nt@@<br>\n[표 끝]');
});

test('그림과 표가 한 쪽에 같이 있어도 각각 넣음', () => {
  const t = '[그림] 가\n@@i\n설명\n[그림 끝]\n[표]\n@@t\n1 | 2\nt@@\n[표 끝]';
  assert.equal(parseVisualBlocks(t).length, 1);
  const d = buildEditorData(t, [{ src: '/u/a.png', width: 100 }]);
  assert.match(d, /<figure class="image"><img src="\/u\/a.png"><figcaption>설명<\/figcaption><\/figure><p>\[그림 끝\]<\/p>\n\[표\]\n<p>@@t<\/p><table[^>]*><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table><p>t@@<\/p>\n\[표 끝\]/);
  assert.equal(editorHtmlToText(d), t);
});

test('편집기가 고쳐 저장한 표(칸 안 줄바꿈·&nbsp;·th·문단)도 한 줄씩 읽음', () => {
  const html = '<p>[표]</p><p>@@t</p><table border="1" style="width:500px"><thead><tr><th>2019년<br>목표(%)</th><th><p>값</p></th></tr></thead>'
    + '<tbody><tr><td>유연탄</td><td>&nbsp;</td></tr><tr><td>a|b</td><td>&lt;x&gt;</td></tr></tbody></table><p>t@@</p><p>[표 끝]</p>';
  const text = editorHtmlToText(html);
  assert.equal(text, '[표]\n@@t\n2019년 목표(%) | 값\n유연탄 | \na｜b | <x>\nt@@\n[표 끝]');
  // 다시 넣으면 빈 칸은 --, 칸 속 | 는 칸을 나누지 않음
  assert.deepEqual(parseTables(text)[0].rows, [['2019년 목표(%)', '값'], ['유연탄', '--'], ['a｜b', '<x>']]);
});

test('누락 경보: 표의 칸 구분 | 은 비교에서 뺌', () => {
  assert.deepEqual(findOmissions('인식능력 인식대상 의지의 상태 이성 의무 자율', '@@t\n인식능력 | 인식대상 | 의지의 상태\n이성 | 의무 | 자율\nt@@'), []);
});

test('표 HTML: 칸 글자의 < > & 는 이스케이프', () => {
  assert.equal(tableHtml([['A&B', '<c>']]), '<p>@@t</p><table border="1" cellpadding="1" cellspacing="1" style="width:500px"><tbody><tr><td>A&amp;B</td><td>&lt;c&gt;</td></tr></tbody></table><p>t@@</p>');
});
