// 명단 파서와 교체 계획 시험. 이름은 모두 가명이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRosterText, validateTarget, rowsToText, planReplace, LIMITS } from './roster-parse.js';

const pairs = (r) => r.rows.map((x) => [x.number, x.name]);

// [이름, 붙여넣은 글, 읽은 행 수, 등록할 행 [번호, 이름], 건너뛴 행의 이유]
const CASES = [
  ['탭으로 나뉜 두 칸', '1\t별하늘\n2\t봄이슬\n3\t숲바람', 3, [[1, '별하늘'], [2, '봄이슬'], [3, '숲바람']], []],
  ['머리글 행은 건너뛴다', '번호\t이름\n1\t별하늘\n2\t봄이슬', 2, [[1, '별하늘'], [2, '봄이슬']], ['header']],
  ['머리글이 영어', 'No\tName\n1\t별하늘', 1, [[1, '별하늘']], ['header']],
  ['머리글이 성명', '번호\t성명\n1\t별하늘', 1, [[1, '별하늘']], ['header']],
  ['제목 행과 머리글', '2026학년도 1학년 3반 명렬표\n번호\t이름\n1\t별하늘', 1, [[1, '별하늘']], ['title', 'header']],
  ['제목 행이 탭 뒤에 빈 칸을 달고 있다', '1학년 3반 명단\t\t\n1\t별하늘', 1, [[1, '별하늘']], ['title']],
  ['합계 행', '1\t별하늘\n2\t봄이슬\n합계\t2', 2, [[1, '별하늘'], [2, '봄이슬']], ['summary']],
  ['합계 행이 둘째 칸에 있다', '1\t별하늘\n\t합계\t1', 1, [[1, '별하늘']], ['summary']],
  ['총 인원 행', '1\t별하늘\n총 1명', 1, [[1, '별하늘']], ['summary']],
  ['남녀 합계 행', '1\t별하늘\n남자\t1\n여자\t0', 1, [[1, '별하늘']], ['summary', 'summary']],
  ['쉼표로 나뉨', '1,별하늘\n2,봄이슬', 2, [[1, '별하늘'], [2, '봄이슬']], []],
  ['공백으로 나뉨 (번호가 먼저)', '1 별하늘\n2 봄이슬', 2, [[1, '별하늘'], [2, '봄이슬']], []],
  ['공백으로 나뉘고 이름 안에 공백이 있다', '1 Amy Lee\n2 봄이슬', 2, [[1, 'Amy Lee'], [2, '봄이슬']], []],
  ['이름이 먼저인 열 순서', '별하늘\t1\n봄이슬\t2', 2, [[1, '별하늘'], [2, '봄이슬']], []],
  ['번호 뒤에 번이 붙음', '1번\t별하늘\n2.\t봄이슬', 2, [[1, '별하늘'], [2, '봄이슬']], []],
  ['이름 앞뒤 공백과 안쪽 중복 공백을 정리한다', '1\t  별하늘  \n2\tAmy   Lee\n3\t봄　이슬', 3, [[1, '별하늘'], [2, 'Amy Lee'], [3, '봄 이슬']], []],
  ['빈 줄과 윈도 줄바꿈', '\r\n1\t별하늘\r\n\r\n2\t봄이슬\r\n', 2, [[1, '별하늘'], [2, '봄이슬']], []],
  ['번호가 뒤섞여 있으면 번호순으로 정렬', '3\t숲바람\n1\t별하늘\n2\t봄이슬', 3, [[1, '별하늘'], [2, '봄이슬'], [3, '숲바람']], []],
  ['셋째 칸 이후는 무시한다 (성별 등)', '1\t별하늘\t여\n2\t봄이슬\t남', 2, [[1, '별하늘'], [2, '봄이슬']], []],
  ['맨 앞에 BOM', '﻿1\t별하늘', 1, [[1, '별하늘']], []],
  ['4글자 이름', '1\t별빛하늘', 1, [[1, '별빛하늘']], []],
  ['= 로 시작하는 이름도 그대로 읽는다 (쓸 때 접두가 막는다)', '1\t=1+1', 1, [[1, '=1+1']], []],
  ['빈 글', '', 0, [], []],
  ['빈 줄뿐', '\n\n  \n', 0, [], []],
  ['글자가 아님', undefined, 0, [], []],
];
for (const [name, text, read, rows, skipped] of CASES) {
  test(`파서: ${name}`, () => {
    const r = parseRosterText(text);
    assert.deepEqual(pairs(r), rows);
    assert.equal(r.readCount, read);
    assert.equal(r.registerCount, rows.length);
    assert.deepEqual(r.skipped.map((s) => s.reason), skipped);
    assert.deepEqual(r.problems, []);
  });
}

