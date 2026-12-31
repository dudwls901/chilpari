// xlsx 읽기 (이슈 #17). 환경에 의존하지 않는다: 바이트와 압축 풀기 함수를 받아 시트마다 글자 표(rows)를 돌려준다.
// 브라우저는 DecompressionStream, Node 시험은 node:zlib을 inflate로 넣는다.
//
// 읽는 것: 시트 이름·순서(숨긴 시트는 건너뜀), 공유 문자열, 직접 든 글(inlineStr), 숫자, 병합된 칸.
// 병합: 위아래로 합쳐진 칸(학년·반 열)은 맨 위 값을 아래 칸에도 채운다. 좌우로만 합쳐진 칸(제목 행)은 그대로 둔다.
// 수식은 계산해 둔 값(<v>)을 읽는다. 서식·그림·차트는 무시한다.
// 오류는 Error에 code를 붙여 던진다: not_xlsx, xml_broken, zip_*, no_inflate.

import { readZipDirectory, makeExtractor } from './zip-read.js';
import { parseXml, childrenOf, firstChild, joinedText } from './xml-lite.js';

export const XLSX_LIMITS = Object.freeze({
  MAX_SHEETS: 60,
  MAX_ROWS: 3000, // 시트마다 읽는 줄 수 (명단은 학교 전체여도 이보다 훨씬 적다)
  MAX_COLS: 40,
});

const fail = (code, message) => Object.assign(new Error(message), { code });

// 'AB12' → { row: 11, col: 27 } (0부터). 모양이 아니면 null
export function parseCellRef(ref) {
  const m = /^([A-Za-z]{1,3})(\d{1,7})$/.exec((ref == null ? '' : String(ref)));
  if (m === null) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { row: Number(m[2]) - 1, col: col - 1 };
}

// 'A2:A27' → { r1, c1, r2, c2 }. 칸 하나('B3')도 받는다
export function parseRange(ref) {
  const [a, b = a] = (ref == null ? '' : String(ref)).split(':');
  const p = parseCellRef(a);
  const q = parseCellRef(b);
  if (p === null || q === null) return null;
  return { r1: Math.min(p.row, q.row), c1: Math.min(p.col, q.col), r2: Math.max(p.row, q.row), c2: Math.max(p.col, q.col) };
}

// 엑셀이 글자 안에 넣는 _x000D_ 같은 이스케이프를 푼다
const unescapeX = (s) => (s.includes('_x') ? s.replace(/_x([0-9a-fA-F]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16))) : s);

// 숫자 칸의 글자: 정수는 군더더기 없이 ('10101', '3'), 소수는 읽은 그대로
function numberText(v) {
  const t = (v == null ? '' : String(v)).trim();
  if (t === '') return '';
  const n = Number(t);
  return Number.isFinite(n) && Number.isInteger(n) && Math.abs(n) < 1e15 ? String(n) : t;
}

function readSharedStrings(root) {
  return childrenOf(root, 'si').map((si) => unescapeX(joinedText(si, 't', ['rPh', 'phoneticPr'])));
}

