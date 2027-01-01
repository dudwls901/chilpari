// U1 서버: NEIS 급식·학사일정을 가져와 보드 대기 화면에 준다 (이슈 #92).
//
// 규칙
// - NEIS 인증키는 선택이고 보통 필요 없다(이슈 #187, 2026-12-31 결정). 학교(교육청 코드·학교 코드)만 있으면 키 없이 급식(하루 단위)과
//   학사일정(좁혀 가며 받기, core/neis.js collectKeylessSchedule)을 가져온다. 키 없이는 한 번에 5행뿐이라 주간 시간표는
//   공개 학교 목록 서비스(Directory.js DIRECTORY_URL)가 개발자 공용 키로 대신 가져온다(시간표 중계, core/neis-relay.js).
//   보내는 것은 NEIS 학교 코드·학년·반·주(월요일 날짜)뿐이다. 학교가 키를 넣었으면 그 키로 직접 가져온다(우선).
//   목록에 공개 등록된 학교가 아니면(not_registered) no_key로 숨긴다.
// - 학교는 `학교 등록`(Directory.js)이 고른 학교를 그대로 쓴다. 등록 기록(DIRECTORY_CODE)만 있고 NEIS 학교가 없으면 boardInfo가 학교 코드로
//   교육청 코드를 한 번 찾아 저장한다(neisAdoptRegisteredSchool_, 실패하면 5분 쉼).
// - NEIS 키는 Script Properties(NEIS_API_KEY)에만 둔다. 로그·시트·응답·안내창 어디에도 쓰지 않는다.
//   NEIS 요청 주소에 키가 들어 있어서, 요청이 실패해도 예외 문구는 로그에 남기지 않는다(고정 문구만).
// - 학교 코드(NEIS_OFFICE_CODE, NEIS_SCHOOL_CODE)도 Script Properties에 둔다. 저장소에는 없다.
// - 급식·학사일정과 학교 키가 있을 때의 시간표는 학교 Apps Script가 NEIS를 직접 부른다. 개발자 쪽으로 가는 것은 키가 없을 때의 시간표 중계(위)뿐이다.
// - 보드가 받는 것은 오늘의 급식 글자와 학사일정 제목뿐이다. 학생 정보는 다루지 않는다.
// - 호출과 상관없다: 이 함수가 실패해도 boardPoll·boardReport에는 영향이 없고, 보드는 이 부분을 조용히 숨긴다.
// - 부하: 결과를 6시간 캐시에 두어 보드가 몇 대여도 NEIS는 하루에 몇 번만 부른다. 실패하면 5분 동안 다시 부르지 않고
//   마지막 성공값(Script Properties의 NEIS_LAST_GOOD)을 쓴다.
// - 시간표(이슈 #93, 주간은 #138): 학급마다 다르다. boardInfo(token, grade, klass, weekOffset)의 학년·반으로 NEIS 시간표(학교급별 주소)를 월~금 한 번에 부른다.
//   weekOffset은 기본 주(평일 이번 주, 토·일 다음 주) 기준 정수(음수=지난 주, -26~26)이고 그 밖은 0이다. 학급·주별 6시간 캐시, 실패하면 그 학급·주만 5분 쉬고 같은 주 마지막 성공값을 쓴다. 학교급(NEIS_SCHOOL_KIND)은 학교를 고를 때 저장하고,
//   없으면(이전에 학교를 고른 설정) NEIS 학교기본정보를 한 번 조회해 채운다. 지원하지 않는 학교급이면 NEIS를 부르지 않고 시간표만 숨긴다.

const NEIS_KEY_PROP = 'NEIS_API_KEY';
const NEIS_OFFICE_PROP = 'NEIS_OFFICE_CODE';
const NEIS_SCHOOL_PROP = 'NEIS_SCHOOL_CODE';
const NEIS_LAST_GOOD_PROP = 'NEIS_LAST_GOOD';
const NEIS_KIND_PROP = 'NEIS_SCHOOL_KIND';
const NEIS_TT_LAST_GOOD_PREFIX = 'NEIS_LG_TT_'; // + 학교코드_학년_반_주월요일 (학급·주마다 속성 하나, 속성 하나의 크기 제한을 넘지 않게. 지난 주 것은 지운다)
const NEIS_TT_CACHE_PREFIX = 'NEIS_TT2_'; // 요청 인자 수정(#146) 전에 캐시된 빈 시간표를 버리려고 이름을 바꿨다
const NEIS_TT_FAIL_PREFIX = 'NEIS_TTF_';
const NEIS_CACHE_KEY = 'NEIS_INFO';
const NEIS_FAIL_KEY = 'NEIS_FAIL';
const NEIS_EMPTY_TT_SEC = 600; // 비어 있는 시간표는 10분만 둔다(학교가 올리면 곧 보이도록)
const NEIS_CACHE_SEC = 21600; // 6시간 (CacheService 최대값)
const NEIS_FAIL_SEC = 300; // 실패 뒤 5분은 다시 부르지 않는다
const NEIS_LAST_GOOD_MEAL_DAYS = 0; // 급식은 같은 날 값만 쓴다
const NEIS_LAST_GOOD_SCHEDULE_DAYS = 3; // 학사일정은 며칠 지난 값도 D-day를 다시 계산해 쓸 수 있다
const NEIS_TT_RELAY_OFF_KEY = 'NEIS_TTR_OFF'; // 시간표 중계가 not_registered로 답했다: 10분 동안 다시 묻지 않고 no_key
const NEIS_ADOPT_FAIL_KEY = 'NEIS_ADOPT_FAIL'; // 등록한 학교로 NEIS 학교를 채우지 못했을 때 5분 쉬는 표시
const SCHOOL_INFO_OFF_PROP = 'SCHOOL_INFO_OFF'; // 관리자가 `NEIS 설정 지우기`를 했다('1'): boardInfo가 등록한 학교로 다시 채우지 않는다. 학교를 직접 고르면 지운다
const NEIS_YEAR_PROP = 'NEIS_YEAR'; // D-day 방울 쪽의 연간 학사일정 모으기 진행 상황(core/year-events.js, 2026-12-31 결정)
const NEIS_YEAR_BUSY_KEY = 'NEIS_YEAR_BUSY'; // 정리 작업이 모으는 중 표시(캐시, 겹쳐 돌지 않게)
const NEIS_YEAR_BUSY_SEC = 120;

