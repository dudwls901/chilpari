import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isOfficeCode, isSchoolCode, isNeisKey, ymdKst, addDaysYmd, daysBetween, buildMealUrl, buildScheduleUrl, parseDish,
  parseMealResponse, parseScheduleResponse, summarizeEvents, usablePart, buildInfo, formatDday, mealText, infoLines,
  buildSchoolSearchUrl, normalizeSchoolQuery, parseSchoolResponse, schoolCandidateLine, schoolCandidateText, parseSchoolChoice,
  SCHOOL_SEARCH_NOTICE, MAX_SCHOOL_CANDIDATES, infoOutcome, probeStatus, neisStatusText,
  isGradeClass, hmKst, isWeekendYmd, timetableEndpoint, buildTimetableUrl, buildSchoolKindUrl, parseTimetableResponse, parseSchoolKind,
  buildTimetable, timetableState, timetableNote, MAX_PERIODS, collectWeekTimetable, timetableSourceLine, NEIS_KEY_MENU,
  weekStartYmd, isMondayYmd, normalizeWeekOffset, MAX_WEEK_OFFSET, weekStartFor, weekRangeLabel, dayMark, timetableGrid, holidayName, buildWeekTimetable, timetableNeedsNextPage,
  TIMETABLE_PAGE_SIZE, TIMETABLE_MAX_PAGES,
  KEYLESS_MAX_ROWS, hasNeisKey, buildSchoolByCodeUrl, keylessSearchTruncated, parseScheduleChunk, collectKeylessSchedule, KEYLESS_SCHEDULE_MAX_REQUESTS, MAX_UPCOMING,
} from './neis.js';

// 시험용 값. 실제 키·학교 코드가 아니다.
const FAKE_KEY = 'a'.repeat(32);
const CFG = { key: FAKE_KEY, office: 'X99', school: '1234567' };

// NEIS 응답 모양으로 직접 만든 가짜 자료
const head = (code) => ({ head: [{ list_total_count: 1 }, { RESULT: { CODE: code, MESSAGE: '시험용' } }] });
const meal = (rows, code = 'INFO-000') => ({ mealServiceDietInfo: [head(code), { row: rows }] });
const sched = (rows, code = 'INFO-000') => ({ SchoolSchedule: [head(code), { row: rows }] });
const LUNCH = { MMEAL_SC_NM: '중식', MLSV_YMD: '20261210', DDISH_NM: '가명밥<br/>시험국 (5.6.13)<br/>샘플전 (1.2)<br/>', CAL_INFO: '640.5 Kcal' };

test('코드와 키의 모양', () => {
  assert.ok(isOfficeCode('B10') && isOfficeCode('X99'));
  for (const bad of ['b10', 'B1', 'B100', '', null, 12]) assert.equal(isOfficeCode(bad), false, String(bad));
  assert.ok(isSchoolCode('1234567'));
  for (const bad of ['123456', '12345678', 'abcdefg', null]) assert.equal(isSchoolCode(bad), false, String(bad));
  assert.ok(isNeisKey(FAKE_KEY));
  for (const bad of ['', 'short', 'a b'.repeat(10), 'a'.repeat(65), null, '한글'.repeat(10)]) assert.equal(isNeisKey(bad), false, String(bad));
});

test('날짜: 한국 시간 기준 YYYYMMDD, 날짜 더하기, 차이', () => {
  assert.equal(ymdKst(Date.parse('2026-12-10T14:59:59Z')), '20261210');
  assert.equal(ymdKst(Date.parse('2026-12-10T15:00:00Z')), '20261211', '한국은 이미 다음 날');
  assert.equal(addDaysYmd('20261231', 1), '20270101');
  assert.equal(addDaysYmd('20260228', 1), '20260301');
  assert.equal(addDaysYmd('20261210', 30), '20270109');
  assert.equal(daysBetween('20261210', '20261222'), 12);
  assert.equal(daysBetween('20261231', '20270101'), 1);
});

test('요청 주소: 필요한 값만 담고 값은 인코딩한다', () => {
  const m = new URL(buildMealUrl(CFG, '20261210'));
  assert.equal(m.origin + m.pathname, 'https://open.neis.go.kr/hub/mealServiceDietInfo');
  assert.deepEqual(Object.fromEntries(m.searchParams), { KEY: FAKE_KEY, Type: 'json', pIndex: '1', pSize: '10', ATPT_OFCDC_SC_CODE: 'X99', SD_SCHUL_CODE: '1234567', MLSV_YMD: '20261210' });
  const s = new URL(buildScheduleUrl(CFG, '20261210', '20270109'));
  assert.equal(s.pathname, '/hub/SchoolSchedule');
  assert.equal(s.searchParams.get('AA_FROM_YMD'), '20261210');
  assert.equal(s.searchParams.get('AA_TO_YMD'), '20270109');
  assert.ok(buildMealUrl({ ...CFG, key: 'a&b=c' }, '20261210').includes('KEY=a%26b%3Dc'));
});

test('메뉴 한 줄: 끝의 알레르기 번호를 떼고, 이름 속 괄호는 남긴다', () => {
  const rows = [
    ['쌀밥', { name: '쌀밥', allergens: [] }],
    ['된장국 (5.6.13)', { name: '된장국', allergens: [5, 6, 13] }],
    ['닭강정(순살)(15.6)', { name: '닭강정(순살)', allergens: [6, 15] }],
    ['김치(1.1.2)', { name: '김치', allergens: [1, 2] }],
    ['이상한(99)', { name: '이상한', allergens: [] }],
    ['  공백  ', { name: '공백', allergens: [] }],
    [undefined, { name: '', allergens: [] }],
  ];
  for (const [input, want] of rows) assert.deepEqual(parseDish(input), want, String(input));
});

test('급식 응답: 정상', () => {
  const r = parseMealResponse(meal([LUNCH]));
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.items, [{ type: '중식', kcal: 641, dishes: [{ name: '가명밥', allergens: [] }, { name: '시험국', allergens: [5, 6, 13] }, { name: '샘플전', allergens: [1, 2] }] }]);
});

test('급식 응답: 여러 끼니, 칼로리 없음, 메뉴가 빈 끼니는 건너뛴다', () => {
  const r = parseMealResponse(meal([{ ...LUNCH, MMEAL_SC_NM: '조식', CAL_INFO: '' }, { ...LUNCH, DDISH_NM: '' }, LUNCH]));
  assert.deepEqual(r.items.map((i) => [i.type, i.kcal]), [['조식', null], ['중식', 641]]);
});

test('급식 응답: 데이터 없음(INFO-200)과 오류(그 밖)는 다르다', () => {
  assert.deepEqual(parseMealResponse({ RESULT: { CODE: 'INFO-200', MESSAGE: '해당하는 데이터가 없습니다.' } }), { status: 'empty', items: [] });
  assert.deepEqual(parseMealResponse(meal([], 'INFO-200')), { status: 'empty', items: [] });
  assert.deepEqual(parseMealResponse(meal([{ ...LUNCH, DDISH_NM: '' }])), { status: 'empty', items: [] }, '메뉴가 모두 비면 없음');
  for (const code of ['ERROR-290', 'ERROR-300', 'ERROR-337', 'INFO-300', 'ERROR-500']) {
    assert.deepEqual(parseMealResponse({ RESULT: { CODE: code, MESSAGE: 'x' } }), { status: 'error', items: [] }, code);
  }
});

test('급식 응답: 모양이 이상하면 오류이고 예외를 던지지 않는다', () => {
  for (const bad of [null, undefined, 'x', 3, [], {}, { mealServiceDietInfo: 'x' }, { mealServiceDietInfo: [] }, { mealServiceDietInfo: [{ head: [] }] }, { mealServiceDietInfo: [head('INFO-000')] }, { mealServiceDietInfo: [null, 3] }]) {
    assert.deepEqual(parseMealResponse(bad), { status: 'error', items: [] }, JSON.stringify(bad));
  }
});

test('급식 글자 정리: 태그 문자와 제어 문자를 없애고 길이를 줄인다', () => {
  const r = parseMealResponse(meal([{ ...LUNCH, DDISH_NM: `<script>x</script><br/>${'가'.repeat(100)}` }]));
  for (const d of r.items[0].dishes) {
    assert.ok(!/[<>]/.test(d.name));
    assert.ok(d.name.length <= 40);
  }
});

test('학사일정 응답: 정렬, 같은 날 같은 행사 중복 제거, 빈 제목·잘못된 날짜 제외', () => {
  const r = parseScheduleResponse(sched([
    { AA_YMD: '20261222', EVENT_NM: '가명 방학식' },
    { AA_YMD: '20261210', EVENT_NM: '가명 행사' },
    { AA_YMD: '20261210', EVENT_NM: '가명 행사' },
    { AA_YMD: '20261211', EVENT_NM: '' },
    { AA_YMD: 'x', EVENT_NM: '날짜 오류' },
  ]));
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.events, [{ ymd: '20261210', title: '가명 행사' }, { ymd: '20261222', title: '가명 방학식' }]);
});

test('학사일정 응답: 없음과 오류', () => {
  assert.deepEqual(parseScheduleResponse({ RESULT: { CODE: 'INFO-200' } }), { status: 'empty', events: [] });
  assert.deepEqual(parseScheduleResponse(sched([{ AA_YMD: 'x', EVENT_NM: 'y' }])), { status: 'empty', events: [] });
  assert.deepEqual(parseScheduleResponse({ RESULT: { CODE: 'ERROR-290' } }), { status: 'error', events: [] });
  assert.deepEqual(parseScheduleResponse(null), { status: 'error', events: [] });
});

