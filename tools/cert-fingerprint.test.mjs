import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseApksignerCerts, parseKeytoolCert, parseFingerprint } from './cert-fingerprint.mjs';

const HEX = 'ca4b3f8985e97111a63806dd0500814dd5312bf84c863b53704c016e40bb37a6';
const COLON = HEX.toUpperCase().match(/../g).join(':');

const apksignerOld = `Signer #1 certificate DN: CN=x
Signer #1 certificate SHA-256 digest: ${HEX}
Signer #1 certificate SHA-1 digest: 0123456789012345678901234567890123456789
Signer #1 certificate MD5 digest: 01234567890123456789012345678901
`;
const apksignerV2 = `V2 Signer: certificate DN: CN=chilpari selftest
V2 Signer: certificate SHA-256 digest: ${HEX}
V2 Signer: certificate SHA-1 digest: 05954835c81d8de97eecc717ef9a1841f4133b39
V2 Signer: certificate MD5 digest: d204da3509e934f81d029a51be03abdb
`;
const apksignerRange = `Signer (minSdkVersion=24, maxSdkVersion=32) certificate DN: CN=x
Signer (minSdkVersion=24, maxSdkVersion=32) certificate SHA-256 digest: ${HEX}
Signer (minSdkVersion=33, maxSdkVersion=2147483647) certificate SHA-256 digest: ${HEX}
`;

const cases = [
  ['구버전 Signer #1', apksignerOld],
  ['서명 방식 접두 V2 Signer:', apksignerV2],
  ['버전 범위 Signer (minSdkVersion=..)', apksignerRange],
  ['윈도 줄바꿈', apksignerOld.replace(/\n/g, '\r\n')],
  ['대문자 16진수', apksignerOld.replace(HEX, HEX.toUpperCase())],
  ['콜론 표기', apksignerOld.replace(HEX, COLON)],
  ['대소문자 다른 문구', apksignerOld.replace('SHA-256 digest', 'sha-256 Digest')],
];

for (const [name, text] of cases) {
  test(`apksigner 출력: ${name}`, () => assert.equal(parseApksignerCerts(text), HEX));
}

test('apksigner 출력에 지문이 없으면 null 이다', () => {
  assert.equal(parseApksignerCerts('Signer #1 certificate DN: CN=x\n'), null);
  assert.equal(parseApksignerCerts('DOES NOT VERIFY\n'), null);
  assert.equal(parseApksignerCerts(`Signer #1 certificate SHA-256 digest: ${HEX.slice(2)}\n`), null);
});

test('keytool 출력(영문·한글 안내문)에서 SHA256 줄을 읽는다', () => {
  const en = `Signer #1:\nCertificate fingerprints:\n\t SHA1: AA:BB\n\t SHA256: ${COLON}\n`;
  const ko = `서명자 #1:\n인증서 지문:\n\t SHA1: AA:BB\n\t SHA256: ${COLON}\n서명 알고리즘 이름: SHA256withRSA\n`;
  assert.equal(parseKeytoolCert(en), HEX);
  assert.equal(parseKeytoolCert(ko), HEX);
  assert.equal(parseKeytoolCert('SHA256withRSA\n'), null);
});

test('parseFingerprint 는 apksigner 를 먼저, 없으면 keytool 을 쓴다', () => {
  assert.equal(parseFingerprint(apksignerRange), HEX);
  assert.equal(parseFingerprint(`\t SHA256: ${COLON}\n`), HEX);
  assert.equal(parseFingerprint('엉뚱한 글자'), null);
});
