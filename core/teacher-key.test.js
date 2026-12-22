// core/teacher-key.js: 교사용 링크 열쇠 만들기·모양·검사·링크·화면의 열쇠 고르기 (docs/spec-board-pairing.md 9장)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTeacherKey, isTeacherKeyShape, verifyTeacherKey, buildTeacherLink, isWebAppUrl, resolvePageKey, toBase64Url, isBadKeyResult, TEACHER_KEY_LENGTH } from './teacher-key.js';

const UA = '3f2a9c1e-7b4d-4e8a-9c0b-1d2e3f405162';
const UB = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const KEY = makeTeacherKey(UA, UB);
const OTHER = makeTeacherKey(UB, UA);
const URL = 'https://script.google.com/macros/s/EXAMPLE/exec';

test('makeTeacherKey: UUID 2개 → URL 안전 43자, 같은 입력은 같은 열쇠, 순서가 다르면 다른 열쇠', () => {
  assert.equal(KEY.length, TEACHER_KEY_LENGTH);
  assert.match(KEY, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(makeTeacherKey(UA, UB), KEY);
  assert.notEqual(OTHER, KEY);
  assert.equal(makeTeacherKey(UA.toUpperCase(), UB.replace(/-/g, '')), KEY, '대소문자·하이픈은 상관없다');
});

for (const [name, a, b] of [['UUID가 아님', 'x', UB], ['빈 값', '', UB], ['숫자', 1, UB], ['같은 UUID', UA, UA.toUpperCase()]]) {
  test(`makeTeacherKey 거부: ${name}`, () => assert.throws(() => makeTeacherKey(a, b)));
}

test('toBase64Url: 표준 base64와 같은 글자(+/ 대신 -_, = 없음)', () => {
  for (const bytes of [[], [0], [255, 254], [1, 2, 3], [251, 255, 191, 0, 62]]) {
    const std = Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    assert.equal(toBase64Url(bytes), std, JSON.stringify(bytes));
  }
});

test('isTeacherKeyShape', () => {
  assert.equal(isTeacherKeyShape(KEY), true);
  for (const bad of [null, undefined, 42, '', KEY.slice(1), KEY + 'a', KEY.slice(1) + '+', KEY.slice(1) + '=', KEY.slice(1) + ' ']) assert.equal(isTeacherKeyShape(bad), false, String(bad));
});

// 표: [이름, 받은 열쇠, 서버에 저장된 값, 결과]
const VERIFY = [
  ['맞음', KEY, KEY, { ok: true, open: false }],
  ['틀림(다른 열쇠)', OTHER, KEY, { ok: false, error: 'bad_key' }],
  ['한 글자 다름', KEY.slice(0, -1) + (KEY.endsWith('A') ? 'B' : 'A'), KEY, { ok: false, error: 'bad_key' }],
  ['없음(undefined)', undefined, KEY, { ok: false, error: 'bad_key' }],
  ['빈 글자', '', KEY, { ok: false, error: 'bad_key' }],
  ['모양 틀림', 'short', KEY, { ok: false, error: 'bad_key' }],
  ['객체', { k: KEY }, KEY, { ok: false, error: 'bad_key' }],
  ['재발급 뒤 옛 열쇠', KEY, OTHER, { ok: false, error: 'bad_key' }],
  ['재발급 뒤 새 열쇠', OTHER, OTHER, { ok: true, open: false }],
  ['서버에 열쇠 없음(이행): 아무것도 안 보내도 통과', undefined, null, { ok: true, open: true }],
  ['서버에 열쇠 없음(이행): 아무 열쇠나 통과', KEY, '', { ok: true, open: true }],
  ['서버 값이 망가짐: 같은 값을 보내도 거부', 'broken', 'broken', { ok: false, error: 'bad_key' }],
];
for (const [name, given, stored, want] of VERIFY) {
  test(`verifyTeacherKey: ${name}`, () => assert.deepEqual(verifyTeacherKey(given, stored), want));
}

test('buildTeacherLink와 isWebAppUrl', () => {
  assert.equal(buildTeacherLink(URL, KEY), `${URL}?page=teacher&k=${KEY}`);
  assert.equal(isWebAppUrl('https://script.google.com/a/macros/example.org/s/EXAMPLE/exec'), true, 'Workspace 주소');
  for (const bad of ['', null, 'http://script.google.com/macros/s/X/exec', 'https://script.google.com/macros/s/X/dev', 'https://example.com/macros/s/X/exec', `${URL}?page=teacher`, `${URL}#x`, 'https://script.google.com/macros/s/ X/exec']) {
    assert.equal(isWebAppUrl(bad), false, String(bad));
    assert.throws(() => buildTeacherLink(bad, KEY));
  }
  assert.throws(() => buildTeacherLink(URL, 'short'));
});

// 표: [이름, 주소의 열쇠, 기억된 열쇠, 서버에 열쇠 있음, 결과]
const RESOLVE = [
  ['주소의 새 열쇠 → 쓰고 기억', KEY, null, true, { state: 'ok', key: KEY, store: true, fromUrl: true }],
  ['주소 = 기억 → 다시 쓰지 않음', KEY, KEY, true, { state: 'ok', key: KEY, store: false, fromUrl: true }],
  ['주소가 기억보다 우선(재발급된 새 링크)', OTHER, KEY, true, { state: 'ok', key: OTHER, store: true, fromUrl: true }],
  ['주소에 없으면 기억한 열쇠', '', KEY, true, { state: 'ok', key: KEY, store: false, fromUrl: false }],
  ['기억한 값이 깨졌으면 없는 것', '', 'broken', true, { state: 'missing' }],
  ['둘 다 없음 → 안내', '', null, true, { state: 'missing' }],
  ['둘 다 없고 서버에 열쇠도 없음(이행) → 열쇠 없이 씀', '', null, false, { state: 'ok', key: '', store: false, fromUrl: false }],
];
for (const [name, urlKey, stored, required, want] of RESOLVE) {
  test(`resolvePageKey: ${name}`, () => assert.deepEqual(resolvePageKey(urlKey, stored, required), want));
}

test('isBadKeyResult', () => {
  assert.equal(isBadKeyResult({ ok: false, error: 'bad_key' }), true);
  for (const r of [null, undefined, { ok: true }, { ok: false, error: 'bad_token' }, { ok: true, error: 'bad_key' }]) assert.equal(isBadKeyResult(r), false);
});
