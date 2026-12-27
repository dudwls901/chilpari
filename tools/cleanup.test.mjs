// server/Cleanup.js(정리 작업)와 초기화 메뉴의 트리거 켜기를 가짜 Apps Script 환경으로 시험한다.
// 트리거가 실제로 도는지, 오래된 본문이 실제 시트에서 지워지는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const STUDENT_HEADER = ['학년', '반', '번호', '이름', '표시여부'];
const CALL_HEADER = ['순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형', '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태'];
const ROSTER = [[1, 1, 1, '별하율', 'Y'], [1, 2, 1, '솔민준', 'Y']];
const T0 = Date.parse('2026-12-10T09:00:00.000Z');
const at = (ms) => new Date(T0 + ms).toISOString();
const MIN = 60 * 1000;
const H = 60 * MIN;
const D = 24 * H;
const R = 30 * D; // 본문 보존 기간 30일 (BODY_RETENTION_SEC)

function env(options = {}) {
  const { data, ...rest } = options;
  const students = fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER });
  const calls = fakeSheet('호출', { header: CALL_HEADER, stripQuote: true, data });
  const t = setup({ sheets: options.noCalls ? [students] : [students, calls], ...rest });
  t.at = (ms) => t.run(`nowIso_ = () => '${at(ms)}'`);
  t.at(0);
  t.calls = calls;
  t.cleanup = () => plain(t.run('cleanupCalls_()'));
  t.row = (r) => plain(calls.getRange(r, 1, 1, 16).getValues()[0]);
  t.col = (r, name) => t.row(r)[CALL_HEADER.indexOf(name)];
  // 시트 2행 이후 쓰기만 모은다 (머리글 읽기는 제외)
  t.writes = () => calls.log.values.map((w) => ({ r: w.r, c: w.c, nr: w.v.length, nc: w.v[0].length, v: w.v }));
  return t;
}

// 호출 시트의 한 줄 (가명). 기본: 생성 T0, 만료 T0+10분, 접수
function callRow(extra = {}) {
  const v = {
    순번: 1, 호출ID: 'a'.repeat(32), 생성시각: at(0), 만료시각: at(10 * MIN), 보낸사람: '가명교사', 학년: 1, 반: 1, 유형: 'STUDENT',
    번호: 1, 이름: '별하율', 메시지: '가방', 장소: '교무실', 상태: 'ACCEPTED', 수신시각: '', 표시시각: '', 표시상태: '', ...extra,
  };
  return CALL_HEADER.map((c) => v[c]);
}
const uid = (n) => String(n).padStart(32, '0');

// ---- 트리거 켜기 (초기화 메뉴) ----

test('초기화: 정리 트리거를 한 번 만든다 (1시간마다 cleanupCalls)', () => {
  const t = setup({ sheets: [fakeSheet('시트1')] });
  t.run('menuInit()');
  assert.deepEqual(plain(t.triggers), [{ handler: 'cleanupCalls', type: 'CLOCK', hours: 1 }]);
  assert.match(t.alerts[0].msg, /정리 작업을 켰습니다/);
});

test('초기화를 한 번 더 해도 트리거가 늘지 않는다', () => {
  const t = setup({ sheets: [fakeSheet('시트1')] });
  t.run('menuInit()');
  t.run('menuInit()');
  t.run('menuInit()');
  assert.equal(t.triggers.length, 1);
  assert.match(t.alerts[1].msg, /이미 켜져 있습니다/);
});

test('이미 겹쳐 있는 정리 트리거는 하나만 남기고, 다른 함수의 트리거는 건드리지 않는다', () => {
  const t = setup({
    sheets: [fakeSheet('시트1')],
    initialTriggers: [{ handler: 'cleanupCalls', type: 'CLOCK', hours: 1 }, { handler: 'other', type: 'CLOCK', hours: 6 }, { handler: 'cleanupCalls', type: 'CLOCK', hours: 1 }],
  });
  t.run('menuInit()');
  assert.deepEqual(t.triggers.map((x) => x.handler).sort(), ['cleanupCalls', 'other']);
});

test('편집자가 아니면 트리거도 만들지 않는다', () => {
  const t = setup({ email: 'stranger@example.com', sheets: [fakeSheet('시트1')] });
  t.run('menuInit()');
  assert.equal(t.triggers.length, 0);
});

