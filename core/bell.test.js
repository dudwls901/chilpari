import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PARAMS, normalizeHm, hmToMin, minToHm, checkParams, computeSchedule, validateSchedule, readParams, serializeBells, parseStored, boardBells } from './bell.js';
import { parseBells, currentPeriod } from './board-view.js';

const P = (o = {}) => ({ ...DEFAULT_PARAMS, ...o });
const hm = (list) => list.map((p) => `${p.start}-${p.end}`);
const fields = (r) => r.errors.map((e) => e.field);

// [입력, 기대]
const HM_TABLE = [
  ['09:00', '09:00'], ['9:05', '09:05'], ['0905', '09:05'], [' 13:30 ', '13:30'], ['00:00', '00:00'], ['23:59', '23:59'],
  ['24:00', null], ['9:60', null], ['', null], ['abc', null], ['9', null], ['09:0', null], [905, null], [null, null], ['-1:00', null],
];
for (const [input, want] of HM_TABLE) test(`시각 읽기: ${JSON.stringify(input)} → ${want}`, () => assert.equal(normalizeHm(input), want));

test('분 ↔ 시각 변환', () => {
  assert.equal(hmToMin('09:30'), 570);
  assert.equal(hmToMin('x'), null);
  assert.equal(minToHm(570), '09:30');
  assert.equal(minToHm(1450), '24:10');
});

test('계산: 기본값(9시·40분·쉬는 10분·6교시·4교시 뒤 점심 60분)', () => {
  const s = computeSchedule(P());
  assert.deepEqual(hm(s.periods), ['09:00-09:40', '09:50-10:30', '10:40-11:20', '11:30-12:10', '13:10-13:50', '14:00-14:40']);
  assert.deepEqual(s.lunch, { start: '12:10', end: '13:10' });
});

// [이름, 입력 변경, 기대 교시들, 기대 점심]
const COMPUTE = [
  ['점심시간 0분이면 점심 없음', { lunchMin: 0 }, ['09:00-09:40', '09:50-10:30', '10:40-11:20', '11:30-12:10', '12:20-13:00', '13:10-13:50'], null],
  ['점심을 1교시 뒤에', { lunchAfter: 1, lunchMin: 30 }, ['09:00-09:40', '10:10-10:50', '11:00-11:40', '11:50-12:30', '12:40-13:20', '13:30-14:10'], { start: '09:40', end: '10:10' }],
  ['마지막 앞 교시 뒤에 점심(6교시면 5교시 뒤)', { lunchAfter: 5, lunchMin: 50 }, ['09:00-09:40', '09:50-10:30', '10:40-11:20', '11:30-12:10', '12:20-13:00', '13:50-14:30'], { start: '13:00', end: '13:50' }],
  ['5교시 · 45분 · 쉬는 5분', { count: 5, classMin: 45, breakMin: 5, lunchAfter: 3, lunchMin: 40 }, ['09:00-09:45', '09:50-10:35', '10:40-11:25', '12:05-12:50', '12:55-13:40'], { start: '11:25', end: '12:05' }],
  ['8교시 · 쉬는 시간 0분', { count: 8, classMin: 30, breakMin: 0, lunchAfter: 4, lunchMin: 30 }, ['09:00-09:30', '09:30-10:00', '10:00-10:30', '10:30-11:00', '11:30-12:00', '12:00-12:30', '12:30-13:00', '13:00-13:30'], { start: '11:00', end: '11:30' }],
  ['시작 시각을 H:MM으로', { firstStart: '8:40' }, ['08:40-09:20', '09:30-10:10', '10:20-11:00', '11:10-11:50', '12:50-13:30', '13:40-14:20'], { start: '11:50', end: '12:50' }],
];
for (const [name, change, want, lunch] of COMPUTE) {
  test(`계산: ${name}`, () => {
    const s = computeSchedule(P(change));
    assert.deepEqual(hm(s.periods), want);
    assert.deepEqual(s.lunch, lunch);
  });
}

