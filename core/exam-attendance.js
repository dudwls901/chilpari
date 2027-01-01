// 시험 응시 현황 (2026-12-31 현장 요구, docs/design-board-pages.md 7장 시험 화면 2판).
// 2027-01-01 사용자 결정: 담임 선생님이 시험 날 아침 한 번, **그 반 칠판 화면에서** 재적·결번·결시생(번호·사유)을 넣는다(교사용 웹 칸은 없앴다).
// - 칠판은 칠판 토큰으로 boardInfo의 넷째 인자(선택 개체)를 써서 자기 반 명단을 받고(examRoster) 저장한다(examAttend). 공개 함수 13개 그대로.
// - 저장은 학교 서버 Script Properties의 학년·반·날짜마다 키 하나(XATT_<학년>_<반>_<YYYYMMDD>, JSON). 운영자 쪽으로 가지 않는다(절대 규칙 2).
// - 결시생 이름은 서버가 학생 탭에서 번호로 붙인다(화면이 보낸 이름은 믿지 않는다). 칠판은 그 학교 서버에서 자기 반 것만 받는다.
// - 응시 = 재적 − 결시. 감독 선생님 이름 칸은 두지 않는다(현장 요구: 화면에 나오면 안 된다).
// - 그 날이 지나면 정리 작업이 키를 지운다.
// 서버(server/Exam.js)·칠판(웹·앱 오프라인 화면)이 같은 검사·모양을 쓴다.
import { cleanNoticeText } from './notice.js';
import { normalizeYmd, parseStoredExam, isActiveExam, MAX_GRADE } from './exam-timetable.js';

export const ATT_PREFIX = 'XATT_';
export const MAX_CLASS = 99; // 칠판 연결의 반 상한과 같다
export const ENROLLED_MAX = 60; // 재적 상한
export const NUMBER_MAX = 99; // 번호 상한
export const MISSING_MAX = 20; // 결번 수 상한
export const ABSENT_MAX = 20; // 결시생 수 상한
export const REASON_MAX = 20; // 결시 사유 글자 수
export const NAME_MAX = 10; // 칠판에 싣는 이름 글자 수(학생 탭 이름의 앞 10자)

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d{1,3}$/.test(v.trim())) return Number(v.trim());
  return null;
};
const isYmd = (s) => typeof s === 'string' && /^\d{8}$/.test(s);
const pad2 = (n) => (n < 10 ? '0' : '') + n;

// 결번: 숫자 배열 또는 '3, 17' 같은 글자. 성공: { ok, list (오름차순) } 실패: { ok: false }
export function parseNumberList(v) {
  let raw;
  if (Array.isArray(v)) raw = v;
  else if (typeof v === 'string') raw = v.split(/[\s,·、]+/).filter((x) => x !== '');
  else if (v === undefined || v === null) raw = [];
  else return { ok: false };
  const out = [];
  for (const x of raw) {
    const n = toInt(x);
    if (n === null || n < 1 || n > NUMBER_MAX || out.indexOf(n) >= 0) return { ok: false };
    out.push(n);
  }
  out.sort((a, b) => a - b);
  return { ok: true, list: out };
}

