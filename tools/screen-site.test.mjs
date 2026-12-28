// 화면 코드 업데이트 2단계: 공개 페이지 묶음 만들기(tools/build-screen-site.mjs), 서명 키 도우미(tools/screen-key.mjs),
// 학교 서버의 껍데기(doGet, server/ScreenUpdate.js, server/screen_loader.html)와 메뉴를 시험한다.
// 키는 이 시험 안에서만 만드는 일회용이다(진짜 서명 키가 아니다). 실제 칠판·학교망에서 되는지는 사람이 확인한다(needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSite, extractScreen, publicKeyOf, readRepo, readScreenConstants, signManifest, HTML_END_MARK } from './build-screen-site.mjs';
import { isInside, newKeyFile } from './screen-key.mjs';
import { setup, screenScripts } from './fake-apps-script.mjs';
import { fakeScreenDom } from './fake-screen-dom.mjs';
import { loadRemote, isBaseUrl, isPublicKeyText, verifySignature } from '../core/screen-update.js';
import { API_VERSION, SERVER_VERSION } from '../core/version.js';

const pem = (k) => k.export({ format: 'pem', type: 'pkcs8' });
const KEY = pem(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey);
const OTHER = pem(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey);
const PUB = publicKeyOf(KEY);
const REPO = readRepo();
// 저장소의 공개키 줄을 시험용 값으로 바꾼다 (진짜 비밀 키는 시험에 없으므로 일회용 키로 바꿔 서명한다)
const KEY_LINE = /const SCREEN_PUBLIC_KEY = '[^']*';/;
const setKey = (src, pub) => {
  assert.match(src, KEY_LINE);
  return src.replace(KEY_LINE, `const SCREEN_PUBLIC_KEY = '${pub}';`);
};
const withKey = (repo, pub) => ({ ...repo, screenUpdateJs: setKey(repo.screenUpdateJs, pub) });
const CONST = readScreenConstants(REPO.screenUpdateJs);
const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);

// ---------- 저장소의 상수 ----------
test('server/ScreenUpdate.js: 공개 페이지 주소는 https 폴더 모양이고, 공개키는 P-256 공개키 모양이다', () => {
  assert.ok(isBaseUrl(CONST.url), CONST.url);
  assert.equal(isPublicKeyText(CONST.publicKey), true, CONST.publicKey);
  assert.equal(isPublicKeyText(''), false, '자리표시자는 공개키가 아니다(닫힌 쪽으로 실패)');
});

// ---------- 묶음 만들기 ----------
function siteFetcher(files, base = CONST.url) {
  return (url) => {
    const rel = url.startsWith(base) ? url.slice(base.length) : null;
    return rel !== null && Object.prototype.hasOwnProperty.call(files, rel) ? Promise.resolve(enc(files[rel])) : Promise.reject(new Error('404'));
  };
}