// 학교가 정해져 있으면 { key: 키 또는 null, office, school }, 아니면 null. 키는 모양이 맞을 때만 쓴다(틀리면 키 없이).
function neisConfig_() {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty(NEIS_KEY_PROP);
  const cfg = { key: neis_.isNeisKey(key) ? key : null, office: props.getProperty(NEIS_OFFICE_PROP), school: props.getProperty(NEIS_SCHOOL_PROP) };
  if (!neis_.isOfficeCode(cfg.office) || !neis_.isSchoolCode(cfg.school)) return null;
  return cfg;
}

// 저장된 인증키(모양이 맞을 때만) 또는 null
function neisSavedKey_() {
  const key = PropertiesService.getScriptProperties().getProperty(NEIS_KEY_PROP);
  return neis_.isNeisKey(key) ? key : null;
}

// 학교 코드 하나로 NEIS 학교기본정보를 읽는다(키가 없어도 된다). { office, officeName, school, name, kind, address } 또는 null
function neisSchoolByCode_(code) {
  const url = neis_.buildSchoolByCodeUrl(neisSavedKey_(), code);
  if (url === null) return null;
  const found = neisFetchParsed_(url, neis_.parseSchoolResponse);
  return found.status === 'ok' ? found.schools.find((s) => s.school === code) || null : null;
}

// 고른 학교를 NEIS 학교로 저장한다. school: { office, school, kind } (neisSchoolByCode_·검색 후보 모양).
// 기본은 NEIS 학교가 비어 있을 때만 저장한다. opts.replace(학교 등록, 2026-12-24 결정)면 다른 학교가 저장돼 있어도 등록한 학교로 맞추고,
// 앞 학교의 급식·학사일정·시간표가 남지 않게 캐시와 마지막 성공값을 지운다. 인증키는 건드리지 않는다.
// 결과: 'saved'(비어 있던 것을 채움) | 'replaced'(다른 학교에서 바꿈) | 'same'(이미 그 학교) | null(저장하지 않음)
function neisAdoptSchool_(school, opts) {
  const replace = Boolean(opts && opts.replace);
  const props = PropertiesService.getScriptProperties();
  if (!school || !neis_.isOfficeCode(school.office) || !neis_.isSchoolCode(school.school)) return null;
  const office = props.getProperty(NEIS_OFFICE_PROP);
  const code = props.getProperty(NEIS_SCHOOL_PROP);
  const had = neis_.isSchoolCode(code) && neis_.isOfficeCode(office);
  if (had && code === school.school && office === school.office) {
    if (replace && school.kind) props.setProperty(NEIS_KIND_PROP, school.kind);
    return 'same';
  }
  if (had && !replace) return null;
  props.setProperty(NEIS_OFFICE_PROP, school.office);
  props.setProperty(NEIS_SCHOOL_PROP, school.school);
  props.deleteProperty(SCHOOL_INFO_OFF_PROP);
  if (school.kind) props.setProperty(NEIS_KIND_PROP, school.kind); else props.deleteProperty(NEIS_KIND_PROP);
  if (had) neisForgetSchoolData_(props);
  neisClearCache_();
  return had ? 'replaced' : 'saved';
}

// 앞 학교의 마지막 성공값(급식·학사일정, 학급 시간표)을 지운다. 학교 코드·인증키는 그대로 둔다
function neisForgetSchoolData_(props) {
  props.deleteProperty(NEIS_LAST_GOOD_PROP);
  props.deleteProperty(NEIS_YEAR_PROP);
  for (const k of props.getKeys()) if (k.indexOf(NEIS_TT_LAST_GOOD_PREFIX) === 0) props.deleteProperty(k);
}

// 학교 등록에서 교육청 코드를 못 읽어 NEIS 학교를 바꾸지 못했을 때: 저장된 NEIS 학교가 등록한 학교(code)와 다르면 지운다.
// 그러면 boardInfo가 등록 기록으로 다시 채운다(neisAdoptRegisteredSchool_). `NEIS 설정 지우기` 표시도 지운다(학교를 직접 고른 것이다). 인증키는 그대로 둔다. 학교를 지웠으면 true
function neisDropOtherSchool_(code) {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(SCHOOL_INFO_OFF_PROP);
  const saved = props.getProperty(NEIS_SCHOOL_PROP);
  if (saved === null || saved === code) return false;
  for (const k of [NEIS_OFFICE_PROP, NEIS_SCHOOL_PROP, NEIS_KIND_PROP]) props.deleteProperty(k);
  neisForgetSchoolData_(props);
  neisClearCache_();
  return true;
}

// boardInfo가 부른다: `학교 등록`만 하고 NEIS 학교가 없는 서버(이슈 #187 전)는 등록한 학교 코드로 교육청 코드를 찾아 저장한다.
// 실패하면 5분 동안 다시 묻지 않는다. 결과: neisConfig_() 모양 또는 null
function neisAdoptRegisteredSchool_() {
  try {
    const props = PropertiesService.getScriptProperties();
    const code = props.getProperty(DIRECTORY_CODE_PROP);
    if (!neis_.isSchoolCode(code) || props.getProperty(SCHOOL_INFO_OFF_PROP) === '1') return null;
    const cache = CacheService.getScriptCache();
    if (neisSafe_(() => cache.get(NEIS_ADOPT_FAIL_KEY)) !== null) return null;
    const found = neisSchoolByCode_(code);
    if (found === null || !neisAdoptSchool_(found)) {
      neisSafe_(() => cache.put(NEIS_ADOPT_FAIL_KEY, '1', NEIS_FAIL_SEC));
      return null;
    }
    return neisConfig_();
  } catch (e) {
    return null;
  }
}