// 담임의 저장 요청을 검사한다.
// req: { grade, class, ymd, enrolled, missing: [번호] | '3, 17', absent: [{ number, reason }] }
// exam: 그 학년의 저장된 시험 시간표(parseStoredExam 전 값도 됨), todayYmd: 서버의 오늘
// 성공: { ok, value: { grade, class, ymd, enrolled, missing, absent: [{ number, reason }] (번호 순) } }
// 실패: bad_target | att_no_exam(그 날짜가 이 학년 시험 날이 아니거나 지남) | bad_enrolled | bad_missing | bad_absent | att_reason_too_long
export function validateAttendRequest(req, examIn, todayYmd) {
  const r = req && typeof req === 'object' ? req : {};
  const grade = toInt(r.grade);
  const klass = toInt(r['class']);
  if (grade === null || grade < 1 || grade > MAX_GRADE || klass === null || klass < 1 || klass > MAX_CLASS) return { ok: false, error: 'bad_target' };
  const ymd = normalizeYmd(r.ymd);
  const exam = parseStoredExam(examIn);
  if (ymd === null || !exam || exam.grade !== grade || !exam.days.some((d) => d.ymd === ymd) || (isYmd(todayYmd) && ymd < todayYmd)) return { ok: false, error: 'att_no_exam' };
  const enrolled = toInt(r.enrolled);
  if (enrolled === null || enrolled < 0 || enrolled > ENROLLED_MAX) return { ok: false, error: 'bad_enrolled' };
  const miss = parseNumberList(r.missing);
  if (!miss.ok || miss.list.length > MISSING_MAX) return { ok: false, error: 'bad_missing' };
  if (!Array.isArray(r.absent) || r.absent.length > ABSENT_MAX || r.absent.length > enrolled) return { ok: false, error: 'bad_absent' };
  const absent = [];
  for (const a of r.absent) {
    const o = a && typeof a === 'object' ? a : {};
    const number = toInt(o.number);
    if (number === null || number < 1 || number > NUMBER_MAX || miss.list.indexOf(number) >= 0 || absent.some((x) => x.number === number)) return { ok: false, error: 'bad_absent' };
    const reason = cleanNoticeText(o.reason);
    if ([...reason].length > REASON_MAX) return { ok: false, error: 'att_reason_too_long' };
    absent.push({ number, reason });
  }
  absent.sort((a, b) => a.number - b.number);
  return { ok: true, value: { grade, class: klass, ymd, enrolled, missing: miss.list, absent } };
}

// 결시생 번호에 학생 탭 이름을 붙인다. students: [{ number, name }] (그 반, 숨긴 학생 제외)
// 성공: { ok, absent: [{ number, name, reason }] } 실패: { ok: false, error: 'bad_student' } (명단에 없는 번호)
export function attachNames(absent, students) {
  const list = Array.isArray(students) ? students : [];
  const out = [];
  for (const a of absent) {
    const s = list.filter((x) => x && x.number === a.number)[0];
    if (!s || typeof s.name !== 'string') return { ok: false, error: 'bad_student' };
    out.push({ number: a.number, name: [...cleanNoticeText(s.name)].slice(0, NAME_MAX).join(''), reason: a.reason });
  }
  return { ok: true, absent: out };
}

// 명단으로 미리 채울 값: 재적(명단 인원)과 결번(1부터 마지막 번호 사이 빈 번호, MISSING_MAX개까지)
export function rosterDefaults(students) {
  const nums = (Array.isArray(students) ? students : []).map((s) => (s ? s.number : null)).filter((n) => Number.isInteger(n) && n >= 1 && n <= NUMBER_MAX);
  const max = nums.length ? Math.max.apply(null, nums) : 0;
  const missing = [];
  for (let n = 1; n <= max && missing.length < MISSING_MAX; n++) if (nums.indexOf(n) < 0) missing.push(n);
  return { enrolled: Math.min(nums.length, ENROLLED_MAX), missing };
}

export const attendanceKey = (grade, klass, ymd) => `${ATT_PREFIX}${grade}_${klass}_${ymd}`;
export function parseAttendanceKey(key) {
  const m = typeof key === 'string' ? /^XATT_(\d{1,2})_(\d{1,2})_(\d{8})$/.exec(key) : null;
  if (!m) return null;
  const grade = Number(m[1]);
  const klass = Number(m[2]);
  if (grade < 1 || grade > MAX_GRADE || klass < 1 || klass > MAX_CLASS) return null;
  return { grade, class: klass, ymd: m[3] };
}

// 저장 모양: { v: 1, grade, class, ymd, enrolled, missing, absent: [{ number, name, reason }], savedAt }
export function makeStoredAttendance(value, absentWithNames, nowMs) {
  return { v: 1, grade: value.grade, class: value['class'], ymd: value.ymd, enrolled: value.enrolled, missing: value.missing, absent: absentWithNames, savedAt: Math.floor(nowMs) };
}