test('묶음: 서명해서 만들면 학교 껍데기의 확인(WebCrypto)을 통과하고, 내용은 내장본과 같은 원본이다', async () => {
  const files = buildSite({ ...withKey(REPO, PUB), privateKeyPem: KEY });
  const dir = `api${API_VERSION}/`;
  // server1/: 서버 코드 묶음(이슈 #180, tools/server-update.test.mjs)
  assert.deepEqual(Object.keys(files).sort(), ['.nojekyll', `${dir}board.json`, `${dir}manifest.json`, `${dir}manifest.sig`, `${dir}teacher.json`, 'index.html', 'server1/files.json', 'server1/manifest.json', 'server1/manifest.sig']);
  const manifest = JSON.parse(files[`${dir}manifest.json`]);
  assert.equal(manifest.api, API_VERSION);
  assert.equal(manifest.version, SERVER_VERSION);
  assert.equal(await verifySignature(globalThis.crypto.subtle, PUB, enc(files[`${dir}manifest.json`]), files[`${dir}manifest.sig`]), true);
  for (const page of ['board', 'teacher']) {
    const r = await loadRemote({ fetchBytes: siteFetcher(files), decode: dec, subtle: globalThis.crypto.subtle, base: CONST.url, api: API_VERSION, serverVersion: SERVER_VERSION, page, publicKey: PUB });
    assert.equal(r.ok, true, `${page}: ${r.reason}`);
    const src = extractScreen(REPO.pages[page], page);
    assert.equal(r.bundle.js, src.js);
    assert.equal(r.bundle.html, src.html);
    assert.equal(r.bundle.css, src.css);
    assert.equal(`<script>\n${r.bundle.core}</script>\n`, REPO.coreClient, '화면용 core는 server/core_client.html과 같다');
    assert.ok(!r.bundle.core.includes('const screenUpdate_ ='), '껍데기 이름과 겹치지 않는다');
    for (const part of Object.values(r.bundle)) assert.ok(!part.includes('<?'), '템플릿 표시가 남지 않는다');
    assert.ok(!/script\.google\.com\/(?:a\/macros\/[^/]+|macros)\/s\/[A-Za-z0-9_-]{20,}/.test(JSON.stringify(r.bundle)), '학교 서버 주소가 들어가지 않는다');
  }
  assert.match(JSON.parse(files[`${dir}board.json`]).html, /id="code" type="password"/);
  assert.match(JSON.parse(files[`${dir}teacher.json`]).js, /URL_KEY/, '교사 화면 JS는 서버가 끼워 준 값(전역)을 쓴다');
  assert.ok(!/var URL_KEY =/.test(JSON.parse(files[`${dir}teacher.json`]).js), '열쇠 값은 묶음에 없다');
  // 공개 페이지 화면에도 내장본과 같은 `사용법` 링크(새 탭, referrer 없음). 주소는 서버가 끼운 값(TEACHER_GUIDE_URL)을 쓰고 묶음에 박지 않는다
  const teacherBundle = JSON.parse(files[`${dir}teacher.json`]);
  const guideTag = (teacherBundle.html.match(/<a [^>]*id="guide-link"[^>]*>/) || [''])[0];
  for (const want of ['target="_blank"', 'rel="noopener noreferrer"', 'referrerpolicy="no-referrer"']) assert.ok(guideTag.includes(want), `묶음의 사용법 링크: ${want}`);
  assert.match(teacherBundle.js, /TEACHER_GUIDE_URL/);
  assert.ok(!/var TEACHER_GUIDE_URL =/.test(teacherBundle.js) && !teacherBundle.js.includes(CONST.url), '안내 주소는 묶음에 없다(서버가 끼운다)');
  assert.ok(!/<script|analytics|gtag|googletagmanager/i.test(files['index.html']), '공개 페이지에 스크립트·분석 도구가 없다');
});

test('묶음: 같은 원본이면 같은 결과다 (만든 시각을 넣지 않는다)', () => {
  const a = buildSite({ ...REPO, privateKeyPem: null });
  const b = buildSite({ ...REPO, privateKeyPem: null });
  assert.deepEqual(a, b);
  assert.ok(!Object.keys(a).some((k) => k.endsWith('.sig')), '서명 없이 만들면 서명 파일이 없다');
});

test('묶음: 공개키가 자리표시자이거나 서명 키와 다르거나 P-256이 아니면 만들지 않는다', () => {
  assert.throws(() => buildSite({ ...withKey(REPO, ''), privateKeyPem: KEY }), /자리표시자/);
  assert.throws(() => buildSite({ ...withKey(REPO, publicKeyOf(OTHER)), privateKeyPem: KEY }), /다릅니다/);
  const rsa = pem(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey);
  assert.throws(() => buildSite({ ...withKey(REPO, PUB), privateKeyPem: rsa }), /P-256/);
  assert.throws(() => buildSite({ ...withKey(REPO, PUB), privateKeyPem: 'not a key' }), /읽지 못했습니다/);
});

