// 예약 호출(server/Schedule.js, sendCall·boardPoll·getCallStatuses·cleanupCalls 연결)을 가짜 Apps Script 환경으로 시험한다.
// 진짜 Apps Script(시각에 맞춰 칠판에 뜨는지, 잠금이 겹칠 때)는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';
import { serializeBells } from '../core/bell.js';

const STUDENT_HEADER = ['학년', '반', '번호', '이름', '표시여부'];
const CALL_HEADER = ['순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형', '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태'];
const ROSTER = [[1, 1, 1, '별하율', 'Y'], [1, 1, 2, '숲서윤', 'Y'], [1, 2, 1, '솔민준', 'Y']];
const U1 = '3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b';
const U2 = '11111111-2222-4333-8444-555555555555';
const TOKEN = U1.replaceAll('-', '') + U2.replaceAll('-', '');
const HASH = createHash('sha256').update(TOKEN).digest('hex');
// 한국 시간 2026-12-28 10:00
const NOW = '2026-12-28T01:00:00.000Z';
const AT_1030 = '2026-12-28T01:30:00.000Z';
const BELLS = serializeBells({ params: null, lunch: null, periods: [
  { start: '09:00', end: '09:45' }, { start: '09:55', end: '10:40' }, { start: '10:50', end: '11:35' },
  { start: '11:45', end: '12:30' }, { start: '13:30', end: '14:15' },
] });
const REQ = { sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1, message: '교무실로', place: '' };
const col = (name) => CALL_HEADER.indexOf(name);

function make(options = {}) {
  const students = fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER });
  const calls = fakeSheet('호출', { header: CALL_HEADER, stripQuote: true });
  const props = { BOARD_TOKEN_HASH: HASH, ...(options.props ?? {}) };
  const t = setup({ sheets: [students, calls], props, cacheInit: options.cacheInit ?? {}, lockTimeout: options.lockTimeout ?? false });
  t.at = (iso) => t.run(`nowIso_ = () => '${iso}'`);
  t.at(NOW);
  t.calls = calls;
  t.send = (req) => plain(t.run(`(r) => sendCall('${TEST_TEACHER_KEY}', r)`)(req));
  t.schedule = (at, over = {}) => t.send({ ...REQ, ...over, at });
  t.cancel = (id, sender = REQ.sender) => t.send({ action: 'cancel', id, sender });
  t.poll = (grade, klass, cursor) => plain(t.run('(a, b, c, d) => boardPoll(a, b, c, d)')(TOKEN, grade, klass, cursor));
  t.statuses = (ids) => plain(t.run(`(x) => getCallStatuses('${TEST_TEACHER_KEY}', x)`)(ids));
  t.rows = () => (calls.getLastRow() < 2 ? [] : plain(calls.getRange(2, 1, calls.getLastRow() - 1, 16).getValues()));
  t.schedKeys = () => Object.keys(t.props).filter((k) => k.startsWith('SCHED_'));
  return t;
}

test('시각 예약: 시트에 쓰지 않고 Script Properties에 두며, 응답은 예약 상태', () => {
  const t = make();
  const res = t.schedule({ time: '10:30' });
  assert.equal(res.ok, true);
  assert.equal(res.call.status, 'SCHEDULED');
  assert.equal(res.call.at, AT_1030);
  assert.equal(res.call.createdAt, AT_1030, '교사 화면 카드는 예약 시각을 보낸 시각으로 쓴다');
  assert.equal(res.call.expiresAt, '2026-12-28T01:40:00.000Z');
  assert.equal(res.call.label, '10:30');
  assert.match(res.call.id, /^[0-9a-f]{32}$/);
  assert.equal(res.call.seq, undefined, '순번은 풀어 줄 때 정한다');
  assert.deepEqual(t.rows(), []);
  assert.deepEqual(t.schedKeys(), ['SCHED_' + res.call.id]);
  assert.equal(t.cache.SCHED_NEXT, AT_1030);
  assert.equal(res.scheduled.length, 1);
  assert.equal(res.scheduled[0].name, '별하율', '이름은 학생 시트에서 채운다');
});

test('예약 시각 전: 보드는 아무것도 받지 않고 잠그지도 않는다', () => {
  const t = make();
  t.schedule({ time: '10:30' });
  const locks = t.events.filter((e) => e === 'lock').length;
  t.at('2026-12-28T01:29:59.000Z');
  const r = t.poll(1, 1, 0);
  assert.deepEqual(r.calls, []);
  assert.equal(t.events.filter((e) => e === 'lock').length, locks);
});

