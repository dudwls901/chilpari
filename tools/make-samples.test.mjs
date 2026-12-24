// 가명 샘플 7종(samples/)과 그것을 만드는 tools/make-samples.mjs 시험, 그리고 샘플을 입력으로 하는 파일 읽기 시험 (이슈 #17).
// 샘플은 모두 합성한 가명 데이터다. 실제 파일에서 가져온 것이 없다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { readFileSync, readdirSync } from 'node:fs';
import { buildSamples, SAMPLE_FILES, SAMPLES_DIR, encodeCp949, crc32, makeZip } from './make-samples.mjs';
import { readUpload } from '../core/roster-file.js';
import { parseRosterText } from '../core/roster-parse.js';
import { readZipDirectory, makeExtractor } from '../core/zip-read.js';
import { fakeSheet, plain, setup } from './fake-apps-script.mjs';

const inflate = async (b) => new Uint8Array(inflateRawSync(b));
const onDisk = (file) => new Uint8Array(readFileSync(new URL(`../samples/${file}`, import.meta.url)));
const read = (file) => readUpload(onDisk(file), file, { inflate });
const summary = (r) => r.groups.map((g) => [g.grade, g.class, g.source, g.readCount, g.registerCount, g.problemCount]);

test('샘플 생성은 결정적이다: 두 번 만들어도, 디스크의 파일과도 바이트가 같다', () => {
  const a = buildSamples();
  const b = buildSamples();
  assert.equal(a.length, 7);
  a.forEach((s, i) => {
    assert.ok(s.bytes.equals(b[i].bytes), `${s.file} 두 번 만든 결과가 같다`);
    assert.ok(Buffer.from(onDisk(s.file)).equals(s.bytes), `${s.file}이 디스크와 같다 (다르면 node tools/make-samples.mjs)`);
  });
});

test('samples/ 폴더에는 README와 샘플 7종만 있다', () => {
  assert.deepEqual(readdirSync(SAMPLES_DIR).sort(), ['README.md', ...SAMPLE_FILES.map(([f]) => f)].sort());
});

test('crc32: 알려진 값', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
});

test('makeZip: 만든 xlsx의 CRC가 맞고 항목 이름이 xlsx 구조다', async () => {
  const bytes = onDisk('01-sheet-per-class.xlsx');
  const entries = readZipDirectory(bytes);
  assert.ok(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml'].every((n) => entries.some((e) => e.name === n)));
  const extract = makeExtractor(bytes, inflate);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const e of entries) {
    const stored = view.getUint32(readZipCentralCrcAt(bytes, e.name), true);
    assert.equal(crc32(Buffer.from(await extract(e))), stored, e.name);
  }
});

// 중앙 디렉터리에서 항목의 crc 위치를 찾는다 (시험용)
function readZipCentralCrcAt(bytes, name) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  const start = buf.readUInt32LE(buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])) + 16);
  for (p = start; p < buf.length; ) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const n = buf.readUInt16LE(p + 28);
    if (buf.toString('utf8', p + 46, p + 46 + n) === name) return p + 16;
    p += 46 + n + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  throw new Error(`항목 없음: ${name}`);
}

test('encodeCp949: 한글은 두 바이트로, 영문은 한 바이트로, 만들 수 없는 글자는 오류', () => {
  assert.deepEqual([...encodeCp949('A1,')], [0x41, 0x31, 0x2c]);
  assert.equal(encodeCp949('가').length, 2);
  assert.equal(new TextDecoder('euc-kr').decode(encodeCp949('번호,이름\n별하늘')), '번호,이름\n별하늘');
  assert.throws(() => encodeCp949('😀'), /CP949로 쓸 수 없는/);
});

// ---------- 샘플 7종 읽기: [파일, 종류, 인코딩, 묶음 [학년, 반, 근거, 읽은 행, 등록할 행, 문제 수]] ----------
const EXPECTED = [
  ['01-sheet-per-class.xlsx', 'xlsx', null, [[1, 1, 'sheetName', 24, 24, 0], [1, 2, 'sheetName', 23, 23, 0], [2, 1, 'sheetName', 25, 25, 0]]],
  ['02-whole-school-merged.xlsx', 'xlsx', null, [[1, 1, 'columns', 8, 8, 0], [1, 2, 'columns', 8, 8, 0], [2, 1, 'columns', 8, 8, 0], [2, 2, 'columns', 8, 8, 0], [3, 1, 'columns', 8, 8, 0]]],
  ['03-student-id-5digit.xlsx', 'xlsx', null, [[1, 1, 'studentId', 8, 8, 0], [1, 2, 'studentId', 8, 8, 0], [2, 3, 'studentId', 8, 8, 0]]],
  ['04-class-blocks.xlsx', 'xlsx', null, [[1, 1, 'title', 8, 8, 0], [1, 2, 'title', 7, 7, 0], [2, 1, 'title', 8, 8, 0]]],
  ['05-cp949.csv', 'text', 'cp949', [[2, 4, 'title', 20, 20, 0]]],
  ['06-paste-text.txt', 'text', 'utf-8', [[null, null, null, 12, 12, 0]]],
  ['07-tricky.csv', 'text', 'utf-8', [[3, 2, 'title', 11, 8, 2]]],
];
for (const [file, kind, encoding, groups] of EXPECTED) {
  test(`샘플 ${file}: 학년·반과 행 수가 맞게 읽힌다`, async () => {
    const r = await read(file);
    assert.equal(r.kind, kind);
    assert.equal(r.encoding, encoding);
    assert.deepEqual(summary(r), groups);
  });
}

