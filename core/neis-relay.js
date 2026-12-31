// 주간 시간표 중계 (2026-12-31 사용자 결정): 학교가 NEIS 인증키를 넣지 않아도 주간 시간표가 나오게,
// 운영자 공개 학교 목록 서비스(directory/)가 개발자 공용 NEIS 키로 시간표를 대신 가져온다.
// 학교 서버(server/Info.js)와 목록 서비스(directory/Code.js)가 같이 쓰는 순수 함수만 둔다. 네트워크·캐시·시계는 부르는 쪽이 한다.
//
// 규칙
// - 학교 서버가 목록 서비스에 보내는 것은 공개 값 넷뿐이다: NEIS 학교 코드, 학년, 반, 주(월요일 날짜). relayRequestBody가 이 칸만 만든다.
//   학생 정보·보드 토큰·교사 열쇠·학교 서버 주소는 보내지 않는다(절대 규칙 2의 예외 범위).
// - 교육청 코드·학교급은 학교가 보낸 값이 아니라 목록 서비스가 자기 목록(공개 항목)과 NEIS 학교기본정보로 정한다. 목록에 공개 등록된 학교만 받는다.
// - 개발자 키는 목록 서비스의 Script Properties에만 있고, 응답에는 시간표 칸(날짜·교시·과목)과 결과 종류만 싣는다.
import { isSchoolCode, isGradeClass, isMondayYmd, weekStartYmd, daysBetween, MAX_WEEK_OFFSET, buildTimetable } from './neis.js';

export const RELAY_ACTION = 'timetable';
// 주는 오늘이 든 주에서 앞뒤로 MAX_WEEK_OFFSET + 1주까지만 받는다(주말의 기본 주가 다음 주라 1주 더). 캐시를 아무 주로나 채우지 못하게 한다.
export const RELAY_MAX_WEEKS = MAX_WEEK_OFFSET + 1;
// 목록 서비스의 NEIS 요청 빈도 제한(한 시간, 한국 시간 기준). 캐시에 없어 NEIS를 부를 때만 센다.
// 학교 하나: 학급 40개 x 3주를 한 시간에 새로 받아도 넘지 않는 값. 전체: 개인 계정 UrlFetch 하루 20,000번 안에서 쓰도록.
export const RELAY_LIMITS = Object.freeze({ perCodeHour: 150, allHour: 1500 });

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// 학교 서버 → 목록 서비스 본문. 칸이 하나라도 틀리면 null(보내지 않는다).
export function relayRequestBody(code, grade, klass, week) {
  if (!isSchoolCode(code) || !isGradeClass(grade, klass) || !isMondayYmd(week)) return null;
  return { action: RELAY_ACTION, code, grade, klass, week };
}

// 목록 서비스가 받은 본문 검사. todayYmd: 목록 서비스의 오늘(한국 날짜).
// 결과: { ok: true, req: { code, grade, klass, week } } 또는 { ok: false, error: 'bad_request' }
export function validateRelayRequest(body, todayYmd) {
  const bad = { ok: false, error: 'bad_request' };
  if (!isPlainObject(body) || body.action !== RELAY_ACTION) return bad;
  const { code, grade, klass, week } = body;
  if (!isSchoolCode(code) || !isGradeClass(grade, klass) || !isMondayYmd(week)) return bad;
  const base = weekStartYmd(todayYmd);
  if (base === null || Math.abs(daysBetween(base, week)) > 7 * RELAY_MAX_WEEKS) return bad;
  return { ok: true, req: { code, grade, klass, week } };
}

// 캐시 열쇠 조각: 학교코드_학년_반_주
export const relayCacheId = (req) => `${req.code}_${req.grade}_${req.klass}_${req.week}`;

// 빈도 제한 열쇠. ymdh: 한국 시간 'YYYYMMDDHH'. 결과 [{ key, limit }]
export function relayRateKeys(code, ymdh) {
  return [{ key: `TTR_${ymdh}_${code}`, limit: RELAY_LIMITS.perCodeHour }, { key: `TTR_${ymdh}`, limit: RELAY_LIMITS.allHour }];
}

const NEIS_CODE_RE = /^(INFO|ERROR)-\d{3}$/;

// 목록 서비스 응답. week: core/neis.js collectWeekTimetable 결과 또는 { status: 'unsupported' }.
//   { ok: true, status: 'ok', weekStartYmd, days } | { ok: true, status: 'empty', weekStartYmd } | { ok: true, status: 'unsupported' }
//   | { ok: true, status: 'error', code? }  (code는 NEIS 결과 코드 모양일 때만)
export function relayReply(week, weekStart) {
  const status = week && typeof week === 'object' ? week.status : null;
  if (status === 'unsupported') return { ok: true, status: 'unsupported' };
  if (status === 'ok' || status === 'empty') {
    const tt = buildTimetable({ status, days: week.days, weekStartYmd: weekStart });
    return tt.status === 'ok' ? { ok: true, status: 'ok', weekStartYmd: weekStart, days: tt.days } : { ok: true, status: 'empty', weekStartYmd: weekStart };
  }
  const code = week && typeof week.code === 'string' && NEIS_CODE_RE.test(week.code) ? week.code : null;
  return code ? { ok: true, status: 'error', code } : { ok: true, status: 'error' };
}

// 학교 서버가 목록 서비스 응답을 읽는다. res: 응답 객체 또는 null(닿지 못함).
// 결과(Info.js neisTimetableWeek_가 쓰는 모양): { status: 'ok', days } | { status: 'empty' } | { status: 'unsupported' }
//   | { status: 'no_relay' }(목록에 공개 등록된 학교가 아님: 중계를 쓸 수 없다) | { status: 'error', code? }
// 그 주(weekStart)가 아닌 응답, 모양이 틀린 응답은 error. 날짜·교시·과목은 buildTimetable로 다시 거른다.
export function readRelayReply(res, weekStart) {
  if (!isPlainObject(res)) return { status: 'error' };
  if (res.ok !== true) return res.error === 'not_registered' ? { status: 'no_relay' } : { status: 'error' };
  if (res.status === 'unsupported') return { status: 'unsupported' };
  if (res.status === 'error') return typeof res.code === 'string' && NEIS_CODE_RE.test(res.code) ? { status: 'error', code: res.code } : { status: 'error' };
  if ((res.status !== 'ok' && res.status !== 'empty') || res.weekStartYmd !== weekStart || !isMondayYmd(weekStart)) return { status: 'error' };
  if (res.status === 'empty') return { status: 'empty' };
  const days = (Array.isArray(res.days) ? res.days : []).filter((d) => d && typeof d.ymd === 'string' && daysBetween(weekStart, d.ymd) >= 0 && daysBetween(weekStart, d.ymd) < 5);
  const tt = buildTimetable({ status: 'ok', days, weekStartYmd: weekStart });
  return tt.status === 'ok' ? { status: 'ok', days: tt.days } : { status: 'empty' };
}
