// core/seat-layout.js 시험 (자리 반영, docs/design-seat-layout.md). 표 기반. 이름은 가명만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateLayout, validateSeatChange, seatKey, parseSeatKey, serializeLayout, parseStoredLayout, readSeatsField, savedLabel,
  layoutView, emptyLayout, defaultLayout, resizeLayout, placeNumber, removeNumber, dropMissing, sameLayout,
  parseSeatPrefs, serializeSeatPrefs, describeSeatError, SEAT_MAX, SEAT_MAX_STORED,
} from './seat-layout.js';

const L = (rows, cols, cells) => ({ rows, cols, cells });
const S = (...numbers) => numbers.map((n) => ({ number: n, name: `가명${n}` }));

// ---------- validateLayout ----------
test('validateLayout: 통과하는 자리표와 정리 결과 (표)', () => {
  const table = [
    ['1x1 빈 자리', L(1, 1, [0]), L(1, 1, [0])],
    ['null은 0으로', L(1, 3, [null, 2, 0]), L(1, 3, [0, 2, 0])],
    ['2x3', L(2, 3, [1, 2, 3, 4, 5, 6]), L(2, 3, [1, 2, 3, 4, 5, 6])],
    ['10x10 최대', L(10, 10, Array.from({ length: 100 }, (_, i) => i + 1)), L(10, 10, Array.from({ length: 100 }, (_, i) => i + 1))],
    ['세 자리 번호', L(1, 2, [999, 0]), L(1, 2, [999, 0])],
    ['다른 칸은 무시', { rows: 1, cols: 1, cells: [3], extra: 'x' }, L(1, 1, [3])],
  ];
  for (const [name, input, value] of table) assert.deepEqual(validateLayout(input), { ok: true, value }, name);
});

test('validateLayout: 거부하는 자리표 (표)', () => {
  const table = [
    ['null', null, 'bad_seats'],
    ['배열', [], 'bad_seats'],
    ['글자', 'x', 'bad_seats'],
    ['줄 0', L(0, 1, []), 'bad_seats'],
    ['줄 11', L(11, 1, new Array(11).fill(0)), 'bad_seats'],
    ['칸 11', L(1, 11, new Array(11).fill(0)), 'bad_seats'],
    ['줄 소수', L(1.5, 2, [0, 0, 0]), 'bad_seats'],
    ['줄 글자', L('2', 1, [0, 0]), 'bad_seats'],
    ['cells 없음', { rows: 1, cols: 1 }, 'bad_seats'],
    ['cells 길이 부족', L(2, 2, [1, 2, 3]), 'bad_seats'],
    ['cells 길이 넘침', L(1, 2, [1, 2, 3]), 'bad_seats'],
    ['음수 번호', L(1, 2, [-1, 0]), 'bad_seats'],
    ['소수 번호', L(1, 2, [1.5, 0]), 'bad_seats'],
    ['글자 번호', L(1, 2, ['1', 0]), 'bad_seats'],
    ['이름이 든 칸', L(1, 2, [{ number: 1, name: '가명' }, 0]), 'bad_seats'],
    ['1000번', L(1, 1, [1000]), 'bad_seats'],
    ['NaN', L(1, 1, [NaN]), 'bad_seats'],
    ['같은 번호 두 자리', L(1, 3, [4, 0, 4]), 'dup_seat'],
  ];
  for (const [name, input, error] of table) assert.deepEqual(validateLayout(input), { ok: false, error }, name);
});

test('validateSeatChange: 저장·지우기·이상한 요청 (표)', () => {
  const table = [
    ['저장', { seats: L(1, 2, [1, 0]) }, { ok: true, seats: L(1, 2, [1, 0]) }],
    ['지우기', { seats: null }, { ok: true, seats: null }],
    ['seats 없음', {}, { ok: false, error: 'bad_request' }],
    ['null', null, { ok: false, error: 'bad_request' }],
    ['배열', [], { ok: false, error: 'bad_request' }],
    ['글자', 'seats', { ok: false, error: 'bad_request' }],
    ['깨진 자리표', { seats: L(1, 2, [1]) }, { ok: false, error: 'bad_seats' }],
    ['겹친 번호', { seats: L(1, 2, [1, 1]) }, { ok: false, error: 'dup_seat' }],
  ];
  for (const [name, input, want] of table) assert.deepEqual(validateSeatChange(input), want, name);
});