// 보드가 부른다. grade·klass는 시간표용이며 없거나 정수 범위 밖이면 시간표만 숨기고 급식·일정은 그대로 준다.
// weekOffset(선택): 기본 주(평일 이번 주, 토·일 다음 주) 기준 정수. 음수는 지난 주, 범위는 -26~26이고 정수가 아니거나 범위 밖이거나 없으면 0. 4번째 인자가 없는 이전 호출도 그대로 동작한다.
// 응답: { ok: true, configured: false } 또는 { ok: true, configured: true, info } 또는 { ok: false, error }. 성공 응답에는 apiVersion(server/Version.js)이 붙는다
// bells(종 시간, server/Bell.js): 시트 메뉴 `교시 시간 설정`으로 저장했을 때만 { periods: [{ start, end }], lunch?: { start, end } }(시각 'HH:MM')가 온다. 없으면 칸이 없다. NEIS 설정·캐시와 상관없이 매번 Script Properties에서 읽는다.
// classLink(수업 링크, server/ClassLink.js): 그 학급에 끝나지 않은 링크가 있을 때만 { id, url, display, typeable, title, untilText, remainSec }. 매번 Script Properties 키 하나를 읽는다.
// exam(시험 시간표, server/Exam.js): 그 학년에 지나지 않은 시험 시간표가 있을 때만 { grade, title, rules, footer, days }. NEIS 설정과 상관없다.
// examAttendance(시험 응시 현황, server/Exam.js): 그 반에 오늘 것이 있을 때만 { grade, class, ymd, enrolled, missing, absent: [{ number, name, reason }] }. 결시생 이름은 이 학교 칠판에만 간다.
// yearEvents(D-day 방울, core/year-events.js): NEIS 학교가 있을 때 오늘부터 약 200일 안의 학사일정 [{ ymd, end, title }]. 모으는 중이면 앞서 모은 것을 섞어 준다.
// info에는 키·학교 코드·오류 문구가 없다 (core/neis.js buildInfo). 못 가져온 부분은 status 'error'로 와서 보드가 숨긴다.
// 넷째 인자가 개체면 시험 응시 현황(2027-01-01 결정, server/Exam.js): { examRoster: true }는 이 반 명단, { examAttend }는 저장. 그때는 급식·시간표 없이 그것만 답한다.
// 옛 서버는 개체를 weekOffset 0으로 읽어 보통 응답을 주므로 칠판은 examRoster·examAttendSaved가 없는 것으로 업데이트가 필요한 줄 안다.
function boardInfo(token, grade, klass, weekOffset) {
  try {
    const auth = checkBoardToken_(token);
    if (!auth.ok) return { ok: false, error: auth.error };
    const mode = examAttendance_.boardInfoMode(weekOffset);
    if (mode.mode === 'roster') return { ...boardExamRoster_(grade, klass), ...apiVersionField_() };
    if (mode.mode === 'attend') return { ...boardExamAttend_(grade, klass, mode.req), ...apiVersionField_() };
    const cfg = neisConfig_() || neisAdoptRegisteredSchool_();
    if (cfg === null) return { ok: true, configured: false, ...noticesField_(grade, klass), ...classLinkField_(grade, klass), ...examField_(grade), ...examAttendanceField_(grade, klass), ...bellsField_(), ...apiVersionField_() }; // 공지(이슈 #139)·종 시간·시험 시간표는 NEIS 설정과 상관없다
    const today = neis_.ymdKst(Date.parse(nowIso_()));
    const info = neisInfoFor_(cfg, today);
    info.timetable = neisTimetableFor_(cfg, today, grade, klass, neis_.normalizeWeekOffset(mode.week));
    return { ok: true, configured: true, info, ...yearEventsField_(cfg, today), ...noticesField_(grade, klass), ...classLinkField_(grade, klass), ...examField_(grade), ...examAttendanceField_(grade, klass), ...bellsField_(), ...apiVersionField_() };
  } catch (e) {
    console.error('boardInfo 실패'); // 예외 문구는 남기지 않는다
    return { ok: false, error: 'server_error' };
  }
}

function neisInfoFor_(cfg, today) {
  const cache = CacheService.getScriptCache();
  const hit = neisCacheGet_(cache, today);
  if (hit !== null) return hit;

  // 캐시가 비는 순간 보드 여러 대가 동시에 NEIS를 부르지 않도록 한 대만 가져온다. 잠금을 못 얻으면 마지막 성공값을 쓴다.
  const lock = LockService.getScriptLock();
  let locked = false;
  try {
    lock.waitLock(5000);
    locked = true;
  } catch (e) {
    return neisFallback_(today);
  }
  try {
    const again = neisCacheGet_(cache, today);
    if (again !== null) return again;
    if (neisSafe_(() => cache.get(NEIS_FAIL_KEY)) !== null) return neisFallback_(today);

    const meal = neisFetchParsed_(neis_.buildMealUrl(cfg, today), neis_.parseMealResponse);
    const schedule = neisFetchSchedule_(cfg, today);
    const last = neisReadLastGood_();
    if (meal.status !== 'error') last.meal = { ymd: today, data: meal };
    if (schedule.status !== 'error') last.schedule = { ymd: today, data: schedule };
    if (meal.status !== 'error' || schedule.status !== 'error') neisSafe_(() => PropertiesService.getScriptProperties().setProperty(NEIS_LAST_GOOD_PROP, JSON.stringify(last)));

    if (meal.status === 'error' || schedule.status === 'error') {
      // 일시 오류: 짧게 쉬고, 못 가져온 부분은 마지막 성공값으로 채운다. 이 결과는 캐시에 넣지 않는다(5분 뒤 다시 시도).
      neisSafe_(() => cache.put(NEIS_FAIL_KEY, '1', NEIS_FAIL_SEC));
      return neis_.buildInfo(today, neis_.usablePart(last.meal, today, NEIS_LAST_GOOD_MEAL_DAYS) || meal, neis_.usablePart(last.schedule, today, NEIS_LAST_GOOD_SCHEDULE_DAYS) || schedule);
    }
    const info = neis_.buildInfo(today, meal, schedule);
    neisSafe_(() => cache.put(NEIS_CACHE_KEY, JSON.stringify(info), NEIS_CACHE_SEC));
    neisRefreshYearEvents_(cfg, today, yearEvents_.KEYLESS_BUDGET_INFO); // NEIS가 답하는 김에 연간 학사일정도 조금 이어 받는다(대부분은 정리 작업이 한다)
    return info;
  } finally {
    if (locked) lock.releaseLock();
  }
}

