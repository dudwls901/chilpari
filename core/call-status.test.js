import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_STATUS_IDS, validateStatusIds, selectCallStatuses, buildBoards, classKey } from './call-status.js';

const hex = (n) => String(n).padStart(32, '0'); // 소문자 16진수 32자
const CREATED = '2026-12-10T09:00:00.000Z';
const EXPIRES = '2026-12-10T09:10:00.000Z';
const NOW = {
  before: '2026-12-10T09:09:59.999Z',
  at: '2026-12-10T09:10:00.000Z', // 정각은 아직 만료가 아니다
  after: '2026-12-10T09:10:00.001Z',
};

function rec(n, status, extra = {}) {
  return {
    seq: n, id: hex(n), createdAt: CREATED, expiresAt: EXPIRES, sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1,
    name: '별하율', message: '준비물', place: '과학실', status, receivedAt: '', displayedAt: '', displayState: '', ...extra,
  };
}

// [이름, 입력, 기대]
const validateTable = [
  ['빈 배열', [], { ok: true, ids: [] }],
  ['ID 한 개', [hex(1)], { ok: true, ids: [hex(1)] }],
  ['같은 ID는 한 번만', [hex(1), hex(2), hex(1)], { ok: true, ids: [hex(1), hex(2)] }],
  ['정확히 50개', Array.from({ length: 50 }, (_, i) => hex(i + 1)), { ok: true }],
  ['51개 → too_many', Array.from({ length: 51 }, (_, i) => hex(i + 1)), { ok: false, error: 'too_many' }],
  ['51개 이상이면 형식이 틀려도 too_many', Array.from({ length: 51 }, () => 'x'), { ok: false, error: 'too_many' }],
  ['배열이 아님(문자열)', hex(1), { ok: false, error: 'bad_request' }],
  ['undefined', undefined, { ok: false, error: 'bad_request' }],
  ['null', null, { ok: false, error: 'bad_request' }],
  ['객체', { 0: hex(1), length: 1 }, { ok: false, error: 'bad_request' }],
  ['글자가 아닌 원소', [123], { ok: false, error: 'bad_request' }],
  ['대문자 16진수', [hex(1).replace('0', 'A').replace(/0/g, 'A')], { ok: false, error: 'bad_request' }],
  ['31자', ['0'.repeat(31)], { ok: false, error: 'bad_request' }],
  ['33자', ['0'.repeat(33)], { ok: false, error: 'bad_request' }],
  ['하이픈 있는 UUID', ['00000000-0000-4000-8000-000000000001'], { ok: false, error: 'bad_request' }],
  ['하나만 틀려도 전체 거부', [hex(1), 'zz'], { ok: false, error: 'bad_request' }],
];
for (const [name, input, expected] of validateTable) {
  test(`validateStatusIds: ${name}`, () => {
    const r = validateStatusIds(input);
    for (const [k, v] of Object.entries(expected)) assert.deepEqual(r[k], v);
  });
}

test('MAX_STATUS_IDS는 50', () => assert.equal(MAX_STATUS_IDS, 50));

// [저장된 상태, 시각, 기대 상태]: 4-2 규칙 5·6
const expiryTable = [
  ['ACCEPTED', NOW.before, 'ACCEPTED'],
  ['ACCEPTED', NOW.at, 'ACCEPTED'], // 정각은 만료 아님
  ['ACCEPTED', NOW.after, 'EXPIRED'],
  ['BOARD_RECEIVED', NOW.before, 'BOARD_RECEIVED'],
  ['BOARD_RECEIVED', NOW.at, 'BOARD_RECEIVED'],
  ['BOARD_RECEIVED', NOW.after, 'EXPIRED'],
  ['DISPLAY_ATTEMPTED', NOW.at, 'DISPLAY_ATTEMPTED'],
  ['DISPLAY_ATTEMPTED', NOW.after, 'DISPLAY_ATTEMPTED'], // 띄운 사실은 사라지지 않는다
  ['EXPIRED', NOW.before, 'EXPIRED'],
  ['EXPIRED', NOW.after, 'EXPIRED'],
];
for (const [stored, now, expected] of expiryTable) {
  test(`상태 계산: 저장 ${stored}, ${now} → ${expected}`, () => {
    const r = selectCallStatuses([rec(1, stored)], [hex(1)], now);
    assert.equal(r.calls[0].status, expected);
  });
}