// [이름, 글, 읽은 행 수, 등록할 행 수, 문제 코드들 (줄 번호 오름차순)]
const PROBLEMS = [
  ['번호 중복: 둘 다 등록하지 않는다', '1\t별하늘\n2\t봄이슬\n2\t숲바람\n3\t달빛', 4, 2, ['duplicate_number']],
  ['번호 세 번 중복', '1\t가\n1\t나\n1\t다', 3, 0, ['duplicate_number']],
  ['빈 이름', '1\t별하늘\n2\t\n3\t숲바람', 3, 2, ['empty_name']],
  ['번호만 있는 줄', '1\t별하늘\n2', 2, 1, ['empty_name']],
  ['번호 누락', '1\t별하늘\n\t봄이슬\n3\t숲바람', 3, 2, ['missing_number']],
  ['번호 누락: 이름만 있는 줄', '별하늘', 1, 0, ['missing_number']],
  ['번호가 범위 밖', '0\t별하늘\n100\t봄이슬\n1\t숲바람', 3, 1, ['bad_number', 'bad_number']],
  ['5자리 학번은 번호가 아니다 (파일 올리기에서 다룬다)', '10101\t별하늘', 1, 0, ['bad_number']],
  ['여러 문제가 한꺼번에', '1\t별하늘\n1\t봄이슬\n2\t\n\t숲바람\n3\t달빛', 5, 1, ['duplicate_number', 'empty_name', 'missing_number']],
];
for (const [name, text, read, register, codes] of PROBLEMS) {
  test(`파서 문제: ${name}`, () => {
    const r = parseRosterText(text);
    assert.equal(r.readCount, read);
    assert.equal(r.registerCount, register);
    assert.deepEqual(r.problems.map((p) => p.code), codes);
    assert.ok(r.problems.every((p) => typeof p.message === 'string' && p.message !== '' && Number.isInteger(p.line)));
    assert.ok(r.readCount >= r.registerCount);
  });
}

test('파서 문제: 줄 번호는 1부터 센 원래 줄이다 (빈 줄·머리글 포함)', () => {
  const r = parseRosterText('번호\t이름\n\n1\t별하늘\n2\t\n3\t숲바람\n3\t달빛');
  assert.deepEqual(r.problems.map((p) => [p.code, p.line]), [['empty_name', 4], ['duplicate_number', 5]]);
  assert.deepEqual(r.problems[1].lines, [5, 6]);
  assert.equal(r.problems[1].count, 2);
  assert.deepEqual(r.problems[1].names, ['숲바람', '달빛']);
});

test('파서 문제: 문장에 번호와 이름이 들어 있다', () => {
  const r = parseRosterText('2\t별하늘\n2\t봄이슬\n3\t');
  assert.match(r.problems[0].message, /2번이 2줄에 겹칩니다/);
  assert.match(r.problems[1].message, /3번의 이름이 비어 있습니다/);
});

