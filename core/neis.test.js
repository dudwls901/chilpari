import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isOfficeCode, isSchoolCode, isNeisKey, ymdKst, addDaysYmd, daysBetween, buildMealUrl, buildScheduleUrl, parseDish,
  parseMealResponse, parseScheduleResponse, summarizeEvents, usablePart, buildInfo, formatDday, mealText, infoLines,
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
  assert.deepEqual(summarizeEvents(ev, '20261210'), { today: ['오늘 A', '오늘 B'], upcoming: [{ title: '2일 뒤', dday: 2 }, { title: '5일 뒤', dday: 5 }, { title: '10일 뒤', dday: 10 }] });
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
  assert.deepEqual(Object.keys(info).sort(), ['events', 'meals', 'ymd']);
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
