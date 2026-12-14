// 명단 파일 올리기(이슈 #17)를 시험할 가명 샘플 7종을 만든다. 같은 입력이면 항상 같은 바이트가 나온다.
// 사용:
//   node tools/make-samples.mjs          samples/에 파일을 쓴다
//   node tools/make-samples.mjs --check  samples/의 파일이 이 스크립트의 결과와 같은지만 검사한다 (npm test에서도 시험한다)
//
// 이 파일들은 모두 합성 데이터다. 실제 학생·실제 파일에서 가져온 것이 없다.
// 이름은 core/pseudonym.js가 만든다: 성 자리에 실제 성씨로 쓰이지 않는 글자(별, 봄, 숲 …)만 쓴다. 까다로운 예(07)의 이름만 손으로 지었고 역시 가명이다.
// 외부 라이브러리 없이 xlsx(zip + XML)와 CP949 인코딩을 직접 쓴다.
import { deflateRawSync } from 'node:zlib';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { generateRoster } from '../core/pseudonym.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SAMPLES_DIR = join(ROOT, 'samples');

// ---------- zip ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// files: [{ name, data: Buffer }] → Buffer. 날짜는 고정(2026-01-01)이라 결과가 늘 같다.
export function makeZip(files) {
  const DOS_TIME = 0;
  const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const deflated = f.stored ? f.data : deflateRawSync(f.data, { level: 9 }); // stored: true면 압축하지 않고 저장(방식 0)
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // 이름은 UTF-8
    local.writeUInt16LE(f.stored ? 0 : 8, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, deflated);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(f.stored ? 0 : 8, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(deflated.length, 20);
    central.writeUInt32LE(f.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + deflated.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

// ---------- xlsx ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (i) => {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

// sheets: [{ name, rows: (문자열 | 숫자 | null)[][], merges?: ['A1:D1'] }] → Buffer (xlsx). 문자열은 공유 문자열, 숫자는 숫자 칸.
export function makeXlsx(sheets) {
  const shared = [];
  const sharedIndex = new Map();
  const sst = (s) => {
    if (!sharedIndex.has(s)) { sharedIndex.set(s, shared.length); shared.push(s); }
    return sharedIndex.get(s);
  };
  const sheetXml = sheets.map((sh) => {
    const rows = sh.rows.map((row, r) => {
      const cells = row.map((v, c) => {
        if (v === null || v === undefined || v === '') return '';
        const ref = `${colName(c)}${r + 1}`;
        return typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="s"><v>${sst(String(v))}</v></c>`;
      }).join('');
      return `<row r="${r + 1}">${cells}</row>`;
    }).join('');
    const merges = (sh.merges ?? []).length === 0 ? '' : `<mergeCells count="${sh.merges.length}">${sh.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData>${merges}</worksheet>`;
  });
  const files = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`],
    ...sheetXml.map((x, i) => [`xl/worksheets/sheet${i + 1}.xml`, x]),
  ];
  // 공유 문자열은 시트를 다 만든 뒤에 확정된다
  files.push(['xl/sharedStrings.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${shared.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`]);
  return makeZip(files.map(([name, text]) => ({ name, data: Buffer.from(text, 'utf8') })));
}

// ---------- CP949 ----------
// 브라우저·Node의 'euc-kr' 디코더(CP949 포함)를 모든 두 바이트 조합에 돌려 거꾸로 표를 만든다.
let cp949Map = null;
export function encodeCp949(text) {
  if (cp949Map === null) {
    cp949Map = new Map();
    const dec = new TextDecoder('euc-kr');
    for (let lead = 0x81; lead <= 0xfe; lead++) {
      for (let trail = 0x41; trail <= 0xfe; trail++) {
        const ch = dec.decode(Uint8Array.of(lead, trail));
        if ([...ch].length === 1 && ch !== '�' && ch.charCodeAt(0) > 0x7f && !cp949Map.has(ch)) cp949Map.set(ch, [lead, trail]);
      }
    }
  }
  const out = [];
  for (const ch of text) {
    if (ch.charCodeAt(0) < 0x80) out.push(ch.charCodeAt(0));
    else if (cp949Map.has(ch)) out.push(...cp949Map.get(ch));
    else throw new Error(`CP949로 쓸 수 없는 글자: ${ch}`);
  }
  return Buffer.from(out);
}

// ---------- 자료 ----------
// 같은 seed면 같은 가명 n명 (한 학급 안에서 겹치지 않는다)
const names = (seed, n) => generateRoster({ classCount: 1, perClass: n, seed }).map((r) => r.name);
const csv = (rows) => rows.map((r) => r.join(',')).join('\r\n') + '\r\n';
const tsv = (rows) => rows.map((r) => r.join('\t')).join('\n') + '\n';

function classTable(seed, n) {
  return [['번호', '이름', '성별'], ...names(seed, n).map((name, i) => [i + 1, name, i % 2 === 0 ? '남' : '여'])];
}

// 1. 학급별 탭: 탭 이름이 학년-반
function sample1() {
  return makeXlsx([
    { name: '1-1', rows: classTable(101, 24) },
    { name: '1-2', rows: classTable(102, 23) },
    { name: '2-1', rows: classTable(201, 25) },
    { name: '안내', rows: [['가명 샘플입니다. 실제 학생과 관계없습니다.']] },
  ]);
}

// 2. 전교 한 장: 학년·반 열이 위아래로 병합됨 (맨 위 칸에만 값이 있다), 제목 행은 가로로 병합, 맨 아래 합계 행
function sample2() {
  const blocks = [[1, 1, 301], [1, 2, 302], [2, 1, 303], [2, 2, 304], [3, 1, 305]];
  const per = 8;
  const rows = [['2026학년도 전교 명단 (가명 샘플)', null, null, null], ['학년', '반', '번호', '이름']];
  const merges = ['A1:D1'];
  let r = 3; // 엑셀 줄 번호
  let gradeStart = 3;
  blocks.forEach(([g, c, seed], i) => {
    names(seed, per).forEach((name, k) => rows.push([k === 0 && (i === 0 || blocks[i - 1][0] !== g) ? g : null, k === 0 ? c : null, k + 1, name]));
    merges.push(`B${r}:B${r + per - 1}`);
    r += per;
    if (i === blocks.length - 1 || blocks[i + 1][0] !== g) {
      merges.push(`A${gradeStart}:A${r - 1}`);
      gradeStart = r;
    }
  });
  rows.push(['합계', null, null, per * blocks.length]);
  return makeXlsx([{ name: '전교', rows, merges }]);
}

// 3. 5자리 학번 (10101 = 1학년 01반 01번): 숫자 칸. 한 시트에 세 학급과 합계 행
function sample3() {
  const classes = [[1, 1, 401], [1, 2, 402], [2, 3, 403]];
  const rows = [['학번', '이름']];
  for (const [g, c, seed] of classes) names(seed, 8).forEach((name, k) => rows.push([g * 10000 + c * 100 + (k + 1), name]));
  rows.push(['합계', 24]);
  return makeXlsx([{ name: '학번 명단', rows }]);
}

// 4. 한 시트에 반 블록: 제목 줄 + 머리글 + 학생들, 블록 사이에 빈 줄, 한 블록은 합계 줄이 있다
function sample4() {
  const blocks = [[1, 1, 501, 8], [1, 2, 502, 7], [2, 1, 503, 8]];
  const rows = [];
  blocks.forEach(([g, c, seed, n], i) => {
    rows.push([`${g}학년 ${c}반`, null], ['번호', '이름']);
    names(seed, n).forEach((name, k) => rows.push([k + 1, name]));
    if (i === 1) rows.push(['합계', n]);
    rows.push([null, null]);
  });
  return makeXlsx([{ name: '명렬표', rows }]);
}

// 5. CP949 CSV: 제목 행에 학년·반. 이름은 모두 KS X 1001 완성형 글자다(Node의 'euc-kr' 디코더는 CP949 확장 글자를 모르므로,
//    그 글자는 이 도구가 만들 수 없다. 브라우저 디코더는 확장 글자도 읽는다)
function sample5() {
  const list = names(601, 20);
  const rows = [['2026학년도 2학년 4반 명렬표', '', ''], ['번호', '이름', '성별'], ...list.map((name, i) => [i + 1, name, i % 2 === 0 ? '여' : '남'])];
  return encodeCp949(csv(rows));
}

// 6. 붙여넣기 예시: 스프레드시트에서 복사한 글(탭). 학년·반 정보가 없어서 창에서 직접 지정한다
function sample6() {
  const rows = [['번호', '이름'], ...names(701, 12).map((name, i) => [i + 1, name]), ['합계', 12]];
  return Buffer.from(tsv(rows), 'utf8');
}

// 7. 까다로운 예 (UTF-8 BOM CSV, 3학년 2반): 이름 안의 공백(한 칸·두 칸), 4글자 이름, 로마자 이름, 번호 중복(7번 둘), 빈 이름(8번), 합계 행
function sample7() {
  const rows = [
    ['2026학년도 3학년 2반 명렬표', '', ''],
    ['번호', '이름', '성별'],
    [1, '별 하늘', '여'],
    [2, '봄이슬', '여'],
    [3, '숲  바람', '남'],
    [4, '별빛하늘', '남'],
    [5, 'Bom Iseul', '여'],
    [6, '꿈나래', '남'],
    [7, '들온', '여'],
    [7, '달람', '남'],
    [8, '', '여'],
    [9, '샘물', '남'],
    [10, '해솔', '여'],
    ['합계', 10, ''],
  ];
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(csv(rows), 'utf8')]);
}

// [파일 이름, 만드는 함수]
export const SAMPLE_FILES = [
  ['01-sheet-per-class.xlsx', sample1],
  ['02-whole-school-merged.xlsx', sample2],
  ['03-student-id-5digit.xlsx', sample3],
  ['04-class-blocks.xlsx', sample4],
  ['05-cp949.csv', sample5],
  ['06-paste-text.txt', sample6],
  ['07-tricky.csv', sample7],
];

export function buildSamples() {
  return SAMPLE_FILES.map(([file, make]) => ({ file, bytes: make() }));
}

function main() {
  const samples = buildSamples();
  if (process.argv.includes('--check')) {
    const stale = samples.filter((s) => {
      const p = join(SAMPLES_DIR, s.file);
      return !existsSync(p) || !readFileSync(p).equals(s.bytes);
    });
    if (stale.length === 0) { console.log('샘플 일치'); return; }
    console.error(`${stale.map((s) => s.file).join(', ')}가 tools/make-samples.mjs의 결과와 다릅니다. \`node tools/make-samples.mjs\`로 다시 만드세요.`);
    process.exit(1);
  }
  mkdirSync(SAMPLES_DIR, { recursive: true });
  for (const s of samples) {
    writeFileSync(join(SAMPLES_DIR, s.file), s.bytes);
    console.log(`생성: samples/${s.file} (${s.bytes.length}바이트)`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