// 저장 글자·칠판이 받은 값을 다시 검사해 읽는다. 틀리면 null
export function parseStoredAttendance(raw) {
  let o = raw;
  if (typeof raw === 'string') {
    try { o = JSON.parse(raw); } catch (e) { return null; }
  }
  if (!o || typeof o !== 'object') return null;
  const grade = toInt(o.grade);
  const klass = toInt(o['class']);
  if (grade === null || grade < 1 || grade > MAX_GRADE || klass === null || klass < 1 || klass > MAX_CLASS || !isYmd(o.ymd)) return null;
  const enrolled = toInt(o.enrolled);
  if (enrolled === null || enrolled < 0 || enrolled > ENROLLED_MAX) return null;
  const miss = parseNumberList(o.missing);
  if (!miss.ok || miss.list.length > MISSING_MAX) return null;
  if (!Array.isArray(o.absent) || o.absent.length > ABSENT_MAX || o.absent.length > enrolled) return null;
  const absent = [];
  for (const a of o.absent) {
    if (!a || typeof a !== 'object') return null;
    const number = toInt(a.number);
    const name = cleanNoticeText(a.name);
    const reason = cleanNoticeText(a.reason);
    if (number === null || number < 1 || number > NUMBER_MAX || absent.some((x) => x.number === number)) return null;
    if (name === '' || [...name].length > NAME_MAX || [...reason].length > REASON_MAX) return null;
    absent.push({ number, name, reason });
  }
  absent.sort((a, b) => a.number - b.number);
  return { v: 1, grade, class: klass, ymd: o.ymd, enrolled, missing: miss.list, absent, savedAt: Number.isFinite(o.savedAt) ? o.savedAt : 0 };
}

// 칠판에 보낼 값(오늘 것만): { grade, class, ymd, enrolled, missing, absent, savedAt } 또는 null
// savedAt(넣은 시각)은 칠판 오른쪽 칸 머리에 `08:12 넣음`으로 보인다(누가 고쳤는지 모를 때 언제인지는 보이게)
export function boardAttendance(att, todayYmd) {
  if (!att || att.ymd !== todayYmd) return null;
  return { grade: att.grade, class: att['class'], ymd: att.ymd, enrolled: att.enrolled, missing: att.missing, absent: att.absent, savedAt: att.savedAt || 0 };
}

// 정리 작업: 지난 날짜·깨진 값·시험 시간표가 없어진 학년의 키는 지운다
export function shouldPurgeAttendance(key, raw, examsByGrade, todayYmd) {
  const k = parseAttendanceKey(key);
  if (!k) return false; // 다른 키는 건드리지 않는다
  const att = parseStoredAttendance(raw);
  if (!att || att.ymd < todayYmd) return true;
  const exam = examsByGrade ? examsByGrade[k.grade] : null;
  return !exam || !isActiveExam(exam, todayYmd);
}

// 학번: 학년 한 자리 + 반 두 자리 + 번호 두 자리 (예: 2학년 5반 7번 → 20507) ([제안] 흔히 쓰는 모양)
export function studentId(grade, klass, number) {
  return `${grade}${pad2(klass)}${pad2(number)}`;
}

// 칠판 오른쪽 반 칸의 모양. att: boardAttendance 값(검사 전 값도 됨) 또는 null
// 돌려줌: { entered: false } 또는 { entered, enrolled, present, absentCount, missingText, rows: [{ id, name, reason }] }
export function attendanceView(attIn, grade, klass) {
  const att = attIn ? parseStoredAttendance(attIn) : null;
  if (!att || att.grade !== grade || att['class'] !== klass) return { entered: false };
  const absentCount = att.absent.length;
  return {
    entered: true,
    enrolled: att.enrolled,
    present: Math.max(0, att.enrolled - absentCount),
    absentCount,
    missingText: att.missing.length ? att.missing.map((n) => n + '번').join(', ') : '없음',
    rows: att.absent.map((a) => ({ id: studentId(att.grade, att['class'], a.number), name: a.name, reason: a.reason || '-' })),
    savedText: att.savedAt > 0 ? hhmm(new Date(att.savedAt)) : '',
  };
}
const hhmm = (d) => pad2(d.getHours()) + ':' + pad2(d.getMinutes());