// 학사일정: 키가 있으면 30일 범위 한 번, 없으면 좁혀 가며 받기(최대 4번, core/neis.js collectKeylessSchedule)
function neisFetchSchedule_(cfg, today) {
  const to = neis_.addDaysYmd(today, neis_.UPCOMING_DAYS);
  if (neis_.hasNeisKey(cfg)) return neisFetchParsed_(neis_.buildScheduleUrl(cfg, today, to), neis_.parseScheduleResponse);
  const got = neis_.collectKeylessSchedule((from, until) => neisFetchParsed_(neis_.buildScheduleUrl(cfg, from, until), neis_.parseScheduleChunk), today, to);
  return { status: got.status, events: got.events };
}

// ---- 연간 학사일정: D-day 방울 쪽 (2026-12-31 결정, docs/design-board-pages.md 3장) ----
// 오늘부터 약 200일 안의 학사일정을 Script Properties 한 키(NEIS_YEAR)에 모은다. 학교 키가 있으면 한 번에 받고,
// 없으면 한 번에 5행뿐이라 좁혀 가며 받기를 budget번까지 하고 다음 번(정리 작업 1시간마다, boardInfo의 NEIS 새로고침)에 이어 받는다.
// 날이 바뀌면 처음부터 다시 모으고, 그동안은 앞서 모은 목록을 섞어 보인다. 학생 정보는 없다. 어떤 실패도 던지지 않는다.
function neisRefreshYearEvents_(cfg, today, budget) {
  try {
    const props = PropertiesService.getScriptProperties();
    let store = yearEvents_.parseYearStore(props.getProperty(NEIS_YEAR_PROP));
    if (!yearEvents_.needsWork(store, cfg.school, today)) return store;
    store = yearEvents_.beginBuild(store, cfg.school, today);
    if (neis_.hasNeisKey(cfg)) {
      store = yearEvents_.applyWhole(store, neisFetchParsed_(neis_.buildScheduleUrl(cfg, today, store.toYmd, 1000), neis_.parseScheduleChunk));
    } else {
      for (let i = 0; i < budget && store.next !== null && !store.error; i++) {
        store = yearEvents_.applyChunk(store, neisFetchParsed_(neis_.buildScheduleUrl(cfg, store.next, store.toYmd), neis_.parseScheduleChunk));
      }
    }
    props.setProperty(NEIS_YEAR_PROP, yearEvents_.serializeYearStore(store));
    return store;
  } catch (e) {
    return null;
  }
}

// 정리 작업(1시간마다)이 부른다: 연간 학사일정을 이어 받는다. 스크립트 잠금은 쓰지 않는다(여러 번 부르는 동안 호출을 막지 않게).
// 겹쳐 돌지 않게 캐시 표시를 둔다. 겹쳐도 결과는 같은 날 같은 목록이라 해가 없다.
function refreshYearEventsForCleanup_() {
  try {
    const cfg = neisConfig_();
    if (cfg === null) return;
    const cache = CacheService.getScriptCache();
    if (neisSafe_(() => cache.get(NEIS_YEAR_BUSY_KEY)) !== null) return;
    neisSafe_(() => cache.put(NEIS_YEAR_BUSY_KEY, '1', NEIS_YEAR_BUSY_SEC));
    neisRefreshYearEvents_(cfg, neis_.ymdKst(Date.parse(nowIso_())), yearEvents_.KEYLESS_BUDGET_TRIGGER);
    neisSafe_(() => cache.remove(NEIS_YEAR_BUSY_KEY));
  } catch (e) {
    console.error('연간 학사일정 받기 실패'); // 요청 주소(키 포함)가 예외 문구에 있을 수 있어 고정 문구만
  }
}

// boardInfo 응답에 펼쳐 넣는 칸: { yearEvents: [{ ymd, end, title }] }. 읽지 못하면 {} (칠판은 D-day 쪽을 뺀다). 키 하나를 읽기만 한다.
function yearEventsField_(cfg, today) {
  try {
    const store = yearEvents_.parseYearStore(PropertiesService.getScriptProperties().getProperty(NEIS_YEAR_PROP));
    return { yearEvents: yearEvents_.boardYearEvents(store, cfg.school, today) };
  } catch (e) {
    return {};
  }
}

