// 시험 시간표 (2026-12-31 사용자 결정, docs/design-board-pages.md 2장). 칠판 대기 화면 왼쪽 쪽에 보인다.
// - 교사용 웹에서 교사 누구나 학년별로 넣는다: 시험 이름(선택), 날짜마다 교시·과목·시작·끝 시각.
// - 저장은 학교 서버 Script Properties 학년별 키 하나(EXAM_<학년>, JSON). 학생 정보는 없다. 공지 함수(saveNotices의 exam·unexam,
//   listNotices의 exams)와 boardInfo의 exam으로 오가서 공개 함수 수는 13개 그대로다.
// - 마지막 날이 지나면 칠판에서 사라지고(쪽이 빠진다) 정리 작업이 키를 지운다.
// 서버(server/Exam.js)와 교사용 웹·칠판 화면이 같은 검사·모양을 쓴다.
import { cleanNoticeText } from './notice.js';
import { addDaysYmd, daysBetween } from './neis.js';

export const KEY_PREFIX = 'EXAM_';
export const MAX_GRADE = 6;
export const MAX_DAYS = 10; // 시험 날짜 수 상한
export const MAX_ITEMS = 8; // 하루 시험 수 상한
export const MAX_PERIOD = 12;
export const SUBJECT_MAX = 20;
export const TITLE_MAX = 20;
export const MAX_AHEAD_DAYS = 366; // 오늘부터 이만큼 뒤 날짜까지 넣을 수 있다
export const BOARD_DAYS = 5; // 칠판 한 화면에 보이는 날짜 수
export const DEFAULT_MINUTES = 45; // 교사용 웹에서 줄을 더할 때 미리 채우는 시험 길이
export const DEFAULT_BREAK = 15; // 와 다음 시험까지의 쉬는 시간
// 시험 화면 2판(2026-12-31 현장 요구, docs/design-board-pages.md 7장): 시험 전체에 붙는 안내
export const RULES_MAX = 6; // 지킬 것 줄 수 (예: 예비마킹 금지)
export const RULE_MAX = 40; // 한 줄 글자 수
export const FOOTER_MAX = 80; // 아래 안내 한 줄 (예: 시험 끝난 뒤 할 일)
// 시험 날 첫 화면(집) 창: 첫 시험 시작 HOME_BEFORE_MIN분 전부터 마지막 시험 끝 HOME_AFTER_MIN분 뒤까지 ([제안])
export const HOME_BEFORE_MIN = 120;
export const HOME_AFTER_MIN = 30;

const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const isYmd = (s) => typeof s === 'string' && /^\d{8}$/.test(s);

// 'YYYYMMDD' 또는 'YYYY-MM-DD'(날짜 입력칸 값) → 'YYYYMMDD'. 달력에 없는 날이면 null
export function normalizeYmd(v) {
  const m = typeof v === 'string' ? /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(v.trim()) : null;
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return null;
  return m[1] + m[2] + m[3];
}

// 'H:MM'·'HH:MM' → 분. 아니면 null
export function hmToMin(v) {
  const m = typeof v === 'string' ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(v.trim()) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
export const minToHm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d{1,3}$/.test(v.trim())) return Number(v.trim());
  return null;
};

export function dowOf(ymd) {
  return DOW[new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8))).getUTCDay()];
}
export const mdText = (ymd) => `${Number(ymd.slice(4, 6))}월 ${Number(ymd.slice(6, 8))}일`;
export const dayText = (ymd) => `${mdText(ymd)}(${dowOf(ymd)})`;

// 시험 하나(한 교시)를 검사한다. 성공: { ok, item: { period, subject, start, end } }
function checkItem(it) {
  const r = it && typeof it === 'object' ? it : {};
  const period = toInt(r.period);
  if (period === null || period < 1 || period > MAX_PERIOD) return { ok: false, error: 'bad_exam_item' };
  const subject = cleanNoticeText(r.subject);
  if (subject === '') return { ok: false, error: 'bad_exam_item' };
  if (subject.length > SUBJECT_MAX) return { ok: false, error: 'exam_too_long' };
  const s = hmToMin(r.start);
  const e = hmToMin(r.end);
  if (s === null || e === null || e <= s) return { ok: false, error: 'bad_exam_time' };
  return { ok: true, item: { period, subject, start: minToHm(s), end: minToHm(e) } };
}