// ---------- 칠판에서 넣기 (2027-01-01 사용자 결정) ----------
// boardInfo(토큰, 학년, 반, 넷째 인자)의 넷째 인자: 숫자면 예전처럼 주 넘기기(weekOffset).
// 개체면 { examRoster: true }(이 반 명단 받기) 또는 { examAttend: { enrolled, missing, absent: [{ number, reason }] } }(저장).
// 돌려줌: { mode: 'info', week } | { mode: 'roster' } | { mode: 'attend', req }
export function boardInfoMode(arg) {
  if (arg && typeof arg === 'object' && !Array.isArray(arg)) {
    if (arg.examAttend && typeof arg.examAttend === 'object' && !Array.isArray(arg.examAttend)) return { mode: 'attend', req: arg.examAttend };
    if (arg.examRoster === true) return { mode: 'roster' };
    return { mode: 'info', week: 0 };
  }
  return { mode: 'info', week: arg };
}

// 칠판 저장 요청을 그 칠판의 학년·반·서버의 오늘로 묶는다. 화면이 보낸 학년·반·날짜는 쓰지 않는다(그 칠판 반, 오늘 것만 쓸 수 있다).
export function boardAttendRequest(req, grade, klass, todayYmd) {
  const r = req && typeof req === 'object' ? req : {};
  return { grade, class: klass, ymd: todayYmd, enrolled: r.enrolled, missing: r.missing, absent: r.absent };
}

// 결시 사유 빠른 단추. 자판 없이 고른다(칠판 자판은 불편하다, docs/poc2-field-notes.md). 직접 쓰기는 선택
export const REASON_CHIPS = Object.freeze(['질병', '인정', '기타']);

// 편집 상태를 만든다. students: 이 반 명단 [{ number, name }], att: 오늘 넣어 둔 값(boardAttendance 모양) 또는 null
// 돌려줌: { enrolled, missing, students, absent: [{ number, name, reason }] }  (넣어 둔 값이 있으면 그 값, 없으면 명단으로)
export function editorInit(students, att, grade, klass, todayYmd) {
  const list = (Array.isArray(students) ? students : []).filter((s) => s && Number.isInteger(s.number) && s.number >= 1 && s.number <= NUMBER_MAX && typeof s.name === 'string')
    .map((s) => ({ number: s.number, name: [...cleanNoticeText(s.name)].slice(0, NAME_MAX).join('') }))
    .sort((a, b) => a.number - b.number);
  const old = att ? parseStoredAttendance(att) : null;
  const def = rosterDefaults(list);
  if (old && old.grade === grade && old['class'] === klass && old.ymd === todayYmd) {
    return { enrolled: old.enrolled, missing: old.missing.slice(), students: list, absent: old.absent.map((a) => ({ number: a.number, name: a.name, reason: a.reason })) };
  }
  return { enrolled: def.enrolled, missing: def.missing, students: list, absent: [] };
}

const copyState = (st, patch) => ({ enrolled: st.enrolled, missing: st.missing, students: st.students, absent: st.absent, ...patch });

// 명단 칸을 눌렀다: 결시로 더하거나 뺀다. 결번이거나 20명·재적을 넘으면 그대로
export function editorToggle(st, number) {
  if (st.absent.some((a) => a.number === number)) return copyState(st, { absent: st.absent.filter((a) => a.number !== number) });
  const s = st.students.filter((x) => x.number === number)[0];
  if (!s || st.missing.indexOf(number) >= 0 || st.absent.length >= ABSENT_MAX || st.absent.length >= st.enrolled) return st;
  const absent = st.absent.concat([{ number, name: s.name, reason: '' }]).sort((a, b) => a.number - b.number);
  return copyState(st, { absent });
}