// ---------- 저장 ----------
test('seatKey·parseSeatKey: 왕복과 다른 키 (표)', () => {
  assert.equal(seatKey(1, 4), 'SEAT_1_4');
  assert.deepEqual(parseSeatKey(seatKey(3, 12)), { grade: 3, class: 12 });
  for (const k of ['SEAT_0_1', 'SEAT_1_0', 'SEAT_1', 'SEAT_1_2_3', 'CLASS_LINK_1_2', 'SEAT_01_2', 'SEAT_1000_1', 'seat_1_2', null, 5]) {
    assert.equal(parseSeatKey(k), null, String(k));
  }
});

test('serializeLayout·parseStoredLayout: 왕복, 저장 시각', () => {
  const at = Date.parse('2026-03-02T01:00:00.000Z');
  const text = serializeLayout(L(2, 2, [1, 0, 3, 2]), at);
  assert.equal(JSON.parse(text).v, 1);
  assert.ok(!text.includes('가명'), '이름이 없다');
  assert.deepEqual(parseStoredLayout(text), { rows: 2, cols: 2, cells: [1, 0, 3, 2], savedAt: '2026-03-02T01:00:00.000Z' });
});

test('serializeLayout: 10x10에 세 자리 번호를 꽉 채워도 상한 안', () => {
  const full = L(SEAT_MAX, SEAT_MAX, Array.from({ length: 100 }, (_, i) => 900 + (i % 100)));
  const text = serializeLayout(full, 0);
  assert.ok(text !== null && text.length < SEAT_MAX_STORED);
});

test('parseStoredLayout: 없거나 깨진 값은 null (표)', () => {
  const table = [
    ['null', null],
    ['빈 글', ''],
    ['JSON 아님', '{'],
    ['버전 다름', JSON.stringify({ v: 2, r: 1, c: 1, s: [0] })],
    ['모양 깨짐', JSON.stringify({ v: 1, r: 2, c: 1, s: [0] })],
    ['겹친 번호', JSON.stringify({ v: 1, r: 1, c: 2, s: [1, 1] })],
    ['너무 김', 'x'.repeat(SEAT_MAX_STORED + 1)],
  ];
  for (const [name, raw] of table) assert.equal(parseStoredLayout(raw), null, name);
  assert.equal(parseStoredLayout(JSON.stringify({ v: 1, r: 1, c: 1, s: [0], at: 'x' })).savedAt, null, '이상한 시각은 null');
});

// ---------- 응답 읽기 ----------
test('readSeatsField: 옛 서버·없음·있음·깨짐 (표)', () => {
  const table = [
    ['옛 서버', { ok: true, students: [] }, { supported: false, layout: null }],
    ['응답 없음', null, { supported: false, layout: null }],
    ['자리표 없음', { ok: true, seats: null }, { supported: true, layout: null }],
    ['있음', { ok: true, seats: { rows: 1, cols: 2, cells: [2, 0], savedAt: '2026-03-02T01:00:00.000Z' } }, { supported: true, layout: { rows: 1, cols: 2, cells: [2, 0], savedAt: '2026-03-02T01:00:00.000Z' } }],
    ['시각 없음', { ok: true, seats: { rows: 1, cols: 1, cells: [0] } }, { supported: true, layout: { rows: 1, cols: 1, cells: [0], savedAt: null } }],
    ['깨짐', { ok: true, seats: { rows: 1, cols: 2, cells: [2] } }, { supported: true, layout: null }],
  ];
  for (const [name, input, want] of table) assert.deepEqual(readSeatsField(input), want, name);
});

test('savedLabel: 한국 시간 날짜 (표)', () => {
  assert.equal(savedLabel('2026-03-01T15:30:00.000Z'), '3월 2일 저장', 'UTC 15:30은 한국 다음 날');
  assert.equal(savedLabel('2026-12-27T01:00:00.000Z'), '12월 27일 저장');
  for (const bad of [null, '', 'x', 5]) assert.equal(savedLabel(bad), '');
});

