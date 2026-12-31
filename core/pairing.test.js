import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  STATE, WAIT_SEC, DONE_SEC, START_LIMIT, MAX_BAD_SECRET, LOG_MAX, LOG_MAX_BYTES,
  isRequestId, isCheck, normalizeHex64, hexToBytes, makeRequestId, makeCheck, validClass, validateStartArgs,
  admitStart, parseStamps, newEntry, parseEntry, ttlSec, secretMatches, claim, info, decide, cleanName, kstMinute,
  logLine, parseLog, appendLog, utf8Length, formatLog, readiness, approveUrl, classPairs,
  requestTitle, spacedCheck, remainingText, INDEX_MAX, parseIndex, indexAdd, indexRemove, indexTtlSec, pendingList,
  readPendingList, listPollDelay, requestIdFromScan, TEXT, scanErrorKey, SCAN_START_WAIT_MS,
} from './pairing.js';

const sha256Bytes = (bytes) => createHash('sha256').update(Buffer.from(bytes)).digest('hex');
const sha256Text = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const S = 'ab'.repeat(32); // 가짜 비밀값 (시험용)
const H = sha256Bytes(hexToBytes(S));
const T0 = Date.parse('2026-12-21T00:12:30.000Z'); // 한국 09:12
const entry0 = () => newEntry({ h: H, check: '0427', grade: 1, class: 3, now: T0 });
const roundTrip = (e, now) => parseEntry(JSON.stringify(e), now);

test('모양: R은 영숫자 16자, C는 숫자 4자리 글자, h·S는 16진수 64자(대문자는 소문자로)', () => {
  for (const [v, want] of [['Ab3dEf7hIj9kLm1n', true], ['Ab3dEf7hIj9kLm1', false], ['Ab3dEf7hIj9kLm1n2', false], ['Ab3dEf7hIj9kLm1-', false], [1234, false], [null, false]]) assert.equal(isRequestId(v), want, String(v));
  for (const [v, want] of [['0427', true], ['427', false], [427, false], ['04270', false], ['04a7', false]]) assert.equal(isCheck(v), want, String(v));
  assert.equal(normalizeHex64('AB'.repeat(32)), 'ab'.repeat(32));
  for (const bad of ['ab'.repeat(31), 'zz'.repeat(32), 'ab'.repeat(32) + ' ', 5, null, undefined]) assert.equal(normalizeHex64(bad), null);
});

test('R 만들기: 248 이상 바이트는 버리고 62자에서 고른다. 모자라면 null', () => {
  const bytes = Array.from({ length: 16 }, (_, i) => i * 3);
  const r = makeRequestId(bytes);
  assert.ok(isRequestId(r));
  assert.equal(r, 'ADGJMPSVYbehknqt');
  assert.equal(makeRequestId([248, 249, 255, ...bytes]), r, '248 이상은 건너뛴다');
  assert.equal(makeRequestId(Array(15).fill(1)), null);
  assert.equal(makeRequestId(Array(20).fill(250)), null);
  assert.throws(() => makeRequestId([256]));
  // 치우침 없음: 0~247이 62자에 정확히 4번씩
  const counts = new Map();
  for (let b = 0; b < 248; b++) { const ch = makeRequestId(Array(16).fill(b))[0]; counts.set(ch, (counts.get(ch) ?? 0) + 1); }
  assert.equal(counts.size, 62);
  assert.ok([...counts.values()].every((n) => n === 4));
});

test('C 만들기: 2바이트가 60000 미만이면 10000으로 나눈 나머지(앞 0 포함), 아니면 다음 2바이트', () => {
  assert.equal(makeCheck([0, 5]), '0005');
  assert.equal(makeCheck([0x27, 0x10]), '0000'); // 10000
  assert.equal(makeCheck([0xea, 0x5f]), '9999'); // 59999
  assert.equal(makeCheck([0xea, 0x60, 0, 7]), '0007'); // 60000은 버린다
  assert.equal(makeCheck([0xff, 0xff]), null);
  assert.equal(makeCheck([1]), null);
});

