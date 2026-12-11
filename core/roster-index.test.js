import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRosterIndex } from './roster-index.js';

const ROWS = [
  [1, 1, 1, '별하율', 'Y'],
  [1, 1, 2, '숲서윤', ''],
  [1, 1, 3, '봄지아', 'N'],
  ['1', '2', '1', ' 솔민준 ', 'y'],
  [3, 5, 7, '꿈도윤', 'Y'],
];
const index = buildRosterIndex(ROWS);

test('학급이 있는지: 숨긴 학생만 있는 학급과 글자로 온 숫자도 센다', () => {
  assert.equal(index.hasClass(1, 1), true);
  assert.equal(index.hasClass(1, 2), true, '글자 "1","2"도 숫자로 읽는다');
  assert.equal(index.hasClass(3, 5), true);
  assert.equal(index.hasClass(2, 1), false);
  assert.equal(index.hasClass(1, 3), false);
});

// [학년, 반, 번호, 기대 이름 또는 null]
const FIND = [
  [1, 1, 1, '별하율'],
  [1, 1, 2, '숲서윤'], // 표시여부를 비우면 보인다
  [1, 1, 3, null], // N은 숨김
  [1, 2, 1, '솔민준'], // 앞뒤 공백 정리, 소문자 y도 보임
  [3, 5, 7, '꿈도윤'],
  [1, 1, 4, null],
  [2, 1, 1, null],
];
for (const [g, c, n, expected] of FIND) {
  test(`findStudent(${g}, ${c}, ${n}) → ${expected}`, () => {
    const found = index.findStudent(g, c, n);
    assert.equal(found === null ? null : found.name, expected);
  });
}

test('비었거나 깨진 행은 건너뛴다', () => {
  const idx = buildRosterIndex([[], [1, 1, 1, '', 'Y'], ['가', 1, 1, '이름', 'Y'], [1, 1, null, '이름', 'Y'], [1, 1, 2.5, '이름', 'Y'], [2, 2, 2, '정상', 'Y']]);
  assert.equal(idx.hasClass(1, 1), false);
  assert.equal(idx.findStudent(2, 2, 2).name, '정상');
});

test('번호가 겹치면 먼저 나온 행이 이긴다', () => {
  const idx = buildRosterIndex([[1, 1, 1, '첫째', 'Y'], [1, 1, 1, '둘째', 'Y']]);
  assert.equal(idx.findStudent(1, 1, 1).name, '첫째');
});

test('빈 명단', () => {
  const idx = buildRosterIndex([]);
  assert.equal(idx.hasClass(1, 1), false);
  assert.equal(idx.findStudent(1, 1, 1), null);
});

test('validateCallRequest의 ctx로 바로 쓸 수 있다', async () => {
  const { validateCallRequest } = await import('./call.js');
  const { CONFIG } = await import('./config.js');
  const r = validateCallRequest({ sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 2 }, index, CONFIG);
  assert.equal(r.ok, true);
  assert.equal(r.value.name, '숲서윤');
  assert.equal(validateCallRequest({ sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 3 }, index, CONFIG).error, 'bad_student');
});
