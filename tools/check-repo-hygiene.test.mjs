import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findViolations } from './check-repo-hygiene.mjs';

test('정상 파일은 통과한다', () => {
  assert.deepEqual(findViolations(['README.md', 'server/Code.gs', 'samples/명렬표_가명.xlsx', '.env.example', '.clasp.json.example']), []);
});

test('samples 밖의 엑셀/CSV/한글 파일은 막는다', () => {
  const v = findViolations(['명렬표.xlsx', 'data/students.csv', 'docs/공문.hwp']);
  assert.equal(v.length, 3);
});

test('samples 안의 가명 샘플은 허용한다', () => {
  assert.deepEqual(findViolations(['samples/05_기본_CP949.csv']), []);
});

test('비밀 파일은 어디에 있어도 막는다', () => {
  const v = findViolations(['.clasprc.json', 'server/.clasp.json', 'android/local.properties', 'app/release.jks', '.env', '.env.local']);
  assert.equal(v.length, 6);
});

test('samples 안이라도 비밀 파일은 막는다', () => {
  assert.equal(findViolations(['samples/.env', 'samples/key.pem']).length, 2);
});

test('reference·private 폴더는 막는다', () => {
  assert.equal(findViolations(['reference/Code.gs', 'private/plan.md']).length, 2);
});

test('APK, AAB, keystore, local.properties는 android 폴더 안에서도 막는다', () => {
  const v = findViolations([
    'android/app/build/outputs/apk/debug/app-debug.apk',
    'release.aab',
    'android/app/release.keystore',
    'android/local.properties',
  ]);
  assert.equal(v.length, 4);
});

test('Gradle 래퍼 JAR은 막지 않는다', () => {
  assert.deepEqual(findViolations(['android/gradle/wrapper/gradle-wrapper.jar', 'android/gradlew']), []);
});