test('학년·반: 학년 1~6, 반 1~99 정수(숫자 글자도)', () => {
  const table = [
    [1, 3, { grade: 1, class: 3 }], ['2', ' 10 ', { grade: 2, class: 10 }], [6, 99, { grade: 6, class: 99 }],
    [0, 1, null], [7, 1, null], [1, 0, null], [1, 100, null], [1.5, 1, null], ['1a', 1, null], [null, 1, null], [1, undefined, null], ['', 1, null],
  ];
  for (const [g, c, want] of table) assert.deepEqual(validClass(g, c), want, `${g}/${c}`);
});

test('pairStart 인자: h 모양 → bad_request, 학년·반 → bad_class (h를 먼저 본다)', () => {
  assert.deepEqual(validateStartArgs(H.toUpperCase(), 1, 3), { ok: true, h: H, grade: 1, class: 3 });
  assert.deepEqual(validateStartArgs('nothex', 1, 3), { ok: false, error: 'bad_request' });
  assert.deepEqual(validateStartArgs('nothex', 9, 3), { ok: false, error: 'bad_request' });
  assert.deepEqual(validateStartArgs(H, 9, 3), { ok: false, error: 'bad_class' });
  assert.deepEqual(validateStartArgs(H, 1, 100), { ok: false, error: 'bad_class' });
});

test('pairStart 상한: 10분에 30건, 10분이 지난 것은 세지 않는다', () => {
  let stamps = [];
  for (let i = 0; i < START_LIMIT; i++) {
    const r = admitStart(stamps, T0 + i * 1000);
    assert.equal(r.ok, true, String(i));
    stamps = r.stamps;
  }
  assert.equal(stamps.length, 30);
  assert.deepEqual(admitStart(stamps, T0 + 30_000).ok, false);
  assert.equal(admitStart(stamps, T0 + 30_000).error, 'busy');
  // 첫 건이 10분 지나면 한 건 들어간다
  const later = admitStart(stamps, T0 + 600_000);
  assert.equal(later.ok, true);
  assert.equal(later.stamps.length, 30);
  assert.equal(admitStart(later.stamps, T0 + 600_001).ok, false);
  assert.deepEqual(parseStamps('not json'), []);
  assert.deepEqual(parseStamps('[1,"x",2]'), [1, 2]);
  assert.equal(admitStart(null, T0).ok, true);
});

test('요청: 새로 만들면 대기 10분, 깨졌거나 만료면 없음', () => {
  const e = entry0();
  assert.deepEqual(e, { h: H, check: '0427', grade: 1, class: 3, state: 'waiting', bad: 0, createdAt: T0, expiresAt: T0 + WAIT_SEC * 1000 });
  assert.deepEqual(roundTrip(e, T0), e);
  assert.equal(ttlSec(e, T0), 600);
  assert.equal(ttlSec(e, T0 + 599_500), 1);
  assert.equal(roundTrip(e, T0 + WAIT_SEC * 1000 - 1) !== null, true);
  assert.equal(roundTrip(e, T0 + WAIT_SEC * 1000), null, '10분이 되면 만료');
  for (const bad of ['', 'x', 'null', '[]', JSON.stringify({ ...e, h: 'x' }), JSON.stringify({ ...e, check: 427 }), JSON.stringify({ ...e, state: 'claimed' }), JSON.stringify({ ...e, grade: 9 }), JSON.stringify({ ...e, bad: -1 })]) {
    assert.equal(parseEntry(bad, T0), null, bad);
  }
});

test('S 확인: 원본 32바이트의 해시(정식)와 16진수 글자의 해시(안전망)를 받는다', () => {
  assert.equal(secretMatches(S, H, sha256Bytes, sha256Text), true);
  assert.equal(secretMatches(S.toUpperCase(), H.toUpperCase(), sha256Bytes, sha256Text), true);
  assert.equal(secretMatches(S, sha256Text(S), sha256Bytes, sha256Text), true, '안전망');
  assert.equal(secretMatches('cd'.repeat(32), H, sha256Bytes, sha256Text), false);
  assert.equal(secretMatches(H, H, sha256Bytes, sha256Text), false, 'h를 S로 보내도 안 된다');
  assert.equal(secretMatches('short', H, sha256Bytes, sha256Text), false);
  assert.equal(secretMatches(undefined, H, sha256Bytes, sha256Text), false);
});

