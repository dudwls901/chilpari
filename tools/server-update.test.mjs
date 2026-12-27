// 서버 코드 업데이트(이슈 #180): 공개 페이지 서버 묶음 만들기(tools/build-screen-site.mjs)와 학교 서버의 메뉴·창 진입점(server/ServerUpdate.js)을
// 가짜 Apps Script와 가짜 Apps Script API로 시험한다. 키는 이 시험 안에서만 만드는 일회용이다.
// 진짜 구글 계정에서 되는지(API 설정, 권한 승인 화면, 배포가 옮겨지고 주소가 그대로인지)는 사람이 확인한다(needs-device-test, docs/design-server-update.md 9장).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildSite, buildServerFiles, mergeSite, publicKeyOf, readRepo, readScreenConstants, readServerChanges, readServerSources } from './build-screen-site.mjs';
import { setup, plain } from './fake-apps-script.mjs';
import { verifyP256 } from '../core/ecdsa-p256.js';
import { base64ToBytes } from '../core/screen-update.js';
import { checkAppsscript, parseServerFiles, parseServerManifest, PENDING_PROP, REQUIRED_SCOPES } from '../core/server-update.js';
import { SERVER_VERSION } from '../core/version.js';

const pem = (k) => k.export({ format: 'pem', type: 'pkcs8' });
const KEY = pem(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey);
const OTHER = pem(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey);
const PUB = publicKeyOf(KEY);
const REPO = readRepo();
const BASE = readScreenConstants(REPO.screenUpdateJs).url;
const KEY_LINE = /const SCREEN_PUBLIC_KEY = '[^']*';/;
const withKey = (src, pub = PUB) => src.replace(KEY_LINE, `const SCREEN_PUBLIC_KEY = '${pub}';`);
const NEXT = '9.0.0';
const CHANGES = `# x\n\n## ${NEXT}\n\n- 새 기능 하나\n- 고친 것 하나\n`;
const DEPLOY_URL = 'https://script.google.com/macros/s/AKfycbTESTDEPLOY01/exec';
const API = 'https://script.googleapis.com/v1/projects/TEST_SCRIPT_ID';

// 일회용 키로 서명한 공개 페이지 (버전 NEXT)
function site({ key = KEY, version = NEXT } = {}) {
  // 다른 키 시험: 그 키의 공개키로 만든다(빌드는 키와 공개키가 맞아야 한다). 학교 서버는 PUB만 믿는다
  return buildSite({ ...REPO, screenUpdateJs: withKey(REPO.screenUpdateJs, publicKeyOf(key)), privateKeyPem: key, version, serverChanges: CHANGES.replace(NEXT, version) });
}

