// server/Calls.js의 sendCall을 가짜 Apps Script 환경으로 시험한다.
// 진짜 Apps Script에서 도는지(동시 호출 포함)는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const STUDENT_HEADER = ['학년', '반', '번호', '이름', '표시여부'];
const CALL_HEADER = ['순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형', '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태'];
const NOW = '2026-12-10T09:00:00.000Z';
const ROSTER = [
  [1, 1, 1, '별하율', 'Y'],
  [1, 1, 2, '숲서윤', ''],
  [1, 1, 3, '봄지아', 'N'],
  [1, 2, 1, '솔민준', 'Y'],
];
const REQ = { sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1, message: '', place: '' };

function env(options = {}) {
  const students = fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER });
  const calls = fakeSheet('호출', { header: CALL_HEADER, data: options.callRows ?? [] });
  const t = setup({ sheets: [students, calls], ...options });
  t.run(`nowIso_ = () => '${options.now ?? NOW}'`);
  t.students = students;
  t.calls = calls;
  t.send = (req) => plain(t.run(`(req) => sendCall('${TEST_TEACHER_KEY}', req)`)(req));
  return t;
}
const col = (name) => CALL_HEADER.indexOf(name);
const rowOf = (sheet, r) => plain(sheet.getRange(r, 1, 1, 16).getValues()[0]);

test('정상 호출: 응답과 시트 한 줄', () => {
  const t = env();
  const res = t.send({ ...REQ, message: '준비물', place: '과학실' });
  assert.equal(res.ok, true);
  assert.equal(res.call.seq, 1);
  assert.equal(res.call.status, 'ACCEPTED');
  assert.equal(res.call.createdAt, NOW);
  assert.equal(res.call.expiresAt, '2026-12-10T09:10:00.000Z');
  assert.match(res.call.id, /^[0-9a-f]{32}$/);
  assert.deepEqual(Object.keys(res.call).sort(), ['createdAt', 'expiresAt', 'id', 'seq', 'status'], '필요한 필드만 돌려준다');
  const row = rowOf(t.calls, 2);
  assert.equal(row[col('순번')], 1);
  assert.equal(row[col('호출ID')], res.call.id);
  assert.equal(row[col('학년')], 1);
  assert.equal(row[col('번호')], 1);
  assert.equal(row[col('유형')], 'STUDENT');
  assert.equal(row[col('상태')], 'ACCEPTED');
  assert.equal(row[col('수신시각')], '');
});

test('이름은 학생 시트에서 채우고 클라이언트가 보낸 이름은 쓰지 않는다', () => {
  const t = env();
  t.send({ ...REQ, name: '다른이름', number: 2 });
  assert.equal(rowOf(t.calls, 2)[col('이름')], "'숲서윤");
});

test('순번은 마지막 행의 순번 + 1이고, 다음 줄에 쓴다', () => {
  const t = env();
  assert.equal(t.send(REQ).call.seq, 1);
  assert.equal(t.send(REQ).call.seq, 2);
  assert.equal(t.send(REQ).call.seq, 3);
  assert.equal(t.calls.getLastRow(), 4);
  assert.deepEqual([2, 3, 4].map((r) => rowOf(t.calls, r)[0]), [1, 2, 3]);
});

test('이미 쌓인 기록이 있으면 그 다음 순번 (글자로 온 순번도 읽는다)', () => {
  const old = [[41, 'a'.repeat(32), NOW, NOW, "'x", 1, 1, 'CLASS', '', '', '', '', 'EXPIRED', '', '', '']];
  const t = env({ callRows: old });
  assert.equal(t.send(REQ).call.seq, 42);
  const t2 = env({ callRows: [['7', ...old[0].slice(1)]] });
  assert.equal(t2.send(REQ).call.seq, 8);
});

test('호출ID는 호출마다 다르고 UUID에서 만든다', () => {
  const t = env({ uuids: ['3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b', '11111111-2222-4333-8444-555555555555'] });
  assert.equal(t.send(REQ).call.id, '3f2b8c1e9a4d4e6f8b7a0c1d2e3f4a5b');
  assert.equal(t.send(REQ).call.id, '11111111222243338444555555555555');
});

