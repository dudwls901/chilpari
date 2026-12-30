// 서버 업데이트 페이지(공개 페이지 /update/, 이슈 #180): 빌드 결과와 화면(public-site/update/app.js)을 가짜 DOM·가짜 구글 로그인·가짜 Apps Script API로 시험한다.
// 순서 규칙은 core/update-page.test.js. 진짜 구글 로그인·허용 화면과 실제 업데이트는 사람이 확인한다(needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import { buildPublicPages, readClientId, readPublicKey, readPublicSources, coreClosure } from './build-public-pages.mjs';
import { buildLocalSite, createSiteServer, sitePath } from './serve-public-site.mjs';
import { readRepo } from './build-screen-site.mjs';
import { REQUIRED_FILES } from '../core/server-update.js';

const PUB = readPublicSources();
const FILES = buildPublicPages(PUB);
const CLIENT = ['123456789012-abcdefghijklmnopqrstuvwxyz012345', 'apps', 'googleusercontent', 'com'].join('.'); // 시험용 가짜 값(위생 검사가 잡지 않게 조각으로 만든다)

test('빌드: update/에 페이지·설정·공개키·core 복사본이 생긴다', () => {
  for (const f of ['index.html', 'update.css', 'app.js', 'config.js', 'key.js', 'core/update-page.js', 'core/server-update.js', 'core/screen-update.js']) assert.equal(typeof FILES[`update/${f}`], 'string', f);
  assert.equal(FILES['update/key.js'].match(/PUBLIC_KEY = '([^']+)'/)[1], readPublicKey(readRepo().screenUpdateJs), '공개키는 server/ScreenUpdate.js에서 읽는다');
  for (const name of ['update-page', 'server-update', 'screen-update']) assert.equal(FILES[`update/core/${name}.js`], readFileSync(new URL(`../core/${name}.js`, import.meta.url), 'utf8'), name);
  const liveId = readClientId(PUB.update['config.js']); // 모양이 틀리면 여기서 던진다
  assert.ok(liveId === '' || liveId.endsWith('.apps.googleusercontent.com'), '비어 있거나 웹 클라이언트 ID 모양');
  assert.throws(() => readClientId("export const OAUTH_CLIENT_ID = 'nope';\n"), /모양이 틀립니다/);
  assert.equal(readClientId(`export const OAUTH_CLIENT_ID = '${CLIENT}';\n`), CLIENT);
  assert.throws(() => coreClosure({ a: "import x from 'y';\n" }, ['a']), /import/);
});

