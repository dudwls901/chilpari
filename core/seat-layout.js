// 자리 반영 (2026-12-27 결정, docs/design-seat-layout.md). 환경에 의존하지 않는 순수 함수.
// 교사용 웹에서 학생을 고를 때 번호순 칸 대신 교실 자리 모양으로 보여 준다. 자리표는 학급마다 하나이고, 교사 누구나 고친다.
//
// 자리표 한 개: { rows, cols, cells }
//   rows·cols: 1 이상 SEAT_MAX(12) 이하의 정수 (줄 수, 한 줄의 칸 수)
//   cells: 길이 rows*cols인 배열, 줄 우선. 값은 학생 번호(1~SEAT_MAX_NUMBER), 0(빈 자리), GAP(-1, 빈 공간: 통로·기둥 등 책상이 없는 곳).
//   한 줄(칸) 전체가 빈 공간이면 화면이 좁게 그려 통로처럼 보인다(2판, 2026-12-27).
//   기준 방향: 교탁이 위. 0번 줄이 교탁에 가장 가까운 앞줄이고, 0번 칸이 그림에서 왼쪽이다.
//   교탁을 아래로 보기(뒤집기)는 기기마다 고르는 보기 설정일 뿐이고 저장값은 바뀌지 않는다(180도 돌려 그린다).
// 저장(학교 서버 Script Properties, 학급마다 키 SEAT_<학년>_<반>): { v: 2, r, c, s: cells, n: names, at: ISO 시각 }
//   names: cells와 같은 길이. 학생이 앉은 자리에는 저장할 때 학생 시트의 이름 사본(앞 SEAT_NAME_MAX글자), 나머지는 ''.
//   명단이 바뀌어 그 번호에 다른 학생이 오면 화면이 '확인 필요'로 알린다. 1판 값({ v: 1 }, 번호만)도 읽는다(names: null).
// 응답(listStudents의 seats): { rows, cols, cells, names, savedAt } 또는 null(자리표 없음)

export const SEAT_MAX = 12; // 줄·칸 최댓값 (통로도 칸 하나를 쓴다: 1인 6열 = 자리 6 + 통로 5)
export const SEAT_MAX_NUMBER = 999; // 학생 번호 최댓값
export const SEAT_MAX_STORED = 8000; // 저장 바이트(UTF-8) 상한. 속성 값 하나 9KB 안. 12x12를 꽉 채워도 약 6KB
export const SEAT_NAME_MAX = 10; // 이름 사본 글자 수
export const SEAT_VERSION = 2; // listStudents 응답의 seatsVersion (2판 서버 표시)
export const GAP = -1; // 빈 공간
const KEY_PREFIX = 'SEAT_';
const KST_MS = 9 * 3600 * 1000;

const isInt = (v, lo, hi) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

// ---------- 검사·저장 ----------

// 화면이 보낸 자리표를 검사한다. 응답: { ok: true, value: { rows, cols, cells } } 또는 { ok: false, error: bad_seats | dup_seat }
// 빈 자리는 0 또는 null로 받아 0으로 맞춘다. 같은 번호가 두 자리에 있으면 dup_seat.
export function validateLayout(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'bad_seats' };
  const { rows, cols, cells } = input;
  if (!isInt(rows, 1, SEAT_MAX) || !isInt(cols, 1, SEAT_MAX)) return { ok: false, error: 'bad_seats' };
  if (!Array.isArray(cells) || cells.length !== rows * cols) return { ok: false, error: 'bad_seats' };
  const seen = new Set();
  const out = [];
  for (const v of cells) {
    if (v === 0 || v === null) {
      out.push(0);
      continue;
    }
    if (v === GAP) {
      out.push(GAP);
      continue;
    }
    if (!isInt(v, 1, SEAT_MAX_NUMBER)) return { ok: false, error: 'bad_seats' };
    if (seen.has(v)) return { ok: false, error: 'dup_seat' };
    seen.add(v);
    out.push(v);
  }
  return { ok: true, value: { rows, cols, cells: out } };
}

// listStudents의 넷째 인자(자리표 바꾸기) 검사. 응답: { ok: true, seats: 자리표 | null(지우기) } 또는 { ok: false, error }
// 모양: { seats: { rows, cols, cells } } 저장, { seats: null } 지우기
export function validateSeatChange(change) {
  if (!change || typeof change !== 'object' || Array.isArray(change) || !('seats' in change)) return { ok: false, error: 'bad_request' };
  if (change.seats === null) return { ok: true, seats: null };
  const v = validateLayout(change.seats);
  return v.ok ? { ok: true, seats: v.value } : v;
}