test('쓰기 규칙: 한 번의 setValues로, 사용자 글에는 작은따옴표를 붙인다', () => {
  const t = env();
  t.send({ ...REQ, message: '=1+1', place: '+1+1' });
  assert.equal(t.calls.log.values.length, 1);
  const row = plain(t.calls.log.values[0].v[0]);
  assert.equal(t.calls.log.values[0].r, 2);
  assert.equal(row[col('보낸사람')], "'가명교사");
  assert.equal(row[col('이름')], "'별하율");
  assert.equal(row[col('메시지')], "'=1+1");
  assert.equal(row[col('장소')], "'+1+1");
  assert.equal(row[col('호출ID')].startsWith("'"), false);
});

test('수식·날짜·숫자처럼 보이는 메시지도 그대로 접두만 붙는다', () => {
  const t = env();
  for (const m of ['=1+1', '+1+1', '=HYPERLINK("https://example.com","x")', '1-2', '01', "'=1+1"]) t.send({ ...REQ, message: m });
  const written = t.calls.log.values.map((v) => plain(v.v[0])[col('메시지')]);
  assert.deepEqual(written, ["'=1+1", "'+1+1", '\'=HYPERLINK("https://example.com","x")', "'1-2", "'01", "''=1+1"]);
});

test('반 전체 호출: 번호와 이름이 빈칸', () => {
  const t = env();
  const res = t.send({ ...REQ, type: 'CLASS', number: undefined, place: '체육관' });
  assert.equal(res.ok, true);
  const row = rowOf(t.calls, 2);
  assert.equal(row[col('유형')], 'CLASS');
  assert.equal(row[col('번호')], '');
  assert.equal(row[col('이름')], '');
  assert.equal(row[col('장소')], "'체육관");
});

// [이름, 요청 바꿈, 기대 오류]
const ERRORS = [
  ['보낸사람 없음', { sender: '' }, 'bad_sender'],
  ['없는 학급', { grade: 2, class: 9 }, 'bad_class'],
  ['알 수 없는 유형', { type: 'ALL' }, 'bad_type'],
  ['없는 번호', { number: 30 }, 'bad_student'],
  ['표시여부 N인 학생', { number: 3 }, 'bad_student'],
  ['메시지 41자', { message: '가'.repeat(41) }, 'too_long'],
  ['장소 21자', { place: '가'.repeat(21) }, 'too_long'],
];
for (const [name, patch, error] of ERRORS) {
  test(`오류: ${name} → ${error} (시트에 쓰지 않고 잠금도 잡지 않는다)`, () => {
    const t = env();
    assert.deepEqual(t.send({ ...REQ, ...patch }), { ok: false, error });
    assert.deepEqual(t.calls.log.values, []);
    assert.deepEqual(t.events, []);
  });
}

test('잠금: 얻고 → 쓰고 → 반영하고 → 푼다 (쓰기는 잠금 안에서)', () => {
  const t = env();
  const getRange = t.calls.getRange;
  t.calls.getRange = (...a) => {
    const r = getRange(...a);
    const setValues = r.setValues.bind(r);
    r.setValues = (v) => { t.events.push('write'); return setValues(v); };
    return r;
  };
  t.send(REQ);
  assert.deepEqual(t.events, ['lock', 'write', 'flush', 'unlock'], '쓴 뒤 반영(flush)하고 나서 잠금을 푼다');
});

test('잠금을 얻지 못하면 busy이고 아무것도 쓰지 않는다', () => {
  const t = env({ lockTimeout: true });
  assert.deepEqual(t.send(REQ), { ok: false, error: 'busy' });
  assert.deepEqual(t.calls.log.values, []);
});

test('쓰기가 실패해도 잠금은 풀리고, 화면에는 예외 문구 대신 server_error만 나간다', () => {
  const students = fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER });
  const calls = fakeSheet('호출', { header: CALL_HEADER, failWrite: true });
  const t = setup({ sheets: [students, calls] });
  const res = plain(t.run(`(req) => sendCall('${TEST_TEACHER_KEY}', req)`)(REQ));
  assert.deepEqual(res, { ok: false, error: 'server_error' });
  assert.deepEqual(t.events.filter((e) => e === 'lock' || e === 'unlock'), ['lock', 'unlock']);
  assert.ok(t.events.some((e) => e.startsWith('error: ')), '서버 로그에는 남는다');
  assert.ok(!JSON.stringify(res).includes('시험용'), '응답에 예외 문구가 없다');
});

