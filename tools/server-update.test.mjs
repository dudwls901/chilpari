// 서버 코드 업데이트(이슈 #180): 공개 페이지 서버 묶음 만들기(tools/build-screen-site.mjs)와 학교 서버의 메뉴 창(server/ServerUpdate.js)을 시험한다.
// 업데이트 페이지의 순서는 core/update-page.test.js, 페이지 빌드·화면은 tools/update-page.test.mjs. 키는 이 시험 안에서만 만드는 일회용이다.
// 진짜 구글 계정에서 되는지(로그인·허용, API 설정, 배포가 옮겨지고 주소가 그대로인지)는 사람이 확인한다(needs-device-test, docs/design-server-update.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildSite, buildServerFiles, mergeSite, publicKeyOf, readRepo, readScreenConstants, readServerChanges, readServerSources } from './build-screen-site.mjs';
import { setup } from './fake-apps-script.mjs';
import { checkAppsscript, parseServerFiles, parseServerManifest, parseUpdateFragment } from '../core/server-update.js';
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

// 일회용 키로 서명한 공개 페이지 (버전 NEXT)
function site({ key = KEY, version = NEXT } = {}) {
  // 다른 키 시험: 그 키의 공개키로 만든다(빌드는 키와 공개키가 맞아야 한다). 학교 서버는 PUB만 믿는다
  return buildSite({ ...REPO, screenUpdateJs: withKey(REPO.screenUpdateJs, publicKeyOf(key)), privateKeyPem: key, version, serverChanges: CHANGES.replace(NEXT, version) });
}

