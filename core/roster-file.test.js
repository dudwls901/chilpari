// 명단 파일 올리기: 학년·반 찾기와 묶음 나누기 시험. 이름은 모두 가명이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { classFromName, decodeStudentId, detectGroups, readUpload, FILE_LIMITS } from './roster-file.js';
import { makeXlsx, makeZip } from '../tools/make-samples.mjs';

const inflate = async (b) => new Uint8Array(inflateRawSync(b));
const u8 = (b) => new Uint8Array(b);
const sheet = (name, rows) => ({ name, rows });
const summary = (groups) => groups.map((g) => [g.grade, g.class, g.source, g.readCount]);

// [이름, 입력, 기대]
const NAME_CASES = [
  ['1-1', { grade: 1, class: 1 }], ['3-12', { grade: 3, class: 12 }], ['2_4', { grade: 2, class: 4 }], ['1.3', { grade: 1, class: 3 }],
  ['1학년 3반', { grade: 1, class: 3 }], ['1학년3반', { grade: 1, class: 3 }], ['명렬표_2학년 5반', { grade: 2, class: 5 }],
  ['1-3반', { grade: 1, class: 3 }], ['2 - 1', { grade: 2, class: 1 }], ['4-1', null], ['0-1', null], ['1-0', null], ['1-100', null],
  ['전교', null], ['Sheet1', null], ['2026-03', null], ['', null], [undefined, null],
];
for (const [name, expected] of NAME_CASES) test(`탭·파일 이름 ${JSON.stringify(name)} → ${JSON.stringify(expected)}`, () => assert.deepEqual(classFromName(name), expected));

// [학번, 기대]
const ID_CASES = [
  ['10101', { grade: 1, class: 1, number: 1 }], ['20325', { grade: 2, class: 3, number: 25 }], ['31299', { grade: 3, class: 12, number: 99 }],
  [' 10101 ', { grade: 1, class: 1, number: 1 }], ['10100', null], ['10001', null], ['40101', null], ['00101', null], ['1101', null], ['101010', null], ['1010a', null], ['', null],
];
for (const [id, expected] of ID_CASES) test(`학번 ${JSON.stringify(id)} → ${JSON.stringify(expected)}`, () => assert.deepEqual(decodeStudentId(id), expected));

// ---------- 찾는 규칙 ----------
const STUDENTS = [['1', '별하늘'], ['2', '봄이슬'], ['3', '숲바람']];

test('1. 열: 학년·반 열(비어 있으면 위 칸 값을 이어 씀)로 학급을 나누고, 합계 행은 앞 학급에 붙어 건너뛴다', () => {
  const rows = [['학년', '반', '번호', '이름'], ['1', '1', '1', '별하늘'], ['', '', '2', '봄이슬'], ['', '2', '1', '숲바람'], ['2', '1', '1', '들온'], ['합계', '', '', '4']];
  const { groups } = detectGroups([sheet('전교', rows)]);
  assert.deepEqual(summary(groups), [[1, 1, 'columns', 2], [1, 2, 'columns', 1], [2, 1, 'columns', 1]]);
  assert.equal(groups[2].text, '1\t들온\n합계\t4');
});

test('1. 열: 열 순서가 달라도 머리글 이름으로 찾고, "1학년"처럼 쓴 칸도 받는다', () => {
  const rows = [['번호', '이름', '반', '학년'], ['1', '별하늘', '3반', '2학년']];
  assert.deepEqual(summary(detectGroups([sheet('x', rows)]).groups), [[2, 3, 'columns', 1]]);
});

test('1. 열: 학년·반을 알 수 없는 줄은 빼고 알린다', () => {
  const rows = [['학년', '반', '번호', '이름'], ['', '', '1', '별하늘'], ['9', '1', '2', '봄이슬'], ['1', '1', '3', '숲바람']];
  const { groups, notes } = detectGroups([sheet('x', rows)]);
  assert.deepEqual(summary(groups), [[1, 1, 'columns', 1]]);
  assert.match(notes.join('\n'), /2줄은 뺐습니다/);
});

test('2. 제목 행: 한 학급', () => {
  const rows = [['2026학년도 1학년 3반 명렬표', '', ''], ['번호', '이름', '성별'], ['1', '별하늘', '여'], ['2', '봄이슬', '남']];
  const { groups } = detectGroups([sheet('Sheet1', rows)]);
  assert.deepEqual(summary(groups), [[1, 3, 'title', 2]]);
  assert.equal(groups[0].text, '1\t별하늘\n2\t봄이슬', '성별 열은 쓰지 않는다');
});

