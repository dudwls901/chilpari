// server/Token.js(연결 코드 만들기 메뉴, 보드 토큰 검사)를 가짜 Apps Script 환경으로 시험한다.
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
const check = (t, token) => plain(t.run('(x) => checkBoardToken_(x)')(token));

test('연결 코드를 만들면 해시(검사용)와 평문(QR 연결용)을 저장하고 코드는 안내창에 한 번만 보여 준다', () => {
  const t = make();
  t.run('menuConnectionCode()');
  assert.equal(t.props.BOARD_TOKEN_HASH, HASH);
  assert.equal(t.props.BOARD_TOKEN, TOKEN, 'QR 연결용 평문 (2026-12-21 결정, 설계 6-1)');
  assert.equal(t.alerts.length, 0);
  assert.equal(t.dialogs.length, 1);
  assert.equal(t.dialogs[0].title, '연결 코드');
  assert.ok(t.dialogs[0].output.content.includes(`<textarea id="code" readonly>${URL_}#${TOKEN}</textarea>`));
  assert.ok(!t.dialogs[0].output.content.includes('<?'), '풀리지 않은 템플릿 표시가 없다');
});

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
  const t = make();
  t.run('menuConnectionCode()');
  const html = t.dialogs[0].output.content;
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const blobs = [];
  const listeners = {};
  const box = { value: `${URL_}#${TOKEN}`, select() {}, addEventListener() {} };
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
  assert.deepEqual(blobs, [{ text: `${URL_}#${TOKEN}\n`, type: 'text/plain;charset=utf-8' }]);
  assert.deepEqual(clicked, [{ href: 'blob:fake', download: 'chilpari-code.txt' }]);
  assert.match(els.message.textContent, /chilpari-code\.txt/);
});

test('코드의 특수 문자는 창 글에서 이스케이프된다', () => {
  const t = make({ serverUrl: 'https://script.google.com/macros/s/A"</textarea><b>/exec' });
  t.run('menuConnectionCode()');
  const html = t.dialogs[0].output.content;
  assert.ok(!html.includes('</textarea><b>'));
  assert.ok(html.includes('&lt;/textarea&gt;&lt;b&gt;'));
});

test('이 기능으로 서버 공개 함수가 늘지 않는다 (창 파일은 서버 함수를 부르지 않고, 전역 함수 목록은 setup-menu 시험이 지킨다)', () => {
  assert.ok(!/google\.script\.run/.test(pageCode(PAGE)));
  assert.ok(!/^function /m.test(readFileSync(new URL('../server/Token.js', import.meta.url), 'utf8').replace(/^function (menuConnectionCode|checkBoardToken_|sha256Hex_)\b/gm, '')), 'Token.js의 함수는 기존 셋뿐');
});

test('토큰 평문은 BOARD_TOKEN 한 곳에만 두고, 연결 코드는 속성·로그에 남지 않는다', () => {
  const t = make();
  t.run('menuConnectionCode()');
  const others = Object.entries(t.props).filter(([k]) => k !== 'BOARD_TOKEN');
  const stored = JSON.stringify(others);
  assert.ok(!stored.includes(TOKEN) && !stored.includes(URL_));
  assert.ok(!t.props.BOARD_TOKEN.includes('#'), '연결 코드(주소#토큰)는 저장하지 않는다');
  assert.ok(!t.events.some((e) => e.includes(TOKEN)));
});

test('다시 만들 때 안내에 QR로 연결한 칠판도 다시 연결해야 한다고 적고, 평문도 바뀐다', () => {
  const t = make({ props: { BOARD_TOKEN_HASH: 'f'.repeat(64), BOARD_TOKEN: 'e'.repeat(64) } });
  t.run('menuConnectionCode()');
  assert.match(t.alerts[0].msg, /QR로 연결한 칠판도 모두 다시 연결해야 합니다/);
  assert.equal(t.props.BOARD_TOKEN, TOKEN);
  assert.equal(t.props.BOARD_TOKEN_HASH, HASH);
});

test('방금 만든 토큰은 통과하고, 틀린 토큰과 없는 토큰은 bad_token', () => {
  const t = make();
  t.run('menuConnectionCode()');
  assert.deepEqual(check(t, TOKEN), { ok: true });
  for (const bad of ['0'.repeat(64), '', undefined, null, TOKEN.slice(1), TOKEN.toUpperCase(), { a: 1 }]) {
    assert.deepEqual(check(t, bad), { ok: false, error: 'bad_token' });
  }
});

test('연결 코드를 만들기 전에는 어떤 토큰도 bad_token', () => {
  const t = make();
  assert.deepEqual(check(t, TOKEN), { ok: false, error: 'bad_token' });
});

test('다시 만들기: 확인을 묻고, 예를 누르면 이전 토큰은 무효가 된다', () => {
  const t = make({ props: { BOARD_TOKEN_HASH: HASH }, answers: { alerts: ['YES'] }, uuids: ['aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', U2] });
  t.run('menuConnectionCode()');
  assert.equal(t.alerts[0].title, '연결 코드를 다시 만들까요?');
  assert.notEqual(t.props.BOARD_TOKEN_HASH, HASH);
  assert.deepEqual(check(t, TOKEN), { ok: false, error: 'bad_token' }, '이전 코드는 무효');
  assert.equal(t.alerts.length, 1, '확인 창');
  assert.equal(t.dialogs.length, 1, '새 코드 창');
});

test('다시 만들기에서 아니오를 누르면 아무것도 바뀌지 않는다', () => {
  const t = make({ props: { BOARD_TOKEN_HASH: HASH }, answers: { alerts: ['NO'] } });
  t.run('menuConnectionCode()');
  assert.equal(t.props.BOARD_TOKEN_HASH, HASH);
  assert.equal(t.alerts.length, 1);
  assert.equal(t.dialogs.length, 0);
  assert.deepEqual(check(t, TOKEN), { ok: true });
});

test('웹앱을 배포하기 전(주소 없음)이면 만들지 않고 안내한다', () => {
  const t = make({ serverUrl: '' });
  t.run('menuConnectionCode()');
  assert.equal(t.props.BOARD_TOKEN_HASH, undefined);
  assert.match(t.alerts[0].msg, /배포/);
});

test('편집자가 아니면 만들지 않는다 (forbidden)', () => {
  const t = make({ email: 'stranger@example.com' });
  t.run('menuConnectionCode()');
  assert.equal(t.props.BOARD_TOKEN_HASH, undefined);
  assert.match(t.alerts[0].msg, /편집자만/);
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
  const t = make();
  t.sandbox.PropertiesService.getScriptProperties = () => ({ getProperty: () => null, setProperty: () => { throw new Error('속성 저장 실패'); } });
  t.run('menuConnectionCode()');
  assert.ok(!JSON.stringify(t.alerts).includes(TOKEN));
});
