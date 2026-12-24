// server/Board.js의 boardPoll을 가짜 Apps Script 환경으로 시험한다.
// 배포한 웹앱에서 실제로 폴링되는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const STUDENT_HEADER = ['학년', '반', '번호', '이름', '표시여부'];
const CALL_HEADER = ['순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형', '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태'];
const ROSTER = [[1, 1, 1, '별하율', 'Y'], [1, 1, 2, '숲서윤', 'Y'], [1, 2, 1, '솔민준', 'Y'], [2, 1, 1, '꿈도윤', 'Y']];
const U1 = '3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b';
const U2 = '11111111-2222-4333-8444-555555555555';
const TOKEN = U1.replaceAll('-', '') + U2.replaceAll('-', '');
const HASH = createHash('sha256').update(TOKEN).digest('hex');
const T0 = '2026-12-10T09:00:00.000Z';

function env(options = {}) {
  const students = fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER });
  const calls = fakeSheet('호출', { header: CALL_HEADER, data: options.callRows ?? [], stripQuote: true });
  const t = setup({ sheets: options.noCalls ? [students] : [students, calls], props: { BOARD_TOKEN_HASH: HASH }, ...options });
  t.at = (iso) => t.run(`nowIso_ = () => '${iso}'`);
  t.at(T0);
  t.calls = calls;
  t.send = (req) => plain(t.run(`(r) => sendCall('${TEST_TEACHER_KEY}', r)`)({ sender: '가명교사', type: 'STUDENT', message: '', place: '', ...req }));
  t.poll = (...args) => plain(t.run('(a, b, c, d) => boardPoll(a, b, c, d)')(...args));
  return t;
}

test('토큰이 맞으면 같은 반의 새 호출만 돌려주고 필드를 제한한다', () => {
  const t = env();
  t.send({ grade: 1, class: 1, number: 1, message: '준비물', place: '과학실' });
  t.send({ grade: 1, class: 2, number: 1 });
  t.send({ grade: 1, class: 1, type: 'CLASS' });
  const r = t.poll(TOKEN, 1, 1, 0);
  assert.equal(r.ok, true);
  assert.deepEqual(r.calls.map((c) => c.seq), [1, 3]);
  assert.deepEqual(Object.keys(r.calls[0]).sort(), ['expiresAt', 'id', 'message', 'name', 'number', 'place', 'seq', 'type']);
  assert.equal(r.calls[0].name, '별하율');
  assert.equal(r.calls[0].message, '준비물');
  assert.equal(r.calls[1].type, 'CLASS');
  assert.equal(r.cursor, 3);
  assert.equal(r.serverTime, T0);
  assert.ok(!JSON.stringify(r).includes('가명교사'), '보낸사람은 없다');
});

test('다른 반의 이름은 응답에 없다', () => {
  const t = env();
  t.send({ grade: 1, class: 2, number: 1 });
  t.send({ grade: 2, class: 1, number: 1 });
  const r = t.poll(TOKEN, 1, 1, 0);
  assert.deepEqual(r.calls, []);
  assert.ok(!JSON.stringify(r).includes('솔민준') && !JSON.stringify(r).includes('꿈도윤'));
  assert.equal(r.cursor, 2, '다른 반 호출은 읽은 것으로 쳐서 건너뛴다');
});

// [이름, 토큰]
for (const [name, token] of [['틀린 토큰', '0'.repeat(64)], ['토큰 없음', undefined], ['빈 토큰', ''], ['대문자 토큰', TOKEN.toUpperCase()]]) {
  test(`${name} → bad_token, 시트도 캐시도 건드리지 않는다`, () => {
    const t = env();
    t.send({ grade: 1, class: 1, number: 1 });
    const before = JSON.stringify(t.cache);
    assert.deepEqual(t.poll(token, 1, 1, 0), { ok: false, error: 'bad_token' });
    assert.equal(JSON.stringify(t.cache), before, '마지막 신호도 갱신하지 않는다');
  });
}

test('연결 코드를 만들기 전(해시 없음)에는 bad_token', () => {
  const t = env({ props: {} });
  t.props.BOARD_TOKEN_HASH = undefined;
  delete t.props.BOARD_TOKEN_HASH;
  assert.deepEqual(t.poll(TOKEN, 1, 1, 0), { ok: false, error: 'bad_token' });
});

