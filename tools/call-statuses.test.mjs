// server/Status.js의 getCallStatuses를 가짜 Apps Script 환경으로 시험한다.
// 배포한 웹앱에서 실제로 읽히는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const STUDENT_HEADER = ['학년', '반', '번호', '이름', '표시여부'];
const CALL_HEADER = ['순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형', '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태'];
const ROSTER = [[1, 1, 1, '별하율', 'Y'], [1, 2, 1, '솔민준', 'Y'], [2, 1, 1, '꿈도윤', 'Y']];
const U1 = '3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b';
const U2 = '11111111-2222-4333-8444-555555555555';
const TOKEN = U1.replaceAll('-', '') + U2.replaceAll('-', '');
const HASH = createHash('sha256').update(TOKEN).digest('hex');
const T0 = '2026-12-10T09:00:00.000Z';
const T1 = '2026-12-10T09:00:04.000Z';
const T2 = '2026-12-10T09:00:09.000Z';
const EXPIRES = '2026-12-10T09:10:00.000Z'; // T0 + CALL_TTL_SEC(600)
const AFTER = '2026-12-10T09:10:00.001Z';

function env(options = {}) {
  const students = fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER });
  const calls = fakeSheet('호출', { header: CALL_HEADER, stripQuote: true });
  const t = setup({ sheets: options.noCalls ? [students] : [students, calls], props: { BOARD_TOKEN_HASH: HASH }, ...options });
  t.at = (iso) => t.run(`nowIso_ = () => '${iso}'`);
  t.at(T0);
  t.calls = calls;
  t.send = (req = {}) => plain(t.run(`(r) => sendCall('${TEST_TEACHER_KEY}', r)`)({ sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1, message: '준비물', place: '과학실', ...req }));
  t.report = (...args) => plain(t.run('(a, b, c, d) => boardReport(a, b, c, d)')(...args));
  t.poll = (...args) => plain(t.run('(a, b, c, d) => boardPoll(a, b, c, d)')(...args));
  t.statuses = (ids) => plain(t.run(`(x) => getCallStatuses('${TEST_TEACHER_KEY}', x)`)(ids));
  return t;
}
const sent = (t, req) => t.send(req).call.id;
const hex = (n) => String(n).padStart(32, 'a');

test('방금 보낸 호출은 접수, 보드는 신호 없음(null)', () => {
  const t = env();
  const id = sent(t, {});
  assert.deepEqual(t.statuses([id]), {
    ok: true,
    calls: [{ id, status: 'ACCEPTED', receivedAt: '', displayedAt: '', displayState: '' }],
    boards: { '1-1': null },
    scheduled: [],
    apiVersion: 1,
  });
});

test('보고가 반영된 상태·시각이 나온다 (수신 → 표시 시도)', () => {
  const t = env();
  const id = sent(t, {});
  t.at(T1); t.report(TOKEN, id, 'RECEIVED');
  assert.deepEqual(t.statuses([id]).calls[0], { id, status: 'BOARD_RECEIVED', receivedAt: T1, displayedAt: '', displayState: '' });
  t.at(T2); t.report(TOKEN, id, 'DISPLAYED', 'ANDROID');
  assert.deepEqual(t.statuses([id]).calls[0], { id, status: 'DISPLAY_ATTEMPTED', receivedAt: T1, displayedAt: T2, displayState: 'ANDROID' });
});

test('boards는 보드 폴링이 남긴 마지막 신호 시각', () => {
  const t = env();
  const id = sent(t, {});
  t.at(T1); t.poll(TOKEN, 1, 1, 0);
  assert.deepEqual(t.statuses([id]).boards, { '1-1': T1 });
});

test('boards는 호출을 찾은 반만 담는다 (다른 반 신호는 나오지 않는다)', () => {
  const t = env();
  const a = sent(t, { class: 1 });
  const b = sent(t, { class: 2 });
  sent(t, { grade: 2, class: 1 }); // 요청하지 않은 반
  t.poll(TOKEN, 1, 1, 0); t.poll(TOKEN, 1, 2, 0); t.poll(TOKEN, 2, 1, 0); t.poll(TOKEN, 3, 3, 0);
  assert.deepEqual(Object.keys(t.statuses([a, b]).boards).sort(), ['1-1', '1-2']);
  assert.deepEqual(Object.keys(t.statuses([a]).boards), ['1-1']);
});

test('같은 반 호출이 여러 건이어도 boards 키는 한 번', () => {
  const t = env();
  const a = sent(t, {});
  const b = sent(t, { type: 'CLASS', number: null });
  assert.deepEqual(Object.keys(t.statuses([a, b]).boards), ['1-1']);
});

test('만료 시각 정각은 아직 접수, 지나면 EXPIRED로 계산하고 시트는 그대로', () => {
  const t = env();
  const id = sent(t, {});
  assert.equal(plain(t.calls.getRange(2, 4).getValue()), EXPIRES);
  t.at(EXPIRES);
  assert.equal(t.statuses([id]).calls[0].status, 'ACCEPTED');
  t.at(AFTER);
  const writes = t.calls.log.values.length;
  assert.equal(t.statuses([id]).calls[0].status, 'EXPIRED');
  assert.equal(t.calls.log.values.length, writes, '읽기만 한다');
  assert.equal(plain(t.calls.getRange(2, 13).getValue()), 'ACCEPTED', '시트의 저장된 상태는 그대로');
});

