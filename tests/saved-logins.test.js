import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSaved, findSaved, upsertSaved, removeSaved, touchSaved } from '../app/lib/saved-logins.js';

test('깨진 글이나 빈 저장소는 빈 목록', () => {
  assert.deepEqual(parseSaved(null), []);
  assert.deepEqual(parseSaved('{oops'), []);
  assert.deepEqual(parseSaved('{"a":1}'), []);
  assert.deepEqual(parseSaved('[{"id":"","pw":"x"},{"id":"kim"}]'), []);
});

test('마이픽 자동 로그인은 아이디·비밀번호가 다 있을 때만', () => {
  const [a, b] = parseSaved(JSON.stringify([
    { id: 'kim', pw: '1', mypick: { auto: true, id: 'mk', pw: 'mp' } },
    { id: 'lee', pw: '2', mypick: { auto: true, id: 'ml' } },
  ]));
  assert.equal(a.mypick.auto, true);
  assert.equal(b.mypick.auto, false);
});

test('저장·바꾸기·지우기·맨 위로 (아이디 대소문자 상관없음)', () => {
  let l = upsertSaved([], { id: 'kim', pw: '1', mypick: { auto: false, id: '', pw: '' } });
  l = upsertSaved(l, { id: 'lee', pw: '2', mypick: { auto: false, id: '', pw: '' } });
  assert.deepEqual(l.map((x) => x.id), ['lee', 'kim']);
  l = upsertSaved(l, { id: 'KIM', pw: '3', mypick: { auto: false, id: '', pw: '' } });
  assert.equal(l.length, 2);
  assert.equal(findSaved(l, 'kim').pw, '3');
  l = touchSaved(l, 'lee');
  assert.equal(l[0].id, 'lee');
  l = removeSaved(l, 'Lee');
  assert.deepEqual(l.map((x) => x.id), ['KIM']);
  assert.equal(findSaved(l, 'nobody'), null);
});
