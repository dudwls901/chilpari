// 시험 응시 현황 (2026-12-31 현장 요구, docs/design-board-pages.md 7장 시험 화면 2판).
// 담임 선생님이 시험 날 아침 한 번, 교사용 웹에서 자기 반의 재적·결번·결시생(번호·사유)을 넣는다.
// - 저장은 학교 서버 Script Properties의 학년·반·날짜마다 키 하나(XATT_<학년>_<반>_<YYYYMMDD>, JSON). 운영자 쪽으로 가지 않는다(절대 규칙 2).
// - 결시생 이름은 서버가 학생 탭에서 번호로 붙인다(화면이 보낸 이름은 믿지 않는다). 칠판은 그 학교 서버에서 자기 반 것만 받는다.
// - 응시 = 재적 − 결시. 감독 선생님 이름 칸은 두지 않는다(현장 요구: 화면에 나오면 안 된다).
// - 그 날이 지나면 정리 작업이 키를 지운다.
// 서버(server/Exam.js)·교사용 웹·칠판(웹·앱 오프라인 화면)이 같은 검사·모양을 쓴다.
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

// 칠판에 보낼 값(오늘 것만): { grade, class, ymd, enrolled, missing, absent } 또는 null
export function boardAttendance(att, todayYmd) {
  if (!att || att.ymd !== todayYmd) return null;
  return { grade: att.grade, class: att['class'], ymd: att.ymd, enrolled: att.enrolled, missing: att.missing, absent: att.absent };
}

// 교사용 웹 목록: 오늘과 뒤 날짜만, 학년·반·날짜 순
export function listAttendanceForTeacher(entries, todayYmd) {
  return (Array.isArray(entries) ? entries : [])
    .filter((a) => a && isYmd(a.ymd) && (!isYmd(todayYmd) || a.ymd >= todayYmd))
    .sort((a, b) => a.grade - b.grade || a['class'] - b['class'] || (a.ymd < b.ymd ? -1 : a.ymd > b.ymd ? 1 : 0))
    .map((a) => ({ grade: a.grade, class: a['class'], ymd: a.ymd, enrolled: a.enrolled, missing: a.missing, absent: a.absent }));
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
  };
}

export const ATT_ERROR_TEXT = Object.freeze({
  bad_target: '학년과 반을 고르세요.',
  att_no_exam: '그 날짜는 이 학년의 시험 날이 아니거나 이미 지났습니다. 시험 시간표를 먼저 넣으세요.',
  bad_enrolled: '재적은 0~60 사이 숫자로 넣으세요.',
  bad_missing: '결번은 1~99 사이 번호를 쉼표로 나눠 20개까지 넣으세요.',
  bad_absent: '결시생을 확인하세요. 같은 학생을 두 번, 결번인 번호를, 재적보다 많이 넣을 수 없습니다(20명까지).',
  att_reason_too_long: '결시 사유는 20자까지 쓸 수 있습니다.',
  bad_student: '명단에 없는 번호입니다. 명단을 다시 불러와 고르세요.',
  not_found: '이미 지워진 응시 현황입니다.',
  not_ready: '학생 명단이 아직 없습니다. 학교 관리자에게 명단 등록을 부탁하세요.',
  busy: '다른 선생님이 저장하는 중입니다. 잠시 뒤 다시 누르세요.',
  too_big: '응시 현황이 너무 큽니다.',
  bad_action: '이 학교 서버는 아직 응시 현황을 지원하지 않습니다. 학교 관리자에게 서버 업데이트를 부탁하세요.',
  server_error: '서버 오류로 저장하지 못했습니다. 잠시 뒤 다시 시도하세요.',
});
export function describeAttError(error) {
  return Object.prototype.hasOwnProperty.call(ATT_ERROR_TEXT, error) ? ATT_ERROR_TEXT[error] : ATT_ERROR_TEXT.server_error;
}