// 사유 고르기: toggle이면(빠른 단추) 같은 단추를 다시 누를 때 지운다. 직접 쓴 글(toggle 아님)은 그대로 두고 20자까지
export function editorReason(st, number, reason, toggle) {
  const text = [...cleanNoticeText(reason)].slice(0, REASON_MAX).join('');
  return copyState(st, { absent: st.absent.map((a) => (a.number === number ? { number: a.number, name: a.name, reason: toggle && a.reason === text ? '' : text } : a)) });
}

// 재적 − / +. 결시생 수보다 작게, 0보다 작게, 60보다 크게 못 한다
export function editorEnrolled(st, delta) {
  const next = Math.max(st.absent.length, 0, Math.min(ENROLLED_MAX, st.enrolled + delta));
  return next === st.enrolled ? st : copyState(st, { enrolled: next });
}

// 서버로 보낼 값 (boardInfo 넷째 인자의 examAttend)
export function editorRequest(st) {
  return { enrolled: st.enrolled, missing: st.missing.slice(), absent: st.absent.map((a) => ({ number: a.number, reason: a.reason })) };
}

// 그릴 값: 숫자, 명단 칸(결번 칸 포함, 번호 순), 결시생 줄
export function editorView(st, grade, klass) {
  const byNum = {};
  st.students.forEach((s) => { byNum[s.number] = s; });
  const nums = st.students.map((s) => s.number).concat(st.missing).filter((v, i, arr) => arr.indexOf(v) === i).sort((a, b) => a - b);
  const cells = nums.map((num) => {
    const s = byNum[num];
    return { number: num, name: s ? s.name : '', missing: st.missing.indexOf(num) >= 0, absent: st.absent.some((a) => a.number === num) };
  });
  return {
    enrolled: st.enrolled,
    present: Math.max(0, st.enrolled - st.absent.length),
    absentCount: st.absent.length,
    missingText: st.missing.length ? st.missing.map((v) => v + '번').join(', ') : '없음',
    cells,
    rows: st.absent.map((a) => ({ number: a.number, id: studentId(grade, klass, a.number), name: a.name, reason: a.reason, chip: REASON_CHIPS.indexOf(a.reason) >= 0 ? a.reason : a.reason ? '직접' : '' })),
    full: st.absent.length >= ABSENT_MAX || st.absent.length >= st.enrolled,
  };
}

// 칠판 편집 창의 안내 (칠판은 고정 문구만 보인다)
export const ATT_ERROR_TEXT = Object.freeze({
  bad_target: '이 칠판의 학년·반을 확인하세요.',
  att_no_exam: '오늘은 이 학년 시험 날이 아닙니다. 시험 날에만 넣을 수 있습니다.',
  bad_enrolled: '재적을 확인하세요(0~60명).',
  bad_missing: '결번을 확인하세요.',
  bad_absent: '결시생을 확인하세요. 결번인 번호나 재적보다 많은 학생은 넣을 수 없습니다(20명까지).',
  att_reason_too_long: '결시 사유는 20자까지 쓸 수 있습니다.',
  bad_student: '명단이 바뀌었습니다. 닫고 다시 여세요.',
  no_roster: '이 반 명단이 학교 서버에 없습니다. 학교 관리자에게 명단 등록을 부탁하세요.',
  not_ready: '학생 명단이 아직 없습니다. 학교 관리자에게 명단 등록을 부탁하세요.',
  bad_token: '칠판 연결이 끊겼습니다. 연결 설정을 확인하세요.',
  busy: '다른 곳에서 저장하는 중입니다. 잠시 뒤 다시 누르세요.',
  too_big: '응시 현황이 너무 큽니다.',
  bad_action: '학교 서버 업데이트가 필요합니다. 학교 관리자에게 알려 주세요.',
  network: '학교 서버에 닿지 못했습니다. 인터넷 연결을 확인하고 다시 누르세요.',
  server_error: '서버 오류로 저장하지 못했습니다. 잠시 뒤 다시 누르세요.',
});
export function describeAttError(error) {
  return Object.prototype.hasOwnProperty.call(ATT_ERROR_TEXT, error) ? ATT_ERROR_TEXT[error] : ATT_ERROR_TEXT.server_error;
}
