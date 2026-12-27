// core/seat-paste.js 시험 (자리표 붙여넣기, docs/design-seat-layout.md 6장). 표 기반. 이름은 가명만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitTable, parseCellText, parseSeatPaste, describePasteIssue, describePasteError } from './seat-paste.js';
import { GAP, SEAT_MAX } from './seat-layout.js';

const G = GAP;
const ROSTER = [
  { number: 1, name: '별하율' }, { number: 2, name: '숲서윤' }, { number: 3, name: '솔민준' },
  { number: 4, name: '봄지아' }, { number: 5, name: '가명 같음' }, { number: 6, name: '가명같음' },
];

test('splitTable: 탭·줄바꿈, 엑셀 따옴표 칸, 끝 줄바꿈 (표)', () => {
  const table = [
    ['한 칸', 'a', [['a']]],
    ['탭과 줄', 'a\tb\nc\td', [['a', 'b'], ['c', 'd']]],
    ['윈도 줄바꿈과 끝 줄바꿈', 'a\tb\r\nc\td\r\n', [['a', 'b'], ['c', 'd']]],
    ['빈 칸', 'a\t\tb', [['a', '', 'b']]],
    ['따옴표 칸 안 줄바꿈', '"3\n별하율"\tb', [['3\n별하율', 'b']]],
    ['따옴표 두 개', '"가""나"', [['가"나']]],
    ['닫히지 않은 따옴표는 글자로', '"가\tb', [['"가', 'b']]],
    ['빈 글', '', []],
  ];
  for (const [name, text, want] of table) assert.deepEqual(splitTable(text), want, name);
});

test('parseCellText: 이름·번호·번호 이름 (표)', () => {
  const table = [
    ['별하율', { number: null, name: '별하율' }],
    ['3', { number: 3, name: '' }],
    ['3 별하율', { number: 3, name: '별하율' }],
    ['3번 별하율', { number: 3, name: '별하율' }],
    ['3.별하율', { number: 3, name: '별하율' }],
    ['3) 별하율', { number: 3, name: '별하율' }],
    ['별하율(3)', { number: 3, name: '별하율' }],
    ['별하율 3번', { number: 3, name: '별하율' }],
    ['  3   별 하율 ', { number: 3, name: '별 하율' }],
  ];
  for (const [text, want] of table) assert.deepEqual(parseCellText(text), want, text);
});

test('parseSeatPaste: 엑셀 자리표를 명단에 맞춘다', () => {
  const text = ['\t교탁\t', '별하율\t숲서윤\t\t3 솔민준', '4\t\t\t빈자리', ''].join('\n');
  const r = parseSeatPaste(text, ROSTER);
  assert.equal(r.ok, true);
  assert.deepEqual(r.layout, { rows: 2, cols: 4, cells: [1, 2, G, 3, 4, G, G, 0] });
  assert.deepEqual(r.issues, []);
  assert.equal(r.placed, 4);
  assert.equal(r.flipped, false);
});

test('parseSeatPaste: 못 맞춘 칸·동명이인·겹침·이름 다름 (표)', () => {
  const table = [
    ['없는 이름', '없는이름', [0], [['not_found', '없는이름']]],
    ['없는 번호', '99', [0], [['not_found', '99']]],
    ['띄어쓰기만 다른 동명이인', '가명같음', [0], [['ambiguous', '가명같음']]],
    ['번호로 동명이인 가르기', '6 가명같음', [6], []],
    ['한 학생이 두 칸', '별하율\t1', [1, 0], [['duplicate', '1']]],
    ['이름이 달라 번호로', '2 숲서은', [2], [['name_differs', '2 숲서은']]],
    ['번호만', '4', [4], []],
    ['띄어쓰기 무시', '별 하율', [1], []],
  ];
  for (const [name, text, cells, issues] of table) {
    const r = parseSeatPaste(text, ROSTER);
    assert.deepEqual(r.layout.cells, cells, name);
    assert.deepEqual(r.issues.map((i) => [i.reason, i.text]), issues, name);
  }
});

test('parseSeatPaste: 교탁 줄이 아래면 180도 돌린다, 둘레의 빈 줄·칸은 잘라 낸다', () => {
  const text = ['', '\t\t', '\t별하율\t숲서윤', '\t솔민준\t', '\t[교탁]\t'].join('\n');
  const r = parseSeatPaste(text, ROSTER);
  assert.equal(r.flipped, true);
  assert.deepEqual(r.layout, { rows: 2, cols: 2, cells: [G, 3, 2, 1] });
});

test('parseSeatPaste: 가운데 빈 줄은 통로로 남는다, 병합 칸은 빈 공간', () => {
  const r = parseSeatPaste('별하율\t숲서윤\n\t\n솔민준\t', ROSTER);
  assert.deepEqual(r.layout, { rows: 3, cols: 2, cells: [1, 2, G, G, 3, G] });
});

test('parseSeatPaste: 비었거나 너무 크면 실패', () => {
  assert.deepEqual(parseSeatPaste('', ROSTER), { ok: false, error: 'empty' });
  assert.deepEqual(parseSeatPaste('\t\n교탁', ROSTER), { ok: false, error: 'empty' });
  const wide = new Array(SEAT_MAX + 1).fill('1').join('\t');
  assert.deepEqual(parseSeatPaste(wide, ROSTER), { ok: false, error: 'too_big_grid', rows: 1, cols: SEAT_MAX + 1 });
  assert.match(describePasteError({ error: 'too_big_grid', rows: 1, cols: 13 }), /13칸/);
  assert.match(describePasteError({ error: 'empty' }), /비어 있습니다/);
});

test('describePasteIssue: 위치와 까닭', () => {
  assert.equal(describePasteIssue({ row: 2, col: 3, text: '없는이름', reason: 'not_found' }), '앞에서 2째 줄 왼쪽에서 3째 칸 "없는이름": 명단에서 찾지 못해 빈 자리로 둡니다');
  assert.match(describePasteIssue({ row: 1, col: 1, text: 'x', reason: 'ambiguous' }), /번호를 함께/);
});