test('2. 제목 행이 탭 이름보다 앞선다', () => {
  const rows = [['2학년 5반'], ['1', '별하늘']];
  assert.deepEqual(summary(detectGroups([sheet('1-1', rows)]).groups), [[2, 5, 'title', 1]]);
});

test('2. 제목 행: 한 시트의 반 블록 (블록마다 머리글, 사이의 빈 줄)', () => {
  const rows = [['1학년 1반'], ['번호', '이름'], ['1', '별하늘'], ['2', '봄이슬'], [''], ['1학년 2반'], ['번호', '이름'], ['1', '숲바람'], ['합계', '1']];
  const { groups } = detectGroups([sheet('명렬표', rows)]);
  assert.deepEqual(summary(groups), [[1, 1, 'title', 2], [1, 2, 'title', 1]]);
  assert.equal(groups[1].text, '1\t숲바람\n합계\t1');
});

test('2. 제목 행: 학생 줄은 제목으로 보지 않는다 (칸이 많이 찬 줄)', () => {
  const rows = [['1', '별하늘', '1학년', '3반']];
  assert.equal(detectGroups([sheet('1-1', rows)]).groups[0].source, 'sheetName');
});

test('3. 5자리 학번: 학년·반·번호로 나뉘고 한 시트에서 여러 학급이 된다', () => {
  const rows = [['학번', '이름'], ['10101', '별하늘'], ['10102', '봄이슬'], ['20301', '숲바람'], ['합계', '3']];
  const { groups } = detectGroups([sheet('학번', rows)]);
  assert.deepEqual(summary(groups), [[1, 1, 'studentId', 2], [2, 3, 'studentId', 1]]);
  assert.equal(groups[0].text, '1\t별하늘\n2\t봄이슬');
  assert.equal(groups[1].text, '1\t숲바람\n합계\t3', '합계 줄은 앞 학급에 붙는다');
});

test('3. 5자리 학번이 아닌 번호가 더 많으면 학번으로 보지 않는다', () => {
  const rows = [['1', 'a'], ['2', 'b'], ['3', 'c'], ['10101', 'd']];
  assert.equal(detectGroups([sheet('x', rows)]).groups[0].source, null);
});

test('3. 5자리인데 해석할 수 없는 학번은 빼고 알린다', () => {
  const rows = [['학번', '이름'], ['10101', '별하늘'], ['49901', '봄이슬']];
  const { groups, notes } = detectGroups([sheet('x', rows)]);
  assert.deepEqual(summary(groups), [[1, 1, 'studentId', 1]]);
  assert.match(notes.join(''), /1줄은 뺐습니다/);
});

test('4. 탭 이름 (파일이면 파일 이름)', () => {
  assert.deepEqual(summary(detectGroups([sheet('2-4', STUDENTS)]).groups), [[2, 4, 'sheetName', 3]]);
  assert.deepEqual(summary(detectGroups([sheet('1학년 2반', STUDENTS)], 'fileName').groups), [[1, 2, 'fileName', 3]]);
});

test('5. 못 찾으면 학년·반이 null이다 (창에서 직접 지정)', () => {
  assert.deepEqual(summary(detectGroups([sheet('Sheet1', STUDENTS)]).groups), [[null, null, null, 3]]);
});

test('머리글이 번호·이름 열을 가리키면 그 열을 쓴다 (성별이 앞에 있어도)', () => {
  const rows = [['성별', '번호', '이름'], ['여', '1', '별하늘'], ['남', '2', '봄이슬']];
  assert.equal(detectGroups([sheet('1-1', rows)]).groups[0].text, '1\t별하늘\n2\t봄이슬');
});

test('머리글이 없으면 첫 두 칸, 한 칸짜리 줄은 그대로 둔다', () => {
  assert.equal(detectGroups([sheet('1-1', [['1', '별하늘', '여'], ['2', '봄이슬', '남']])]).groups[0].text, '1\t별하늘\n2\t봄이슬');
  assert.equal(detectGroups([sheet('1-1', [['1 별하늘'], ['2 봄이슬']])]).groups[0].text, '1 별하늘\n2 봄이슬');
});

test('번호가 있는 줄이 없는 탭은 명단이 아니다 (안내 문구 탭)', () => {
  const { groups, notes } = detectGroups([sheet('1-1', STUDENTS), sheet('안내', [['가명 샘플입니다']]), sheet('빈 탭', [])]);
  assert.deepEqual(summary(groups), [[1, 1, 'sheetName', 3]]);
  assert.equal(notes.length, 2);
  assert.match(notes[0], /'안내'/);
});

