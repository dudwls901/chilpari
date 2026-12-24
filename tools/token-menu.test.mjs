// server/Token.js(연결 코드 보기 (예비)·칠판 토큰 새로 만들기 메뉴, 보드 토큰 검사)를 가짜 Apps Script 환경으로 시험한다.
// 배포한 웹앱에서 관리 함수가 거부되는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { plain, setup } from './fake-apps-script.mjs';

const U1 = '3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b';
const U2 = '11111111-2222-4333-8444-555555555555';
const TOKEN = U1.replaceAll('-', '') + U2.replaceAll('-', ''); // 시험용 값(UUID 두 개를 이은 것)
const URL_ = 'https://script.google.com/macros/s/EXAMPLE/exec';
const HASH = createHash('sha256').update(TOKEN).digest('hex');
const make = (opts = {}) => setup({ uuids: [U1, U2], ...opts });
// 이미 토큰(평문과 해시)이 있는 서버: 연결 코드 보기는 이 값을 그대로 보여야 한다
const OLD_U = ['aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', '99999999-8888-4777-8666-555555555555'];
const OLD_TOKEN = OLD_U.map((u) => u.replaceAll('-', '')).join('');
const OLD_HASH = createHash('sha256').update(OLD_TOKEN).digest('hex');
const withToken = (opts = {}) => make({ props: { BOARD_TOKEN: OLD_TOKEN, BOARD_TOKEN_HASH: OLD_HASH }, ...opts });
const check = (t, token) => plain(t.run('(x) => checkBoardToken_(x)')(token));

// ---- 연결 코드 창의 [파일로 받기] (이슈 #81) ----
const PAGE = readFileSync(new URL('../server/ConnectionCodePage.html', import.meta.url), 'utf8');
const pageCode = (html) => html.replace(/<!--[\s\S]*?-->/g, ''); // 설명 주석을 뺀 실제 화면 코드

test('창에 파일로 받기 단추가 있고, 파일 이름은 chilpari-code.txt로 고정이며 창 안에서 Blob으로 만든다', () => {
  const html = pageCode(PAGE);
  assert.match(html, /<button[^>]*id="download"[^>]*>파일로 받기<\/button>/);
  assert.ok(html.includes("var FILE_NAME = 'chilpari-code.txt';"));
  assert.ok(html.includes('new Blob(') && html.includes('a.download = FILE_NAME') && html.includes('URL.createObjectURL'));
  assert.equal((html.match(/chilpari-code\.txt/g) ?? []).length, 1, '이름은 한 곳에만 있다');
});

test('창은 서버를 부르지 않고 밖으로 아무것도 보내지 않는다 (서버 호출 없음)', () => {
  const html = pageCode(PAGE);
  for (const banned of ['google.script.run', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'new Image', '<img', '<iframe', 'src=', 'http://', 'https://']) {
    assert.ok(!html.includes(banned), `${banned}가 있으면 안 된다`);
  }
  assert.ok(html.includes('google.script.host.close()'), '닫기는 창 닫기뿐');
});

test('창이 만드는 파일 내용은 코드 한 줄이다 (끝에 줄바꿈 하나)', () => {
  // 화면 코드를 가짜 문서에서 실제로 돌려 내려받는 값을 확인한다.
  const t = withToken();
  t.run('menuConnectionCode()');
  const html = t.dialogs[0].output.content;
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const blobs = [];
  const listeners = {};
  const box = { value: `${URL_}#${OLD_TOKEN}`, select() {}, addEventListener() {} };
  const els = { code: box, message: { textContent: '' }, close: { addEventListener() {} }, download: { addEventListener: (n, f) => { listeners[n] = f; } } };
  const clicked = [];
  const sandbox = {
    document: {
      getElementById: (id) => els[id],
      createElement: () => { const a = { click() { clicked.push({ href: a.href, download: a.download }); } }; return a; },
      body: { appendChild() {}, removeChild() {} },
    },
    Blob: class { constructor(parts, opts) { blobs.push({ text: parts.join(''), type: opts.type }); } },
    URL: { createObjectURL: () => 'blob:fake', revokeObjectURL() {} },
    setTimeout: () => {},
    google: { script: { host: { close() {} } } },
  };
  vm.runInNewContext(script, sandbox);
  listeners.click();
  assert.deepEqual(blobs, [{ text: `${URL_}#${OLD_TOKEN}\n`, type: 'text/plain;charset=utf-8' }]);
  assert.deepEqual(clicked, [{ href: 'blob:fake', download: 'chilpari-code.txt' }]);
  assert.match(els.message.textContent, /chilpari-code\.txt/);
});

test('코드의 특수 문자는 창 글에서 이스케이프된다', () => {
  const t = withToken({ serverUrl: 'https://script.google.com/macros/s/A"</textarea><b>/exec' });
  t.run('menuConnectionCode()');
  const html = t.dialogs[0].output.content;
  assert.ok(!html.includes('</textarea><b>'));
  assert.ok(html.includes('&lt;/textarea&gt;&lt;b&gt;'));
});