test('오늘 일정과 D-day: 오늘 것은 따로, 앞으로는 30일 안에서 가까운 3개까지, 지난 것은 뺀다', () => {
  const ev = [
    { ymd: '20261209', title: '지난 일' },
    { ymd: '20261210', title: '오늘 A' },
    { ymd: '20261210', title: '오늘 B' },
    { ymd: '20261212', title: '2일 뒤' },
    { ymd: '20261215', title: '5일 뒤' },
    { ymd: '20261220', title: '10일 뒤' },
    { ymd: '20261222', title: '12일 뒤' },
    { ymd: '20270301', title: '너무 먼 일' },
  ];
  assert.deepEqual(summarizeEvents(ev, '20261210'), { today: ['오늘 A', '오늘 B'], upcoming: [{ title: '2일 뒤', dday: 2 }, { title: '5일 뒤', dday: 5 }, { title: '10일 뒤', dday: 10 }, { title: '12일 뒤', dday: 12 }] });
  const many = Array.from({ length: 8 }, (_, i) => ({ ymd: addDaysYmd('20261210', i + 1), title: `행사${i}` }));
  assert.equal(summarizeEvents(many, '20261210').upcoming.length, MAX_UPCOMING, '다가오는 일정은 MAX_UPCOMING개까지');
  assert.equal(MAX_UPCOMING, 5, '보드가 D-7까지 5개를 보이므로 5개를 보낸다');
  assert.deepEqual(summarizeEvents([{ ymd: '20270301', title: '먼 일' }], '20261210'), { today: [], upcoming: [] });
  assert.deepEqual(summarizeEvents([{ ymd: '20270109', title: '정확히 30일' }], '20261210').upcoming, [{ title: '정확히 30일', dday: 30 }]);
});

test('D-day 글자', () => {
  assert.equal(formatDday(0), 'D-day');
  assert.equal(formatDday(12), 'D-12');
});

test('마지막 성공값: 허용한 날 수 안에서만 쓴다', () => {
  const part = { ymd: '20261210', data: { status: 'ok' } };
  assert.deepEqual(usablePart(part, '20261210', 0), { status: 'ok' });
  assert.equal(usablePart(part, '20261211', 0), null);
  assert.deepEqual(usablePart(part, '20261213', 3), { status: 'ok' });
  assert.equal(usablePart(part, '20261214', 3), null);
  assert.equal(usablePart(part, '20261209', 3), null, '미래 날짜의 값은 쓰지 않는다');
  for (const bad of [null, undefined, 'x', {}, { ymd: 'x', data: {} }, { ymd: '20261210' }, { ymd: '20261210', data: null }]) assert.equal(usablePart(bad, '20261210', 3), null);
});

test('보드에 보낼 값: 정상, 없음, 오류가 섞여도 각각 구분된다', () => {
  const m = parseMealResponse(meal([LUNCH]));
  const s = parseScheduleResponse(sched([{ AA_YMD: '20261210', EVENT_NM: '가명 행사' }, { AA_YMD: '20261222', EVENT_NM: '가명 방학식' }]));
  const info = buildInfo('20261210', m, s);
  assert.equal(info.ymd, '20261210');
  assert.equal(info.meals.status, 'ok');
  assert.deepEqual(info.events, { status: 'ok', today: ['가명 행사'], upcoming: [{ title: '가명 방학식', dday: 12 }] });

  const mixed = buildInfo('20261210', { status: 'empty', items: [] }, null);
  assert.deepEqual(mixed.meals, { status: 'empty', items: [] });
  assert.deepEqual(mixed.events, { status: 'error', today: [], upcoming: [] });
  assert.equal(buildInfo('20261210', null, null).meals.status, 'error');
});

test('보드에 보낼 값에는 키·학교 코드·학생 정보 자리가 없다', () => {
  const info = buildInfo('20261210', parseMealResponse(meal([LUNCH])), parseScheduleResponse(sched([{ AA_YMD: '20261210', EVENT_NM: '가명 행사' }])));
  const text = JSON.stringify(info);
  for (const secret of [FAKE_KEY, 'X99', '1234567']) assert.ok(!text.includes(secret));
  assert.deepEqual(Object.keys(info).sort(), ['events', 'meals', 'timetable', 'ymd']);
  assert.deepEqual(info.timetable, { status: 'none', days: [] });
});

test('급식 글자: 칼로리 있으면 제목에, 알레르기는 모아서 이름과 번호로', () => {
  const item = parseMealResponse(meal([LUNCH])).items[0];
  assert.deepEqual(mealText(item), { title: '중식 641kcal', dishes: '가명밥, 시험국, 샘플전', allergy: '난류(1), 우유(2), 대두(5), 밀(6), 아황산류(13)' });
  assert.deepEqual(mealText({ type: '석식', kcal: null, dishes: [{ name: '밥', allergens: [] }] }), { title: '석식', dishes: '밥', allergy: '' });
});

test('보드가 그릴 줄: 정상, 없음, 오류(그리지 않음), 이상한 모양(그리지 않음)', () => {
  const info = buildInfo('20261210', parseMealResponse(meal([LUNCH])), parseScheduleResponse(sched([{ AA_YMD: '20261210', EVENT_NM: '가명 행사' }, { AA_YMD: '20261211', EVENT_NM: '가명 내일' }])));
  assert.deepEqual(infoLines(info).map((l) => [l.kind, l.text]), [
    ['meal-title', '중식 641kcal'], ['meal', '가명밥, 시험국, 샘플전'], ['allergy', '알레르기: 난류(1), 우유(2), 대두(5), 밀(6), 아황산류(13)'],
    ['event', '오늘: 가명 행사'], ['event', 'D-1 가명 내일'],
  ]);
  assert.deepEqual(infoLines(buildInfo('20261210', { status: 'empty', items: [] }, null)).map((l) => l.text), ['오늘 급식 정보가 없습니다']);
  assert.deepEqual(infoLines(buildInfo('20261210', null, null)), []);
  for (const bad of [null, undefined, 'x', 3, [], {}, { meals: 'x', events: 5 }, { meals: { status: 'ok', items: 'x' } }, { meals: { status: 'ok', items: [null, { dishes: 'x' }, { dishes: [] }] } }, { events: { status: 'ok', today: 'x', upcoming: [null, { dday: 'x' }] } }]) {
    assert.deepEqual(infoLines(bad), [], JSON.stringify(bad));
  }
});

// ---------- 학교 찾기 ----------
// 가짜 학교 자료 (실제 학교·코드가 아니다)
const srow = (o = {}) => ({ ATPT_OFCDC_SC_CODE: 'X99', ATPT_OFCDC_SC_NM: '가상교육청', SD_SCHUL_CODE: '7000001', SCHUL_NM: '가나다초등학교', SCHUL_KND_SC_NM: '초등학교', ORG_RDNMA: '가상시 나구 다로 12 (라동)', ...o });
const schools = (rows, total = rows.length, code = 'INFO-000') => ({ schoolInfo: [{ head: [{ list_total_count: total }, { RESULT: { CODE: code, MESSAGE: '시험용' } }] }, { row: rows }] });

test('학교 검색 주소: 이름은 인코딩하고 pSize는 최대 후보 수, 키는 주소에만 들어간다', () => {
  const url = buildSchoolSearchUrl(FAKE_KEY, '가나다 초등학교&x=1');
  assert.ok(url.startsWith('https://open.neis.go.kr/hub/schoolInfo?'));
  const q = new URL(url).searchParams;
  assert.equal(q.get('Type'), 'json');
  assert.equal(q.get('KEY'), FAKE_KEY);
  assert.equal(q.get('SCHUL_NM'), '가나다 초등학교&x=1', '&는 값으로 남고 다른 변수를 만들지 않는다');
  assert.equal(q.get('pSize'), String(MAX_SCHOOL_CANDIDATES));
  assert.equal(q.get('x'), null);
  assert.equal(MAX_SCHOOL_CANDIDATES, 10);
});

test('학교 이름 입력 정리: 공백·제어문자·길이', () => {
  const cases = [['  가나다 \t 초등학교 ', '가나다 초등학교'], ['', ''], ['   ', ''], [null, ''], [undefined, ''], ['가\n나', '가 나'], ['가'.repeat(50), '가'.repeat(30)]];
  for (const [input, want] of cases) assert.equal(normalizeSchoolQuery(input), want, JSON.stringify(input));
});

test('학교 응답 읽기: 표', () => {
  const ok2 = schools([srow(), srow({ ATPT_OFCDC_SC_CODE: 'Y88', ATPT_OFCDC_SC_NM: '다른교육청', SD_SCHUL_CODE: '7000002', ORG_RDNMA: '다른시 가구 나로 3' })]);
  const manyRows = Array.from({ length: 10 }, (_, i) => srow({ SD_SCHUL_CODE: String(7000100 + i) }));
  const cases = [
    ['정상 2곳', ok2, 'ok', 2],
    ['정상 1곳', schools([srow()]), 'ok', 1],
    ['정확히 10곳은 보여 준다', schools(manyRows, 10), 'ok', 10],
    ['전체가 10곳을 넘으면 too_many', schools(manyRows, 11), 'too_many', 0],
    ['전체가 많으면 행이 적어도 too_many', schools([srow()], 57), 'too_many', 0],
    ['결과 없음(최상위 INFO-200)', { RESULT: { CODE: 'INFO-200', MESSAGE: '해당하는 데이터가 없습니다.' } }, 'empty', 0],
    ['결과 없음(head INFO-200)', schools([], 0, 'INFO-200'), 'empty', 0],
    ['인증키 오류(최상위 ERROR-290)', { RESULT: { CODE: 'ERROR-290', MESSAGE: '인증키가 유효하지 않습니다.' } }, 'bad_key', 0],
    ['인증키 오류(head)', schools([srow()], 1, 'ERROR-290'), 'bad_key', 0],
    ['다른 오류 코드', { RESULT: { CODE: 'ERROR-500', MESSAGE: '서버 오류' } }, 'error', 0],
    ['INFO-300 등', schools([srow()], 1, 'INFO-300'), 'error', 0],
    ['모양이 다른 응답', { other: 1 }, 'error', 0],
    ['null', null, 'error', 0],
    ['문자열', 'x', 'error', 0],
    ['배열', [], 'error', 0],
    ['행이 없는 정상 코드', { schoolInfo: [head('INFO-000')] }, 'error', 0],
    ['모든 행의 코드 모양이 틀리면 empty', schools([srow({ SD_SCHUL_CODE: 'abc' }), srow({ ATPT_OFCDC_SC_CODE: 'zz' }), srow({ SCHUL_NM: '' })]), 'empty', 0],
  ];
  for (const [name, json, status, n] of cases) {
    const r = parseSchoolResponse(json);
    assert.equal(r.status, status, name);
    assert.equal(r.schools.length, n, name);
  }
});

