import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from './config.js';
import { createQueue, receive, advance, dismiss, remainingFraction, waitingCount, clockOffsetMs, reportPolicy, callTitle, seqWentBack } from './board-queue.js';

const T0 = Date.parse('2026-12-10T09:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const call = (seq, patch = {}) => ({ id: 'id' + seq, seq, type: 'STUDENT', number: 3, name: '별하율', message: '', place: '과학실', expiresAt: iso(T0 + 600000), ...patch });
const cfg = CONFIG; // AUTO_CLOSE_SEC 20

test('받기: 순서대로 쌓고 수신 보고 대상을 돌려준다', () => {
  const r = receive(createQueue(), [call(2), call(1), call(3)], T0);
  assert.deepEqual(r.state.queue.map((c) => c.seq), [1, 2, 3]);
  assert.deepEqual(r.received, ['id2', 'id1', 'id3']);
  assert.equal(waitingCount(r.state), 3);
});

test('받기: 같은 호출이 또 와도 한 번만 (보고도 한 번만)', () => {
  const a = receive(createQueue(), [call(1)], T0);
  const b = receive(a.state, [call(1), call(2)], T0 + 3000);
  assert.deepEqual(b.state.queue.map((c) => c.seq), [1, 2]);
  assert.deepEqual(b.received, ['id2']);
});

test('받기: 지난번에 띄운 순번 이하는 무시한다 (보드를 껐다 켰을 때)', () => {
  const r = receive(createQueue(5), [call(4), call(5), call(6)], T0);
  assert.deepEqual(r.state.queue.map((c) => c.seq), [6]);
  assert.deepEqual(r.received, ['id6']);
});

test('받기: 만료된 호출은 쌓지도 보고하지도 않지만 본 것으로는 친다', () => {
  const old = call(1, { expiresAt: iso(T0 - 1) });
  const r = receive(createQueue(), [old, call(2)], T0);
  assert.deepEqual(r.state.queue.map((c) => c.seq), [2]);
  assert.deepEqual(r.received, ['id2']);
  assert.equal(receive(r.state, [old], T0).state.queue.length, 1);
});

test('받기: 만료 정각은 아직 만료가 아니다', () => {
  assert.equal(receive(createQueue(), [call(1, { expiresAt: iso(T0) })], T0).received.length, 1);
  assert.equal(receive(createQueue(), [call(1, { expiresAt: iso(T0) })], T0 + 1).received.length, 0);
});

for (const [name, bad] of [['null', null], ['id 없음', { seq: 1 }], ['순번이 글자', { id: 'x', seq: '1', expiresAt: iso(T0 + 1000) }], ['만료시각이 이상함', call(1, { expiresAt: '엉터리' })]]) {
  test(`받기: 깨진 호출은 건너뛴다 (${name})`, () => {
    const r = receive(createQueue(), [bad, call(2)], T0);
    assert.deepEqual(r.state.queue.map((c) => c.seq), [2]);
  });
}

test('띄우기: 하나씩 띄우고, 앞 호출이 닫히기 전에는 다음을 띄우지 않는다', () => {
  let s = receive(createQueue(), [call(1), call(2)], T0).state;
  let r = advance(s, T0, { config: cfg });
  assert.equal(r.shown.seq, 1);
  assert.equal(r.state.showing.closeAt, T0 + 20000);
  assert.equal(waitingCount(r.state), 1);
  s = r.state;
  r = advance(s, T0 + 19999, { config: cfg });
  assert.equal(r.shown, null);
  assert.equal(r.closed, null);
  assert.equal(r.state.showing.call.seq, 1);
});

test('자동 닫힘: 20초가 되면 닫고 곧바로 다음 호출을 띄운다', () => {
  let s = receive(createQueue(), [call(1), call(2)], T0).state;
  s = advance(s, T0, { config: cfg }).state;
  const r = advance(s, T0 + 20000, { config: cfg });
  assert.equal(r.closed.seq, 1);
  assert.equal(r.shown.seq, 2);
  assert.equal(r.state.showing.shownAt, T0 + 20000);
});

test('자동 닫힘: 음성이 끝나기 전에는 닫지 않는다', () => {
  let s = receive(createQueue(), [call(1), call(2)], T0).state;
  s = advance(s, T0, { config: cfg }).state;
  let r = advance(s, T0 + 30000, { speaking: true, config: cfg });
  assert.equal(r.closed, null);
  assert.equal(r.state.showing.call.seq, 1);
  r = advance(r.state, T0 + 31000, { speaking: false, config: cfg });
  assert.equal(r.closed.seq, 1);
  assert.equal(r.shown.seq, 2);
});

test('자동 닫힘 시간은 설정을 따른다', () => {
  const s = advance(receive(createQueue(), [call(1)], T0).state, T0, { config: { ...cfg, AUTO_CLOSE_SEC: 5 } }).state;
  assert.equal(s.showing.closeAt, T0 + 5000);
});

test('터치: 언제든 닫고 다음 호출은 advance가 띄운다. 서버에 보고할 거리는 없다', () => {
  let s = receive(createQueue(), [call(1), call(2)], T0).state;
  s = advance(s, T0, { config: cfg }).state;
  const d = dismiss(s);
  assert.equal(d.closed.seq, 1);
  assert.equal(d.state.showing, null);
  assert.deepEqual(Object.keys(d).sort(), ['closed', 'state']);
  assert.equal(advance(d.state, T0 + 1000, { config: cfg }).shown.seq, 2);
});

test('터치: 띄운 호출이 없으면 아무 일도 없다', () => {
  const s = createQueue();
  assert.deepEqual(dismiss(s), { state: s, closed: null });
});

test('기다리는 사이 만료된 호출은 건너뛴다', () => {
  let s = receive(createQueue(), [call(1), call(2, { expiresAt: iso(T0 + 25000) }), call(3)], T0).state;
  s = advance(s, T0, { config: cfg }).state;
  const r = advance(s, T0 + 30000, { config: cfg });
  assert.equal(r.closed.seq, 1);
  assert.equal(r.shown.seq, 3);
  assert.equal(r.state.lastShownSeq, 3);
});

test('큐가 비면 아무것도 띄우지 않는다', () => {
  const r = advance(createQueue(), T0, { config: cfg });
  assert.deepEqual([r.shown, r.closed, r.state.showing], [null, null, null]);
});

test('띄운 순번을 기억한다(다시 켜도 같은 호출을 또 띄우지 않기 위해)', () => {
  const s = advance(receive(createQueue(), [call(7)], T0).state, T0, { config: cfg }).state;
  assert.equal(s.lastShownSeq, 7);
  assert.equal(receive(createQueue(s.lastShownSeq), [call(7)], T0).received.length, 0);
});

test('상태를 바꾸지 않고 새 객체를 돌려준다', () => {
  const s0 = createQueue();
  const r = receive(s0, [call(1)], T0);
  assert.deepEqual(s0, { queue: [], seen: {}, showing: null, lastShownSeq: 0 });
  const frozen = Object.freeze({ ...r.state, queue: Object.freeze([...r.state.queue]) });
  assert.doesNotThrow(() => advance(frozen, T0, { config: cfg }));
});

// [이름, 지금(ms), 기대]
for (const [name, at, expected] of [['방금 띄움', T0, 1], ['절반', T0 + 10000, 0.5], ['닫힐 때', T0 + 20000, 0], ['넘으면 0', T0 + 99999, 0], ['띄우기 전(시계가 뒤로 감)', T0 - 5000, 1]]) {
  test(`remainingFraction: ${name}`, () => {
    const s = advance(receive(createQueue(), [call(1)], T0).state, T0, { config: cfg }).state;
    assert.equal(remainingFraction(s, at, cfg), expected);
  });
}
test('remainingFraction: 띄운 호출이 없으면 null', () => assert.equal(remainingFraction(createQueue(), T0, cfg), null));

test('clockOffsetMs: 서버가 빠르면 +, 느리면 −, 이상한 값이면 0', () => {
  assert.equal(clockOffsetMs(iso(T0 + 5000), T0), 5000);
  assert.equal(clockOffsetMs(iso(T0 - 2000), T0), -2000);
  assert.equal(clockOffsetMs('엉터리', T0), 0);
  assert.equal(clockOffsetMs(undefined, T0), 0);
});

// [이름, 결과, 시도 횟수, 기대]
const POLICY = [
  ['성공', { ok: true, status: 'BOARD_RECEIVED' }, 1, 'done'],
  ['통신 실패(null)', null, 1, 'retry'],
  ['통신 실패, 마지막 시도', null, 3, 'drop'],
  ['서버가 바쁨', { ok: false, error: 'busy' }, 2, 'retry'],
  ['서버 오류', { ok: false, error: 'server_error' }, 1, 'retry'],
  ['만료는 다시 보내도 같다', { ok: false, error: 'expired' }, 1, 'drop'],
  ['없는 호출', { ok: false, error: 'not_found' }, 1, 'drop'],
  ['연결 코드가 틀림', { ok: false, error: 'bad_token' }, 1, 'drop'],
  ['잘못된 요청', { ok: false, error: 'bad_request' }, 1, 'drop'],
  ['모르는 응답', { ok: false }, 1, 'drop'],
];
for (const [name, result, tries, expected] of POLICY) test(`reportPolicy: ${name} → ${expected}`, () => assert.equal(reportPolicy(result, tries), expected));

test('callTitle', () => {
  assert.equal(callTitle(call(1), 1, 2), '3번 별하율');
  assert.equal(callTitle(call(1, { number: null, name: '', type: 'CLASS' }), 1, 2), '1학년 2반');
  assert.equal(callTitle(call(1, { number: null }), 1, 2), '별하율');
});

const WENT_BACK = [
  ['서버가 더 작으면 되돌아간 것', 9, 17, true],
  ['같으면 아니다', 17, 17, false],
  ['서버가 더 크면 아니다', 20, 17, false],
  ['시트가 비면(0) 기억이 있으면 되돌아간 것', 0, 3, true],
  ['둘 다 0이면 아니다', 0, 0, false],
  ['서버가 순번을 모르면(null) 판단하지 않는다', null, 17, false],
  ['서버가 순번을 안 보내면(undefined) 판단하지 않는다', undefined, 17, false],
  ['글자로 온 값은 판단하지 않는다', '9', 17, false],
];
for (const [name, server, remembered, expected] of WENT_BACK) {
  test(`순번이 뒤로 갔나: ${name}`, () => assert.equal(seqWentBack(server, remembered), expected));
}
