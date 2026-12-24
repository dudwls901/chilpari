// server/Code.js의 doPost(JSON 진입점)를 가짜 Apps Script 환경으로 시험한다 (이슈 #53).
// 실제 배포에서 POST가 302 리다이렉트를 거쳐 JSON을 돌려주는지는 사람이 확인한다 (needs-device-test, spec-poc2 6장 ①).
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

function env() {
  const students = fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER });
  const calls = fakeSheet('호출', { header: CALL_HEADER, data: [], stripQuote: true });
  const t = setup({ sheets: [students, calls], props: { BOARD_TOKEN_HASH: HASH } });
  t.run(`nowIso_ = () => '${T0}'`);
  t.calls = calls;
  t.send = (req) => plain(t.run(`(r) => sendCall('${TEST_TEACHER_KEY}', r)`)({ sender: '가명교사', type: 'STUDENT', message: '준비물', place: '과학실', grade: 1, class: 1, number: 1, ...req }));
  // doPost를 부르고 응답 객체의 JSON과 형식을 돌려준다
  t.post = (body, extra = {}) => {
    const contents = typeof body === 'string' ? body : JSON.stringify(body);
    const out = t.run('(e) => doPost(e)')({ postData: { contents, type: 'application/json', length: Buffer.byteLength(contents) }, ...extra });
    return { json: JSON.parse(out.getContent()), mime: out.mime };
  };
  return t;
}

const POLL = { action: 'boardPoll', token: TOKEN, grade: 1, class: 1, cursor: 0 };
const reportOf = (id, over = {}) => ({ action: 'boardReport', token: TOKEN, callId: id, stage: 'RECEIVED', displayState: '', ...over });

test('boardPoll: 응답은 JSON 형식이고 직접 부른 것과 같다', () => {
  const direct = env();
  const viaPost = env();
  for (const t of [direct, viaPost]) t.send({});
  const want = plain(direct.run('(a, b, c, d) => boardPoll(a, b, c, d)')(TOKEN, 1, 1, 0));
  const got = viaPost.post(POLL);
  assert.equal(got.mime, 'JSON');
  assert.deepEqual(got.json, want);
  assert.equal(got.json.ok, true);
  assert.equal(got.json.calls.length, 1);
});

test('boardReport: 직접 부른 것과 같은 응답이고 시트에 같은 값이 쓰인다', () => {
  const direct = env();
  const viaPost = env();
  const ids = [direct, viaPost].map((t) => t.send({}).call.id);
  const want = plain(direct.run('(a, b, c, d) => boardReport(a, b, c, d)')(TOKEN, ids[0], 'RECEIVED', ''));
  const got = viaPost.post(reportOf(ids[1]));
  assert.equal(got.mime, 'JSON');
  assert.deepEqual(got.json, want);
  assert.equal(got.json.ok, true);
  assert.equal(viaPost.calls.cells[1][12], direct.calls.cells[1][12], '시트의 상태 칸이 같다');
  assert.equal(viaPost.calls.cells[1][12], got.json.status);
  assert.ok(viaPost.calls.cells[1][13] !== '', '수신시각이 기록됐다');
});

const ACTIONS = {
  boardPoll: (token) => ({ ...POLL, token }),
  boardReport: (token, id) => reportOf(id, { token }),
};
for (const action of Object.keys(ACTIONS)) {
  for (const [label, token, error] of [['맞는 토큰', TOKEN, null], ['틀린 토큰', '0'.repeat(64), 'bad_token'], ['토큰 없음', undefined, 'bad_token'], ['숫자 토큰', 12345, 'bad_token']]) {
    test(`${action} + ${label}`, () => {
      const t = env();
      const id = t.send({}).call.id;
      const cacheBefore = JSON.stringify(t.cache);
      const writes = t.calls.log.values.length;
      const r = t.post(ACTIONS[action](token, id));
      if (error === null) {
        assert.equal(r.json.ok, true);
      } else {
        assert.deepEqual(r.json, { ok: false, error });
        assert.equal(JSON.stringify(t.cache), cacheBefore, '캐시를 건드리지 않았다');
        assert.equal(t.calls.log.values.length, writes, '시트에 쓰지 않았다');
      }
    });
  }
}

test('토큰은 본문으로만 받는다: 주소와 헤더 값은 읽지 않는다', () => {
  const t = env();
  const r = t.post({ ...POLL, token: undefined }, { parameter: { token: TOKEN }, parameters: { token: [TOKEN] }, queryString: 'token=' + TOKEN, headers: { Authorization: TOKEN } });
  assert.deepEqual(r.json, { ok: false, error: 'bad_token' });
});