// 지킬 것 줄들: 글자 배열(또는 줄바꿈으로 나눈 글 하나). 빈 줄은 버린다. 성공: { ok, rules } 실패: { ok: false, error }
export function cleanRules(v) {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\r?\n/) : v === undefined || v === null ? [] : null;
  if (raw === null) return { ok: false, error: 'bad_exam_rules' };
  const rules = raw.map((x) => cleanNoticeText(typeof x === 'string' ? x : '')).filter((x) => x !== '');
  if (rules.length > RULES_MAX) return { ok: false, error: 'bad_exam_rules' };
  if (rules.some((x) => [...x].length > RULE_MAX)) return { ok: false, error: 'exam_rule_too_long' };
  return { ok: true, rules };
}

// 교사용 웹의 저장 요청을 검사한다. req: { grade, title?, rules?, footer?, days: [{ ymd (또는 date), items: [{ period, subject, start, end }] }] }
// 성공: { ok: true, value: { grade, title, rules, footer, days (날짜순, 시험은 시작 순) } }
// 실패: { ok: false, error: 'bad_target' | 'bad_exam_day' | 'bad_exam_item' | 'bad_exam_time' | 'exam_too_long' | 'exam_past' | 'exam_too_far'
//   | 'bad_exam_rules' | 'exam_rule_too_long' }
export function validateExamRequest(req, todayYmd) {
  const r = req && typeof req === 'object' ? req : {};
  const grade = toInt(r.grade);
  if (grade === null || grade < 1 || grade > MAX_GRADE) return { ok: false, error: 'bad_target' };
  const title = cleanNoticeText(r.title);
  if (title.length > TITLE_MAX) return { ok: false, error: 'exam_too_long' };
  const rc = cleanRules(r.rules);
  if (!rc.ok) return rc;
  const footer = cleanNoticeText(r.footer);
  if ([...footer].length > FOOTER_MAX) return { ok: false, error: 'exam_rule_too_long' };
  if (!Array.isArray(r.days) || r.days.length < 1 || r.days.length > MAX_DAYS) return { ok: false, error: 'bad_exam_day' };
  const days = [];
  const seen = {};
  for (const d of r.days) {
    const ymd = normalizeYmd(d && typeof d === 'object' ? (d.ymd !== undefined ? d.ymd : d.date) : null);
    if (ymd === null || seen[ymd]) return { ok: false, error: 'bad_exam_day' };
    seen[ymd] = true;
    if (!Array.isArray(d.items) || d.items.length < 1 || d.items.length > MAX_ITEMS) return { ok: false, error: 'bad_exam_item' };
    const items = [];
    for (const it of d.items) {
      const c = checkItem(it);
      if (!c.ok) return c;
      items.push(c.item);
    }
    items.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.period - b.period));
    days.push({ ymd, items });
  }
  days.sort((a, b) => (a.ymd < b.ymd ? -1 : 1));
  if (isYmd(todayYmd)) {
    if (days[days.length - 1].ymd < todayYmd) return { ok: false, error: 'exam_past' };
    if (days[days.length - 1].ymd > addDaysYmd(todayYmd, MAX_AHEAD_DAYS)) return { ok: false, error: 'exam_too_far' };
  }
  return { ok: true, value: { grade, title, rules: rc.rules, footer, days } };
}

// 지우기 요청: { grade } → { ok, grade } | { ok: false, error: 'bad_target' }
export function examTarget(req) {
  const g = toInt(req && typeof req === 'object' ? req.grade : null);
  return g === null || g < 1 || g > MAX_GRADE ? { ok: false, error: 'bad_target' } : { ok: true, grade: g };
}

export const examKey = (grade) => `${KEY_PREFIX}${grade}`;
export function parseExamKey(key) {
  const m = typeof key === 'string' ? /^EXAM_([1-9]\d?)$/.exec(key) : null;
  if (!m) return null;
  const g = Number(m[1]);
  return g >= 1 && g <= MAX_GRADE ? g : null;
}

// 저장 모양: { v: 1, grade, title, rules, footer, days, savedAt } (rules·footer는 2판에서 더함. 옛 값은 빈 것으로 읽는다)
export function makeStoredExam(value, nowMs) {
  return { v: 1, grade: value.grade, title: value.title, rules: value.rules || [], footer: value.footer || '', days: value.days, savedAt: Math.floor(nowMs) };
}
export const serializeExam = (exam) => JSON.stringify(exam);