test('파서: 번호 중복으로 빠진 번호는 등록할 행에도 읽은 행 수에는 센다', () => {
  const r = parseRosterText('1\t별하늘\n1\t봄이슬\n2\t숲바람');
  assert.equal(r.readCount, 3);
  assert.equal(r.registerCount, 1);
  assert.deepEqual(pairs(r), [[2, '숲바람']]);
});

test('파서: 등록할 행에 원래 줄 번호가 붙는다', () => {
  const r = parseRosterText('번호\t이름\n1\t별하늘');
  assert.deepEqual(r.rows, [{ number: 1, name: '별하늘', line: 2 }]);
});

test('파서: 같은 입력을 두 번 읽어도 같다 (입력을 바꾸지 않는다)', () => {
  const text = '1\t별하늘\n1\t봄이슬';
  assert.deepEqual(parseRosterText(text), parseRosterText(text));
});

test('rowsToText: 표를 붙여넣기 글로 바꾸면 같은 결과로 읽힌다 (파일 올리기에서 재사용)', () => {
  const table = [['번호', '이름'], [1, '별하늘'], [2, '봄이슬']];
  assert.equal(rowsToText(table), '번호\t이름\n1\t별하늘\n2\t봄이슬');
  assert.deepEqual(pairs(parseRosterText(rowsToText(table))), [[1, '별하늘'], [2, '봄이슬']]);
});

// [학년, 반, 통과 여부]
const TARGETS = [
  [1, 1, true], ['2', ' 3 ', true], [3, 99, true],
  [0, 1, false], [4, 1, false], [1, 0, false], [1, 100, false],
  [1.5, 1, false], ['a', 1, false], [undefined, 1, false], [1, null, false], ['-1', 1, false],
];
for (const [g, c, ok] of TARGETS) {
  test(`validateTarget(${JSON.stringify(g)}, ${JSON.stringify(c)}) → ${ok}`, () => {
    const r = validateTarget(g, c);
    assert.equal(r.ok, ok);
    if (ok) assert.deepEqual([r.grade, r.class], [Number(String(g).trim()), Number(String(c).trim())]);
    else assert.equal(r.error, 'bad_request');
  });
}

test('LIMITS는 바꿀 수 없다', () => {
  assert.throws(() => { 'use strict'; LIMITS.MAX_GRADE = 9; });
});

// ---------- 교체 계획 ----------
const existing = [
  [1, 1, 1, '별하늘', 'Y'],
  [1, 1, 2, '봄이슬', 'Y'],
  [1, 2, 1, '숲바람', 'Y'],
  [2, 1, 1, '달빛', 'N'],
  [1, 1, 3, '구름', 'N'],
];
const next = [{ number: 2, name: '새벽' }, { number: 1, name: '노을' }];

test('교체: 그 학급의 기존 줄만 바뀌고 다른 학급은 그대로다', () => {
  const p = planReplace(existing, { grade: 1, class: 1 }, next);
  assert.deepEqual(p.rows, [
    [1, 2, 1, "'숲바람", 'Y'],
    [2, 1, 1, "'달빛", 'N'],
    [1, 1, 1, "'노을", 'Y'],
    [1, 1, 2, "'새벽", 'Y'],
  ]);
  assert.deepEqual([p.replaced, p.added, p.kept, p.clearCount], [3, 2, 2, 1]);
});

test('교체: 다른 학급의 표시여부(N)와 순서가 보존된다', () => {
  const p = planReplace(existing, { grade: 1, class: 2 }, [{ number: 1, name: '새벽' }]);
  assert.deepEqual(p.rows.slice(0, 4).map((r) => [r[0], r[1], r[2], r[4]]), [[1, 1, 1, 'Y'], [1, 1, 2, 'Y'], [2, 1, 1, 'N'], [1, 1, 3, 'N']]);
  assert.equal(p.replaced, 1);
});