test('학교 응답 읽기: 필드 대응, 이상한 행은 건너뜀, 글자 정리', () => {
  const r = parseSchoolResponse(schools([srow(), srow({ SD_SCHUL_CODE: 'bad' }), null, srow({ SCHUL_NM: '<b>라마바 중학교</b>', SD_SCHUL_CODE: '7000009' })], 4));
  assert.deepEqual(r.schools[0], { office: 'X99', officeName: '가상교육청', school: '7000001', name: '가나다초등학교', kind: '초등학교', address: '가상시 나구 다로' });
  assert.equal(r.schools.length, 2);
  assert.ok(!r.schools[1].name.includes('<'));
});

test('후보 문구와 번호 읽기', () => {
  const [a, b] = parseSchoolResponse(schools([srow(), srow({ SCHUL_KND_SC_NM: '', ATPT_OFCDC_SC_NM: '', ORG_RDNMA: '' })], 2)).schools;
  assert.equal(schoolCandidateLine(a, 0), '1. 가나다초등학교 (초등학교) / 가상교육청 / 가상시 나구 다로');
  assert.equal(schoolCandidateLine(b, 1), '2. 가나다초등학교', '빈 칸은 구분자 없이 뺀다');
  assert.equal(schoolCandidateText([a, a]).split('\n').length, 2);
  const choices = [['1', 0], [' 3 ', 2], ['2번', 1], ['3 번', 2], ['4', null], ['0', null], ['', null], ['abc', null], ['1.5', null], ['-1', null], ['1,2', null], [null, null], ['01', 0]];
  for (const [input, want] of choices) assert.equal(parseSchoolChoice(input, 3), want, JSON.stringify(input));
});

test('안내 문구: 모든 경우가 제목과 문구를 갖고 키·주소 모양이 없다', () => {
  for (const k of ['empty_query', 'empty', 'too_many', 'bad_key', 'error', 'bad_choice']) {
    const n = SCHOOL_SEARCH_NOTICE[k];
    assert.ok(n && n.title && n.message, k);
    assert.ok(!/https?:|KEY=/.test(n.message), k);
  }
  assert.match(SCHOOL_SEARCH_NOTICE.too_many.message, /구체적/);
});

// ---------- 시간표 (이슈 #93) ----------
// 가짜 학교·가짜 과목명. 실제 응답의 열 모양(PERIO, ITRT_CNTNT, CLASS_NM)만 따른다.
const ttRow = (period, subject, extra = {}) => ({ ALL_TI_YMD: '20261210', GRADE: '1', CLASS_NM: '2', PERIO: String(period), ITRT_CNTNT: subject, ...extra });
const tt = (root, rows, code = 'INFO-000') => ({ [root]: [head(code), { row: rows }] });
const KINDS = [['초등학교', 'elsTimetable'], ['중학교', 'misTimetable'], ['고등학교', 'hisTimetable'], ['특수학교', 'spsTimetable']];

test('시간표: 학년·반 범위 검사', () => {
  for (const [g, k, ok] of [[1, 1, true], [6, 99, true], [3, 12, true], [0, 1, false], [7, 1, false], [1, 0, false], [1, 100, false], ['1', 1, false], [1.5, 1, false], [null, 1, false], [undefined, undefined, false], [NaN, 1, false]]) {
    assert.equal(isGradeClass(g, k), ok, `${g}/${k}`);
  }
});

test('시간표: 학교급마다 주소 이름이 다르고, 지원 밖은 null', () => {
  for (const [kind, endpoint] of KINDS) assert.equal(timetableEndpoint(kind), endpoint);
  for (const bad of ['각종학교', '', null, undefined, 3, 'toString', '__proto__', '초등학교 ']) assert.equal(timetableEndpoint(bad), null, String(bad));
});

test('시간표 요청 주소: 학교급별 주소, 월~금 범위 인자, 키는 주소에만', () => {
  for (const [kind, endpoint] of KINDS) {
    const url = new URL(buildTimetableUrl(CFG, kind, '20261214', 2, 3));
    assert.equal(url.origin + url.pathname, `https://open.neis.go.kr/hub/${endpoint}`);
    assert.deepEqual(Object.fromEntries(url.searchParams), { KEY: FAKE_KEY, Type: 'json', pIndex: '1', pSize: String(TIMETABLE_PAGE_SIZE), ATPT_OFCDC_SC_CODE: 'X99', SD_SCHUL_CODE: '1234567', TI_FROM_YMD: '20261214', TI_TO_YMD: '20261218', GRADE: '2', CLASS_NM: '3' });
  }
  assert.ok(TIMETABLE_PAGE_SIZE >= 100);
  assert.equal(new URL(buildTimetableUrl(CFG, '중학교', '20261221', 1, 1, 2)).searchParams.get('pIndex'), '2');
  assert.equal(new URL(buildTimetableUrl(CFG, '중학교', '20261228', 1, 1)).searchParams.get('TI_TO_YMD'), '20270101', '해를 넘어도 월~금');
  for (const [kind, ymd, g, k, page] of [['각종학교', '20261214', 1, 1, 1], ['중학교', '20261214', 0, 1, 1], ['중학교', '20261214', 1, 100, 1], ['중학교', '2026-12-14', 1, 1, 1], ['중학교', '20261214', '1&x=', 1, 1],
    ['중학교', '20261210', 1, 1, 1], ['중학교', '20261213', 1, 1, 1], ['중학교', '20261214', 1, 1, 0], ['중학교', '20261214', 1, 1, TIMETABLE_MAX_PAGES + 1], ['중학교', '20261214', 1, 1, 1.5]]) {
    assert.equal(buildTimetableUrl(CFG, kind, ymd, g, k, page), null, `${kind}/${ymd}/${g}/${k}/${page}`);
  }
  assert.ok(buildSchoolKindUrl(CFG).includes('schoolInfo?') && buildSchoolKindUrl(CFG).includes('SD_SCHUL_CODE=1234567'));
});

test('주 계산: 월요일 찾기, 이동 값, 라벨 (표)', () => {
  for (const [ymd, mon] of [['20261214', '20261214'], ['20261216', '20261214'], ['20261218', '20261214'], ['20261219', '20261214'], ['20261220', '20261214'], ['20261221', '20261221'], ['20270103', '20261228'], ['20240229', '20240226']]) assert.equal(weekStartYmd(ymd), mon, ymd);
  for (const bad of ['', null, undefined, '2026-12-14', 20261214]) assert.equal(weekStartYmd(bad), null, String(bad));
  assert.ok(isMondayYmd('20261214') && !isMondayYmd('20261215') && !isMondayYmd(null));
  // 주 이동 값 정규화: 정수 -26~26만, 그 밖·정수 아님은 0 (표)
  for (const [v, want] of [[0, 0], [1, 1], [2, 2], [-1, -1], [26, 26], [-26, -26], [27, 0], [-27, 0], [1000, 0], [-0, 0], ['1', 0], [null, 0], [undefined, 0], [1.5, 0], [NaN, 0], [Infinity, 0], [true, 0], [[1], 0], [{}, 0]]) {
    assert.equal(normalizeWeekOffset(v), want, String(v));
    assert.ok(!Object.is(normalizeWeekOffset(v), -0), `-0 아님 ${String(v)}`);
  }
  assert.equal(MAX_WEEK_OFFSET, 26);
  assert.equal(weekStartFor('x', 0), null);
  assert.equal(weekRangeLabel('', 0), '');
  // [오늘, offset, 기대 월요일, 기대 라벨]: 평일 기본은 이번 주, 토·일 기본은 다음 주, 주말에도 offset은 기본 주 기준으로 옮긴다 (#138)
  for (const [today, offset, want, label] of [
    ['20261216', 0, '20261214', '이번 주 12/14~12/18'], ['20261216', 1, '20261221', '다음 주 12/21~12/25'], ['20261216', -1, '20261207', '지난 주 12/7~12/11'],
    ['20261216', 2, '20261228', '12/28~1/1'], ['20261216', -2, '20261130', '11/30~12/4'], ['20261216', 26, '20270614', '6/14~6/18'], ['20261216', -26, '20260615', '6/15~6/19'],
    ['20261216', 27, '20261214', '이번 주 12/14~12/18'], ['20261216', -27, '20261214', '이번 주 12/14~12/18'], ['20261216', 1.5, '20261214', '이번 주 12/14~12/18'], ['20261216', '1', '20261214', '이번 주 12/14~12/18'],
    ['20261211', 0, '20261207', '이번 주 12/7~12/11'], ['20261211', 1, '20261214', '다음 주 12/14~12/18'],
    ['20261212', 0, '20261214', '다음 주 12/14~12/18'], ['20261212', 1, '20261221', '12/21~12/25'], ['20261212', -1, '20261207', '이번 주 12/7~12/11'], ['20261212', -2, '20261130', '지난 주 11/30~12/4'],
    ['20261213', 0, '20261214', '다음 주 12/14~12/18'], ['20261213', 1, '20261221', '12/21~12/25'],
    ['20261214', 0, '20261214', '이번 주 12/14~12/18'], ['20261214', 1, '20261221', '다음 주 12/21~12/25'],
    ['20261219', 0, '20261221', '다음 주 12/21~12/25'], ['20261220', -1, '20261214', '이번 주 12/14~12/18'],
    ['20261228', 0, '20261228', '이번 주 12/28~1/1'], ['20261228', 1, '20270104', '다음 주 1/4~1/8'], ['20261228', -1, '20261221', '지난 주 12/21~12/25'],
  ]) { assert.equal(weekStartFor(today, offset), want, `${today}/${offset}`); assert.equal(weekRangeLabel(today, offset), label, `${today}/${offset}`); }
});