test('계산: 하루를 넘으면 24:00 이후 시각이 나오고 검사가 오류로 잡는다', () => {
  const s = computeSchedule(P({ firstStart: '20:00', count: 8 }));
  assert.ok(s.periods.at(-1).end > '24:00');
  const r = validateSchedule(s);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /하루/.test(e.message)));
});

// [이름, 입력 변경, 오류 칸]
const PARAM_ERRORS = [
  ['시작 시각 형식', { firstStart: '9시' }, ['firstStart']],
  ['수업 시간 너무 짧음', { classMin: 5 }, ['classMin']],
  ['수업 시간 너무 김', { classMin: 121 }, ['classMin']],
  ['쉬는 시간 음수', { breakMin: -1 }, ['breakMin']],
  ['쉬는 시간 소수', { breakMin: 7.5 }, ['breakMin']],
  ['교시 수 4', { count: 4 }, ['count']],
  ['교시 수 9', { count: 9 }, ['count']],
  ['점심 길이 181', { lunchMin: 181 }, ['lunchMin']],
  ['점심 위치 0', { lunchAfter: 0 }, ['lunchAfter']],
  ['점심 위치가 마지막 교시 뒤', { lunchAfter: 6 }, ['lunchAfter']],
  ['점심이 없으면 위치는 상관없다', { lunchMin: 0, lunchAfter: 99 }, []],
  ['글자 값', { classMin: '40' }, ['classMin']],
];
for (const [name, change, want] of PARAM_ERRORS) {
  test(`입력 칸 검사: ${name}`, () => {
    assert.deepEqual(checkParams(P(change)).map((e) => e.field), want);
    assert.equal(computeSchedule(P(change)) === null, want.length > 0);
  });
}
test('입력 칸 검사: 객체가 아니면 모든 칸이 오류', () => {
  assert.ok(checkParams(null).length >= 5);
  assert.ok(checkParams(null).every((e) => typeof e.message === 'string' && e.message.length > 0));
});

test('읽기: 창이 보낸 글자 숫자를 정수로 바꾼다', () => {
  assert.deepEqual(readParams({ firstStart: '9:00', classMin: '40', breakMin: ' 10 ', count: '6', lunchAfter: '4', lunchMin: '60' }), DEFAULT_PARAMS);
  assert.ok(Number.isNaN(readParams({ classMin: '4a' }).classMin));
  assert.ok(checkParams(readParams({ firstStart: '9:00', classMin: '4a', breakMin: '10', count: '6', lunchAfter: '4', lunchMin: '60' })).some((e) => e.field === 'classMin'));
});

// ---- 표 검사 ----
const GOOD = () => computeSchedule(P());
const edit = (fn) => { const s = GOOD(); fn(s); return validateSchedule(s); };

test('표 검사: 계산한 표는 통과하고 시각은 HH:MM으로 정리된다', () => {
  const r = validateSchedule(GOOD());
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
  const s = GOOD();
  s.periods[0].start = '9:00';
  assert.equal(validateSchedule(s).value.periods[0].start, '09:00');
});

