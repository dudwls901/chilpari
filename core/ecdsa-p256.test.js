// ECDSA P-256 확인: Node의 crypto로 만든 서명(일회용 키)을 같게 판정하는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { verifyP256, supported } from './ecdsa-p256.js';

function keyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const pub = [4, ...Buffer.from(jwk.x, 'base64url'), ...Buffer.from(jwk.y, 'base64url')];
  return { privateKey, pub };
}
const digest = (text) => [...createHash('sha256').update(text, 'utf8').digest()];
const signText = (key, text) => [...sign('sha256', Buffer.from(text, 'utf8'), { key, dsaEncoding: 'ieee-p1363' })];

test('supported: BigInt가 있는 곳에서는 true', () => {
  assert.equal(supported(), true);
});

test('verifyP256: 맞는 서명은 true (여러 키·글)', () => {
  for (let i = 0; i < 8; i++) {
    const k = keyPair();
    const text = `{"format":1,"kind":"server","version":"0.${i}.0"}`;
    assert.equal(verifyP256(k.pub, digest(text), signText(k.privateKey, text)), true, `${i}`);
  }
});

test('verifyP256: 글·서명·키가 하나라도 다르면 false', () => {
  const k = keyPair();
  const other = keyPair();
  const text = '칠팔이 서버 목록';
  const sig = signText(k.privateKey, text);
  assert.equal(verifyP256(k.pub, digest(text + ' '), sig), false, '글이 다름');
  assert.equal(verifyP256(other.pub, digest(text), sig), false, '키가 다름');
  const flipped = [...sig];
  flipped[10] ^= 1;
  assert.equal(verifyP256(k.pub, digest(text), flipped), false, '서명 한 비트');
  const swapped = [...sig.slice(32), ...sig.slice(0, 32)];
  assert.equal(verifyP256(k.pub, digest(text), swapped), false, 'r·s 바꿈');
});

test('verifyP256: 모양이 틀린 입력은 false (던지지 않는다)', () => {
  const k = keyPair();
  const text = 'x';
  const sig = signText(k.privateKey, text);
  const d = digest(text);
  const cases = [
    [k.pub.slice(1), d, sig, '공개키 길이'],
    [[2, ...k.pub.slice(1)], d, sig, '압축 표시'],
    [k.pub, d.slice(1), sig, '해시 길이'],
    [k.pub, d, sig.slice(1), '서명 길이'],
    [k.pub, d, new Array(64).fill(0), 'r=s=0'],
    [k.pub, d, [...new Array(32).fill(255), ...sig.slice(32)], 'r ≥ n'],
    [[4, ...new Array(64).fill(1)], d, sig, '곡선 밖 공개키'],
    [k.pub, d, [...sig.slice(0, 63), 256], '바이트 범위'],
    [null, d, sig, 'null'],
  ];
  for (const [pub, dg, s, name] of cases) assert.equal(verifyP256(pub, dg, s), false, name);
});

test('verifyP256: Uint8Array도 받는다', () => {
  const k = keyPair();
  assert.equal(verifyP256(Uint8Array.from(k.pub), Uint8Array.from(digest('a')), Uint8Array.from(signText(k.privateKey, 'a'))), true);
});