// ---- 학급 주간 시간표 (이슈 #93, #138) ----
// 반환: { status: 'ok'|'empty'|'error'|'unsupported'|'none', days, weekStartYmd?, weekOffset, updatedYmd?, updatedHm?, code? } (core/neis.js buildTimetable 모양).
// 어떤 실패도 던지지 않는다: 시간표는 꾸밈이라 못 가져오면 그 부분만 숨기고 급식·일정·호출에는 영향이 없다.
function neisTimetableFor_(cfg, today, grade, klass, offset) {
  const off = neis_.normalizeWeekOffset(offset);
  const tt = neisTimetableWeek_(cfg, today, grade, klass, neis_.weekStartFor(today, off));
  return neis_.buildTimetable({ ...tt, weekOffset: off }); // 주 이동 값은 캐시·마지막 성공값에 두지 않고 지금 요청 기준으로 붙인다
}

function neisTimetableWeek_(cfg, today, grade, klass, weekStart) {
  try {
    if (!neis_.isGradeClass(grade, klass) || weekStart === null) return neis_.buildTimetable({ status: 'none' });
    // 학교 키가 있으면 그 키로 직접(우선). 없으면 목록 서비스 중계. 키 없는 NEIS는 5행뿐이라 하루 교시도 다 못 받아 직접 부르지 않는다
    const viaKey = neis_.hasNeisKey(cfg);
    const cache = CacheService.getScriptCache();
    if (!viaKey && (!directoryReady_() || neisSafe_(() => cache.get(NEIS_TT_RELAY_OFF_KEY)) !== null)) return neis_.buildTimetable({ status: 'no_key' });
    const source = viaKey ? 'school' : 'operator';
    const props = PropertiesService.getScriptProperties();
    let kind = neisSafe_(() => props.getProperty(NEIS_KIND_PROP));
    if (kind !== null && neis_.timetableEndpoint(kind) === null) return neis_.buildTimetable({ status: 'unsupported' });
    const id = `${cfg.school}_${grade}_${klass}_${weekStart}`;
    const hit = neisTimetableCacheGet_(cache, id);
    if (hit !== null) return hit;

    const lock = LockService.getScriptLock();
    let locked = false;
    try {
      lock.waitLock(5000);
      locked = true;
    } catch (e) {
      return neisTimetableFallback_(id, weekStart);
    }
    try {
      const again = neisTimetableCacheGet_(cache, id);
      if (again !== null) return again;
      if (neisSafe_(() => cache.get(NEIS_TT_FAIL_PREFIX + id)) !== null) return neisTimetableFallback_(id, weekStart);

      const fail = (code) => {
        neisSafe_(() => cache.put(NEIS_TT_FAIL_PREFIX + id, '1', NEIS_FAIL_SEC));
        const last = neisTimetableFallback_(id, weekStart);
        return last.status === 'ok' ? last : neis_.buildTimetable({ status: 'error', weekStartYmd: weekStart, code });
      };
      if (kind === null && viaKey) {
        // 학교급이 저장돼 있지 않은 설정(이 기능 이전에 학교를 고른 경우): NEIS 학교기본정보에서 한 번 읽어 저장한다
        // (중계는 목록 서비스가 자기 목록의 학교급으로 정하므로 묻지 않는다)
        kind = neisFetchSchoolKind_(cfg);
        if (kind === null) return fail(undefined);
        neisSafe_(() => props.setProperty(NEIS_KIND_PROP, kind));
        if (neis_.timetableEndpoint(kind) === null) return neis_.buildTimetable({ status: 'unsupported' });
      }
      const week = viaKey ? neisFetchWeek_(cfg, kind, weekStart, grade, klass) : neisRelayWeek_(cfg, weekStart, grade, klass);
      if (week.status === 'no_relay') {
        neisSafe_(() => cache.put(NEIS_TT_RELAY_OFF_KEY, '1', NEIS_EMPTY_TT_SEC));
        return neis_.buildTimetable({ status: 'no_key' });
      }
      if (week.status === 'unsupported') return neis_.buildTimetable({ status: 'unsupported' });
      if (week.status === 'error') return fail(week.code);
      const now = Date.parse(nowIso_());
      const tt = neis_.buildTimetable({ ...week, weekStartYmd: weekStart, updatedYmd: today, updatedHm: neis_.hmKst(now), source });
      neisSafe_(() => cache.put(NEIS_TT_CACHE_PREFIX + id, JSON.stringify(tt), tt.status === 'ok' ? NEIS_CACHE_SEC : NEIS_EMPTY_TT_SEC));
      if (tt.status === 'ok') {
        // 마지막 성공값은 기본 주 ±1주만 둔다 (여러 주를 넘겨 봐도 속성이 늘지 않게). 그 밖의 주는 캐시만 쓴다.
        const keepFrom = neis_.weekStartFor(today, -1);
        const keepTo = neis_.weekStartFor(today, 1);
        if (weekStart >= keepFrom && weekStart <= keepTo) neisSafe_(() => props.setProperty(NEIS_TT_LAST_GOOD_PREFIX + id, JSON.stringify(tt)));
        neisPruneTimetableLastGood_(props, keepFrom, keepTo);
      }
      return tt;
    } finally {
      if (locked) lock.releaseLock();
    }
  } catch (e) {
    return neis_.buildTimetable({ status: 'error' });
  }
}

// 학교 키로 그 주(월~금)를 직접 받는다(쪽 넘김·실패 규칙은 core/neis.js collectWeekTimetable).
function neisFetchWeek_(cfg, kind, weekStart, grade, klass) {
  return neis_.collectWeekTimetable(neisFetchParsed_, cfg, kind, weekStart, grade, klass);
}

// 학교 키가 없을 때: 공개 학교 목록 서비스가 개발자 공용 키로 대신 받는다(2026-12-31 결정).
// 보내는 것은 학교 코드·학년·반·주뿐이다(core/neis-relay.js relayRequestBody). 결과는 readRelayReply 모양.
function neisRelayWeek_(cfg, weekStart, grade, klass) {
  const body = neisRelay_.relayRequestBody(cfg.school, grade, klass, weekStart);
  if (body === null) return { status: 'error' };
  return neisRelay_.readRelayReply(directoryPost_(body), weekStart);
}

