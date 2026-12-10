import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STATUS, STAGE, applyReport, resolveStatus, isPastExpiry } from './state.js';

const CREATED = '2026-12-10T09:00:00.000Z';
const EXPIRES = '2026-12-10T09:10:00.000Z';
const NOW = {
  before: '2026-12-10T09:05:00.000Z', // 만료 전
  at: '2026-12-10T09:10:00.000Z', // 만료 시각 정각 (아직 만료가 아니다)
  after: '2026-12-10T09:10:01.000Z', // 만료 후
};

function call(status, extra = {}) {
  return {
    id: 'c-test',
    status,
    createdAt: CREATED,
    expiresAt: EXPIRES,
    receivedAt: '',
    displayedAt: '',
    displayState: '',
    ...extra,
  };
}

const { ACCEPTED, BOARD_RECEIVED, DISPLAY_ATTEMPTED, EXPIRED } = STATUS;
const { RECEIVED, DISPLAYED } = STAGE;

// 전이표의 모든 칸. [현재 상태, 보고 단계, 시각, 기대 결과]
// 기대 결과: { error } 또는 { status, changed }
const TABLE = [
  // ACCEPTED
  [ACCEPTED, RECEIVED, 'before', { status: BOARD_RECEIVED, changed: true }],
  [ACCEPTED, RECEIVED, 'at', { status: BOARD_RECEIVED, changed: true }],
  [ACCEPTED, RECEIVED, 'after', { error: 'expired' }],
  [ACCEPTED, DISPLAYED, 'before', { status: DISPLAY_ATTEMPTED, changed: true }],
  [ACCEPTED, DISPLAYED, 'at', { status: DISPLAY_ATTEMPTED, changed: true }],
  [ACCEPTED, DISPLAYED, 'after', { error: 'expired' }],
  // BOARD_RECEIVED
  [BOARD_RECEIVED, RECEIVED, 'before', { status: BOARD_RECEIVED, changed: false }],
  [BOARD_RECEIVED, RECEIVED, 'after', { error: 'expired' }],
  [BOARD_RECEIVED, DISPLAYED, 'before', { status: DISPLAY_ATTEMPTED, changed: true }],
  [BOARD_RECEIVED, DISPLAYED, 'at', { status: DISPLAY_ATTEMPTED, changed: true }],
  [BOARD_RECEIVED, DISPLAYED, 'after', { error: 'expired' }],
  // DISPLAY_ATTEMPTED: 만료 뒤에도 그대로 둔다
  [DISPLAY_ATTEMPTED, RECEIVED, 'before', { status: DISPLAY_ATTEMPTED, changed: false }],
  [DISPLAY_ATTEMPTED, RECEIVED, 'after', { status: DISPLAY_ATTEMPTED, changed: false }],
  [DISPLAY_ATTEMPTED, DISPLAYED, 'before', { status: DISPLAY_ATTEMPTED, changed: false }],
  [DISPLAY_ATTEMPTED, DISPLAYED, 'after', { status: DISPLAY_ATTEMPTED, changed: false }],
  // EXPIRED(저장된 값): 보고로 되살리지 않는다. 시각과 상관없이 거부
  [EXPIRED, RECEIVED, 'before', { error: 'expired' }],
  [EXPIRED, RECEIVED, 'after', { error: 'expired' }],
  [EXPIRED, DISPLAYED, 'before', { error: 'expired' }],
  [EXPIRED, DISPLAYED, 'after', { error: 'expired' }],
];

for (const [status, stage, when, expected] of TABLE) {
  test(`전이표: ${status} + ${stage} @${when}`, () => {
    const input = Object.freeze(call(status));
    const result = applyReport(input, stage, NOW[when], 'UNKNOWN');
    if (expected.error) {
      assert.deepEqual(result, { ok: false, error: expected.error });
      return;
    }
    assert.equal(result.ok, true);
    assert.equal(result.changed, expected.changed);
    assert.equal(result.call.status, expected.status);
    if (!expected.changed) assert.equal(result.call, input, '변화가 없으면 같은 객체를 돌려준다');
  });
}

test('수신 보고는 수신시각을 기록한다', () => {
  const r = applyReport(call(ACCEPTED), RECEIVED, NOW.before);
  assert.equal(r.call.receivedAt, NOW.before);
  assert.equal(r.call.displayedAt, '');
});