// ---- 전이표 ----
// 한 줄 = 한 시나리오. 단계: ['claim', S맞나, 기대 응답] | ['decide', 결정, 기대 응답] | ['info', 기대 오류 또는 null] | ['wait', 초]
const TOKENLESS = (state, extra = {}) => ({ ok: true, state, ...extra });
const SCENARIOS = [
  ['대기 → 승인 → 수령(2분 안 다시 받기)', [
    ['claim', true, TOKENLESS('waiting')],
    ['info', null],
    ['decide', 'approve', { ok: true, decision: 'approve', grade: 1, class: 3 }],
    ['claim', true, TOKENLESS('approved', { grade: 1, class: 3 })],
    ['wait', 60],
    ['claim', true, TOKENLESS('approved', { grade: 1, class: 3 })],
  ]],
  ['대기 → 거절', [
    ['decide', 'reject', { ok: true, decision: 'reject', grade: 1, class: 3 }],
    ['claim', true, TOKENLESS('rejected')],
    ['info', 'not_found'],
  ]],
  ['대기 10분 만료', [
    ['wait', 599],
    ['claim', true, TOKENLESS('waiting')],
    ['wait', 1],
    ['claim', true, { ok: false, error: 'not_found' }],
    ['info', 'not_found'],
    ['decide', 'approve', { ok: false, error: 'not_found' }],
  ]],
  ['승인 뒤 2분 만료', [
    ['wait', 500],
    ['decide', 'approve', { ok: true, decision: 'approve', grade: 1, class: 3 }],
    ['wait', DONE_SEC - 1],
    ['claim', true, TOKENLESS('approved', { grade: 1, class: 3 })],
    ['wait', 1],
    ['claim', true, { ok: false, error: 'not_found' }],
  ]],
  ['두 번 결정: 두 번째는 not_found, 결과는 처음 그대로', [
    ['decide', 'reject', { ok: true, decision: 'reject', grade: 1, class: 3 }],
    ['decide', 'approve', { ok: false, error: 'not_found' }],
    ['claim', true, TOKENLESS('rejected')],
  ]],
  ['결정 값이 틀리면 bad_decision이고 상태는 그대로', [
    ['decide', 'APPROVE', { ok: false, error: 'bad_decision' }],
    ['decide', '', { ok: false, error: 'bad_decision' }],
    ['claim', true, TOKENLESS('waiting')],
  ]],
  ['S 틀림 4번은 버티고 5번째에 지운다', [
    ['claim', false, { ok: false, error: 'bad_secret' }],
    ['claim', false, { ok: false, error: 'bad_secret' }],
    ['claim', false, { ok: false, error: 'bad_secret' }],
    ['claim', false, { ok: false, error: 'bad_secret' }],
    ['claim', true, TOKENLESS('waiting')],
    ['claim', false, { ok: false, error: 'bad_secret' }],
    ['claim', true, { ok: false, error: 'not_found' }],
  ]],
  ['승인된 뒤에도 S가 틀리면 토큰 없이 bad_secret', [
    ['decide', 'approve', { ok: true, decision: 'approve', grade: 1, class: 3 }],
    ['claim', false, { ok: false, error: 'bad_secret' }],
    ['claim', true, TOKENLESS('approved', { grade: 1, class: 3 })],
  ]],
];