test('트리거를 못 만들어도 초기화 결과는 보여 주고 이유 문구는 내보내지 않는다', () => {
  const t = setup({ sheets: [fakeSheet('시트1')], triggerFails: true });
  t.run('menuInit()');
  assert.deepEqual(t.list.map((s) => s.getName()).sort(), ['학생', '호출']);
  assert.match(t.alerts[0].msg, /'학생' 시트를 만들었습니다/);
  assert.match(t.alerts[0].msg, /정리 작업을 켜지 못했습니다/);
  assert.ok(!t.alerts[0].msg.includes('시험용'));
});

test('cleanupCalls는 화면에서 불러도 아무것도 돌려주지 않는다', () => {
  const t = env();
  assert.equal(t.run('cleanupCalls()'), undefined);
  assert.equal(t.run('typeof cleanupCalls_'), 'function');
  assert.equal(t.run('typeof writeCleanup_'), 'function');
});

// ---- 만료 처리 ----

test('만료: 지난 접수·보드 수신만 EXPIRED로 바꾸고 상태 칸 하나만 쓴다', () => {
  const t = env({
    data: [
      callRow({ 순번: 1, 호출ID: uid(1), 상태: 'ACCEPTED' }), // 만료 대상
      callRow({ 순번: 2, 호출ID: uid(2), 상태: 'BOARD_RECEIVED', 수신시각: at(MIN) }), // 만료 대상
      callRow({ 순번: 3, 호출ID: uid(3), 상태: 'DISPLAY_ATTEMPTED', 수신시각: at(MIN), 표시시각: at(2 * MIN), 표시상태: 'UNKNOWN' }), // 그대로
      callRow({ 순번: 4, 호출ID: uid(4), 상태: 'EXPIRED' }), // 그대로
      callRow({ 순번: 5, 호출ID: uid(5), 상태: 'ACCEPTED', 생성시각: at(9 * MIN), 만료시각: at(19 * MIN) }), // 아직 전
    ],
  });
  t.at(11 * MIN);
  assert.deepEqual(t.cleanup(), { ok: true, expired: 2, cleared: 0 });
  assert.deepEqual(t.calls.log.values.map((w) => ({ r: w.r, c: w.c, v: w.v })), [{ r: 2, c: 13, v: [['EXPIRED'], ['EXPIRED']] }]);
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => t.col(n + 1, '상태')), ['EXPIRED', 'EXPIRED', 'DISPLAY_ATTEMPTED', 'EXPIRED', 'ACCEPTED']);
  assert.equal(t.col(3, '수신시각'), at(MIN), '다른 열은 그대로');
  assert.equal(t.col(2, '이름'), '별하율', '30일 전에는 본문을 남긴다');
});

test('만료 시각 정각은 아직 만료가 아니다', () => {
  const t = env({ data: [callRow()] });
  t.at(10 * MIN);
  assert.deepEqual(t.cleanup(), { ok: true, expired: 0, cleared: 0 });
  assert.deepEqual(t.calls.log.values, []);
  t.at(10 * MIN + 1);
  assert.equal(t.cleanup().expired, 1);
});

test('떨어져 있는 행은 따로 쓴다 (사이의 행을 덮어쓰지 않는다)', () => {
  const t = env({ data: [callRow({ 순번: 1 }), callRow({ 순번: 2, 상태: 'DISPLAY_ATTEMPTED' }), callRow({ 순번: 3 })] });
  t.at(11 * MIN);
  t.cleanup();
  assert.deepEqual(t.writes().map((w) => [w.r, w.nr]), [[2, 1], [4, 1]]);
});

// ---- 본문 삭제 ----