function neisTimetableCacheGet_(cache, id) {
  const raw = neisSafe_(() => cache.get(NEIS_TT_CACHE_PREFIX + id));
  if (raw === null) return null;
  try {
    const tt = neis_.buildTimetable(JSON.parse(raw));
    return tt.status === 'ok' || tt.status === 'empty' ? tt : null;
  } catch (e) {
    return null;
  }
}

// 같은 주 마지막 성공값(키에 주가 들어 있다). 없으면 error.
function neisTimetableFallback_(id, weekStart) {
  const raw = neisSafe_(() => PropertiesService.getScriptProperties().getProperty(NEIS_TT_LAST_GOOD_PREFIX + id));
  try {
    const tt = neis_.buildTimetable(raw ? JSON.parse(raw) : null);
    if (tt.status === 'ok' && tt.weekStartYmd === weekStart) return tt;
  } catch (e) { /* 아래 error */ }
  return neis_.buildTimetable({ status: 'error', weekStartYmd: weekStart });
}

// 기본 주 ±1주(keepFrom~keepTo, 월요일 날짜) 밖의 마지막 성공값과 주가 없던 이전 형식의 속성을 지운다
function neisPruneTimetableLastGood_(props, keepFrom, keepTo) {
  neisSafe_(() => {
    for (const k of props.getKeys()) {
      if (k.indexOf(NEIS_TT_LAST_GOOD_PREFIX) !== 0) continue;
      const m = /_(\d{8})$/.exec(k);
      if (m === null || m[1] < keepFrom || m[1] > keepTo) props.deleteProperty(k);
    }
  });
}

// 학교기본정보에서 이 학교의 학교급 글자를 읽는다. 못 읽으면 null. (요청 주소에 키가 있어 예외 문구는 쓰지 않는다)
function neisFetchSchoolKind_(cfg) {
  return neisFetchParsed_(neis_.buildSchoolKindUrl(cfg), (json) => ({ status: 'ok', kind: neis_.parseSchoolKind(json) })).kind ?? null;
}

function neisCacheGet_(cache, today) {
  const raw = neisSafe_(() => cache.get(NEIS_CACHE_KEY));
  if (raw === null || raw === undefined) return null;
  try {
    const info = JSON.parse(raw);
    return info && info.ymd === today ? info : null; // 날짜가 바뀌면 다시 가져온다
  } catch (e) {
    return null;
  }
}

function neisFallback_(today) {
  const last = neisReadLastGood_();
  return neis_.buildInfo(today, neis_.usablePart(last.meal, today, NEIS_LAST_GOOD_MEAL_DAYS), neis_.usablePart(last.schedule, today, NEIS_LAST_GOOD_SCHEDULE_DAYS));
}

function neisReadLastGood_() {
  const raw = neisSafe_(() => PropertiesService.getScriptProperties().getProperty(NEIS_LAST_GOOD_PROP));
  try {
    const last = raw ? JSON.parse(raw) : null;
    return last && typeof last === 'object' ? last : {};
  } catch (e) {
    return {};
  }
}

// URL에 키가 들어 있으므로 예외 문구를 쓰지 않는다. 가져오지 못하면 { status: 'error' }.
function neisFetchParsed_(url, parse) {
  try {
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: false });
    if (res.getResponseCode() !== 200) return parse(null);
    return parse(JSON.parse(res.getContentText()));
  } catch (e) {
    return parse(null);
  }
}

// 캐시·속성 접근 실패는 흡수한다 (null 반환)
function neisSafe_(fn) {
  try {
    const v = fn();
    return v === undefined ? null : v;
  } catch (e) {
    return null;
  }
}

// ---- 시트 메뉴 (편집자만) ----