test('묶음: 화면 원본의 표시가 틀리면 만들지 않는다', () => {
  const board = REPO.pages.board;
  assert.throws(() => extractScreen(board.replace(HTML_END_MARK, ''), 'b'), /정확히 한 번/);
  assert.throws(() => extractScreen(board.replace('data-part="page">', 'data-part="page">\n var X = \'<?= x ?>\';'), 'b'), /템플릿/);
  assert.throws(() => extractScreen(board.replace(HTML_END_MARK, '<script>1</script>\n' + HTML_END_MARK), 'b'), /<script>/);
  assert.throws(() => extractScreen(board.replace('<style>', '<style>a{}</style><style>'), 'b'), /정확히 한 번/);
});

test('서명: r||s 64바이트(WebCrypto 모양)의 base64 한 줄', () => {
  const sig = signManifest('{}', KEY);
  assert.match(sig, /^[A-Za-z0-9+/]{86}==\n$/);
});

// ---------- 서명 키 도우미 ----------
test('screen-key: 비밀 키는 저장소 밖에만, 덮어쓰지 않고, 권한 0600. 보여 주는 것은 공개키뿐', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chilpari-key-'));
  const file = join(dir, 'screen.pem');
  const pub = newKeyFile(file);
  assert.equal(isPublicKeyText(pub), true);
  assert.equal(publicKeyOf(readFileSync(file, 'utf8')), pub);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.throws(() => newKeyFile(file), /덮어쓰지 않습니다/);
  assert.throws(() => newKeyFile(join(process.cwd(), 'server', 'x.pem')), /저장소 폴더 밖/);
  assert.equal(existsSync(join(process.cwd(), 'server', 'x.pem')), false);
  assert.equal(isInside(join(process.cwd(), 'a', 'b.pem')), true);
  assert.equal(isInside(join(dir, 'b.pem')), false);
});

// ---------- 학교 서버: doGet과 껍데기 ----------
const pageHtml = (page, opts = {}) => setup(opts).run(`doGet({ parameter: { page: '${page}' } })`).content;

function shellParts(html) {
  const loader = html.match(/<script>\n(\/\/ 자동 생성 파일입니다[\s\S]*?const screenUpdate_ = [\s\S]*?)<\/script>/);
  const bootScript = html.match(/<script>(\s*\/\/ 화면 코드 업데이트 껍데기[\s\S]*?)<\/script>/);
  assert.ok(loader && bootScript, '껍데기 두 조각이 있다');
  return { loader: loader[1], boot: bootScript[1] };
}

test('doGet: 보드·교사용 화면은 껍데기 설정을 끼운다. 기본은 켜짐이고, SCREEN_UPDATE=off이면 꺼짐', () => {
  for (const page of ['board', 'teacher']) {
    const on = shellParts(pageHtml(page)).boot;
    assert.ok(on.includes(`mode: 'on'`), page);
    assert.ok(on.includes(`base: '${CONST.url}'`));
    assert.ok(on.includes(`publicKey: '${CONST.publicKey}'`));
    assert.ok(on.includes(`api: Number('${API_VERSION}')`));
    assert.ok(on.includes(`serverVersion: '${SERVER_VERSION}'`));
    assert.ok(on.includes(`page: '${page}'`));
    assert.ok(shellParts(pageHtml(page, { props: { SCREEN_UPDATE: 'off' } })).boot.includes(`mode: 'off'`));
    assert.ok(shellParts(pageHtml(page, { props: { SCREEN_UPDATE: 'on' } })).boot.includes(`mode: 'on'`), "'off'가 아니면 켜짐");
  }
});

test('doGet: 내장본 core·화면 JS는 실행되지 않는 글로 들어가고, 껍데기는 맨 뒤에 있다', () => {
  for (const page of ['board', 'teacher']) {
    const html = pageHtml(page);
    const iCore = html.indexOf('<script type="text/x-chilpari-builtin" data-part="core">');
    const iPage = html.indexOf('<script type="text/x-chilpari-builtin" data-part="page">');
    const iLoader = html.indexOf('const screenUpdate_ =');
    assert.ok(iCore > 0 && iCore < iPage && iPage < iLoader, page);
    assert.equal((html.match(/const boardUi_ =/g) || []).length, 1, '화면용 core는 한 번만 들어간다');
    assert.ok(!html.includes('<?'), '풀리지 않은 템플릿 표시가 없다');
    assert.ok(/<style id="chilpari-wait">/.test(html), '정할 때까지 가린다');
  }
});