test('샘플 01: 안내 탭은 명단이 아니라서 건너뛰고 알린다', async () => {
  const r = await read('01-sheet-per-class.xlsx');
  assert.equal(r.sheetCount, 4);
  assert.match(r.notes.join('\n'), /'안내'/);
});

test('샘플 02: 합계 행은 마지막 학급(3학년 1반)에 붙어 건너뛴 줄로 센다', async () => {
  const r = await read('02-whole-school-merged.xlsx');
  assert.match(r.groups[4].text, /합계\t40$/);
  assert.deepEqual(parseRosterText(r.groups[4].text).skipped.map((s) => s.reason), ['summary']);
});

test('샘플 02·03·04: 합계 줄은 등록할 행에 들어가지 않는다', async () => {
  for (const file of ['02-whole-school-merged.xlsx', '03-student-id-5digit.xlsx', '04-class-blocks.xlsx']) {
    const r = await read(file);
    const names = r.groups.flatMap((g) => parseRosterText(g.text).rows.map((x) => x.name));
    assert.ok(!names.some((n) => /합계|^\d+$/.test(n)), file);
  }
});

test('샘플 03: 5자리 학번이 학년·반·번호로 풀린다 (20301 = 2학년 3반 1번)', async () => {
  const r = await read('03-student-id-5digit.xlsx');
  assert.deepEqual(parseRosterText(r.groups[2].text).rows.map((x) => x.number), [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('샘플 05: CP949 글자가 깨지지 않는다', async () => {
  const r = await read('05-cp949.csv');
  assert.ok(!r.groups[0].text.includes('�'));
  const names = parseRosterText(r.groups[0].text).rows.map((x) => x.name);
  assert.equal(names.length, 20);
  assert.ok(names.every((n) => /^[가-힣]{3}$/.test(n)), '가명 3글자');
});

test('샘플 06: 붙여넣기와 같은 글이라서 붙여넣기 파서가 같은 결과를 낸다', async () => {
  const raw = new TextDecoder().decode(onDisk('06-paste-text.txt'));
  const fromFile = parseRosterText((await read('06-paste-text.txt')).groups[0].text);
  const fromPaste = parseRosterText(raw);
  assert.deepEqual(fromFile.rows.map((r) => [r.number, r.name]), fromPaste.rows.map((r) => [r.number, r.name]));
  assert.deepEqual([fromFile.readCount, fromFile.registerCount], [12, 12]);
});

test('샘플 07: 까다로운 예의 문제 행이 모두 표시된다', async () => {
  const r = await read('07-tricky.csv');
  const p = parseRosterText(r.groups[0].text);
  assert.deepEqual(p.problems.map((x) => [x.code, x.number]), [['duplicate_number', 7], ['empty_name', 8]]);
  assert.deepEqual(p.rows.map((x) => [x.number, x.name]), [[1, '별 하늘'], [2, '봄이슬'], [3, '숲 바람'], [4, '별빛하늘'], [5, 'Bom Iseul'], [6, '꿈나래'], [9, '샘물'], [10, '해솔']]);
  assert.deepEqual(p.skipped.map((s) => s.reason), ['summary']);
  assert.deepEqual(p.notices.map((n) => [n.number, n.code]), [[1, 'space_in_name'], [3, 'space_in_name'], [4, 'long_name'], [5, 'space_in_name'], [5, 'latin_name']]);
});

test('샘플을 서버(rosterPreview)에 보낸 결과가 파일 읽기 결과와 같다 (파서가 하나)', async () => {
  for (const [file] of EXPECTED) {
    const r = await read(file);
    const t = setup({ sheets: [fakeSheet('학생', { header: ['학년', '반', '번호', '이름', '표시여부'], stripQuote: true })] });
    for (const g of r.groups) {
      const res = plain(t.sandbox.rosterPreview({ grade: g.grade ?? 1, class: g.class ?? 1, text: g.text }));
      assert.equal(res.ok, true, file);
      assert.deepEqual([res.readCount, res.registerCount, res.problems.length], [g.readCount, g.registerCount, g.problemCount], `${file} ${g.grade}-${g.class}`);
    }
  }
});

test('실제 이름처럼 보이는 것이 없다: 샘플 이름의 성 자리는 가명용 글자이거나 손으로 지은 예시다', async () => {
  const FAMILY = '별봄솔숲샘꿈들해달잎벼쑥눈꽃솜밤틈뫼';
  for (const file of ['01-sheet-per-class.xlsx', '02-whole-school-merged.xlsx', '03-student-id-5digit.xlsx', '04-class-blocks.xlsx', '05-cp949.csv', '06-paste-text.txt']) {
    const r = await read(file);
    for (const g of r.groups) for (const row of parseRosterText(g.text).rows) assert.ok(FAMILY.includes(row.name[0]), `${file}: ${row.name}`);
  }
});

test('makeZip은 같은 입력이면 같은 바이트를 만든다 (날짜 고정)', () => {
  const files = [{ name: 'a', data: Buffer.from('x'.repeat(100)) }];
  assert.ok(makeZip(files).equals(makeZip(files)));
});
