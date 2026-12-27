// core/version.js: 버전 맞추기 0단계 (docs/design-auto-update.md 6장·7장)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SERVER_VERSION, API_VERSION, PAGE_NEEDS_API_VERSION, RELEASE_CHECK_INTERVAL_SEC, RELEASE_FILE_MAX_CHARS, SERVER_UPDATE_TEXT,
  parseVersion, compareVersions, isNewerRelease, readLatestRelease, shouldCheckRelease, releaseNoticeText, serverApiOf, needsServerUpdate, nextServerApi,
} from './version.js';

test('상수: 릴리스 번호는 주.부.수, API 버전은 1 이상의 정수, 화면이 필요한 버전은 서버 API 버전 이하(0단계는 같다)', () => {
  assert.notEqual(parseVersion(SERVER_VERSION), null);
  assert.ok(Number.isInteger(API_VERSION) && API_VERSION >= 1);
  assert.ok(Number.isInteger(PAGE_NEEDS_API_VERSION) && PAGE_NEEDS_API_VERSION <= API_VERSION);
  assert.equal(PAGE_NEEDS_API_VERSION, API_VERSION, '0단계에서는 화면과 서버가 함께 배포된다');
  assert.equal(RELEASE_CHECK_INTERVAL_SEC, 12 * 3600);
});

test('release/latest.json의 version은 SERVER_VERSION과 같다 (릴리스할 때 둘을 함께 올린다)', () => {
  const text = readFileSync(new URL('../release/latest.json', import.meta.url), 'utf8');
  assert.equal(readLatestRelease(text), SERVER_VERSION);
});

for (const [input, want] of [
  ['0.1.0', [0, 1, 0]],
  ['1.20.300', [1, 20, 300]],
  ['9999.9999.9999', [9999, 9999, 9999]],
  ['10000.0.0', null],
  ['1.2', null],
  ['1.2.3.4', null],
  ['v1.2.3', null],
  [' 1.2.3', null],
  ['1.2.3-beta', null],
  ['1.-2.3', null],
  ['', null],
  [123, null],
  [null, null],
  [undefined, null],
]) {
  test(`parseVersion(${JSON.stringify(input)}) → ${JSON.stringify(want)}`, () => assert.deepEqual(parseVersion(input), want));
}

for (const [a, b, want] of [
  ['0.1.0', '0.1.0', 0],
  ['0.1.0', '0.1.1', -1],
  ['0.1.1', '0.1.0', 1],
  ['0.9.0', '0.10.0', -1], // 글자 비교가 아니라 숫자 비교
  ['1.0.0', '0.99.99', 1],
  ['2.0.0', '10.0.0', -1],
  ['0.1.0', 'x', null],
  [null, '0.1.0', null],
]) {
  test(`compareVersions(${a}, ${b}) → ${want}`, () => assert.equal(compareVersions(a, b), want));
}

for (const [current, latest, want] of [
  ['0.1.0', '0.2.0', true],
  ['0.1.0', '0.1.0', false],
  ['0.2.0', '0.1.0', false], // 개발자가 되돌린 경우: 알리지 않는다
  ['0.1.0', null, false],
  ['0.1.0', '<script>', false],
]) {
  test(`isNewerRelease(${current}, ${latest}) → ${want}`, () => assert.equal(isNewerRelease(current, latest), want));
}

for (const [name, text, want] of [
  ['정상', '{"version":"0.2.0"}', '0.2.0'],
  ['다른 칸은 무시', '{"version":"1.0.0","note":"x"}', '1.0.0'],
  ['줄바꿈·들여쓰기', '{\n  "version": "0.1.0"\n}\n', '0.1.0'],
  ['version 모양이 틀림', '{"version":"latest"}', null],
  ['version이 숫자', '{"version":1}', null],
  ['version 없음', '{}', null],
  ['배열', '["0.1.0"]', null],
  ['null', 'null', null],
  ['JSON 아님(GitHub 오류 화면 등)', '<!DOCTYPE html><html>404</html>', null],
  ['빈 글', '', null],
  ['너무 큼', JSON.stringify({ version: '0.2.0', pad: 'x'.repeat(RELEASE_FILE_MAX_CHARS) }), null],
  ['글이 아님', undefined, null],
]) {
  test(`readLatestRelease: ${name}`, () => assert.equal(readLatestRelease(text), want));
}

const H = 3600 * 1000;
const NOW = Date.parse('2026-12-23T00:00:00Z');
for (const [name, last, now, want] of [
  ['기록 없음', null, NOW, true],
  ['방금 확인', NOW, NOW, false],
  ['11시간 59분 전', NOW - 12 * H + 60000, NOW, false],
  ['정확히 12시간 전', NOW - 12 * H, NOW, true],
  ['하루 전', NOW - 24 * H, NOW, true],
  ['기록이 숫자가 아님', NaN, NOW, true],
  ['기록이 미래(시계가 거꾸로)', NOW + H, NOW, true],
  ['지금을 모름', NOW, NaN, false],
]) {
  test(`shouldCheckRelease: ${name} → ${want}`, () => assert.equal(shouldCheckRelease(last, now), want));
}