// 진짜 브라우저 대신: doGet이 내려 준 HTML의 껍데기를 가짜 window에서 돌린다
function runShell(html, { files = null, stored = {} } = {}) {
  const ran = [];
  const reloads = [];
  const inert = [...html.matchAll(/<script type="text\/x-chilpari-builtin" data-part="(core|page)">([\s\S]*?)<\/script>/g)].map((m) => ({ part: m[1], textContent: m[2] }));
  const store = { ...stored };
  const fetchLog = [];
  const ctx = vm.createContext({});
  const win = vm.runInContext('this', ctx);
  Object.assign(win, {
    window: win,
    crypto: globalThis.crypto,
    TextDecoder,
    setTimeout: (f, ms) => setTimeout(f, ms),
    clearTimeout: (t) => clearTimeout(t),
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    location: { reload: () => reloads.push(1) },
    fetch: (url, opts) => {
      fetchLog.push({ url, opts });
      const rel = files && url.startsWith(CONST.url) ? url.slice(CONST.url.length) : null;
      return rel !== null && Object.prototype.hasOwnProperty.call(files, rel)
        ? Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(enc(files[rel]).buffer) })
        : Promise.reject(new TypeError('Failed to fetch'));
    },
    document: fakeScreenDom({
      inert,
      onScript: (text) => {
        ran.push(text);
        const ok = text.match(/\n;window\.(__chilpariScreenOk) = ("core"|true);$/);
        if (ok) vm.runInContext(`window.${ok[1]} = ${ok[2]};`, ctx); // 화면 JS 자체는 돌리지 않고 끝 표시만 (가짜 DOM이라)
      },
    }).document,
  });
  const { loader, boot } = shellParts(html);
  vm.runInContext(loader, ctx);
  vm.runInContext(boot, ctx);
  return { win, ran, inert, fetchLog, reloads, store };
}

test('껍데기(doGet HTML): 공개키가 자리표시자이면 공개 페이지에 묻지 않고 내장본 core → 화면 JS를 실행한다', () => {
  const patch = { 'ScreenUpdate.js': (src) => setKey(src, '') };
  for (const page of ['board', 'teacher']) {
    const s = runShell(pageHtml(page, { patch }));
    assert.equal(s.fetchLog.length, 0);
    assert.equal(s.win.chilpariScreen.source, 'builtin');
    assert.equal(s.win.chilpariScreen.reason, 'no_key');
    assert.deepEqual(s.ran, s.inert.map((x) => x.textContent));
    assert.match(s.ran[0], /const boardUi_ =/);
    assert.match(s.ran[1], page === 'board' ? /var STORAGE_KEY = 'chilpari\.board';/ : /var STORAGE_KEY = 'chilpari\.teacher';/);
  }
});

test('껍데기(doGet HTML): 끄면 공개키가 있어도 묻지 않는다', () => {
  const patch = { 'ScreenUpdate.js': (src) => setKey(src, PUB) };
  const s = runShell(pageHtml('board', { patch, props: { SCREEN_UPDATE: 'off' } }));
  assert.equal(s.fetchLog.length, 0);
  assert.equal(s.win.chilpariScreen.reason, 'off');
});

async function settle(s) {
  const until = Date.now() + 5000;
  while (!s.win.chilpariScreen && Date.now() < until) await new Promise((r) => setTimeout(r, 5));
}