test('시간표 읽기: 한 쪽의 행을 날짜·교시·과목으로', () => {
  const r = parseTimetableResponse(tt('misTimetable', [ttRow(2, '가명수학'), ttRow(1, '(자)가명활동', { ALL_TI_YMD: '20261211' })]), '중학교');
  assert.deepEqual(r, { status: 'ok', rows: [{ ymd: '20261210', period: 2, subject: '가명수학' }, { ymd: '20261211', period: 1, subject: '(자)가명활동' }], rawCount: 2, total: 1 });
});

test('시간표 읽기: 학교급과 응답 이름이 맞아야 한다 (다른 이름의 응답은 오류)', () => {
  assert.equal(parseTimetableResponse(tt('misTimetable', [ttRow(1, '가')]), '고등학교').status, 'error');
  assert.equal(parseTimetableResponse(tt('misTimetable', [ttRow(1, '가')]), '각종학교').status, 'error');
});

test('시간표 읽기: 데이터 없음(INFO-200)은 empty, 오류는 error와 코드, 깨진 응답은 error', () => {
  assert.deepEqual(parseTimetableResponse({ RESULT: { CODE: 'INFO-200', MESSAGE: '없음' } }, '중학교'), { status: 'empty', rows: [], rawCount: 0, total: 0 });
  assert.deepEqual(parseTimetableResponse({ RESULT: { CODE: 'ERROR-290', MESSAGE: '키 오류' } }, '중학교'), { status: 'error', rows: [], rawCount: 0, total: 0, code: 'ERROR-290' });
  assert.deepEqual(parseTimetableResponse({ RESULT: { CODE: '<script>', MESSAGE: 'x' } }, '중학교'), { status: 'error', rows: [], rawCount: 0, total: 0 }, '코드 모양이 이상하면 코드를 싣지 않는다');
  for (const bad of [null, undefined, 'x', [], 5, {}, { misTimetable: 'x' }, { misTimetable: [] }, { misTimetable: [head('INFO-000')] }]) assert.equal(parseTimetableResponse(bad, '중학교').status, 'error', JSON.stringify(bad));
  assert.equal(parseTimetableResponse(tt('misTimetable', [], 'INFO-200'), '중학교').status, 'empty');
});

test('시간표 읽기: 날짜·교시·과목이 이상한 행은 버린다 (받은 행 수는 따로 센다)', () => {
  const rows = [ttRow('0', '가'), ttRow(MAX_PERIODS + 1, '나'), ttRow('x', '다'), ttRow('1.5', '라'), ttRow(1, ''), ttRow(1, '   '), ttRow(1, '가', { ALL_TI_YMD: '2026-12-10' }), ttRow(1, '나', { ALL_TI_YMD: undefined }), { CLASS_NM: '1' }, null, 'x', ttRow(' 4 ', '가명미술')];
  const r = parseTimetableResponse(tt('misTimetable', rows), '중학교');
  assert.deepEqual(r.rows, [{ ymd: '20261210', period: 4, subject: '가명미술' }]);
  assert.equal(r.rawCount, 10, 'null·글자는 NEIS 행이 아니라 세지 않는다');
});

test('시간표 읽기: 과목 글자는 정리하고 길이를 줄인다 (태그·제어문자)', () => {
  const r = parseTimetableResponse(tt('misTimetable', [ttRow(1, '<b>가명</b>\n\t수학'), ttRow(2, '가'.repeat(60))]), '중학교');
  assert.equal(r.rows[0].subject, 'b 가명 /b 수학', '꺾쇠 제거 뒤 공백 정리');
  assert.ok(!/[<>\n\t]/.test(r.rows[0].subject));
  assert.equal(r.rows[1].subject.length, 20);
});

test('주간 모으기: 요일·교시로 모으고 그 주 밖 날짜는 버린다', () => {
  const r = buildWeekTimetable('20261214', [
    { ymd: '20261215', period: 2, subject: '가명수학' }, { ymd: '20261214', period: 1, subject: '가명국어' }, { ymd: '20261215', period: 1, subject: '가명영어' },
    { ymd: '20261219', period: 1, subject: '토요일은 버림' }, { ymd: '20261221', period: 1, subject: '다음 주는 버림' }, { ymd: '20261213', period: 1, subject: '일요일은 버림' },
    { ymd: '20261216', period: 99, subject: '교시 밖' }, { ymd: '20261216', period: 1, subject: '' }, null,
  ]);
  assert.equal(r.status, 'ok');
  assert.equal(r.weekStartYmd, '20261214');
  assert.deepEqual(r.days.map((d) => d.ymd), ['20261214', '20261215', '20261216', '20261217', '20261218']);
  assert.deepEqual(r.days[0].periods, [{ period: 1, subject: '가명국어' }]);
  assert.deepEqual(r.days[1].periods, [{ period: 1, subject: '가명영어' }, { period: 2, subject: '가명수학' }]);
  assert.deepEqual(r.days[2].periods, []);
  assert.deepEqual(buildWeekTimetable('20261214', []), { status: 'empty', weekStartYmd: '20261214', days: [] });
  assert.deepEqual(buildWeekTimetable('20261214', [{ ymd: '20261221', period: 1, subject: '가' }]).status, 'empty', '그 주 행이 하나도 없으면 empty');
  assert.equal(buildWeekTimetable('20261215', [{ ymd: '20261215', period: 1, subject: '가' }]).status, 'empty', '월요일이 아니면 읽지 않는다');
  assert.equal(buildWeekTimetable('20261214', 'x').status, 'empty');
});

test('주간 모으기: 고등학교는 같은 날·같은 교시 행이 여러 개면 다른 과목을 이어 붙이고(최대 3개) 같은 과목은 하나로', () => {
  const rows = [['가명국어', 1], ['가명국어', 1], ['가명물리', 1], ['가명수학', 2]].map(([subject, period]) => ({ ymd: '20261214', period, subject }));
  assert.deepEqual(buildWeekTimetable('20261214', rows).days[0].periods, [{ period: 1, subject: '가명국어 / 가명물리' }, { period: 2, subject: '가명수학' }]);
  const many = ['가', '나', '다', '라', '마'].map((x) => ({ ymd: '20261214', period: 1, subject: `과목${x}` }));
  assert.equal(buildWeekTimetable('20261214', many).days[0].periods[0].subject, '과목가 / 과목나 / 과목다', '최대 3개');
  const other = [{ ymd: '20261214', period: 1, subject: '가' }, { ymd: '20261215', period: 1, subject: '가' }];
  assert.equal(buildWeekTimetable('20261214', other).days[1].periods[0].subject, '가', '날이 다르면 따로');
});

test('주간 모으기: 교시는 MAX_PERIODS까지만', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ ymd: '20261214', period: i + 1, subject: `가명${i + 1}` }));
  assert.equal(buildWeekTimetable('20261214', rows).days[0].periods.length, MAX_PERIODS);
});

test('쪽 넘기기: 받은 행이 전체보다 적고 쪽 수 상한 안일 때만 다음 쪽', () => {
  assert.equal(timetableNeedsNextPage(60, 60, 1), false);
  assert.equal(timetableNeedsNextPage(TIMETABLE_PAGE_SIZE, TIMETABLE_PAGE_SIZE + 1, 1), true);
  assert.equal(timetableNeedsNextPage(TIMETABLE_PAGE_SIZE * 2, TIMETABLE_PAGE_SIZE * 3, 2), true);
  assert.equal(timetableNeedsNextPage(TIMETABLE_PAGE_SIZE * TIMETABLE_MAX_PAGES, 99999, TIMETABLE_MAX_PAGES), false, '상한이면 받은 것까지만');
  assert.equal(timetableNeedsNextPage(5, undefined, 1), false);
});

test('학교급 읽기: schoolInfo 응답에서 첫 학교의 학교급', () => {
  const row = { ATPT_OFCDC_SC_CODE: 'X99', ATPT_OFCDC_SC_NM: '가상교육청', SD_SCHUL_CODE: '1234567', SCHUL_NM: '가나다중학교', SCHUL_KND_SC_NM: '중학교', ORG_RDNMA: '가상시 나구' };
  assert.equal(parseSchoolKind({ schoolInfo: [head('INFO-000'), { row: [row] }] }), '중학교');
  for (const bad of [null, {}, { RESULT: { CODE: 'INFO-200' } }, { schoolInfo: [head('INFO-000'), { row: [{ ...row, SCHUL_KND_SC_NM: '' }] }] }]) assert.equal(parseSchoolKind(bad), null);
});

