// 자리 반영 (2026-12-27 결정, docs/design-seat-layout.md). 환경에 의존하지 않는 순수 함수.
// 교사용 웹에서 학생을 고를 때 번호순 칸 대신 교실 자리 모양으로 보여 준다. 자리표는 학급마다 하나이고, 교사 누구나 고친다.
//
// 자리표 한 개: { rows, cols, cells }
//   rows·cols: 1 이상 SEAT_MAX(10) 이하의 정수 (줄 수, 한 줄의 칸 수)
//   cells: 길이 rows*cols인 배열, 줄 우선. 값은 학생 번호(1~SEAT_MAX_NUMBER) 또는 0(빈 자리). 이름은 넣지 않는다.
//   기준 방향: 교탁이 위. 0번 줄이 교탁에 가장 가까운 앞줄이고, 0번 칸이 그림에서 왼쪽이다.
//   교탁을 아래로 보기(뒤집기)는 기기마다 고르는 보기 설정일 뿐이고 저장값은 바뀌지 않는다(180도 돌려 그린다).
// 저장(학교 서버 Script Properties, 학급마다 키 SEAT_<학년>_<반>): { v: 1, r, c, s: cells, at: ISO 시각 }
// 응답(listStudents의 seats): { rows, cols, cells, savedAt } 또는 null(자리표 없음)

export const SEAT_MAX = 10; // 줄·칸 최댓값
export const SEAT_MAX_NUMBER = 999; // 학생 번호 최댓값
export const SEAT_MAX_STORED = 2000; // 저장 글자 수 상한 (10x10에 세 자리 번호를 꽉 채워도 500자 안팎)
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

// 저장할 글자. 검사를 지난 자리표만 받는다. 너무 길면 null (서버는 too_big으로 답한다).
export function serializeLayout(layout, nowMs) {
  const text = JSON.stringify({ v: 1, r: layout.rows, c: layout.cols, s: layout.cells, at: new Date(nowMs).toISOString() });
  return text.length <= SEAT_MAX_STORED ? text : null;
}

// 저장값 → 응답 모양 { rows, cols, cells, savedAt } 또는 null (없거나 깨졌으면)
export function parseStoredLayout(raw) {
  if (typeof raw !== 'string' || raw === '' || raw.length > SEAT_MAX_STORED) return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return null;
  }
  if (!data || data.v !== 1) return null;
  const v = validateLayout({ rows: data.r, cols: data.c, cells: data.s });
  if (!v.ok) return null;
  const savedAt = typeof data.at === 'string' && !Number.isNaN(Date.parse(data.at)) ? data.at : null;
  return { ...v.value, savedAt };
}

// ---------- 화면: 응답 읽기 ----------

// listStudents 응답의 seats 칸. 옛 서버(칸이 없음)는 supported: false라 화면은 자리 기능을 숨긴다.
// 응답: { supported, layout: { rows, cols, cells, savedAt } | null }
export function readSeatsField(result) {
  if (!result || typeof result !== 'object' || !('seats' in result)) return { supported: false, layout: null };
  if (result.seats === null) return { supported: true, layout: null };
  const s = result.seats;
  const v = validateLayout(s);
  if (!v.ok) return { supported: true, layout: null };
  return { supported: true, layout: { ...v.value, savedAt: typeof s.savedAt === 'string' ? s.savedAt : null } };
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
// - 명단에 없는 번호(전학·숨김 등)가 든 자리는 빈 자리로 보인다(저장값은 그대로).
// - 자리가 없는 학생은 unplaced(번호 순)로 모은다. 화면은 이것을 '자리 없음'에 보인다.
// - flipped: 교탁을 아래로(180도 돌려) 그린다.
// 응답: { rows, cols, front: 'top' | 'bottom', seats: [{ index, student | null }] (그리는 순서, 줄 우선), unplaced: [학생] }
// index는 저장값(cells)의 자리 번호라서 편집 동작(placeNumber 등)에 그대로 쓴다.
export function layoutView(layout, students, flipped) {
  const list = Array.isArray(students) ? students : [];
  const byNumber = new Map();
  for (const s of list) if (s && isInt(s.number, 1, Number.MAX_SAFE_INTEGER) && !byNumber.has(s.number)) byNumber.set(s.number, s);
  const placed = new Set();
  const total = layout.rows * layout.cols;
  const seats = [];
  for (let i = 0; i < total; i++) {
    const index = flipped ? total - 1 - i : i;
    const n = layout.cells[index];
    const student = n > 0 && byNumber.has(n) && !placed.has(n) ? byNumber.get(n) : null;
    if (student !== null) placed.add(n);
    seats.push({ index, student });
  }
  const unplaced = [...byNumber.values()].filter((s) => !placed.has(s.number)).sort((a, b) => a.number - b.number);
  return { rows: layout.rows, cols: layout.cols, front: flipped ? 'bottom' : 'top', seats, unplaced };
}

// ---------- 화면: 편집 동작 (모두 새 자리표를 돌려준다) ----------

// 빈 자리표
export function emptyLayout(rows, cols) {
  return { rows, cols, cells: new Array(rows * cols).fill(0) };
}

// 처음 편집할 때의 기본 자리표: 학생 수에 맞는 6칸 너비(학생이 적으면 그 수)로, 번호 순서대로 앞줄부터 채운다.
export function defaultLayout(students) {
  const numbers = (Array.isArray(students) ? students : []).map((s) => s && s.number).filter((n) => isInt(n, 1, SEAT_MAX_NUMBER));
  const uniq = [...new Set(numbers)].sort((a, b) => a - b).slice(0, SEAT_MAX * SEAT_MAX);
  const cols = Math.min(6, Math.max(1, uniq.length));
  const rows = Math.min(SEAT_MAX, Math.max(1, Math.ceil(uniq.length / cols)));
  const layout = emptyLayout(rows, cols);
  uniq.slice(0, rows * cols).forEach((n, i) => { layout.cells[i] = n; });
  return layout;
}

// 줄·칸 수 바꾸기. 남는 범위 안의 자리는 그대로 두고, 범위 밖에 있던 학생은 자리에서 빠진다('자리 없음'으로 간다).
export function resizeLayout(layout, rows, cols) {
  const r = Math.min(SEAT_MAX, Math.max(1, Math.floor(Number(rows)) || 1));
  const c = Math.min(SEAT_MAX, Math.max(1, Math.floor(Number(cols)) || 1));
  const out = emptyLayout(r, c);
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) {
      if (i < layout.rows && j < layout.cols) out.cells[i * c + j] = layout.cells[i * layout.cols + j];
    }
  }
  return out;
}