test('껍데기(doGet HTML): 공개키를 넣고 서명된 묶음이 있으면 공개 페이지 화면을 쓰고, 막히면 내장본', async () => {
  const patch = { 'ScreenUpdate.js': (src) => setKey(src, PUB) };
  const files = buildSite({ ...withKey(REPO, PUB), privateKeyPem: KEY });
  for (const page of ['board', 'teacher']) {
    const s = runShell(pageHtml(page, { patch }), { files });
    await settle(s);
    assert.equal(s.win.chilpariScreen.source, 'remote', `${page}: ${s.win.chilpariScreen.reason}`);
    assert.equal(s.ran.length, 2);
    assert.ok(s.ran[0].startsWith(JSON.parse(files[`api${API_VERSION}/${page}.json`]).core));
    assert.ok(!s.ran.some((t) => s.inert.some((x) => x.textContent === t)), '내장본은 돌지 않는다');
    assert.equal(s.reloads.length, 0);
    for (const { url, opts } of s.fetchLog) {
      assert.ok(url.startsWith(`${CONST.url}api${API_VERSION}/`), url);
      assert.equal(opts.referrerPolicy, 'no-referrer');
      assert.equal(opts.credentials, 'omit');
    }
    const blocked = runShell(pageHtml(page, { patch }), { files: {} });
    await settle(blocked);
    assert.equal(blocked.win.chilpariScreen.source, 'builtin');
    assert.deepEqual(blocked.ran, blocked.inert.map((x) => x.textContent));
  }
});

test('껍데기 코드(core/screen-update.js 묶음)는 서버 함수를 부르지 않고 콘솔에 남기지 않는다', () => {
  const loader = readFileSync(new URL('../server/screen_loader.html', import.meta.url), 'utf8');
  assert.ok(!loader.includes('google.script.run'));
  assert.ok(!/console\./.test(loader));
  assert.ok(!/sendBeacon|XMLHttpRequest|WebSocket|eval\(|new Function/.test(loader));
  assert.ok(!/https?:\/\/[a-z]/i.test(loader), '주소는 서버가 끼워 준다(묶음에 박지 않는다)');
});

test('내장본 화면 시험용 스크립트는 서버가 끼워 준 값과 화면 JS를 함께 돈다 (screenScripts)', () => {
  const [core, page] = screenScripts(pageHtml('teacher'));
  assert.match(core, /const boardUi_ =/);
  assert.match(page, /var URL_KEY = '/);
});

// ---------- 메뉴 ----------
test('메뉴 `화면 자동 업데이트 켜기·끄기`: 켜짐 → 끄기, 꺼짐 → 켜기. 아니오면 그대로', () => {
  let t = setup({ answers: { alerts: ['YES'] } });
  t.run('menuScreenUpdate()');
  assert.equal(t.props.SCREEN_UPDATE, 'off');
  assert.match(t.alerts[0].title, /켜짐/);
  assert.match(t.alerts[1].title, /껐습니다/);

  t = setup({ answers: { alerts: ['YES'] }, props: { SCREEN_UPDATE: 'off' } });
  t.run('menuScreenUpdate()');
  assert.equal(t.props.SCREEN_UPDATE, undefined);
  assert.match(t.alerts[0].title, /꺼짐/);
  assert.match(t.alerts[1].title, /켰습니다/);

  t = setup({ answers: { alerts: ['NO'] } });
  t.run('menuScreenUpdate()');
  assert.equal(t.props.SCREEN_UPDATE, undefined);
  assert.equal(t.alerts.length, 1);
});

test('메뉴 `화면 자동 업데이트 켜기·끄기`: 시트 편집자가 아니면 바꾸지 않는다', () => {
  const t = setup({ email: 'someone@example.com', answers: { alerts: ['YES'] } });
  t.run('menuScreenUpdate()');
  assert.equal(t.props.SCREEN_UPDATE, undefined);
  assert.match(t.alerts[0].msg, /편집자만/);
});

test('화면 파일: 내장본 스타일 바로 뒤에 가림 스타일, 화면 틀 끝에 표시가 한 번씩 있다 (껍데기가 이 자리만 걷어 낸다)', () => {
  for (const page of ['board', 'teacher']) {
    const src = REPO.pages[page];
    assert.equal(src.match(/<\/style>\n<style id="chilpari-wait">/g)?.length, 1, page);
    assert.equal(src.split('<template id="chilpari-screen-end"></template>').length, 2, page);
    const html = pageHtml(page);
    assert.ok(html.indexOf('<template id="chilpari-screen-end">') < html.indexOf('// 서버가 끼워 주는 값'), '표시 뒤에 서버가 끼워 주는 값');
  }
});
