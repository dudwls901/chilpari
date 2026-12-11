import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, parseCount, planRoster, generateRoster } from './pseudonym.js';

// 우리나라에서 흔히 쓰는 성씨(이 글자로 시작하는 가명이 나오면 안 된다). 시험용으로 넉넉하게 적었다.
const REAL_SURNAMES = '김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민나진지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용예경봉사부가라';

test('기본값은 23학급 × 26명', () => {
  assert.equal(LIMITS.DEFAULT_CLASSES, 23);
  assert.equal(LIMITS.DEFAULT_PER_CLASS, 26);
});

// [입력 글, 기본값, 기대]
const PARSE = [
  ['23', 5, 23],
  [' 7 ', 5, 7],
  ['', 5, 5],
  ['   ', 5, 5],
  [undefined, 5, 5],
  ['abc', 5, null],
  ['2.5', 5, null],
  ['-3', 5, null],
  ['1e3', 5, null],
];
for (const [text, def, expected] of PARSE) {
  test(`parseCount: ${JSON.stringify(text)} → ${expected}`, () => assert.equal(parseCount(text, def), expected));
}

// [이름, 입력, 오류가 있는지]
const PLAN = [
  ['기본값', { classCount: 23, perClass: 26 }, false],
  ['최소', { classCount: 1, perClass: 1 }, false],
  ['최대', { classCount: 60, perClass: 45 }, false],
  ['학급 수 0', { classCount: 0, perClass: 26 }, true],
  ['학급 수 61', { classCount: 61, perClass: 26 }, true],
  ['인원 0', { classCount: 23, perClass: 0 }, true],
  ['인원 46', { classCount: 23, perClass: 46 }, true],
  ['소수', { classCount: 2.5, perClass: 26 }, true],
  ['글자', { classCount: '23', perClass: 26 }, true],
  ['없음', { classCount: undefined, perClass: undefined }, true],
];
for (const [name, input, bad] of PLAN) {
  test(`planRoster: ${name}`, () => assert.equal(planRoster(input).ok, !bad));
}

test('planRoster: 오류 문장에 허용 범위가 들어 있다', () => {
  assert.match(planRoster({ classCount: 0, perClass: 26 }).error, /1~60/);
  assert.match(planRoster({ classCount: 23, perClass: 99 }).error, /1~45/);
});

// 학급을 학년에 나누는 방식 [학급 수, 학년별 학급 수]
const LAYOUT = [
  [23, [8, 8, 7]],
  [24, [8, 8, 8]],
  [3, [1, 1, 1]],
  [2, [1, 1, 0]],
  [1, [1, 0, 0]],
  [10, [4, 3, 3]],
];
for (const [count, perGrade] of LAYOUT) {
  test(`학급 배치: ${count}학급 → 학년별 ${perGrade.join('·')}`, () => {
    const { classes } = planRoster({ classCount: count, perClass: 1 });
    const counts = [1, 2, 3].map((g) => classes.filter((c) => c.grade === g).length);
    assert.deepEqual(counts, perGrade);
    assert.equal(classes.length, count);
    for (const g of [1, 2, 3]) {
      assert.deepEqual(classes.filter((c) => c.grade === g).map((c) => c.class), Array.from({ length: perGrade[g - 1] }, (_, i) => i + 1), '반 번호는 1부터 이어진다');
    }
  });
}

const roster = generateRoster({ classCount: 23, perClass: 26, seed: 12345 });

test('23학급 × 26명 = 598명', () => assert.equal(roster.length, 598));

test('항목 모양: 학년·반·번호는 정수, 이름은 글자 3개, 표시여부는 Y', () => {
  for (const r of roster) {
    assert.ok(Number.isInteger(r.grade) && r.grade >= 1 && r.grade <= 3);
    assert.ok(Number.isInteger(r.class) && r.class >= 1);
    assert.ok(Number.isInteger(r.number) && r.number >= 1 && r.number <= 26);
    assert.equal([...r.name].length, 3, r.name);
    assert.equal(r.visible, 'Y');
  }
});

test('번호는 학급마다 1부터 26까지 빠짐없이', () => {
  const byClass = new Map();
  for (const r of roster) {
    const k = `${r.grade}-${r.class}`;
    byClass.set(k, [...(byClass.get(k) ?? []), r.number]);
  }
  assert.equal(byClass.size, 23);
  for (const [k, numbers] of byClass) assert.deepEqual(numbers, Array.from({ length: 26 }, (_, i) => i + 1), k);
});

test('한 학급 안에서 이름이 겹치지 않는다', () => {
  const byClass = new Map();
  for (const r of roster) {
    const k = `${r.grade}-${r.class}`;
    const set = byClass.get(k) ?? new Set();
    assert.ok(!set.has(r.name), `${k}반 ${r.name} 중복`);
    set.add(r.name);
    byClass.set(k, set);
  }
});

test('성 자리에 실제 성씨로 쓰이는 글자가 오지 않는다 (실제 학생과 겹치지 않게)', () => {
  for (const r of roster) assert.ok(!REAL_SURNAMES.includes(r.name[0]), `${r.name}의 성 '${r.name[0]}'`);
});

test('가장 큰 입력(60학급 × 45명)에서도 이름이 겹치지 않고 끝난다', () => {
  const big = generateRoster({ classCount: 60, perClass: 45, seed: 1 });
  assert.equal(big.length, 2700);
  const keys = new Set(big.map((r) => `${r.grade}-${r.class}-${r.name}`));
  assert.equal(keys.size, 2700);
});

test('같은 seed면 같은 명단, 다른 seed면 다른 명단', () => {
  const again = generateRoster({ classCount: 23, perClass: 26, seed: 12345 });
  assert.deepEqual(again, roster);
  const other = generateRoster({ classCount: 23, perClass: 26, seed: 54321 });
  assert.notDeepEqual(other.map((r) => r.name), roster.map((r) => r.name));
});

test('seed가 없어도 동작한다', () => {
  assert.equal(generateRoster({ classCount: 1, perClass: 3 }).length, 3);
});

test('잘못된 입력이면 오류를 던진다', () => {
  assert.throws(() => generateRoster({ classCount: 0, perClass: 26, seed: 1 }), /학급 수/);
});
