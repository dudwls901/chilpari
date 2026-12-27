import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from './config.js';
import {
  CHIP, DISPLAY_ATTEMPTED_NOTE, deriveTeacherStatus, deviceToServerNow, buildSendRequest, describeLocalSendError, describeSendError,
  SEND_NETWORK_TEXT, parseSendResult, makeCard, addCard, pickPollIds, applyStatuses, cardView, formatClock, serializeCards, parseCards,
  MAX_CARDS, MAX_MISSES, nextScheduleDelayMs,
} from './teacher-view.js';

const NO_RESPONSE_SEC = 20;
const cfg = { NO_RESPONSE_SEC };
const T0 = Date.parse('2026-03-02T01:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const created = iso(T0);
const expires = iso(T0 + 600_000);
const hexId = (n) => 'ab'.repeat(14) + String(n).padStart(4, '0');

// ---------- 4-3 표 ----------
// [이름, 서버 상태, now - createdAt(초), 기대 칩]
const TABLE = [
  ['접수, 방금', 'ACCEPTED', 0, CHIP.ACCEPTED],
  ['접수, 응답 없음 한도 1초 전', 'ACCEPTED', NO_RESPONSE_SEC - 1, CHIP.ACCEPTED],
  ['접수, 한도 정각은 아직 응답 없음이 아니다', 'ACCEPTED', NO_RESPONSE_SEC, CHIP.ACCEPTED],
  ['접수, 한도 1ms 뒤부터 응답 없음', 'ACCEPTED', NO_RESPONSE_SEC + 0.001, CHIP.NO_RESPONSE],
  ['접수, 한도 1초 뒤', 'ACCEPTED', NO_RESPONSE_SEC + 1, CHIP.NO_RESPONSE],
  ['접수, 만료 1초 전도 응답 없음', 'ACCEPTED', 599, CHIP.NO_RESPONSE],
  ['접수, 만료 정각은 아직 만료가 아니다(응답 없음)', 'ACCEPTED', 600, CHIP.NO_RESPONSE],
  ['접수, 만료 1ms 뒤는 만료', 'ACCEPTED', 600.001, CHIP.EXPIRED],
  ['접수, 한참 뒤', 'ACCEPTED', 3600, CHIP.EXPIRED],
  ['보드 수신, 방금', 'BOARD_RECEIVED', 0, CHIP.RECEIVED],
  ['보드 수신, 응답 없음 한도를 넘어도 수신은 응답 없음이 아니다', 'BOARD_RECEIVED', NO_RESPONSE_SEC + 100, CHIP.RECEIVED],
  ['보드 수신, 만료 정각은 아직 보드 수신', 'BOARD_RECEIVED', 600, CHIP.RECEIVED],
  ['보드 수신, 만료 1ms 뒤는 만료', 'BOARD_RECEIVED', 600.001, CHIP.EXPIRED],
  ['표시 시도, 방금', 'DISPLAY_ATTEMPTED', 0, CHIP.DISPLAY_ATTEMPTED],
  ['표시 시도, 응답 없음 한도를 넘어도', 'DISPLAY_ATTEMPTED', NO_RESPONSE_SEC + 5, CHIP.DISPLAY_ATTEMPTED],
  ['표시 시도, 만료 뒤에도 그대로(띄운 사실은 사라지지 않는다)', 'DISPLAY_ATTEMPTED', 99999, CHIP.DISPLAY_ATTEMPTED],
  ['서버가 만료라고 하면 시각과 상관없이 만료', 'EXPIRED', 0, CHIP.EXPIRED],
  ['모르는 상태는 접수로 본다', 'WHATEVER', 1, CHIP.ACCEPTED],
  ['모르는 상태도 한도를 넘으면 응답 없음(접수와 같다)', 'WHATEVER', NO_RESPONSE_SEC + 1, CHIP.NO_RESPONSE],
];
for (const [name, status, ageSec, kind] of TABLE) {
  test(`4-3 표: ${name}`, () => {
    const r = deriveTeacherStatus({ status, createdAt: created, expiresAt: expires }, null, iso(T0 + ageSec * 1000), cfg);
    assert.equal(r.kind, kind);
    assert.equal(r.label, { ACCEPTED: '접수', RECEIVED: '보드 수신', DISPLAY_ATTEMPTED: '표시 시도', NO_RESPONSE: '응답 없음', EXPIRED: '만료' }[kind]);
  });
}

test('다시 호출은 응답 없음·만료에서만 쓸 수 있다', () => {
  for (const kind of Object.values(CHIP)) {
    const status = { ACCEPTED: 'ACCEPTED', RECEIVED: 'BOARD_RECEIVED', DISPLAY_ATTEMPTED: 'DISPLAY_ATTEMPTED', EXPIRED: 'EXPIRED', NO_RESPONSE: 'ACCEPTED', SCHEDULED: 'SCHEDULED', CANCELED: 'CANCELED' }[kind];
    const age = kind === CHIP.NO_RESPONSE ? 30 : 1;
    const r = deriveTeacherStatus({ status, createdAt: created, expiresAt: expires }, null, iso(T0 + age * 1000), cfg);
    assert.equal(r.kind, kind);
    assert.equal(r.canRecall, kind === CHIP.NO_RESPONSE || kind === CHIP.EXPIRED, kind);
  }
});

test('NO_RESPONSE_SEC를 바꾸면 경계도 따라간다 (설정에서 읽는다)', () => {
  const call = { status: 'ACCEPTED', createdAt: created, expiresAt: expires };
  assert.equal(deriveTeacherStatus(call, null, iso(T0 + 5000), { NO_RESPONSE_SEC: 5 }).kind, CHIP.ACCEPTED);
  assert.equal(deriveTeacherStatus(call, null, iso(T0 + 5001), { NO_RESPONSE_SEC: 5 }).kind, CHIP.NO_RESPONSE);
  assert.equal(deriveTeacherStatus(call, null, iso(T0 + 21_000), { NO_RESPONSE_SEC: 60 }).kind, CHIP.ACCEPTED);
});

test('표시 시도 칩은 "보드에 띄웠습니다(학생이 봤는지는 알 수 없음)"를 함께 싣는다', () => {
  const r = deriveTeacherStatus({ status: 'DISPLAY_ATTEMPTED', createdAt: created, expiresAt: expires }, null, created, cfg);
  assert.equal(r.label, '표시 시도');
  assert.equal(r.note, '보드에 띄웠습니다(학생이 봤는지는 알 수 없음)');
  assert.equal(r.note, DISPLAY_ATTEMPTED_NOTE);
});

test('보드 마지막 신호는 칩을 바꾸지 않고 경과 초만 알려 준다', () => {
  const call = { status: 'ACCEPTED', createdAt: created, expiresAt: expires };
  const now = iso(T0 + 30_000);
  const without = deriveTeacherStatus(call, null, now, cfg);
  for (const seen of [iso(T0 + 29_000), iso(T0 - 3600_000), '', 'garbage', undefined]) {
    const r = deriveTeacherStatus(call, seen, now, cfg);
    assert.equal(r.kind, without.kind, String(seen));
    assert.equal(r.label, without.label);
  }
  assert.equal(deriveTeacherStatus(call, iso(T0 + 29_000), now, cfg).boardSeenAgoSec, 1);
  assert.equal(deriveTeacherStatus(call, iso(T0 + 31_000), now, cfg).boardSeenAgoSec, 0, '미래 신호는 0으로');
  assert.equal(without.boardSeenAgoSec, null);
  assert.equal(deriveTeacherStatus(call, 'garbage', now, cfg).boardSeenAgoSec, null);
});

test('serverFinal: 표시 시도와 서버가 알려 준 만료만 참(상태 조회를 멈춰도 된다). 시계로 어림한 만료는 거짓', () => {
  const at = (status, ageSec) => deriveTeacherStatus({ status, createdAt: created, expiresAt: expires }, null, iso(T0 + ageSec * 1000), cfg);
  assert.equal(at('DISPLAY_ATTEMPTED', 5).serverFinal, true);
  assert.equal(at('EXPIRED', 5).serverFinal, true);
  assert.equal(at('ACCEPTED', 5).serverFinal, false);
  assert.equal(at('BOARD_RECEIVED', 700).kind, CHIP.EXPIRED);
  assert.equal(at('BOARD_RECEIVED', 700).serverFinal, false);
});

// [이름, call, now]
for (const [name, call, now] of [
  ['시각이 깨진 now: 응답 없음·만료로 올리지 않는다', { status: 'ACCEPTED', createdAt: created, expiresAt: expires }, 'garbage'],
  ['createdAt이 깨짐', { status: 'ACCEPTED', createdAt: 'x', expiresAt: expires }, iso(T0 + 100_000)],
  ['expiresAt이 깨짐', { status: 'ACCEPTED', createdAt: created, expiresAt: '' }, iso(T0 + 100_000)],
  ['now가 비었음', { status: 'ACCEPTED', createdAt: created, expiresAt: expires }, undefined],
]) {
  test(`입력이 깨져도 더 많이 보여 주지 않는다: ${name}`, () => {
    const r = deriveTeacherStatus(call, null, now, cfg);
    assert.ok([CHIP.ACCEPTED, CHIP.NO_RESPONSE].includes(r.kind) || (name.startsWith('createdAt') && r.kind === CHIP.EXPIRED), r.kind);
    assert.notEqual(r.kind, CHIP.RECEIVED);
    assert.notEqual(r.kind, CHIP.DISPLAY_ATTEMPTED);
  });
}

test('call 자체가 없거나 객체가 아니어도 접수로 본다(던지지 않는다)', () => {
  for (const call of [undefined, null, 5, 'x', []]) assert.equal(deriveTeacherStatus(call, null, created, cfg).kind, CHIP.ACCEPTED);
});

test('거짓 도달 금지: 어떤 입력에서도 "표시 시도"는 서버가 DISPLAY_ATTEMPTED라고 한 때뿐이고, 그보다 많은 말은 하지 않는다', () => {
  const statuses = ['ACCEPTED', 'BOARD_RECEIVED', 'DISPLAY_ATTEMPTED', 'EXPIRED', 'DELIVERED', 'SEEN', '', null, undefined, 5];
  const ages = [-10, 0, 1, 19.999, 20, 20.001, 300, 599.999, 600, 600.001, 5000];
  const seens = [null, created, iso(T0 + 1000), 'garbage'];
  const allowedLabels = new Set(['접수', '보드 수신', '표시 시도', '응답 없음', '만료']);
  const forbidden = ['전달', '도달', '열람', '확인했', '읽었', '읽음', '수신 완료', '봤습니다', '확인됨', '성공'];
  let count = 0;
  for (const status of statuses) for (const age of ages) for (const seen of seens) {
    const r = deriveTeacherStatus({ status, createdAt: created, expiresAt: expires }, seen, iso(T0 + age * 1000), cfg);
    count++;
    assert.ok(allowedLabels.has(r.label), r.label);
    assert.equal(r.kind === CHIP.DISPLAY_ATTEMPTED, status === 'DISPLAY_ATTEMPTED');
    assert.equal(r.label === '표시 시도', status === 'DISPLAY_ATTEMPTED');
    assert.equal(r.note.includes('띄웠'), status === 'DISPLAY_ATTEMPTED', '띄웠다고 말하는 것은 표시 시도뿐');
    for (const w of forbidden) assert.ok(!r.label.includes(w) && !r.note.includes(w), `${r.kind}에 '${w}'`);
    if (r.kind === CHIP.RECEIVED) assert.equal(status, 'BOARD_RECEIVED');
  }
  assert.equal(count, statuses.length * ages.length * seens.length);
});

test('표시 시도 칩의 문구: 학생이 봤다는 단정이 없고 "알 수 없음"을 명시한다', () => {
  assert.match(DISPLAY_ATTEMPTED_NOTE, /알 수 없음/);
  assert.ok(!/봤습니다|확인했습니다|읽었습니다|전달/.test(DISPLAY_ATTEMPTED_NOTE));
});

// ---------- 서버 시계 ----------
test('deviceToServerNow: 기기 시계에 서버와의 차이를 더한다', () => {
  assert.equal(deviceToServerNow(T0, 5000), iso(T0 + 5000));
  assert.equal(deviceToServerNow(T0, -5000), iso(T0 - 5000));
  assert.equal(deviceToServerNow(T0, undefined), iso(T0));
  assert.equal(deviceToServerNow(NaN, 0), '');
});

// ---------- 호출 요청 ----------
const LIMITS = { MESSAGE_MAX_LEN: CONFIG.MESSAGE_MAX_LEN, PLACE_MAX_LEN: CONFIG.PLACE_MAX_LEN };
const base = { sender: ' 가명 교사 ', grade: 1, class: 2, type: 'STUDENT', student: { number: 12, name: '이름은보내지않는다' }, message: ' 도서관 오세요 ', place: ' 도서관  앞 ' };

test('요청 만들기: 필드가 정확히 sendCall 명세와 같고, 이름은 보내지 않는다', () => {
  const r = buildSendRequest(base, LIMITS);
  assert.deepEqual(r, { ok: true, req: { sender: '가명 교사', grade: 1, class: 2, type: 'STUDENT', number: 12, message: '도서관 오세요', place: '도서관 앞' } });
  assert.ok(!('name' in r.req));
});

test('요청 만들기: 반 전체는 번호 없이, 메시지·장소는 비어도 된다', () => {
  assert.deepEqual(buildSendRequest({ ...base, type: 'CLASS', student: null, message: '', place: undefined }, LIMITS), {
    ok: true, req: { sender: '가명 교사', grade: 1, class: 2, type: 'CLASS', message: '', place: '' },
  });
});

// [이름, 입력 변경, 기대 오류]
for (const [name, change, error] of [
  ['학급 없음', { grade: null }, 'no_class'],
  ['학생 없음', { student: null }, 'no_student'],
  ['학생 번호가 숫자 아님', { student: { number: '3' } }, 'no_student'],
  ['종류가 이상함', { type: 'ALL' }, 'bad_type'],
  ['메시지 41자', { message: '가'.repeat(41) }, 'message_too_long'],
  ['장소 21자', { place: '가'.repeat(21) }, 'place_too_long'],
  ['메시지 이모지 41개', { message: '😀'.repeat(41) }, 'message_too_long'],
]) {
  test(`요청 만들기 거부: ${name}`, () => assert.deepEqual(buildSendRequest({ ...base, ...change }, LIMITS), { ok: false, error }));
}

test('요청 만들기: 길이 경계(메시지 40자·장소 20자 정각, 이모지는 한 글자)는 통과한다', () => {
  assert.equal(buildSendRequest({ ...base, message: '가'.repeat(40), place: '가'.repeat(20) }, LIMITS).ok, true);
  assert.equal(buildSendRequest({ ...base, message: '😀'.repeat(40) }, LIMITS).ok, true);
  assert.equal(buildSendRequest({ ...base, message: ' ' + '가'.repeat(40) + ' ' }, LIMITS).ok, true, '앞뒤 공백은 세지 않는다');
});

test('반 전체 호출은 학생을 고르지 않아도 만들 수 있다(고른 학생은 보내지 않는다)', () => {
  const r = buildSendRequest({ ...base, type: 'CLASS' }, LIMITS);
  assert.equal(r.ok, true);
  assert.ok(!('number' in r.req));
});

// ---------- 오류 안내 ----------
test('서버 오류 코드마다 한국어 안내가 있고, 모르는 코드나 문구는 내보내지 않는다', () => {
  const codes = ['bad_request', 'bad_sender', 'bad_class', 'bad_type', 'bad_student', 'too_long', 'rate_limited', 'not_ready', 'busy', 'server_error'];
  const seen = new Set();
  for (const error of codes) {
    const t = describeSendError({ ok: false, error }, LIMITS);
    assert.match(t, /[가-힣]/, error);
    assert.ok(!t.includes(error), `${error}: 코드를 그대로 보여 주지 않는다`);
    assert.ok(!seen.has(t), `${error}: 코드마다 다른 안내`);
    seen.add(t);
  }
  assert.match(describeSendError({ ok: false, error: 'too_long' }, LIMITS), /40자.*20자/);
  assert.match(describeSendError({ ok: false, error: 'busy' }, LIMITS), /보내지지 않았습니다/);
  assert.match(describeSendError({ ok: false, error: 'server_error' }, LIMITS), /최근 호출을 확인/);
  const unknown = describeSendError({ ok: false, error: 'Exception at line 3' }, LIMITS);
  assert.ok(!unknown.includes('Exception'));
  assert.match(describeSendError(undefined, LIMITS), /알 수 없는 응답/);
  assert.match(describeSendError({ ok: false, error: 'bad_response' }, LIMITS), /최근 호출을 확인/);
});

test('서버에 닿지 않았을 때는 보냈는지 알 수 없다고 알리고 자동 재전송을 권하지 않는다', () => {
  assert.match(SEND_NETWORK_TEXT, /알 수 없습니다/);
  assert.match(SEND_NETWORK_TEXT, /최근 호출을 확인/);
});

test('로컬 검사 오류 안내', () => {
  for (const e of ['no_class', 'no_student', 'message_too_long', 'place_too_long', 'bad_type', 'x']) assert.match(describeLocalSendError(e, LIMITS), /[가-힣]/);
  assert.match(describeLocalSendError('message_too_long', LIMITS), /40자/);
  assert.match(describeLocalSendError('place_too_long', LIMITS), /20자/);
});

test('sendCall 응답 검사: 올바른 응답만 카드가 된다', () => {
  const good = { ok: true, call: { id: hexId(1), seq: 4, status: 'ACCEPTED', createdAt: created, expiresAt: expires } };
  assert.deepEqual(parseSendResult(good), { ok: true, call: { id: hexId(1), createdAt: created, expiresAt: expires, status: 'ACCEPTED' } });
  assert.equal(parseSendResult({ ok: true, call: { ...good.call, status: 'SCHEDULED' } }).call.status, 'SCHEDULED');
  assert.equal(parseSendResult({ ok: true, call: { ...good.call, status: 'DISPLAY_ATTEMPTED' } }).call.status, 'ACCEPTED', '모르는 상태는 접수로');
  for (const bad of [undefined, null, { ok: false, error: 'busy' }, { ok: true }, { ok: true, call: { id: 'short', createdAt: created, expiresAt: expires } },
    { ok: true, call: { id: hexId(1), createdAt: 'x', expiresAt: expires } }, { ok: true, call: { id: hexId(1), createdAt: created } }, { ok: true, call: { id: hexId(1).toUpperCase(), createdAt: created, expiresAt: expires } }]) {
    assert.equal(parseSendResult(bad).ok, false, JSON.stringify(bad));
  }
  assert.deepEqual(parseSendResult({ ok: false, error: 'busy' }).result, { ok: false, error: 'busy' });
  assert.equal(parseSendResult({ ok: true }).result.error, 'bad_response');
});

// ---------- 카드 ----------
const student = { type: 'STUDENT', grade: 1, class: 2, number: 12, name: '가명열둘' };
const sent = (n, at = T0) => makeCard(student, { id: hexId(n), createdAt: iso(at), expiresAt: iso(at + 600_000) }, at + 400);

test('카드 만들기: 접수 상태로 시작하고 서버 시계와의 차이를 어림한다', () => {
  const card = makeCard(student, { id: hexId(1), createdAt: created, expiresAt: expires }, T0 - 2000);
  assert.deepEqual(card, {
    id: hexId(1), type: 'STUDENT', grade: 1, class: 2, number: 12, name: '가명열둘', createdAt: created, expiresAt: expires,
    offsetMs: 2000, status: 'ACCEPTED', receivedAt: '', displayedAt: '', displayState: '', boardSeen: null, serverFinal: false, misses: 0,
  });
  const cls = makeCard({ type: 'CLASS', grade: 3, class: 1, number: 7, name: '들어가면안됨' }, { id: hexId(2), createdAt: created, expiresAt: expires }, T0);
  assert.equal(cls.number, null);
  assert.equal(cls.name, '');
  assert.equal(cls.offsetMs, 0);
});

test('카드에는 메시지·장소·보낸사람이 들어가지 않는다', () => {
  const card = makeCard({ ...student, message: '비밀', place: '비밀장소', sender: '비밀교사' }, { id: hexId(1), createdAt: created, expiresAt: expires }, T0);
  const text = serializeCards([card]);
  for (const w of ['비밀', 'message', 'place', 'sender']) assert.ok(!text.includes(w), w);
});

test('카드 모으기: 최근 것이 앞, 같은 ID는 하나, 최대 MAX_CARDS개', () => {
  let cards = [];
  for (let i = 1; i <= MAX_CARDS + 5; i++) cards = addCard(cards, sent(i));
  assert.equal(cards.length, MAX_CARDS);
  assert.equal(cards[0].id, hexId(MAX_CARDS + 5));
  assert.equal(cards.at(-1).id, hexId(6));
  cards = addCard(cards, sent(10));
  assert.equal(cards.filter((c) => c.id === hexId(10)).length, 1);
  assert.equal(cards[0].id, hexId(10));
  assert.equal(cards.length, MAX_CARDS);
});

test('물어볼 ID: 확정된 카드·서버가 모른다고 한 카드는 빼고, 50개를 넘기지 않는다', () => {
  let cards = [];
  for (let i = 1; i <= 4; i++) cards = addCard(cards, sent(i));
  assert.deepEqual(pickPollIds(cards), [hexId(4), hexId(3), hexId(2), hexId(1)]);
  cards = cards.map((c) => (c.id === hexId(3) ? { ...c, serverFinal: true, status: 'DISPLAY_ATTEMPTED' } : c.id === hexId(2) ? { ...c, misses: MAX_MISSES } : c));
  assert.deepEqual(pickPollIds(cards), [hexId(4), hexId(1)]);
  assert.deepEqual(pickPollIds([]), []);
  const many = Array.from({ length: 80 }, (_, i) => ({ ...sent(i + 1) }));
  assert.equal(pickPollIds(many).length, 50);
  assert.equal(pickPollIds(many)[0], hexId(1), '앞(최근)부터 50개');
  assert.equal(pickPollIds(many, 3).length, 3);
});

test('상태 반영: 접수 → 보드 수신 → 표시 시도, 보드 마지막 신호도 받는다', () => {
  let cards = [sent(1)];
  const ask = (res) => { cards = applyStatuses(cards, res, pickPollIds(cards)); };
  ask({ ok: true, calls: [{ id: hexId(1), status: 'BOARD_RECEIVED', receivedAt: created, displayedAt: '', displayState: '' }], boards: { '1-2': created } });
  assert.equal(cards[0].status, 'BOARD_RECEIVED');
  assert.equal(cards[0].boardSeen, created);
  assert.equal(cards[0].serverFinal, false);
  ask({ ok: true, calls: [{ id: hexId(1), status: 'DISPLAY_ATTEMPTED' }], boards: { '1-2': null } });
  assert.equal(cards[0].status, 'DISPLAY_ATTEMPTED');
  assert.equal(cards[0].boardSeen, null);
  assert.equal(cards[0].serverFinal, true);
  assert.deepEqual(pickPollIds(cards), []);
});

test('상태 반영: 뒤로 가지 않는다 (표시 시도는 만료로, 수신은 접수로 바뀌지 않는다)', () => {
  const at = (status) => ({ ...sent(1), status, serverFinal: status === 'DISPLAY_ATTEMPTED' || status === 'EXPIRED' });
  const after = (card, got) => applyStatuses([card], { calls: [{ id: hexId(1), status: got }], boards: {} }, [hexId(1)])[0].status;
  assert.equal(after(at('DISPLAY_ATTEMPTED'), 'EXPIRED'), 'DISPLAY_ATTEMPTED');
  assert.equal(after(at('DISPLAY_ATTEMPTED'), 'ACCEPTED'), 'DISPLAY_ATTEMPTED');
  assert.equal(after(at('BOARD_RECEIVED'), 'ACCEPTED'), 'BOARD_RECEIVED');
  assert.equal(after(at('BOARD_RECEIVED'), 'EXPIRED'), 'EXPIRED');
  assert.equal(after(at('ACCEPTED'), 'EXPIRED'), 'EXPIRED');
  assert.equal(after(at('ACCEPTED'), 'DELIVERED'), 'ACCEPTED', '모르는 상태는 무시');
  assert.equal(after(at('ACCEPTED'), undefined), 'ACCEPTED');
  assert.equal(after(at('EXPIRED'), 'EXPIRED'), 'EXPIRED');
});

test('상태 반영: 서버가 모르는 호출은 misses를 올리고 연달아 MAX_MISSES번이면 더 묻지 않는다. 한 번 찾으면 0으로', () => {
  let cards = [sent(1), sent(2)];
  const ids = [hexId(1), hexId(2)];
  for (let i = 1; i < MAX_MISSES; i++) {
    cards = applyStatuses(cards, { calls: [], boards: {} }, pickPollIds(cards));
    assert.deepEqual(cards.map((c) => c.misses), [i, i]);
  }
  // 1번 카드만 찾는다: 1번은 0으로, 2번은 MAX_MISSES가 되어 더 묻지 않는다
  cards = applyStatuses(cards, { calls: [{ id: hexId(1), status: 'ACCEPTED' }], boards: {} }, ids);
  assert.deepEqual(cards.map((c) => c.misses), [0, MAX_MISSES]);
  assert.deepEqual(pickPollIds(cards), [hexId(1)]);
});

test('상태 반영: 물어보지 않은 카드는 건드리지 않고, 응답이 깨져도 던지지 않는다', () => {
  const cards = [sent(1), sent(2)];
  const out = applyStatuses(cards, { calls: [{ id: hexId(2), status: 'DISPLAY_ATTEMPTED' }], boards: {} }, [hexId(1)]);
  assert.equal(out[1].status, 'ACCEPTED');
  assert.equal(out[0].misses, 1);
  for (const bad of [undefined, null, {}, { calls: 'x', boards: 5 }, { calls: [null, { id: 5 }] }]) {
    assert.doesNotThrow(() => applyStatuses(cards, bad, [hexId(1)]));
  }
});

test('카드 보기: 제목(번호 이름 / 반 전체), 시각, 칩. 서버 시계 차이를 쓴다', () => {
  const card = { ...sent(1), offsetMs: 0 };
  const v = cardView(card, T0 + 5000, CONFIG);
  assert.equal(v.title, '1학년 2반 12번 가명열둘');
  assert.equal(v.time, formatClock(T0));
  assert.match(v.time, /^\d\d:\d\d:\d\d$/);
  assert.equal(v.chip.kind, CHIP.ACCEPTED);
  assert.equal(cardView({ ...card, type: 'CLASS', number: null, name: '' }, T0, CONFIG).title, '1학년 2반 전체');
  // 기기 시계가 서버보다 30초 느리면(offset +30초) 기기 시각 T0는 서버 시각 T0+30초: 한도(20초)를 넘었다
  assert.equal(cardView({ ...card, offsetMs: 30_000 }, T0, CONFIG).chip.kind, CHIP.NO_RESPONSE);
  // 기기 시계가 서버보다 30초 빠르면(offset -30초) 기기 시각 T0+40초는 서버 시각 T0+10초: 아직 접수
  assert.equal(cardView({ ...card, offsetMs: -30_000 }, T0 + 40_000, CONFIG).chip.kind, CHIP.ACCEPTED);
  // 서버 시계 기준 만료 정각은 아직 만료가 아니다
  assert.equal(cardView({ ...card, offsetMs: -1000 }, T0 + 601_000, CONFIG).chip.kind, CHIP.NO_RESPONSE);
  assert.equal(cardView({ ...card, offsetMs: -1000 }, T0 + 601_001, CONFIG).chip.kind, CHIP.EXPIRED);
});

test('formatClock: 읽을 수 없으면 빈 글자', () => {
  assert.equal(formatClock(NaN), '');
  assert.equal(formatClock(undefined), '');
});

// ---------- 세션 저장 ----------
test('카드 저장·복원: 같은 값으로 돌아온다. 최대 MAX_CARDS개', () => {
  const cards = [{ ...sent(1), status: 'BOARD_RECEIVED', boardSeen: created }, { ...makeCard({ type: 'CLASS', grade: 3, class: 1 }, { id: hexId(2), createdAt: created, expiresAt: expires }, T0) }];
  assert.deepEqual(parseCards(serializeCards(cards)), cards);
  const many = Array.from({ length: MAX_CARDS + 10 }, (_, i) => sent(i + 1));
  assert.equal(parseCards(serializeCards(many)).length, MAX_CARDS);
});

test('카드 복원: 깨진 저장값은 빈 목록, 올바르지 않은 카드만 버린다, 알 수 없는 상태는 접수로', () => {
  const good = JSON.parse(serializeCards([sent(1)])).cards[0];
  for (const text of [undefined, null, '', '{깨짐', '[]', '5', JSON.stringify({ v: 2, cards: [good] }), JSON.stringify({ v: 1, cards: 'x' })]) assert.deepEqual(parseCards(text), [], String(text));
  const mixed = JSON.stringify({ v: 1, cards: [good, null, { ...good, id: 'bad' }, { ...good, id: hexId(9), grade: 0 }, { ...good, id: hexId(8), type: 'ALL' },
    { ...good, id: hexId(7), createdAt: 'x' }, { ...good, id: hexId(6), number: null }, good, { ...good, id: hexId(5), status: 'SEEN_BY_STUDENT', serverFinal: false }] });
  const out = parseCards(mixed);
  assert.deepEqual(out.map((c) => c.id), [hexId(1), hexId(5)]);
  assert.equal(out[1].status, 'ACCEPTED');
});

test('카드 복원: 저장값의 serverFinal을 믿지 않고 상태에서 다시 정한다', () => {
  const good = JSON.parse(serializeCards([sent(1)])).cards[0];
  const [a] = parseCards(JSON.stringify({ v: 1, cards: [{ ...good, status: 'ACCEPTED', serverFinal: true }] }));
  assert.equal(a.serverFinal, false);
  const [b] = parseCards(JSON.stringify({ v: 1, cards: [{ ...good, status: 'DISPLAY_ATTEMPTED', serverFinal: false }] }));
  assert.equal(b.serverFinal, true);
});

// ---------- 단계별 시각 (#20) ----------
const later = (sec) => iso(T0 + sec * 1000);
const answer = (n, status, extra = {}) => ({ calls: [{ id: hexId(n), status, receivedAt: '', displayedAt: '', displayState: '', ...extra }], boards: {} });

// [이름, 서버가 준 항목, 기대 { status, receivedAt, displayedAt, displayState }]
const STAGE_TABLE = [
  ['접수: 시각이 없다', { status: 'ACCEPTED' }, { status: 'ACCEPTED', receivedAt: '', displayedAt: '', displayState: '' }],
  ['접수인데 수신 시각이 와 있어도 두지 않는다(낮은 상태에 높은 단계의 값을 두지 않는다)', { status: 'ACCEPTED', receivedAt: later(2) }, { status: 'ACCEPTED', receivedAt: '', displayedAt: '', displayState: '' }],
  ['보드 수신: 수신 시각', { status: 'BOARD_RECEIVED', receivedAt: later(2) }, { status: 'BOARD_RECEIVED', receivedAt: later(2), displayedAt: '', displayState: '' }],
  ['보드 수신인데 표시 시각이 와 있어도 두지 않는다', { status: 'BOARD_RECEIVED', receivedAt: later(2), displayedAt: later(3), displayState: 'UNKNOWN' }, { status: 'BOARD_RECEIVED', receivedAt: later(2), displayedAt: '', displayState: '' }],
  ['표시 시도: 수신·표시 시각과 표시 상태', { status: 'DISPLAY_ATTEMPTED', receivedAt: later(2), displayedAt: later(3), displayState: 'UNKNOWN' }, { status: 'DISPLAY_ATTEMPTED', receivedAt: later(2), displayedAt: later(3), displayState: 'UNKNOWN' }],
  ['표시 시도: 알 수 없는 표시 상태는 버린다', { status: 'DISPLAY_ATTEMPTED', receivedAt: later(2), displayedAt: later(3), displayState: 'SEEN' }, { status: 'DISPLAY_ATTEMPTED', receivedAt: later(2), displayedAt: later(3), displayState: '' }],
  ['표시 시도: 읽을 수 없는 시각은 버린다', { status: 'DISPLAY_ATTEMPTED', receivedAt: 'x', displayedAt: 5, displayState: 'ANDROID' }, { status: 'DISPLAY_ATTEMPTED', receivedAt: '', displayedAt: '', displayState: 'ANDROID' }],
  ['만료: 받은 뒤 만료됐으면 수신 시각은 남고 표시 시각은 없다', { status: 'EXPIRED', receivedAt: later(2) }, { status: 'EXPIRED', receivedAt: later(2), displayedAt: '', displayState: '' }],
  ['만료: 받지 못하고 만료', { status: 'EXPIRED' }, { status: 'EXPIRED', receivedAt: '', displayedAt: '', displayState: '' }],
];
for (const [name, got, want] of STAGE_TABLE) {
  test(`단계별 시각 반영: ${name}`, () => {
    const [card] = applyStatuses([sent(1)], answer(1, got.status, got), [hexId(1)]);
    assert.deepEqual({ status: card.status, receivedAt: card.receivedAt, displayedAt: card.displayedAt, displayState: card.displayState }, want);
  });
}

test('단계별 시각 반영: 이미 받은 시각은 빈 값으로 지워지지 않는다', () => {
  let cards = applyStatuses([sent(1)], answer(1, 'BOARD_RECEIVED', { receivedAt: later(2) }), [hexId(1)]);
  cards = applyStatuses(cards, answer(1, 'BOARD_RECEIVED', { receivedAt: '' }), [hexId(1)]);
  assert.equal(cards[0].receivedAt, later(2));
  cards = applyStatuses(cards, answer(1, 'DISPLAY_ATTEMPTED', { receivedAt: later(2), displayedAt: later(3), displayState: 'UNKNOWN' }), [hexId(1)]);
  assert.equal(cards[0].displayedAt, later(3));
});

test('카드에 둔 단계 값은 저장·복원해도 그대로이고, 메시지·장소·보낸사람은 여전히 없다', () => {
  const card = { ...sent(1), status: 'DISPLAY_ATTEMPTED', receivedAt: later(2), displayedAt: later(3), displayState: 'UNKNOWN', serverFinal: true };
  assert.deepEqual(parseCards(serializeCards([card])), [card]);
  const keys = Object.keys(JSON.parse(serializeCards([card])).cards[0]).sort();
  assert.deepEqual(keys, ['class', 'createdAt', 'displayState', 'displayedAt', 'expiresAt', 'grade', 'id', 'misses', 'name', 'number', 'offsetMs', 'receivedAt', 'serverFinal', 'status', 'boardSeen', 'type'].sort());
});

test('예전 저장 모양(단계 필드 없음)도 읽고 빈 글자로 채운다. 상태보다 높은 단계의 시각은 믿지 않는다', () => {
  const old = JSON.parse(serializeCards([sent(1)])).cards[0];
  delete old.receivedAt; delete old.displayedAt; delete old.displayState;
  const [a] = parseCards(JSON.stringify({ v: 1, cards: [old] }));
  assert.deepEqual([a.receivedAt, a.displayedAt, a.displayState], ['', '', '']);
  const [b] = parseCards(JSON.stringify({ v: 1, cards: [{ ...old, status: 'ACCEPTED', receivedAt: later(2), displayedAt: later(3), displayState: 'UNKNOWN' }] }));
  assert.deepEqual([b.receivedAt, b.displayedAt, b.displayState], ['', '', ''], '저장값이 접수 카드에 표시 시각을 붙여도 버린다');
  const [c] = parseCards(JSON.stringify({ v: 1, cards: [{ ...old, status: 'BOARD_RECEIVED', receivedAt: later(2), displayedAt: later(3), displayState: 'UNKNOWN' }] }));
  assert.deepEqual([c.receivedAt, c.displayedAt, c.displayState], [later(2), '', '']);
});

// ---------- 예약 호출 (2026-12-27) ----------
const AT = iso(T0 + 3_600_000); // 한 시간 뒤 예약
const scheduledCard = () => makeCard({ type: 'STUDENT', grade: 1, class: 2, number: 3, name: '별하율' }, { id: hexId(9), createdAt: AT, expiresAt: iso(T0 + 4_200_000), status: 'SCHEDULED' }, T0);

test('예약 카드: 칩은 예약, 보드에 닿았다는 말이 없고 다시 호출할 수 없다', () => {
  const card = scheduledCard();
  assert.equal(card.status, 'SCHEDULED');
  assert.equal(card.offsetMs, 0, '앞으로의 시각으로 시계 차이를 어림하지 않는다');
  for (const age of [0, 3600, 3700, 9999]) {
    const v = cardView(card, T0 + age * 1000, CONFIG);
    assert.equal(v.chip.kind, CHIP.SCHEDULED, '예약 시각이 지나도 서버가 옮겼다고 할 때까지 예약');
    assert.equal(v.chip.label, '예약');
    assert.equal(v.chip.canRecall, false);
    assert.equal(v.chip.serverFinal, false);
    assert.ok(!/띄웠|수신|전달|도달/.test(v.chip.note), v.chip.note);
  }
  assert.match(cardView(card, T0, CONFIG).timeText, /^\d\d:\d\d 예약$/);
});

test('예약 카드 상태 변화: 예약 → 접수(풀림) → 표시 시도, 취소는 확정, 거꾸로 가지 않는다', () => {
  let cards = [scheduledCard()];
  const ask = (status, extra = {}) => { cards = applyStatuses(cards, { calls: [{ id: hexId(9), status, ...extra }], boards: {} }, [hexId(9)]); return cards[0]; };
  assert.equal(ask('SCHEDULED').status, 'SCHEDULED');
  assert.equal(ask('ACCEPTED').status, 'ACCEPTED');
  assert.equal(ask('SCHEDULED').status, 'ACCEPTED', '뒤로 가지 않는다');
  assert.equal(cardView(cards[0], T0, CONFIG).timeText.endsWith('보냄'), true);
  const c2 = applyStatuses([scheduledCard()], { calls: [{ id: hexId(9), status: 'CANCELED', receivedAt: created }], boards: {} }, [hexId(9)])[0];
  assert.equal(c2.status, 'CANCELED');
  assert.equal(c2.serverFinal, true);
  assert.equal(c2.receivedAt, '', '취소 카드에 수신 시각을 두지 않는다');
  assert.equal(cardView(c2, T0, CONFIG).chip.label, '예약 취소');
  assert.equal(applyStatuses([c2], { calls: [{ id: hexId(9), status: 'DISPLAY_ATTEMPTED' }], boards: {} }, [hexId(9)])[0].status, 'CANCELED');
});

test('예약 카드: 예약 시각 전에는 상태를 묻지 않고, 그때까지 남은 시간을 알려 준다', () => {
  const card = scheduledCard();
  const normal = makeCard({ type: 'CLASS', grade: 1, class: 1 }, { id: hexId(1), createdAt: created, expiresAt: expires }, T0);
  assert.deepEqual(pickPollIds([card, normal], 50, T0), [hexId(1)]);
  assert.deepEqual(pickPollIds([card, normal], 50, T0 + 3_600_000), [hexId(9), hexId(1)], '예약 시각 정각부터 묻는다');
  assert.deepEqual(pickPollIds([card, normal]), [hexId(9), hexId(1)], '시각을 주지 않으면 예전처럼');
  assert.equal(nextScheduleDelayMs([card, normal], T0), 3_600_000);
  assert.equal(nextScheduleDelayMs([normal], T0), null);
  assert.equal(nextScheduleDelayMs([card], T0 + 3_600_000), null);
});

test('예약 카드는 저장했다가 읽어도 예약이다', () => {
  const back = parseCards(serializeCards([scheduledCard()]));
  assert.equal(back[0].status, 'SCHEDULED');
  assert.equal(back[0].serverFinal, false);
});

test('예약 오류 코드도 안내한다', () => {
  assert.match(describeSendError({ ok: false, error: 'past_time' }, LIMITS), /지난 시각/);
  assert.match(describeSendError({ ok: false, error: 'already_sent' }, LIMITS), /취소할 수 없/);
});

test('로컬 검사 오류: 예약 시각을 고르지 않음·지난 시각', () => {
  assert.match(describeLocalSendError('no_when', LIMITS), /시각/);
  assert.match(describeLocalSendError('past_time', LIMITS), /지난 시각/);
});