test('표시 시도 보고는 표시시각과 표시상태를 기록한다', () => {
  const r = applyReport(call(BOARD_RECEIVED, { receivedAt: '2026-12-10T09:01:00.000Z' }), DISPLAYED, NOW.before, 'EXTERNAL');
  assert.equal(r.call.displayedAt, NOW.before);
  assert.equal(r.call.displayState, 'EXTERNAL');
  assert.equal(r.call.receivedAt, '2026-12-10T09:01:00.000Z', '이미 있는 수신시각은 덮어쓰지 않는다');
});

test('수신 보고가 유실돼도 표시 시도 보고를 받고 수신시각을 채운다', () => {
  const r = applyReport(call(ACCEPTED), DISPLAYED, NOW.before, 'UNKNOWN');
  assert.equal(r.call.status, DISPLAY_ATTEMPTED);
  assert.equal(r.call.receivedAt, NOW.before);
});

test('같은 보고가 여러 번 와도 시각을 덮어쓰지 않는다 (멱등)', () => {
  const first = applyReport(call(ACCEPTED), DISPLAYED, NOW.before, 'ANDROID');
  const second = applyReport(first.call, DISPLAYED, NOW.at, 'EXTERNAL');
  assert.equal(second.changed, false);
  assert.equal(second.call.displayedAt, NOW.before);
  assert.equal(second.call.displayState, 'ANDROID');
});

test('뒤로 가지 않는다: 표시 시도 뒤의 수신 보고는 상태를 되돌리지 않는다', () => {
  const shown = applyReport(call(ACCEPTED), DISPLAYED, NOW.before, 'UNKNOWN').call;
  const r = applyReport(shown, RECEIVED, NOW.at);
  assert.equal(r.call.status, DISPLAY_ATTEMPTED);
  assert.equal(r.changed, false);
});

test('입력 객체를 바꾸지 않는다', () => {
  const input = Object.freeze(call(ACCEPTED));
  assert.doesNotThrow(() => applyReport(input, DISPLAYED, NOW.before, 'UNKNOWN'));
});

// 잘못된 입력
const BAD_INPUT = [
  ['단계가 없음', [undefined, NOW.before, 'UNKNOWN'], 'bad_stage'],
  ['알 수 없는 단계', ['CONFIRMED', NOW.before, 'UNKNOWN'], 'bad_stage'],
  ['표시 시도인데 표시상태가 없음', [DISPLAYED, NOW.before, undefined], 'bad_display_state'],
  ['표시 시도인데 알 수 없는 표시상태', [DISPLAYED, NOW.before, 'SEEN'], 'bad_display_state'],
];
for (const [name, [stage, now, displayState], error] of BAD_INPUT) {
  test(`잘못된 보고: ${name}`, () => {
    assert.deepEqual(applyReport(call(ACCEPTED), stage, now, displayState), { ok: false, error });
  });
}

test('수신 보고에는 표시상태가 필요 없다', () => {
  assert.equal(applyReport(call(ACCEPTED), RECEIVED, NOW.before).ok, true);
});

// 읽는 쪽이 계산하는 지금의 상태 (규칙 5, 6)
const RESOLVE = [
  [ACCEPTED, 'before', ACCEPTED],
  [ACCEPTED, 'at', ACCEPTED],
  [ACCEPTED, 'after', EXPIRED],
  [BOARD_RECEIVED, 'before', BOARD_RECEIVED],
  [BOARD_RECEIVED, 'at', BOARD_RECEIVED],
  [BOARD_RECEIVED, 'after', EXPIRED],
  [DISPLAY_ATTEMPTED, 'before', DISPLAY_ATTEMPTED],
  [DISPLAY_ATTEMPTED, 'after', DISPLAY_ATTEMPTED],
  [EXPIRED, 'before', EXPIRED],
  [EXPIRED, 'after', EXPIRED],
];
for (const [status, when, expected] of RESOLVE) {
  test(`resolveStatus: ${status} @${when} → ${expected}`, () => {
    assert.equal(resolveStatus(call(status), NOW[when]), expected);
  });
}

test('만료 시각 정각은 아직 만료가 아니다', () => {
  assert.equal(isPastExpiry(call(ACCEPTED), NOW.at), false);
  assert.equal(isPastExpiry(call(ACCEPTED), NOW.after), true);
});
