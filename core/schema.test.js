import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHEET_NAMES, STUDENT_COLUMNS, CALL_COLUMNS, columnIndex, planInit, describePlan } from './schema.js';

test('스키마가 명세 2장과 같다', () => {
  assert.deepEqual([...STUDENT_COLUMNS], ['학년', '반', '번호', '이름', '표시여부']);
  assert.equal(CALL_COLUMNS.length, 16);
  assert.equal(CALL_COLUMNS[0], '순번');
  assert.equal(CALL_COLUMNS[1], '호출ID');
  assert.equal(CALL_COLUMNS[12], '상태');
  assert.equal(CALL_COLUMNS[15], '표시상태');
  assert.equal(new Set(CALL_COLUMNS).size, CALL_COLUMNS.length, '열 이름이 겹치지 않는다');
});

test('시트 이름은 두 개뿐이다 (학생, 호출)', () => {
  assert.deepEqual({ ...SHEET_NAMES }, { STUDENTS: '학생', CALLS: '호출' });
});

test('columnIndex: 열 번호를 찾는다', () => {
  assert.equal(columnIndex('호출', '순번'), 0);
  assert.equal(columnIndex('호출', '상태'), 12);
  assert.equal(columnIndex('학생', '표시여부'), 4);
});

test('columnIndex: 없는 시트·열은 오류', () => {
  assert.throws(() => columnIndex('설정', '값'), /알 수 없는 시트/);
  assert.throws(() => columnIndex('학생', '나이'), /열이 없습니다/);
});

const S = [...STUDENT_COLUMNS];
const C = [...CALL_COLUMNS];
const actions = (plan) => plan.map((p) => `${p.sheet}:${p.action}`);

// [이름, 시트의 현재 머리글, 기대 동작]
const CASES = [
  ['둘 다 없음(새 시트)', { 학생: null, 호출: null }, ['학생:create', '호출:create']],
  ['입력이 아예 없음', undefined, ['학생:create', '호출:create']],
  ['학생만 있음', { 학생: S, 호출: null }, ['학생:ok', '호출:create']],
  ['둘 다 정상', { 학생: S, 호출: C }, ['학생:ok', '호출:ok']],
  ['머리글이 빈 시트', { 학생: [], 호출: ['', ''] }, ['학생:header', '호출:header']],
  ['머리글 행이 null 칸뿐', { 학생: [null, undefined], 호출: C }, ['학생:header', '호출:ok']],
  ['뒤에 빈 칸이 붙어 옴', { 학생: [...S, '', ''], 호출: [...C, ''] }, ['학생:ok', '호출:ok']],
  ['앞뒤 공백', { 학생: S.map((c) => ` ${c} `), 호출: C }, ['학생:ok', '호출:ok']],
  ['열 이름이 다름', { 학생: ['학년', '반', '번호', '성명', '표시여부'], 호출: C }, ['학생:mismatch', '호출:ok']],
  ['열이 모자람', { 학생: S.slice(0, 4), 호출: C }, ['학생:mismatch', '호출:ok']],
  ['열이 더 있음', { 학생: [...S, '메모'], 호출: C }, ['학생:mismatch', '호출:ok']],
  ['열 순서가 바뀜', { 학생: ['반', '학년', '번호', '이름', '표시여부'], 호출: C }, ['학생:mismatch', '호출:ok']],
];
for (const [name, existing, expected] of CASES) {
  test(`planInit: ${name}`, () => {
    assert.deepEqual(actions(planInit(existing)), expected);
  });
}

test('planInit: 다른 점을 열 번호와 함께 알린다', () => {
  const p = planInit({ 학생: ['학년', '반', '번호', '성명', '표시여부'], 호출: C })[0];
  assert.deepEqual(p.problems, [{ column: 4, expected: '이름', actual: '성명' }]);
});

test('planInit: 모자란 열과 더 있는 열을 구분해 알린다', () => {
  const short = planInit({ 학생: S.slice(0, 4), 호출: C })[0];
  assert.deepEqual(short.problems, [{ column: 5, expected: '표시여부', actual: '(없음)' }]);
  const extra = planInit({ 학생: [...S, '메모'], 호출: C })[0];
  assert.deepEqual(extra.problems, [{ column: 6, expected: '(없음)', actual: '메모' }]);
});

test('planInit: 모든 열을 텍스트 서식으로 맞춘다 (숫자·날짜 자동 변환 방지)', () => {
  const [students, calls] = planInit(undefined);
  assert.equal(students.textColumns, STUDENT_COLUMNS.length);
  assert.equal(calls.textColumns, CALL_COLUMNS.length);
});

test('planInit: 입력을 바꾸지 않는다', () => {
  const input = Object.freeze({ 학생: Object.freeze([...S]), 호출: null });
  assert.doesNotThrow(() => planInit(input));
});

test('describePlan: 동작마다 문장을 만든다', () => {
  const text = describePlan(planInit({ 학생: ['학년', '반', '번호', '성명', '표시여부'], 호출: null }));
  assert.match(text, /'학생' 시트의 머리글이 다릅니다 \(4번째 열: '이름'이어야 하는데 '성명'\)/);
  assert.match(text, /건드리지 않았습니다/);
  assert.match(text, /'호출' 시트를 만들었습니다/);
  assert.match(describePlan(planInit({ 학생: S, 호출: C })), /이미 맞습니다/);
  assert.match(describePlan(planInit({ 학생: [], 호출: C })), /머리글을 채웠습니다/);
});