// [이름, 표를 고치는 함수, 기대 오류 칸, 메시지 조각]
const TABLE_ERRORS = [
  ['시각 형식', (s) => { s.periods[2].start = '11시'; }, ['p3.start'], /24시간 형식/],
  ['비어 있는 칸', (s) => { s.periods[1].end = ''; }, ['p2.end'], /24시간 형식/],
  ['끝이 시작보다 빠름', (s) => { s.periods[1].end = '09:00'; }, ['p2.end', 'p3.start'].slice(0, 1), /늦어야/],
  ['끝이 시작과 같음', (s) => { s.periods[0].end = '09:00'; }, ['p1.end'], /늦어야/],
  ['교시가 겹침', (s) => { s.periods[2].start = '10:20'; }, ['p3.start'], /2교시가 끝나는 10:30 이후/],
  ['시간 순서가 거꾸로', (s) => { s.periods[3] = { start: '08:00', end: '08:40' }; }, ['p4.start', 'lunch.start'].slice(0, 1), /3교시가 끝나는 11:20/],
  ['24:00', (s) => { s.periods[5].end = '24:00'; }, ['p6.end'], /하루/],
  ['25:10', (s) => { s.periods[5].end = '25:10'; }, ['p6.end'], /하루/],
  ['점심이 교시와 겹침', (s) => { s.lunch = { start: '11:50', end: '12:30' }; }, ['lunch.start'], /4교시와 겹쳐요/],
  ['점심 끝이 다음 교시와 겹침', (s) => { s.lunch = { start: '12:10', end: '13:20' }; }, ['lunch.start'], /5교시와 겹쳐요/],
  ['점심이 첫 교시보다 앞', (s) => { s.lunch = { start: '08:00', end: '08:30' }; }, ['lunch.start'], /첫 교시/],
  ['점심이 마지막 교시 뒤', (s) => { s.lunch = { start: '15:00', end: '15:30' }; }, ['lunch.end'], /마지막 교시/],
  ['점심 끝이 시작보다 빠름', (s) => { s.lunch = { start: '12:10', end: '12:00' }; }, ['lunch.end'], /늦어야/],
  ['점심 시각 형식', (s) => { s.lunch = { start: '', end: '13:10' }; }, ['lunch.start'], /24시간 형식/],
];
for (const [name, fn, want, msg] of TABLE_ERRORS) {
  test(`표 검사: ${name}`, () => {
    const r = edit(fn);
    assert.equal(r.ok, false);
    assert.equal(r.value, null);
    for (const f of want) assert.ok(fields(r).includes(f), `${f} 오류가 있어야 한다 (${fields(r)})`);
    assert.match(r.errors.find((e) => e.field === want[0]).message, msg);
    assert.ok(r.errors.every((e) => /[가-힣]/.test(e.message)), '오류는 한국어 문장');
  });
}

test('표 검사: 점심 없음(null·빠짐)은 통과한다', () => {
  for (const lunch of [null, undefined]) assert.equal(validateSchedule({ periods: GOOD().periods, lunch }).ok, true);
});
test('표 검사: 직접 고쳐 쉬는 시간이 다른 표도 통과한다', () => {
  const s = GOOD();
  s.periods[1] = { start: '09:55', end: '10:35' };
  s.periods[2] = { start: '10:50', end: '11:30' };
  assert.equal(validateSchedule(s).ok, true);
});
test('표 검사: 교시 수가 5~8이 아니거나 모양이 틀리면 거부', () => {
  const one = (n) => Array.from({ length: n }, (_, i) => ({ start: `${9 + i}:00`, end: `${9 + i}:40` }));
  for (const n of [0, 1, 4, 9]) assert.equal(validateSchedule({ periods: one(n) }).ok, false, `${n}개`);
  for (const n of [5, 6, 7, 8]) assert.equal(validateSchedule({ periods: one(n) }).ok, true, `${n}개`);
  for (const bad of [null, undefined, 5, 'x', {}, { periods: 'x' }, { periods: [null, null, null, null, null] }]) assert.equal(validateSchedule(bad).ok, false);
});
test('표 검사: 한 칸이 틀려도 다른 칸 오류를 함께 모아 준다', () => {
  const r = edit((s) => { s.periods[0].start = 'x'; s.periods[4].end = '99:99'; });
  assert.deepEqual(fields(r).sort(), ['p1.start', 'p5.end']);
});