function readSheet(root, shared) {
  const data = firstChild(root, 'sheetData');
  const rows = [];
  let truncated = false;
  const put = (r, c, text) => {
    if (r >= XLSX_LIMITS.MAX_ROWS || c >= XLSX_LIMITS.MAX_COLS) { if (text !== '') truncated = true; return; }
    while (rows.length <= r) rows.push([]);
    const row = rows[r];
    while (row.length <= c) row.push('');
    row[c] = text;
  };
  // 그 칸의 글자. 없는 줄·칸은 ''
  const cellAt = (r, c) => {
    const row = rows[r];
    const v = row === undefined ? undefined : row[c];
    return v == null ? '' : v;
  };
  if (data !== null) {
    let seqRow = -1;
    for (const rowEl of childrenOf(data, 'row')) {
      const rn = Number(rowEl.attrs.r);
      seqRow = Number.isInteger(rn) && rn >= 1 ? rn - 1 : seqRow + 1;
      let seqCol = -1;
      for (const c of childrenOf(rowEl, 'c')) {
        const pos = parseCellRef(c.attrs.r);
        const col = pos === null ? seqCol + 1 : pos.col;
        seqCol = col;
        const type = c.attrs.t == null ? 'n' : c.attrs.t;
        const v = firstChild(c, 'v');
        let text = '';
        const vText = v === null ? undefined : v.text;
        if (type === 's') { const sv = shared[Number(vText)]; text = sv == null ? '' : sv; }
        else if (type === 'inlineStr') text = unescapeX(joinedText(firstChild(c, 'is') || { children: [] }, 't', ['rPh']));
        else if (type === 'str' || type === 'd') text = unescapeX(vText == null ? '' : vText);
        else if (type === 'b') text = vText !== undefined && vText.trim() === '1' ? 'TRUE' : 'FALSE';
        else if (type === 'e') text = '';
        else text = numberText(vText);
        put(pos === null ? seqRow : pos.row, col, text);
      }
    }
  }
  // 병합: 위아래로 이어진 칸은 맨 위 값을 채운다
  const merges = [];
  const mc = firstChild(root, 'mergeCells');
  if (mc !== null) {
    for (const m of childrenOf(mc, 'mergeCell')) {
      const r = parseRange(m.attrs.ref);
      if (r === null) continue;
      merges.push(r);
      if (r.r2 === r.r1) continue;
      const top = cellAt(r.r1, r.c1);
      if (top === '') continue;
      for (let rr = r.r1; rr <= Math.min(r.r2, XLSX_LIMITS.MAX_ROWS - 1); rr++) {
        for (let cc = r.c1; cc <= Math.min(r.c2, XLSX_LIMITS.MAX_COLS - 1); cc++) {
          if (cellAt(rr, cc) === '') put(rr, cc, top);
        }
      }
    }
  }
  while (rows.length > 0 && rows[rows.length - 1].every((v) => v === '')) rows.pop();
  return { rows, merges, truncated };
}

// 'xl/' 아래 상대 경로를 풀어 정규화한다 ('/xl/worksheets/a.xml', 'worksheets/a.xml')
function resolveTarget(target) {
  const t = (target == null ? '' : String(target));
  return t.startsWith('/') ? t.slice(1) : 'xl/' + t;
}

// bytes: Uint8Array, inflate: (Uint8Array) => Promise<Uint8Array>
// 돌려주는 값: { sheets: [{ name, rows, merges, truncated }] }
export async function readXlsx(bytes, inflate) {
  const entries = readZipDirectory(bytes);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const extract = makeExtractor(bytes, inflate);
  const text = async (name) => new TextDecoder('utf-8').decode(await extract(byName.get(name)));

  if (!byName.has('xl/workbook.xml')) throw fail('not_xlsx', 'xlsx 파일이 아닙니다 (xl/workbook.xml이 없습니다)');
  const workbook = parseXml(await text('xl/workbook.xml'));
  const rels = new Map();
  if (byName.has('xl/_rels/workbook.xml.rels')) {
    for (const r of childrenOf(parseXml(await text('xl/_rels/workbook.xml.rels')), 'Relationship')) rels.set(r.attrs.Id, r.attrs.Target);
  }
  const shared = byName.has('xl/sharedStrings.xml') ? readSharedStrings(parseXml(await text('xl/sharedStrings.xml'))) : [];

  const sheetEls = childrenOf(firstChild(workbook, 'sheets') || { children: [] }, 'sheet').slice(0, XLSX_LIMITS.MAX_SHEETS);
  const sheets = [];
  for (const [i, s] of sheetEls.entries()) {
    if (s.attrs.state === 'hidden' || s.attrs.state === 'veryHidden') continue;
    const target = rels.has(s.attrs.id) && rels.get(s.attrs.id) != null ? rels.get(s.attrs.id) : `worksheets/sheet${i + 1}.xml`;
    const path = resolveTarget(target);
    if (!byName.has(path)) continue;
    const parsed = readSheet(parseXml(await text(path)), shared);
    sheets.push({ name: s.attrs.name == null ? `Sheet${i + 1}` : s.attrs.name, ...parsed });
  }
  return { sheets };
}