test('본문 삭제: 30일이 지난 행의 보낸사람·이름·메시지·장소만 비우고 순번·상태·시각은 남긴다', () => {
  const old = callRow({ 순번: 1, 호출ID: uid(1), 상태: 'DISPLAY_ATTEMPTED', 수신시각: at(MIN), 표시시각: at(2 * MIN), 표시상태: 'UNKNOWN' });
  const t = env({ data: [old, callRow({ 순번: 2, 호출ID: uid(2), 생성시각: at(2 * H), 만료시각: at(2 * H + 10 * MIN), 상태: 'DISPLAY_ATTEMPTED' })] });
  t.at(R + MIN);
  assert.deepEqual(t.cleanup(), { ok: true, expired: 0, cleared: 1 });
  assert.deepEqual(t.row(2), callRow({ 순번: 1, 호출ID: uid(1), 상태: 'DISPLAY_ATTEMPTED', 수신시각: at(MIN), 표시시각: at(2 * MIN), 표시상태: 'UNKNOWN', 보낸사람: '', 이름: '', 메시지: '', 장소: '' }));
  assert.equal(t.col(3, '이름'), '별하율', '30일 안 된 행은 그대로');
  // 쓴 칸: 보낸사람(E=5) 한 칸, 이름·메시지·장소(J~L=10~12) 세 칸. 다른 열은 쓰지 않는다
  assert.deepEqual(t.writes().map((w) => [w.r, w.c, w.nr, w.nc, w.v]), [[2, 5, 1, 1, [['']]], [2, 10, 1, 3, [['', '', '']]]]);
});

test('본문 삭제: 정확히 30일은 아직이고, 이미 비운 행은 다시 쓰지 않는다', () => {
  const t = env({ data: [callRow({ 순번: 1 }), callRow({ 순번: 2, 보낸사람: '', 이름: '', 메시지: '', 장소: '' })] });
  t.at(R);
  t.cleanup();
  assert.deepEqual(plain(t.calls.log.values).filter((w) => w.c !== 13), [], '30일 정각에는 본문을 지우지 않는다');
  t.at(R + 1);
  t.cleanup();
  assert.deepEqual(t.writes().filter((w) => w.c !== 13).map((w) => w.r), [2, 2], '비어 있던 3행은 쓰지 않는다');
});

test('이어진 행은 한 번에 쓴다', () => {
  const t = env({ data: [callRow({ 순번: 1 }), callRow({ 순번: 2 }), callRow({ 순번: 3 })] });
  t.at(R + H);
  t.cleanup();
  const bodies = t.writes().filter((w) => w.c !== 13);
  assert.deepEqual(bodies.map((w) => [w.r, w.c, w.nr, w.nc]), [[2, 5, 3, 1], [2, 10, 3, 3]]);
});

test('다시 실행해도 더 쓰지 않는다 (멱등)', () => {
  const t = env({ data: [callRow({ 순번: 1 }), callRow({ 순번: 2, 상태: 'BOARD_RECEIVED' })] });
  t.at(R + H);
  t.cleanup();
  const count = t.calls.log.values.length;
  assert.deepEqual(t.cleanup(), { ok: true, expired: 0, cleared: 0 });
  assert.equal(t.calls.log.values.length, count);
});

test('읽을 수 없는 줄은 건드리지 않는다', () => {
  const t = env({ data: [callRow({ 순번: '' }), callRow({ 순번: 2, 만료시각: '아님', 생성시각: '아님' })] });
  t.at(R + D);
  assert.deepEqual(t.cleanup(), { ok: true, expired: 0, cleared: 0 });
  assert.deepEqual(t.calls.log.values, []);
});

test('호출이 하나도 없으면 아무것도 하지 않는다', () => {
  const t = env();
  assert.deepEqual(t.cleanup(), { ok: true, expired: 0, cleared: 0 });
  assert.deepEqual(t.calls.log.values, []);
});

test('보낸 호출을 시간 순서대로 정리한다 (sendCall로 쓴 줄, 작은따옴표 접두 포함)', () => {
  const t = env();
  const send = (n) => plain(t.run(`(r) => sendCall('${TEST_TEACHER_KEY}', r)`)({ sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1, message: `=메모${n}`, place: '교무실' }));
  t.at(0);
  send(1);
  t.at(MIN);
  send(2);
  t.at(10 * MIN + 1000); // 첫 호출만 만료
  assert.deepEqual(t.cleanup(), { ok: true, expired: 1, cleared: 0 });
  assert.equal(t.col(2, '상태'), 'EXPIRED');
  assert.equal(t.col(3, '상태'), 'ACCEPTED');
  t.at(11 * MIN + 1);
  assert.equal(t.cleanup().expired, 1);
  t.at(R + H);
  assert.deepEqual(t.cleanup(), { ok: true, expired: 0, cleared: 2 });
  for (const r of [2, 3]) {
    assert.deepEqual([t.col(r, '보낸사람'), t.col(r, '이름'), t.col(r, '메시지'), t.col(r, '장소')], ['', '', '', '']);
    assert.equal(t.col(r, '상태'), 'EXPIRED');
    assert.ok(t.col(r, '호출ID').length === 32 && t.col(r, '생성시각'));
  }
  assert.deepEqual([t.col(2, '순번'), t.col(3, '순번')], [1, 2]);
});