for (const [name, steps] of SCENARIOS) {
  test(`전이표: ${name}`, () => {
    let now = T0;
    let stored = JSON.stringify(entry0()); // 캐시에 있는 값 (null이면 지워짐)
    for (const [i, step] of steps.entries()) {
      const live = stored === null ? null : parseEntry(stored, now);
      const at = `${i}번째 ${JSON.stringify(step)}`;
      if (step[0] === 'wait') { now += step[1] * 1000; continue; }
      if (step[0] === 'claim') {
        const r = claim(live, step[1]);
        assert.deepEqual(r.response, step[2], at);
        assert.equal(Boolean(r.needsToken), step[2].state === 'approved', at + ' 토큰은 승인됐을 때만');
        if (r.next === 'delete') stored = null;
        else if (r.next !== 'keep') stored = JSON.stringify(r.next);
      } else if (step[0] === 'decide') {
        const r = decide(live, step[1], now);
        if (r.ok) { assert.deepEqual(r.response, step[2], at); stored = JSON.stringify(r.entry); } else assert.deepEqual(r, step[2], at);
      } else if (step[0] === 'info') {
        const r = info(live, now, '샘플중학교');
        if (step[1] === null) assert.deepEqual(r, { ok: true, schoolName: '샘플중학교', grade: 1, class: 3, check: '0427', expiresInSec: Math.floor((T0 + 600_000 - now) / 1000) }, at);
        else assert.deepEqual(r, { ok: false, error: step[1] }, at);
      }
    }
  });
}

test('S 틀림 횟수 상한은 5', () => assert.equal(MAX_BAD_SECRET, 5));

test('결정은 만료를 2분 뒤로 바꾸고 결정 시각을 남긴다', () => {
  const r = decide(entry0(), 'approve', T0 + 1000);
  assert.equal(r.entry.state, STATE.APPROVED);
  assert.equal(r.entry.decidedAt, T0 + 1000);
  assert.equal(r.entry.expiresAt, T0 + 1000 + DONE_SEC * 1000);
  assert.equal(r.entry.h, H);
});

test('교사 이름: 글자가 아니면 빈 글자, 제어 문자 제거, 20자까지', () => {
  assert.equal(cleanName(undefined), '');
  assert.equal(cleanName(5), '');
  assert.equal(cleanName('  가명교사 \n'), '가명교사');
  assert.equal(cleanName('가\u0000명'), '가명');
  assert.equal(cleanName('가'.repeat(25)), '가'.repeat(20));
  assert.equal(cleanName('😀'.repeat(25)), '😀'.repeat(20));
});

test('기록 줄: 한국 시각 분 단위, 결과, 이름은 있을 때만. 학생 정보·S·R·열쇠 없음', () => {
  assert.equal(kstMinute(T0), '2026-12-21T09:12+09:00');
  assert.equal(kstMinute(Date.parse('2026-12-31T15:00:00Z')), '2027-01-01T00:00+09:00');
  const e = entry0();
  assert.deepEqual(logLine(e, 'approve', T0, '가명교사'), { at: '2026-12-21T09:12+09:00', grade: 1, class: 3, check: '0427', result: 'approved', by: '가명교사' });
  assert.deepEqual(logLine(e, 'reject', T0, ''), { at: '2026-12-21T09:12+09:00', grade: 1, class: 3, check: '0427', result: 'rejected' });
  const text = JSON.stringify(logLine(e, 'approve', T0, '가명교사'));
  assert.ok(!text.includes(H) && !text.includes(S));
});

test('기록 목록: 새 것이 앞, 최근 50건, 8000바이트를 넘으면 오래된 것부터 버린다', () => {
  let list = [];
  for (let i = 0; i < 60; i++) list = appendLog(list, { at: kstMinute(T0 + i * 60_000), grade: 1, class: (i % 99) + 1, check: String(i).padStart(4, '0'), result: 'approved' }).list;
  assert.equal(list.length, LOG_MAX);
  assert.equal(list[0].check, '0059');
  assert.equal(list.at(-1).check, '0010');
  // 긴 이름(그림 문자 20자 = 80바이트)으로 채우면 바이트 상한이 먼저 걸린다
  let big = [];
  let out;
  for (let i = 0; i < 60; i++) { out = appendLog(big, { at: kstMinute(T0), grade: 1, class: 1, check: '1234', result: 'rejected', by: '😀'.repeat(20) }); big = out.list; }
  assert.ok(utf8Length(out.text) <= LOG_MAX_BYTES);
  assert.equal(big.length, 45);
  assert.deepEqual(parseLog(out.text), big);
  assert.deepEqual(parseLog(null), []);
  assert.deepEqual(parseLog('broken'), []);
  assert.deepEqual(parseLog(JSON.stringify([{ at: 'x', grade: 1, class: 1, check: '1234', result: 'approved' }, { bad: true }])).length, 1);
});