test('두 가지 말고는 sendCall을 포함해 모두 bad_request이고 시트·캐시·잠금을 건드리지 않는다', () => {
  const t = env();
  const writes = t.calls.log.values.length;
  const cacheBefore = JSON.stringify(t.cache);
  const bodies = [
    { action: 'sendCall', token: TOKEN, sender: '가명교사', type: 'STUDENT', grade: 1, class: 1, number: 1 },
    { action: 'getCallStatuses', ids: [] },
    { action: 'listClasses' },
    { action: 'listStudents', grade: 1, class: 1 },
    { action: 'cleanupCalls', token: TOKEN },
    { action: 'menuInit', token: TOKEN },
    { action: 'rosterRegister', token: TOKEN },
    { action: 'checkBoardToken_', token: TOKEN },
    { ...POLL, action: 'BOARDPOLL' },
    { ...POLL, action: 'boardpoll' },
    { ...POLL, action: ' boardPoll' },
    { ...POLL, action: ['boardPoll'] },
    { ...reportOf('a'.repeat(32)), action: 'BoardReport' },
    { action: '', token: TOKEN },
    { token: TOKEN },
    { action: 'constructor', token: TOKEN },
    { action: '__proto__', token: TOKEN },
  ];
  for (const b of bodies) assert.deepEqual(t.post(b).json, { ok: false, error: 'bad_request' }, JSON.stringify(b));
  assert.equal(t.calls.log.values.length, writes);
  assert.equal(t.calls.cells.length, 1, '호출 줄이 생기지 않았다');
  assert.equal(JSON.stringify(t.cache), cacheBefore);
  assert.ok(!t.events.includes('lock'), '잠금도 잡지 않았다');
});

test('JSON이 아니거나 객체가 아닌 본문은 bad_request이고 시트·캐시를 건드리지 않는다', () => {
  const t = env();
  const cacheBefore = JSON.stringify(t.cache);
  for (const raw of ['', 'not json', '{"action":', '[]', '[{"action":"boardPoll"}]', 'null', '123', '"boardPoll"', 'true']) {
    const r = t.post(raw);
    assert.deepEqual(r.json, { ok: false, error: 'bad_request' }, raw);
    assert.equal(r.mime, 'JSON');
  }
  assert.equal(JSON.stringify(t.cache), cacheBefore);
  assert.deepEqual(t.events, []);
});

test('본문이 없거나 postData가 없어도 bad_request', () => {
  const t = env();
  const run = t.run('(e) => doPost(e)');
  for (const e of [undefined, null, {}, { postData: null }, { postData: {} }, { postData: { contents: 5 } }]) {
    assert.deepEqual(JSON.parse(run(e).getContent()), { ok: false, error: 'bad_request' });
  }
});

test('2KB를 넘는 본문은 bad_request이고 캐시를 건드리지 않는다 (2048 이하는 처리한다)', () => {
  const t = env();
  const pad = (n) => ({ ...POLL, pad: 'x'.repeat(n) });
  const base = JSON.stringify(pad(0)).length;
  assert.equal(JSON.stringify(pad(2048 - base)).length, 2048);
  assert.equal(t.post(pad(2048 - base)).json.ok, true, '정확히 2048은 받는다');
  const cacheMid = JSON.stringify(t.cache);
  assert.deepEqual(t.post(pad(2049 - base)).json, { ok: false, error: 'bad_request' });
  assert.equal(JSON.stringify(t.cache), cacheMid);
  // 글자 수는 작아도 바이트 수가 크면(한글 3바이트) 거절한다
  const korean = JSON.stringify({ ...POLL, pad: '가'.repeat(700) });
  assert.ok(korean.length < 2048 && Buffer.byteLength(korean) > 2048);
  assert.deepEqual(t.post(korean).json, { ok: false, error: 'bad_request' });
  assert.equal(JSON.stringify(t.cache), cacheMid);
});

test('postData.length가 없어도 글자 수로 2KB 초과를 거절한다', () => {
  const t = env();
  const contents = JSON.stringify({ ...POLL, pad: 'x'.repeat(2100) });
  const out = t.run('(e) => doPost(e)')({ postData: { contents } });
  assert.deepEqual(JSON.parse(out.getContent()), { ok: false, error: 'bad_request' });
  assert.deepEqual(t.cache, {});
});

test('인자 오류는 기존 함수의 오류 코드를 그대로 돌려준다', () => {
  const t = env();
  assert.deepEqual(t.post({ ...POLL, grade: 0 }).json, { ok: false, error: 'bad_request' });
  assert.deepEqual(t.post(reportOf('abc')).json, { ok: false, error: 'bad_request' });
  assert.deepEqual(t.post(reportOf('a'.repeat(32), { stage: 'CLOSED' })).json, { ok: false, error: 'bad_stage' });
  assert.deepEqual(t.post(reportOf('a'.repeat(32))).json, { ok: false, error: 'not_found' });
});

test('내부 예외의 문구를 내보내지 않는다 (server_error만)', () => {
  const t = env();
  t.run(`SpreadsheetApp.getActiveSpreadsheet = () => { throw new Error('비밀 내부 문구'); }`);
  assert.deepEqual(t.post(POLL).json, { ok: false, error: 'server_error' });
  t.events.length = 0;
  t.run(`boardPoll = () => { throw new Error('비밀 내부 문구'); }`);
  const r = t.post(POLL);
  assert.deepEqual(r.json, { ok: false, error: 'server_error' });
  assert.ok(!JSON.stringify(r).includes('비밀'));
  assert.ok(!t.events.some((e) => String(e).includes('비밀')), 'doPost는 로그에도 예외 문구를 남기지 않는다');
});

test('doPost는 sendCall을 부르지 않는다 (불리면 예외가 나므로 server_error가 아닌 bad_request여야 한다)', () => {
  const t = env();
  t.run(`sendCall = () => { throw new Error('불리면 안 된다'); }`);
  assert.deepEqual(t.post({ action: 'sendCall', token: TOKEN, grade: 1, class: 1, number: 1, type: 'STUDENT' }).json, { ok: false, error: 'bad_request' });
});