test('releaseNoticeText: 새 버전이 있을 때만 고정 문구에 번호 둘을 넣는다', () => {
  assert.equal(releaseNoticeText('0.1.0', '0.2.0'), '칠팔이 새 버전 0.2.0이 나왔습니다. 이 학교 서버는 0.1.0입니다. 시트 메뉴 칠팔이 > 서버 업데이트를 누르세요.');
  assert.equal(releaseNoticeText('0.1.0', '0.1.0'), null);
  assert.equal(releaseNoticeText('0.1.0', null), null);
  assert.equal(releaseNoticeText('0.1.0', '9.9.9<b>'), null, '모양이 틀린 글은 보이지 않는다');
});

for (const [name, result, api] of [
  ['정수', { ok: true, apiVersion: 3 }, 3],
  ['없음', { ok: true }, 0],
  ['글자', { ok: true, apiVersion: '1' }, 0],
  ['음수', { ok: true, apiVersion: -1 }, 0],
  ['소수', { ok: true, apiVersion: 1.5 }, 0],
  ['응답 없음', null, 0],
]) {
  test(`serverApiOf: ${name} → ${api}`, () => assert.equal(serverApiOf(result), api));
}

for (const [name, result, need, want] of [
  ['같은 버전', { ok: true, apiVersion: 1 }, 1, false],
  ['서버가 더 새', { ok: true, apiVersion: 2 }, 1, false],
  ['서버가 낮음', { ok: true, apiVersion: 1 }, 2, true],
  ['apiVersion 없는 서버', { ok: true }, 1, true],
  ['실패 응답은 모름', { ok: false, error: 'bad_key' }, 1, null],
  ['응답 없음은 모름', undefined, 1, null],
  ['ok가 글자', { ok: 'true', apiVersion: 0 }, 1, null],
]) {
  test(`needsServerUpdate: ${name} → ${want}`, () => assert.equal(needsServerUpdate(result, need), want));
}

test('needsServerUpdate: 기준을 주지 않으면 이 화면이 필요한 버전(PAGE_NEEDS_API_VERSION)', () => {
  assert.equal(needsServerUpdate({ ok: true, apiVersion: PAGE_NEEDS_API_VERSION }), false);
  assert.equal(needsServerUpdate({ ok: true, apiVersion: PAGE_NEEDS_API_VERSION - 1 }), true);
});

test('안내 문구는 정해진 글이다', () => {
  assert.equal(SERVER_UPDATE_TEXT, '학교 서버 업데이트가 필요합니다. 학교 관리자에게 알려 주세요');
});

// 앱 모드 폴링 사건에는 apiVersion이 없을 수 있다: 그때 0으로 덮지 않는다 (2026-12-24 칠판 진단의 거짓 "API 0")
for (const [name, prev, result, partial, want] of [
  ['서버 응답 그대로, apiVersion 1', null, { ok: true, apiVersion: 1 }, false, 1],
  ['서버 응답 그대로, 칸 없음 → 옛 서버 0', null, { ok: true }, false, 0],
  ['서버 응답 그대로, 칸 없음은 기억한 값도 0으로', 1, { ok: true }, false, 0],
  ['실패 응답은 그대로', 1, { ok: false, error: 'bad_token' }, false, 1],
  ['응답 없음은 그대로', 1, null, false, 1],
  ['앱 폴링 사건, 칸 없음 → 그대로(1)', 1, { ok: true, calls: [] }, true, 1],
  ['앱 폴링 사건, 칸 없음 → 그대로(모름)', null, { ok: true, calls: [] }, true, null],
  ['앱 폴링 사건, 칸이 undefined로 옮겨짐 → 그대로', 1, { ok: true, apiVersion: undefined }, true, 1],
  ['앱 폴링 사건, 칸이 null → 그대로', 1, { ok: true, apiVersion: null }, true, 1],
  ['앱 폴링 사건, apiVersion 2 → 2', 1, { ok: true, apiVersion: 2 }, true, 2],
  ['앱 폴링 사건, apiVersion 0 → 0 (정말 옛 서버라고 알려 줬다)', 1, { ok: true, apiVersion: 0 }, true, 0],
  ['앱 폴링 사건, 실패 → 그대로', 1, { ok: false }, true, 1],
]) {
  test(`nextServerApi: ${name}`, () => assert.equal(nextServerApi(prev, result, partial), want));
}