// ---------- layoutView ----------
test('layoutView: 명단과 합치기 (표)', () => {
  const table = [
    ['모두 자리 있음', L(1, 3, [1, 2, 3]), S(1, 2, 3), [1, 2, 3], []],
    ['빈 자리', L(1, 3, [0, 2, 0]), S(2), [null, 2, null], []],
    ['자리 없는 학생은 번호순으로 모은다', L(1, 2, [3, 0]), S(5, 1, 3), [3, null], [1, 5]],
    ['명단에 없는 번호는 빈 자리', L(1, 3, [7, 1, 8]), S(1), [null, 1, null], []],
    ['빈 명단', L(1, 2, [1, 2]), [], [null, null], []],
    ['명단에 같은 번호가 두 번이면 처음 것', L(1, 1, [1]), [{ number: 1, name: '가명앞' }, { number: 1, name: '가명뒤' }], ['가명앞'], []],
  ];
  for (const [name, layout, students, seatNums, unplaced] of table) {
    const v = layoutView(layout, students, false);
    assert.equal(v.front, 'top', name);
    assert.deepEqual(v.seats.map((s, i) => (s.student === null ? null : typeof seatNums[i] === 'string' ? s.student.name : s.student.number)), seatNums, name);
    assert.deepEqual(v.seats.map((s) => s.index), layout.cells.map((_, i) => i), name);
    assert.deepEqual(v.unplaced.map((s) => s.number), unplaced, name);
  }
});

test('layoutView: 뒤집기는 180도 (그리는 순서만 바뀌고 index는 저장 자리)', () => {
  const layout = L(2, 3, [1, 2, 3, 4, 5, 6]);
  const v = layoutView(layout, S(1, 2, 3, 4, 5, 6), true);
  assert.equal(v.front, 'bottom');
  assert.deepEqual(v.seats.map((s) => s.student.number), [6, 5, 4, 3, 2, 1]);
  assert.deepEqual(v.seats.map((s) => s.index), [5, 4, 3, 2, 1, 0]);
  // 뒤집어 보아도 앞줄(0번 줄)은 교탁 쪽(그림 아래)에 있다
  assert.deepEqual(v.seats.slice(3).map((s) => s.student.number), [3, 2, 1]);
});

// ---------- 편집 동작 ----------
test('placeNumber: 놓기·옮기기·맞바꾸기 (표)', () => {
  const base = L(1, 4, [1, 2, 0, 0]);
  const table = [
    ['자리 없음 → 빈 자리', 5, 2, [1, 2, 5, 0]],
    ['자리 없음 → 찬 자리 (있던 학생은 자리 없음으로)', 5, 0, [5, 2, 0, 0]],
    ['빈 자리로 옮기기', 1, 3, [0, 2, 0, 1]],
    ['찬 자리와 맞바꾸기', 1, 1, [2, 1, 0, 0]],
    ['같은 자리', 1, 0, [1, 2, 0, 0]],
    ['범위 밖 index', 5, 4, [1, 2, 0, 0]],
    ['음수 index', 5, -1, [1, 2, 0, 0]],
    ['이상한 번호', 0, 2, [1, 2, 0, 0]],
  ];
  for (const [name, number, index, cells] of table) {
    const out = placeNumber(base, number, index);
    assert.deepEqual(out.cells, cells, name);
    assert.equal(out.rows, 1, name);
  }
  assert.deepEqual(base.cells, [1, 2, 0, 0], '원래 자리표는 바뀌지 않는다');
});

test('removeNumber·dropMissing', () => {
  assert.deepEqual(removeNumber(L(1, 3, [1, 2, 3]), 2).cells, [1, 0, 3]);
  const same = L(1, 1, [1]);
  assert.equal(removeNumber(same, 9), same);
  assert.deepEqual(dropMissing(L(1, 4, [1, 7, 0, 3]), S(1, 3)).cells, [1, 0, 0, 3]);
});