// ---- 잠금과 반영 ----

test('잠금을 얻은 뒤에 읽고 쓰고, flush한 다음에 잠금을 푼다', () => {
  const t = env({ data: [callRow({ 순번: 1 })] });
  const orig = t.calls.getRange;
  t.calls.getRange = (r, ...rest) => { if (r >= 2) t.events.push('sheet:' + r); return orig(r, ...rest); };
  t.at(11 * MIN);
  t.cleanup();
  assert.deepEqual(t.events.filter((e) => !e.startsWith('error')), ['lock', 'sheet:2', 'sheet:2', 'flush', 'unlock']);
});

test('바꿀 것이 없으면 flush하지 않지만 잠금은 잡고 푼다', () => {
  const t = env({ data: [callRow({ 순번: 1 })] });
  t.cleanup();
  assert.deepEqual(t.events, ['lock', 'unlock']);
});

test('잠금을 기다리는 사이 보드 보고가 반영돼도 덮어쓰지 않는다 (잠금 안에서 다시 읽는다)', () => {
  const t = env({ data: [callRow({ 순번: 1 })] });
  const orig = t.sandbox.LockService.getScriptLock;
  t.sandbox.LockService.getScriptLock = () => {
    const l = orig();
    const wait = l.waitLock;
    l.waitLock = () => { wait(); t.calls.cells[1][12] = 'DISPLAY_ATTEMPTED'; }; // 기다리는 동안 보고가 끝났다
    return l;
  };
  t.at(11 * MIN);
  assert.deepEqual(t.cleanup(), { ok: true, expired: 0, cleared: 0 });
  assert.equal(t.col(2, '상태'), 'DISPLAY_ATTEMPTED');
});

test('잠금을 10초 안에 못 얻으면 아무것도 쓰지 않고 busy', () => {
  const t = env({ data: [callRow({ 순번: 1 })], lockTimeout: true });
  t.at(R + D);
  assert.deepEqual(t.cleanup(), { ok: false, error: 'busy' });
  assert.deepEqual(t.calls.log.values, []);
  assert.ok(!t.events.includes('unlock'), '얻지 못한 잠금은 풀지 않는다');
});

test('쓰다가 실패해도 잠금을 풀고 server_error만 돌려준다 (문구는 로그에만)', () => {
  const t = env({ data: [callRow({ 순번: 1 })] });
  const orig = t.calls.getRange;
  t.calls.getRange = (...a) => {
    const range = orig(...a);
    if (a[0] === 2 && a[1] === 13) range.setValues = () => { throw new Error('비밀 문구 쓰기 오류'); };
    return range;
  };
  t.at(11 * MIN);
  const res = t.cleanup();
  assert.deepEqual(res, { ok: false, error: 'server_error' });
  assert.ok(!JSON.stringify(res).includes('비밀'));
  assert.ok(t.events.includes('unlock'));
  assert.ok(t.events.some((e) => e.startsWith('error: ') && e.includes('비밀 문구')));
  assert.equal(t.run('cleanupCalls()'), undefined, '트리거 진입점은 예외도 내보내지 않는다');
});

test('호출 시트가 없거나 머리글이 다르면 not_ready (잠금도 잡지 않는다)', () => {
  const none = env({ noCalls: true });
  assert.deepEqual(none.cleanup(), { ok: false, error: 'not_ready' });
  assert.deepEqual(none.events, []);
  const wrong = setup({ sheets: [fakeSheet('호출', { header: ['순번', '틀림'] })] });
  assert.deepEqual(plain(wrong.run('cleanupCalls_()')), { ok: false, error: 'not_ready' });
});