test('utf8Length는 실제 바이트 수와 같다', () => {
  for (const s of ['abc', '가나다', '😀a', '']) assert.equal(utf8Length(s), Buffer.byteLength(s));
});

test('기록 보기 글', () => {
  assert.equal(formatLog([]), '아직 연결 기록이 없습니다.');
  assert.equal(formatLog([{ at: '2026-12-21T09:12+09:00', grade: 1, class: 3, check: '0427', result: 'approved', by: '가명교사' }, { at: '2026-12-21T09:15+09:00', grade: 2, class: 1, check: '9001', result: 'rejected' }]),
    '2026-12-21 09:12  1학년 3반  확인 0427  승인  (가명교사)\n2026-12-21 09:15  2학년 1반  확인 9001  거절');
});

test('준비 상태: 열쇠·토큰 평문(해시와 맞음)·주소가 모두 있어야 한다', () => {
  const ok = { teacherKey: 'k', token: 'a'.repeat(64), tokenHashOk: true, url: 'https://x/exec' };
  assert.deepEqual(readiness(ok), { ok: true, missing: [] });
  assert.deepEqual(readiness({ ...ok, teacherKey: null }).missing, ['teacher_key']);
  assert.deepEqual(readiness({ ...ok, token: null }).missing, ['board_token']);
  assert.deepEqual(readiness({ ...ok, tokenHashOk: false }).missing, ['board_token']);
  assert.deepEqual(readiness({ ...ok, url: '' }).missing, ['url']);
});

test('승인 주소와 학급 번호 쌍', () => {
  assert.equal(approveUrl('https://script.google.com/macros/s/EXAMPLE/exec', 'Ab3dEf7hIj9kLm1n'), 'https://script.google.com/macros/s/EXAMPLE/exec?page=approve&r=Ab3dEf7hIj9kLm1n');
  assert.deepEqual(classPairs([{ grade: 1, class: 1, count: 3 }, { grade: 7, class: 1, count: 1 }, { grade: 2, class: 100, count: 1 }, { grade: 3, class: 2, count: 0 }]), [{ grade: 1, class: 1 }, { grade: 3, class: 2 }]);
});

// ---- 기다리는 요청 목록 (교사용 웹 안에서 승인, 2026-12-24) ----
const RA = 'Ab3dEf7hIj9kLm1n';
const RB = 'Zy9xWv8uTs7rQp6o';
const RC = 'Qq1wEe2rTt3yUu4i';

test('목록 색인: 더하기·빼기·지난 것 버리기·같은 R 바꾸기·상한', () => {
  const cases = [
    ['빈 목록에 더함', [], RA, T0 + 600_000, [{ r: RA, exp: T0 + 600_000 }]],
    ['지난 것은 버림', [{ r: RB, exp: T0 }], RA, T0 + 600_000, [{ r: RA, exp: T0 + 600_000 }]],
    ['같은 R은 하나', [{ r: RA, exp: T0 + 1000 }, { r: RB, exp: T0 + 2000 }], RA, T0 + 600_000, [{ r: RB, exp: T0 + 2000 }, { r: RA, exp: T0 + 600_000 }]],
  ];
  for (const [name, list, r, exp, want] of cases) assert.deepEqual(indexAdd(list, r, exp, T0), want, name);
  let big = [];
  for (let i = 0; i < INDEX_MAX + 5; i++) big = indexAdd(big, makeRequestId(Array.from({ length: 16 }, (_, k) => (i * 16 + k) % 248)), T0 + 600_000 + i, T0);
  assert.equal(big.length, INDEX_MAX);
  assert.deepEqual(indexRemove([{ r: RA, exp: 1 }, { r: RB, exp: 2 }], RA), [{ r: RB, exp: 2 }]);
  assert.equal(indexTtlSec([{ r: RA, exp: T0 + 1500 }, { r: RB, exp: T0 + 600_000 }], T0), 600);
  assert.equal(indexTtlSec([], T0), 1);
});