// 저장 글자·칠판이 받은 값을 읽는다(모양을 다시 검사한다). 틀리면 null
// 칠판이 받은 값(boardExam)에는 학교 전체 안내 common이 붙어 있을 수 있다: 모양이 맞으면 남기고, 틀리면 그것만 버린다
export function parseStoredExam(raw) {
  let o = raw;
  if (typeof raw === 'string') {
    try { o = JSON.parse(raw); } catch (e) { return null; }
  }
  if (!o || typeof o !== 'object') return null;
  const c = validateExamRequest({ grade: o.grade, title: typeof o.title === 'string' ? o.title : '', rules: Array.isArray(o.rules) ? o.rules : [], footer: typeof o.footer === 'string' ? o.footer : '', days: o.days }, null);
  if (!c.ok) return null;
  const out = { v: 1, grade: c.value.grade, title: c.value.title, rules: c.value.rules, footer: c.value.footer, days: c.value.days, savedAt: Number.isFinite(o.savedAt) ? o.savedAt : 0 };
  const common = o.common ? parseStoredNote(o.common) : null;
  if (common) out.common = { rules: common.rules, footer: common.footer };
  return out;
}

export const lastDay = (exam) => exam.days[exam.days.length - 1].ymd;
export const isActiveExam = (exam, todayYmd) => Boolean(exam) && isYmd(todayYmd) && lastDay(exam) >= todayYmd;

// 칠판에 보낼 값: { grade, title, rules, footer, days, common? } (지났으면 null)
// note: 학교 전체 안내(parseStoredNote 값). 주지 않으면 exam에 이미 붙은 common을 그대로 둔다(스냅숏을 다시 읽을 때)
export function boardExam(exam, todayYmd, note) {
  if (!isActiveExam(exam, todayYmd)) return null;
  const out = { grade: exam.grade, title: exam.title, rules: exam.rules || [], footer: exam.footer || '', days: exam.days };
  const common = note === undefined ? exam.common : note;
  if (common && ((common.rules && common.rules.length) || common.footer)) out.common = { rules: common.rules || [], footer: common.footer || '' };
  return out;
}

// ---------- 학교 전체 시험 안내 (2027-01-01 사용자 결정, docs/design-board-pages.md 7-2) ----------
// 지킬 것·아래 안내를 학교 전체(모든 학년)로 하나 둔다. 칠판은 학교 전체 것 + 자기 학년 것만 보인다(다른 학년 것은 오지 않는다).
// 저장은 Script Properties 키 하나(EXAM_ALL). 학생 정보 없음. 시험이 있는 학년의 칠판에만 붙어 간다. 정리 작업은 지우지 않는다(다음 시험 때 다시 쓸 수 있게, 교사용 웹에서 지운다).
export const NOTE_KEY = 'EXAM_ALL';

// 요청 { rules, footer } 검사. 성공: { ok, value: { rules, footer } } 실패: bad_exam_rules | exam_rule_too_long | note_empty(둘 다 비었음)
export function validateExamNote(req) {
  const r = req && typeof req === 'object' ? req : {};
  const rc = cleanRules(r.rules);
  if (!rc.ok) return rc;
  const footer = cleanNoticeText(r.footer);
  if ([...footer].length > FOOTER_MAX) return { ok: false, error: 'exam_rule_too_long' };
  if (rc.rules.length === 0 && footer === '') return { ok: false, error: 'note_empty' };
  return { ok: true, value: { rules: rc.rules, footer } };
}
export function makeStoredNote(value, nowMs) {
  return { v: 1, rules: value.rules, footer: value.footer, savedAt: Math.floor(nowMs) };
}
// 저장 글자(또는 받은 값)를 읽는다. 틀렸거나 비었으면 null
export function parseStoredNote(raw) {
  let o = raw;
  if (typeof raw === 'string') {
    try { o = JSON.parse(raw); } catch (e) { return null; }
  }
  if (!o || typeof o !== 'object') return null;
  const c = validateExamNote({ rules: Array.isArray(o.rules) ? o.rules : [], footer: typeof o.footer === 'string' ? o.footer : '' });
  if (!c.ok) return null;
  return { rules: c.value.rules, footer: c.value.footer, savedAt: Number.isFinite(o.savedAt) ? o.savedAt : 0 };
}

