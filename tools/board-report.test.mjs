// server/Board.js의 boardReport를 가짜 Apps Script 환경으로 시험한다.
// 배포한 웹앱에서 실제로 반영되는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const STUDENT_HEADER = ['학년', '반', '번호', '이름', '표시여부'];
const CALL_HEADER = ['순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형', '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태'];
const ROSTER = [[1, 1, 1, '별하율', 'Y'], [1, 2, 1, '솔민준', 'Y']];
const U1 = '3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b';
const U2 = '11111111-2222-4333-8444-555555555555';
const TOKEN = U1.replaceAll('-', '') + U2.replaceAll('-', '');
const HASH = createHash('sha256').update(TOKEN).digest('hex');
const T0 = '2026-12-10T09:00:00.000Z';
const T1 = '2026-12-10T09:00:04.000Z';
const T2 = '2026-12-10T09:00:09.000Z';

function env(options = {}) {
  const students = fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER });
  const calls = fakeSheet('호출', { header: CALL_HEADER, stripQuote: true });
  const t = setup({ sheets: options.noCalls ? [students] : [students, calls], props: { BOARD_TOKEN_HASH: HASH }, ...options });
  t.at = (iso) => t.run(`nowIso_ = () => '${iso}'`);
  t.at(T0);
  t.calls = calls;
  t.send = (req = {}) => plain(t.run(`(r) => sendCall('${TEST_TEACHER_KEY}', r)`)({ sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1, ...req }));
  t.report = (...args) => plain(t.run('(a, b, c, d) => boardReport(a, b, c, d)')(...args));
  t.row = (r) => plain(calls.getRange(r, 1, 1, 16).getValues()[0]);
  t.col = (r, name) => t.row(r)[CALL_HEADER.indexOf(name)];
  return t;
}
const sent = (t, req) => t.send(req).call.id;

test('수신 보고: 접수 → 보드 수신, 수신시각이 찍힌다', () => {
  const t = env();
  const id = sent(t, {});
  t.at(T1);
  assert.deepEqual(t.report(TOKEN, id, 'RECEIVED'), { ok: true, status: 'BOARD_RECEIVED' });
  assert.equal(t.col(2, '상태'), 'BOARD_RECEIVED');
  assert.equal(t.col(2, '수신시각'), T1);
  assert.equal(t.col(2, '표시시각'), '');
});

test('표시 보고: 표시 시도, 표시시각과 표시상태가 저장된다', () => {
  const t = env();
  const id = sent(t, {});
  t.at(T1); t.report(TOKEN, id, 'RECEIVED');
  t.at(T2);
  assert.deepEqual(t.report(TOKEN, id, 'DISPLAYED', 'UNKNOWN'), { ok: true, status: 'DISPLAY_ATTEMPTED' });
  assert.equal(t.col(2, '상태'), 'DISPLAY_ATTEMPTED');
  assert.equal(t.col(2, '수신시각'), T1);
  assert.equal(t.col(2, '표시시각'), T2);
  assert.equal(t.col(2, '표시상태'), 'UNKNOWN');
});

test('수신 보고가 유실돼도 표시 보고를 받고 수신시각을 채운다', () => {
  const t = env();
  const id = sent(t, {});
  t.at(T2);
  assert.equal(t.report(TOKEN, id, 'DISPLAYED', 'ANDROID').status, 'DISPLAY_ATTEMPTED');
  assert.equal(t.col(2, '수신시각'), T2);
  assert.equal(t.col(2, '표시상태'), 'ANDROID');
});

test('같은 보고가 또 와도 ok이고 시각을 덮어쓰지 않으며 시트에 쓰지도 않는다', () => {
  const t = env();
  const id = sent(t, {});
  t.at(T1); t.report(TOKEN, id, 'RECEIVED');
  t.at(T2);
  const writes = t.calls.log.values.length;
  assert.deepEqual(t.report(TOKEN, id, 'RECEIVED'), { ok: true, status: 'BOARD_RECEIVED' });
  assert.equal(t.col(2, '수신시각'), T1);
  t.report(TOKEN, id, 'DISPLAYED', 'UNKNOWN');
  const after = t.calls.log.values.length;
  t.at('2026-12-10T09:00:20.000Z');
  assert.deepEqual(t.report(TOKEN, id, 'DISPLAYED', 'ANDROID'), { ok: true, status: 'DISPLAY_ATTEMPTED' });
  assert.deepEqual(t.report(TOKEN, id, 'RECEIVED'), { ok: true, status: 'DISPLAY_ATTEMPTED' }, '뒤로 가지 않는다');
  assert.equal(t.col(2, '표시시각'), T2);
  assert.equal(t.col(2, '표시상태'), 'UNKNOWN', '처음 보고가 남는다');
  assert.equal(t.calls.log.values.length, after, '변화가 없으면 쓰지 않는다');
  assert.equal(after, writes + 1);
});

test('보고는 상태 네 열만 쓰고 다른 열은 건드리지 않는다', () => {
  const t = env();
  const id = sent(t, { message: '=1+1', place: '과학실' });
  const before = t.row(2);
  t.at(T1); t.report(TOKEN, id, 'RECEIVED');
  const w = t.calls.log.values.at(-1);
  assert.deepEqual([w.r, w.c, w.v.length, w.v[0].length], [2, 13, 1, 4]);
  const after = t.row(2);
  assert.deepEqual(after.slice(0, 12), before.slice(0, 12));
});

test('만료 정각까지는 보고를 받는다', () => {
  const t = env();
  const id = sent(t, {});
  t.at('2026-12-10T09:10:00.000Z');
  assert.equal(t.report(TOKEN, id, 'RECEIVED').status, 'BOARD_RECEIVED');
});

