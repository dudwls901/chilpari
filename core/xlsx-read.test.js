// xlsx 읽기 시험. 시험용 xlsx는 tools/make-samples.mjs의 makeXlsx(공유 문자열)와 손으로 만든 XML(그 밖의 칸 종류)로 만든다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { readXlsx, parseCellRef, parseRange, XLSX_LIMITS } from './xlsx-read.js';
import { makeXlsx, makeZip } from '../tools/make-samples.mjs';

const inflate = async (b) => new Uint8Array(inflateRawSync(b));
const read = (buf) => readXlsx(new Uint8Array(buf), inflate);

// [참조, 기대]
const REFS = [['A1', { row: 0, col: 0 }], ['B3', { row: 2, col: 1 }], ['Z1', { row: 0, col: 25 }], ['AA10', { row: 9, col: 26 }], ['ab2', { row: 1, col: 27 }], ['1A', null], ['', null], ['A', null], ['A0', { row: -1, col: 0 }]];
for (const [ref, expected] of REFS) test(`칸 참조 ${JSON.stringify(ref)}`, () => assert.deepEqual(parseCellRef(ref), expected));

test('범위 참조: 칸 하나, 거꾸로 쓴 범위, 잘못된 범위', () => {
  assert.deepEqual(parseRange('B2'), { r1: 1, c1: 1, r2: 1, c2: 1 });
  assert.deepEqual(parseRange('A2:A27'), { r1: 1, c1: 0, r2: 26, c2: 0 });
  assert.deepEqual(parseRange('C3:A1'), { r1: 0, c1: 0, r2: 2, c2: 2 });
  assert.equal(parseRange('A1:??'), null);
});

test('공유 문자열·숫자·여러 시트·시트 이름·빈 칸', async () => {
  const { sheets } = await read(makeXlsx([
    { name: '1-1', rows: [['번호', '이름'], [1, '별하늘'], [2, null, 'x'], [], [10101, '봄이슬']] },
    { name: '둘째 & 시트', rows: [['a']] },
  ]));
  assert.deepEqual(sheets.map((s) => s.name), ['1-1', '둘째 & 시트']);
  assert.deepEqual(sheets[0].rows, [['번호', '이름'], ['1', '별하늘'], ['2', '', 'x'], [], ['10101', '봄이슬']]);
  assert.equal(sheets[0].truncated, false);
});