test('커서: 받은 순번까지는 다시 주지 않는다', () => {
  const t = env();
  t.send({ grade: 1, class: 1, number: 1 });
  t.send({ grade: 1, class: 1, number: 2 });
  const first = t.poll(TOKEN, 1, 1, 0);
  assert.deepEqual(first.calls.map((c) => c.seq), [1, 2]);
  assert.deepEqual(t.poll(TOKEN, 1, 1, first.cursor).calls, []);
  t.send({ grade: 1, class: 1, number: 1 });
  const next = t.poll(TOKEN, 1, 1, first.cursor);
  assert.deepEqual(next.calls.map((c) => c.seq), [3]);
  assert.equal(next.cursor, 3);
});

test('캐시 LAST_SEQ가 커서 이하이면 호출 시트를 읽지 않는다', () => {
  const t = env();
  t.send({ grade: 1, class: 1, number: 1 });
  let reads = 0;
  const getRange = t.calls.getRange;
  t.calls.getRange = (...a) => { reads++; return getRange(...a); };
  const r = t.poll(TOKEN, 1, 1, 1);
  assert.deepEqual(r, { ok: true, calls: [], cursor: 1, lastSeq: 1, serverTime: T0, apiVersion: 1 });
  assert.equal(reads, 0);
  t.poll(TOKEN, 1, 1, 0);
  assert.ok(reads > 0, '커서가 뒤처졌으면 읽는다');
});

test('캐시가 비어 있으면(만료·재시작) 시트를 읽어서 돌려준다', () => {
  const t = env();
  t.send({ grade: 1, class: 1, number: 1 });
  delete t.cache.LAST_SEQ;
  assert.equal(t.poll(TOKEN, 1, 1, 0).calls.length, 1);
  assert.deepEqual(t.poll(TOKEN, 1, 1, 1).calls, []);
});

test('보드 마지막 신호: 반마다 따로, 지금 시각으로 갱신한다', () => {
  const t = env();
  t.poll(TOKEN, 1, 1, 0);
  t.at('2026-12-10T09:00:03.000Z');
  t.poll(TOKEN, 1, 2, 0);
  t.at('2026-12-10T09:00:06.000Z');
  t.poll(TOKEN, 1, 1, 0);
  assert.equal(t.cache['BOARD_SEEN:1-1'], '2026-12-10T09:00:06.000Z');
  assert.equal(t.cache['BOARD_SEEN:1-2'], '2026-12-10T09:00:03.000Z');
  assert.equal(t.cache['BOARD_SEEN:2-1'], undefined);
});

test('만료된 호출은 돌려주지 않고, 정각까지는 돌려준다', () => {
  const t = env();
  t.send({ grade: 1, class: 1, number: 1 });
  t.at('2026-12-10T09:10:00.000Z');
  assert.equal(t.poll(TOKEN, 1, 1, 0).calls.length, 1);
  t.at('2026-12-10T09:10:00.001Z');
  const r = t.poll(TOKEN, 1, 1, 0);
  assert.deepEqual(r.calls, []);
  assert.equal(r.cursor, 1);
});

// [이름, 인자]
for (const [name, args] of [['학년이 글자', ['가', 1, 0]], ['반이 0', [1, 0, 0]], ['커서가 음수', [1, 1, -3]], ['학년 없음', [undefined, 1, 0]]]) {
  test(`잘못된 인자(${name}) → bad_request, 마지막 신호를 남기지 않는다`, () => {
    const t = env();
    assert.deepEqual(t.poll(TOKEN, ...args), { ok: false, error: 'bad_request' });
    assert.deepEqual(Object.keys(t.cache).filter((k) => k.startsWith('BOARD_SEEN')), []);
  });
}

test('커서를 안 주면 0으로 본다', () => {
  const t = env();
  t.send({ grade: 1, class: 1, number: 1 });
  assert.equal(t.poll(TOKEN, 1, 1).calls.length, 1);
});

test('글자로 온 숫자 인자도 받는다', () => {
  const t = env();
  t.send({ grade: 1, class: 1, number: 1 });
  assert.equal(t.poll(TOKEN, '1', '1', '0').calls.length, 1);
});