// ---- 연결 코드 보기 (예비): 저장된 토큰을 보여 줄 뿐 새로 만들지 않는다 (2026-12-22) ----
test('보기: 토큰이 있으면 묻지 않고 그 토큰의 연결 코드를 보여 주고, 해시·평문은 그대로다', () => {
  const t = withToken();
  t.run('menuConnectionCode()');
  t.run('menuConnectionCode()');
  assert.equal(t.alerts.length, 0, '확인을 묻지 않는다');
  assert.equal(t.dialogs.length, 2);
  for (const d of t.dialogs) {
    assert.equal(d.title, '연결 코드 (예비)');
    assert.ok(d.output.content.includes(`<textarea id="code" readonly>${URL_}#${OLD_TOKEN}</textarea>`), '두 번 열어도 같은 코드');
    assert.match(d.output.content, /QR 연결이 안 될 때만 씁니다/);
    assert.ok(!d.output.content.includes('<?'), '풀리지 않은 템플릿 표시가 없다');
  }
  assert.equal(t.props.BOARD_TOKEN, OLD_TOKEN);
  assert.equal(t.props.BOARD_TOKEN_HASH, OLD_HASH);
  assert.deepEqual(check(t, OLD_TOKEN), { ok: true }, '이미 연결된 칠판은 끊기지 않는다');
});

test('보기: 토큰이 아예 없으면 만들지 묻고, 예를 누르면 해시와 평문을 저장한 뒤 보여 준다', () => {
  const t = make({ answers: { alerts: ['YES'] } });
  t.run('menuConnectionCode()');
  assert.equal(t.alerts.length, 1);
  assert.equal(t.alerts[0].title, '칠판 토큰을 만들까요?');
  assert.equal(t.alerts[0].buttons, 'YES_NO');
  assert.equal(t.props.BOARD_TOKEN_HASH, HASH);
  assert.equal(t.props.BOARD_TOKEN, TOKEN, 'QR 연결용 평문 (2026-12-21 결정, 설계 6-1)');
  assert.equal(t.dialogs.length, 1);
  assert.ok(t.dialogs[0].output.content.includes(`<textarea id="code" readonly>${URL_}#${TOKEN}</textarea>`));
  assert.match(t.dialogs[0].output.content, /칠판 토큰을 새로 만들었습니다/);
});

test('보기: 해시만 있는 이전 서버면 다시 연결해야 한다고 묻고, 예를 누르면 새로 만든다', () => {
  const t = make({ props: { BOARD_TOKEN_HASH: OLD_HASH }, answers: { alerts: ['YES'] } });
  t.run('menuConnectionCode()');
  assert.match(t.alerts[0].msg, /QR로 다시 연결해야 합니다/);
  assert.equal(t.props.BOARD_TOKEN, TOKEN);
  assert.equal(t.props.BOARD_TOKEN_HASH, HASH);
  assert.deepEqual(check(t, OLD_TOKEN), { ok: false, error: 'bad_token' });
});

test('보기: 토큰이 없을 때 아니오를 누르면 아무것도 만들지 않는다 (없음·해시만 둘 다)', () => {
  for (const props of [{}, { BOARD_TOKEN_HASH: OLD_HASH }]) {
    const t = make({ props: { ...props }, answers: { alerts: ['NO'] } });
    t.run('menuConnectionCode()');
    assert.equal(t.alerts.length, 1);
    assert.equal(t.dialogs.length, 0);
    assert.equal(t.props.BOARD_TOKEN, undefined);
    assert.equal(t.props.BOARD_TOKEN_HASH, props.BOARD_TOKEN_HASH);
  }
});

test('보기: 평문이 해시와 맞지 않으면 그 평문을 보여 주지 않는다 (만들지 묻는다)', () => {
  const t = make({ props: { BOARD_TOKEN: 'e'.repeat(64), BOARD_TOKEN_HASH: OLD_HASH }, answers: { alerts: ['NO'] } });
  t.run('menuConnectionCode()');
  assert.equal(t.dialogs.length, 0);
  assert.equal(t.alerts[0].title, '칠판 토큰을 만들까요?');
});

test('이 기능으로 서버 공개 함수가 늘지 않는다 (창 파일은 서버 함수를 부르지 않고, 전역 함수 목록은 setup-menu 시험이 지킨다)', () => {
  assert.ok(!/google\.script\.run/.test(pageCode(PAGE)));
  const src = readFileSync(new URL('../server/Token.js', import.meta.url), 'utf8');
  assert.ok(!/^function /m.test(src.replace(/^function (menuConnectionCode|menuBoardTokenRenew|checkBoardToken_|sha256Hex_|makeBoardToken_|boardTokenState_)\b/gm, '')), 'Token.js의 밑줄 없는 함수는 메뉴 둘뿐');
});