// 손으로 만든 xlsx: 시트 XML의 <c> 조각을 넣는다
function handmade({ cells, extraSheet = '', shared = '', sheetAttrs = '', rels = null, merges = '' }) {
  const enc = (s) => Buffer.from(s, 'utf8');
  const files = [
    ['xl/workbook.xml', `<workbook xmlns:r="x"><sheets><sheet name="S1" sheetId="1" r:id="rId1"${sheetAttrs}/>${extraSheet}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', rels ?? '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>'],
    ['xl/worksheets/sheet1.xml', `<worksheet><sheetData>${cells}</sheetData>${merges}</worksheet>`],
    ['xl/worksheets/sheet2.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>둘째</t></is></c></row></sheetData></worksheet>'],
  ];
  if (shared !== '') files.push(['xl/sharedStrings.xml', `<sst>${shared}</sst>`]);
  return makeZip(files.map(([name, text]) => ({ name, data: enc(text) })));
}

// [이름, <c> 조각, 기대 첫 줄]
const CELL_CASES = [
  ['직접 든 글(inlineStr)', '<row r="1"><c r="A1" t="inlineStr"><is><t>가</t></is></c><c r="B1" t="inlineStr"><is><r><t>나</t></r><r><t>다</t></r></is></c></row>', ['가', '나다']],
  ['수식 결과 글(str)', '<row r="1"><c r="A1" t="str"><f>B1</f><v>값</v></c></row>', ['값']],
  ['참 거짓(b)', '<row r="1"><c r="A1" t="b"><v>1</v></c><c r="B1" t="b"><v>0</v></c></row>', ['TRUE', 'FALSE']],
  ['오류(e)는 빈 글', '<row r="1"><c r="A1" t="e"><v>#REF!</v></c><c r="B1" t="inlineStr"><is><t>z</t></is></c></row>', ['', 'z']],
  ['숫자: 정수는 군더더기 없이, 소수는 그대로', '<row r="1"><c r="A1"><v>3.0</v></c><c r="B1"><v>1.5</v></c><c r="C1"><v>1E3</v></c><c r="D1"><v> </v></c></row>', ['3', '1.5', '1000', '']],
  ['참조(r)가 없으면 순서대로', '<row><c t="inlineStr"><is><t>a</t></is></c><c t="inlineStr"><is><t>b</t></is></c></row>', ['a', 'b']],
  ['건너뛴 칸은 빈 글', '<row r="1"><c r="C1" t="inlineStr"><is><t>c</t></is></c></row>', ['', '', 'c']],
  ['글 안의 _x000D_ 이스케이프를 푼다', '<row r="1"><c r="A1" t="inlineStr"><is><t>a_x000D_b</t></is></c></row>', ['a\rb']],
];
for (const [name, cells, expected] of CELL_CASES) {
  test(`칸 종류: ${name}`, async () => {
    const { sheets } = await read(handmade({ cells }));
    assert.deepEqual(sheets[0].rows[0], expected);
  });
}

test('공유 문자열: 조각난 글(<r>)을 잇고 발음 표기(rPh)는 뺀다, 이스케이프를 푼다', async () => {
  const { sheets } = await read(handmade({
    shared: '<si><t>일반</t></si><si><r><t>별</t></r><r><t>하늘</t></r><rPh><t>x</t></rPh></si><si><t xml:space="preserve"> 공백 </t></si>',
    cells: '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>9</v></c></row>',
  }));
  assert.deepEqual(sheets[0].rows[0], ['일반', '별하늘', ' 공백 ', '']);
});

test('시트 순서와 경로: 상대·절대 경로 모두, 숨긴 시트는 건너뛴다', async () => {
  const two = `<sheet name="S2" sheetId="2" r:id="rId2"/>`;
  const a = await read(handmade({ cells: '<row r="1"><c r="A1" t="inlineStr"><is><t>첫째</t></is></c></row>', extraSheet: two }));
  assert.deepEqual(a.sheets.map((s) => [s.name, s.rows[0][0]]), [['S1', '첫째'], ['S2', '둘째']]);
  const b = await read(handmade({ cells: '<row r="1"><c r="A1" t="inlineStr"><is><t>첫째</t></is></c></row>', extraSheet: two.replace('/>', ' state="hidden"/>') }));
  assert.deepEqual(b.sheets.map((s) => s.name), ['S1']);
});

test('관계 파일이 없으면 worksheets/sheetN.xml로 본다', async () => {
  const zip = makeZip([
    { name: 'xl/workbook.xml', data: Buffer.from('<workbook><sheets><sheet name="A" sheetId="1"/></sheets></workbook>') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from('<worksheet><sheetData><row r="1"><c r="A1"><v>7</v></c></row></sheetData></worksheet>') },
  ]);
  assert.deepEqual((await read(zip)).sheets[0].rows, [['7']]);
});

test('병합: 위아래로 합친 칸은 맨 위 값을 채우고, 좌우로만 합친 칸(제목)은 그대로 둔다', async () => {
  const { sheets } = await read(makeXlsx([{
    name: 'm',
    rows: [['제목', null, null], ['학년', '반', '이름'], [1, 'ㄱ', '가'], [null, null, '나'], [null, 'ㄴ', '다'], [2, null, '라']],
    merges: ['A1:C1', 'A3:A5', 'B3:B4'],
  }]));
  assert.deepEqual(sheets[0].rows, [['제목'], ['학년', '반', '이름'], ['1', 'ㄱ', '가'], ['1', 'ㄱ', '나'], ['1', 'ㄴ', '다'], ['2', '', '라']]);
});

test('병합의 맨 위 칸이 비어 있으면 채우지 않는다', async () => {
  const { sheets } = await read(makeXlsx([{ name: 'm', rows: [[null, 'x'], [null, 'y']], merges: ['A1:A2'] }]));
  assert.deepEqual(sheets[0].rows, [['', 'x'], ['', 'y']]);
});

test('너무 큰 시트는 상한까지만 읽고 truncated로 알린다', async () => {
  const cells = `<row r="1"><c r="A1"><v>1</v></c><c r="${'A'.repeat(1)}${XLSX_LIMITS.MAX_ROWS + 5}"><v>9</v></c></row><row r="${XLSX_LIMITS.MAX_ROWS + 5}"><c r="A${XLSX_LIMITS.MAX_ROWS + 5}"><v>9</v></c></row><row r="2"><c r="AZ2"><v>8</v></c></row>`;
  const { sheets } = await read(handmade({ cells }));
  assert.equal(sheets[0].truncated, true);
  assert.ok(sheets[0].rows.length <= XLSX_LIMITS.MAX_ROWS);
  assert.equal(sheets[0].rows[0][0], '1');
});

test('빈 줄은 뒤에서 잘라 낸다', async () => {
  const { sheets } = await read(makeXlsx([{ name: 'e', rows: [['a'], [null], [null]] }]));
  assert.deepEqual(sheets[0].rows, [['a']]);
});

// [이름, zip, 기대 code]
const BAD = [
  ['xlsx가 아닌 zip', makeZip([{ name: 'a.txt', data: Buffer.from('x') }]), 'not_xlsx'],
  ['워크북 XML이 깨짐', makeZip([{ name: 'xl/workbook.xml', data: Buffer.from('<workbook><sheets>') }]), 'xml_broken'],
  ['시트 XML이 깨짐', makeZip([
    { name: 'xl/workbook.xml', data: Buffer.from('<workbook><sheets><sheet name="A" sheetId="1"/></sheets></workbook>') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from('<worksheet><sheetData></worksheet>') },
  ]), 'xml_broken'],
];
for (const [name, zip, code] of BAD) test(`오류: ${name} → ${code}`, async () => assert.rejects(read(zip), (e) => e.code === code));

test('오류: zip이 아닌 바이트', async () => assert.rejects(readXlsx(new Uint8Array(100), inflate), (e) => e.code === 'zip_broken'));