test('시간: 한국 시간 HH:MM, 주말 판별 (표)', () => {
  assert.equal(hmKst(Date.parse('2026-12-10T01:05:00Z')), '10:05');
  assert.equal(hmKst(Date.parse('2026-12-10T15:00:00Z')), '00:00');
  assert.equal(hmKst(Date.parse('2026-12-10T14:59:00Z')), '23:59');
  for (const [ymd, weekend] of [['20261209', false], ['20261210', false], ['20261211', false], ['20261212', true], ['20261213', true], ['20261214', false], ['20240229', false], ['20240302', true]]) assert.equal(isWeekendYmd(ymd), weekend, ymd);
});

const WEEK = { status: 'ok', weekStartYmd: '20261214', days: [
  { ymd: '20261214', periods: [{ period: 1, subject: '가명국어' }, { period: 2, subject: '가명수학' }] },
  { ymd: '20261215', periods: [{ period: 1, subject: '가명영어' }] },
  { ymd: '20261216', periods: [{ period: 1, subject: '가명과학' }, { period: 3, subject: '가명미술' }] },
  { ymd: '20261217', periods: [] },
  { ymd: '20261218', periods: [{ period: 2, subject: '가명체육' }] },
], updatedYmd: '20261216', updatedHm: '10:05' };

test('buildTimetable: 주간 모양을 확인해 줄인다', () => {
  assert.deepEqual(buildTimetable(undefined), { status: 'none', days: [] });
  assert.deepEqual(buildTimetable({ status: 'weird' }), { status: 'none', days: [] });
  assert.deepEqual(buildTimetable({ status: 'unsupported', days: WEEK.days }), { status: 'unsupported', days: [] }, 'ok가 아니면 날을 싣지 않는다');
  assert.deepEqual(buildTimetable({ status: 'ok', days: [] }), { status: 'empty', days: [] }, 'ok인데 교시가 하나도 없으면 empty');
  assert.deepEqual(buildTimetable({ status: 'ok', days: [{ ymd: '20261214', periods: [] }] }).status, 'empty');
  assert.deepEqual(buildTimetable({ ...WEEK, weekOffset: 0, secret: 'x' }), { ...WEEK, weekOffset: 0 }, '모르는 키는 버린다');
  const messy = buildTimetable({ status: 'ok', weekStartYmd: '20261215', weekOffset: 27, updatedYmd: 'bad', updatedHm: '9:3', days: [
    { ymd: '20261214', periods: [{ period: 1, subject: '가' }, { period: 'x', subject: '나' }, { period: 2, subject: '' }, { period: 99, subject: '다' }, null] }, { ymd: 'bad', periods: [{ period: 1, subject: '라' }] }, null, { ymd: '20261215' },
  ] });
  assert.deepEqual(messy, { status: 'ok', days: [{ ymd: '20261214', periods: [{ period: 1, subject: '가' }] }, { ymd: '20261215', periods: [] }] }, '월요일이 아닌 주 시작, 범위 밖 이동 값, 이상한 시각은 싣지 않는다');
  for (const [v, want] of [[-1, -1], [-26, -26], [26, 26], [-27, undefined], [1.5, undefined], ['1', undefined], [null, undefined]]) assert.equal(buildTimetable({ ...WEEK, weekOffset: v }).weekOffset, want, `weekOffset ${v}`);
  assert.equal(buildTimetable({ ...WEEK, days: [...WEEK.days, ...WEEK.days] }).days.length, 5, '최대 5일');
  assert.deepEqual(buildTimetable({ status: 'error', code: 'ERROR-336', weekStartYmd: '20261214', weekOffset: 1 }), { status: 'error', days: [], weekStartYmd: '20261214', weekOffset: 1, code: 'ERROR-336' });
  assert.deepEqual(buildTimetable({ status: 'empty', code: 'ERROR-336' }), { status: 'empty', days: [] });
  assert.equal(buildTimetable({ status: 'ok', days: [{ ymd: '20261214', periods: [{ period: 1, subject: '가'.repeat(60) }] }] }).days[0].periods[0].subject.length, 20);
});

test('buildInfo: 시간표를 더하고 보드로 가는 값에 키·학교 코드가 없다', () => {
  const info = buildInfo('20261216', null, null, { ...WEEK, weekOffset: 0 });
  assert.deepEqual(info.timetable, { ...WEEK, weekOffset: 0 });
  const text = JSON.stringify(info);
  for (const secret of [FAKE_KEY, 'X99', '1234567']) assert.ok(!text.includes(secret));
});

test('timetableState: 진단 화면용 상태', () => {
  for (const [t, want] of [
    [WEEK, { status: 'ok', code: null, source: null }],
    [{ ...WEEK, source: 'operator' }, { status: 'ok', code: null, source: 'operator' }],
    [{ ...WEEK, source: 'school' }, { status: 'ok', code: null, source: 'school' }],
    [{ ...WEEK, source: 'x' }, { status: 'ok', code: null, source: null }],
    [{ status: 'ok', days: [] }, { status: 'empty', code: null, source: null }],
    [{ status: 'error', days: [], code: 'ERROR-336', source: 'operator' }, { status: 'error', code: 'ERROR-336', source: null }],
    [{ status: 'unsupported', days: [] }, { status: 'unsupported', code: null, source: null }],
    [{ status: 'none', days: [] }, { status: 'none', code: null, source: null }],
    [{ status: 'hacked' }, null], [null, null], ['x', null],
  ]) assert.deepEqual(timetableState({ timetable: t }), want, JSON.stringify(t));
  for (const info of [null, undefined, 'x', {}, []]) assert.equal(timetableState(info), null);
});

test('infoLines: 시간표는 표로 그리므로 줄에 들어가지 않는다 (급식·일정만)', () => {
  assert.deepEqual(infoLines({ timetable: WEEK }), []);
  const both = infoLines({ meals: { status: 'empty', items: [] }, timetable: WEEK });
  assert.deepEqual(both.map((l) => l.kind), ['none']);
});

test('dayMark: 오늘이 그 주 월~금 안에 있을 때만 오늘/지난/앞으로를 가르고, 아니면 plain (표)', () => {
  const week = '20261214';
  const days = ['20261214', '20261215', '20261216', '20261217', '20261218'];
  const cases = [
    ['수요일', '20261216', ['past', 'past', 'today', 'future', 'future']],
    ['월요일', '20261214', ['today', 'future', 'future', 'future', 'future']],
    ['금요일', '20261218', ['past', 'past', 'past', 'past', 'today']],
    ['토요일(주말은 강조도 흐림도 없음)', '20261219', ['plain', 'plain', 'plain', 'plain', 'plain']],
    ['일요일', '20261220', ['plain', 'plain', 'plain', 'plain', 'plain']],
    ['지난 주 날짜(이 주가 다음 주)', '20261209', ['plain', 'plain', 'plain', 'plain', 'plain']],
    ['날짜 모름', '', ['plain', 'plain', 'plain', 'plain', 'plain']],
  ];
  for (const [name, today, want] of cases) assert.deepEqual(days.map((d) => dayMark(d, week, today)), want, name);
  assert.equal(dayMark('20261214', '20261215', '20261214'), 'plain', '월요일이 아닌 주 시작');
});

test('timetableGrid: 요일 열과 교시 행으로 만들고 오늘을 표시한다', () => {
  const g = timetableGrid(WEEK, '20261216');
  assert.deepEqual(g.days, [
    { ymd: '20261214', label: '월', md: '12/14', mark: 'past', holiday: '' }, { ymd: '20261215', label: '화', md: '12/15', mark: 'past', holiday: '' }, { ymd: '20261216', label: '수', md: '12/16', mark: 'today', holiday: '' },
    { ymd: '20261217', label: '목', md: '12/17', mark: 'future', holiday: '' }, { ymd: '20261218', label: '금', md: '12/18', mark: 'future', holiday: '' },
  ]);
  assert.deepEqual(g.rows, [
    { period: 1, cells: ['가명국어', '가명영어', '가명과학', '', ''] },
    { period: 2, cells: ['가명수학', '', '', '', '가명체육'] },
    { period: 3, cells: ['', '', '가명미술', '', ''] },
  ]);
  // 다음 주(오늘이 그 주에 없음)와 주말은 강조 없음
  assert.deepEqual(timetableGrid(WEEK, '20261212').days.map((d) => d.mark), ['plain', 'plain', 'plain', 'plain', 'plain']);
  assert.deepEqual(timetableGrid(WEEK, '20261207').days.map((d) => d.mark), ['plain', 'plain', 'plain', 'plain', 'plain']);
  // ok가 아니면 null
  for (const t of [null, undefined, 'x', { status: 'empty', days: [] }, { status: 'error', days: [] }, { status: 'unsupported', days: [] }, { status: 'none', days: [] }, { status: 'ok', days: [] }]) assert.equal(timetableGrid(t, '20261216'), null, JSON.stringify(t));
  // 쉬는 날(빈 날)이 있어도 5열, 교시는 1부터 가장 늦은 교시까지
  const one = timetableGrid({ status: 'ok', days: [{ ymd: '20261217', periods: [{ period: 4, subject: '가' }] }] }, '20261217');
  assert.equal(one.days.length, 5);
  assert.deepEqual(one.rows.map((r) => r.period), [1, 2, 3, 4]);
  assert.equal(one.days[3].mark, 'today');
});

