// 서버 코드 업데이트 규칙 (core/server-update.js) 표 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REQUIRED_SCOPES, REQUIRED_FILES, USER_SETTINGS_URL, API_GUIDE,
  serverManifestUrl, serverFileUrl, fileEntryOf, orderServerFiles, checkAppsscript, scopesAdded, checkChanges,
  parseServerManifest, parseServerFiles, deploymentIdFromUrl, planDeployments, deploymentUpdateBody, classifyApiError,
  apiStateDetail, makePending, parsePending, releaseProblemText,
} from './server-update.js';

const SHA = 'A'.repeat(43) + '=';
const APPS = JSON.stringify({ timeZone: 'Asia/Seoul', runtimeVersion: 'V8', oauthScopes: [...REQUIRED_SCOPES, 'https://www.googleapis.com/auth/script.scriptapp'], webapp: { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' } });
const manifest = (over = {}) => JSON.stringify({ format: 1, kind: 'server', version: '0.2.0', api: 1, changes: ['메뉴 추가'], files: { 'files.json': { sha256: SHA, size: 100 } }, ...over });
const filesOf = (list, over = {}) => JSON.stringify({ format: 1, kind: 'server', version: '0.2.0', files: list, ...over });
const base = () => REQUIRED_FILES.map((name) => (name === 'appsscript' ? { name, type: 'JSON', source: APPS } : { name, type: name.endsWith('Page') ? 'HTML' : 'SERVER_JS', source: '//' }));

test('주소: 공개 페이지 폴더 아래 server1/', () => {
  assert.equal(serverManifestUrl('https://example.github.io/chilpari/'), 'https://example.github.io/chilpari/server1/manifest.json');
  assert.equal(serverFileUrl('https://example.github.io/chilpari/', 'files.json'), 'https://example.github.io/chilpari/server1/files.json');
  assert.equal(serverFileUrl('https://example.github.io/chilpari/', '../x'), null);
  assert.equal(serverManifestUrl('http://example.com/'), null);
});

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
    [{ ...m, oauthScopes: m.oauthScopes.filter((s) => !/script\.projects/.test(s)) }, 'appsscript_scopes'],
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
  assert.ok(ok.scopes.includes('https://www.googleapis.com/auth/script.deployments'));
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

test('deploymentIdFromUrl: 점검한 웹앱 주소 → 배포 ID', () => {
  const table = [
    ['https://script.google.com/macros/s/AKfycbTEST_id-123456/exec', 'AKfycbTEST_id-123456'],
    ['https://script.google.com/a/macros/school.example.kr/s/AKfycbTEST_id-123456/exec', 'AKfycbTEST_id-123456'],
    ['https://script.google.com/macros/s/AKfycbTEST_id-123456/dev', null],
    ['https://script.google.com/macros/s/AKfycbTEST_id-123456/exec?x=1', null],
    ['https://example.com/macros/s/AKfycbTEST_id-123456/exec', null],
    ['https://script.google.com/macros/s/short/exec', null],
    [null, null],
  ];
  for (const [url, want] of table) assert.equal(deploymentIdFromUrl(url), want, String(url));
});

test('planDeployments: 웹앱이고 버전이 있는 배포만, 주 배포가 먼저', () => {
  const dep = (id, versionNumber, type = 'WEB_APP') => ({ deploymentId: id, deploymentConfig: versionNumber === null ? {} : { versionNumber }, entryPoints: [{ entryPointType: type }] });
  const list = { deployments: [dep('HEADID', null), dep('A', 3), dep('B', 5), dep('LIB', 2, 'EXECUTION_API')] };
  assert.deepEqual(planDeployments(list, 'B'), { ok: true, primary: 'B', targets: ['B', 'A'] });
  assert.deepEqual(planDeployments(JSON.stringify(list), 'A'), { ok: true, primary: 'A', targets: ['A', 'B'] });
  assert.deepEqual(planDeployments(list, 'HEADID'), { ok: false, reason: 'primary_missing' }, 'HEAD 배포는 옮기지 않는다');
  assert.deepEqual(planDeployments(list, null), { ok: false, reason: 'ambiguous' }, '주소를 모르고 웹앱 배포가 여럿');
  assert.deepEqual(planDeployments({ deployments: [dep('A', 1)] }, null), { ok: true, primary: 'A', targets: ['A'] }, '하나뿐이면 그것');
  assert.deepEqual(planDeployments({ deployments: [dep('HEADID', null)] }, null), { ok: false, reason: 'none' });
  assert.deepEqual(planDeployments({}, 'A'), { ok: false, reason: 'none' });
  assert.deepEqual(planDeployments('{', 'A'), { ok: false, reason: 'list_bad' });
});

test('deploymentUpdateBody: 같은 배포를 새 버전으로', () => {
  assert.deepEqual(deploymentUpdateBody('SID', 7, '0.2.0'), { deploymentConfig: { scriptId: 'SID', versionNumber: 7, manifestFileName: 'appsscript', description: '칠팔이 0.2.0' } });
});

test('classifyApiError: 구글 오류 → 종류와 안내 링크(정해진 모양만)', () => {
  const g = (code, message, details) => JSON.stringify({ error: { code, message, status: 'PERMISSION_DENIED', details } });
  const userOff = g(403, 'User has not enabled the Apps Script API. Enable it by visiting https://script.google.com/home/usersettings then retry. If you enabled this API recently, wait a few minutes for the action to propagate to our systems and retry.');
  const projOff = g(403, 'Apps Script API has not been used in project 123456789012 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/script.googleapis.com/overview?project=123456789012 then retry.', [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED', metadata: { activationUrl: 'https://console.developers.google.com/apis/api/script.googleapis.com/overview?project=123456789012' } }]);
  const table = [
    [403, userOff, { kind: 'user_disabled', link: USER_SETTINGS_URL }],
    [403, projOff, { kind: 'project_disabled', link: 'https://console.developers.google.com/apis/api/script.googleapis.com/overview?project=123456789012' }],
    [403, g(403, 'it is disabled. https://evil.example/apis/api/script.googleapis.com/overview?project=1'), { kind: 'project_disabled', link: '' }],
    [403, g(403, 'Request had insufficient authentication scopes.', [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }]), { kind: 'auth', link: '' }],
    [401, g(401, 'Request had invalid authentication credentials.'), { kind: 'auth', link: '' }],
    [404, g(404, 'Requested entity was not found.'), { kind: 'not_found', link: '' }],
    [429, g(429, 'Quota exceeded'), { kind: 'quota', link: '' }],
    [503, 'Service Unavailable', { kind: 'server', link: '' }],
    [400, g(400, 'Invalid argument'), { kind: 'other', link: '' }],
    [403, '<html>', { kind: 'other', link: '' }],
  ];
  for (const [code, body, want] of table) assert.deepEqual(classifyApiError(code, body), want, `${code} ${body.slice(0, 40)}`);
});

test('안내 문구: 모든 종류에 고정 문구가 있고, 꺼짐 안내는 켜는 곳을 말한다', () => {
  for (const k of ['ok', 'user_disabled', 'project_disabled', 'auth', 'not_found', 'quota', 'server', 'network', 'other']) assert.equal(typeof API_GUIDE[k], 'string', k);
  assert.match(API_GUIDE.user_disabled, /Google Apps Script API/);
  assert.match(apiStateDetail(undefined), /설정을 한 번 켭니다/);
  assert.match(apiStateDetail('ok'), /준비됨/);
  for (const r of ['unreachable', 'not_published', 'no_verifier', 'signature', 'changed', 'hash', 'format']) assert.equal(typeof releaseProblemText(r), 'string');
});

test('makePending·parsePending: 마무리할 업데이트 기록', () => {
  assert.deepEqual(parsePending(makePending('0.2.0', 7, true, 1000)), { version: '0.2.0', versionNumber: 7, needsAuth: true, at: 1000 });
  assert.deepEqual(parsePending(makePending('0.2.0', null, false, 5)), { version: '0.2.0', versionNumber: null, needsAuth: false, at: 5 });
  for (const bad of [null, '', '{', '{"version":"x"}', '[]']) assert.equal(parsePending(bad), null, String(bad));
});