// 번호를 자리(index)에 놓는다.
// - 이미 다른 자리에 있던 학생이면 옮기고, 놓는 자리에 있던 학생은 원래 자리로 바꿔 앉힌다(맞바꾸기).
// - '자리 없음'에서 온 학생이면 놓는 자리에 있던 학생이 '자리 없음'으로 간다.
// index가 범위 밖이거나 번호가 이상하면 그대로 돌려준다.
export function placeNumber(layout, number, index) {
  if (!isInt(number, 1, SEAT_MAX_NUMBER) || !isInt(index, 0, layout.cells.length - 1)) return layout;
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

// 명단에 없는 번호를 지운다 (편집을 시작할 때: 저장하면 지금 명단 기준으로 깨끗해진다)
export function dropMissing(layout, students) {
  const have = new Set((Array.isArray(students) ? students : []).map((s) => s && s.number));
  return { rows: layout.rows, cols: layout.cols, cells: layout.cells.map((n) => (n > 0 && have.has(n) ? n : 0)) };
}

// 두 자리표가 같은가 (저장하지 않은 바꿈이 있는지 볼 때)
export function sameLayout(a, b) {
  if (a === null || b === null) return a === b;
  return a.rows === b.rows && a.cols === b.cols && a.cells.length === b.cells.length && a.cells.every((n, i) => n === b.cells[i]);
}

// ---------- 화면: 기기별 보기 설정 (localStorage) ----------
// 학생 정보는 넣지 않는다. { view: 'seats' | 'list', flip: true | false } 뿐이다.

export const SEAT_PREFS_DEFAULT = Object.freeze({ view: 'seats', flip: false });

export function parseSeatPrefs(raw) {
  let data = null;
  try {
    data = typeof raw === 'string' ? JSON.parse(raw) : null;
  } catch (e) {
    data = null;
  }
  if (!data || typeof data !== 'object') return { ...SEAT_PREFS_DEFAULT };
  return { view: data.view === 'list' ? 'list' : 'seats', flip: data.flip === true };
}

export function serializeSeatPrefs(prefs) {
  return JSON.stringify({ view: prefs && prefs.view === 'list' ? 'list' : 'seats', flip: !!(prefs && prefs.flip === true) });
}

// ---------- 화면: 오류 안내 ----------

const SEAT_ERRORS = {
  bad_seats: '자리표 모양이 올바르지 않습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
  dup_seat: '한 학생이 두 자리에 있습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
  too_big: '자리표가 너무 큽니다. 줄이나 칸을 줄여 주세요.',
  busy: '다른 선생님이 저장하는 중입니다. 잠시 뒤 다시 저장해 주세요.',
  bad_class: '그 학급을 찾을 수 없습니다. 명단이 바뀌었을 수 있으니 학급을 다시 고르세요.',
  bad_request: '요청이 올바르지 않습니다. 화면을 새로 고친 뒤 다시 해 주세요.',
  not_ready: '학교 서버가 아직 준비되지 않았습니다(명단 시트가 없습니다). 관리자에게 알려 주세요.',
  server_error: '서버에 문제가 있습니다. 잠시 뒤 다시 저장해 주세요.',
};

// 저장 실패 안내. 서버 문구는 그대로 내보내지 않고 코드만 본다.
export function describeSeatError(result) {
  const code = result && typeof result.error === 'string' ? result.error : '';
  return SEAT_ERRORS[code] || SEAT_ERRORS.server_error;
}