// ---- 저장·읽기 ----
test('저장 글자는 읽으면 같은 값이 된다 (입력 칸 포함)', () => {
  const sch = computeSchedule(P());
  const raw = serializeBells({ params: P(), ...sch });
  assert.deepEqual(parseStored(raw), { params: P(), periods: sch.periods, lunch: sch.lunch });
  assert.ok(raw.length < 600);
});
test('저장 글자: 점심 없음과 입력 칸 없음도 그대로', () => {
  const sch = computeSchedule(P({ lunchMin: 0 }));
  const back = parseStored(serializeBells({ periods: sch.periods, lunch: null }));
  assert.equal(back.lunch, null);
  assert.equal(back.params, null);
  assert.equal(back.periods.length, 6);
});
test('저장 글자에는 시각·입력 숫자만 있다', () => {
  const o = JSON.parse(serializeBells({ params: P({ extra: 'x' }), ...computeSchedule(P()), token: 'secret' }));
  assert.deepEqual(Object.keys(o).sort(), ['lunch', 'params', 'periods', 'v']);
  assert.deepEqual(Object.keys(o.params).sort(), ['breakMin', 'classMin', 'count', 'firstStart', 'lunchAfter', 'lunchMin']);
});

const bad = (s) => JSON.stringify(s);
const goodStored = () => JSON.parse(serializeBells({ params: P(), ...computeSchedule(P()) }));
const STORED_BAD = [
  ['null', null], ['빈 글자', ''], ['깨진 JSON', '{x'], ['글자가 아닌 값', 5], ['배열', '[]'], ['버전이 다름', bad({ ...goodStored(), v: 2 })],
  ['교시가 없음', bad({ v: 1, periods: [] })], ['교시 4개', bad({ ...goodStored(), periods: goodStored().periods.slice(0, 4) })],
  ['시각이 거꾸로', bad({ ...goodStored(), periods: goodStored().periods.map((p) => ({ start: p.end, end: p.start })) })],
  ['너무 긴 글자', 'x'.repeat(5000)],
];
for (const [name, raw] of STORED_BAD) test(`저장 글자 읽기: ${name} → 종 시간 없음`, () => { assert.equal(parseStored(raw), null); assert.equal(boardBells(raw), null); });
test('저장 글자 읽기: 입력 칸이 깨져도 표는 살린다', () => {
  const o = goodStored();
  o.params = { firstStart: 'x' };
  const back = parseStored(JSON.stringify(o));
  assert.equal(back.params, null);
  assert.equal(back.periods.length, 6);
});

test('보드용 모양: 점심이 있으면 lunch, 없으면 칸 자체가 없다 (null 칸은 화면 호출에서 떨어진다)', () => {
  const withLunch = boardBells(serializeBells({ params: P(), ...computeSchedule(P()) }));
  assert.deepEqual(Object.keys(withLunch).sort(), ['lunch', 'periods']);
  const without = boardBells(serializeBells({ periods: computeSchedule(P({ lunchMin: 0 })).periods, lunch: null }));
  assert.deepEqual(Object.keys(without), ['periods']);
});
test('보드용 모양은 보드 화면의 종 시간 읽기(parseBells)를 통과하고 현재 교시가 맞게 나온다', () => {
  const b = boardBells(serializeBells({ params: P(), ...computeSchedule(P()) }));
  assert.ok(parseBells(b));
  assert.equal(currentPeriod(b, 9 * 60 + 10, 6).k, 'class');
  assert.equal(currentPeriod(b, 12 * 60 + 30, 6).k, 'lunch');
  assert.equal(currentPeriod(b, 9 * 60 + 45, 6).k, 'break');
  assert.equal(currentPeriod(b, 8 * 60, 6).k, 'before');
  assert.equal(currentPeriod(b, 16 * 60, 6).k, 'off');
});
test('계산한 표는 항상 보드가 읽는다 (교시 5~8 × 점심 위치 전부)', () => {
  for (let count = 5; count <= 8; count++) for (let after = 1; after < count; after++) {
    const sch = computeSchedule(P({ count, lunchAfter: after }));
    assert.equal(validateSchedule(sch).ok, true, `${count}교시 ${after}뒤`);
    assert.ok(parseBells(boardBells(serializeBells({ ...sch }))), `${count}교시 ${after}뒤`);
  }
});