function neisPrompt_(ui, title, message) {
  const r = ui.prompt(title, message, ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return null;
  return String(r.getResponseText()).trim();
}

// 학교 이름으로 NEIS 학교기본정보를 찾는다. key가 null이면 키 없이(후보 최대 5곳). 요청 주소에 키가 들어 있으므로 예외 문구는 쓰지 않는다(실패는 { status: 'error' }).
function neisSearchSchools_(key, schoolName) {
  try {
    const res = UrlFetchApp.fetch(neis_.buildSchoolSearchUrl(key, schoolName), { muteHttpExceptions: true, followRedirects: false });
    if (res.getResponseCode() !== 200) return neis_.parseSchoolResponse(null);
    return neis_.parseSchoolResponse(JSON.parse(res.getContentText()));
  } catch (e) {
    return neis_.parseSchoolResponse(null);
  }
}

function neisNotice_(ui, kind) {
  const n = neis_.SCHOOL_SEARCH_NOTICE[kind];
  ui.alert(n.title, n.message, ui.ButtonSet.OK);
}

// ---- 학교 찾기 (이슈 #187: 학교는 한 번만 고른다. `처음 설정`·`학교 등록`·`NEIS 인증키 넣기`가 같이 쓴다) ----
// 학교 서버가 NEIS 학교기본정보를 직접 부른다(개발자 쪽으로 새로 가는 값 없음). 키가 있으면 키로(후보 10곳), 없으면 키 없이(5곳).
// 키 없이 찾은 결과가 잘렸으면(전체 6~10곳) 목록 서비스의 NEIS 후보 찾기(10곳, 지금까지 `학교 등록`이 쓰던 것)를 쓴다.
// 그 후보에는 교육청 코드가 없어 office가 null이다(고른 뒤 neisSchoolByCode_로 채운다).
// key: undefined면 저장된 키, null이면 키 없이, 글자면 그 키(아직 저장하지 않은 새 키).
// 결과: { status: 'ok'|'empty'|'too_many'|'bad_key'|'error', schools: [{ office(null일 수 있음), officeName, school, name, kind, address }] }
function neisFindSchools_(name, key) {
  const k = key === undefined ? neisSavedKey_() : key;
  const found = neisSearchSchools_(k, name);
  if (k !== null || !neis_.keylessSearchTruncated(found)) return found;
  const tooMany = { status: 'too_many', schools: [], total: found.total };
  const q = directoryLink_.normalizeSearchQuery(name);
  if (!directoryReady_() || q === null) return tooMany;
  const res = directoryPost_({ action: 'neisSearch', q });
  if (!res || res.ok !== true) return { status: 'error', schools: [], total: 0 };
  if (res.status === 'too_many') return tooMany;
  const list = directoryLink_.readCandidates(res);
  if (list.length === 0) return { status: 'empty', schools: [], total: 0 };
  return { status: 'ok', schools: list.map((c) => ({ office: null, officeName: c.region, school: c.code, name: c.name, kind: c.kind, address: c.address })), total: list.length };
}

// 고른 후보를 등록·저장에 쓸 모양으로 채운다: 교육청 코드가 없으면(목록 서비스 후보) NEIS에서 학교 코드로 읽는다. 못 읽으면 office null 그대로.
function neisCompleteSchool_(c) {
  if (c && neis_.isOfficeCode(c.office)) return c;
  const found = c ? neisSchoolByCode_(c.school) : null;
  return found || c;
}

// 시트 안내창으로 학교 이름 → 후보 번호를 받는다. titles: { name, pick }. 결과: 후보(neisCompleteSchool_까지 한 것) 또는 null(취소·실패, 안내는 여기서)
function neisPickSchoolByPrompt_(ui, titles, key) {
  const typed = neisPrompt_(ui, titles.name, '학교 이름을 입력하세요. 이름의 일부만 입력해도 됩니다 (예: 샘플중). 다음 단계에서 찾은 학교 목록을 보여 드립니다.');
  if (typed === null) return null;
  const name = neis_.normalizeSchoolQuery(typed);
  if (name === '') {
    neisNotice_(ui, 'empty_query');
    return null;
  }
  const found = neisFindSchools_(name, key);
  if (found.status !== 'ok') {
    neisNotice_(ui, found.status);
    return null;
  }
  const pick = neisPrompt_(ui, titles.pick, '찾은 학교입니다. 학교의 번호를 입력하세요. 이름이 같은 학교가 다른 지역에 있을 수 있으니 교육청과 주소를 확인하세요.\n\n' + neis_.schoolCandidateText(found.schools));
  if (pick === null) return null;
  const index = neis_.parseSchoolChoice(pick, found.schools.length);
  if (index === null) {
    neisNotice_(ui, 'bad_choice');
    return null;
  }
  return neisCompleteSchool_(found.schools[index]);
}

// 메뉴 `NEIS 인증키 넣기 (선택, 보통 필요 없음)` (이슈 #187에서 `NEIS 급식·일정 설정`을 바꿈. 함수 이름은 그대로).
// 급식·학사일정은 키 없이, 주간 시간표는 개발자 공용 키 중계로 나오므로(2026-12-31) 보통 필요 없다. 학교 자체 키로 직접 받고 싶을 때만 쓴다.
// 흐름: 인증키 → (학교가 아직 없으면) 학교 이름 → 번호. 저장·지우기 뒤에는 공지 번호를 올려 칠판이 몇 초 안에 정보를 다시 받는다.
// 학교가 이미 있으면 그 학교로 키를 한 번 확인한다(키 거부면 저장하지 않는다). 끝까지 가기 전에는 아무것도 저장하지 않는다.
function menuNeisSetup() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    const props = PropertiesService.getScriptProperties();
    const had = neisSavedKey_() !== null;
    const key = neisPrompt_(
      ui,
      'NEIS 인증키 넣기 (선택)',
      '보통 필요 없습니다. 인증키가 없어도 급식·학사일정·주간 시간표가 나옵니다(주간 시간표는 개발자 공용 키로 가져옵니다). 학교가 직접 발급받은 키로 가져오고 싶을 때만 넣으세요.\n\nNEIS 교육정보 개방 포털에서 직접 발급받은 인증키를 입력하세요. 입력한 키는 이 스크립트의 속성에만 저장되고 다시 보여 주지 않습니다.' +
        (had ? '\n\n지금 저장된 키가 있습니다. 새 키를 넣으면 바꿉니다.' : '')
    );
    if (key === null) return;
    if (!neis_.isNeisKey(key)) {
      ui.alert('저장하지 않았습니다', key === '' ? '인증키가 필요합니다.' : '인증키의 모양이 맞지 않습니다. 입력한 값은 안내창에 다시 보여 주지 않습니다.', ui.ButtonSet.OK);
      return;
    }
    const cfg = neisConfig_();
    let school = null;
    if (cfg !== null) {
      const check = neisFetchParsed_(neis_.buildSchoolKindUrl({ key, office: cfg.office, school: cfg.school }), neis_.parseSchoolResponse);
      if (check.status === 'bad_key') {
        neisNotice_(ui, 'bad_key');
        return;
      }
    } else {
      school = neisPickSchoolByPrompt_(ui, { name: 'NEIS 인증키 넣기: 학교 이름', pick: 'NEIS 인증키 넣기: 학교 선택' }, key);
      if (school === null) return;
    }
    props.setProperty(NEIS_KEY_PROP, key);
    if (school !== null) neisAdoptSchool_(school);
    neisClearCache_();
    bumpNoticeRev_(Date.now()); // 칠판이 30분을 기다리지 않고 몇 초 안에 boardInfo를 다시 받는다
    const where = school !== null ? school.name + (school.officeName ? ' (' + school.officeName + ')' : '') + '로 학교도 저장했습니다. ' : '';
    ui.alert('NEIS 인증키를 저장했습니다', where + '이제 주간 시간표를 학교 인증키로 가져옵니다. 칠판에는 잠시 뒤 반영됩니다. 인증키는 이 스크립트의 속성에만 있고 다시 보여 주지 않습니다.', ui.ButtonSet.OK);
  } catch (e) {
    // 요청 주소(키 포함)가 예외 문구에 있을 수 있어 고정 문구만 보인다
    ui.alert('NEIS 인증키를 저장하지 못했습니다', e && e.code === 'forbidden' ? String(e.message) : '알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도해 주세요.', ui.ButtonSet.OK);
  }
}