test('보드 수신 상태도 만료가 지나면 EXPIRED, 표시 시도는 만료 뒤에도 그대로', () => {
  const t = env();
  const received = sent(t, {});
  const displayed = sent(t, { type: 'CLASS', number: null });
  t.at(T1); t.report(TOKEN, received, 'RECEIVED'); t.report(TOKEN, displayed, 'DISPLAYED', 'UNKNOWN');
  t.at(AFTER);
  const r = t.statuses([received, displayed]);
  assert.deepEqual(r.calls.map((c) => c.status), ['EXPIRED', 'DISPLAY_ATTEMPTED']);
});

test('없는 ID는 응답에서 빠진다. 모두 없으면 calls와 boards가 비어 있다', () => {
  const t = env();
  const id = sent(t, {});
  assert.deepEqual(t.statuses([hex(1), id, hex(2)]).calls.map((c) => c.id), [id]);
  assert.deepEqual(t.statuses([hex(1)]), { ok: true, calls: [], boards: {}, scheduled: [], apiVersion: 1 });
});

test('빈 배열은 ok, 호출 시트가 없어도 읽지 않고 돌려준다', () => {
  assert.deepEqual(env({ noCalls: true }).statuses([]), { ok: true, calls: [], boards: {}, scheduled: [], apiVersion: 1 });
});

test('50개는 받고 51개는 too_many', () => {
  const t = env();
  const ids = Array.from({ length: 51 }, (_, i) => hex(i + 1));
  assert.equal(t.statuses(ids.slice(0, 50)).ok, true);
  assert.deepEqual(t.statuses(ids), { ok: false, error: 'too_many' });
});

for (const [name, input] of [['배열이 아님', 'abc'], ['undefined', undefined], ['형식이 틀린 ID', ['xyz']], ['대문자 ID', [hex(1).toUpperCase()]], ['숫자 원소', [1]]]) {
  test(`${name} → bad_request`, () => {
    assert.deepEqual(env().statuses(input), { ok: false, error: 'bad_request' });
  });
}

test('호출 시트가 없으면 not_ready', () => {
  assert.deepEqual(env({ noCalls: true }).statuses([hex(1)]), { ok: false, error: 'not_ready' });
});

test('응답에 이름·메시지·장소·보낸사람이 없고 필드는 명세의 것뿐', () => {
  const t = env();
  const id = sent(t, {});
  t.poll(TOKEN, 1, 1, 0);
  const r = t.statuses([id]);
  assert.deepEqual(Object.keys(r).sort(), ['apiVersion', 'boards', 'calls', 'ok', 'scheduled']);
  assert.deepEqual(Object.keys(r.calls[0]).sort(), ['displayState', 'displayedAt', 'id', 'receivedAt', 'status']);
  const text = JSON.stringify(r);
  for (const secret of ['별하율', '준비물', '과학실', '가명교사']) assert.ok(!text.includes(secret), secret);
});

test('토큰 없이 부른다 (교사용). 호출 시트·캐시에 아무것도 쓰지 않는다 (예약이 없다는 캐시가 있을 때)', () => {
  const t = env({ cacheInit: { SCHED_NEXT: 'none' } });
  const id = sent(t, {});
  const writes = t.calls.log.values.length;
  const cacheBefore = JSON.stringify(t.cache);
  const locks = t.events.filter((e) => e === 'lock').length;
  t.statuses([id]);
  assert.equal(t.calls.log.values.length, writes);
  assert.equal(JSON.stringify(t.cache), cacheBefore);
  assert.equal(t.events.filter((e) => e === 'lock').length, locks, '읽기는 잠금이 필요 없다');
});

test('캐시가 실패해도 상태는 돌려주고 보드는 신호 없음', () => {
  const t = env({ cacheFails: true });
  const id = sent(t, {});
  const r = t.statuses([id]);
  assert.equal(r.ok, true);
  assert.equal(r.calls.length, 1);
  assert.deepEqual(r.boards, { '1-1': null });
});

test('시트 읽기가 실패하면 server_error, 예외 문구는 내보내지 않는다', () => {
  const t = env();
  const id = sent(t, {});
  t.run(`SpreadsheetApp.getActiveSpreadsheet = () => { throw new Error('비밀 내용 새어 나감'); }`);
  const r = t.statuses([id]);
  assert.deepEqual(r, { ok: false, error: 'server_error' });
  assert.ok(!JSON.stringify(r).includes('비밀'));
  assert.ok(t.events.some((e) => e.startsWith('error: getCallStatuses')));
});

test('시트가 커도 요청한 ID가 있는 줄부터만 읽는다 (아래쪽 호출 조회)', () => {
  const t = env();
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push(sent(t, {}));
  assert.deepEqual(t.statuses([ids[5], ids[4]]).calls.map((c) => c.id), [ids[5], ids[4]]);
  assert.equal(t.statuses([ids[0]]).calls.length, 1);
});
