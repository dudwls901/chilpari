// 명단 파일 올리기 (이슈 #17, docs/spec-poc1.md 5-5). 환경에 의존하지 않는다.
// 파일(xlsx, csv, 텍스트)의 바이트를 읽어 "학급별 묶음(groups)"으로 나눈다. 묶음마다 학년·반(찾았으면)과
// 붙여넣기와 같은 글(text)을 만든다. 그 글은 서버의 같은 파서·검사(parseRosterText)를 거친다: 파일과 붙여넣기의 검증 길이 하나다.
// 파일 내용은 이 안에서만 읽고 어디로도 보내지 않는다(네트워크·저장소 접근이 없다).
//
// 학년·반을 찾는 순서 (시트 하나마다, 앞에서 찾으면 멈춘다)
//   1. 열: 머리글에 학년·반·번호·이름 열이 다 있으면 그 열에서 읽는다. 비어 있는 학년·반 칸은 위 칸 값을 이어 쓴다(병합된 칸은 xlsx 읽기가 이미 채운다).
//   2. 제목 행: '1학년 3반'이 든 줄(다른 칸은 비거나 두 칸까지). 한 시트에 여러 개면 그 줄부터 다음 제목 줄 앞까지가 한 학급(반 블록).
//   3. 학번: 번호 칸이 5자리 숫자(예 10101 = 1학년 01반 01번)이면 학년·반·번호로 나눈다.
//   4. 탭 이름 / 파일 이름: '1-3', '1_3', '1.3', '1학년 3반', '1학년3반'.
//   5. 못 찾으면 학년·반이 비어 있는(null) 묶음. 창에서 사람이 정한다.
// 묶음의 text에서 번호·이름 두 칸 줄만 만든다(머리글 열 위치를 따라 고른다). 합계처럼 번호가 아닌 줄도 그대로 넘겨 파서가 건너뛰게 한다.

import { parseRosterText, rowsToText, validateTarget, LIMITS } from './roster-parse.js';
import { readXlsx } from './xlsx-read.js';
import { decodeBytes, parseDelimited } from './csv-read.js';

export const FILE_LIMITS = Object.freeze({
  MAX_FILE_BYTES: 5 * 1024 * 1024,
  MAX_GROUPS: 120,
  HEADER_SCAN_ROWS: 15, // 머리글을 찾는 위쪽 줄 수
});