test('예약 시각이 되면 보드 폴링이 풀어 준다: 순번은 그때 정해서 나중에 보낸 호출보다 커도 보드가 받는다', () => {
  const t = make();
  const id = t.schedule({ time: '10:30' }).call.id;
  t.at('2026-12-28T01:05:00.000Z');
  const now = t.send(REQ);
  assert.equal(now.call.seq, 1);
  let r = t.poll(1, 1, 0);
  assert.deepEqual(r.calls.map((c) => c.seq), [1]);
  const cursor = r.cursor;
  t.at('2026-12-28T01:30:02.000Z');
  r = t.poll(1, 1, cursor);
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].id, id, '호출ID는 예약 때와 같다');
  assert.equal(r.calls[0].seq, 2);
  assert.equal(r.calls[0].name, '별하율');
  assert.equal(r.calls[0].message, '교무실로');
  assert.equal(r.calls[0].expiresAt, '2026-12-28T01:40:00.000Z', '만료는 예약 시각 + 10분');
  const row = t.rows()[1];
  assert.equal(row[col('생성시각')], '2026-12-28T01:30:02.000Z');
  assert.equal(row[col('상태')], 'ACCEPTED');
  assert.equal(row[col('보낸사람')], '가명교사');
  assert.deepEqual(t.schedKeys(), [], '풀어 준 예약은 지운다');
  assert.equal(t.cache.SCHED_NEXT, 'none');
  assert.equal(t.cache.LAST_SEQ, '2');
  // 다른 보드가 이어서 폴링해도 두 번 쓰지 않는다
  t.poll(1, 2, 0);
  assert.equal(t.rows().length, 2);
});

test('캐시가 비어 있어도(6시간 지남) 폴링이 Script Properties를 읽어 풀어 준다', () => {
  const t = make();
  const id = t.schedule({ time: '10:30' }).call.id;
  delete t.cache.SCHED_NEXT;
  t.at('2026-12-28T01:31:00.000Z');
  assert.equal(t.poll(1, 1, 0).calls[0].id, id);
});

test('교사 상태 조회: 풀기 전에는 SCHEDULED와 목록, 시각이 되면 조회가 풀어 준다', () => {
  const t = make();
  const id = t.schedule({ time: '10:30' }).call.id;
  let r = t.statuses([id]);
  assert.deepEqual(r.calls, [{ id, status: 'SCHEDULED', at: AT_1030 }]);
  assert.equal(r.scheduled.length, 1);
  assert.deepEqual(Object.keys(r.scheduled[0]).sort(), ['at', 'class', 'grade', 'id', 'label', 'name', 'number', 'sender', 'type']);
  assert.ok(!JSON.stringify(r).includes('교무실로'), '메시지는 목록에 없다');
  assert.deepEqual(t.statuses([]).scheduled.map((s) => s.id), [id], '빈 ids로 목록만 받는다');
  t.at('2026-12-28T01:30:00.000Z');
  r = t.statuses([id]);
  assert.equal(r.calls[0].status, 'ACCEPTED');
  assert.deepEqual(r.scheduled, []);
  assert.equal(t.rows().length, 1);
});

test('취소: 예약한 선생님이, 본문을 지우고 표시만 남기며 보드에는 가지 않는다', () => {
  const t = make();
  const id = t.schedule({ time: '10:30' }).call.id;
  const res = t.cancel(id);
  assert.equal(res.ok, true);
  assert.equal(res.canceled, id);
  assert.deepEqual(res.scheduled, []);
  const stored = JSON.parse(t.props['SCHED_' + id]);
  assert.equal(stored.canceled, true);
  assert.equal(stored.name, '');
  assert.equal(stored.message, '');
  assert.equal(t.cache.SCHED_NEXT, 'none');
  assert.deepEqual(t.statuses([id]).calls, [{ id, status: 'CANCELED', at: AT_1030 }]);
  t.at('2026-12-28T01:30:05.000Z');
  assert.deepEqual(t.poll(1, 1, 0).calls, []);
  assert.deepEqual(t.rows(), []);
  assert.deepEqual(t.cancel(id), { ok: false, error: 'not_found' }, '두 번 취소');
  // 취소 표시는 예약 시각 + 10분이 지나면 정리 작업이 지운다
  t.at('2026-12-28T01:40:01.000Z');
  t.run('cleanupCalls()');
  assert.deepEqual(t.schedKeys(), []);
});

test('취소 오류: 이미 보냄, 없음, 모양이 틀림, 열쇠 틀림', () => {
  const t = make();
  const id = t.schedule({ time: '10:30' }).call.id;
  t.at('2026-12-28T01:30:01.000Z');
  assert.deepEqual(t.cancel(id), { ok: false, error: 'already_sent' }, '시각이 지났으면 먼저 풀어 주고 이미 보냈다고 답한다');
  assert.equal(t.rows().length, 1);
  assert.deepEqual(t.cancel('f'.repeat(32)), { ok: false, error: 'not_found' });
  assert.deepEqual(t.cancel('xyz'), { ok: false, error: 'bad_id' });
  assert.deepEqual(plain(t.run(`sendCall('틀린열쇠', { action: 'cancel', id: '${id}', sender: '가명교사' })`)).error, 'bad_key');
});