// 날짜 범위 글자: '12월 7일(월)~12월 9일(수)' 또는 하루면 '12월 7일(월)'
export function examRangeText(days) {
  const a = days[0].ymd;
  const b = days[days.length - 1].ymd;
  return a === b ? dayText(a) : `${dayText(a)}~${dayText(b)}`;
}

// 교사용 웹 목록: entries [{ grade, exam }] → 지나지 않은 것, 학년 순 [{ grade, title, days, rangeText }]
export function listForTeacher(entries, todayYmd) {
  return (Array.isArray(entries) ? entries : [])
    .filter((e) => e && isActiveExam(e.exam, todayYmd))
    .sort((a, b) => a.grade - b.grade)
    .map((e) => ({ grade: e.grade, title: e.exam.title, rules: e.exam.rules || [], footer: e.exam.footer || '', days: e.exam.days, rangeText: examRangeText(e.exam.days) }));
}

// 교사용 웹에서 줄을 더할 때 미리 채울 값: 앞 줄 다음 교시, 끝 + 15분에 시작, 45분
export function nextItemDefaults(prev) {
  const end = prev ? hmToMin(prev.end) : null;
  const period = prev ? toInt(prev.period) : null;
  const start = end === null ? 9 * 60 : Math.min(end + DEFAULT_BREAK, 23 * 60);
  return { period: period === null ? 1 : Math.min(MAX_PERIOD, period + 1), subject: '', start: minToHm(start), end: minToHm(Math.min(start + DEFAULT_MINUTES, 23 * 60 + 59)) };
}

// ---------- 칠판 쪽 ----------

// 칠판 왼쪽 쪽에 그릴 모양. exam: boardInfo의 exam(검사 전 값), todayYmd: 서버가 알려 준 오늘, nowMin: 하루 중 분
// 돌려줌: null(쪽을 빼라) 또는 { title, rangeText, head: { kind, lab, main, sub }, days: [{ ymd, md, dow, today, past, items: [{ period, subject, time, state }] }] }
//   state: 'past' | 'now' | 'next' | ''   (오늘 칸에서만 now·next)
export function examView(examIn, todayYmd, nowMin) {
  const exam = parseStoredExam(examIn);
  if (!exam || !isActiveExam(exam, todayYmd)) return null;
  const n = typeof nowMin === 'number' && Number.isFinite(nowMin) ? nowMin : 0;
  let nowItem = null;
  let nextItem = null;
  const all = exam.days.map((d) => {
    const today = d.ymd === todayYmd;
    const past = d.ymd < todayYmd;
    const items = d.items.map((it) => {
      const s = hmToMin(it.start);
      const e = hmToMin(it.end);
      let state = past ? 'past' : '';
      if (today) {
        if (n >= e) state = 'past';
        else if (n >= s) { state = 'now'; if (!nowItem) nowItem = { it, e }; }
      }
      return { period: it.period, subject: it.subject, start: it.start, time: `${it.start}–${it.end}`, state, s };
    });
    if (today) {
      const nx = items.find((x) => x.state === '' && x.s > n);
      if (nx && !nowItem) { nx.state = 'next'; nextItem = nx; }
    }
    return { ymd: d.ymd, md: mdText(d.ymd), dow: dowOf(d.ymd), today, past, items: items.map((x) => ({ period: x.period, subject: x.subject, time: x.time, state: x.state })) };
  });
  const first = exam.days[0].ymd;
  const upcoming = exam.days.find((d) => d.ymd > todayYmd);
  let head;
  if (nowItem) {
    head = { kind: 'now', lab: '시험 중', main: `${nowItem.it.period}교시 ${nowItem.it.subject}`, sub: `끝까지 ${Math.max(1, Math.ceil(nowItem.e - n))}분` };
  } else if (nextItem) {
    head = { kind: 'next', lab: '다음 시험', main: `${nextItem.period}교시 ${nextItem.subject}`, sub: `${nextItem.start} 시작 · ${Math.max(1, Math.ceil(nextItem.s - n))}분 뒤` };
  } else if (all.some((d) => d.today)) {
    head = { kind: 'done', lab: '오늘 시험 끝', main: '수고했어요', sub: upcoming ? `다음 시험 ${dayText(upcoming.ymd)}` : '시험이 모두 끝났습니다' };
  } else if (todayYmd < first) {
    head = { kind: 'before', lab: '시험까지', main: `D-${daysBetween(todayYmd, first)}`, sub: `${dayText(first)} 시작` };
  } else {
    head = { kind: 'gap', lab: '다음 시험', main: `D-${daysBetween(todayYmd, upcoming.ymd)}`, sub: dayText(upcoming.ymd) };
  }
  // 한 화면에 BOARD_DAYS일: 오늘(또는 다음 시험 날)부터 보이되 끝에서는 앞으로 당긴다
  let from = all.findIndex((d) => d.ymd >= todayYmd);
  if (from < 0) from = 0;
  // 2판 왼쪽 시간표: 한 날짜를 크게(오늘이 시험 날이면 오늘, 아니면 다음 시험 날). 다른 날짜는 아래에 한 줄씩
  const focusIdx = from;
  const focusDay = all[focusIdx];
  const otherDays = all.filter((d, i) => i !== focusIdx).map((d) => ({ md: d.md, dow: d.dow, past: d.past, subjects: d.items.map((x) => x.subject).join(' · ') }));
  from = Math.max(0, Math.min(from, all.length - BOARD_DAYS));
  return {
    title: exam.title || `${exam.grade}학년 시험 시간표`, rangeText: examRangeText(exam.days), head, days: all.slice(from, from + BOARD_DAYS),
    rules: exam.rules, footer: exam.footer, common: exam.common || null, focusDay, otherDays,
  };
}