test('토큰 평문은 BOARD_TOKEN 한 곳에만 두고, 연결 코드는 속성·로그에 남지 않는다', () => {
  const t = make({ answers: { alerts: ['YES'] } });
  t.run('menuConnectionCode()');
  const others = Object.entries(t.props).filter(([k]) => k !== 'BOARD_TOKEN');
  const stored = JSON.stringify(others);
  assert.ok(!stored.includes(TOKEN) && !stored.includes(URL_));
  assert.ok(!t.props.BOARD_TOKEN.includes('#'), '연결 코드(주소#토큰)는 저장하지 않는다');
  assert.ok(!t.events.some((e) => e.includes(TOKEN)));
});

test('방금 만든 토큰은 통과하고, 틀린 토큰과 없는 토큰은 bad_token', () => {
  const t = make();
  t.run('menuConnectionCode()');
  assert.deepEqual(check(t, TOKEN), { ok: true });
  for (const bad of ['0'.repeat(64), '', undefined, null, TOKEN.slice(1), TOKEN.toUpperCase(), { a: 1 }]) {
    assert.deepEqual(check(t, bad), { ok: false, error: 'bad_token' });
  }
});

test('토큰을 만들기 전에는 어떤 토큰도 bad_token', () => {
  const t = make();
  assert.deepEqual(check(t, TOKEN), { ok: false, error: 'bad_token' });
});

test('웹앱을 배포하기 전(주소 없음)이면 보여 주지도 만들지도 않고 안내한다', () => {
  const t = make({ serverUrl: '' });
  t.run('menuConnectionCode()');
  assert.equal(t.props.BOARD_TOKEN_HASH, undefined);
  assert.match(t.alerts[0].msg, /배포/);
});

// ---- 칠판 토큰 새로 만들기: 두 번 확인 (2026-12-22) ----
test('토큰 새로 만들기: 두 번 모두 예면 해시·평문을 바꾸고, 이전 토큰은 무효, 연결 코드는 보이지 않는다', () => {
  const t = withToken({ answers: { alerts: ['YES', 'YES'] } });
  t.run('menuBoardTokenRenew()');
  assert.equal(t.alerts.length, 3, '확인 두 번 + 결과 안내');
  assert.equal(t.alerts[0].title, '칠판 토큰을 새로 만들까요?');
  assert.match(t.alerts[0].msg, /모든 칠판이 끊기고 QR로 다시 연결해야 합니다/);
  assert.equal(t.alerts[1].title, '한 번 더 확인합니다');
  assert.equal(t.alerts[2].title, '칠판 토큰을 새로 만들었습니다');
  assert.equal(t.props.BOARD_TOKEN, TOKEN);
  assert.equal(t.props.BOARD_TOKEN_HASH, HASH);
  assert.deepEqual(check(t, OLD_TOKEN), { ok: false, error: 'bad_token' }, '이전 토큰은 무효');
  assert.deepEqual(check(t, TOKEN), { ok: true });
  assert.equal(t.dialogs.length, 0);
  assert.ok(!JSON.stringify(t.alerts).includes(TOKEN), '안내에 토큰이 없다');
});

test('토큰 새로 만들기: 첫 번째나 두 번째에서 아니오면 아무것도 바뀌지 않는다', () => {
  for (const [answers, asked] of [[['NO'], 1], [['YES', 'NO'], 2]]) {
    const t = withToken({ answers: { alerts: answers } });
    t.run('menuBoardTokenRenew()');
    assert.equal(t.alerts.length, asked);
    assert.equal(t.props.BOARD_TOKEN, OLD_TOKEN);
    assert.equal(t.props.BOARD_TOKEN_HASH, OLD_HASH);
    assert.deepEqual(check(t, OLD_TOKEN), { ok: true });
  }
});

test('편집자가 아니면 보기도 새로 만들기도 하지 않는다 (forbidden)', () => {
  for (const fn of ['menuConnectionCode()', 'menuBoardTokenRenew()']) {
    const t = withToken({ email: 'stranger@example.com' });
    t.run(fn);
    assert.equal(t.alerts.length, 1);
    assert.match(t.alerts[0].msg, /편집자만/);
    assert.equal(t.dialogs.length, 0);
    assert.ok(!JSON.stringify(t.alerts).includes(OLD_TOKEN));
    assert.equal(t.props.BOARD_TOKEN, OLD_TOKEN);
  }
});

test('assertEditor_는 편집자가 아니면 code=forbidden 오류를 던지고, 메일을 알 수 없어도 같다', () => {
  for (const email of ['stranger@example.com', '']) {
    const t = make({ email });
    assert.throws(() => t.run('assertEditor_()'), (e) => e.code === 'forbidden');
  }
  const ok = make();
  assert.doesNotThrow(() => ok.run('assertEditor_()'));
});

test('안내창에 토큰이 아닌 오류 문구만 나온다 (실패해도 토큰이 새지 않는다)', () => {
  for (const fn of ['menuConnectionCode()', 'menuBoardTokenRenew()']) {
    const t = make();
    t.sandbox.PropertiesService.getScriptProperties = () => ({ getProperty: () => null, setProperty: () => { throw new Error('속성 저장 실패'); } });
    t.run(fn);
    assert.ok(!JSON.stringify(t.alerts).includes(TOKEN));
    assert.match(t.alerts.at(-1).title, /못했습니다/);
  }
});