function menuNeisClear() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    if (ui.alert('NEIS 설정을 지울까요?', '인증키와 학교 코드를 지웁니다. 보드 대기 화면에서 급식·학사일정·시간표가 사라집니다. 다시 보이게 하려면 `학교 등록`을 다시 하세요.', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
    const props = PropertiesService.getScriptProperties();
    for (const k of [NEIS_KEY_PROP, NEIS_OFFICE_PROP, NEIS_SCHOOL_PROP, NEIS_LAST_GOOD_PROP, NEIS_KIND_PROP, NEIS_YEAR_PROP]) props.deleteProperty(k);
    props.setProperty(SCHOOL_INFO_OFF_PROP, '1'); // 학교 등록 기록으로 다시 채우지 않는다
    for (const k of props.getKeys()) if (k.indexOf(NEIS_TT_LAST_GOOD_PREFIX) === 0) props.deleteProperty(k);
    neisClearCache_();
    bumpNoticeRev_(Date.now()); // 칠판이 몇 초 안에 boardInfo를 다시 받는다
    ui.alert('NEIS 설정을 지웠습니다', '', ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('NEIS 설정을 지우지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

// 메뉴 `NEIS 상태 확인`: 설정이 맞는지, NEIS가 지금 답하는지, 보드가 쓸 값이 있는지를 한 번에 본다 (이슈 #92).
// 키·학교 코드의 값, 요청 주소, 예외 문구는 안내창에도 로그에도 쓰지 않는다. 종류와 고정 문구만 쓴다.
// 읽기만 한다: 캐시·마지막 성공값·쉬는 중 표시를 바꾸지 않는다. NEIS 요청은 급식 1번, 학사일정 1번이다.
function menuNeisStatus() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    const props = PropertiesService.getScriptProperties();
    const key = props.getProperty(NEIS_KEY_PROP);
    const office = props.getProperty(NEIS_OFFICE_PROP);
    const school = props.getProperty(NEIS_SCHOOL_PROP);
    const today = neis_.ymdKst(Date.parse(nowIso_()));
    const cache = CacheService.getScriptCache();
    const last = neisReadLastGood_();
    const s = {
      keySaved: !!key, keyShapeOk: neis_.isNeisKey(key),
      officeSaved: !!office, officeShapeOk: neis_.isOfficeCode(office),
      schoolSaved: !!school, schoolShapeOk: neis_.isSchoolCode(school),
      meal: null, schedule: null,
      cacheHit: neisCacheGet_(cache, today) !== null,
      cooling: neisSafe_(() => cache.get(NEIS_FAIL_KEY)) !== null,
      lastGoodMeal: neis_.usablePart(last.meal, today, NEIS_LAST_GOOD_MEAL_DAYS) !== null,
      lastGoodSchedule: neis_.usablePart(last.schedule, today, NEIS_LAST_GOOD_SCHEDULE_DAYS) !== null,
      relay: !directoryReady_() ? 'off' : neis_.isSchoolCode(school) && props.getProperty(DIRECTORY_CODE_PROP) === school ? 'ready' : 'not_registered',
    };
    const cfg = neisConfig_(); // 키는 선택이다: 없으면 키 없이 한 번씩 부른다
    if (cfg !== null) {
      s.meal = neisProbe_(neis_.buildMealUrl(cfg, today), 'mealServiceDietInfo');
      s.schedule = neisProbe_(neis_.buildScheduleUrl(cfg, today, neis_.addDaysYmd(today, neis_.UPCOMING_DAYS)), 'SchoolSchedule');
    }
    ui.alert('NEIS 상태', neis_.neisStatusText(s), ui.ButtonSet.OK);
  } catch (e) {
    // 요청 주소(키 포함)가 예외 문구에 있을 수 있어 고정 문구만 보인다
    ui.alert('NEIS 상태를 확인하지 못했습니다', e && e.code === 'forbidden' ? String(e.message) : '알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도해 주세요.', ui.ButtonSet.OK);
  }
}

// NEIS에 한 번 요청해 결과의 종류만 돌려준다. 예외 문구는 core가 종류를 가르는 데만 쓰고 어디에도 남기지 않는다.
function neisProbe_(url, rootName) {
  try {
    const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: false });
    const http = res.getResponseCode();
    let json;
    if (http === 200) {
      try {
        json = JSON.parse(res.getContentText());
      } catch (e) {
        json = undefined;
      }
    }
    return neis_.probeStatus({ thrown: null, http: http, json: json }, rootName);
  } catch (e) {
    return neis_.probeStatus({ thrown: String(e && e.message ? e.message : e), http: null }, rootName);
  }
}

// 시간표 중계를 쉬는 표시(not_registered)를 지운다. 실패해도 던지지 않는다(10분 뒤 저절로 풀린다)
function neisRelayReset_() {
  neisSafe_(() => CacheService.getScriptCache().remove(NEIS_TT_RELAY_OFF_KEY));
}

function neisClearCache_() {
  const cache = CacheService.getScriptCache();
  neisSafe_(() => cache.remove(NEIS_CACHE_KEY));
  neisSafe_(() => cache.remove(NEIS_FAIL_KEY));
  neisSafe_(() => cache.remove(NEIS_TT_RELAY_OFF_KEY));
}
