import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanText, validateSenderName, describeNameError, serializeTeacher, parseStoredTeacher, shapeClassChips, pickRememberedClass, shapeStudents, filterStudents, describeListError, NETWORK_ERROR_TEXT } from './teacher-ui.js';

const MAX = 20;

test('cleanText: 앞뒤 공백 제거, 안의 연속 공백은 하나로, 문자열이 아니면 빈 글자', () => {
  for (const [input, expected] of [['  김  선생 ', '김 선생'], ['\t가\n나 ', '가 나'], ['', ''], [null, ''], [undefined, ''], [12, '']]) {
    assert.equal(cleanText(input), expected);
  }
});

// [이름, 입력, 기대]
for (const [name, input, expected] of [
  ['정상', '가명교사', { ok: true, name: '가명교사' }],
  ['공백 정리', '  가명   교사 ', { ok: true, name: '가명 교사' }],
  ['빈 글자', '', { ok: false, error: 'empty' }],
  ['공백만', '   ', { ok: false, error: 'empty' }],
  ['문자열이 아님', null, { ok: false, error: 'empty' }],
  ['20자 정각', '가'.repeat(20), { ok: true, name: '가'.repeat(20) }],
  ['21자', '가'.repeat(21), { ok: false, error: 'too_long' }],
  ['이모지 20개는 20자', '😀'.repeat(20), { ok: true, name: '😀'.repeat(20) }],
  ['이모지 21개', '😀'.repeat(21), { ok: false, error: 'too_long' }],
  ['공백 정리 뒤 길이로 센다', ' ' + '가'.repeat(20) + ' ', { ok: true, name: '가'.repeat(20) }],
]) {
  test(`이름 검사: ${name}`, () => assert.deepEqual(validateSenderName(input, MAX), expected));
}

test('이름 오류 안내', () => {
  assert.equal(describeNameError('empty', MAX), '이름을 입력하세요.');
  assert.equal(describeNameError('too_long', MAX), '이름은 20자까지 쓸 수 있습니다.');
  assert.equal(describeNameError('모름', MAX), '이름을 확인하세요.');
});

test('저장 형식: 이름과 학급을 담고, 학급이 없으면 이름만', () => {
  assert.deepEqual(JSON.parse(serializeTeacher({ name: '가명교사', grade: 2, class: 5 })), { v: 1, name: '가명교사', grade: 2, class: 5 });
  assert.deepEqual(JSON.parse(serializeTeacher({ name: '가명교사' })), { v: 1, name: '가명교사' });
  assert.deepEqual(JSON.parse(serializeTeacher({ name: '가명교사', grade: 2, class: null })), { v: 1, name: '가명교사' });
  assert.deepEqual(JSON.parse(serializeTeacher({ name: '가명교사', grade: 0, class: 3 })), { v: 1, name: '가명교사' });
});

// [이름, 저장된 글자, 기대]
for (const [name, text, expected] of [
  ['정상', JSON.stringify({ v: 1, name: '가명교사', grade: 2, class: 5 }), { name: '가명교사', grade: 2, class: 5, place: '' }],
  ['장소 있음', JSON.stringify({ v: 1, name: '가명교사', grade: 2, class: 5, place: ' 과학실  2 ' }), { name: '가명교사', grade: 2, class: 5, place: '과학실 2' }],
  ['장소가 깨짐(문자열 아님): 장소만 버린다', JSON.stringify({ v: 1, name: '가명교사', grade: 2, class: 5, place: 7 }), { name: '가명교사', grade: 2, class: 5, place: '' }],
  ['장소가 너무 김: 장소만 버린다', JSON.stringify({ v: 1, name: '가명교사', place: '가'.repeat(21) }), { name: '가명교사', grade: null, class: null, place: '' }],
  ['장소 20자 정각은 살린다', JSON.stringify({ v: 1, name: '가명교사', place: '가'.repeat(20) }), { name: '가명교사', grade: null, class: null, place: '가'.repeat(20) }],
  ['학급 없음', JSON.stringify({ v: 1, name: '가명교사' }), { name: '가명교사', grade: null, class: null, place: '' }],
  ['학급이 깨짐: 이름만 살린다', JSON.stringify({ v: 1, name: '가명교사', grade: 'x', class: 5 }), { name: '가명교사', grade: null, class: null, place: '' }],
  ['학년만 있음', JSON.stringify({ v: 1, name: '가명교사', grade: 2 }), { name: '가명교사', grade: null, class: null, place: '' }],
  ['이름이 너무 김', JSON.stringify({ v: 1, name: '가'.repeat(21) }), null],
  ['이름이 비어 있음', JSON.stringify({ v: 1, name: '  ' }), null],
  ['버전이 다름', JSON.stringify({ v: 2, name: '가명교사' }), null],
  ['JSON이 아님', '{깨짐', null],
  ['빈 글자', '', null],
  ['null', null, null],
  ['배열', '[]', null],
  ['숫자', '5', null],
]) {
  test(`저장값 읽기: ${name}`, () => assert.deepEqual(parseStoredTeacher(text, MAX, 20), expected));
}