test('교체: 처음 등록하는 학급이면 바뀌는 줄이 없고 맨 뒤에 붙는다', () => {
  const p = planReplace(existing, { grade: 3, class: 7 }, [{ number: 1, name: '새벽' }]);
  assert.equal(p.replaced, 0);
  assert.equal(p.kept, 5);
  assert.deepEqual(p.rows.at(-1), [3, 7, 1, "'새벽", 'Y']);
  assert.equal(p.clearCount, 0);
});

test('교체: 빈 시트에 처음 쓴다', () => {
  const p = planReplace([], { grade: 1, class: 1 }, next);
  assert.deepEqual(p.rows.map((r) => r[2]), [1, 2]);
  assert.deepEqual([p.replaced, p.kept, p.clearCount], [0, 0, 0]);
});

test('교체: 글자로 온 학년·반도 같은 학급으로 본다', () => {
  const p = planReplace([['1', '1', '1', '별하늘', 'Y'], ['1', '2', '1', '봄이슬', 'Y']], { grade: 1, class: 1 }, [{ number: 1, name: '노을' }]);
  assert.equal(p.replaced, 1);
  assert.deepEqual(p.rows[0], ['1', '2', '1', "'봄이슬", 'Y']);
});

test('교체: 빈 줄은 빠지고 지울 줄 수에 센다', () => {
  const p = planReplace([[1, 1, 1, '별하늘', 'Y'], ['', '', '', '', ''], [1, 2, 1, '숲바람', 'Y']], { grade: 1, class: 1 }, [{ number: 1, name: '노을' }]);
  assert.equal(p.rows.length, 2);
  assert.equal(p.clearCount, 1);
});

test('교체: 이름 칸이 비어 있는 다른 학급 줄에는 접두를 붙이지 않는다', () => {
  const p = planReplace([[1, 2, 5, '', 'Y']], { grade: 1, class: 1 }, [{ number: 1, name: '노을' }]);
  assert.equal(p.rows[0][3], '');
});

test('교체: 이름은 쓰기 규칙대로 작은따옴표가 붙고 =로 시작하는 이름도 마찬가지다', () => {
  const p = planReplace([], { grade: 1, class: 1 }, [{ number: 1, name: '=1+1' }]);
  assert.equal(p.rows[0][3], "'=1+1");
});

test('교체: 입력 배열을 바꾸지 않는다', () => {
  const copy = JSON.parse(JSON.stringify(existing));
  planReplace(existing, { grade: 1, class: 1 }, next);
  assert.deepEqual(existing, copy);
});

// ---------- 알림(notices): 등록은 하지만 눈으로 볼 이름 (이슈 #17) ----------
// [이름, 붙여넣은 글, 기대 [번호, 코드]]
const NOTICE_CASES = [
  ['이름 안의 공백 (연속 공백은 하나로 줄어 등록)', '1\t별  하늘', [[1, 'space_in_name']]],
  ['4글자 한글 이름', '1\t별빛하늘', [[1, 'long_name']]],
  ['3글자 이름은 알리지 않는다', '1\t별하늘', []],
  ['로마자 이름', '1\tSooni', [[1, 'latin_name']]],
  ['로마자에 공백이 있으면 둘 다', '1\tBom Iseul', [[1, 'space_in_name'], [1, 'latin_name']]],
  ['공백을 빼고 4글자 이상인 한글 이름은 둘 다', '1\t별 빛하늘', [[1, 'space_in_name'], [1, 'long_name']]],
  ['번호 중복으로 빠지는 행은 알리지 않는다', '1\tBom Iseul\n1\t별하늘', []],
  ['빈 이름과 합계도 알리지 않는다', '1\t\n합계\t1', []],
];
for (const [name, text, expected] of NOTICE_CASES) {
  test(`알림: ${name}`, () => {
    const r = parseRosterText(text);
    assert.deepEqual(r.notices.map((n) => [n.number, n.code]), expected);
    assert.ok(r.notices.every((n) => n.message.includes(String(n.number))));
    assert.equal(r.registerCount, r.rows.length, '알림은 등록할 행 수를 줄이지 않는다');
  });
}
