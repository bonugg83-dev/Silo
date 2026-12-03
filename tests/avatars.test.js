import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPhoto, needsDefaultAvatar, pickDefaultAvatar, DEFAULT_AVATARS, PHOTO_MAX_CHARS } from '../app/lib/avatars.js';

test('사진은 작은 이미지 data URL만', () => {
  assert.ok(isPhoto('data:image/jpeg;base64,AAAA'));
  assert.ok(!isPhoto('https://evil.example/x.png'), '바깥 주소는 안 씀');
  assert.ok(!isPhoto('data:image/jpeg;base64,' + 'A'.repeat(PHOTO_MAX_CHARS)), '너무 크면 안 씀');
  assert.ok(!isPhoto(''));
});

test('기본 그림이 없으면 고르지 않음 (이름 첫 글자)', () => {
  if (DEFAULT_AVATARS.length) return;
  assert.equal(pickDefaultAvatar(), '');
  assert.equal(needsDefaultAvatar({ name: 'kim' }), false);
});