test('만료된 호출은 expired로 거부하고 쓰지 않는다 (수신·표시 모두)', () => {
  const t = env();
  const id = sent(t, {});
  t.at('2026-12-10T09:10:00.001Z');
  const writes = t.calls.log.values.length;
  assert.deepEqual(t.report(TOKEN, id, 'RECEIVED'), { ok: false, error: 'expired' });
  assert.deepEqual(t.report(TOKEN, id, 'DISPLAYED', 'UNKNOWN'), { ok: false, error: 'expired' });
  assert.equal(t.calls.log.values.length, writes);
});

test('표시 시도가 기록된 호출은 만료 뒤에도 그대로다', () => {
  const t = env();
  const id = sent(t, {});
  t.at(T1); t.report(TOKEN, id, 'DISPLAYED', 'UNKNOWN');
  t.at('2026-12-10T10:00:00.000Z');
  assert.deepEqual(t.report(TOKEN, id, 'DISPLAYED', 'UNKNOWN'), { ok: true, status: 'DISPLAY_ATTEMPTED' });
  assert.equal(t.col(2, '상태'), 'DISPLAY_ATTEMPTED');
});

test('없는 호출ID는 not_found', () => {
  const t = env();
  sent(t, {});
  assert.deepEqual(t.report(TOKEN, '0'.repeat(32), 'RECEIVED'), { ok: false, error: 'not_found' });
});

test('여러 호출 중 해당 호출만 바뀐다', () => {
  const t = env();
  sent(t, {});
  const b = sent(t, { grade: 1, class: 2 });
  t.at(T1); t.report(TOKEN, b, 'RECEIVED');
  assert.equal(t.col(2, '상태'), 'ACCEPTED');
  assert.equal(t.col(3, '상태'), 'BOARD_RECEIVED');
});

// [이름, 토큰]
for (const [name, token] of [['틀린 토큰', '0'.repeat(64)], ['토큰 없음', undefined]]) {
  test(`${name} → bad_token, 잠금도 시트도 건드리지 않는다`, () => {
    const t = env();
    const id = sent(t, {});
    t.events.length = 0;
    const writes = t.calls.log.values.length;
    assert.deepEqual(t.report(token, id, 'RECEIVED'), { ok: false, error: 'bad_token' });
    assert.deepEqual(t.events, []);
    assert.equal(t.calls.log.values.length, writes);
  });
}

// [이름, 인자(토큰 뒤), 기대 오류]
for (const [name, args, error] of [
  ['호출ID 형식', ['abc', 'RECEIVED'], 'bad_request'],
  ['단계가 이상함', ['f'.repeat(32), 'AUTO_CLOSED'], 'bad_stage'],
  ['표시상태 없음', ['f'.repeat(32), 'DISPLAYED'], 'bad_display_state'],
]) {
  test(`잘못된 인자(${name}) → ${error}, 잠금을 잡지 않는다`, () => {
    const t = env();
    sent(t, {});
    t.events.length = 0;
    assert.deepEqual(t.report(TOKEN, ...args), { ok: false, error });
    assert.deepEqual(t.events, []);
  });
}

test('잠금: 얻고 → 쓰고 → 반영하고 → 푼다', () => {
  const t = env();
  const id = sent(t, {});
  t.events.length = 0;
  const getRange = t.calls.getRange;
  t.calls.getRange = (...a) => {
    const r = getRange(...a);
    const setValues = r.setValues.bind(r);
    r.setValues = (v) => { t.events.push('write'); return setValues(v); };
    return r;
  };
  t.report(TOKEN, id, 'RECEIVED');
  assert.deepEqual(t.events, ['lock', 'write', 'flush', 'unlock'], '쓴 뒤 반영(flush)하고 나서 잠금을 푼다');
});

test('잠금을 얻지 못하면 busy이고 쓰지 않는다', () => {
  const t = env();
  const id = sent(t, {});
  t.events.length = 0;
  t.sandbox.LockService.getScriptLock = () => ({ waitLock() { throw new Error('x'); }, releaseLock() { t.events.push('unlock'); } });
  assert.deepEqual(t.report(TOKEN, id, 'RECEIVED'), { ok: false, error: 'busy' });
  assert.ok(!t.events.includes('unlock'));
});

test('쓰기가 실패해도 잠금은 풀리고 server_error만 나간다', () => {
  const t = env();
  const id = sent(t, {});
  t.events.length = 0;
  t.calls.getRange = (r, c, nr, nc) => ({
    getValues: () => (nr === 1 && nc === 16 ? [plain(t.row(2))] : [[id]]),
    setValues() { throw new Error('시험용 오류 문구'); },
  });
  const res = t.report(TOKEN, id, 'RECEIVED');
  assert.deepEqual(res, { ok: false, error: 'server_error' });
  assert.deepEqual(t.events.filter((e) => e === 'lock' || e === 'unlock'), ['lock', 'unlock']);
});

test('호출 시트가 없으면 not_ready', () => {
  const t = env({ noCalls: true });
  assert.deepEqual(t.report(TOKEN, 'f'.repeat(32), 'RECEIVED'), { ok: false, error: 'not_ready' });
});

test('호출이 없는 시트는 not_found', () => {
  const t = env();
  assert.deepEqual(t.report(TOKEN, 'f'.repeat(32), 'RECEIVED'), { ok: false, error: 'not_found' });
});

test('boardPoll로 받은 호출을 그대로 보고할 수 있다 (연결)', () => {
  const t = env();
  sent(t, {});
  const polled = plain(t.run('(a, b, c, d) => boardPoll(a, b, c, d)')(TOKEN, 1, 1, 0));
  assert.equal(polled.calls.length, 1);
  t.at(T1);
  assert.equal(t.report(TOKEN, polled.calls[0].id, 'RECEIVED').status, 'BOARD_RECEIVED');
});
