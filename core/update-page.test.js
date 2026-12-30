// 서버 업데이트 페이지의 순서와 규칙 (core/update-page.js) 표 시험. 구글 API와 공개 페이지는 가짜, 서명은 Node WebCrypto와 일회용 키.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, createHash, webcrypto } from 'node:crypto';
import {
  API_BASE, API_TEXT, TARGET_FILES, UPDATE_SCOPES, USER_SETTINGS_URL,
  OWNER_API_TEXT, OWNER_MANUAL_DEPLOY_TEXT, planRun, versionDescription,
  applyUpdate, apiText, bundleProblemText, checkTarget, classifyApiError, deploymentUpdateBody, loadServerBundle, makeScriptApi, newUpdateState, preflight, soleWebAppDeployment,
} from './update-page.js';
import { REQUIRED_FILES, REQUIRED_SCOPES } from './server-update.js';

const subtle = webcrypto.subtle;
const enc = (t) => new Uint8Array(Buffer.from(t, 'utf8'));
const decode = (b) => Buffer.from(b).toString('utf8');

function keyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  return { privateKey, pub: Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64') };
}
const K = keyPair();
const OTHER = keyPair();

const APPS = (scopes = [...REQUIRED_SCOPES]) => JSON.stringify({ timeZone: 'Asia/Seoul', runtimeVersion: 'V8', oauthScopes: scopes, webapp: { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' } });
const FILES = (version = '0.3.0') => JSON.stringify({ format: 1, kind: 'server', version, files: REQUIRED_FILES.map((name) => (name === 'appsscript' ? { name, type: 'JSON', source: APPS() } : { name, type: name.endsWith('Page') ? 'HTML' : 'SERVER_JS', source: '// ' + name })) });

function site({ key = K, version = '0.3.0', files = FILES(version), tamper = false } = {}) {
  const manifest = JSON.stringify({ format: 1, kind: 'server', version, api: 1, changes: ['새 기능'], files: { 'files.json': { sha256: createHash('sha256').update(files).digest('base64'), size: Buffer.byteLength(files) } } });
  const sig = sign('sha256', Buffer.from(manifest), { key: key.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64') + '\n';
  return { 'manifest.json': manifest, 'manifest.sig': sig, 'files.json': tamper ? files + ' ' : files };
}
const DIR = 'https://example.test/chilpari/server1/';
const fetcher = (files) => async (url) => {
  assert.ok(url.startsWith(DIR), url);
  const name = url.slice(DIR.length);
  if (!(name in files)) throw Object.assign(new Error('404'), { status: 404 });
  return enc(files[name]);
};
const load = (files, over = {}) => loadServerBundle({ fetchBytes: fetcher(files), decode, subtle, publicKey: K.pub, dir: DIR, currentVersion: '0.2.0', ...over });

test('loadServerBundle: 서명·해시가 맞으면 버전·요약·파일·권한', async () => {
  const b = await load(site());
  assert.equal(b.ok, true);
  assert.equal(b.version, '0.3.0');
  assert.deepEqual(b.changes, ['새 기능']);
  assert.equal(b.newer, true);
  assert.equal(b.files[0].name, 'appsscript');
  assert.deepEqual(b.scopes, [...REQUIRED_SCOPES]);
  assert.equal((await load(site({ version: '0.2.0' }))).newer, false, '같은 버전이면 최신');
});

test('loadServerBundle: 틀리면 쓰지 않는다 (표)', async () => {
  const noSig = site();
  delete noSig['manifest.sig'];
  const table = [
    [site({ key: OTHER }), {}, 'signature', '다른 키로 서명'],
    [site({ tamper: true }), {}, 'hash', '묶음이 목록과 다름'],
    [{}, {}, 'not_published', '아직 없음'],
    [noSig, {}, 'not_published', '서명 파일 없음'],
    [site(), { subtle: undefined }, 'no_crypto', 'WebCrypto 없음'],
    [site(), { publicKey: '' }, 'no_key', '공개키 자리표시자'],
    [site({ files: FILES('0.4.0') }), {}, 'format', '묶음 버전이 목록과 다름'],
  ];
  for (const [files, over, reason, name] of table) assert.deepEqual(await load(files, over), { ok: false, reason }, name);
  const broken = await loadServerBundle({ fetchBytes: async () => { throw new Error('net'); }, decode, subtle, publicKey: K.pub, dir: DIR, currentVersion: '0.2.0' });
  assert.deepEqual(broken, { ok: false, reason: 'unreachable' });
  for (const r of ['unreachable', 'not_published', 'no_crypto', 'no_key', 'signature', 'hash', 'format']) assert.equal(typeof bundleProblemText(r), 'string');
});

test('classifyApiError: 구글 오류 → 종류 (표)', () => {
  const g = (code, message, details) => JSON.stringify({ error: { code, message, details } });
  const table = [
    [403, g(403, 'User has not enabled the Apps Script API. Enable it by visiting https://script.google.com/home/usersettings then retry.'), 'user_disabled'],
    [403, g(403, 'Apps Script API has not been used in project 123 before or it is disabled.', [{ reason: 'SERVICE_DISABLED' }]), 'service_disabled'],
    [403, g(403, 'Request had insufficient authentication scopes.', [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }]), 'auth'],
    [401, g(401, 'Request had invalid authentication credentials.'), 'auth'],
    [403, g(403, 'The caller does not have permission'), 'permission'],
    [404, g(404, 'Requested entity was not found.'), 'not_found'],
    [429, g(429, 'Quota exceeded'), 'quota'],
    [503, 'Service Unavailable', 'server'],
    [400, g(400, 'Invalid argument'), 'other'],
  ];
  for (const [code, body, want] of table) assert.equal(classifyApiError(code, body), want, `${code} ${body.slice(0, 40)}`);
  for (const k of ['user_disabled', 'service_disabled', 'auth', 'permission', 'not_found', 'not_chilpari', 'quota', 'server', 'network', 'other', 'deploy_none', 'deploy_ambiguous', 'deploy_not_webapp', 'deploy_list_bad']) assert.equal(typeof API_TEXT[k], 'string', k);
  assert.equal(apiText('??'), API_TEXT.other);
  assert.equal(USER_SETTINGS_URL, 'https://script.google.com/home/usersettings');
  assert.deepEqual([...UPDATE_SCOPES], ['https://www.googleapis.com/auth/script.projects', 'https://www.googleapis.com/auth/script.deployments']);
});

test('makeScriptApi: 이 스크립트 경로에만, 토큰은 머리말로, 쿠키·Referer 없음', async () => {
  const seen = [];
  const fetch = async (url, init) => {
    seen.push({ url, init });
    if (url.endsWith('/bad')) return { status: 403, text: async () => JSON.stringify({ error: { message: 'User has not enabled the Apps Script API.' } }) };
    if (url.endsWith('/net')) throw new Error('offline');
    return { status: 200, text: async () => '{"a":1}' };
  };
  const api = makeScriptApi({ fetch, token: 'tok', scriptId: 'SID_123' });
  assert.deepEqual(await api('GET', '/content'), { ok: true, json: { a: 1 } });
  assert.deepEqual(await api('PUT', '/bad', { x: 1 }), { ok: false, kind: 'user_disabled' });
  assert.deepEqual(await api('GET', '/net'), { ok: false, kind: 'network' });
  assert.equal(seen[0].url, API_BASE + 'SID_123/content');
  assert.deepEqual(seen[0].init.headers, { Authorization: 'Bearer tok' });
  assert.equal(seen[0].init.credentials, 'omit');
  assert.equal(seen[0].init.referrerPolicy, 'no-referrer');
  assert.equal(seen[0].init.body, undefined);
  assert.equal(seen[1].init.headers['Content-Type'], 'application/json');
  assert.equal(seen[1].init.body, '{"x":1}');
});

test('checkTarget: 칠팔이 서버 파일이 모두 있어야 덮어쓴다', () => {
  const content = (names) => ({ files: names.map((name) => ({ name, source: name === 'appsscript' ? APPS() : '' })) });
  assert.deepEqual(checkTarget(content(TARGET_FILES)), { ok: true, appsscript: APPS() });
  assert.deepEqual(checkTarget(content(['appsscript', 'Code'])), { ok: false }, '다른 스크립트');
  assert.deepEqual(checkTarget({}), { ok: false });
});

// 가짜 Apps Script API
const WEB = (id, versionNumber, type = 'WEB_APP') => ({ deploymentId: id, deploymentConfig: { scriptId: 'SID', versionNumber, manifestFileName: 'appsscript', description: '처음 배포' }, entryPoints: [{ entryPointType: type }] });
function fakeApi({ currentScopes = [...REQUIRED_SCOPES], fail = {}, deployments = [WEB('D1', 3)], target = TARGET_FILES } = {}) {
  const st = { calls: [], content: null, versions: 0, put: {} };
  const api = async (method, path, body) => {
    st.calls.push(`${method} ${path}`);
    const key = `${method} ${path}`;
    if (fail[key]) {
      const kind = typeof fail[key] === 'function' ? fail[key]() : fail[key];
      if (kind) return { ok: false, kind };
    }
    if (key === 'GET /content') return { ok: true, json: { files: target.map((name) => ({ name, source: name === 'appsscript' ? APPS(currentScopes) : '' })) } };
    if (key === 'PUT /content') { st.content = body; return { ok: true, json: body }; }
    if (key === 'POST /versions') { st.versions++; return { ok: true, json: { versionNumber: 10 + st.versions } }; }
    if (key === 'GET /deployments?pageSize=50') return { ok: true, json: { deployments } };
    const m = /^\/deployments\/(.+)$/.exec(path);
    if (m && method === 'GET') {
      const d = deployments.find((x) => x.deploymentId === decodeURIComponent(m[1]));
      return d ? { ok: true, json: d } : { ok: false, kind: 'not_found' };
    }
    if (m && method === 'PUT') { st.put[decodeURIComponent(m[1])] = body; return { ok: true, json: {} }; }
    return { ok: false, kind: 'other' };
  };
  return { st, api };
}
const BUNDLE = { version: '0.3.0', files: [{ name: 'appsscript', type: 'JSON', source: APPS() }, { name: 'Code', type: 'SERVER_JS', source: '//' }], scopes: [...REQUIRED_SCOPES] };

test('preflight: 새 권한 목록, 칠팔이가 아니면 거절, API 오류는 그대로', async () => {
  assert.deepEqual(await preflight(fakeApi().api, BUNDLE), { ok: true, added: [] });
  assert.deepEqual(await preflight(fakeApi({ currentScopes: ['https://www.googleapis.com/auth/spreadsheets'] }).api, BUNDLE), { ok: true, added: ['https://www.googleapis.com/auth/script.external_request'] });
  assert.deepEqual(await preflight(fakeApi({ target: ['appsscript'] }).api, BUNDLE), { ok: false, kind: 'not_chilpari' });
  assert.deepEqual(await preflight(fakeApi({ fail: { 'GET /content': 'user_disabled' } }).api, BUNDLE), { ok: false, kind: 'user_disabled' });
});

test('applyUpdate: 내용 → 버전 → 배포(설정은 그대로, versionNumber만)', async () => {
  const { st, api } = fakeApi({ deployments: [WEB('D1', 3), WEB('D2', 2)] });
  const steps = [];
  const state = newUpdateState();
  const r = await applyUpdate({ api, scriptId: 'SID', bundle: BUNDLE, deploymentIds: ['D1', 'D2'], state, onStep: (s) => steps.push(s) });
  assert.deepEqual(r, { ok: true, done: true, versionNumber: 11 });
  assert.deepEqual(st.content, { scriptId: 'SID', files: BUNDLE.files });
  assert.deepEqual(st.put.D1, { deploymentConfig: { scriptId: 'SID', versionNumber: 11, manifestFileName: 'appsscript', description: '처음 배포' } });
  assert.equal(st.put.D2.deploymentConfig.versionNumber, 11);
  assert.deepEqual(st.calls, ['PUT /content', 'POST /versions', 'GET /deployments/D1', 'PUT /deployments/D1', 'GET /deployments/D2', 'PUT /deployments/D2']);
  assert.deepEqual([...new Set(steps)], ['content', 'version', 'deploy']);
});

test('applyUpdate: 배포 ID를 모르면 웹앱 배포가 하나뿐일 때만 그것', async () => {
  const one = fakeApi({ deployments: [{ deploymentId: 'HEAD', deploymentConfig: { scriptId: 'SID' }, entryPoints: [{ entryPointType: 'WEB_APP' }] }, WEB('D1', 3), WEB('LIB', 1, 'EXECUTION_API')] });
  assert.equal((await applyUpdate({ api: one.api, scriptId: 'SID', bundle: BUNDLE, deploymentIds: [], state: newUpdateState() })).done, true);
  assert.equal(one.st.put.D1.deploymentConfig.versionNumber, 11);
  const two = fakeApi({ deployments: [WEB('D1', 3), WEB('D2', 3)] });
  const r = await applyUpdate({ api: two.api, scriptId: 'SID', bundle: BUNDLE, deploymentIds: [], state: newUpdateState() });
  assert.deepEqual(r, { ok: false, step: 'deploy', kind: 'deploy_ambiguous' });
  assert.deepEqual(two.st.put, {});
});

test('applyUpdate: 실패와 다시 하기 — 끝난 단계는 건너뛴다(내용은 다시 바꾸지 않는다)', async () => {
  let deployFails = true;
  const { st, api } = fakeApi({ fail: { 'PUT /deployments/D1': () => (deployFails ? 'server' : null) } });
  const state = newUpdateState();
  const r1 = await applyUpdate({ api, scriptId: 'SID', bundle: BUNDLE, deploymentIds: ['D1'], state });
  assert.deepEqual(r1, { ok: false, step: 'deploy', kind: 'server' });
  assert.equal(state.contentDone, true);
  assert.equal(state.versionNumber, 11);
  deployFails = false;
  st.calls.length = 0;
  const r2 = await applyUpdate({ api, scriptId: 'SID', bundle: BUNDLE, deploymentIds: ['D1'], state });
  assert.deepEqual(r2, { ok: true, done: true, versionNumber: 11 });
  assert.deepEqual(st.calls, ['GET /deployments/D1', 'PUT /deployments/D1'], '내용·버전은 다시 하지 않는다');

  const c = fakeApi({ fail: { 'PUT /content': 'permission' } });
  const s3 = newUpdateState();
  assert.deepEqual(await applyUpdate({ api: c.api, scriptId: 'SID', bundle: BUNDLE, deploymentIds: ['D1'], state: s3 }), { ok: false, step: 'content', kind: 'permission' });
  assert.equal(s3.contentDone, false, '아무것도 바뀌지 않았다');

  let versionFails = true;
  const v = fakeApi({ fail: { 'POST /versions': () => (versionFails ? 'quota' : null) } });
  const s4 = newUpdateState();
  assert.equal((await applyUpdate({ api: v.api, scriptId: 'SID', bundle: BUNDLE, deploymentIds: ['D1'], state: s4 })).step, 'version');
  versionFails = false;
  v.st.calls.length = 0;
  assert.equal((await applyUpdate({ api: v.api, scriptId: 'SID', bundle: BUNDLE, deploymentIds: ['D1'], state: s4 })).done, true);
  assert.equal(v.st.calls[0], 'POST /versions');
});

test('applyUpdate: 새 권한(hold)이면 버전까지만 만들고, 다시 부르면 배포만 옮긴다', async () => {
  const { st, api } = fakeApi();
  const state = newUpdateState();
  assert.deepEqual(await applyUpdate({ api, scriptId: 'SID', bundle: BUNDLE, deploymentIds: ['D1'], state, hold: true }), { ok: true, hold: true, versionNumber: 11 });
  assert.deepEqual(st.put, {}, '승인 전에는 웹앱을 옮기지 않는다');
  st.calls.length = 0;
  assert.equal((await applyUpdate({ api, scriptId: 'SID', bundle: BUNDLE, deploymentIds: ['D1'], state })).done, true);
  assert.deepEqual(st.calls, ['GET /deployments/D1', 'PUT /deployments/D1']);
});

test('deploymentUpdateBody·soleWebAppDeployment: 웹앱이고 버전이 정해진 배포만', () => {
  assert.equal(deploymentUpdateBody(WEB('D', 1, 'EXECUTION_API'), 2), null);
  assert.equal(deploymentUpdateBody({ deploymentId: 'H', deploymentConfig: {}, entryPoints: [{ entryPointType: 'WEB_APP' }] }, 2), null, 'HEAD');
  assert.equal(deploymentUpdateBody(WEB('D', 1), 0), null);
  assert.deepEqual(soleWebAppDeployment({ deployments: [WEB('A', 1)] }), { ok: true, targets: ['A'] });
  assert.deepEqual(soleWebAppDeployment({}), { ok: false, reason: 'none' });
  assert.deepEqual(soleWebAppDeployment(null), { ok: false, reason: 'list_bad' });
});

// ---------- 모드: 서버 업데이트 / 담당자 바꾸기 (docs/design-handover.md 3-2) ----------

test('planRun: 모드와 묶음 상태에 따라 할 일 (표)', () => {
  const NEWER = { ok: true, newer: true };
  const SAME = { ok: true, newer: false };
  const NONE = { ok: false, reason: 'not_published' };
  const table = [
    // [모드, 묶음, 결과]
    ['update', NEWER, { run: true, content: true }],
    ['update', SAME, { run: false, reason: 'latest' }],
    ['update', NONE, { run: false, reason: 'bundle' }],
    ['update', null, { run: false, reason: 'bundle' }],
    ['owner', NEWER, { run: true, content: true }], // 새 주인 한 번의 로그인으로 업데이트까지
    ['owner', SAME, { run: true, content: false }], // 이미 최신: 새 버전 → 배포만
    ['owner', NONE, { run: true, content: false }], // 묶음을 못 받아도 담당자 바꾸기는 한다
    ['owner', { ok: false, reason: 'signature' }, { run: true, content: false }], // 서명이 틀린 묶음은 쓰지 않는다
    ['other', NEWER, { run: false, reason: 'mode' }],
  ];
  for (const [mode, bundle, want] of table) assert.deepEqual(planRun(mode, bundle), want, `${mode} ${JSON.stringify(bundle)}`);
  assert.equal(versionDescription('owner', '0.2.1'), '칠팔이 0.2.1 담당자 바꾸기');
  assert.equal(versionDescription('update', '0.3.0'), '칠팔이 0.3.0');
});

test('apiText: 담당자 바꾸기 모드는 "새 주인 계정"으로 안내하고, 나머지는 같은 문구', () => {
  assert.equal(apiText('permission', 'owner'), OWNER_API_TEXT.permission);
  assert.match(apiText('permission', 'owner'), /새 주인/);
  assert.equal(apiText('permission'), API_TEXT.permission);
  assert.equal(apiText('user_disabled', 'owner'), API_TEXT.user_disabled);
  assert.equal(apiText('nope', 'owner'), API_TEXT.other);
  assert.match(OWNER_MANUAL_DEPLOY_TEXT, /새 버전/);
});

test('preflight: 내용을 바꾸지 않으면(묶음 null) 새 권한이 없고, 칠팔이가 아니면 거절', async () => {
  assert.deepEqual(await preflight(fakeApi({ currentScopes: ['https://www.googleapis.com/auth/spreadsheets'] }).api, null), { ok: true, added: [] });
  assert.deepEqual(await preflight(fakeApi({ target: ['appsscript'] }).api, null), { ok: false, kind: 'not_chilpari' });
});

test('applyUpdate 담당자 바꾸기(content: false): 내용은 올리지 않고 새 버전 → 같은 배포만', async () => {
  const { st, api } = fakeApi({ deployments: [WEB('D1', 3)] });
  const steps = [];
  const r = await applyUpdate({ api, scriptId: 'SID', bundle: null, deploymentIds: ['D1'], state: newUpdateState(), content: false, description: versionDescription('owner', '0.2.1'), onStep: (s) => steps.push(s) });
  assert.deepEqual(r, { ok: true, done: true, versionNumber: 11 });
  assert.equal(st.content, null, '내용을 바꾸지 않는다');
  assert.deepEqual(st.calls, ['POST /versions', 'GET /deployments/D1', 'PUT /deployments/D1']);
  assert.equal(st.put.D1.deploymentConfig.versionNumber, 11);
  assert.deepEqual([...new Set(steps)], ['version', 'deploy']);
  // 배포 ID를 모르면 웹앱 배포가 하나뿐일 때만
  const one = fakeApi({ deployments: [WEB('D1', 3)] });
  assert.equal((await applyUpdate({ api: one.api, scriptId: 'SID', bundle: null, deploymentIds: [], state: newUpdateState(), content: false, description: 'x' })).done, true);
  assert.deepEqual(one.st.calls, ['POST /versions', 'GET /deployments?pageSize=50', 'GET /deployments/D1', 'PUT /deployments/D1']);
  // 권한이 없는 계정(편집자가 아님): 버전에서 멈추고 아무것도 바뀌지 않았다
  const no = fakeApi({ fail: { 'POST /versions': 'permission' } });
  assert.deepEqual(await applyUpdate({ api: no.api, scriptId: 'SID', bundle: null, deploymentIds: ['D1'], state: newUpdateState(), content: false, description: 'x' }), { ok: false, step: 'version', kind: 'permission' });
  assert.deepEqual(no.st.put, {});
});