test('목록 색인 읽기: 깨진 글자·모양 틀린 줄·지난 것은 버린다', () => {
  for (const [raw, want] of [
    [null, []], ['', []], ['{', []], ['{}', []],
    [JSON.stringify([{ r: RA, exp: T0 + 1 }, { r: 'short', exp: T0 + 1 }, { r: RB, exp: T0 }, { r: RC }, null, { r: RC, exp: T0 + 5, extra: 'x' }]), [{ r: RA, exp: T0 + 1 }, { r: RC, exp: T0 + 5 }]],
  ]) assert.deepEqual(parseIndex(raw, T0), want, String(raw));
});

test('기다리는 요청 목록: 대기만, 최근 것이 앞, h·틀린 횟수는 빼고 남은 초·지난 초', () => {
  const a = newEntry({ h: H, check: '0427', grade: 1, class: 3, now: T0 - 120_000 });
  const b = newEntry({ h: H, check: '9001', grade: 2, class: 1, now: T0 - 10_000 });
  const done = { ...newEntry({ h: H, check: '1111', grade: 3, class: 1, now: T0 }), state: STATE.APPROVED };
  const rows = [{ r: RA, entry: a }, { r: RB, entry: b }, { r: RC, entry: done }, { r: 'Ww1wEe2rTt3yUu4i', entry: null }, { r: 'bad', entry: a }];
  assert.deepEqual(pendingList(rows, T0), [
    { r: RB, grade: 2, class: 1, check: '9001', expiresInSec: 590, ageSec: 10 },
    { r: RA, grade: 1, class: 3, check: '0427', expiresInSec: 480, ageSec: 120 },
  ]);
  assert.ok(!JSON.stringify(pendingList(rows, T0)).includes(H));
  assert.deepEqual(pendingList([], T0), []);
});

test('교사용 웹의 목록 응답 읽기', () => {
  const q = { r: RA, grade: 1, class: 4, check: '0372', expiresInSec: 500 };
  const cases = [
    ['목록', { ok: true, requests: [q] }, { kind: 'list', requests: [q] }],
    ['빈 목록', { ok: true, requests: [] }, { kind: 'list', requests: [] }],
    ['모양 틀린 요청은 버림', { ok: true, requests: [q, { ...q, check: '<b>' }, { ...q, r: 'x' }, { ...q, grade: 9 }, null] }, { kind: 'list', requests: [q] }],
    ['남은 초가 없으면 10분', { ok: true, requests: [{ ...q, expiresInSec: 'x' }] }, { kind: 'list', requests: [{ ...q, expiresInSec: WAIT_SEC }] }],
    ['이전 서버(요청 하나만 아는 서버)는 not_found', { ok: false, error: 'not_found' }, { kind: 'unsupported' }],
    ['목록 필드가 없는 ok', { ok: true, grade: 1 }, { kind: 'unsupported' }],
    ['열쇠 틀림', { ok: false, error: 'bad_key' }, { kind: 'bad_key' }],
    ['서버 오류', { ok: false, error: 'server_error' }, { kind: 'error' }],
    ['응답 없음', null, { kind: 'error' }],
  ];
  for (const [name, res, want] of cases) assert.deepEqual(readPendingList(res), want, name);
});

test('목록 묻는 간격: 가려지면 묻지 않음, 보통 5초, 10분 만지지 않으면 20초, 실패하면 두 배(최대 60초)', () => {
  const cases = [
    [{ visible: false, idleMs: 0, failures: 0 }, null],
    [{ visible: true, idleMs: 0, failures: 0 }, 5000],
    [{ visible: true, idleMs: 599_999, failures: 0 }, 5000],
    [{ visible: true, idleMs: 600_000, failures: 0 }, 20000],
    [{ visible: true, idleMs: 0, failures: 1 }, 10000],
    [{ visible: true, idleMs: 0, failures: 3 }, 40000],
    [{ visible: true, idleMs: 0, failures: 4 }, 60000],
    [{ visible: true, idleMs: 0, failures: 99 }, 60000],
    [{ visible: true, idleMs: 600_000, failures: 2 }, 60000],
    [{ visible: true, idleMs: NaN, failures: -1 }, 5000],
  ];
  for (const [args, want] of cases) assert.equal(listPollDelay(args), want, JSON.stringify(args));
});

