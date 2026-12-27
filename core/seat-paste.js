// 자리표 붙여넣기 (2026-12-27, docs/design-seat-layout.md 6장). 환경에 의존하지 않는 순수 함수.
// 선생님이 엑셀·구글 시트·한글에서 자리표 칸을 복사해 붙여 넣으면, 같은 모양으로 지금 학급 명단에 맞춰 앉힌다.
// 붙여 넣은 글은 브라우저 안에서만 읽는다(저장할 때는 번호만 학교 서버로 간다).
//
// 칸 하나: 비어 있으면 빈 공간(GAP), '빈자리'·'공석'·'X'·'-'면 빈 자리(0), 그 밖에는 이름 / 번호 / '번호 이름' / '이름(번호)'.
// 맞추기: 이름이 같은 학생(띄어쓰기 무시) → 동명이인이면 함께 적은 번호로 가르기 → 이름으로 못 찾으면 번호로(알림) → 번호만 있으면 번호로.
// '교탁'·'칠판' 같은 글만 있는 줄은 버린다. 그 줄이 표 아래쪽에 있었으면 그림을 180도 돌린다(저장값은 늘 교탁이 위).

import { GAP, SEAT_MAX } from './seat-layout.js';

// 탭·줄바꿈으로 나눈 표. 엑셀이 따옴표로 감싼 칸(칸 안 줄바꿈·탭·따옴표 "")도 읽는다.
export function splitTable(text) {
  const src = typeof text === 'string' ? text.replace(/\r\n?/g, '\n') : '';
  const rows = [];
  let row = [];
  let cell = '';
  let i = 0;
  let atCellStart = true;
  while (i < src.length) {
    const ch = src[i];
    if (atCellStart && ch === '"') {
      // 따옴표 칸: 닫는 따옴표 뒤가 탭·줄바꿈·끝일 때만 따옴표 칸으로 본다
      let j = i + 1;
      let buf = '';
      let closed = false;
      while (j < src.length) {
        if (src[j] === '"' && src[j + 1] === '"') { buf += '"'; j += 2; continue; }
        if (src[j] === '"') { closed = true; break; }
        buf += src[j];
        j++;
      }
      if (closed && (j + 1 >= src.length || src[j + 1] === '\t' || src[j + 1] === '\n')) {
        cell = buf;
        i = j + 1;
        atCellStart = false;
        continue;
      }
    }
    if (ch === '\t') { row.push(cell); cell = ''; atCellStart = true; i++; continue; }
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; atCellStart = true; i++; continue; }
    cell += ch;
    atCellStart = false;
    i++;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

const clean = (v) => String(v).replace(/\s+/g, ' ').trim();
const nameKey = (v) => String(v).replace(/\s+/g, '');
const FRONT_RE = /^(교탁|칠판|교단|앞|앞쪽|앞면|전면|교사|교사석|교사책상|선생님|선생님자리|tv|티비|모니터|스크린|화이트보드|전자칠판)$/i;
const EMPTY_RE = /^(빈자리|빈칸|공석|없음|x|-|–|—|·|\.)$/i;
const isFront = (t) => FRONT_RE.test(nameKey(t).replace(/[[\]()<>【】〈〉{}"'*]/g, ''));

// 칸 글 → { number, name } (둘 다 없을 수 있다)
export function parseCellText(text) {
  const t = clean(text);
  let m = /^(\d{1,3})\s*번?\s*[.)\-:,]?\s*(.*)$/.exec(t);
  if (m) return { number: Number(m[1]), name: m[2].trim() };
  m = /^(.*?\S)\s*[([]?\s*(\d{1,3})\s*번?\s*[)\]]?$/.exec(t);
  if (m) return { number: Number(m[2]), name: m[1].trim() };
  return { number: null, name: t };
}

// 붙여 넣은 글을 자리표로. students: 지금 학급 명단 [{ number, name }]
// 성공: { ok: true, layout: { rows, cols, cells }, issues: [{ row, col, text, reason }], placed, flipped }
//   issues.reason: not_found(명단에서 못 찾음) | ambiguous(같은 이름이 여럿) | duplicate(이미 다른 칸에 앉음) | name_differs(이름은 다르지만 번호로 앉힘)
//   row·col은 결과 그림(교탁이 위)에서 앞에서 몇째 줄, 왼쪽에서 몇째 칸 (1부터)
// 실패: { ok: false, error: 'empty' | 'too_big_grid', rows?, cols? }
export function parseSeatPaste(text, students) {
  let grid = splitTable(text).map((r) => r.map(clean));
  // 교탁 줄 찾아 버리기
  const frontRows = [];
  grid.forEach((r, i) => {
    const filled = r.filter((c) => c !== '');
    if (filled.length > 0 && filled.every(isFront)) frontRows.push(i);
  });
  const height = grid.length;
  const flipped = frontRows.length > 0 && frontRows.every((i) => i >= height / 2);
  grid = grid.filter((_, i) => !frontRows.includes(i)).map((r) => r.map((c) => (isFront(c) ? '' : c)));
  // 위아래·양옆 빈 줄·칸 잘라 내기
  const width = grid.reduce((w, r) => Math.max(w, r.length), 0);
  grid = grid.map((r) => [...r, ...new Array(width - r.length).fill('')]);
  const filledRow = (r) => r.some((c) => c !== '');
  while (grid.length > 0 && !filledRow(grid[0])) grid.shift();
  while (grid.length > 0 && !filledRow(grid[grid.length - 1])) grid.pop();
  if (grid.length === 0) return { ok: false, error: 'empty' };
  const colFilled = (j) => grid.some((r) => r[j] !== '');
  let left = 0;
  let right = width - 1;
  while (!colFilled(left)) left++;
  while (!colFilled(right)) right--;
  grid = grid.map((r) => r.slice(left, right + 1));
  if (flipped) grid = grid.reverse().map((r) => r.slice().reverse());
  const rows = grid.length;
  const cols = grid[0].length;
  if (rows > SEAT_MAX || cols > SEAT_MAX) return { ok: false, error: 'too_big_grid', rows, cols };

  const byNumber = new Map();
  const byName = new Map();
  for (const s of Array.isArray(students) ? students : []) {
    if (!s || !Number.isInteger(s.number) || byNumber.has(s.number)) continue;
    byNumber.set(s.number, s);
    const key = nameKey(s.name);
    byName.set(key, [...(byName.get(key) || []), s]);
  }
  const placedNumbers = new Set();
  const issues = [];
  const cells = [];
  grid.forEach((r, ri) => r.forEach((text, ci) => {
    const issue = (reason) => issues.push({ row: ri + 1, col: ci + 1, text, reason });
    if (text === '') { cells.push(GAP); return; }
    if (EMPTY_RE.test(nameKey(text))) { cells.push(0); return; }
    const { number, name } = parseCellText(text);
    let found = null;
    if (name !== '') {
      const cands = byName.get(nameKey(name)) || [];
      if (cands.length === 1) found = cands[0];
      else if (cands.length > 1) {
        found = cands.filter((s) => s.number === number)[0] || null;
        if (found === null) { issue('ambiguous'); cells.push(0); return; }
      } else if (number !== null && byNumber.has(number)) {
        found = byNumber.get(number);
        issue('name_differs');
      }
    } else if (number !== null && byNumber.has(number)) {
      found = byNumber.get(number);
    }
    if (found === null) { issue('not_found'); cells.push(0); return; }
    if (placedNumbers.has(found.number)) { issue('duplicate'); cells.push(0); return; }
    placedNumbers.add(found.number);
    cells.push(found.number);
  }));
  return { ok: true, layout: { rows, cols, cells }, issues, placed: placedNumbers.size, flipped };
}

// 화면용 안내
export function describePasteIssue(issue) {
  const where = `앞에서 ${issue.row}째 줄 왼쪽에서 ${issue.col}째 칸 "${issue.text}"`;
  const why = {
    not_found: '명단에서 찾지 못해 빈 자리로 둡니다',
    ambiguous: '이름이 같은 학생이 여럿이라 빈 자리로 둡니다(번호를 함께 적어 주세요)',
    duplicate: '이미 다른 칸에 앉은 학생이라 빈 자리로 둡니다',
    name_differs: '이름이 명단과 달라 번호로 앉혔습니다',
  }[issue.reason] || '확인이 필요합니다';
  return `${where}: ${why}`;
}

export function describePasteError(result) {
  const code = result && result.error;
  if (code === 'too_big_grid') return `표가 너무 큽니다(${result.rows}줄 ${result.cols}칸). ${SEAT_MAX}줄 ${SEAT_MAX}칸까지 붙여 넣을 수 있습니다.`;
  return '붙여 넣은 표가 비어 있습니다. 엑셀·한글의 자리표 칸을 골라 복사한 뒤 붙여 넣어 주세요.';
}
