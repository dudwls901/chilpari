// 공개 릴리스 버전 정보 파일(chilpari-board.json) 시험. 앱의 [새 버전 설치]가 읽는 형식이라 글자 그대로 지킨다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readManifestVersion, buildReleaseMeta, releaseMetaJson, sha256Hex, FIXED_APK_NAME, FIXED_META_NAME } from './release-meta.mjs';

const SHA = 'ca4b3f8985e97111a63806dd0500814dd5312bf84c863b53704c016e40bb37a6';
const DUMP = [
  'N: android=http://schemas.android.com/apk/res/android (line=2)',
  '  E: manifest (line=2)',
  '    A: http://schemas.android.com/apk/res/android:versionCode(0x0101021b)=12',
  '    A: http://schemas.android.com/apk/res/android:versionName(0x0101021c)="0.3.1" (Raw: "0.3.1")',
  '    A: package="kr.chilpari.board" (Raw: "kr.chilpari.board")',
].join('\n');

test('고정 이름: APK와 버전 정보 파일', () => {
  assert.equal(FIXED_APK_NAME, 'chilpari-board.apk');
  assert.equal(FIXED_META_NAME, 'chilpari-board.json');
});

test('매니페스트 덤프에서 versionCode·versionName을 읽는다', () => {
  assert.deepEqual(readManifestVersion(DUMP), { versionCode: 12, versionName: '0.3.1' });
  assert.deepEqual(readManifestVersion(DUMP.replace('=12', '=0xc')), { versionCode: 12, versionName: '0.3.1' });
  assert.deepEqual(readManifestVersion('E: manifest'), { versionCode: null, versionName: null });
});

test('json은 정해진 키 순서와 값 그대로, 한 줄에 줄바꿈 하나로 끝난다', () => {
  const json = releaseMetaJson({ versionCode: 12, versionName: '0.3.1', sha256: SHA });
  assert.equal(json, `{"format":1,"versionCode":12,"versionName":"0.3.1","sha256":"${SHA}","apk":"chilpari-board.apk"}\n`);
  const obj = JSON.parse(json);
  assert.equal(typeof obj.versionCode, 'number');
  assert.deepEqual(Object.keys(obj), ['format', 'versionCode', 'versionName', 'sha256', 'apk']);
});

test('형식에 맞지 않는 값은 거부한다(표 기반)', () => {
  const ok = { versionCode: 3, versionName: '1.2.3', sha256: SHA };
  const cases = [
    ['versionCode 없음', { ...ok, versionCode: null }, /versionCode/],
    ['versionCode 0', { ...ok, versionCode: 0 }, /versionCode/],
    ['versionCode 소수', { ...ok, versionCode: 1.5 }, /versionCode/],
    ['versionCode 글자', { ...ok, versionCode: '3' }, /versionCode/],
    ['versionName v 접두', { ...ok, versionName: 'v1.2.3' }, /versionName/],
    ['versionName 없음', { ...ok, versionName: null }, /versionName/],
    ['sha256 대문자', { ...ok, sha256: SHA.toUpperCase() }, /sha256/],
    ['sha256 짧음', { ...ok, sha256: SHA.slice(1) }, /sha256/],
    ['sha256 콜론', { ...ok, sha256: SHA.match(/../g).join(':') }, /sha256/],
  ];
  for (const [name, fields, re] of cases) assert.throws(() => buildReleaseMeta(fields), re, name);
  assert.doesNotThrow(() => buildReleaseMeta(ok));
});

test('sha256은 파일 바이트의 소문자 16진수', () => {
  assert.equal(sha256Hex(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