test('QR 글자 → 요청번호: 칠판의 승인 주소나 R 하나만, 다른 것은 null', () => {
  const cases = [
    [`https://script.google.com/macros/s/EXAMPLE/exec?page=approve&r=${RA}`, RA],
    [`https://script.google.com/macros/s/EXAMPLE/exec?r=${RA}&page=approve`, RA],
    [`  ${RA}  `, RA],
    [`https://script.google.com/macros/s/EXAMPLE/exec?page=teacher&r=${RA}`, null],
    [`https://script.google.com/macros/s/EXAMPLE/exec?page=approve&r=${RA}x`, null],
    [`https://script.google.com/macros/s/EXAMPLE/exec?page=approve&r=short`, null],
    ['https://example.com/', null],
    ['', null], [null, null], [42, null],
    ['x'.repeat(2001), null],
  ];
  for (const [text, want] of cases) assert.equal(requestIdFromScan(text), want, String(text));
});

test('교사용 웹 카드 글', () => {
  assert.equal(TEXT.WAITING_TITLE('1학년 4반'), '1학년 4반 칠판이 연결을 기다립니다');
  assert.match(TEXT.SCAN_UNSUPPORTED, /요청 카드/);
});

test('화면 글: 제목, 띄운 숫자, 남은 시간', () => {
  assert.equal(requestTitle('샘플중학교', 1, 3), '샘플중학교 1학년 3반 칠판 연결 요청');
  assert.equal(requestTitle('', 1, 3), '1학년 3반 칠판 연결 요청');
  assert.equal(spacedCheck('4827'), '4 8 2 7');
  assert.equal(spacedCheck('48'), '');
  assert.equal(remainingText(541), '10분 안에 승인하세요');
  assert.equal(remainingText(59), '1분 안에 승인하세요');
  assert.equal(remainingText(0), '곧 끝납니다');
});

test('칠판 QR 찍기: 카메라 오류 이름 → 안내 글 (표)', () => {
  const cases = [
    ['권한 거부', { name: 'NotAllowedError' }, 'SCAN_DENIED'],
    ['옛 크롬 권한 거부', { name: 'PermissionDeniedError' }, 'SCAN_DENIED'],
    ['화면(iframe)이 막음', { name: 'SecurityError' }, 'SCAN_BLOCKED'],
    ['카메라 없음', { name: 'NotFoundError' }, 'SCAN_NO_CAMERA'],
    ['옛 크롬 카메라 없음', { name: 'DevicesNotFoundError' }, 'SCAN_NO_CAMERA'],
    ['뒤 카메라 조건 불가', { name: 'OverconstrainedError' }, 'SCAN_NO_CAMERA'],
    ['다른 앱이 씀', { name: 'NotReadableError' }, 'SCAN_BUSY'],
    ['옛 크롬 시작 실패', { name: 'TrackStartError' }, 'SCAN_BUSY'],
    ['중단', { name: 'AbortError' }, 'SCAN_BUSY'],
    ['모르는 이름', { name: 'WeirdError' }, 'SCAN_DENIED'],
    ['이름 없음', {}, 'SCAN_DENIED'],
    ['오류 없음', undefined, 'SCAN_DENIED'],
    ['프로토타입 이름은 표가 아님', { name: 'toString' }, 'SCAN_DENIED'],
  ];
  for (const [name, err, key] of cases) assert.equal(scanErrorKey(err), key, name);
});

test('칠판 QR 찍기: 카메라를 못 켜면 늘 다른 길(요청 카드)을 알린다', () => {
  for (const k of ['SCAN_UNSUPPORTED', 'SCAN_DENIED', 'SCAN_BLOCKED', 'SCAN_NO_CAMERA', 'SCAN_BUSY', 'SCAN_STALLED']) assert.match(TEXT[k], /요청 카드/, k);
  assert.match(TEXT.SCAN_DENIED, /허용/);
  assert.match(TEXT.SCAN_STALLED, /허용/);
  assert.ok(SCAN_START_WAIT_MS >= 5000 && SCAN_START_WAIT_MS <= 20000);
});
