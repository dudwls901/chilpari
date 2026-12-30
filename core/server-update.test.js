// 서버 코드 업데이트 규칙 (core/server-update.js) 표 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REQUIRED_SCOPES, REQUIRED_FILES,
  fileEntryOf, orderServerFiles, checkAppsscript, scopesAdded, checkChanges,
  parseServerManifest, parseServerFiles, deploymentIdFromUrl, buildUpdateFragment, parseUpdateFragment,
} from './server-update.js';

const SHA = 'A'.repeat(43) + '=';
const APPS = JSON.stringify({ timeZone: 'Asia/Seoul', runtimeVersion: 'V8', oauthScopes: [...REQUIRED_SCOPES, 'https://www.googleapis.com/auth/script.scriptapp'], webapp: { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' } });
const manifest = (over = {}) => JSON.stringify({ format: 1, kind: 'server', version: '0.2.0', api: 1, changes: ['메뉴 추가'], files: { 'files.json': { sha256: SHA, size: 100 } }, ...over });
const filesOf = (list, over = {}) => JSON.stringify({ format: 1, kind: 'server', version: '0.2.0', files: list, ...over });
const base = () => REQUIRED_FILES.map((name) => (name === 'appsscript' ? { name, type: 'JSON', source: APPS } : { name, type: name.endsWith('Page') ? 'HTML' : 'SERVER_JS', source: '//' }));

test('fileEntryOf: clasp push가 올리는 파일만', () => {
  const table = [
    ['Code.js', { name: 'Code', type: 'SERVER_JS' }],
    ['BoardPage.html', { name: 'BoardPage', type: 'HTML' }],
    ['appsscript.json', { name: 'appsscript', type: 'JSON' }],
    ['README.md', null],
    ['other.json', null],
    ['a-b.js', null],
  ];
  for (const [f, want] of table) assert.deepEqual(fileEntryOf(f), want, f);
});

test('orderServerFiles: 설정 → core → .js → .html', () => {
  const got = orderServerFiles([{ name: 'B', type: 'HTML' }, { name: 'Z', type: 'SERVER_JS' }, { name: 'core_generated', type: 'SERVER_JS' }, { name: 'appsscript', type: 'JSON' }, { name: 'A', type: 'SERVER_JS' }]);
  assert.deepEqual(got.map((f) => f.name), ['appsscript', 'core_generated', 'A', 'Z', 'B']);
});

test('checkAppsscript: 권한·웹앱 설정이 모자라면 받지 않는다', () => {
  assert.equal(checkAppsscript(APPS).ok, true);
  const m = JSON.parse(APPS);
  const table = [
    [{ ...m, oauthScopes: m.oauthScopes.filter((s) => !/external_request/.test(s)) }, 'appsscript_scopes'],
    [{ ...m, oauthScopes: undefined }, 'appsscript_scopes'],
    [{ ...m, webapp: { executeAs: 'USER_ACCESSING', access: 'ANYONE_ANONYMOUS' } }, 'appsscript_webapp'],
    [{ ...m, webapp: { executeAs: 'USER_DEPLOYING', access: 'DOMAIN' } }, 'appsscript_webapp'],
    [{ ...m, timeZone: 'UTC' }, 'appsscript_runtime'],
  ];
  for (const [v, reason] of table) assert.deepEqual(checkAppsscript(JSON.stringify(v)), { ok: false, reason }, reason);
  assert.deepEqual(checkAppsscript('{'), { ok: false, reason: 'appsscript_json' });
});

test('scopesAdded: 새로 승인할 권한. 지금 목록을 모르면 모두 새 권한', () => {
  const now = JSON.stringify({ oauthScopes: ['a', 'b'] });
  assert.deepEqual(scopesAdded(now, ['a', 'b']), []);
  assert.deepEqual(scopesAdded(now, ['a', 'c']), ['c']);
  assert.deepEqual(scopesAdded(JSON.stringify({ timeZone: 'Asia/Seoul' }), ['a']), ['a']);
  assert.deepEqual(scopesAdded('', ['a']), ['a']);
});

test('checkChanges: 1~20줄, 줄마다 200자, 제어 문자 없음', () => {
  assert.deepEqual(checkChanges(['a']), ['a']);
  for (const bad of [[], ['a'.repeat(201)], [''], ['a\nb'], new Array(21).fill('a'), 'a', [1]]) assert.equal(checkChanges(bad), null, JSON.stringify(bad).slice(0, 30));
});

test('parseServerManifest: 모양과 새 버전 여부', () => {
  const ok = parseServerManifest(manifest(), '0.1.0');
  assert.deepEqual(ok, { ok: true, version: '0.2.0', api: 1, changes: ['메뉴 추가'], file: { name: 'files.json', sha256: SHA, size: 100 }, newer: true });
  assert.equal(parseServerManifest(manifest(), '0.2.0').newer, false, '같으면 최신');
  assert.equal(parseServerManifest(manifest(), '0.10.0').newer, false, '내 것이 더 새것');
  const table = [
    [manifest({ kind: undefined }), 'manifest_format', '화면 목록(kind 없음)은 서버 목록이 아니다'],
    [manifest({ format: 2 }), 'manifest_format', '형식'],
    [manifest({ version: '1.2' }), 'manifest_version', '버전'],
    [manifest({ api: 0 }), 'manifest_api', 'api'],
    [manifest({ changes: [] }), 'manifest_changes', '요약'],
    [manifest({ files: { 'board.json': { sha256: SHA, size: 1 } } }), 'manifest_file', '파일 이름'],
    [manifest({ files: { 'files.json': { sha256: 'x', size: 1 } } }), 'manifest_file', '해시'],
    [manifest({ files: { 'files.json': { sha256: SHA, size: 0 } } }), 'manifest_file', '크기'],
    ['{', 'manifest_json', 'JSON'],
    ['x'.repeat(20000), 'manifest_size', '크기'],
  ];
  for (const [text, reason, name] of table) assert.equal(parseServerManifest(text, '0.1.0').reason, reason, name);
});

test('parseServerFiles: 필요한 파일·모양·이름 겹침', () => {
  const ok = parseServerFiles(filesOf(base()), '0.2.0');
  assert.equal(ok.ok, true);
  assert.equal(ok.files[0].name, 'appsscript');
  assert.ok(ok.scopes.includes('https://www.googleapis.com/auth/script.external_request'));
  const table = [
    [filesOf(base(), { version: '0.3.0' }), 'files_format', '버전이 목록과 다름'],
    [filesOf(base().filter((f) => f.name !== 'ServerUpdate')), 'files_missing', '업데이트 기능이 빠짐'],
    [filesOf([...base(), { name: 'code', type: 'SERVER_JS', source: '' }]), 'files_duplicate', '대소문자만 다른 이름'],
    [filesOf([...base(), { name: '../x', type: 'SERVER_JS', source: '' }]), 'files_entry', '이름 모양'],
    [filesOf([...base(), { name: 'X', type: 'JSON', source: '{}' }]), 'files_entry', 'JSON은 appsscript만'],
    [filesOf([...base(), { name: 'Y', type: 'BIN', source: '' }]), 'files_entry', '종류'],
    [filesOf(base().map((f) => (f.name === 'appsscript' ? { ...f, source: '{}' } : f))), 'appsscript_runtime', '설정'],
    ['[]', 'files_format', '배열'],
  ];
  for (const [text, reason, name] of table) assert.equal(parseServerFiles(text, '0.2.0').reason, reason, name);
});

// 위생 검사가 진짜 배포 주소로 잡지 않게 조각을 이어 만든다(가짜 ID)
const ID = ['AKfycb', 'TEST_id-123456'].join('');
const SG = 'https://script.google.com/';
test('deploymentIdFromUrl: 점검한 웹앱 주소 → 배포 ID', () => {
  const table = [
    [`${SG}macros/s/${ID}/exec`, ID],
    [`${SG}a/macros/school.example.kr/s/${ID}/exec`, ID],
    [`${SG}macros/s/${ID}/dev`, null],
    [`${SG}macros/s/${ID}/exec?x=1`, null],
    [`https://example.com/macros/s/${ID}/exec`, null],
    [`${SG}macros/s/short/exec`, null],
    [null, null],
  ];
  for (const [url, want] of table) assert.equal(deploymentIdFromUrl(url), want, String(url));
});

test('buildUpdateFragment·parseUpdateFragment: 스크립트 ID·배포 ID·버전만, 모양이 틀리면 통째로 거절', () => {
  const SID = 'S'.repeat(30) + '_-x';
  const frag = buildUpdateFragment({ scriptId: SID, deploymentIds: [ID], version: '0.2.0' });
  assert.equal(frag, `#s=${SID}&d=${ID}&v=0.2.0`);
  assert.deepEqual(parseUpdateFragment(frag), { ok: true, scriptId: SID, deploymentIds: [ID], version: '0.2.0', mode: 'update' });
  // 데이터 이전 ① 담당자 바꾸기: m=owner (docs/design-handover.md 3-2)
  const owner = buildUpdateFragment({ scriptId: SID, deploymentIds: [ID], version: '0.2.0', mode: 'owner' });
  assert.equal(owner, `#s=${SID}&d=${ID}&v=0.2.0&m=owner`);
  assert.deepEqual(parseUpdateFragment(owner), { ok: true, scriptId: SID, deploymentIds: [ID], version: '0.2.0', mode: 'owner' });
  assert.equal(buildUpdateFragment({ scriptId: SID, version: '0.2.0', mode: 'other' }), null, '모르는 모드');
  assert.equal(buildUpdateFragment({ scriptId: SID, version: '0.2.0' }), `#s=${SID}&v=0.2.0`, '배포 ID를 모르면 넣지 않는다');
  assert.deepEqual(parseUpdateFragment(`#s=${SID}&v=0.2.0`).deploymentIds, []);
  for (const bad of [{ scriptId: 'short', version: '0.2.0' }, { scriptId: SID, version: '1.2' }, { scriptId: SID, version: '0.2.0', deploymentIds: ['a/b'] }, { scriptId: SID + '&x=1', version: '0.2.0' }]) assert.equal(buildUpdateFragment(bad), null, JSON.stringify(bad));
  const table = [
    ['', 'empty'], ['#', 'empty'], [undefined, 'empty'],
    [`#s=${SID}`, 'format'], ['#v=0.2.0', 'format'],
    [`#s=${SID}&v=0.2.0&x=1`, 'format'], [`#s=${SID}&s=${SID}&v=0.2.0`, 'format'],
    [`#s=${SID}&v=0.2.0&d=${ID}&d=${ID}`, 'format'], [`#s=${SID}&v=0.2.0&d=<x>`, 'format'],
    [`#s=${SID}&v=0.2.0&d`, 'format'], [`s=${SID}&v=0.2.0`, 'format'], ['#' + 'a'.repeat(2001), 'format'],
    [`#s=${SID}&v=0.2.0&m=update`, 'format'], [`#s=${SID}&v=0.2.0&m=x`, 'format'], [`#s=${SID}&v=0.2.0&m=owner&m=owner`, 'format'],
    [`#s=${SID}&v=0.2.0&` + [1, 2, 3, 4, 5, 6].map((i) => `d=${ID}${i}`).join('&'), 'format'],
  ];
  for (const [hash, reason] of table) assert.deepEqual(parseUpdateFragment(hash), { ok: false, reason }, String(hash).slice(0, 50));
});