// ---------- 휴일 (2026-12-31 현장 사진: 1/1 열에 '신정'이 1~6교시마다 되풀이됨) ----------
const same = (text, n) => Array.from({ length: n }, (_, i) => ({ period: i + 1, subject: text }));
// [이름, 그날 교시, 기대 휴일 이름]
const HOLIDAY_TABLE = [
  ['신정이 6교시 모두', same('신정', 6), '신정'],
  ['설날 하나뿐', same('설날', 1), '설날'],
  ['대체공휴일', same('대체공휴일', 4), '대체공휴일'],
  ['개교기념일', same('개교기념일', 7), '개교기념일'],
  ['재량휴업일', same('재량휴업일', 6), '재량휴업일'],
  ['겨울방학', same('겨울방학', 6), '겨울방학'],
  ['부처님 오신 날(띄어쓰기)', same('부처님 오신 날', 6), '부처님 오신 날'],
  ['3·1절', same('3·1절', 6), '3·1절'],
  ['앞뒤 공백은 같은 글자로 본다', [{ period: 1, subject: '추석 ' }, { period: 2, subject: '추석' }], '추석'],
  ['교시마다 다르면 휴일 아님', [{ period: 1, subject: '신정' }, { period: 2, subject: '국어' }], ''],
  ['과목이 모두 같아도 휴일 낱말이 없으면 아님(현장체험학습)', same('현장체험학습', 6), ''],
  ['방학식은 학교에 오는 날', same('방학식', 4), ''],
  ['재량활동은 과목', same('재량활동', 2), ''],
  ['학생회 선거는 활동', same('학생회 선거', 2), ''],
  ['같은 과목 두 시간', same('국어', 2), ''],
  ['교시가 없으면 아님', [], ''],
  ['모양이 틀리면 아님', null, ''],
  ['과목이 글자가 아니면 아님', [{ period: 1, subject: 3 }], ''],
];
for (const [name, periods, want] of HOLIDAY_TABLE) test(`holidayName: ${name}`, () => assert.equal(holidayName(periods), want));

test('timetableGrid: 휴일 열은 칸을 비우고 이름을 days[].holiday에 한 번만 둔다', () => {
  const week = { status: 'ok', weekStartYmd: '20261228', days: [
    { ymd: '20261228', periods: [{ period: 1, subject: '가명국어' }, { period: 2, subject: '가명수학' }] },
    { ymd: '20261231', periods: same('가명과학', 1).concat([{ period: 7, subject: '가명체육' }]) },
    { ymd: '20270101', periods: same('신정', 6) },
  ] };
  const g = timetableGrid(week, '20261231');
  assert.deepEqual(g.days.map((d) => d.holiday), ['', '', '', '', '신정']);
  assert.equal(g.days[4].mark, 'future');
  assert.equal(g.rows.length, 7, '다른 날의 가장 늦은 교시까지');
  assert.ok(g.rows.every((r) => r.cells[4] === ''), '휴일 열의 칸은 모두 빈 글자');
  assert.deepEqual(g.rows[0].cells, ['가명국어', '', '', '가명과학', '']);
  // 한 주가 모두 휴일이어도 표는 만든다(열마다 휴일 이름)
  const all = timetableGrid({ status: 'ok', days: ['20261228', '20261229', '20261230', '20261231', '20270101'].map((ymd) => ({ ymd, periods: same('겨울방학', 6) })) }, '20261228');
  assert.deepEqual(all.days.map((d) => d.holiday), ['겨울방학', '겨울방학', '겨울방학', '겨울방학', '겨울방학']);
});

test('timetableGrid: 과목 글자에 태그가 와도 글자로만 (꺾쇠는 읽을 때 이미 지운다)', () => {
  const g = timetableGrid({ status: 'ok', days: [{ ymd: '20261214', periods: [{ period: 1, subject: '<img src=x onerror=1>' }] }] }, '20261214');
  assert.ok(!/[<>]/.test(g.rows[0].cells[0]));
});

test('timetableNote: 출처와 안내 문구는 항상 들어간다', () => {
  assert.equal(timetableNote({ updatedHm: '09:30' }), 'NEIS 시간표 · 갱신 09:30 · 실제와 다를 수 있음');
  assert.equal(timetableNote({ updatedHm: '<b>' }), 'NEIS 시간표 · 실제와 다를 수 있음');
});

// ---------- 진단 (이슈 #92) ----------
const SECRET_KEY = 'k'.repeat(10) + '0123456789abcdef'; // 시험용 값 (실제 키가 아니다)

test('infoOutcome: boardInfo 결과를 종류로 줄인다 (표)', () => {
  const okInfo = { ymd: '20261210', meals: { status: 'ok', items: [{ type: '중식', kcal: null, dishes: [{ name: '가명밥', allergens: [] }] }] }, events: { status: 'error', today: [], upcoming: [] } };
  const errInfo = { meals: { status: 'error', items: [] }, events: { status: 'empty', today: [], upcoming: [] } };
  const rows = [
    ['토큰 없음(앱 모드)', { noToken: true }, { kind: 'no_token' }],
    ['통신 실패', { failed: true }, { kind: 'network' }],
    ['응답 없음', { result: null }, { kind: 'server_error', code: 'unknown' }],
    ['글자 응답', { result: 'x' }, { kind: 'server_error', code: 'unknown' }],
    ['오류 응답', { result: { ok: false, error: 'bad_token' } }, { kind: 'server_error', code: 'bad_token' }],
    ['이상한 오류 문구는 unknown', { result: { ok: false, error: 'https://x?KEY=abc' } }, { kind: 'server_error', code: 'unknown' }],
    ['설정 없음', { result: { ok: true, configured: false } }, { kind: 'not_configured' }],
    ['표시할 줄이 있음', { result: { ok: true, configured: true, info: okInfo } }, { kind: 'shown' }],
    ['급식 자료 없음 안내도 표시 중', { result: { ok: true, configured: true, info: { meals: { status: 'empty', items: [] }, events: { status: 'error' } } } }, { kind: 'shown' }],
    ['받았으나 줄이 없음', { result: { ok: true, configured: true, info: errInfo } }, { kind: 'empty', meals: 'error', events: 'empty' }],
    ['info가 이상함', { result: { ok: true, configured: true, info: 'x' } }, { kind: 'empty', meals: '?', events: '?' }],
    ['입력 없음', undefined, { kind: 'server_error', code: 'unknown' }],
  ];
  for (const [name, input, want] of rows) assert.deepEqual(infoOutcome(input), want, name);
});

test('probeStatus: NEIS 요청 결과를 종류로 줄인다 (표)', () => {
  const meal = (code, withRow = false) => ({ mealServiceDietInfo: [{ head: [{ list_total_count: 1 }, { RESULT: { CODE: code, MESSAGE: '시험용' } }] }, ...(withRow ? [{ row: [{ DDISH_NM: '가명밥' }] }] : [])] });
  const top = (code) => ({ RESULT: { CODE: code, MESSAGE: '시험용' } });
  const rows = [
    ['정상', { thrown: null, http: 200, json: meal('INFO-000', true) }, { kind: 'ok', code: 'INFO-000' }],
    ['데이터 없음', { thrown: null, http: 200, json: top('INFO-200') }, { kind: 'empty', code: 'INFO-200' }],
    ['키 거부 ERROR-290', { thrown: null, http: 200, json: top('ERROR-290') }, { kind: 'bad_key', code: 'ERROR-290' }],
    ['키 사용 제한 INFO-300', { thrown: null, http: 200, json: top('INFO-300') }, { kind: 'bad_key', code: 'INFO-300' }],
    ['요청 한도 ERROR-337', { thrown: null, http: 200, json: top('ERROR-337') }, { kind: 'limit', code: 'ERROR-337' }],
    ['HTTP 429', { thrown: null, http: 429, json: undefined }, { kind: 'limit', code: null }],
    ['그 밖의 NEIS 오류', { thrown: null, http: 200, json: top('ERROR-500') }, { kind: 'error', code: 'ERROR-500' }],
    ['코드 모양이 아니면 숨김', { thrown: null, http: 200, json: top('남의 글 KEY=abc') }, { kind: 'error', code: null }],
    ['HTTP 500', { thrown: null, http: 500, json: undefined }, { kind: 'network', code: null }],
    ['JSON 아님', { thrown: null, http: 200, json: undefined }, { kind: 'network', code: null }],
    ['통신 예외', { thrown: 'DNS 실패 https://x?KEY=abc', http: null }, { kind: 'network', code: null }],
    ['권한 예외(영문)', { thrown: 'You do not have permission to call UrlFetchApp.fetch', http: null }, { kind: 'permission', code: null }],
    ['권한 예외(한글)', { thrown: 'UrlFetchApp.fetch을(를) 호출할 권한이 없습니다', http: null }, { kind: 'permission', code: null }],
    ['입력 이상', null, { kind: 'network', code: null }],
  ];
  for (const [name, raw, want] of rows) assert.deepEqual(probeStatus(raw, 'mealServiceDietInfo'), want, name);
});

const READY = { keySaved: true, keyShapeOk: true, officeSaved: true, officeShapeOk: true, schoolSaved: true, schoolShapeOk: true, cacheHit: false, cooling: false, lastGoodMeal: false, lastGoodSchedule: false };
const OK = { kind: 'ok', code: 'INFO-000' };