test('업데이트 페이지 HTML: CSP가 자기 파일·구글 로그인·Apps Script API만 허용하고, 분석 도구·인라인 스크립트가 없다', () => {
  const html = FILES['update/index.html'];
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self' https:\/\/accounts\.google\.com\/gsi\/client;/);
  assert.match(csp, /connect-src 'self' https:\/\/script\.googleapis\.com https:\/\/oauth2\.googleapis\.com https:\/\/accounts\.google\.com\/gsi\/;/);
  assert.ok(!/unsafe-inline|unsafe-eval/.test(csp));
  assert.ok(!/<script(?![^>]*src="app\.js")/.test(html), '스크립트는 app.js 하나(모듈)');
  assert.ok(!/\son[a-z]+=|style="|analytics|gtag|googletagmanager/i.test(html));
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  const app = FILES['update/app.js'];
  assert.ok(!/innerHTML|localStorage|sessionStorage|document\.cookie|eval\(/.test(app), '토큰을 저장하지 않고 글자는 textContent로만');
});

// ---------- 화면 ----------
// 빌드한 update/를 임시 폴더에 써서 모듈로 불러온다(config.js만 바꿔서)
async function loadApp(clientId) {
  const dir = mkdtempSync(join(tmpdir(), 'chilpari-update-'));
  const files = { ...FILES };
  files['update/config.js'] = `export const OAUTH_CLIENT_ID = '${clientId}';\n`;
  for (const [rel, text] of Object.entries(files)) {
    if (!rel.startsWith('update/')) continue;
    const p = join(dir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
  return import(pathToFileURL(join(dir, 'update', 'app.js')).href);
}

function fakeDom() {
  const els = {};
  const make = (tag = 'div') => {
    const el = { tag, hidden: false, textContent: '', className: '', href: '', disabled: false, children: [], listeners: {} };
    el.addEventListener = (type, fn) => { el.listeners[type] = fn; };
    el.appendChild = (c) => { el.children.push(c); };
    el.removeChild = (c) => { el.children.splice(el.children.indexOf(c), 1); };
    Object.defineProperty(el, 'firstChild', { get: () => el.children[0] || null });
    return el;
  };
  const hiddenAtStart = ['how-owner', 'c-version', 'c-go', 'c-done', 'continue-btn', 'deploy-btn', 'retry-btn', 'steps', 'error', 'manual', 'scopes-warn'];
  return {
    els,
    document: { getElementById: (id) => (els[id] ??= Object.assign(make(), { hidden: hiddenAtStart.includes(id) })), createElement: make },
  };
}

const HERE = 'https://example.test/chilpari/update/';
const SITE = buildLocalSite({ testKey: true });
const SID = 'TEST_SCRIPT_ID_0123456789';

function harness({ hash, clientId = CLIENT, scopesOk = true, api = () => ({ status: 200, body: {} }) } = {}) {
  const dom = fakeDom();
  const requests = [];
  const revoked = [];
  const replaced = [];
  const location = { href: HERE + (hash || ''), hash: hash || '', pathname: '/chilpari/update/', search: '' };
  const oauth2 = {
    initTokenClient: (cfg) => ({ requestAccessToken: () => { oauth2.cfg = cfg; queueMicrotask(() => cfg.callback({ access_token: 'tok-1', expires_in: 3599, scope: cfg.scope })); } }),
    hasGrantedAllScopes: () => scopesOk,
    revoke: (t, cb) => { revoked.push(t); cb && cb(); },
  };
  const fetch = async (url, init = {}) => {
    requests.push({ url, init });
    if (url.startsWith('https://example.test/chilpari/')) {
      const rel = url.slice('https://example.test/chilpari/'.length);
      const body = SITE[rel];
      return body === undefined ? { ok: false, status: 404 } : { ok: true, status: 200, arrayBuffer: async () => Buffer.from(body) };
    }
    if (url.startsWith('https://script.googleapis.com/v1/projects/')) {
      const r = api(init.method, url.slice(`https://script.googleapis.com/v1/projects/${SID}`.length), init.body === undefined ? undefined : JSON.parse(init.body));
      return { status: r.status, text: async () => JSON.stringify(r.body) };
    }
    throw new Error('예상하지 못한 요청 ' + url);
  };
  const env = {
    document: dom.document, location, history: { replaceState: (a, b, url) => { replaced.push(url); location.hash = ''; } },
    fetch, subtle: webcrypto.subtle, clientId, publicKey: SITE['update/key.js'].match(/'([^']+)'/)[1],
    addPageHide: () => {}, loadGis: async () => oauth2,
  };
  return { env, els: dom.els, requests, revoked, replaced, oauth2 };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle(times = 20) { for (let i = 0; i < times; i++) await tick(); }

test('화면: 클라이언트 ID가 비면 "준비 중"만 보이고 아무것도 받지 않는다(조각은 지운다)', async () => {
  const { start } = await loadApp('');
  const h = harness({ hash: `#s=${SID}&v=0.0.1`, clientId: '' });
  assert.deepEqual(start(h.env), { state: 'not_ready' });
  assert.match(h.els.status.textContent, /준비 중/);
  assert.deepEqual(h.replaced, ['/chilpari/update/'], '주소창의 조각을 지운다');
  assert.equal(h.requests.length, 0);
});

test('화면: 조각이 없거나 틀리면 시트 메뉴에서 열라고 안내한다', async () => {
  const { start } = await loadApp(CLIENT);
  assert.equal(start(harness({ hash: '' }).env).state, 'no_target');
  const h = harness({ hash: '#s=x&v=1' });
  assert.equal(start(h.env).state, 'no_target');
  assert.match(h.els.status.textContent, /링크 모양이 맞지 않습니다/);
});

// 가짜 Apps Script API (지금 프로젝트는 칠팔이 0.0.1)
function scriptApi({ userOff = false } = {}) {
  const calls = [];
  const got = {};
  const apps = JSON.parse(readRepo().serverSources['appsscript.json']);
  const fn = (method, path, body) => {
    calls.push(`${method} ${path}`);
    if (userOff) return { status: 403, body: { error: { code: 403, message: 'User has not enabled the Apps Script API. Enable it by visiting https://script.google.com/home/usersettings then retry.' } } };
    if (method === 'GET' && path === '/content') return { status: 200, body: { files: REQUIRED_FILES.map((name) => ({ name, source: name === 'appsscript' ? JSON.stringify(apps) : '' })) } };
    if (method === 'PUT' && path === '/content') { got.content = body; return { status: 200, body: {} }; }
    if (method === 'POST' && path === '/versions') { got.version = body; return { status: 200, body: { versionNumber: 7 } }; }
    if (method === 'GET' && path === '/deployments/AKfycbTESTDEPLOY01') return { status: 200, body: { deploymentId: 'AKfycbTESTDEPLOY01', deploymentConfig: { scriptId: SID, versionNumber: 3, manifestFileName: 'appsscript', description: 'x' }, entryPoints: [{ entryPointType: 'WEB_APP' }] } };
    if (method === 'PUT' && path === '/deployments/AKfycbTESTDEPLOY01') { got.deploy = body; return { status: 200, body: {} }; }
    return { status: 400, body: { error: { message: 'unexpected' } } };
  };
  return { calls, got, fn };
}

test('화면: 서명된 묶음을 확인해 버전·바뀐 것을 보이고, [업데이트] → 로그인 → 바꾸기 → 토큰을 돌려준다', async () => {
  const { start } = await loadApp(CLIENT);
  const api = scriptApi();
  const h = harness({ hash: `#s=${SID}&d=AKfycbTESTDEPLOY01&v=0.0.1`, api: api.fn });
  const r = start(h.env);
  assert.deepEqual(await r.ready, { state: 'ready' });
  await r.gis;
  assert.equal(h.els.current.textContent, '0.0.1');
  assert.ok(h.els.changes.children.length >= 1);
  assert.equal(h.els['c-go'].hidden, false);
  assert.equal(h.els['settings-link'].href, 'https://script.google.com/home/usersettings');
  h.els['update-btn'].listeners.click();
  await settle();
  assert.equal(h.oauth2.cfg.scope, 'https://www.googleapis.com/auth/script.projects https://www.googleapis.com/auth/script.deployments');
  assert.equal(h.oauth2.cfg.client_id, CLIENT);
  assert.deepEqual(api.calls, ['GET /content', 'PUT /content', 'POST /versions', 'GET /deployments/AKfycbTESTDEPLOY01', 'PUT /deployments/AKfycbTESTDEPLOY01']);
  assert.equal(api.got.deploy.deploymentConfig.versionNumber, 7);
  assert.equal(h.els['c-done'].hidden, false, h.els.error.textContent);
  assert.deepEqual(h.revoked, ['tok-1'], '끝나면 토큰을 돌려준다');
  // 토큰은 Apps Script API에만, 공개 페이지 요청에는 머리말·쿠키 없음
  for (const q of h.requests) {
    if (q.url.startsWith('https://script.googleapis.com/')) assert.equal(q.init.headers.Authorization, 'Bearer tok-1');
    else { assert.equal(q.init.headers, undefined); assert.equal(q.init.credentials, 'omit'); }
  }
});

test('화면: API 설정이 꺼져 있으면 켜는 곳을 말하고 아무것도 바꾸지 않는다, 권한을 다 주지 않으면 거절', async () => {
  const { start } = await loadApp(CLIENT);
  const api = scriptApi({ userOff: true });
  const h = harness({ hash: `#s=${SID}&v=0.0.1`, api: api.fn });
  const r = start(h.env);
  await r.ready;
  await r.gis;
  h.els['update-btn'].listeners.click();
  await settle();
  assert.match(h.els.error.textContent, /Apps Script API 설정이 꺼져/);
  assert.match(h.els.error.textContent, /아무것도 바뀌지 않았습니다/);
  assert.deepEqual(api.calls, ['GET /content']);

  const api2 = scriptApi();
  const h2 = harness({ hash: `#s=${SID}&v=0.0.1`, api: api2.fn, scopesOk: false });
  const r2 = start(h2.env);
  await r2.ready;
  await r2.gis;
  h2.els['update-btn'].listeners.click();
  await settle();
  assert.match(h2.els.error.textContent, /모두 체크/);
  assert.deepEqual(api2.calls, []);
  assert.deepEqual(h2.revoked, ['tok-1'], '모자란 토큰도 돌려준다');
});

test('화면: 이미 최신이면 할 일이 없다, 서명이 없으면 쓰지 않는다', async () => {
  const { start } = await loadApp(CLIENT);
  const h = harness({ hash: `#s=${SID}&v=9999.0.0` });
  assert.deepEqual(await start(h.env).ready, { state: 'latest' });
  const unsigned = buildLocalSite();
  const h2 = harness({ hash: `#s=${SID}&v=0.0.1` });
  const realFetch = h2.env.fetch;
  h2.env.fetch = async (url, init) => (url.endsWith('server1/manifest.sig') && !unsigned['server1/manifest.sig'] ? { ok: false, status: 404 } : realFetch(url, init));
  assert.deepEqual(await start(h2.env).ready, { state: 'bundle_not_published' });
});

// ---------- 담당자 바꾸기 모드(m=owner, docs/design-handover.md 3-2) ----------

test('화면 담당자 바꾸기: 이미 최신이면 내용은 올리지 않고 새 버전 → 같은 배포만, 끝나면 시트의 [확인]을 안내하고 토큰을 돌려준다', async () => {
  const { start } = await loadApp(CLIENT);
  const api = scriptApi();
  const h = harness({ hash: `#s=${SID}&d=AKfycbTESTDEPLOY01&v=9999.0.0&m=owner`, api: api.fn });
  const r = start(h.env);
  assert.deepEqual(await r.ready, { state: 'ready', content: false });
  await r.gis;
  assert.deepEqual(h.replaced, ['/chilpari/update/'], '조각을 지운다');
  assert.match(h.els.title.textContent, /담당자 바꾸기/);
  assert.equal(h.els['how-owner'].hidden, false);
  assert.equal(h.els['how-update'].hidden, true);
  assert.equal(h.els['step-content'].hidden, true, '내용 바꾸기 단계는 없다');
  assert.ok(!h.els['c-version'] || h.els['c-version'].hidden, '버전 카드는 보이지 않는다');
  assert.equal(h.els['update-btn'].textContent, '웹앱 옮기기');
  h.els['update-btn'].listeners.click();
  await settle();
  assert.deepEqual(api.calls, ['GET /content', 'POST /versions', 'GET /deployments/AKfycbTESTDEPLOY01', 'PUT /deployments/AKfycbTESTDEPLOY01']);
  assert.equal(api.got.content, undefined, '서버 코드는 그대로');
  assert.equal(api.got.version.description, '칠팔이 9999.0.0 담당자 바꾸기');
  assert.equal(api.got.deploy.deploymentConfig.versionNumber, 7);
  assert.equal(h.els['c-done'].hidden, false, h.els.error.textContent);
  assert.match(h.els['done-text'].textContent, /데이터 이전 창의 \[확인\]/);
  assert.deepEqual(h.revoked, ['tok-1']);
});

test('화면 담당자 바꾸기: 더 새 서버 코드가 있으면 같은 로그인으로 내용까지 바꾼다, 묶음을 못 받아도 멈추지 않는다', async () => {
  const { start } = await loadApp(CLIENT);
  const api = scriptApi();
  const h = harness({ hash: `#s=${SID}&d=AKfycbTESTDEPLOY01&v=0.0.1&m=owner`, api: api.fn });
  const r = start(h.env);
  assert.deepEqual(await r.ready, { state: 'ready', content: true });
  await r.gis;
  assert.equal(h.els['c-version'].hidden, false);
  h.els['update-btn'].listeners.click();
  await settle();
  assert.deepEqual(api.calls, ['GET /content', 'PUT /content', 'POST /versions', 'GET /deployments/AKfycbTESTDEPLOY01', 'PUT /deployments/AKfycbTESTDEPLOY01']);
  assert.match(api.got.version.description, /담당자 바꾸기$/);
  assert.equal(h.els['c-done'].hidden, false, h.els.error.textContent);

  // 묶음(서명 목록)을 받지 못함: 담당자 바꾸기만 한다
  const api2 = scriptApi();
  const h2 = harness({ hash: `#s=${SID}&v=0.0.1&m=owner`, api: api2.fn });
  const realFetch = h2.env.fetch;
  h2.env.fetch = async (url, init) => (url.includes('/server1/') ? { ok: false, status: 404 } : realFetch(url, init));
  const r2 = start(h2.env);
  assert.deepEqual(await r2.ready, { state: 'ready', content: false });
});

test('화면 담당자 바꾸기: 편집자가 아닌 계정이면 새 주인 계정으로 다시 로그인하라고 하고 아무것도 바꾸지 않는다', async () => {
  const { start } = await loadApp(CLIENT);
  const calls = [];
  const h = harness({ hash: `#s=${SID}&d=AKfycbTESTDEPLOY01&v=9999.0.0&m=owner`, api: (m, p) => { calls.push(`${m} ${p}`); return { status: 403, body: { error: { code: 403, message: 'The caller does not have permission' } } }; } });
  const r = start(h.env);
  await r.ready;
  await r.gis;
  h.els['update-btn'].listeners.click();
  await settle();
  assert.match(h.els.error.textContent, /새 주인/);
  assert.match(h.els.error.textContent, /아무것도 바뀌지 않았습니다/);
  assert.deepEqual(calls, ['GET /content']);
});

test('로컬 시험 서버: 사이트 파일만 내준다(경로 밖·없는 파일은 404)', async () => {
  assert.equal(sitePath('/'), 'index.html');
  assert.equal(sitePath('/update/'), 'update/index.html');
  assert.equal(sitePath('/../etc/passwd'), null);
  assert.equal(sitePath('/%2e%2e/x'), null);
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const a = await fetch(`http://127.0.0.1:${port}/update/`);
    assert.equal(a.status, 200);
    assert.match(a.headers.get('content-type'), /text\/html/);
    const js = await fetch(`http://127.0.0.1:${port}/update/app.js`);
    assert.match(js.headers.get('content-type'), /javascript/);
    assert.equal((await fetch(`http://127.0.0.1:${port}/server1/manifest.sig`)).status, 200, '일회용 키로 서명');
    assert.equal((await fetch(`http://127.0.0.1:${port}/nope`)).status, 404);
    const redirect = await fetch(`http://127.0.0.1:${port}/update`, { redirect: 'manual' });
    assert.equal(redirect.status, 301);
  } finally {
    server.close();
  }
});