// 저장 키 이름. 학년·반은 validateClassArgs를 지난 정수.
export function seatKey(grade, klass) {
  return `${KEY_PREFIX}${grade}_${klass}`;
}

// 저장 키 이름 → { grade, class } 또는 null (이 기능의 키가 아니면 null)
export function parseSeatKey(key) {
  const m = typeof key === 'string' ? /^SEAT_([1-9]\d{0,2})_([1-9]\d{0,2})$/.exec(key) : null;
  return m ? { grade: Number(m[1]), class: Number(m[2]) } : null;
}

// UTF-8 바이트 수 (Script Properties 한도는 바이트로 잰다)
export function utf8Length(text) {
  let n = 0;
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

// 이름 사본 한 개: 앞뒤 공백을 지우고 안의 공백을 하나로, 앞 SEAT_NAME_MAX글자
export function snapshotName(name) {
  const t = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  return [...t].slice(0, SEAT_NAME_MAX).join('');
}

// 저장할 때 붙이는 이름 사본(서버가 학생 시트로 만든다). students: 지금 명단 [{ number, name }]
// 학생이 앉은 자리는 그 번호 학생의 이름 사본, 명단에 없는 번호(숨긴 학생 등)·빈 자리·빈 공간은 ''.
export function snapshotNames(layout, students) {
  const byNumber = new Map();
  for (const s of Array.isArray(students) ? students : []) if (s && !byNumber.has(s.number)) byNumber.set(s.number, s);
  return layout.cells.map((n) => (n > 0 && byNumber.has(n) ? snapshotName(byNumber.get(n).name) : ''));
}

function validNames(names, length) {
  return Array.isArray(names) && names.length === length && names.every((x) => typeof x === 'string' && [...x].length <= SEAT_NAME_MAX);
}

// 저장할 글자. 검사를 지난 자리표만 받는다. names가 없으면 모두 ''. 너무 길면 null (서버는 too_big으로 답한다).
export function serializeLayout(layout, nowMs, names) {
  const n = validNames(names, layout.cells.length) ? names : layout.cells.map(() => '');
  const text = JSON.stringify({ v: 2, r: layout.rows, c: layout.cols, s: layout.cells, n, at: new Date(nowMs).toISOString() });
  return utf8Length(text) <= SEAT_MAX_STORED ? text : null;
}

// 저장값 → 응답 모양 { rows, cols, cells, names, savedAt } 또는 null (없거나 깨졌으면). 1판 값은 names: null
export function parseStoredLayout(raw) {
  if (typeof raw !== 'string' || raw === '' || utf8Length(raw) > SEAT_MAX_STORED) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return null;
  }
  if (!data || (data.v !== 1 && data.v !== 2)) return null;
  const v = validateLayout({ rows: data.r, cols: data.c, cells: data.s });
  if (!v.ok) return null;
  if (data.v === 1 && v.value.cells.includes(GAP)) return null;
  let names = null;
  if (data.v === 2) {
    if (!validNames(data.n, v.value.cells.length)) return null;
    names = data.n.slice();
  }
  const savedAt = typeof data.at === 'string' && !Number.isNaN(Date.parse(data.at)) ? data.at : null;
  return { ...v.value, names, savedAt };
}

// ---------- 화면: 응답 읽기 ----------

// listStudents 응답의 seats 칸. 옛 서버(칸이 없음)는 supported: false라 화면은 자리 기능을 숨긴다.
// editable: 2판 서버(seatsVersion 2)인가. 옛 서버는 빈 공간·12칸을 거부하므로 화면은 편집 대신 업데이트를 안내한다.
// 응답: { supported, editable, layout: { rows, cols, cells, names, savedAt } | null }
export function readSeatsField(result) {
  if (!result || typeof result !== 'object' || !('seats' in result)) return { supported: false, editable: false, layout: null };
  const editable = result.seatsVersion === SEAT_VERSION;
  if (result.seats === null) return { supported: true, editable, layout: null };
  const s = result.seats;
  const v = validateLayout(s);
  if (!v.ok) return { supported: true, editable, layout: null };
  const names = validNames(s.names, v.value.cells.length) ? s.names.slice() : null;
  return { supported: true, editable, layout: { ...v.value, names, savedAt: typeof s.savedAt === 'string' ? s.savedAt : null } };
}