// 시트가 준비되지 않은 경우
const NOT_READY = [
  ['호출 시트가 없음', () => [fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER })]],
  ['학생 시트가 없음', () => [fakeSheet('호출', { header: CALL_HEADER })]],
  ['머리글이 다름', () => [fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER }), fakeSheet('호출', { header: ['순번', '호출번호'] })]],
  ['시트가 없음', () => []],
];
for (const [name, build] of NOT_READY) {
  test(`초기화가 안 된 시트: ${name} → not_ready`, () => {
    const t = setup({ sheets: build() });
    assert.deepEqual(plain(t.run(`(req) => sendCall('${TEST_TEACHER_KEY}', req)`)(REQ)), { ok: false, error: 'not_ready' });
    assert.deepEqual(t.events, []);
  });
}

test('캐시 LAST_SEQ를 갱신한다', () => {
  const t = env();
  t.send(REQ);
  t.send(REQ);
  assert.equal(t.cache.LAST_SEQ, '2');
});

test('캐시가 실패해도 호출은 저장되고 성공으로 돌려준다', () => {
  const t = env({ cacheFails: true });
  const res = t.send(REQ);
  assert.equal(res.ok, true);
  assert.equal(t.calls.getLastRow(), 2);
  assert.deepEqual(t.events, ['lock', 'flush', 'unlock']);
});

test('행이 모자라는 호출 시트는 늘린 뒤 쓴다', () => {
  const students = fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER });
  const calls = fakeSheet('호출', { header: CALL_HEADER, rows: 1 });
  const t = setup({ sheets: [students, calls] });
  t.run(`nowIso_ = () => '${NOW}'`);
  assert.equal(plain(t.run(`(req) => sendCall('${TEST_TEACHER_KEY}', req)`)(REQ)).ok, true);
  assert.deepEqual(calls.log.inserted, [{ pos: 1, n: 1 }]);
});

test('마지막 순번을 읽을 수 없으면 server_error (순번을 지어내지 않는다)', () => {
  const t = env({ callRows: [['깨짐', 'x', NOW, NOW, "'x", 1, 1, 'CLASS', '', '', '', '', 'EXPIRED', '', '', '']] });
  assert.deepEqual(t.send(REQ), { ok: false, error: 'server_error' });
  assert.deepEqual(t.calls.log.values, []);
});

test('시각은 지금(nowIso_) 기준이다', () => {
  const t = env({ now: '2027-01-01T00:00:00.000Z' });
  const res = t.send(REQ);
  assert.equal(res.call.createdAt, '2027-01-01T00:00:00.000Z');
  assert.equal(res.call.expiresAt, '2027-01-01T00:10:00.000Z');
});

test('방금 쓴 줄의 순번 칸이 잠시 빈 값으로 읽혀도 다시 읽어 순번을 잇는다 (동시 호출 결함)', () => {
  const t = env({ callRows: [[5, 'a'.repeat(32), NOW, NOW, "'x", 1, 1, 'CLASS', '', '', '', '', 'EXPIRED', '', '', '']] });
  const range = t.calls.getRange;
  let blanks = 2;
  t.calls.getRange = (r, c, nr, nc) => {
    const base = range(r, c, nr, nc);
    if (r === 2 && c === 1 && nr === 1 && nc === 1 && blanks > 0) return { ...base, getValue: () => (blanks-- > 0 ? '' : base.getValue()) };
    return base;
  };
  assert.equal(t.send(REQ).call.seq, 6);
});

test('순번 칸이 끝내 비어 있으면 순번을 1로 되돌리지 않고 server_error', () => {
  const t = env({ callRows: [['', 'a'.repeat(32), NOW, NOW, "'x", 1, 1, 'CLASS', '', '', '', '', 'EXPIRED', '', '', '']] });
  assert.deepEqual(t.send(REQ), { ok: false, error: 'server_error' });
  assert.deepEqual(t.calls.log.values, []);
});

test('시트 값이 캐시보다 작게 읽혀도 캐시의 마지막 순번 다음부터 이어 간다', () => {
  const t = env({ callRows: [[3, 'a'.repeat(32), NOW, NOW, "'x", 1, 1, 'CLASS', '', '', '', '', 'EXPIRED', '', '', '']], cacheInit: { LAST_SEQ: '7' } });
  assert.equal(t.send(REQ).call.seq, 8);
});