test('취소 주인 확인: 지금 고른 선생님 이름이 예약한 선생님과 같을 때만 (공백은 맞춰 비교)', () => {
  const t = make();
  const id = t.schedule({ time: '10:30' }).call.id;
  assert.deepEqual(t.cancel(id, '다른교사'), { ok: false, error: 'not_owner' });
  assert.deepEqual(t.cancel(id, ''), { ok: false, error: 'bad_sender' });
  assert.deepEqual(t.send({ action: 'cancel', id }), { ok: false, error: 'bad_sender' }, '이름이 없는 옛 화면');
  assert.equal(JSON.parse(t.props['SCHED_' + id]).canceled, false, '남의 취소는 아무것도 바꾸지 않는다');
  assert.equal(t.cancel(id, '  가명교사 ').ok, true);
});

test('교시 예약: 종 시간으로 시각을 정한다, 종 시간이 없으면 no_bells', () => {
  const t = make({ props: { BELL_SCHEDULE: BELLS } });
  const res = t.schedule({ period: 3 });
  assert.equal(res.ok, true);
  assert.equal(res.call.at, '2026-12-28T01:50:00.000Z');
  assert.equal(res.call.label, '3교시 시작(10:50)');
  assert.deepEqual(t.schedule({ period: 2 }), { ok: false, error: 'past_time' });
  assert.deepEqual(t.schedule({ period: 9 }), { ok: false, error: 'bad_period' });
  assert.deepEqual(make().schedule({ period: 3 }), { ok: false, error: 'no_bells' });
});

test('오늘 안만: 지난 시각은 past_time, 모양이 틀리면 bad_at', () => {
  const t = make();
  assert.deepEqual(t.schedule({ time: '09:59' }), { ok: false, error: 'past_time' });
  assert.deepEqual(t.schedule({ time: '10:00' }), { ok: false, error: 'past_time' });
  assert.deepEqual(t.schedule({ time: '25:00' }), { ok: false, error: 'bad_at' });
  assert.deepEqual(t.schedule('10:30'), { ok: false, error: 'bad_at' });
  assert.deepEqual(t.schedKeys(), []);
});

test('호출 검사가 먼저다: 없는 학생은 예약도 bad_student', () => {
  assert.deepEqual(make().schedule({ time: '10:30' }, { number: 9 }), { ok: false, error: 'bad_student' });
});

test('기다리는 예약은 학교 전체 30건까지 (취소한 것은 세지 않는다)', () => {
  const t = make();
  const ids = [];
  for (let i = 0; i < 30; i++) ids.push(t.schedule({ time: '11:00' }).call.id);
  assert.deepEqual(t.schedule({ time: '11:00' }), { ok: false, error: 'too_many_scheduled' });
  t.cancel(ids[0]);
  assert.equal(t.schedule({ time: '11:00' }).ok, true);
});

test('여러 예약이 같이 풀리면 예약 시각 순으로 순번을 받는다', () => {
  const t = make();
  const late = t.schedule({ time: '10:20' }).call.id;
  const early = t.schedule({ time: '10:15' }, { number: 2 }).call.id;
  t.at('2026-12-28T01:21:00.000Z'); // 둘 다 시각이 지났고 아직 만료(예약 시각 + 10분) 전
  const r = t.poll(1, 1, 0);
  assert.deepEqual(r.calls.map((c) => c.id), [early, late]);
  assert.deepEqual(r.calls.map((c) => c.seq), [1, 2]);
});

test('보드도 교사 화면도 없으면 정리 작업이 풀어 주고, 이미 늦었으면 만료로 써서 보드가 울리지 않는다', () => {
  const t = make();
  const id = t.schedule({ time: '10:30' }).call.id;
  t.at('2026-12-28T02:00:00.000Z');
  t.run('cleanupCalls()');
  const row = t.rows()[0];
  assert.equal(row[col('호출ID')], id);
  assert.equal(row[col('상태')], 'EXPIRED');
  assert.deepEqual(t.schedKeys(), []);
  assert.deepEqual(t.poll(1, 1, 0).calls, []);
  assert.equal(t.statuses([id]).calls[0].status, 'EXPIRED');
});

test('잠금을 얻지 못하면 폴링은 그대로 답하고 다음 폴링이 풀어 준다', () => {
  const t = make();
  const id = t.schedule({ time: '10:30' }).call.id;
  t.at('2026-12-28T01:30:01.000Z');
  t.run('LockService.getScriptLock = () => ({ waitLock() { throw new Error("잠금 실패(시험)"); }, releaseLock() {} })');
  const r = t.poll(1, 1, 0);
  assert.equal(r.ok, true);
  assert.deepEqual(r.calls, []);
  assert.equal(t.schedKeys().length, 1);
});

test('listClasses가 종 시간을 같이 준다 (교시 예약 단추용), 없으면 칸이 없다', () => {
  const withBells = make({ props: { BELL_SCHEDULE: BELLS } });
  const r = plain(withBells.run(`listClasses('${TEST_TEACHER_KEY}')`));
  assert.equal(r.bells.periods.length, 5);
  assert.equal(r.schedule, true, '예약을 아는 서버라는 표시');
  const none = plain(make().run(`listClasses('${TEST_TEACHER_KEY}')`));
  assert.equal('bells' in none, false);
});