// 저장 시각 안내: '3월 2일 저장' (한국 시간). 없거나 이상하면 ''
export function savedLabel(savedAt) {
  const ms = typeof savedAt === 'string' ? Date.parse(savedAt) : NaN;
  if (Number.isNaN(ms)) return '';
  const d = new Date(ms + KST_MS);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 저장`;
}

// ---------- 화면: 명단과 합치기 ----------

// 자리표와 학생 목록(번호·이름)을 합쳐 그릴 모양을 만든다.
// - 빈 공간(GAP) 칸은 gap: true. 한 줄(칸) 전체가 빈 공간이면 rowGap[i](colGap[j])가 true라 화면이 좁게 그린다(그리는 순서 기준).
// - 명단에 없는 번호(전학·숨김 등)가 든 자리는 빈 자리로 보인다(저장값은 그대로).
// - 이름 사본(layout.names)이 있고 그 번호 학생의 이름이 다르면 check: { name: 사본 } ('확인 필요'). 그 학생은 자리 없음으로 간다.
// - 자리가 없는 학생은 unplaced(번호 순)로 모은다. 화면은 이것을 '자리 없음'에 보인다.
// - flipped: 교탁을 아래로(180도 돌려) 그린다.
// 응답: { rows, cols, front, seats: [{ index, gap, student | null, check | null }] (그리는 순서), rowGap, colGap, unplaced, checks: 확인 필요 수 }
// index는 저장값(cells)의 자리 번호라서 편집 동작(placeNumber 등)에 그대로 쓴다.
export function layoutView(layout, students, flipped) {
  const list = Array.isArray(students) ? students : [];
  const byNumber = new Map();
  for (const s of list) if (s && isInt(s.number, 1, Number.MAX_SAFE_INTEGER) && !byNumber.has(s.number)) byNumber.set(s.number, s);
  const names = Array.isArray(layout.names) && layout.names.length === layout.cells.length ? layout.names : null;
  const placed = new Set();
  const total = layout.rows * layout.cols;
  const seats = [];
  let checks = 0;
  for (let i = 0; i < total; i++) {
    const index = flipped ? total - 1 - i : i;
    const n = layout.cells[index];
    if (n === GAP) {
      seats.push({ index, gap: true, student: null, check: null });
      continue;
    }
    let student = n > 0 && byNumber.has(n) && !placed.has(n) ? byNumber.get(n) : null;
    let check = null;
    if (student !== null && names !== null && names[index] !== '' && snapshotName(student.name) !== names[index]) {
      check = { name: names[index] };
      student = null;
      checks++;
    }
    if (student !== null) placed.add(n);
    seats.push({ index, gap: false, student, check });
  }
  const isGap = (r, c) => layout.cells[r * layout.cols + c] === GAP;
  const rowGap = [];
  for (let r = 0; r < layout.rows; r++) {
    let all = true;
    for (let c = 0; c < layout.cols; c++) if (!isGap(r, c)) all = false;
    rowGap.push(all);
  }
  const colGap = [];
  for (let c = 0; c < layout.cols; c++) {
    let all = true;
    for (let r = 0; r < layout.rows; r++) if (!isGap(r, c)) all = false;
    colGap.push(all);
  }
  if (flipped) { rowGap.reverse(); colGap.reverse(); }
  const unplaced = [...byNumber.values()].filter((s) => !placed.has(s.number)).sort((a, b) => a.number - b.number);
  return { rows: layout.rows, cols: layout.cols, front: flipped ? 'bottom' : 'top', seats, rowGap, colGap, unplaced, checks };
}

// ---------- 화면: 기본 자리표와 끌어 놓기 (3판, 2026-12-27) ----------
// 따로 여는 편집 화면은 없다. 고르는 화면의 자리 격자에서 학생을 끌어 다른 자리에 놓으면 바로 저장한다.

// 빈 자리표
export function emptyLayout(rows, cols) {
  return { rows, cols, cells: new Array(rows * cols).fill(0) };
}

// 학생 번호(겹침 없이, 번호순)
function sortedNumbers(students) {
  const numbers = (Array.isArray(students) ? students : []).map((s) => s && s.number).filter((n) => isInt(n, 1, SEAT_MAX_NUMBER));
  return [...new Set(numbers)].sort((a, b) => a - b);
}

// 짝 3분단 한 줄: 짝 책상 2개 + 통로, 3번 (자리 6 + 통로 2 = 8칸)
const PAIRS = 'SS-SS-SS';

// 자리표가 없는 학급의 기본: 짝 3분단에 번호순, 앞줄 왼쪽부터. 줄 수 = 학생 수 ÷ 6 올림 (1~SEAT_MAX)
// 우리나라 중·고등학교 교실에서 가장 흔한 배치라 저장 없이도 교실 모양으로 바로 보인다.
export function defaultLayout(students) {
  const numbers = sortedNumbers(students);
  const rows = Math.min(SEAT_MAX, Math.max(1, Math.ceil(numbers.length / 6)));
  const layout = emptyLayout(rows, PAIRS.length);
  let k = 0;
  layout.cells.forEach((_, i) => {
    if (PAIRS[i % PAIRS.length] === '-') layout.cells[i] = GAP;
    else if (k < numbers.length) layout.cells[i] = numbers[k++];
  });
  return layout;
}

// 자리가 없는 학생보다 빈 자리가 적으면 뒷줄을 더해 놓을 곳을 만든다(뒷줄의 자리·빈 공간 모양을 따른다, SEAT_MAX줄까지).
// 이름 사본(names)과 저장 시각(savedAt)은 그대로 이어 간다(더한 칸의 이름은 ''). 더할 필요가 없으면 받은 것을 그대로 돌려준다.
export function growLayout(layout, students) {
  const view = layoutView(layout, students, false);
  const free = view.seats.filter((c) => !c.gap && c.student === null && c.check === null).length;
  let need = view.unplaced.length - free;
  if (need <= 0 || layout.rows >= SEAT_MAX) return layout;
  // 본뜰 줄: 모두 빈 공간(통로 줄)이 아닌 가장 뒷줄. 없으면 모두 자리
  let pattern = new Array(layout.cols).fill(0);
  for (let r = layout.rows - 1; r >= 0; r--) {
    const row = layout.cells.slice(r * layout.cols, (r + 1) * layout.cols);
    if (row.some((n) => n !== GAP)) { pattern = row.map((n) => (n === GAP ? GAP : 0)); break; }
  }
  const perRow = pattern.filter((n) => n !== GAP).length;
  const cells = layout.cells.slice();
  const names = Array.isArray(layout.names) && layout.names.length === layout.cells.length ? layout.names.slice() : null;
  let rows = layout.rows;
  while (need > 0 && rows < SEAT_MAX) {
    cells.push(...pattern);
    if (names !== null) names.push(...pattern.map(() => ''));
    rows++;
    need -= perRow;
  }
  const out = { ...layout, rows, cells };
  if ('names' in layout) out.names = names;
  return out;
}

// 편집 전에 명단과 맞춰 저장할 수 있는 자리표로 만든다(이름 사본은 떼고, 저장할 때 서버가 다시 붙인다).
// - 명단에 없는 번호는 빈 자리로.
// - 이름 사본과 이름이 다른 자리('확인 필요'): 사본 이름의 학생이 명단에 딱 한 명이고 아직 자리가 없으면 그 학생을(번호가 바뀐 경우), 아니면 빈 자리로.
// 응답: { layout, fixed: 이름으로 다시 앉힌 수, cleared: 비운 확인 필요 자리 수 }
export function resolveForEdit(layout, students) {
  const list = Array.isArray(students) ? students : [];
  const byNumber = new Map();
  const byName = new Map();
  for (const s of list) {
    if (!s || !isInt(s.number, 1, SEAT_MAX_NUMBER) || byNumber.has(s.number)) continue;
    byNumber.set(s.number, s);
    const key = snapshotName(s.name);
    byName.set(key, [...(byName.get(key) || []), s.number]);
  }
  const names = Array.isArray(layout.names) && layout.names.length === layout.cells.length ? layout.names : null;
  const ok = (n, i) => n > 0 && byNumber.has(n) && (names === null || names[i] === '' || snapshotName(byNumber.get(n).name) === names[i]);
  const used = new Set(layout.cells.filter((n, i) => ok(n, i)));
  let fixed = 0;
  let cleared = 0;
  const cells = layout.cells.map((n, i) => {
    if (n === GAP || n === 0) return n;
    if (!byNumber.has(n)) return 0;
    if (ok(n, i)) return n;
    const cands = byName.get(names[i]) || [];
    if (cands.length === 1 && !used.has(cands[0])) {
      used.add(cands[0]);
      fixed++;
      return cands[0];
    }
    cleared++;
    return 0;
  });
  return { layout: { rows: layout.rows, cols: layout.cols, cells }, fixed, cleared };
}

// 번호를 자리(index)에 놓는다.
// - 이미 다른 자리에 있던 학생이면 옮기고, 놓는 자리에 있던 학생은 원래 자리로 바꿔 앉힌다(맞바꾸기).
// - '자리 없음'에서 온 학생이면 놓는 자리에 있던 학생이 '자리 없음'으로 간다.
// index가 범위 밖이거나 빈 공간이거나 번호가 이상하면 그대로 돌려준다.
export function placeNumber(layout, number, index) {
  if (!isInt(number, 1, SEAT_MAX_NUMBER) || !isInt(index, 0, layout.cells.length - 1) || layout.cells[index] === GAP) return layout;
  const cells = layout.cells.slice();
  const from = cells.indexOf(number);
  if (from === index) return layout;
  const occupant = cells[index];
  cells[index] = number;
  if (from >= 0) cells[from] = occupant;
  return { rows: layout.rows, cols: layout.cols, cells };
}

// 번호를 자리에서 뺀다('자리 없음'으로). 없으면 그대로.
export function removeNumber(layout, number) {
  if (!layout.cells.includes(number)) return layout;
  return { rows: layout.rows, cols: layout.cols, cells: layout.cells.map((n) => (n === number ? 0 : n)) };
}

// 끌어 놓기 한 번. shown: 화면에 그린 자리표(저장값 또는 기본, growLayout을 지난 것), target: 자리 index 또는 null('자리 없음'으로)
// 명단과 먼저 맞춘 뒤(resolveForEdit) 놓는다. 응답: { changed, layout: 저장할 { rows, cols, cells }, tidied: 명단이 바뀌어 정리한 자리 수 }
// 놓아도 자리가 그대로면(같은 자리, 빈 공간, 이미 자리 없음) changed: false이고 저장하지 않는다.
export function dropStudent(shown, students, number, target) {
  const r = resolveForEdit(shown, students);
  const next = target === null ? removeNumber(r.layout, number) : placeNumber(r.layout, number, target);
  const changed = next !== r.layout && next.cells.some((n, i) => n !== r.layout.cells[i]);
  return { changed, layout: next, tidied: r.fixed + r.cleared };
}

// ---------- 화면: 기기별 보기 설정 (localStorage) ----------
// 학생 정보는 넣지 않는다. { flip: true | false }(교탁을 아래로) 뿐이다. 3판에서 번호순 보기를 없앴다(옛 값의 view는 무시한다).

export const SEAT_PREFS_DEFAULT = Object.freeze({ flip: false });

export function parseSeatPrefs(raw) {
  let data = null;
  try {
    data = typeof raw === 'string' ? JSON.parse(raw) : null;
  } catch (e) {
    data = null;
  }
  if (!data || typeof data !== 'object') return { ...SEAT_PREFS_DEFAULT };
  return { flip: data.flip === true };
}

export function serializeSeatPrefs(prefs) {
  return JSON.stringify({ flip: !!(prefs && prefs.flip === true) });
}

// ---------- 화면: 오류 안내 ----------

const SEAT_ERRORS = {
  bad_seats: '자리표 모양이 올바르지 않습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
  dup_seat: '한 학생이 두 자리에 있습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
  too_big: '자리표가 너무 큽니다. 되돌리기를 눌러 주세요.',
  old_server: '학교 서버가 옛 버전이라 자리를 바꿀 수 없습니다. 학교 관리자에게 서버 업데이트를 부탁해 주세요.',
  busy: '다른 선생님이 저장하는 중입니다. 잠시 뒤 다시 옮겨 주세요.',
  bad_class: '그 학급을 찾을 수 없습니다. 명단이 바뀌었을 수 있으니 학급을 다시 고르세요.',
  bad_request: '요청이 올바르지 않습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
  not_ready: '학교 서버가 아직 준비되지 않았습니다(명단 시트가 없습니다). 관리자에게 알려 주세요.',
  server_error: '서버에 문제가 있습니다. 잠시 뒤 다시 옮겨 주세요.',
};

// 저장 실패 안내. 서버 문구는 그대로 내보내지 않고 코드만 본다.
export function describeSeatError(result) {
  const code = result && typeof result.error === 'string' ? result.error : '';
  return SEAT_ERRORS[code] || SEAT_ERRORS.server_error;
}
