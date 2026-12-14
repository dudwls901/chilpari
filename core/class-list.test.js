import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildClassList, buildStudentList, validateClassArgs } from './class-list.js';
import { buildRosterIndex } from './roster-index.js';

// 일부러 뒤섞인 순서, 글자로 온 숫자, 숨김(N), 번호 겹침, 깨진 행을 넣었다. 이름은 모두 가명.
const ROWS = [
  [2, 1, 1, '꿈도윤', 'Y'],
  [1, 2, 2, '솔민준', ''],
  [1, 2, 1, '해든아', 'y'],
  [1, 1, 3, '봄지아', 'N'],
  [1, 1, 2, '숲서윤', ''],
  ['1', '1', '1', ' 별하율 ', 'Y'],
  [1, 1, 2, '겹친이름', 'Y'], // 번호가 겹치면 먼저 나온 행
  [3, 1, 1, '숨은라온', 'n'], // 숨긴 학생만 있는 학급
  ['', 1, 1, '학년없음', 'Y'],
  [1, 1, 'x', '번호깨짐', 'Y'],
  [1, 1, 9, '', 'Y'],
  [1.5, 1, 1, '소수학년', 'Y'],
  [],
];

test('buildClassList: 학년·반 순으로, 보이는 학생 수만 센다', () => {
  assert.deepEqual(buildClassList(ROWS), [
    { grade: 1, class: 1, count: 2 },
    { grade: 1, class: 2, count: 2 },
    { grade: 2, class: 1, count: 1 },
    { grade: 3, class: 1, count: 0 },
  ]);
});

test('buildClassList: 빈 시트는 빈 목록, 응답에는 grade/class/count만', () => {
  assert.deepEqual(buildClassList([]), []);
  for (const c of buildClassList(ROWS)) assert.deepEqual(Object.keys(c).sort(), ['class', 'count', 'grade']);
});

const studentCases = [
  ['표시여부 N 제외, 번호 순, 이름 앞뒤 공백 제거, 겹친 번호는 먼저 나온 행', 1, 1, [{ number: 1, name: '별하율' }, { number: 2, name: '숲서윤' }]],
  ['표시여부가 비었거나 소문자 y여도 보인다', 1, 2, [{ number: 1, name: '해든아' }, { number: 2, name: '솔민준' }]],
  ['숨긴 학생만 있는 학급은 빈 목록(학급은 있다)', 3, 1, []],
  ['다른 학급 학생은 섞이지 않는다', 2, 1, [{ number: 1, name: '꿈도윤' }]],
  ['없는 반', 1, 3, null],
  ['없는 학년', 4, 1, null],
  ['깨진 행만 있는 학급은 없는 것으로 본다', 1.5, 1, null],
];
for (const [name, grade, klass, expected] of studentCases) {
  test(`buildStudentList: ${name}`, () => {
    assert.deepEqual(buildStudentList(ROWS, grade, klass), expected);
  });
}

test('buildStudentList: 응답에는 number/name만', () => {
  for (const s of buildStudentList(ROWS, 1, 1)) assert.deepEqual(Object.keys(s).sort(), ['name', 'number']);
});

test('학급 판단은 sendCall이 쓰는 hasClass와 같다', () => {
  const index = buildRosterIndex(ROWS);
  for (const c of buildClassList(ROWS)) assert.equal(index.hasClass(c.grade, c.class), true);
  for (const [g, k] of [[1, 3], [4, 1], [2, 2]]) assert.equal(buildStudentList(ROWS, g, k), null);
});

const argCases = [
  ['정수', [1, 2], { ok: true, grade: 1, class: 2 }],
  ['글자로 온 숫자', ['3', ' 4 '], { ok: true, grade: 3, class: 4 }],
  ['0', [0, 1], { ok: false, error: 'bad_request' }],
  ['음수', [1, -1], { ok: false, error: 'bad_request' }],
  ['소수', [1.5, 1], { ok: false, error: 'bad_request' }],
  ['빈 글자', ['', 1], { ok: false, error: 'bad_request' }],
  ['글자', [1, 'a'], { ok: false, error: 'bad_request' }],
  ['없음', [undefined, 1], { ok: false, error: 'bad_request' }],
  ['null', [1, null], { ok: false, error: 'bad_request' }],
  ['객체', [{}, []], { ok: false, error: 'bad_request' }],
  ['불리언', [true, 1], { ok: false, error: 'bad_request' }],
  ['NaN', [NaN, 1], { ok: false, error: 'bad_request' }],
];
for (const [name, args, expected] of argCases) {
  test(`validateClassArgs: ${name}`, () => {
    assert.deepEqual(validateClassArgs(...args), expected);
  });
}
