import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startsInsideParen, reopenPrevEnd, pickOcr } from '../app/lib/pagelink.js';

test('첫 줄이 앞쪽 괄호 안에서 이어짐', () => {
  assert.equal(startsInsideParen('전향 장기수로 있다가 역시 2000년 북으로 송환된다)이라는 사람이다. 그는(나이가) 많다.\n둘째 문단'), true);
  assert.equal(startsInsideParen('[각주3: 설명]\n송환된다)이라는 사람이다.'), true);
  assert.equal(startsInsideParen('그는 김선명(1925~2011)이다.'), false);
  assert.equal(startsInsideParen('1) 첫째 항목'), false);
  assert.equal(startsInsideParen('괄호 없는 첫 줄\n둘째 줄에 끝)'), false);
});

test('앞쪽 끝에서 닫아 버린 괄호를 연다', () => {
  const r = reopenPrevEnd('앞 문단.\n먼저 나를 반긴 사람은 남파된 김은환(1930~?), 미');
  assert.equal(r.state, 'fixed');
  assert.equal(r.text, '앞 문단.\n먼저 나를 반긴 사람은 남파된 김은환(1930~?, 미');
  assert.equal(r.from, '(1930~?), 미');
  assert.equal(r.to, '(1930~?, 미');
  assert.equal(reopenPrevEnd('남파된 김은환(1930~?, 미').state, 'open');
  assert.equal(reopenPrevEnd('끝 문장이다.').state, 'unknown');
  // 닫는 괄호 뒤가 길면 (보통 문장) 건드리지 않음
  assert.equal(reopenPrevEnd('김선명(1925~2011)은 한숨 쉬듯 말하고는 뒷말을 잇지 않았다.').state, 'unknown');
});

test('다시 교정할 때는 저장해 둔 OCR 원문을 쓴다', () => {
  assert.deepEqual(pickOcr('사이트 OCR', undefined, undefined), { text: '사이트 OCR', source: 'editor', save: true });
  assert.deepEqual(pickOcr('지난 결과', '사이트 OCR', '지난 결과'), { text: '사이트 OCR', source: 'saved', save: false });
  assert.deepEqual(pickOcr('지난  결과', undefined, '지난 결과'), { text: '', source: 'own', save: false });
  // 지난 결과를 사람이 고친 글은 원문으로 저장하지 않음
  assert.deepEqual(pickOcr('고친 결과', undefined, '지난 결과'), { text: '고친 결과', source: 'editor', save: false });
});
