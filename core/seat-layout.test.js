// core/seat-layout.js 시험 (자리 반영, docs/design-seat-layout.md). 표 기반. 이름은 가명만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateLayout, validateSeatChange, seatKey, parseSeatKey, serializeLayout, parseStoredLayout, readSeatsField, savedLabel,
  layoutView, emptyLayout, defaultLayout, placeNumber, removeNumber, dropMissing, sameLayout,
  parseSeatPrefs, serializeSeatPrefs, describeSeatError, SEAT_MAX, SEAT_MAX_STORED, SEAT_NAME_MAX, GAP,
  utf8Length, snapshotName, snapshotNames, presetLayout, refillByNumber, toggleGap, editLine, resolveForEdit, seatCount, SEAT_PRESETS,
} from './seat-layout.js';

const L = (rows, cols, cells) => ({ rows, cols, cells });
const S = (...numbers) => numbers.map((n) => ({ number: n, name: `가명${n}` }));

// ---------- validateLayout ----------
test('validateLayout: 통과하는 자리표와 정리 결과 (표)', () => {
  const table = [
    ['1x1 빈 자리', L(1, 1, [0]), L(1, 1, [0])],
    ['null은 0으로', L(1, 3, [null, 2, 0]), L(1, 3, [0, 2, 0])],
    ['2x3', L(2, 3, [1, 2, 3, 4, 5, 6]), L(2, 3, [1, 2, 3, 4, 5, 6])],
    ['12x12 최대', L(12, 12, Array.from({ length: 144 }, (_, i) => i + 1)), L(12, 12, Array.from({ length: 144 }, (_, i) => i + 1))],
    ['빈 공간(-1)', L(1, 3, [1, GAP, 0]), L(1, 3, [1, GAP, 0])],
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
    ['줄 13', L(13, 1, new Array(13).fill(0)), 'bad_seats'],
    ['칸 13', L(1, 13, new Array(13).fill(0)), 'bad_seats'],
    ['줄 소수', L(1.5, 2, [0, 0, 0]), 'bad_seats'],
    ['줄 글자', L('2', 1, [0, 0]), 'bad_seats'],
    ['cells 없음', { rows: 1, cols: 1 }, 'bad_seats'],
    ['cells 길이 부족', L(2, 2, [1, 2, 3]), 'bad_seats'],
    ['cells 길이 넘침', L(1, 2, [1, 2, 3]), 'bad_seats'],
    ['-1이 아닌 음수', L(1, 2, [-2, 0]), 'bad_seats'],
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

test('serializeLayout·parseStoredLayout: 2판 왕복(번호 + 이름 사본), 저장 시각', () => {
  const at = Date.parse('2026-03-02T01:00:00.000Z');
  const names = ['가명1', '', '가명3', ''];
  const text = serializeLayout(L(2, 2, [1, 0, 3, GAP]), at, names);
  assert.equal(JSON.parse(text).v, 2);
  assert.deepEqual(parseStoredLayout(text), { rows: 2, cols: 2, cells: [1, 0, 3, GAP], names, savedAt: '2026-03-02T01:00:00.000Z' });
  // 이름이 없으면 모두 ''
  assert.deepEqual(parseStoredLayout(serializeLayout(L(1, 1, [1]), at)).names, ['']);
});

test('parseStoredLayout: 1판 값(번호만)도 읽는다, names는 null', () => {
  const v1 = JSON.stringify({ v: 1, r: 1, c: 2, s: [2, 0], at: '2026-03-02T01:00:00.000Z' });
  assert.deepEqual(parseStoredLayout(v1), { rows: 1, cols: 2, cells: [2, 0], names: null, savedAt: '2026-03-02T01:00:00.000Z' });
});

test('serializeLayout: 12x12에 세 자리 번호와 10글자 이름을 꽉 채워도 바이트 상한 안, 넘으면 null', () => {
  const full = L(SEAT_MAX, SEAT_MAX, Array.from({ length: 144 }, (_, i) => 800 + i));
  const names = full.cells.map(() => '가'.repeat(SEAT_NAME_MAX));
  const text = serializeLayout(full, 0, names);
  assert.ok(text !== null && utf8Length(text) < SEAT_MAX_STORED && utf8Length(text) < 9 * 1024);
  assert.equal(utf8Length('가a'), 4);
  assert.equal(utf8Length('😀'), 4);
});

test('snapshotName·snapshotNames: 앞 10글자, 공백 정리, 명단에 없는 번호는 빈 글', () => {
  assert.equal(snapshotName('  가명   하나 '), '가명 하나');
  assert.equal(snapshotName('가'.repeat(15)), '가'.repeat(10));
  assert.equal(snapshotName(null), '');
  assert.deepEqual(snapshotNames(L(1, 4, [1, 0, GAP, 9]), S(1, 2)), ['가명1', '', '', '']);
});

test('parseStoredLayout: 없거나 깨진 값은 null (표)', () => {
  const table = [
    ['null', null],
    ['빈 글', ''],
    ['JSON 아님', '{'],
    ['버전 다름', JSON.stringify({ v: 3, r: 1, c: 1, s: [0] })],
    ['모양 깨짐', JSON.stringify({ v: 1, r: 2, c: 1, s: [0] })],
    ['겹친 번호', JSON.stringify({ v: 1, r: 1, c: 2, s: [1, 1] })],
    ['1판에 빈 공간', JSON.stringify({ v: 1, r: 1, c: 2, s: [1, -1] })],
    ['2판 이름 길이 다름', JSON.stringify({ v: 2, r: 1, c: 2, s: [1, 0], n: [''] })],
    ['2판 이름 없음', JSON.stringify({ v: 2, r: 1, c: 1, s: [1] })],
    ['너무 김', 'x'.repeat(SEAT_MAX_STORED + 1)],
  ];
  for (const [name, raw] of table) assert.equal(parseStoredLayout(raw), null, name);
  assert.equal(parseStoredLayout(JSON.stringify({ v: 1, r: 1, c: 1, s: [0], at: 'x' })).savedAt, null, '이상한 시각은 null');
});

// ---------- 응답 읽기 ----------
test('readSeatsField: 옛 서버·없음·있음·깨짐·2판 서버 (표)', () => {
  const at = '2026-03-02T01:00:00.000Z';
  const table = [
    ['옛 서버', { ok: true, students: [] }, { supported: false, editable: false, layout: null }],
    ['응답 없음', null, { supported: false, editable: false, layout: null }],
    ['1판 서버 자리표 없음', { ok: true, seats: null }, { supported: true, editable: false, layout: null }],
    ['2판 서버 자리표 없음', { ok: true, seats: null, seatsVersion: 2 }, { supported: true, editable: true, layout: null }],
    ['1판 서버 있음', { ok: true, seats: { rows: 1, cols: 2, cells: [2, 0], savedAt: at } }, { supported: true, editable: false, layout: { rows: 1, cols: 2, cells: [2, 0], names: null, savedAt: at } }],
    ['2판 이름 사본', { ok: true, seatsVersion: 2, seats: { rows: 1, cols: 2, cells: [2, GAP], names: ['가명2', ''], savedAt: at } }, { supported: true, editable: true, layout: { rows: 1, cols: 2, cells: [2, GAP], names: ['가명2', ''], savedAt: at } }],
    ['이름 길이 다르면 이름 없이', { ok: true, seatsVersion: 2, seats: { rows: 1, cols: 1, cells: [0], names: [] } }, { supported: true, editable: true, layout: { rows: 1, cols: 1, cells: [0], names: null, savedAt: null } }],
    ['깨짐', { ok: true, seats: { rows: 1, cols: 2, cells: [2] } }, { supported: true, editable: false, layout: null }],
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

const G = GAP;
test('defaultLayout: 짝 3분단(자리 6 + 통로 2)에 번호순, 앞줄 왼쪽부터 (표)', () => {
  const table = [
    ['빈 명단', [], 1, [0, 0, G, 0, 0, G, 0, 0]],
    ['3명', S(3, 1, 2), 1, [1, 2, G, 3, 0, G, 0, 0]],
    ['7명', S(1, 2, 3, 4, 5, 6, 7), 2, [1, 2, G, 3, 4, G, 5, 6, 7, 0, G, 0, 0, G, 0, 0]],
    ['겹친 번호는 한 번', [...S(1, 2), ...S(2)], 1, [1, 2, G, 0, 0, G, 0, 0]],
  ];
  for (const [name, students, rows, cells] of table) assert.deepEqual(defaultLayout(students), L(rows, 8, cells), name);
  const big = defaultLayout(S(...Array.from({ length: 80 }, (_, i) => i + 1)));
  assert.deepEqual([big.rows, big.cols], [12, 8], '72명이 넘으면 12줄까지만 (남는 학생은 자리 없음)');
  assert.equal(validateLayout(big).ok, true);
  assert.deepEqual(emptyLayout(2, 2), L(2, 2, [0, 0, 0, 0]));
});

test('presetLayout: 모양 5가지 (30명)', () => {
  const st = S(...Array.from({ length: 30 }, (_, i) => i + 1));
  const placed = (l) => l.cells.filter((n) => n > 0).length;
  const rowsOf = (l) => Array.from({ length: l.rows }, (_, r) => l.cells.slice(r * l.cols, (r + 1) * l.cols));
  for (const { id } of SEAT_PRESETS) {
    const l = presetLayout(id, st);
    assert.equal(validateLayout(l).ok, true, id);
    assert.equal(placed(l), 30, `${id}: 모두 앉는다`);
    assert.ok(l.rows <= SEAT_MAX && l.cols <= SEAT_MAX, id);
  }
  const single = presetLayout('single', st);
  assert.deepEqual([single.rows, single.cols], [5, 11]);
  assert.deepEqual(rowsOf(single)[0], [1, G, 2, G, 3, G, 4, G, 5, G, 6]);
  const exam = presetLayout('exam', st);
  assert.deepEqual([exam.rows, exam.cols], [9, 11], '줄 사이도 띄운다');
  assert.ok(rowsOf(exam)[1].every((n) => n === G));
  assert.deepEqual(rowsOf(exam)[2].slice(0, 3), [7, G, 8]);
  const examBig = presetLayout('exam', S(...Array.from({ length: 40 }, (_, i) => i + 1)));
  assert.equal(examBig.rows, 7, '12줄을 넘으면 줄 사이 띄움을 뺀다');
  const groups = presetLayout('groups', st);
  assert.deepEqual([groups.rows, groups.cols], [8, 8]);
  assert.deepEqual(rowsOf(groups)[0], [1, 2, G, 5, 6, G, 9, 10], '모둠마다 앞 왼쪽 → 앞 오른쪽 → 뒤');
  assert.deepEqual(rowsOf(groups)[1], [3, 4, G, 7, 8, G, 11, 12]);
  assert.ok(rowsOf(groups)[2].every((n) => n === G), '모둠 줄 사이 통로');
  const u = presetLayout('u', st);
  assert.deepEqual([u.rows, u.cols], [11, 10]);
  assert.equal(rowsOf(u)[0][0], 1, '왼쪽 벽 앞에서 시작');
  assert.equal(rowsOf(u)[10][1], 12, '뒷줄 왼쪽에서 오른쪽으로');
  assert.equal(rowsOf(u)[0][9], 30, '오른쪽 벽 앞에서 끝');
  assert.equal(rowsOf(u)[0][5], G, '가운데는 빈 공간');
  assert.equal(placed(presetLayout('u', S(...Array.from({ length: 45 }, (_, i) => i + 1)))), 45, '한 겹에 못 앉으면 안쪽에 한 겹 더');
  assert.deepEqual(presetLayout('모르는 것', S(1)), defaultLayout(S(1)));
});

test('refillByNumber: 모양은 두고 번호순으로 다시 (다른 반 모양 가져오기)', () => {
  const other = L(2, 3, [9, G, 8, 7, G, 0]);
  assert.deepEqual(refillByNumber(other, S(3, 1)), L(2, 3, [1, G, 3, 0, G, 0]));
  assert.deepEqual(refillByNumber(L(1, 2, [G, 5]), S(1, 2, 3)), L(1, 2, [G, 1]), '자리가 모자라면 남는 학생은 자리 없음');
});

test('toggleGap·seatCount: 자리 ↔ 빈 공간, 학생은 빠진다', () => {
  assert.deepEqual(toggleGap(L(1, 3, [1, 0, G]), 0).cells, [G, 0, G]);
  assert.deepEqual(toggleGap(L(1, 3, [1, 0, G]), 2).cells, [1, 0, 0]);
  const same = L(1, 1, [0]);
  assert.equal(toggleGap(same, 5), same);
  assert.equal(seatCount(L(1, 3, [1, 0, G])), 2);
  assert.deepEqual(placeNumber(L(1, 2, [1, G]), 1, 1).cells, [1, G], '빈 공간에는 앉지 않는다');
  assert.deepEqual(dropMissing(L(1, 3, [1, G, 7]), S(1)).cells, [1, G, 0]);
});

test('editLine: 가장자리 줄·칸 더하기·빼기 (표)', () => {
  const base = L(2, 2, [1, 2, 3, 4]);
  const table = [
    ['앞줄 +', 'front', 1, L(3, 2, [0, 0, 1, 2, 3, 4])],
    ['뒷줄 +', 'back', 1, L(3, 2, [1, 2, 3, 4, 0, 0])],
    ['왼쪽 +', 'left', 1, L(2, 3, [0, 1, 2, 0, 3, 4])],
    ['오른쪽 +', 'right', 1, L(2, 3, [1, 2, 0, 3, 4, 0])],
    ['앞줄 −', 'front', -1, L(1, 2, [3, 4])],
    ['뒷줄 −', 'back', -1, L(1, 2, [1, 2])],
    ['왼쪽 −', 'left', -1, L(2, 1, [2, 4])],
    ['오른쪽 −', 'right', -1, L(2, 1, [1, 3])],
    ['모르는 가장자리', 'top', 1, base],
    ['2칸 한꺼번에', 'left', 2, base],
  ];
  for (const [name, edge, delta, want] of table) assert.deepEqual(editLine(base, edge, delta), want, name);
  assert.deepEqual(editLine(L(1, 1, [1]), 'front', -1), L(1, 1, [1]), '1줄 아래로는 못 뺀다');
  const wide = emptyLayout(1, SEAT_MAX);
  assert.equal(editLine(wide, 'right', 1), wide, `${SEAT_MAX}칸 위로는 못 더한다`);
});

test('layoutView: 빈 공간·통로 줄·이름 사본 확인 필요', () => {
  const layout = { rows: 2, cols: 3, cells: [1, G, 2, 3, G, G], names: ['가명1', '', '다른이름', '', '', ''] };
  const v = layoutView(layout, S(1, 2, 3), false);
  assert.deepEqual(v.seats.map((s) => (s.gap ? 'G' : s.check ? `확인:${s.check.name}` : s.student ? s.student.number : null)), [1, 'G', '확인:다른이름', 3, 'G', 'G']);
  assert.deepEqual(v.colGap, [false, true, false], '가운데 칸은 모두 빈 공간 = 통로');
  assert.deepEqual(v.rowGap, [false, false]);
  assert.deepEqual(v.unplaced.map((s) => s.number), [2], '이름이 다른 번호의 학생은 자리 없음으로');
  assert.equal(v.checks, 1);
  const f = layoutView(layout, S(1, 2, 3), true);
  assert.deepEqual(f.colGap, [false, true, false]);
  assert.deepEqual(f.seats.map((s) => s.index), [5, 4, 3, 2, 1, 0]);
  // 1판(이름 없음)은 확인하지 않는다
  assert.equal(layoutView({ rows: 1, cols: 1, cells: [2], names: null }, S(2), false).checks, 0);
  const rowAisle = layoutView(L(3, 1, [1, G, 2]), S(1, 2), true);
  assert.deepEqual(rowAisle.rowGap, [false, true, false]);
});

test('resolveForEdit: 명단이 바뀐 자리를 정리한다 (표)', () => {
  const roster = [{ number: 1, name: '가명하나' }, { number: 2, name: '가명셋' }, { number: 3, name: '가명넷' }, { number: 5, name: '가명둘' }];
  const table = [
    ['그대로', { rows: 1, cols: 2, cells: [1, G], names: ['가명하나', ''] }, [1, G], 0, 0],
    ['번호가 바뀌면 이름으로 따라간다', { rows: 1, cols: 2, cells: [2, 0], names: ['가명둘', ''] }, [5, 0], 1, 0],
    ['이름이 명단에 없으면 비운다', { rows: 1, cols: 1, cells: [2], names: ['전학생'] }, [0], 0, 1],
    ['따라갈 학생이 이미 앉아 있으면 비운다', { rows: 1, cols: 2, cells: [2, 5], names: ['가명둘', ''] }, [0, 5], 0, 1],
    ['명단에 없는 번호는 빈 자리', { rows: 1, cols: 1, cells: [9], names: [''] }, [0], 0, 0],
    ['1판(이름 없음)은 번호만 본다', { rows: 1, cols: 2, cells: [2, 9], names: null }, [2, 0], 0, 0],
    ['모두 번호가 바뀌었다', { rows: 1, cols: 3, cells: [3, 2, 5], names: ['가명셋', '가명둘', '가명하나'] }, [2, 5, 1], 3, 0],
  ];
  for (const [name, layout, cells, fixed, cleared] of table) {
    const r = resolveForEdit(layout, roster);
    assert.deepEqual(r.layout.cells, cells, name);
    assert.deepEqual([r.fixed, r.cleared], [fixed, cleared], name);
    assert.equal(r.layout.names, undefined, `${name}: 이름 사본은 뗀다`);
  }
  // 동명이인이면 따라가지 않는다
  const twins = [{ number: 1, name: '가명같음' }, { number: 4, name: '가명같음' }, { number: 2, name: '가명새' }];
  assert.deepEqual(resolveForEdit({ rows: 1, cols: 1, cells: [2], names: ['가명같음'] }, twins).layout.cells, [0]);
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