// 시험 날 첫 화면(집)을 시험 화면으로 할 때인가 ([제안] 2026-12-31): 오늘이 이 학년의 시험 날이고
// 첫 시험 시작 HOME_BEFORE_MIN분 전 ~ 마지막 시험 끝 HOME_AFTER_MIN분 뒤 사이. 그 밖에는 대기 화면이 집이다.
export function examIsHome(examIn, todayYmd, nowMin) {
  const exam = parseStoredExam(examIn);
  if (!exam || !isYmd(todayYmd) || typeof nowMin !== 'number' || !Number.isFinite(nowMin)) return false;
  const day = exam.days.find((d) => d.ymd === todayYmd);
  if (!day) return false;
  const first = Math.min(...day.items.map((x) => hmToMin(x.start)));
  const last = Math.max(...day.items.map((x) => hmToMin(x.end)));
  return nowMin >= first - HOME_BEFORE_MIN && nowMin < last + HOME_AFTER_MIN;
}

export const EXAM_ERROR_TEXT = Object.freeze({
  bad_target: '학년을 고르세요.',
  bad_exam_day: '시험 날짜를 확인하세요. 날짜는 1~10일, 같은 날짜를 두 번 넣을 수 없습니다.',
  bad_exam_item: '날짜마다 시험을 1~8개 넣고, 교시(1~12)와 과목을 채우세요.',
  bad_exam_time: '시작·끝 시각을 확인하세요. 끝이 시작보다 늦어야 합니다.',
  exam_too_long: '시험 이름과 과목은 20자까지 쓸 수 있습니다.',
  exam_past: '시험 날짜가 모두 지났습니다. 날짜를 확인하세요.',
  exam_too_far: '1년 안의 날짜만 넣을 수 있습니다.',
  not_found: '이미 지워졌거나 끝난 시험 시간표입니다. 목록을 새로 불러왔습니다.',
  too_big: '시험 시간표가 너무 큽니다. 날짜나 시험 수를 줄이세요.',
  busy: '다른 선생님이 저장하는 중입니다. 잠시 뒤 다시 누르세요.',
  bad_exam_rules: '지킬 것은 6줄까지 넣을 수 있습니다.',
  exam_rule_too_long: '지킬 것은 한 줄에 40자, 아래 안내는 80자까지 쓸 수 있습니다.',
  note_empty: '지킬 것이나 아래 안내를 한 가지 이상 넣으세요. 모두 없애려면 [지우기]를 누르세요.',
  bad_action: '이 학교 서버는 아직 시험 시간표를 지원하지 않습니다. 학교 관리자에게 서버 업데이트를 부탁하세요.',
  server_error: '서버 오류로 저장하지 못했습니다. 잠시 뒤 다시 시도하세요.',
});

export function describeExamError(error) {
  return Object.prototype.hasOwnProperty.call(EXAM_ERROR_TEXT, error) ? EXAM_ERROR_TEXT[error] : EXAM_ERROR_TEXT.server_error;
}
