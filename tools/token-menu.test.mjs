// server/Token.js(연결 코드 만들기 메뉴, 보드 토큰 검사)를 가짜 Apps Script 환경으로 시험한다.
// 배포한 웹앱에서 관리 함수가 거부되는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { plain, setup } from './fake-apps-script.mjs';

const U1 = '3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b';
const U2 = '11111111-2222-4333-8444-555555555555';
const TOKEN = U1.replaceAll('-', '') + U2.replaceAll('-', ''); // 시험용 값(UUID 두 개를 이은 것)
const URL_ = 'https://script.google.com/macros/s/EXAMPLE/exec';
const HASH = createHash('sha256').update(TOKEN).digest('hex');
const make = (opts = {}) => setup({ uuids: [U1, U2], ...opts });
const check = (t, token) => plain(t.run('(x) => checkBoardToken_(x)')(token));

test('연결 코드를 만들면 해시만 저장하고 코드는 안내창에 한 번만 보여 준다', () => {
  const t = make();
  t.run('menuConnectionCode()');
  assert.equal(t.props.BOARD_TOKEN_HASH, HASH);
  assert.equal(t.alerts.length, 1);
  assert.ok(t.alerts[0].msg.includes(`${URL_}#${TOKEN}`));
});

test('토큰 평문과 연결 코드는 속성·로그에 남지 않는다', () => {
  const t = make();
  t.run('menuConnectionCode()');
  const stored = JSON.stringify(t.props);
  assert.ok(!stored.includes(TOKEN) && !stored.includes(URL_));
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
  assert.equal(t.alerts.length, 2, '확인 창 + 새 코드 창');
});

test('다시 만들기에서 아니오를 누르면 아무것도 바뀌지 않는다', () => {
  const t = make({ props: { BOARD_TOKEN_HASH: HASH }, answers: { alerts: ['NO'] } });
  t.run('menuConnectionCode()');
  assert.equal(t.props.BOARD_TOKEN_HASH, HASH);
  assert.equal(t.alerts.length, 1);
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