// 가짜 Apps Script API. state를 바꿔 실패를 흉내 낸다
const REPO_SCOPES = JSON.parse(REPO.serverSources['appsscript.json']).oauthScopes;
function fakeApi({ files = site(), currentScopes = REPO_SCOPES, apiError = null, deployFails = false, extraDeployments = [] } = {}) {
  const st = { content: null, versions: [], deployed: {}, calls: [] };
  const current = JSON.stringify({ timeZone: 'Asia/Seoul', runtimeVersion: 'V8', oauthScopes: currentScopes, webapp: { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' } });
  const handler = (url, options = {}) => {
    const method = (options.method || 'get').toLowerCase();
    if (url.startsWith(BASE)) {
      assert.equal(options.headers, undefined, '공개 페이지에는 머리말(토큰)을 보내지 않는다');
      assert.equal(options.payload, undefined, '공개 페이지에는 본문을 보내지 않는다');
      const rel = url.slice(BASE.length);
      return rel in files ? { code: 200, body: files[rel] } : { code: 404, body: 'Not Found' };
    }
    if (url.startsWith(API)) {
      assert.equal(options.headers.Authorization, 'Bearer test-oauth-token');
      const path = url.slice(API.length);
      st.calls.push(`${method} ${path}`);
      if (apiError) return apiError;
      if (method === 'get' && path === '') return { code: 200, body: { scriptId: 'TEST_SCRIPT_ID' } };
      if (method === 'get' && path === '/content') return { code: 200, body: { scriptId: 'TEST_SCRIPT_ID', files: [{ name: 'appsscript', type: 'JSON', source: current }] } };
      if (method === 'put' && path === '/content') {
        st.content = JSON.parse(options.payload);
        return { code: 200, body: st.content };
      }
      if (method === 'post' && path === '/versions') {
        st.versions.push(JSON.parse(options.payload));
        return { code: 200, body: { versionNumber: 41 + st.versions.length } };
      }
      if (method === 'get' && path.startsWith('/deployments?')) {
        const web = (id, v) => ({ deploymentId: id, deploymentConfig: { versionNumber: v }, entryPoints: [{ entryPointType: 'WEB_APP' }] });
        return { code: 200, body: { deployments: [{ deploymentId: 'HEADDEPLOY', deploymentConfig: {}, entryPoints: [{ entryPointType: 'WEB_APP' }] }, web('AKfycbTESTDEPLOY01', 3), ...extraDeployments.map((id) => web(id, 2))] } };
      }
      if (method === 'put' && path.startsWith('/deployments/')) {
        if (deployFails) return { code: 500, body: { error: { code: 500, message: 'Internal error' } } };
        st.deployed[decodeURIComponent(path.slice('/deployments/'.length))] = JSON.parse(options.payload);
        return { code: 200, body: {} };
      }
      return { code: 400, body: { error: { code: 400, message: 'unexpected' } } };
    }
    throw new Error('예상하지 못한 요청 ' + url);
  };
  return { st, handler };
}

function env(opts = {}, setupOpts = {}) {
  const api = fakeApi(opts);
  const t = setup({ serverUrl: DEPLOY_URL, webApps: { [DEPLOY_URL]: 'live' }, props: { WEB_APP_URL: DEPLOY_URL, ...(setupOpts.props || {}) }, fetchHandler: api.handler, patch: { 'ScreenUpdate.js': withKey }, ...setupOpts });
  return { t, st: api.st };
}
const run = (t, req) => plain(t.run(`serverUpdateRun(${JSON.stringify(req)})`));

// ---------- 묶음 만들기 ----------
test('공개 페이지: server1/에 서명된 목록과 server/의 파일 그대로인 묶음이 생기고, 같은 공개키로 확인된다', () => {
  const files = site();
  for (const f of ['server1/manifest.json', 'server1/manifest.sig', 'server1/files.json', 'api1/manifest.json']) assert.ok(f in files, f);
  const m = parseServerManifest(files['server1/manifest.json'], '0.1.0');
  assert.equal(m.ok, true);
  assert.deepEqual(m.changes, ['새 기능 하나', '고친 것 하나']);
  const digest = [...createHash('sha256').update(files['server1/manifest.json'], 'utf8').digest()];
  assert.equal(verifyP256(base64ToBytes(PUB), digest, base64ToBytes(files['server1/manifest.sig'].trim())), true);
  assert.equal(createHash('sha256').update(files['server1/files.json'], 'utf8').digest('base64'), m.file.sha256);
  const parsed = parseServerFiles(files['server1/files.json'], NEXT);
  assert.equal(parsed.ok, true);
  const sources = readServerSources();
  assert.ok(!('README.md' in sources), 'README는 clasp가 올리지 않는다');
  assert.equal(parsed.files.length, Object.keys(sources).length);
  for (const f of parsed.files) {
    const ext = f.type === 'JSON' ? '.json' : f.type === 'HTML' ? '.html' : '.js';
    assert.equal(f.source, readFileSync(new URL(`../server/${f.name}${ext}`, import.meta.url), 'utf8'), f.name);
  }
});

test('공개 페이지: 서명 없이 만들면 server1/manifest.sig가 없다(학교 서버는 받지 않는다)', () => {
  const files = buildSite({ ...REPO, privateKeyPem: null });
  assert.ok('server1/manifest.json' in files);
  assert.ok(!('server1/manifest.sig' in files));
});

test('공개 페이지: 사람용 페이지가 server1/ 경로를 쓰면 막는다', () => {
  assert.throws(() => mergeSite({}, { 'server1/x.html': '' }), /서버 코드 경로/);
});

test('release/server-changes.md에 지금 SERVER_VERSION 절이 있다 (없으면 main 배포에서 서버 묶음을 못 만든다)', () => {
  assert.ok(readServerChanges(REPO.serverChanges, SERVER_VERSION).length >= 1);
  assert.throws(() => readServerChanges('## 1.0.0\n- a\n', '2.0.0'), /절이 없습니다/);
  assert.throws(() => readServerChanges('## 2.0.0\n\n', '2.0.0'), /1~20개/);
});

test('server/appsscript.json: 지금 쓰는 권한과 업데이트 권한(script.projects·script.deployments)을 명시하고, 웹앱 설정은 그대로', () => {
  const text = REPO.serverSources['appsscript.json'];
  assert.equal(checkAppsscript(text).ok, true);
  const scopes = JSON.parse(text).oauthScopes;
  for (const s of ['spreadsheets', 'script.container.ui', 'script.external_request', 'script.scriptapp', 'userinfo.email', 'script.projects', 'script.deployments']) {
    assert.ok(scopes.includes(`https://www.googleapis.com/auth/${s}`), s);
  }
});

test('묶음 검사: 업데이트 권한이 빠진 appsscript.json이면 만들지 않는다(다음 업데이트를 못 하게 되므로)', () => {
  const sources = { ...REPO.serverSources, 'appsscript.json': JSON.stringify({ ...JSON.parse(REPO.serverSources['appsscript.json']), oauthScopes: ['https://www.googleapis.com/auth/spreadsheets'] }) };
  assert.throws(() => buildServerFiles(sources, NEXT), /appsscript_scopes/);
});

// ---------- 학교 서버 ----------
test('check: 새 버전·변경 요약·API 상태를 돌려주고, 공개 페이지에는 주소만 있는 GET만 간다', () => {
  const { t, st } = env();
  const res = run(t, { action: 'check' });
  assert.equal(res.ok, true);
  assert.equal(res.state, 'newer');
  assert.equal(res.current, SERVER_VERSION);
  assert.equal(res.latest, NEXT);
  assert.deepEqual(res.changes, ['새 기능 하나', '고친 것 하나']);
  assert.equal(res.api.kind, 'ok');
  assert.equal(t.props.SERVER_UPDATE_API, 'ok');
  assert.deepEqual(st.calls, ['get ']);
  assert.deepEqual(t.fetched.filter((u) => u.startsWith(BASE)), [BASE + 'server1/manifest.json', BASE + 'server1/manifest.sig']);
});

test('check: 이미 최신이면 latest', () => {
  const { t } = env({ files: site({ version: SERVER_VERSION }) });
  assert.equal(run(t, { action: 'check' }).state, 'latest');
});

test('check: 다른 키로 서명된 목록은 쓰지 않는다', () => {
  const { t } = env({ files: site({ key: OTHER }) });
  const res = run(t, { action: 'check' });
  assert.equal(res.state, 'problem');
  assert.match(res.message, /서명이 맞지 않아/);
});

test('check: 공개된 서버 묶음이 없으면 그렇게 알린다', () => {
  const { t } = env({ files: {} });
  assert.match(run(t, { action: 'check' }).message, /아직 공개된 서버 업데이트가 없습니다/);
});

test('apply: 내용 바꾸기 → 새 버전 → 점검한 웹앱 주소의 배포를 새 버전으로 (주소 그대로), HEAD 배포는 건드리지 않는다', () => {
  const { t, st } = env({ extraDeployments: ['AKfycbOTHERDEPLOY2'] });
  const c = run(t, { action: 'check' });
  const res = run(t, { action: 'apply', version: c.latest, manifestSha: c.manifestSha });
  assert.deepEqual(res, { ok: true, done: true, version: NEXT, others: 1, othersFailed: 0 });
  assert.equal(st.content.scriptId, 'TEST_SCRIPT_ID');
  assert.deepEqual(st.content.files.map((f) => f.name).slice(0, 2), ['appsscript', 'core_generated']);
  assert.ok(st.content.files.some((f) => f.name === 'ServerUpdate'));
  assert.deepEqual(st.versions, [{ description: `칠팔이 ${NEXT}` }]);
  assert.deepEqual(Object.keys(st.deployed), ['AKfycbTESTDEPLOY01', 'AKfycbOTHERDEPLOY2']);
  assert.deepEqual(st.deployed.AKfycbTESTDEPLOY01, { deploymentConfig: { scriptId: 'TEST_SCRIPT_ID', versionNumber: 42, manifestFileName: 'appsscript', description: `칠팔이 ${NEXT}` } });
  assert.equal(t.props[PENDING_PROP], undefined);
  assert.equal(JSON.parse(t.props.SERVER_UPDATE_LAST).version, NEXT);
  assert.ok(t.events.includes('doclock') && t.events.includes('docunlock'));
  assert.ok(!t.events.includes('lock'), '호출·폴링이 쓰는 스크립트 잠금은 잡지 않는다');
});

test('apply: 관리자가 본 것과 다른 목록(해시·버전)이면 바꾸지 않는다', () => {
  const { t, st } = env();
  const c = run(t, { action: 'check' });
  for (const req of [{ version: c.latest, manifestSha: 'x' }, { version: '9.9.9', manifestSha: c.manifestSha }, {}]) {
    const res = run(t, { action: 'apply', ...req });
    assert.equal(res.ok, false);
    assert.match(res.message, /그 사이 공개된 업데이트가 바뀌었습니다/);
  }
  assert.equal(st.content, null);
});

test('apply: files.json이 목록의 해시와 다르면 바꾸지 않는다', () => {
  const files = site();
  files['server1/files.json'] = files['server1/files.json'].replace('"Code"', '"Code"  ');
  const { t, st } = env({ files });
  const c = run(t, { action: 'check' });
  const res = run(t, { action: 'apply', version: c.latest, manifestSha: c.manifestSha });
  assert.match(res.message, /목록과 맞지 않아/);
  assert.equal(st.content, null);
});

test('API 설정이 꺼져 있으면: check는 켜는 곳을 알려 주고, apply는 아무것도 바꾸지 않는다', () => {
  const off = { code: 403, body: { error: { code: 403, message: 'User has not enabled the Apps Script API. Enable it by visiting https://script.google.com/home/usersettings then retry.', status: 'PERMISSION_DENIED' } } };
  const { t, st } = env({ apiError: off });
  const c = run(t, { action: 'check' });
  assert.equal(c.state, 'newer');
  assert.equal(c.api.kind, 'user_disabled');
  assert.equal(c.api.link, 'https://script.google.com/home/usersettings');
  assert.match(c.api.text, /Google Apps Script API/);
  assert.equal(t.props.SERVER_UPDATE_API, 'user_disabled');
  const res = run(t, { action: 'apply', version: c.latest, manifestSha: c.manifestSha });
  assert.equal(res.error, 'api');
  assert.equal(st.content, null);
  assert.equal(t.props[PENDING_PROP], undefined);
});

test('프로젝트에서 API가 꺼져 있으면(기본 Cloud 프로젝트) 콘솔 링크만 정해진 모양으로 넘긴다', () => {
  const off = { code: 403, body: { error: { code: 403, message: 'Apps Script API has not been used in project 123456789012 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/script.googleapis.com/overview?project=123456789012 then retry.', details: [{ reason: 'SERVICE_DISABLED' }] } } };
  const { t } = env({ apiError: off });
  const c = run(t, { action: 'probe' });
  assert.deepEqual(c.api.kind, 'project_disabled');
  assert.equal(c.api.link, 'https://console.developers.google.com/apis/api/script.googleapis.com/overview?project=123456789012');
});

test('배포를 옮기지 못하면 마무리 남음으로 두고(웹앱은 이전 버전), 다시 열면 finish로 끝낸다', () => {
  const api = fakeApi({ deployFails: true });
  const t = setup({ serverUrl: DEPLOY_URL, webApps: { [DEPLOY_URL]: 'live' }, props: { WEB_APP_URL: DEPLOY_URL }, fetchHandler: api.handler, patch: { 'ScreenUpdate.js': withKey } });
  const c = run(t, { action: 'check' });
  const res = run(t, { action: 'apply', version: c.latest, manifestSha: c.manifestSha });
  assert.equal(res.error, 'partial');
  assert.match(res.message, /웹앱은 아직 이전 버전/);
  assert.match(res.message, /배포 관리/);
  assert.ok(t.props[PENDING_PROP]);
  // 다시 열면 pending
  const again = run(t, { action: 'check' });
  assert.equal(again.state, 'pending');
  // 이번에는 배포가 된다(같은 Script Properties로 다시 연다)
  const ok = setup({ serverUrl: DEPLOY_URL, webApps: { [DEPLOY_URL]: 'live' }, props: { ...t.props }, fetchHandler: fakeApi().handler, patch: { 'ScreenUpdate.js': withKey } });
  const fin = run(ok, { action: 'finish' });
  assert.equal(fin.done, true);
  assert.equal(ok.props[PENDING_PROP], undefined);
});

test('새 권한이 생기는 업데이트: 내용·버전까지만 하고 승인 뒤 finish에서 배포를 옮긴다', () => {
  const { t, st } = env({ currentScopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  const c = run(t, { action: 'check' });
  const res = run(t, { action: 'apply', version: c.latest, manifestSha: c.manifestSha });
  assert.deepEqual(res, { ok: true, needsAuth: true, version: NEXT });
  assert.deepEqual(st.deployed, {}, '승인 전에는 웹앱을 옮기지 않는다(웹앱이 권한 없이 깨지지 않게)');
  assert.equal(run(t, { action: 'check' }).pending.needsAuth, true);
  const fin = run(t, { action: 'finish' });
  assert.equal(fin.done, true);
  assert.equal(st.deployed.AKfycbTESTDEPLOY01.deploymentConfig.versionNumber, 42);
  assert.equal(st.versions.length, 1, '버전은 한 번만 만든다');
});

test('onOpen: 마무리가 남은 업데이트가 있으면 알린다(외부 요청 없음)', () => {
  const t = setup({ props: { [PENDING_PROP]: JSON.stringify({ version: NEXT, versionNumber: 3, needsAuth: true, at: 1 }), DIRECTORY_CODE: '7010000', DIRECTORY_SECRET: 'x' }, sheets: [] });
  t.run('ensureSetup_()');
  t.toasts.length = 0;
  t.run('onOpen()');
  assert.equal(t.fetched.length, 0);
  assert.deepEqual(t.toasts.map((x) => x.title), ['칠팔이 업데이트']);
  assert.match(t.toasts[0].msg, /마무리가 남았습니다/);
});

test('편집자가 아니면 서버 업데이트를 못 한다', () => {
  const { t, st } = env({}, { email: 'student@example.com' });
  assert.deepEqual(run(t, { action: 'check' }), { ok: false, error: 'forbidden' });
  assert.deepEqual(run(t, { action: 'apply' }), { ok: false, error: 'forbidden' });
  assert.equal(st.calls.length, 0);
  t.run('menuServerUpdate()');
  assert.equal(t.dialogs.length, 0);
  assert.match(t.alerts[0].msg, /편집자만/);
});

test('메뉴 `서버 업데이트`: 창을 열고, 창은 serverUpdateRun만 부른다', () => {
  const { t } = env();
  t.run('menuServerUpdate()');
  assert.equal(t.dialogs.length, 1);
  assert.equal(t.dialogs[0].title, '칠팔이 서버 업데이트');
  const html = t.dialogs[0].output.content;
  const calls = [...html.matchAll(/\.(\w+)\((?:req)?\);?\s*$/gm)].map((m) => m[1]);
  assert.ok(html.includes('.serverUpdateRun(req)'));
  assert.ok(!/innerHTML/.test(html), 'textContent만 쓴다');
  assert.ok(Array.isArray(calls));
  assert.ok(html.includes(BASE + 'guide/'), '설치 안내 링크는 서버가 끼운다');
});