test('번호만 중복·이름만 비어 문제가 있는 탭도 명단으로 본다 (문제는 미리보기가 알린다)', () => {
  const { groups } = detectGroups([sheet('1-1', [['1', '가'], ['1', '나'], ['2', '']])]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].problemCount, 2);
  assert.equal(groups[0].registerCount, 0);
});

test('묶음은 학년·반 순서로 정렬되고(못 찾은 것은 맨 뒤) id가 붙는다', () => {
  const { groups } = detectGroups([sheet('Sheet9', STUDENTS), sheet('2-1', STUDENTS), sheet('1-2', STUDENTS), sheet('1-1', STUDENTS)]);
  assert.deepEqual(groups.map((g) => [g.grade, g.class, g.id]), [[1, 1, 0], [1, 2, 1], [2, 1, 2], [null, null, 3]]);
});

test('묶음에 읽은 행 수·등록할 행 수·문제 수가 들어 있다', () => {
  const g = detectGroups([sheet('1-1', [['1', '별하늘'], ['2', '봄이슬'], ['2', '숲바람'], ['3', '들온']])]).groups[0];
  assert.deepEqual([g.readCount, g.registerCount, g.problemCount], [4, 2, 1]);
});

test('붙여넣기 글이 너무 길면 tooLong으로 알린다', () => {
  const rows = Array.from({ length: 3000 }, (_, i) => [String(i % 99 + 1), '별하늘별하늘']);
  assert.equal(detectGroups([sheet('1-1', rows)]).groups[0].tooLong, true);
  assert.equal(detectGroups([sheet('1-1', STUDENTS)]).groups[0].tooLong, false);
});

test('학급이 너무 많으면 앞에서 자르고 알린다', () => {
  const sheets = Array.from({ length: FILE_LIMITS.MAX_GROUPS + 3 }, (_, i) => sheet(`T${i}`, STUDENTS));
  const { groups, notes } = detectGroups(sheets);
  assert.equal(groups.length, FILE_LIMITS.MAX_GROUPS);
  assert.match(notes.at(-1), /앞의 120개/);
});

test('잘린 시트는 알린다', () => {
  assert.match(detectGroups([{ ...sheet('1-1', STUDENTS), truncated: true }]).notes.join(''), /일부만 읽었습니다/);
});

// ---------- readUpload ----------
const code = async (bytes, name = 'f') => {
  try { await readUpload(bytes, name, { inflate }); } catch (e) { return e.code; }
  return 'no error';
};

test('readUpload 오류: 빈 파일, 너무 큰 파일, 예전 xls, 글자가 아닌 파일, xlsx가 아닌 zip', async () => {
  assert.equal(await code(new Uint8Array(0)), 'empty');
  assert.equal(await code('x'), 'empty');
  assert.equal(await code(new Uint8Array(FILE_LIMITS.MAX_FILE_BYTES + 1)), 'too_big');
  assert.equal(await code(u8([0xd0, 0xcf, 0x11, 0xe0, 0, 0])), 'xls_old');
  assert.equal(await code(u8([0x25, 0x50, 0x44, 0x46, 0, 0, 1, 2])), 'unsupported_type', 'NUL이 든 바이너리');
  assert.equal(await code(u8(makeZip([{ name: 'a.txt', data: Buffer.from('x') }]))), 'not_xlsx');
});

test('readUpload: UTF-16 글자 파일은 NUL이 있어도 받는다', async () => {
  const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('1\t별하늘\n2\t봄이슬', 'utf16le')]);
  const r = await readUpload(u8(bytes), '1-1.txt', { inflate });
  assert.equal(r.encoding, 'utf-16le');
  assert.deepEqual(summary(r.groups), [[1, 1, 'fileName', 2]]);
});

test('readUpload: xlsx는 inflate를 바깥에서 받는다 (없으면 no_inflate)', async () => {
  const xlsx = u8(makeXlsx([{ name: '1-1', rows: [['1', '별하늘']] }]));
  assert.equal((await readUpload(xlsx, 'a.xlsx', { inflate })).kind, 'xlsx');
  await assert.rejects(readUpload(xlsx, 'a.xlsx', {}), (e) => e.code === 'no_inflate');
});

test('readUpload: 확장자가 아니라 내용(PK)으로 xlsx를 알아본다', async () => {
  const xlsx = u8(makeXlsx([{ name: '2-2', rows: [['1', '별하늘']] }]));
  assert.deepEqual(summary((await readUpload(xlsx, '이름이 csv.csv', { inflate })).groups), [[2, 2, 'sheetName', 1]]);
});