test('저장했다가 읽으면 같은 값', () => {
  const state = { name: '가명 교사', grade: 3, class: 11, place: '' };
  assert.deepEqual(parseStoredTeacher(serializeTeacher(state), MAX, 20), state);
  const withPlace = { name: '가명 교사', grade: 3, class: 11, place: '과학실' };
  assert.deepEqual(parseStoredTeacher(serializeTeacher(withPlace), MAX, 20), withPlace);
});

test('저장 형식: 장소는 있을 때만 키를 쓴다(예전 저장값과 같은 모양, v는 1 그대로). 빈 장소·문자열 아닌 장소는 쓰지 않는다', () => {
  assert.deepEqual(JSON.parse(serializeTeacher({ name: '가명교사', place: ' 과학실 ' })), { v: 1, name: '가명교사', place: '과학실' });
  for (const place of ['', '   ', undefined, null, 5]) assert.deepEqual(JSON.parse(serializeTeacher({ name: '가명교사', place })), { v: 1, name: '가명교사' });
});

test('예전 저장값(장소 없음)을 장소 한도 인자 없이 읽어도 된다', () => {
  assert.deepEqual(parseStoredTeacher(JSON.stringify({ v: 1, name: '가명교사' }), MAX), { name: '가명교사', grade: null, class: null, place: '' });
});

test('학급 칩: 서버 응답을 화면용으로, 깨진 항목은 뺀다', () => {
  const chips = shapeClassChips([{ grade: 1, class: 2, count: 25 }, { grade: 2, class: 1, count: 0 }, null, { grade: 'x', class: 1, count: 3 }, { grade: 3, class: 4 }]);
  assert.deepEqual(chips, [
    { key: '1-2', grade: 1, class: 2, label: '1학년 2반', count: 25 },
    { key: '2-1', grade: 2, class: 1, label: '2학년 1반', count: 0 },
    { key: '3-4', grade: 3, class: 4, label: '3학년 4반', count: 0 },
  ]);
  assert.deepEqual(shapeClassChips(undefined), []);
  assert.deepEqual(shapeClassChips([]), []);
});

test('기억한 학급: 목록에 있을 때만 고른다', () => {
  const chips = shapeClassChips([{ grade: 1, class: 2, count: 3 }, { grade: 2, class: 1, count: 3 }]);
  assert.equal(pickRememberedClass(chips, 2, 1), '2-1');
  assert.equal(pickRememberedClass(chips, 1, 2), '1-2');
  assert.equal(pickRememberedClass(chips, 3, 3), null, '명단에서 사라진 학급');
  assert.equal(pickRememberedClass(chips, null, null), null);
  assert.equal(pickRememberedClass([], 1, 2), null);
});

test('학생 격자 칸: 서버가 준 이름 그대로', () => {
  assert.deepEqual(shapeStudents([{ number: 3, name: '가명 셋' }, { number: 'x', name: '가명' }, null, { number: 4, name: 5 }]), [{ number: 3, name: '가명 셋', label: '3 가명 셋' }]);
  assert.deepEqual(shapeStudents(null), []);
});

const STUDENTS = shapeStudents([
  { number: 1, name: '가명일' },
  { number: 2, name: '가명 이' },
  { number: 12, name: '테스트열둘' },
  { number: 21, name: '가나다' },
]);

// [이름, 검색어, 기대 번호들]
for (const [name, query, expected] of [
  ['빈 검색어는 전부', '', [1, 2, 12, 21]],
  ['공백만도 전부', '   ', [1, 2, 12, 21]],
  ['번호 1은 1, 12', '1', [1, 12]],
  ['번호 12', '12', [12]],
  ['번호 2는 2, 21', '2', [2, 21]],
  ['없는 번호', '99', []],
  ['이름 일부', '열둘', [12]],
  ['이름 안 공백은 무시', '가명이', [2]],
  ['이름 앞부분', '가명', [1, 2]],
  ['검색어 앞뒤 공백', '  가나 ', [21]],
  ['없는 이름', '없음', []],
]) {
  test(`검색: ${name}`, () => assert.deepEqual(filterStudents(STUDENTS, query).map((s) => s.number), expected));
}

test('목록 오류 안내: 코드별 문구, 서버 문구는 내보내지 않는다', () => {
  for (const code of ['not_ready', 'bad_class', 'bad_request', 'server_error']) {
    const text = describeListError({ ok: false, error: code });
    assert.ok(text.length > 5 && !text.includes(code));
  }
  assert.match(describeListError({ ok: false, error: 'not_ready' }), /준비되지 않았습니다/);
  assert.match(describeListError({ ok: false, error: 'bad_class' }), /찾을 수 없습니다/);
  assert.equal(describeListError({ ok: false, error: '내부 오류: 스택' }), '목록을 불러오지 못했습니다.');
  assert.equal(describeListError(null), '서버에서 알 수 없는 응답이 왔습니다.');
  assert.match(NETWORK_ERROR_TEXT, /서버에 닿지 않았습니다/);
});