test('neisStatusText: 설정·요청 결과·캐시를 보인다 (표)', () => {
  const rows = [
    ['모두 정상', { ...READY, meal: OK, schedule: OK, cacheHit: true }, [/인증키: 저장됨 \(모양 맞음\)/, /교육청 코드: 저장됨 \(모양 맞음\)/, /급식 요청: 정상/, /학사일정 요청: 정상/, /캐시에 있음/, /서버 쪽은 정상/]],
    ['아무 설정 없음', { ...READY, keySaved: false, keyShapeOk: false, officeSaved: false, officeShapeOk: false, schoolSaved: false, schoolShapeOk: false, meal: null, schedule: null }, [/인증키: 없음 \(선택/, /교육청 코드: 없음/, /학교 코드: 없음/, /NEIS 요청: 하지 않음.*처음 설정/, /급식 요청: 요청하지 않음/]],
    ['키 없이 학교만, 등록됨 (2026-12-31 중계)', { ...READY, keySaved: false, keyShapeOk: false, meal: OK, schedule: OK, relay: 'ready' }, [/인증키: 없음 \(선택: 보통 필요 없습니다/, /급식 요청: 정상/, /주간 시간표: 개발자 공용 키로 가져옴/, /서버 쪽은 정상/]],
    ['키 없이 학교만, 등록 안 됨', { ...READY, keySaved: false, keyShapeOk: false, meal: OK, schedule: OK, relay: 'not_registered' }, [/주간 시간표: 나오지 않음 \(학교 등록이 필요합니다/]],
    ['키 없이 학교만, 목록 서비스 없음', { ...READY, keySaved: false, keyShapeOk: false, meal: OK, schedule: OK, relay: 'off' }, [/주간 시간표: 나오지 않음 \(목록 서비스 준비 전.*NEIS 인증키 넣기 \(선택, 보통 필요 없음\)/]],
    ['키 있음이면 학교 키로 (등록돼 있어도)', { ...READY, meal: OK, schedule: OK, relay: 'ready' }, [/주간 시간표: 학교 인증키로 가져옴/]],
    ['코드 모양이 틀림', { ...READY, officeShapeOk: false, meal: null, schedule: null }, [/교육청 코드: 저장됨 \(모양이 맞지 않음\)/, /NEIS 요청: 하지 않음/]],
    ['키 거부', { ...READY, meal: { kind: 'bad_key', code: 'ERROR-290' }, schedule: { kind: 'bad_key', code: 'ERROR-290' } }, [/급식 요청: 키 거부됨.*\[ERROR-290\]/, /학사일정 요청: 키 거부됨/]],
    ['한도와 통신', { ...READY, meal: { kind: 'limit', code: null }, schedule: { kind: 'network', code: null } }, [/급식 요청: 요청 한도 초과/, /학사일정 요청: 통신 오류/]],
    ['권한 없음', { ...READY, meal: { kind: 'permission', code: null }, schedule: { kind: 'permission', code: null } }, [/구글 외부 요청 권한 없음/]],
    ['데이터 없음', { ...READY, meal: { kind: 'empty', code: 'INFO-200' }, schedule: OK }, [/급식 요청: 데이터 없음.*\[INFO-200\]/]],
    ['쉬는 중과 마지막 성공값', { ...READY, meal: OK, schedule: OK, cooling: true, lastGoodMeal: true }, [/쉬는 중\(5분\): 예/, /마지막 성공값: 급식 있음, 학사일정 없음/]],
  ];
  for (const [name, s, wants] of rows) {
    const text = neisStatusText(s);
    for (const re of wants) assert.match(text, re, name);
  }
  assert.ok(!/서버 쪽은 정상/.test(neisStatusText({ ...READY, meal: OK, schedule: { kind: 'network', code: null } })), '하나라도 실패하면 정상이라 하지 않는다');
});

test('neisStatusText: 키 값·주소 모양이 어떤 입력에서도 나오지 않는다', () => {
  const url = `https://open.neis.go.kr/hub/x?KEY=${SECRET_KEY}`;
  const probe = probeStatus({ thrown: `실패 ${url}`, http: null }, 'x');
  const text = neisStatusText({ ...READY, key: SECRET_KEY, office: 'X99', school: '7654321', meal: probe, schedule: probe });
  assert.ok(!text.includes(SECRET_KEY) && !text.includes('KEY=') && !/https?:/.test(text) && !text.includes('X99') && !text.includes('7654321'));
});

// ---------- 인증키 없이 (이슈 #187, docs/design-admin-setup.md 2-4) ----------
test('키 없는 요청 주소: KEY 인자를 빼고 나머지는 같다', () => {
  const NOKEY = { key: null, office: 'X99', school: '1234567' };
  assert.equal(hasNeisKey(NOKEY), false);
  assert.equal(hasNeisKey(CFG), true);
  for (const url of [buildMealUrl(NOKEY, '20261210'), buildScheduleUrl(NOKEY, '20261210', '20261220'), buildSchoolKindUrl(NOKEY), buildSchoolSearchUrl(null, '가나다'), buildSchoolByCodeUrl(null, '1234567')]) {
    const q = new URL(url).searchParams;
    assert.equal(q.has('KEY'), false, url);
    assert.ok(!url.includes('KEY='), url);
  }
  assert.equal(new URL(buildMealUrl(NOKEY, '20261210')).searchParams.get('MLSV_YMD'), '20261210', '급식은 하루 단위 그대로');
  assert.equal(new URL(buildSchoolByCodeUrl(FAKE_KEY, '1234567')).searchParams.get('KEY'), FAKE_KEY, '키가 있으면 넣는다');
  assert.equal(new URL(buildSchoolByCodeUrl(null, '1234567')).searchParams.get('SD_SCHUL_CODE'), '1234567');
  assert.equal(new URL(buildSchoolByCodeUrl(null, '1234567')).searchParams.has('ATPT_OFCDC_SC_CODE'), false, '교육청 코드를 몰라도 된다');
  for (const bad of ['123', '', null, '1234567&x=1']) assert.equal(buildSchoolByCodeUrl(null, bad), null, String(bad));
  assert.equal(KEYLESS_MAX_ROWS, 5);
});

test('키 없는 학교 찾기: 전체 개수가 받은 후보보다 많으면 잘린 것이다 (표)', () => {
  const five = Array.from({ length: 5 }, (_, i) => srow({ SD_SCHUL_CODE: String(7000100 + i) }));
  const rows = [
    ['5곳 중 5곳', parseSchoolResponse(schools(five, 5)), false],
    ['8곳 중 5곳', parseSchoolResponse(schools(five, 8)), true],
    ['1곳', parseSchoolResponse(schools([srow()], 1)), false],
    ['너무 많음(11곳)은 잘림이 아니라 too_many', parseSchoolResponse(schools(five, 11)), false],
    ['없음', parseSchoolResponse({ RESULT: { CODE: 'INFO-200' } }), false],
    ['오류', parseSchoolResponse(null), false],
    ['값 없음', null, false],
  ];
  for (const [name, found, want] of rows) assert.equal(keylessSearchTruncated(found), want, name);
});

// 키 없는 NEIS 학사일정 흉내: 범위 안의 행을 날짜순으로 앞에서 KEYLESS_MAX_ROWS개만 주고, 전체 개수는 맞게 준다
const evRow = (ymd, title) => ({ AA_YMD: ymd, EVENT_NM: title });
function keylessNeis(all) {
  const calls = [];
  const fetchRange = (from, to) => {
    calls.push([from, to]);
    const inRange = all.filter((r) => r.AA_YMD >= from && r.AA_YMD <= to).sort((a, b) => (a.AA_YMD < b.AA_YMD ? -1 : a.AA_YMD > b.AA_YMD ? 1 : 0));
    if (inRange.length === 0) return parseScheduleChunk({ RESULT: { CODE: 'INFO-200', MESSAGE: '없음' } });
    return parseScheduleChunk({ SchoolSchedule: [{ head: [{ list_total_count: inRange.length }, { RESULT: { CODE: 'INFO-000' } }] }, { row: inRange.slice(0, KEYLESS_MAX_ROWS) }] });
  };
  return { calls, fetchRange };
}
const T0 = '20261210';
const T30 = '20270109';
const titles = (r) => r.events.map((e) => `${e.ymd.slice(4)} ${e.title}`);

test('학사일정 조각 읽기: 받은 행 수·전체 개수·마지막 날짜', () => {
  const c = parseScheduleChunk({ SchoolSchedule: [{ head: [{ list_total_count: 12 }, { RESULT: { CODE: 'INFO-000' } }] }, { row: [evRow('20261212', '가'), evRow('20261211', '나'), evRow('20261211', '나'), evRow('x', '다'), evRow('20261213', '')] }] });
  assert.equal(c.status, 'ok');
  assert.equal(c.rawCount, 5);
  assert.equal(c.total, 12);
  assert.equal(c.lastYmd, '20261213', '제목이 빈 행도 날짜는 센다');
  assert.deepEqual(c.events, [{ ymd: '20261211', title: '나' }, { ymd: '20261212', title: '가' }], '중복은 빼고 날짜순');
  assert.deepEqual(parseScheduleChunk(null), { status: 'error', events: [], rawCount: 0, total: 0, lastYmd: null });
  assert.equal(parseScheduleChunk({ RESULT: { CODE: 'INFO-200' } }).status, 'empty');
});

test('키 없는 학사일정: 좁혀 가며 받기 (표)', () => {
  const rows = [
    {
      name: '5행 이하면 한 번에 끝',
      all: [evRow(T0, '오늘 행사'), evRow('20261222', '방학식')],
      calls: 1,
      want: ['1210 오늘 행사', '1222 방학식'],
    },
    {
      name: '일정 없음은 empty, 한 번만 부른다',
      all: [],
      calls: 1,
      want: [],
      status: 'empty',
    },
    {
      name: '잘렸지만 앞쪽에서 오늘 + 다가오는 5개가 채워지면 멈춘다 (마지막 날 것은 버림)',
      all: [evRow(T0, '오늘'), evRow('20261211', 'a'), evRow('20261212', 'b'), evRow('20261213', 'c'), evRow('20261214', 'd'), evRow('20261215', 'e'), evRow('20261216', 'f'), evRow('20261217', 'g'), evRow('20261218', 'h'), evRow('20261219', 'i')],
      calls: 2,
      want: ['1210 오늘', '1211 a', '1212 b', '1213 c', '1214 d', '1215 e', '1216 f', '1217 g'],
    },
    {
      name: '오늘에 행이 많으면 마지막 날짜부터 다시 부른다',
      all: [evRow(T0, '가'), evRow(T0, '나'), evRow(T0, '다'), evRow('20261211', '라'), evRow('20261211', '마'), evRow('20261211', '바'), evRow('20261220', '사'), evRow('20261225', '아')],
      calls: 2,
      want: ['1210 가', '1210 나', '1210 다', '1211 라', '1211 마', '1211 바', '1220 사', '1225 아'],
    },
    {
      name: '한 날짜만으로 5행을 넘으면 받은 만큼 담고 다음 날로 (같은 요청을 되풀이하지 않는다)',
      all: [...['가', '나', '다', '라', '마', '바', '사'].map((t) => evRow(T0, t)), evRow('20261218', '자')],
      calls: 2,
      want: ['1210 가', '1210 나', '1210 다', '1210 라', '1210 마', '1218 자'],
    },
    {
      name: '날마다 행이 2개여도 오늘 + 다가오는 5개가 차면 멈춘다',
      all: Array.from({ length: 31 }, (_, i) => [evRow(addDaysYmd(T0, i), '휴업' + i), evRow(addDaysYmd(T0, i), '행사' + i)]).flat(),
      calls: 2,
      wantFirst: ['1210 휴업0', '1210 행사0', '1211 휴업1', '1211 행사1'],
    },
    {
      name: '날마다 같은 행이 6개(중복)라 한 요청에 하루씩이어도 요청은 최대 4번',
      all: Array.from({ length: 31 }, (_, i) => Array.from({ length: 6 }, () => evRow(addDaysYmd(T0, i), `행사${i}`))).flat(),
      calls: KEYLESS_SCHEDULE_MAX_REQUESTS,
      want: ['1210 행사0', '1211 행사1', '1212 행사2', '1213 행사3'],
    },
  ];
  for (const r of rows) {
    const neis = keylessNeis(r.all);
    const out = collectKeylessSchedule(neis.fetchRange, T0, T30);
    assert.equal(neis.calls.length, r.calls, r.name + ': 요청 수');
    assert.equal(out.requests, r.calls, r.name);
    assert.equal(out.status, r.status ?? 'ok', r.name);
    if (r.want) assert.deepEqual(titles(out), r.want, r.name);
    if (r.wantFirst) assert.deepEqual(titles(out).slice(0, r.wantFirst.length), r.wantFirst, r.name);
    assert.equal(neis.calls[0][0], T0, r.name + ': 첫 요청은 오늘부터');
    for (const [from, to] of neis.calls) assert.ok(from <= to && to === T30, r.name);
    // 같은 범위를 두 번 부르지 않는다
    assert.equal(new Set(neis.calls.map((c) => c.join())).size, neis.calls.length, r.name + ': 같은 요청 반복 없음');
  }
});

test('키 없는 학사일정: 요청 상한(maxRequests)을 넘기지 않는다', () => {
  const all = Array.from({ length: 31 }, (_, i) => Array.from({ length: 6 }, () => evRow(addDaysYmd(T0, i), `행사${i}`))).flat();
  const neis = keylessNeis(all);
  const out = collectKeylessSchedule(neis.fetchRange, T0, T30, 2);
  assert.equal(neis.calls.length, 2);
  assert.deepEqual(titles(out), ['1210 행사0', '1211 행사1']);
});

test('키 없는 학사일정: 받은 것은 키 있는 한 번 요청과 같은 오늘·다가오는 일정이 된다', () => {
  const all = [evRow(T0, '가'), evRow(T0, '나'), evRow(T0, '다'), evRow('20261211', '라'), evRow('20261211', '마'), evRow('20261211', '바'), evRow('20261220', '사'), evRow('20261225', '아')];
  const out = collectKeylessSchedule(keylessNeis(all).fetchRange, T0, T30);
  const full = parseScheduleResponse({ SchoolSchedule: [{ head: [{ list_total_count: all.length }, { RESULT: { CODE: 'INFO-000' } }] }, { row: all }] });
  assert.deepEqual(summarizeEvents(out.events, T0), summarizeEvents(full.events, T0));
  assert.equal(summarizeEvents(out.events, T0).upcoming.length, MAX_UPCOMING);
});

test('키 없는 학사일정: 실패 처리 (첫 요청 실패는 error, 나중 실패는 완전한 날까지)', () => {
  const failFirst = collectKeylessSchedule(() => parseScheduleChunk(null), T0, T30);
  assert.deepEqual(failFirst, { status: 'error', events: [], requests: 1 });
  const throws = collectKeylessSchedule(() => { throw new Error('통신'); }, T0, T30);
  assert.equal(throws.status, 'error');
  const all = [evRow(T0, '가'), evRow(T0, '나'), evRow(T0, '다'), evRow('20261211', '라'), evRow('20261212', '마'), evRow('20261212', '바'), evRow('20261213', '사')];
  const neis = keylessNeis(all);
  let n = 0;
  const later = collectKeylessSchedule((f, t) => (++n === 1 ? neis.fetchRange(f, t) : parseScheduleChunk(null)), T0, T30);
  assert.equal(later.status, 'ok');
  assert.deepEqual(titles(later), ['1210 가', '1210 나', '1210 다', '1211 라'], '잘린 마지막 날(12일)은 쓰지 않는다');
  assert.deepEqual(collectKeylessSchedule(() => { throw new Error('부르면 안 됨'); }, '20261211', '20261210'), { status: 'error', events: [], requests: 0 }, '범위가 거꾸로면 부르지 않는다');
});

test('시간표 상태 no_key: 보드에 그대로 가고 날짜 칸은 비운다 (이전 화면은 none으로 읽어 숨긴다)', () => {
  assert.deepEqual(buildTimetable({ status: 'no_key', days: [{ ymd: T0, periods: [{ period: 1, subject: 'x' }] }] }), { status: 'no_key', days: [] });
  assert.deepEqual(timetableState({ timetable: { status: 'no_key' } }), { status: 'no_key', code: null, source: null });
});

// ---------- 시간표 가져온 곳 (2026-12-31 결정: 학교 키 / 개발자 공용 키 중계) ----------
test('buildTimetable: source는 school·operator만, ok·empty일 때만 싣는다 (표)', () => {
  const ok = { status: 'ok', days: [{ ymd: '20261207', periods: [{ period: 1, subject: '가명국어' }] }], weekStartYmd: '20261207' };
  for (const [t, want] of [
    [{ ...ok, source: 'school' }, 'school'],
    [{ ...ok, source: 'operator' }, 'operator'],
    [{ ...ok, source: 'board' }, undefined],
    [{ ...ok }, undefined],
    [{ status: 'empty', days: [], source: 'operator' }, 'operator'],
    [{ status: 'error', code: 'ERROR-336', source: 'operator' }, undefined],
    [{ status: 'no_key', source: 'operator' }, undefined],
  ]) assert.equal(buildTimetable(t).source, want, JSON.stringify(t));
});

test('collectWeekTimetable: 쪽을 넘겨 모으고, 첫 쪽 결과 종류·코드를 그대로, 중간 쪽 실패는 통째로 error', () => {
  const cfg = { key: null, office: 'X99', school: '7654321' };
  const W = '20261207';
  const page = (n, count, total) => ({ hisTimetable: [{ head: [{ list_total_count: total }, { RESULT: { CODE: 'INFO-000' } }] }, { row: Array.from({ length: count }, (_, i) => ({ ALL_TI_YMD: '20261208', PERIO: '1', ITRT_CNTNT: `가명${n}-${i}` })) }] });
  const urls = [];
  const run = (respond) => collectWeekTimetable((url, parse) => { urls.push(url); return parse(respond(new URL(url).searchParams.get('pIndex'))); }, cfg, '고등학교', W, 2, 3);
  const two = run((p) => (p === '1' ? page(1, 200, 205) : page(2, 5, 205)));
  assert.equal(two.status, 'ok');
  assert.equal(urls.length, 2);
  assert.ok(urls.every((u) => !new URL(u).searchParams.has('KEY')), '키가 없으면 주소에도 없다');
  assert.deepEqual(run(() => ({ RESULT: { CODE: 'INFO-200' } })), { status: 'empty', code: undefined });
  assert.deepEqual(run(() => ({ RESULT: { CODE: 'ERROR-336' } })), { status: 'error', code: 'ERROR-336' });
  assert.deepEqual(run((p) => (p === '1' ? page(1, 200, 205) : null)), { status: 'error' });
  assert.deepEqual(collectWeekTimetable(() => { throw new Error('부르면 안 됨'); }, cfg, '대학교', W, 2, 3), { status: 'error' }, '지원 밖 학교급은 부르지 않는다');
});

test('timetableSourceLine: 학교 키 > 중계(등록됨) > 등록 필요 > 목록 서비스 없음', () => {
  assert.match(timetableSourceLine(true, 'off'), /학교 인증키로 가져옴/);
  assert.match(timetableSourceLine(false, 'ready'), /개발자 공용 키로 가져옴/);
  assert.match(timetableSourceLine(false, 'not_registered'), /학교 등록이 필요합니다/);
  assert.match(timetableSourceLine(false, 'off'), new RegExp(NEIS_KEY_MENU.replace(/[()]/g, '\\$&')));
});