const fail = (code, message) => Object.assign(new Error(message), { code });
const compact = (s) => (s == null ? '' : String(s)).replace(/\s+/g, '').toLowerCase();
const squash = (s) => (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim();
const cell = (row, i) => squash(row[i] == null ? '' : row[i]);
const isBlankRow = (row) => row.every((c) => squash(c) === '');

const NUM_HEADERS = new Set(['번호', '번', '학번', '연번', '순번', '출석번호', 'no', 'no.']);
const NAME_HEADERS = new Set(['이름', '성명', '학생', '학생명', '학생이름', 'name']);
const GC_TITLE_RE = /(\d)\s*학년\s*(\d{1,2})\s*반/;
const GC_NAME_RE = /^\s*(\d)\s*(?:학년|[-_.])\s*(\d{1,2})\s*(?:반)?\s*$/;

// 학년·반이 맞는 범위인지 보고 { grade, class } 또는 null
function target(g, c) {
  const t = validateTarget(Number(g), Number(c));
  return t.ok ? { grade: t.grade, class: t.class } : null;
}

// 탭 이름·파일 이름에서 학년·반을 찾는다
export function classFromName(name) {
  const s = (name == null ? '' : String(name));
  const m = GC_TITLE_RE.exec(s) || GC_NAME_RE.exec(s);
  return m === null ? null : target(m[1], m[2]);
}

// 제목 줄에서 학년·반을 찾는다: 칸이 3개를 넘게 차 있는 줄은 자료 줄이라 제외
function classFromTitleRow(row) {
  const filled = row.map(squash).filter((c) => c !== '');
  if (filled.length === 0 || filled.length > 3) return null;
  const m = GC_TITLE_RE.exec(filled.join(' '));
  return m === null ? null : target(m[1], m[2]);
}

// 5자리 학번 → { grade, class, number } 또는 null. 10101 = 1학년 01반 01번
export function decodeStudentId(text) {
  const m = /^(\d)(\d{2})(\d{2})$/.exec(squash(text));
  if (m === null) return null;
  const t = target(m[1], Number(m[2]));
  const number = Number(m[3]);
  return t === null || number < 1 ? null : { grade: t.grade, class: t.class, number };
}

// 머리글 줄을 찾는다. need: 찾아야 하는 열 { num, name, grade?, klass? } → 열 위치 또는 null
function findHeader(rows, wantGradeClass) {
  const limit = Math.min(rows.length, FILE_LIMITS.HEADER_SCAN_ROWS);
  for (let r = 0; r < limit; r++) {
    const c = rows[r].map(compact);
    const ni = c.findIndex((v) => NUM_HEADERS.has(v));
    const mi = c.findIndex((v) => NAME_HEADERS.has(v));
    if (ni < 0 || mi < 0 || ni === mi) continue;
    if (!wantGradeClass) return { row: r, num: ni, name: mi };
    const gi = c.findIndex((v) => v === '학년');
    const ki = c.findIndex((v) => v === '반');
    if (gi >= 0 && ki >= 0) return { row: r, num: ni, name: mi, grade: gi, klass: ki };
  }
  return null;
}

// 한 학급 줄들을 [번호, 이름] 표로 줄인다. 머리글이 있으면 그 열 위치를 따르고(머리글 위의 줄은 버린다), 없으면 첫 두 칸.
function projectTable(rows) {
  const header = findHeader(rows, false);
  // 머리글이 없으면 첫 두 칸. 한 칸짜리 줄(탭·쉼표 없는 글자 파일의 '1 별하늘')은 그대로 둬 파서가 공백으로 나누게 한다.
  const body = header === null ? rows.map((r) => (r.length <= 1 ? [cell(r, 0)] : [cell(r, 0), cell(r, 1)])) : rows.slice(header.row + 1).map((r) => [cell(r, header.num), cell(r, header.name)]);
  return body.filter((r) => r[0] !== '' || r[1] !== '');
}

// ---------- 시트 하나에서 묶음 찾기 ----------
// 돌려주는 값: { groups: [{ grade, class, source, table }], dropped }
function detectSheet(sheet, nameSource) {
  const rows = sheet.rows;

  // 1. 열
  const header = findHeader(rows, true);
  if (header !== null) {
    const byKey = new Map();
    let curG = null;
    let curC = null;
    let dropped = 0;
    for (const r of rows.slice(header.row + 1)) {
      if (isBlankRow(r)) continue;
      const g = cell(r, header.grade);
      const k = cell(r, header.klass);
      const num = cell(r, header.num);
      const name = cell(r, header.name);
      if (g !== '' && !/^\d+\s*(학년)?$/.test(g)) {
        // 합계 같은 줄: 지금 학급에 붙여 파서가 건너뛰게 한다
        if (curG !== null) byKey.get(`${curG}-${curC}`).table.push([g, name || num]);
        continue;
      }
      if (g !== '') curG = Number(g.match(/^\d+/)[0]);
      if (k !== '') { const cm = k.match(/^\d+/); curC = cm === null ? NaN : Number(cm[0]); }
      const t = curG === null || curC === null ? null : target(curG, curC);
      if (t === null) { dropped++; continue; }
      const key = `${t.grade}-${t.class}`;
      if (!byKey.has(key)) byKey.set(key, { grade: t.grade, class: t.class, source: 'columns', table: [] });
      byKey.get(key).table.push([num, name]);
    }
    return { groups: [...byKey.values()], dropped };
  }

  // 2. 제목 행 (반 블록)
  const titles = [];
  rows.forEach((r, i) => {
    const t = classFromTitleRow(r);
    if (t !== null) titles.push({ index: i, ...t });
  });
  if (titles.length > 0) {
    const groups = titles.map((t, n) => {
      const end = n + 1 < titles.length ? titles[n + 1].index : rows.length;
      return { grade: t.grade, class: t.class, source: 'title', table: projectTable(rows.slice(t.index + 1, end)) };
    });
    return { groups, dropped: 0 };
  }

  // 3. 5자리 학번
  const table = projectTable(rows);
  const numeric = table.filter((r) => /^\d+$/.test(r[0]));
  const idRows = numeric.filter((r) => /^\d{5}$/.test(r[0]));
  if (idRows.length > 0 && idRows.length >= numeric.length * 0.6) {
    const byKey = new Map();
    let current = null;
    let dropped = 0;
    for (const r of table) {
      if (/^\d+$/.test(r[0])) {
        const id = decodeStudentId(r[0]);
        if (id === null) { dropped++; current = null; continue; }
        const key = `${id.grade}-${id.class}`;
        if (!byKey.has(key)) byKey.set(key, { grade: id.grade, class: id.class, source: 'studentId', table: [] });
        current = byKey.get(key);
        current.table.push([String(id.number), r[1]]);
      } else if (current !== null) {
        current.table.push(r); // 합계 같은 줄은 앞 학급에 붙여 파서가 건너뛰게 한다
      }
    }
    return { groups: [...byKey.values()], dropped };
  }

  // 4. 탭 이름 / 파일 이름, 5. 못 찾음
  const t = classFromName(sheet.name);
  return { groups: [{ grade: t === null ? null : t.grade, class: t === null ? null : t.class, source: t === null ? null : nameSource, table }], dropped: 0 };
}

// sheets: [{ name, rows }] → { groups, notes }. 번호·이름 줄이 하나도 없는 묶음은 뺀다.
export function detectGroups(sheets, nameSource = 'sheetName') {
  const groups = [];
  const notes = [];
  for (const sheet of sheets) {
    const found = detectSheet(sheet, nameSource);
    let kept = 0;
    for (const g of found.groups) {
      const text = rowsToText(g.table);
      const parsed = parseRosterText(text);
      // 번호가 있는 줄이 하나도 없으면(안내 문구뿐인 탭 등) 명단이 아니다
      if (parsed.rows.length === 0 && parsed.problems.every((p) => p.code === 'missing_number')) continue;
      kept++;
      groups.push({
        grade: g.grade,
        class: g.class,
        source: g.source,
        sheet: sheet.name,
        readCount: parsed.readCount,
        registerCount: parsed.registerCount,
        problemCount: parsed.problems.length,
        tooLong: text.length > LIMITS.MAX_TEXT_LEN,
        text,
      });
    }
    if (kept === 0) notes.push(`'${sheet.name}'에서 번호와 이름 줄을 찾지 못해 건너뛰었습니다.`);
    if (found.dropped > 0) notes.push(`'${sheet.name}'에서 학년·반이나 학번을 해석하지 못한 ${found.dropped}줄은 뺐습니다.`);
    if (sheet.truncated) notes.push(`'${sheet.name}'이(가) 너무 커서 일부만 읽었습니다.`);
  }
  const orderOf = (v) => (v == null ? 99 : v);
  groups.sort((a, b) => orderOf(a.grade) - orderOf(b.grade) || orderOf(a.class) - orderOf(b.class));
  groups.forEach((g, i) => { g.id = i; });
  if (groups.length > FILE_LIMITS.MAX_GROUPS) {
    notes.push(`학급이 ${groups.length}개라 앞의 ${FILE_LIMITS.MAX_GROUPS}개만 보여 줍니다.`);
    groups.length = FILE_LIMITS.MAX_GROUPS;
  }
  return { groups, notes };
}

const baseName = (fileName) => (fileName == null ? '' : String(fileName)).replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');

// 파일 바이트를 읽는다. inflate는 xlsx 안의 압축을 푸는 함수(브라우저: DecompressionStream, 시험: node:zlib).
// 돌려주는 값: { kind: 'xlsx' | 'text', encoding, sheetCount, groups, notes }
// 오류(code): too_big, empty, xls_old, unsupported_type, not_xlsx, zip_broken, zip64, encrypted, zip_too_big, no_inflate, xml_broken
export async function readUpload(bytes, fileName, { inflate } = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) throw fail('empty', '빈 파일입니다');
  if (bytes.byteLength > FILE_LIMITS.MAX_FILE_BYTES) throw fail('too_big', '파일이 너무 큽니다');
  const is = (...sig) => sig.every((v, i) => bytes[i] === v);
  if (is(0x50, 0x4b, 0x03, 0x04)) {
    const { sheets } = await readXlsx(bytes, inflate);
    const found = detectGroups(sheets, 'sheetName');
    return { kind: 'xlsx', encoding: null, sheetCount: sheets.length, groups: found.groups, notes: found.notes };
  }
  if (is(0xd0, 0xcf, 0x11, 0xe0)) throw fail('xls_old', '예전 형식(.xls)입니다');
  const utf16 = is(0xff, 0xfe) || is(0xfe, 0xff);
  if (!utf16 && bytes.subarray(0, 4096).includes(0)) throw fail('unsupported_type', '글자 파일이 아닙니다');
  const decoded = decodeBytes(bytes);
  const rows = parseDelimited(decoded.text);
  const found = detectGroups([{ name: baseName(fileName), rows }], 'fileName');
  const notes = [...found.notes];
  if (decoded.lossy) notes.push('읽을 수 없는 글자가 섞여 있습니다. 파일을 UTF-8 또는 xlsx로 저장해 다시 올려 보세요.');
  return { kind: 'text', encoding: decoded.encoding, sheetCount: 1, groups: found.groups, notes };
}