// ---------- 묶음 만들기 ----------
test('공개 페이지: server1/에 서명된 목록과 server/의 파일 그대로인 묶음이 생기고, 같은 공개키로 확인된다', () => {
  const files = site();
  for (const f of ['server1/manifest.json', 'server1/manifest.sig', 'server1/files.json', 'api1/manifest.json']) assert.ok(f in files, f);
  const m = parseServerManifest(files['server1/manifest.json'], '0.1.0');
  assert.equal(m.ok, true);
  assert.deepEqual(m.changes, ['새 기능 하나', '고친 것 하나']);
  const raw = Buffer.from(PUB, 'base64');
  const pubKey = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.equal(verify('sha256', Buffer.from(files['server1/manifest.json'], 'utf8'), { key: pubKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(files['server1/manifest.sig'].trim(), 'base64')), true);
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

test('server/appsscript.json: 지금 쓰는 권한만 명시하고(Apps Script API 권한은 없음), 웹앱 설정은 그대로', () => {
  const text = REPO.serverSources['appsscript.json'];
  assert.equal(checkAppsscript(text).ok, true);
  const scopes = JSON.parse(text).oauthScopes;
  assert.deepEqual(scopes, ['spreadsheets', 'script.container.ui', 'script.external_request', 'script.scriptapp', 'userinfo.email'].map((s) => `https://www.googleapis.com/auth/${s}`));
});

test('묶음 검사: 외부 요청 권한이 빠진 appsscript.json이면 만들지 않는다', () => {
  const sources = { ...REPO.serverSources, 'appsscript.json': JSON.stringify({ ...JSON.parse(REPO.serverSources['appsscript.json']), oauthScopes: ['https://www.googleapis.com/auth/spreadsheets'] }) };
  assert.throws(() => buildServerFiles(sources, NEXT), /appsscript_scopes/);
});

// ---------- 학교 서버: 메뉴 창 ----------
const RELEASE = (version) => (url, options = {}) => {
  assert.equal(options.headers, undefined, '공개 파일에는 머리말을 보내지 않는다');
  assert.equal(options.payload, undefined);
  if (/\/release\/latest\.json$/.test(url)) return version === null ? { code: 503, body: '' } : { code: 200, body: { version } };
  throw new Error('예상하지 못한 요청 ' + url);
};
function openMenu({ latest = NEXT, props = { WEB_APP_URL: DEPLOY_URL }, webApps = { [DEPLOY_URL]: 'live' }, email } = {}) {
  const t = setup({ serverUrl: DEPLOY_URL, webApps, props, fetchHandler: RELEASE(latest), ...(email ? { email } : {}) });
  t.run('menuServerUpdate()');
  return t;
}
const dataOf = (t) => {
  const html = t.dialogs[0].output.content;
  const m = /<div id="data"[^>]*>/.exec(html);
  const attr = (k) => (new RegExp(`data-${k}="([^"]*)"`).exec(m[0]) || [])[1].replace(/&amp;/g, '&');
  return { html, current: attr('current'), latest: attr('latest'), newer: attr('newer'), href: attr('href'), deploy: attr('deploy') };
};

test('메뉴 `서버 업데이트`: 지금·최신 버전과 업데이트 페이지 링크(조각에 스크립트 ID·배포 ID·버전만)', () => {
  const t = openMenu();
  assert.equal(t.dialogs.length, 1);
  assert.equal(t.dialogs[0].title, '칠팔이 서버 업데이트');
  const d = dataOf(t);
  assert.equal(d.current, SERVER_VERSION);
  assert.equal(d.latest, NEXT);
  assert.equal(d.newer, 'true');
  assert.equal(d.deploy, 'true');
  assert.ok(d.href.startsWith(BASE + 'update/#'), d.href);
  const frag = parseUpdateFragment(d.href.slice(d.href.indexOf('#')));
  assert.deepEqual(frag, { ok: true, scriptId: 'TEST_SCRIPT_ID_0123456789', deploymentIds: ['AKfycbTESTDEPLOY01'], version: SERVER_VERSION, mode: 'update' });
  assert.ok(!d.href.includes('script.google.com'), '웹앱 주소는 넘기지 않는다');
  assert.equal(t.props.RELEASE_LATEST, NEXT, '읽은 최신 번호는 알림용으로도 남긴다');
  // 창: 서버를 부르지 않고, 링크는 새 탭·referrer 없음, 글자는 textContent로만
  assert.ok(!/google\.script\.run/.test(d.html));
  assert.ok(!/innerHTML/.test(d.html));
  assert.match(d.html, /id="go" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer"/);
  assert.ok(d.html.includes(BASE + 'guide/'), '설치 안내 링크는 서버가 끼운다');
  // 오가는 요청: 웹앱 점검과 release/latest.json뿐. Apps Script API는 부르지 않는다
  assert.ok(t.fetched.every((u) => !u.includes('script.googleapis.com')));
});

test('메뉴 `서버 업데이트`: 웹앱 주소를 확인하지 못하면 배포 ID 없이 열고 안내한다, 최신 번호를 못 읽으면 저장된 값', () => {
  const t = openMenu({ latest: null, props: { RELEASE_LATEST: '0.0.1' }, webApps: { [DEPLOY_URL]: 'down' } });
  const d = dataOf(t);
  assert.equal(d.deploy, 'false');
  assert.equal(d.latest, '0.0.1');
  assert.equal(d.newer, 'false');
  assert.deepEqual(parseUpdateFragment(d.href.slice(d.href.indexOf('#'))).deploymentIds, []);
});

test('편집자가 아니면 서버 업데이트 창을 열지 못한다', () => {
  const t = openMenu({ email: 'student@example.com' });
  assert.equal(t.dialogs.length, 0);
  assert.match(t.alerts[0].msg, /편집자만/);
});

test('학교 서버에는 Apps Script API를 부르는 코드와 그 권한 요청이 없다', () => {
  for (const [name, text] of Object.entries(REPO.serverSources)) {
    if (name === 'core_generated.js') continue; // 업데이트 페이지용 core(update-page)도 복사되지만 서버는 부르지 않는다
    assert.ok(!/script\.googleapis\.com|getOAuthToken|requireScopes|script\.projects|script\.deployments/.test(text), name);
  }
  assert.ok(!/updatePage_\.(applyUpdate|makeScriptApi|preflight)/.test(Object.values(REPO.serverSources).join('\n')));
});