test('resizeLayout: 범위 안 자리는 그대로, 밖은 빠진다, 1~10으로 자른다 (표)', () => {
  const base = L(2, 3, [1, 2, 3, 4, 5, 6]);
  const table = [
    ['칸 줄이기', 2, 2, L(2, 2, [1, 2, 4, 5])],
    ['줄 줄이기', 1, 3, L(1, 3, [1, 2, 3])],
    ['늘리기', 3, 4, L(3, 4, [1, 2, 3, 0, 4, 5, 6, 0, 0, 0, 0, 0])],
    ['0은 1로', 0, 0, L(1, 1, [1])],
    ['11은 10으로', 11, 3, { rows: 10, cols: 3 }],
    ['글자 숫자', '2', '3', base],
  ];
  for (const [name, r, c, want] of table) {
    const out = resizeLayout(base, r, c);
    if (want.cells) assert.deepEqual(out, want, name);
    else assert.deepEqual([out.rows, out.cols, out.cells.length], [want.rows, want.cols, want.rows * want.cols], name);
  }
});

test('defaultLayout: 6칸 너비로 번호순 채우기 (표)', () => {
  const table = [
    ['빈 명단', [], 1, 1, [0]],
    ['3명', S(3, 1, 2), 1, 3, [1, 2, 3]],
    ['7명', S(1, 2, 3, 4, 5, 6, 7), 2, 6, [1, 2, 3, 4, 5, 6, 7, 0, 0, 0, 0, 0]],
    ['겹친 번호는 한 번', [...S(1, 2), ...S(2)], 1, 2, [1, 2]],
  ];
  for (const [name, students, rows, cols, cells] of table) assert.deepEqual(defaultLayout(students), L(rows, cols, cells), name);
  const big = defaultLayout(S(...Array.from({ length: 70 }, (_, i) => i + 1)));
  assert.deepEqual([big.rows, big.cols], [10, 6], '60명이 넘으면 10줄까지만 (남는 학생은 자리 없음)');
  assert.equal(validateLayout(big).ok, true);
  assert.deepEqual(emptyLayout(2, 2), L(2, 2, [0, 0, 0, 0]));
});

test('sameLayout', () => {
  assert.equal(sameLayout(L(1, 2, [1, 0]), L(1, 2, [1, 0])), true);
  assert.equal(sameLayout(L(1, 2, [1, 0]), L(1, 2, [0, 1])), false);
  assert.equal(sameLayout(L(1, 2, [1, 0]), L(2, 1, [1, 0])), false);
  assert.equal(sameLayout(null, null), true);
  assert.equal(sameLayout(null, L(1, 1, [0])), false);
});

// ---------- 보기 설정 ----------
test('parseSeatPrefs·serializeSeatPrefs: 기본값과 이상한 값 (표)', () => {
  const table = [
    [null, { view: 'seats', flip: false }],
    ['', { view: 'seats', flip: false }],
    ['{', { view: 'seats', flip: false }],
    ['"list"', { view: 'seats', flip: false }],
    ['{"view":"list","flip":true}', { view: 'list', flip: true }],
    ['{"view":"x","flip":"yes"}', { view: 'seats', flip: false }],
  ];
  for (const [raw, want] of table) assert.deepEqual(parseSeatPrefs(raw), want, String(raw));
  assert.equal(serializeSeatPrefs({ view: 'list', flip: true, name: '가명' }), '{"view":"list","flip":true}', '다른 값은 넣지 않는다');
  assert.deepEqual(parseSeatPrefs(serializeSeatPrefs({ view: 'seats', flip: true })), { view: 'seats', flip: true });
});

test('describeSeatError: 코드별 안내, 모르는 코드는 서버 문제', () => {
  assert.match(describeSeatError({ ok: false, error: 'busy' }), /다른 선생님/);
  assert.match(describeSeatError({ ok: false, error: 'too_big' }), /줄이나 칸/);
  assert.equal(describeSeatError({ ok: false, error: '???' }), describeSeatError({ ok: false, error: 'server_error' }));
  assert.equal(describeSeatError(null), describeSeatError({ ok: false, error: 'server_error' }));
});