test('호출 시트가 없으면 not_ready', () => {
  const t = env({ noCalls: true });
  assert.deepEqual(t.poll(TOKEN, 1, 1, 0), { ok: false, error: 'not_ready' });
});

test('호출이 하나도 없는 시트는 빈 응답', () => {
  const t = env();
  assert.deepEqual(t.poll(TOKEN, 1, 1, 0), { ok: true, calls: [], cursor: 0, lastSeq: 0, serverTime: T0, apiVersion: 1 });
});

test('캐시가 모두 실패해도 시트에서 읽어 돌려준다', () => {
  const t = env();
  t.send({ grade: 1, class: 1, number: 1 });
  t.sandbox.CacheService.getScriptCache = () => ({ put() { throw new Error('x'); }, get() { throw new Error('x'); } });
  assert.equal(t.poll(TOKEN, 1, 1, 0).calls.length, 1);
});

test('읽다가 예외가 나면 server_error만 돌려주고 문구는 내보내지 않는다', () => {
  const t = env();
  t.send({ grade: 1, class: 1, number: 1 });
  t.calls.getRange = () => { throw new Error('시험용 오류 문구'); };
  delete t.cache.LAST_SEQ;
  const r = t.poll(TOKEN, 1, 1, 0);
  assert.deepEqual(r, { ok: false, error: 'server_error' });
  assert.ok(t.events.some((e) => e.startsWith('error: ')));
});

test('순번이 깨진 줄이 끼어 있어도 나머지는 돌려준다 (읽는 범위를 잘못 좁히지 않는다)', () => {
  const row = (seq, extra = {}) => [seq, 'i' + seq, T0, '2026-12-10T09:10:00.000Z', '가명교사', 1, 1, 'CLASS', '', '', '', '', 'ACCEPTED', '', '', ''];
  const t = env({ callRows: [row(1), row('깨짐'), row(3)] });
  assert.deepEqual(t.poll(TOKEN, 1, 1, 0).calls.map((c) => c.seq), [1, 3]);
  assert.deepEqual(t.poll(TOKEN, 1, 1, 1).calls.map((c) => c.seq), [3]);
});

test('호출 시트가 길어도 커서 뒤의 줄만 읽는다', () => {
  const row = (seq) => [seq, 'i' + seq, T0, '2026-12-10T09:10:00.000Z', '가명교사', 1, 1, 'CLASS', '', '', '', '', 'ACCEPTED', '', '', ''];
  const t = env({ callRows: Array.from({ length: 300 }, (_, i) => row(i + 1)) });
  const sizes = [];
  const getRange = t.calls.getRange;
  t.calls.getRange = (r, c, nr, nc) => { sizes.push([r, nr, nc]); return getRange(r, c, nr, nc); };
  const res = t.poll(TOKEN, 1, 1, 297);
  assert.deepEqual(res.calls.map((c) => c.seq), [298, 299, 300]);
  const wide = sizes.filter(([, , nc]) => nc === 16);
  assert.deepEqual(wide, [[299, 3, 16]], '전체 열은 마지막 3줄만 읽는다');
});

test('응답에 시트의 마지막 순번(lastSeq)을 담는다: 보드가 기억한 순번이 시트보다 크면 시트가 비워진 것을 알 수 있다', () => {
  const t = env();
  t.send({ grade: 1, class: 1, number: 1 });
  t.send({ grade: 1, class: 2, number: 1 });
  assert.equal(t.poll(TOKEN, 1, 1, 0).lastSeq, 2);
  assert.equal(t.poll(TOKEN, 1, 1, 17).lastSeq, 2, '커서가 시트보다 커도 시트의 실제 마지막 순번을 알려 준다');
});

test('캐시가 없어도(만료) 시트에서 마지막 순번을 읽어 알려 준다', () => {
  const t = env({ callRows: [[4, 'a'.repeat(32), T0, '2026-12-10T09:10:00.000Z', "'x", 1, 1, 'CLASS', '', '', '', '', 'ACCEPTED', '', '', '']] });
  assert.equal(t.poll(TOKEN, 1, 1, 9).lastSeq, 4, '시트를 읽는 경로에서도 lastSeq가 온다');
  assert.equal(t.poll(TOKEN, 1, 1, 0).lastSeq, 4);
});