test('만료로 계산해도 시각·표시상태는 저장된 값 그대로', () => {
  const r = selectCallStatuses([rec(1, 'BOARD_RECEIVED', { receivedAt: '2026-12-10T09:00:04.000Z' })], [hex(1)], NOW.after);
  assert.deepEqual(r.calls[0], { id: hex(1), status: 'EXPIRED', receivedAt: '2026-12-10T09:00:04.000Z', displayedAt: '', displayState: '' });
});

test('응답 필드는 명세에 있는 다섯 개뿐 (이름·메시지·장소·보낸사람 없음)', () => {
  const r = selectCallStatuses([rec(1, 'DISPLAY_ATTEMPTED', { displayedAt: CREATED, displayState: 'ANDROID' })], [hex(1)], NOW.before);
  assert.deepEqual(Object.keys(r.calls[0]).sort(), ['displayState', 'displayedAt', 'id', 'receivedAt', 'status']);
  const text = JSON.stringify(r);
  for (const secret of ['별하율', '준비물', '과학실', '가명교사']) assert.ok(!text.includes(secret), secret);
});

test('없는 ID는 뺀다, 요청한 순서를 지킨다', () => {
  const records = [rec(1, 'ACCEPTED'), rec(2, 'ACCEPTED'), rec(3, 'ACCEPTED')];
  const r = selectCallStatuses(records, [hex(3), hex(99), hex(1)], NOW.before);
  assert.deepEqual(r.calls.map((c) => c.id), [hex(3), hex(1)]);
});

test('요청하지 않은 기록은 나오지 않는다', () => {
  const r = selectCallStatuses([rec(1, 'ACCEPTED'), rec(2, 'ACCEPTED')], [hex(2)], NOW.before);
  assert.deepEqual(r.calls.map((c) => c.id), [hex(2)]);
});

test('boardKeys: 찾은 호출의 반만, 중복 없이', () => {
  const records = [rec(1, 'ACCEPTED'), rec(2, 'ACCEPTED'), rec(3, 'ACCEPTED', { grade: 2, class: 3 }), rec(4, 'ACCEPTED', { grade: 3, class: 1 })];
  const r = selectCallStatuses(records, [hex(1), hex(2), hex(3), hex(99)], NOW.before);
  assert.deepEqual(r.boardKeys.sort(), ['1-1', '2-3']);
});

test('찾은 호출이 없으면 boardKeys도 비어 있다', () => {
  assert.deepEqual(selectCallStatuses([rec(1, 'ACCEPTED')], [hex(9)], NOW.before), { calls: [], boardKeys: [] });
});

test('classKey: 캐시 키의 학년-반 형식', () => assert.equal(classKey(2, 11), '2-11'));

// [이름, 입력, 기대]
for (const [name, keys, seen, expected] of [
  ['신호가 있으면 그 시각', ['1-1'], { '1-1': CREATED }, { '1-1': CREATED }],
  ['신호가 한 번도 없으면 null', ['1-1'], {}, { '1-1': null }],
  ['캐시 값이 null이면 null', ['1-1'], { '1-1': null }, { '1-1': null }],
  ['빈 글자는 null', ['1-1'], { '1-1': '' }, { '1-1': null }],
  ['필요한 반만 담는다', ['1-1'], { '1-1': CREATED, '2-2': CREATED }, { '1-1': CREATED }],
  ['키가 없으면 빈 객체', [], { '1-1': CREATED }, {}],
]) {
  test(`buildBoards: ${name}`, () => assert.deepEqual(buildBoards(keys, seen), expected));
}
