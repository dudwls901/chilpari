import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { makeToken, hashToken, constantTimeEqual, verifyToken, makeConnectionCode, parseConnectionCode, maskConnectionCode } from './token.js';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const U1 = '3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b';
const U2 = '11111111-2222-4333-8444-555555555555';
const TOKEN = makeToken(U1, U2);
const HASH = hashToken(TOKEN, sha);
const URL_ = 'https://script.google.com/macros/s/EXAMPLE/exec';

test('makeToken: 소문자 16진수 64자, 두 UUID를 모두 쓴다', () => {
  assert.match(TOKEN, /^[0-9a-f]{64}$/);
  assert.equal(TOKEN, U1.replaceAll('-', '') + U2.replaceAll('-', ''), '두 UUID를 이어 붙인 것');
  assert.equal(makeToken(U1.toUpperCase(), U2), TOKEN);
});

// [이름, a, b]
for (const [name, a, b] of [['형식 오류', 'abc', U2], ['빈 값', '', U2], ['숫자', 1, U2], ['같은 UUID', U1, U1], ['없음', undefined, U2]]) {
  test(`makeToken 오류: ${name}`, () => assert.throws(() => makeToken(a, b)));
}

test('hashToken: 해시만 돌려주고 평문이 들어 있지 않다', () => {
  assert.equal(HASH, sha(TOKEN));
  assert.ok(!HASH.includes(TOKEN.slice(0, 16)));
  assert.throws(() => hashToken('짧음', sha));
  assert.throws(() => hashToken(TOKEN, () => 'xyz'));
});

test('constantTimeEqual', () => {
  assert.equal(constantTimeEqual('abc', 'abc'), true);
  assert.equal(constantTimeEqual('abc', 'abd'), false);
  assert.equal(constantTimeEqual('abc', 'ab'), false);
  assert.equal(constantTimeEqual('', ''), true);
  assert.equal(constantTimeEqual('a', undefined), false);
});

// [이름, 토큰, 저장된 해시, 기대]
const OTHER = makeToken(U2, U1);
const VERIFY = [
  ['맞는 토큰', TOKEN, HASH, true],
  ['다른 토큰', OTHER, HASH, false],
  ['토큰 없음', undefined, HASH, false],
  ['빈 토큰', '', HASH, false],
  ['형식이 틀린 토큰', 'x'.repeat(64), HASH, false],
  ['대문자 토큰', TOKEN.toUpperCase(), HASH, false],
  ['연결 코드 전(저장된 해시 없음)', TOKEN, null, false],
  ['저장된 해시가 깨짐', TOKEN, 'abc', false],
  ['토큰이 객체', { a: 1 }, HASH, false],
];
for (const [name, token, stored, ok] of VERIFY) {
  test(`verifyToken: ${name} → ${ok ? '통과' : 'bad_token'}`, () => {
    const r = verifyToken(token, stored, sha);
    assert.equal(r.ok, ok);
    if (!ok) assert.deepEqual(r, { ok: false, error: 'bad_token' });
  });
}

test('연결 코드: 만들고 다시 읽는다', () => {
  const code = makeConnectionCode(URL_, TOKEN);
  assert.equal(code, `${URL_}#${TOKEN}`);
  assert.deepEqual(parseConnectionCode(code), { ok: true, serverUrl: URL_, token: TOKEN });
  assert.deepEqual(parseConnectionCode(`  ${code}\n`), { ok: true, serverUrl: URL_, token: TOKEN }, '앞뒤 공백 허용');
});

for (const [name, url] of [['빈 주소', ''], ['없음', null], ['http', 'http://script.google.com/x'], ['공백 포함', 'https://a b'], ['#가 들어 있음', 'https://a/b#c']]) {
  test(`makeConnectionCode 오류: ${name}`, () => assert.throws(() => makeConnectionCode(url, TOKEN)));
}

for (const [name, code] of [['빈 값', ''], ['없음', undefined], ['#이 없음', URL_], ['토큰이 짧음', `${URL_}#abc`], ['http', `http://x/y#${TOKEN}`], ['숫자', 5]]) {
  test(`parseConnectionCode 오류: ${name} → bad_code`, () => assert.deepEqual(parseConnectionCode(code), { ok: false, error: 'bad_code' }));
}

test('maskConnectionCode: 토큰 대부분을 가린다', () => {
  const masked = maskConnectionCode(makeConnectionCode(URL_, TOKEN));
  assert.ok(!masked.includes(TOKEN.slice(4)));
  assert.ok(masked.includes(TOKEN.slice(0, 4)));
  assert.equal(maskConnectionCode('엉터리'), '(올바르지 않은 코드)');
});
