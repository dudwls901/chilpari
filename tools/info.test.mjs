// server/Info.js(boardInfo, NEIS 설정 메뉴)를 가짜 Apps Script 환경으로 시험한다. 네트워크를 쓰지 않는다: NEIS 응답은 시험이 만든 가짜다.
// 진짜 NEIS와 진짜 키로 도는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { plain, setup } from './fake-apps-script.mjs';

const TOKEN = 'a1'.repeat(32);
const HASH = createHash('sha256').update(TOKEN).digest('hex');
const KEY = 'k'.repeat(10) + '0123456789abcdef'; // 시험용 값 (실제 키가 아니다)
const OFFICE = 'X99';
const SCHOOL = '7654321';
const NOW = '2026-12-10T01:00:00.000Z'; // 한국 시간 12월 10일 10시
const TODAY = '20261210';

const head = (code) => ({ head: [{ list_total_count: 1 }, { RESULT: { CODE: code, MESSAGE: '시험용' } }] });
const MEAL_OK = { mealServiceDietInfo: [head('INFO-000'), { row: [{ MMEAL_SC_NM: '중식', DDISH_NM: '가명밥<br/>시험국 (5.6)', CAL_INFO: '600.0 Kcal' }] }] };
const SCHED_OK = { SchoolSchedule: [head('INFO-000'), { row: [{ AA_YMD: TODAY, EVENT_NM: '가명 행사' }, { AA_YMD: '20261222', EVENT_NM: '가명 방학식' }] }] };
const NO_DATA = { RESULT: { CODE: 'INFO-200', MESSAGE: '없음' } };
const SROW = (o = {}) => ({ ATPT_OFCDC_SC_CODE: OFFICE, ATPT_OFCDC_SC_NM: '가상교육청', SD_SCHUL_CODE: SCHOOL, SCHUL_NM: '가나다초등학교', SCHUL_KND_SC_NM: '초등학교', ORG_RDNMA: '가상시 나구 다로 12', ...o });
const SCHOOLS = (rows, total = rows.length) => ({ schoolInfo: [{ head: [{ list_total_count: total }, { RESULT: { CODE: 'INFO-000', MESSAGE: '시험용' } }] }, { row: rows }] });
const TT_ROWS = (kind, rows) => ({ [kind]: [head('INFO-000'), { row: rows }] });
const TT_ROW = (period, subject, extra = {}) => ({ ALL_TI_YMD: TODAY, GRADE: '2', CLASS_NM: '3', PERIO: String(period), ITRT_CNTNT: subject, ...extra });
const TT_OK = TT_ROWS('elsTimetable', [TT_ROW(1, '가명국어'), TT_ROW(2, '가명수학')]);
const WEEK0 = '20261207'; // NOW(2026-12-10 목)가 든 주의 월요일
const WEEK1 = '20261214';
// 요청한 주의 월요일에 1·2교시가 있는 가짜 응답 (어느 주를 요청하든 ok)
const TT_FOR_WEEK = (url) => TT_ROWS('elsTimetable', ['1', '2'].map((p) => TT_ROW(p, '가명' + p, { ALL_TI_YMD: new URL(url).searchParams.get('TI_FROM_YMD') })));
const KEY_ERR = { RESULT: { CODE: 'ERROR-290', MESSAGE: '인증키가 유효하지 않습니다.' } };
// 목록 서비스의 시간표 중계 흉내 (2026-12-31 결정): 받은 주의 월요일에 1·2교시
const relayBody = (options) => JSON.parse(options.payload);
const RELAY_OK = (url, options) => {
  const b = relayBody(options);
  return { ok: true, status: 'ok', weekStartYmd: b.week, days: [{ ymd: b.week, periods: [{ period: 1, subject: '가명중계1' }, { period: 2, subject: '가명중계2' }] }] };
};

// responses: { meal, schedule } 각각 객체, { code, body }, 또는 'throw'
function env({ configured = true, responses = {}, now = NOW, ...opts } = {}) {
  const r = { meal: MEAL_OK, schedule: SCHED_OK, school: SCHOOLS([SROW()]), timetable: TT_OK, relay: RELAY_OK, year: NO_DATA, ...responses };
  const props = { BOARD_TOKEN_HASH: HASH, ...(configured ? { NEIS_API_KEY: KEY, NEIS_OFFICE_CODE: OFFICE, NEIS_SCHOOL_CODE: SCHOOL } : {}), ...(opts.props ?? {}) };
  const t = setup({
    ...opts,
    props,
    fetchHandler: (url, options) => {
      // 연간 학사일정(D-day 방울, 끝 날짜가 오늘 + 200일)은 따로 센다: 아래 시험들의 NEIS 요청 수는 급식·일정·시간표만 본다
      if (isYearUrl(url)) {
        t.fetched.pop();
        t.fetchOptions.pop();
        t.yearFetched.push(url);
        const y = typeof t.responses.year === 'function' ? t.responses.year(url) : t.responses.year;
        if (y === 'throw') throw new Error('실패 ' + url);
        return y && y.code !== undefined ? y : { code: 200, body: y };
      }
      const which = url.startsWith('https://script.google.com/') ? 'relay' : url.includes('mealServiceDietInfo') ? 'meal' : url.includes('schoolInfo') ? 'school' : url.includes('Timetable') ? 'timetable' : 'schedule';
      const raw = t.responses[which];
      const x = typeof raw === 'function' ? raw(url, options) : raw;
      if (x === 'throw') throw new Error('실패 ' + url); // 진짜 예외는 요청 주소(키 포함)를 담을 수 있다
      return x && x.code !== undefined ? x : { code: 200, body: x };
    },
  });
  t.responses = r;
  t.yearFetched = [];
  t.clock = { now };
  return t;
}
const isYearUrl = (url) => url.includes('SchoolSchedule') && (new URL(url).searchParams.get('AA_TO_YMD') || '') >= '20270301';
function open(opts) {
  const t = env(opts);
  t.sandbox.__clock = t.clock;
  t.run('nowIso_ = () => __clock.now');
  t.info = (token = TOKEN, ...rest) => plain(t.run('(...a) => boardInfo(...a)')(token, ...rest));
  return t;
}
const mealFetches = (t) => t.fetched.filter((u) => u.includes('mealServiceDietInfo')).length;

test('설정이 없으면 configured: false이고 NEIS를 부르지 않는다', () => {
  const t = open({ configured: false });
  assert.deepEqual(t.info(), { ok: true, configured: false, apiVersion: 1 });
  assert.equal(t.fetched.length, 0);
});

test('토큰이 틀리면 bad_token이고 NEIS를 부르지 않는다', () => {
  const t = open();
  for (const bad of ['', null, 5, 'x'.repeat(64)]) assert.deepEqual(t.info(bad), { ok: false, error: 'bad_token' });
  assert.equal(t.fetched.length, 0);
});

test('정상: 오늘 급식과 일정을 주고, 두 번째부터는 캐시라 NEIS를 다시 부르지 않는다', () => {
  const t = open();
  const first = t.info();
  assert.equal(first.ok, true);
  assert.equal(first.configured, true);
  assert.equal(first.info.ymd, TODAY);
  assert.equal(first.info.meals.status, 'ok');
  assert.equal(first.info.meals.items[0].kcal, 600);
  assert.deepEqual(first.info.events, { status: 'ok', today: ['가명 행사'], upcoming: [{ title: '가명 방학식', dday: 12 }] });
  assert.equal(t.fetched.length, 2, '급식 1번 + 일정 1번');
  for (let i = 0; i < 23; i++) assert.deepEqual(t.info(), first);
  assert.equal(t.fetched.length, 2, '보드가 23대여도 NEIS는 더 부르지 않는다');
});

test('요청 주소: 학교 코드와 오늘 날짜, 일정은 30일 범위', () => {
  const t = open();
  t.info();
  const meal = new URL(t.fetched.find((u) => u.includes('mealServiceDietInfo')));
  assert.equal(meal.searchParams.get('MLSV_YMD'), TODAY);
  assert.equal(meal.searchParams.get('ATPT_OFCDC_SC_CODE'), OFFICE);
  assert.equal(meal.searchParams.get('SD_SCHUL_CODE'), SCHOOL);
  const sch = new URL(t.fetched.find((u) => u.includes('SchoolSchedule')));
  assert.equal(sch.searchParams.get('AA_FROM_YMD'), TODAY);
  assert.equal(sch.searchParams.get('AA_TO_YMD'), '20270109');
});

test('날짜가 바뀌면 캐시를 쓰지 않고 새로 가져온다', () => {
  const t = open();
  t.info();
  t.clock.now = '2026-12-10T15:30:00.000Z'; // 한국 시간 다음 날 0시 30분
  const next = t.info();
  assert.equal(next.info.ymd, '20261211');
  assert.equal(t.fetched.length, 4);
});

test('데이터 없음(급식 없는 날)은 오류가 아니라 empty이고 캐시도 한다', () => {
  const t = open({ responses: { meal: NO_DATA } });
  const res = t.info();
  assert.deepEqual(res.info.meals, { status: 'empty', items: [] });
  assert.equal(res.info.events.status, 'ok');
  t.info();
  assert.equal(mealFetches(t), 1);
});

test('NEIS 오류: 보드에는 ok로 오고 그 부분만 error, 5분 동안은 다시 부르지 않는다', () => {
  const t = open({ responses: { meal: KEY_ERR, schedule: 'throw' } });
  const res = t.info();
  assert.equal(res.ok, true);
  assert.deepEqual(res.info.meals, { status: 'error', items: [] });
  assert.equal(res.info.events.status, 'error');
  assert.equal(t.fetched.length, 2);
  t.info(); t.info();
  assert.equal(t.fetched.length, 2, '실패 표시가 있는 동안은 NEIS를 부르지 않는다');
  assert.ok(!JSON.stringify(res).includes('290') && !JSON.stringify(res).includes('유효'), '오류 문구를 보드에 내보내지 않는다');
});

test('HTTP 오류·깨진 본문도 error로 흡수한다', () => {
  for (const bad of [{ code: 500, body: 'x' }, { code: 200, body: '<html>점검중</html>' }, { code: 429, body: {} }]) {
    const t = open({ responses: { meal: bad, schedule: bad } });
    const res = t.info();
    assert.equal(res.ok, true);
    assert.equal(res.info.meals.status, 'error');
    assert.equal(res.info.events.status, 'error');
  }
});

test('일부만 실패하면 성공한 부분은 주되 캐시에 넣지 않고, 실패한 부분은 마지막 성공값으로 채운다', () => {
  const t = open();
  t.info(); // 모두 성공: 마지막 성공값이 저장된다
  assert.ok(t.props.NEIS_LAST_GOOD);
  // 캐시를 비우고(6시간 뒤) 급식만 실패
  for (const k of Object.keys(t.cache)) delete t.cache[k];
  t.responses.meal = 'throw';
  const res = t.info();
  assert.equal(res.info.meals.status, 'ok', '같은 날 마지막 성공값');
  assert.equal(res.info.events.status, 'ok');
  assert.ok(t.cache.NEIS_FAIL, '실패 표시');
  assert.equal(t.cache.NEIS_INFO, undefined, '일부 실패 결과는 6시간 캐시에 넣지 않는다');
});

test('다음 날에는 급식 마지막 성공값을 쓰지 않는다 (어제 급식을 오늘 것처럼 보이지 않게). 일정은 며칠까지 쓴다', () => {
  const t = open();
  t.info();
  for (const k of Object.keys(t.cache)) delete t.cache[k];
  t.responses.meal = 'throw';
  t.responses.schedule = 'throw';
  t.clock.now = '2026-12-11T01:00:00.000Z';
  const res = t.info();
  assert.equal(res.info.meals.status, 'error');
  assert.equal(res.info.events.status, 'ok');
  assert.deepEqual(res.info.events.today, [], '날짜를 다시 계산한다');
  assert.deepEqual(res.info.events.upcoming, [{ title: '가명 방학식', dday: 11 }]);
  t.clock.now = '2026-12-15T01:00:00.000Z';
  for (const k of Object.keys(t.cache)) delete t.cache[k];
  assert.equal(t.info().info.events.status, 'error', '3일이 지난 값은 쓰지 않는다');
});

test('실패 표시가 풀린 뒤(5분 뒤) 다시 가져온다', () => {
  const t = open({ responses: { meal: 'throw' } });
  t.info();
  delete t.cache.NEIS_FAIL; // 캐시 만료를 흉내
  t.responses.meal = MEAL_OK;
  const res = t.info();
  assert.equal(res.info.meals.status, 'ok');
  assert.ok(t.cache.NEIS_INFO, '모두 성공하면 캐시한다');
});

test('캐시 서비스가 고장이어도 급식은 나온다 (매번 가져올 뿐)', () => {
  const t = open({ cacheFails: true });
  assert.equal(t.info().info.meals.status, 'ok');
});

test('잠금을 얻지 못하면 NEIS를 부르지 않고 마지막 성공값(없으면 error)만 준다', () => {
  const t = open({ lockTimeout: true });
  const res = t.info();
  assert.equal(res.ok, true);
  assert.equal(res.info.meals.status, 'error');
  assert.equal(t.fetched.length, 0);
});

test('키와 학교 코드는 보드 응답·로그·마지막 성공값·캐시 어디에도 남지 않는다', () => {
  const t = open({ responses: { meal: 'throw', schedule: KEY_ERR } });
  const outputs = [JSON.stringify(t.info()), JSON.stringify(t.events)];
  t.responses.meal = MEAL_OK; t.responses.schedule = SCHED_OK;
  delete t.cache.NEIS_FAIL;
  outputs.push(JSON.stringify(t.info()), JSON.stringify(t.events), JSON.stringify(t.cache), t.props.NEIS_LAST_GOOD);
  for (const o of outputs) for (const secret of [KEY, SCHOOL]) assert.ok(!o.includes(secret), `${secret.slice(0, 4)}...`);
});

test('보드 응답에 학생 정보 자리가 없다 (키는 info, meals, events, timetable뿐, 그리고 버전 확인용 apiVersion)', () => {
  const res = open().info();
  assert.deepEqual(Object.keys(res).sort(), ['apiVersion', 'configured', 'info', 'ok', 'yearEvents']);
  assert.deepEqual(res.yearEvents, [], '연간 학사일정은 행사 이름과 날짜뿐 (여기서는 비어 있다)');
  assert.deepEqual(Object.keys(res.info).sort(), ['events', 'meals', 'timetable', 'ymd']);
});

test('boardInfo는 시트(학생·호출)를 건드리지 않는다', () => {
  const t = open();
  t.ss.getSheetByName = () => { throw new Error('시트를 읽으면 안 된다'); };
  assert.equal(t.info().ok, true);
});

// ---- 시간표 (이슈 #93) ----
const ttFetches = (t) => t.fetched.filter((u) => u.includes('Timetable')).length;
const ttOf = (res) => res.info.timetable;
const KIND_PROPS = (kind) => ({ props: { NEIS_SCHOOL_KIND: kind } });
const SCHOOL_KIND_BODY = (kind) => SCHOOLS([SROW({ SCHUL_KND_SC_NM: kind })]);

test('시간표: 학년·반을 주면 학교급에 맞는 주소로 이번 주(월~금)를 한 번에 가져와 보드에 준다 (정상)', () => {
  const t = open(KIND_PROPS('초등학교'));
  const res = t.info(TOKEN, 2, 3);
  assert.deepEqual(ttOf(res), { status: 'ok', weekStartYmd: WEEK0, weekOffset: 0, source: 'school', updatedYmd: TODAY, updatedHm: '10:00', days: [
    { ymd: '20261207', periods: [] }, { ymd: '20261208', periods: [] }, { ymd: '20261209', periods: [] },
    { ymd: TODAY, periods: [{ period: 1, subject: '가명국어' }, { period: 2, subject: '가명수학' }] }, { ymd: '20261211', periods: [] },
  ] });
  assert.equal(t.fetched.filter((u) => u.includes('Timetable')).length, 1, '주 전체를 한 번에');
  const url = new URL(t.fetched.find((u) => u.includes('Timetable')));
  assert.equal(url.pathname, '/hub/elsTimetable');
  assert.equal(url.searchParams.get('GRADE'), '2');
  assert.equal(url.searchParams.get('CLASS_NM'), '3');
  assert.equal(url.searchParams.get('TI_FROM_YMD'), WEEK0);
  assert.equal(url.searchParams.get('TI_TO_YMD'), '20261211');
  assert.equal(url.searchParams.get('ALL_TI_YMD'), null);
  assert.ok(Number(url.searchParams.get('pSize')) >= 100);
  assert.equal(url.searchParams.get('SD_SCHUL_CODE'), SCHOOL);
});

test('시간표: 학교급마다 주소가 다르다 (표)', () => {
  for (const [kind, endpoint] of [['초등학교', 'elsTimetable'], ['중학교', 'misTimetable'], ['고등학교', 'hisTimetable'], ['특수학교', 'spsTimetable']]) {
    const t = open({ ...KIND_PROPS(kind), responses: { timetable: TT_ROWS(endpoint, [TT_ROW(1, '가명국어')]) } });
    assert.equal(ttOf(t.info(TOKEN, 1, 1)).status, 'ok', kind);
    assert.ok(new URL(t.fetched.find((u) => u.includes('Timetable'))).pathname.endsWith('/' + endpoint), kind);
  }
});

test('시간표: 학급·주마다 따로 6시간 캐시하고, 같은 학급·주는 보드가 몇 대여도 NEIS를 다시 부르지 않는다', () => {
  const t = open(KIND_PROPS('초등학교'));
  const first = t.info(TOKEN, 2, 3);
  for (let i = 0; i < 23; i++) assert.deepEqual(t.info(TOKEN, 2, 3), first);
  assert.equal(ttFetches(t), 1);
  t.info(TOKEN, 2, 4);
  t.info(TOKEN, 3, 3);
  assert.equal(ttFetches(t), 3, '다른 학급은 따로 가져온다');
  t.info(TOKEN, 2, 4);
  assert.equal(ttFetches(t), 3);
  t.info(TOKEN, 2, 3, 1);
  assert.equal(ttFetches(t), 4, '같은 학급의 다음 주는 따로 가져온다');
  t.info(TOKEN, 2, 3, 1); t.info(TOKEN, 2, 3, 0);
  assert.equal(ttFetches(t), 4);
  assert.equal(mealFetches(t), 1, '급식은 학급·주와 상관없이 한 번');
});

test('시간표: 같은 주 안에서 날짜가 바뀌어도 다시 가져오지 않고, 다음 주 월요일이 되면 새 주를 가져온다', () => {
  const t = open({ ...KIND_PROPS('초등학교'), responses: { timetable: TT_FOR_WEEK } });
  t.info(TOKEN, 2, 3);
  t.clock.now = '2026-12-10T15:30:00.000Z'; // 다음 날(금) 0시 30분
  const next = t.info(TOKEN, 2, 3);
  assert.equal(ttFetches(t), 1, '같은 주');
  assert.equal(ttOf(next).weekStartYmd, WEEK0);
  assert.equal(next.info.ymd, '20261211', '오늘 날짜는 서버 기준으로 새로 온다');
  for (const k of Object.keys(t.cache)) delete t.cache[k]; // 캐시 만료를 흉내
  t.clock.now = '2026-12-13T15:30:00.000Z'; // 월요일 0시 30분(한국)
  const monday = t.info(TOKEN, 2, 3);
  assert.equal(ttOf(monday).weekStartYmd, WEEK1);
  assert.equal(ttOf(monday).updatedYmd, '20261214');
  assert.equal(new URL(t.fetched.filter((u) => u.includes('Timetable')).at(-1)).searchParams.get('TI_FROM_YMD'), WEEK1);
});

test('시간표: 다음 주(weekOffset 1)는 다음 주 월~금을 요청하고 weekOffset을 돌려준다', () => {
  const t = open(KIND_PROPS('초등학교'));
  const rows = [TT_ROW(1, '가명음악', { ALL_TI_YMD: '20261215' })];
  t.responses.timetable = TT_ROWS('elsTimetable', rows);
  const res = t.info(TOKEN, 2, 3, 1);
  const tt = ttOf(res);
  assert.equal(tt.status, 'ok');
  assert.equal(tt.weekStartYmd, WEEK1);
  assert.equal(tt.weekOffset, 1);
  assert.deepEqual(tt.days[1], { ymd: '20261215', periods: [{ period: 1, subject: '가명음악' }] });
  const q = new URL(t.fetched.find((u) => u.includes('Timetable'))).searchParams;
  assert.equal(q.get('TI_FROM_YMD'), WEEK1);
  assert.equal(q.get('TI_TO_YMD'), '20261218');
  assert.equal(res.info.ymd, TODAY, '오늘은 그대로 서버 날짜');
  assert.equal(res.info.meals.status, 'ok', '급식·일정은 같은 값');
});

test('시간표: weekOffset은 -26~26 정수만 받고 그 밖은 기본 주로 처리한다 (표)', () => {
  // [요청 값, 기대 월요일, 기대 weekOffset]. NOW(목)의 기본 주는 이번 주(WEEK0)
  const weekAfter = (n) => { const d = new Date(Date.UTC(2026, 11, 7 + 7 * n)); return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`; };
  const table = [[undefined, WEEK0, 0], [null, WEEK0, 0], [0, WEEK0, 0], [1, WEEK1, 1], [2, weekAfter(2), 2], [-1, weekAfter(-1), -1], [-2, weekAfter(-2), -2], [26, weekAfter(26), 26], [-26, weekAfter(-26), -26],
    [27, WEEK0, 0], [-27, WEEK0, 0], [99, WEEK0, 0], ['1', WEEK0, 0], [1.5, WEEK0, 0], [NaN, WEEK0, 0], [Infinity, WEEK0, 0], [true, WEEK0, 0], [{}, WEEK0, 0], [[1], WEEK0, 0]];
  for (const [v, monday, want] of table) {
    const t = open(KIND_PROPS('초등학교'));
    const tt = ttOf(t.info(TOKEN, 2, 3, v));
    assert.equal(tt.weekOffset, want, String(v));
    assert.equal(tt.weekStartYmd, monday, String(v));
    assert.equal(new URL(t.fetched.find((u) => u.includes('Timetable'))).searchParams.get('TI_FROM_YMD'), monday, String(v));
  }
});

test('시간표: 지난 주(-1)는 지난 주 월~금을 요청하고, 주마다 캐시가 따로다', () => {
  const t = open({ ...KIND_PROPS('초등학교'), responses: { timetable: TT_FOR_WEEK } });
  const prev = ttOf(t.info(TOKEN, 2, 3, -1));
  assert.equal(prev.weekStartYmd, '20261130');
  assert.equal(prev.weekOffset, -1);
  const q = new URL(t.fetched.find((u) => u.includes('Timetable'))).searchParams;
  assert.equal(q.get('TI_FROM_YMD'), '20261130');
  assert.equal(q.get('TI_TO_YMD'), '20261204');
  t.info(TOKEN, 2, 3, -1);
  assert.equal(ttFetches(t), 1, '같은 주는 6시간 캐시');
  assert.equal(ttOf(t.info(TOKEN, 2, 3, 0)).weekStartYmd, WEEK0);
  assert.equal(ttFetches(t), 2, '다른 주는 따로 받는다');
});

test('시간표: 다음 주 데이터가 없으면 empty(오류 아님), 이번 주 캐시와 섞이지 않는다', () => {
  const t = open(KIND_PROPS('초등학교'));
  const now = t.info(TOKEN, 2, 3, 0);
  t.responses.timetable = NO_DATA;
  const next = t.info(TOKEN, 2, 3, 1);
  assert.deepEqual(ttOf(next), { status: 'empty', days: [], weekStartYmd: WEEK1, weekOffset: 1, source: 'school' });
  assert.equal(ttOf(t.info(TOKEN, 2, 3, 0)).status, 'ok');
  assert.deepEqual(ttOf(t.info(TOKEN, 2, 3, 0)), ttOf(now));
});

test('시간표: 응답 행이 한 쪽을 넘으면 다음 쪽을 받아 합치고, 쪽 수 상한을 넘으면 받은 것까지만 쓴다', () => {
  const t = open(KIND_PROPS('고등학교'));
  const page = (n, count, total) => ({ hisTimetable: [{ head: [{ list_total_count: total }, { RESULT: { CODE: 'INFO-000', MESSAGE: '시험용' } }] }, { row: Array.from({ length: count }, (_, i) => TT_ROW(1, `가명${n}-${i}`, { ALL_TI_YMD: '20261208', DDDEP_NM: `학과${n}-${i}` })) }] });
  t.responses.timetable = (url) => {
    const n = Number(new URL(url).searchParams.get('pIndex'));
    return n === 1 ? page(1, 200, 205) : page(2, 5, 205);
  };
  const tt = ttOf(t.info(TOKEN, 2, 3));
  assert.equal(ttFetches(t), 2, '두 쪽');
  assert.equal(tt.status, 'ok');
  assert.equal(tt.days[1].periods[0].subject.split(' / ').length, 3, '같은 교시는 최대 3개까지 이어 붙임');
  // 항상 더 있다고 하는 응답: 상한에서 멈춘다
  const t2 = open(KIND_PROPS('고등학교'));
  t2.responses.timetable = () => page(1, 200, 99999);
  assert.equal(ttOf(t2.info(TOKEN, 2, 3)).status, 'ok');
  assert.equal(ttFetches(t2), 3, '쪽 수 상한');
  // 중간 쪽이 실패하면 일부만 보이지 않고 오류
  const t3 = open(KIND_PROPS('고등학교'));
  t3.responses.timetable = (url) => (new URL(url).searchParams.get('pIndex') === '1' ? page(1, 200, 205) : 'throw-marker');
  t3.responses.timetable = (url) => { if (new URL(url).searchParams.get('pIndex') === '1') return page(1, 200, 205); throw new Error('실패'); };
  assert.equal(ttOf(t3.info(TOKEN, 2, 3)).status, 'error');
});

test('시간표: 기본 주는 평일 이번 주, 토·일 다음 주이고 offset은 거기서 옮긴다 (KST 경계 표, #138)', () => {
  // [now(UTC), 요청 weekOffset, 기대 월요일, 기대 weekOffset]
  const rows = [
    ['2026-12-11T14:59:00.000Z', 0, WEEK0, 0], // 금요일 23:59 KST
    ['2026-12-11T14:59:00.000Z', 1, WEEK1, 1], // 금요일 밤에도 다음 주 버튼은 다음 주
    ['2026-12-11T15:00:00.000Z', 0, WEEK1, 0], // 토요일 00:00 KST: 다음 주가 기본
    ['2026-12-11T15:00:00.000Z', 1, '20261221', 1], // 주말에도 offset은 기본 주(다음 주) 기준으로 옮긴다
    ['2026-12-11T15:00:00.000Z', -1, WEEK0, -1], // 주말에 지난 주(-1)는 방금 끝난 주
    ['2026-12-12T01:00:00.000Z', 0, WEEK1, 0], // 토요일 낮
    ['2026-12-13T14:59:00.000Z', 0, WEEK1, 0], // 일요일 23:59 KST
    ['2026-12-13T14:59:00.000Z', 1, '20261221', 1],
    ['2026-12-13T15:00:00.000Z', 0, WEEK1, 0], // 월요일 00:00 KST: 이제 이번 주(=같은 주)
    ['2026-12-13T15:00:00.000Z', 1, '20261221', 1],
  ];
  for (const [now, offset, monday, wantOffset] of rows) {
    const t = open({ ...KIND_PROPS('초등학교'), now, responses: { timetable: TT_FOR_WEEK } });
    const tt = ttOf(t.info(TOKEN, 2, 3, offset));
    assert.equal(tt.status, 'ok', `${now}/${offset}`);
    assert.equal(tt.weekStartYmd, monday, `${now}/${offset}`);
    assert.equal(tt.weekOffset, wantOffset, `${now}/${offset}`);
    assert.equal(new URL(t.fetched.find((u) => u.includes('Timetable'))).searchParams.get('TI_FROM_YMD'), monday, `${now}/${offset}`);
    assert.equal(ttFetches(t), 1, `${now}/${offset}`);
  }
});

test('시간표: 데이터 없음(INFO-200)은 empty이고 캐시한다. 오류와 구분된다', () => {
  const t = open({ ...KIND_PROPS('초등학교'), responses: { timetable: NO_DATA } });
  assert.deepEqual(ttOf(t.info(TOKEN, 2, 3)), { status: 'empty', days: [], weekStartYmd: WEEK0, weekOffset: 0, source: 'school' });
  t.info(TOKEN, 2, 3);
  assert.equal(ttFetches(t), 1);
});

test('시간표: 학년·반이 없거나 틀리면 none이고 NEIS를 부르지 않는다. 급식·일정은 그대로 (이전 호출 모양 호환)', () => {
  const t = open(KIND_PROPS('초등학교'));
  const old = t.info(); // 인자 하나만
  assert.equal(old.info.meals.status, 'ok');
  assert.equal(old.info.events.status, 'ok');
  assert.deepEqual(ttOf(old), { status: 'none', days: [], weekOffset: 0 });
  for (const [g, k] of [[0, 1], [7, 1], [1, 0], [1, 100], ['1', 1], [1.5, 1], [null, null], [undefined, 1], [NaN, 1], [-1, -1], [{}, []], ['1&x=', 1]]) {
    const r = t.info(TOKEN, g, k);
    assert.equal(r.ok, true);
    assert.deepEqual(ttOf(r), { status: 'none', days: [], weekOffset: 0 }, `${g}/${k}`);
    assert.equal(r.info.meals.status, 'ok');
  }
  assert.equal(ttFetches(t), 0);
});

test('시간표: 지원하지 않는 학교급은 NEIS를 부르지 않고 unsupported (급식·일정은 그대로)', () => {
  const t = open(KIND_PROPS('각종학교'));
  const res = t.info(TOKEN, 1, 1);
  assert.deepEqual(ttOf(res), { status: 'unsupported', days: [], weekOffset: 0 });
  assert.equal(res.info.meals.status, 'ok');
  assert.equal(ttFetches(t), 0);
});

test('시간표: 학교급이 저장돼 있지 않으면(이전 설정) 학교기본정보를 한 번 조회해 채우고 저장한다', () => {
  const t = open({ responses: { school: SCHOOL_KIND_BODY('중학교'), timetable: TT_ROWS('misTimetable', [TT_ROW(1, '가명국어')]) } });
  assert.equal(ttOf(t.info(TOKEN, 1, 1)).status, 'ok');
  const kindUrl = new URL(t.fetched.find((u) => u.includes('schoolInfo')));
  assert.equal(kindUrl.searchParams.get('SD_SCHUL_CODE'), SCHOOL);
  assert.equal(kindUrl.searchParams.get('ATPT_OFCDC_SC_CODE'), OFFICE);
  assert.equal(t.props.NEIS_SCHOOL_KIND, '중학교');
  t.info(TOKEN, 1, 2);
  assert.equal(t.fetched.filter((u) => u.includes('schoolInfo')).length, 1, '저장한 뒤에는 다시 조회하지 않는다');
});

test('시간표: 조회로 알아낸 학교급이 지원 밖이면 저장하고 unsupported', () => {
  const t = open({ responses: { school: SCHOOL_KIND_BODY('각종학교') } });
  assert.equal(ttOf(t.info(TOKEN, 1, 1)).status, 'unsupported');
  assert.equal(t.props.NEIS_SCHOOL_KIND, '각종학교');
  assert.equal(ttFetches(t), 0);
});

test('시간표: 학교급을 못 알아내면 error이고 5분 동안 다시 시도하지 않는다. 급식은 영향 없다', () => {
  const t = open({ responses: { school: 'throw' } });
  const res = t.info(TOKEN, 1, 1);
  assert.deepEqual(ttOf(res), { status: 'error', days: [], weekStartYmd: WEEK0, weekOffset: 0 });
  assert.equal(res.info.meals.status, 'ok');
  assert.equal(t.props.NEIS_SCHOOL_KIND, undefined);
  t.info(TOKEN, 1, 1); t.info(TOKEN, 1, 1);
  assert.equal(t.fetched.filter((u) => u.includes('schoolInfo')).length, 1);
});

test('시간표 오류: error와 코드만 보내고 그 학급·주만 5분 쉰다. 다른 학급·다음 주는 영향이 없다', () => {
  const t = open({ ...KIND_PROPS('초등학교'), responses: { timetable: { RESULT: { CODE: 'ERROR-336', MESSAGE: '비밀 문구' } } } });
  const res = t.info(TOKEN, 2, 3);
  assert.deepEqual(ttOf(res), { status: 'error', days: [], weekStartYmd: WEEK0, weekOffset: 0, code: 'ERROR-336' });
  assert.ok(!JSON.stringify(res).includes('비밀 문구'));
  t.info(TOKEN, 2, 3); t.info(TOKEN, 2, 3);
  assert.equal(ttFetches(t), 1, '실패 표시가 있는 동안은 NEIS를 부르지 않는다');
  t.responses.timetable = TT_FOR_WEEK;
  assert.equal(ttOf(t.info(TOKEN, 2, 4)).status, 'ok', '다른 학급은 계속 된다');
  assert.equal(ttOf(t.info(TOKEN, 2, 3, 1)).status, 'ok', '같은 학급의 다음 주도 따로 쉰다');
  assert.equal(res.info.meals.status, 'ok', '급식은 영향 없다');
});

test('시간표 오류: HTTP 오류·깨진 본문·예외는 error로 흡수한다', () => {
  for (const bad of [{ code: 500, body: 'x' }, { code: 200, body: '<html>점검중</html>' }, { code: 429, body: {} }, 'throw']) {
    const t = open({ ...KIND_PROPS('초등학교'), responses: { timetable: bad } });
    const res = t.info(TOKEN, 2, 3);
    assert.equal(res.ok, true);
    assert.equal(ttOf(res).status, 'error');
  }
});

test('시간표 오류: 같은 주 마지막 성공값을 쓰고, 다른 주 것은 쓰지 않는다', () => {
  const t = open({ ...KIND_PROPS('초등학교'), responses: { timetable: TT_FOR_WEEK } });
  t.info(TOKEN, 2, 3);
  for (const k of Object.keys(t.cache)) delete t.cache[k]; // 6시간 뒤를 흉내
  t.responses.timetable = 'throw';
  const res = t.info(TOKEN, 2, 3);
  assert.equal(ttOf(res).status, 'ok');
  assert.equal(ttOf(res).days[0].periods.length, 2);
  assert.equal(ttOf(res).weekStartYmd, WEEK0);
  assert.equal(ttOf(t.info(TOKEN, 2, 3, 1)).status, 'error', '이번 주 값을 다음 주 것처럼 보이지 않는다');
  for (const k of Object.keys(t.cache)) delete t.cache[k];
  t.clock.now = '2026-12-13T15:30:00.000Z'; // 다음 주 월요일: 이번 주 값은 지난 주가 되었다
  assert.equal(ttOf(t.info(TOKEN, 2, 3)).status, 'error', '지난 주 시간표를 이번 주 것처럼 보이지 않는다');
});

test('시간표: 마지막 성공값은 학급·주마다 속성 하나이고, 지난 주 것과 이전 형식 속성은 지운다', () => {
  const t = open({ responses: { timetable: TT_FOR_WEEK }, props: { ...KIND_PROPS('초등학교').props, [`NEIS_LG_TT_${SCHOOL}_2_3`]: '{"old":1}', [`NEIS_LG_TT_${SCHOOL}_2_3_20261123`]: '{}', 'OTHER_PROP': 'x' } });
  t.info(TOKEN, 2, 3);
  t.info(TOKEN, 2, 3, 1);
  const keys = Object.keys(t.props).filter((k) => k.startsWith('NEIS_LG_TT_')).sort();
  assert.deepEqual(keys, [`NEIS_LG_TT_${SCHOOL}_2_3_${WEEK0}`, `NEIS_LG_TT_${SCHOOL}_2_3_${WEEK1}`]);
  assert.equal(t.props.OTHER_PROP, 'x');
  assert.ok(JSON.stringify(t.props).length < 20000);
  assert.ok(!JSON.stringify(t.props[`NEIS_LG_TT_${SCHOOL}_2_3_${WEEK0}`]).includes(KEY));
});

test('시간표: 여러 주를 넘겨 봐도 마지막 성공값 속성은 기본 주 ±1주(최대 3개)만 남는다', () => {
  const t = open({ responses: { timetable: TT_FOR_WEEK }, props: { ...KIND_PROPS('초등학교').props, [`NEIS_LG_TT_${SCHOOL}_2_3_20270601`]: '{}', [`NEIS_LG_TT_${SCHOOL}_2_3_20261116`]: '{}' } });
  for (let w = -26; w <= 26; w++) {
    assert.equal(ttOf(t.info(TOKEN, 2, 3, w)).status, 'ok', String(w));
    const keys = Object.keys(t.props).filter((k) => k.startsWith('NEIS_LG_TT_'));
    assert.ok(keys.length <= 3, `${w}: ${keys.length}`);
  }
  t.info(TOKEN, 2, 3, 0);
  const keys = Object.keys(t.props).filter((k) => k.startsWith('NEIS_LG_TT_')).sort();
  assert.deepEqual(keys, [`NEIS_LG_TT_${SCHOOL}_2_3_20261130`, `NEIS_LG_TT_${SCHOOL}_2_3_${WEEK0}`, `NEIS_LG_TT_${SCHOOL}_2_3_${WEEK1}`]);
  // 보관 범위 밖 주가 실패하면 마지막 성공값이 없어 오류, 범위 안(지난 주)은 마지막 성공값을 쓴다
  for (const k of Object.keys(t.cache)) delete t.cache[k];
  t.responses.timetable = 'throw';
  assert.equal(ttOf(t.info(TOKEN, 2, 3, -1)).status, 'ok', '지난 주는 보관됨');
  assert.equal(ttOf(t.info(TOKEN, 2, 3, -5)).status, 'error', '먼 주는 보관하지 않음');
});

test('시간표: 잠금을 얻지 못하면 NEIS를 부르지 않고 마지막 성공값(없으면 error)', () => {
  const t = open({ ...KIND_PROPS('초등학교'), lockTimeout: true });
  assert.equal(ttOf(t.info(TOKEN, 2, 3)).status, 'error');
  assert.equal(t.fetched.length, 0);
});

test('시간표: 캐시 서비스가 고장이어도 시간표는 나온다', () => {
  const t = open({ ...KIND_PROPS('초등학교'), cacheFails: true });
  assert.equal(ttOf(t.info(TOKEN, 2, 3)).status, 'ok');
});

test('시간표: 토큰이 틀리면 NEIS를 부르지 않는다', () => {
  const t = open(KIND_PROPS('초등학교'));
  assert.deepEqual(t.info('x'.repeat(64), 2, 3), { ok: false, error: 'bad_token' });
  assert.equal(t.fetched.length, 0);
});

test('시간표: 설정이 없으면(NEIS 미설정) 아무것도 부르지 않는다', () => {
  const t = open({ configured: false });
  assert.deepEqual(t.info(TOKEN, 2, 3), { ok: true, configured: false, apiVersion: 1 });
  assert.equal(t.fetched.length, 0);
});

test('시간표: 키·학교 코드·오류 문구는 응답·로그에 남지 않는다', () => {
  const t = open({ ...KIND_PROPS('초등학교'), responses: { timetable: 'throw' } });
  const outputs = [JSON.stringify(t.info(TOKEN, 2, 3)), JSON.stringify(t.events)];
  t.responses.timetable = TT_OK;
  for (const k of Object.keys(t.cache)) delete t.cache[k];
  outputs.push(JSON.stringify(t.info(TOKEN, 2, 3)), JSON.stringify(t.events));
  for (const o of outputs) for (const secret of [KEY, SCHOOL, OFFICE]) assert.ok(!o.includes(secret), `${secret.slice(0, 4)}...`);
});

test('시간표는 호출 시트를 건드리지 않고 학생 정보 자리가 없다', () => {
  const t = open(KIND_PROPS('초등학교'));
  t.ss.getSheetByName = () => { throw new Error('시트를 읽으면 안 된다'); };
  const res = t.info(TOKEN, 2, 3);
  assert.deepEqual(Object.keys(ttOf(res)).sort(), ['days', 'source', 'status', 'updatedHm', 'updatedYmd', 'weekOffset', 'weekStartYmd']);
});

// ---- 시트 메뉴 ----
const answers = (...texts) => ({ prompts: texts.map((text) => (text === null ? { button: 'CANCEL', text: '' } : { button: 'OK', text })) });

const schoolFetches = (t) => t.fetched.filter((u) => u.includes('schoolInfo'));
const others = [SROW({ ATPT_OFCDC_SC_CODE: 'Y88', ATPT_OFCDC_SC_NM: '다른교육청', SD_SCHUL_CODE: '7000002', ORG_RDNMA: '다른시 가구 나로 3' })];
const neisProps = (t) => Object.keys(t.props).filter((k) => k.startsWith('NEIS_'));

const SCHOOL_ONLY = { configured: false, props: { NEIS_OFFICE_CODE: OFFICE, NEIS_SCHOOL_CODE: SCHOOL } };

test('인증키 넣기: 학교가 아직 없으면 키 → 학교 이름 → 번호를 받아 키와 NEIS가 준 코드를 저장하고 안내창에는 키를 보이지 않는다', () => {
  const t = open({ configured: false, answers: answers(KEY, '가나다', '1') });
  t.run('menuNeisSetup()');
  assert.equal(t.props.NEIS_OFFICE_CODE, OFFICE);
  assert.equal(t.props.NEIS_SCHOOL_CODE, SCHOOL);
  assert.equal(t.props.NEIS_API_KEY, KEY);
  assert.equal(t.props.NEIS_SCHOOL_KIND, '초등학교', '시간표가 쓰는 학교급');
  assert.equal(t.prompts.length, 3);
  assert.match(t.prompts[0].title, /NEIS 인증키 넣기 \(선택\)/);
  assert.match(t.prompts[0].msg, /보통 필요 없습니다. 인증키가 없어도 급식·학사일정·주간 시간표가 나옵니다/);
  assert.equal(t.alerts.at(-1).title, 'NEIS 인증키를 저장했습니다');
  assert.match(t.alerts.at(-1).msg, /가나다초등학교/);
  const q = new URL(schoolFetches(t)[0]).searchParams;
  assert.equal(q.get('SCHUL_NM'), '가나다');
  assert.equal(q.get('pSize'), '10');
  assert.equal(q.get('KEY'), KEY, '넣은 키로 찾는다');
  for (const text of [JSON.stringify(t.alerts), JSON.stringify(t.prompts), JSON.stringify(t.events)]) assert.ok(!text.includes(KEY));
  assert.equal(t.info().configured, true, '저장 뒤 바로 쓸 수 있다');
});

test('인증키 넣기: 학교가 이미 있으면(학교 등록으로 정함) 키만 묻고, 그 학교로 키를 확인한 뒤 저장한다. 학교는 그대로', () => {
  const t = open({ ...SCHOOL_ONLY, props: { ...SCHOOL_ONLY.props, NEIS_SCHOOL_KIND: '중학교' }, answers: answers(KEY) });
  t.info();
  assert.ok(t.cache.NEIS_INFO);
  t.run('menuNeisSetup()');
  assert.equal(t.prompts.length, 1, '학교를 묻지 않는다');
  assert.equal(t.props.NEIS_API_KEY, KEY);
  assert.equal(t.props.NEIS_SCHOOL_CODE, SCHOOL);
  assert.equal(t.props.NEIS_SCHOOL_KIND, '중학교', '학교급도 그대로');
  assert.equal(t.cache.NEIS_INFO, undefined, '캐시를 비운다');
  const check = new URL(schoolFetches(t).at(-1)).searchParams;
  assert.equal(check.get('KEY'), KEY);
  assert.equal(check.get('SD_SCHUL_CODE'), SCHOOL);
  assert.equal(t.alerts.at(-1).title, 'NEIS 인증키를 저장했습니다');
  assert.match(t.alerts.at(-1).msg, /주간 시간표를 학교 인증키로 가져옵니다/);
});

test('인증키 넣기: 이미 키가 있어도 새 키를 넣으면 바꾼다 (지금 키는 보여 주지 않는다)', () => {
  const NEW = 'n'.repeat(10) + 'fedcba9876543210';
  const t = open({ answers: answers(NEW) });
  t.run('menuNeisSetup()');
  assert.match(t.prompts[0].msg, /지금 저장된 키가 있습니다/);
  assert.ok(!JSON.stringify(t.prompts).includes(KEY));
  assert.equal(t.props.NEIS_API_KEY, NEW);
});

test('인증키 넣기: 그 학교로 확인했더니 키 거부면 저장하지 않고, 키는 안내창에 보이지 않는다', () => {
  const t = open({ ...SCHOOL_ONLY, responses: { school: KEY_ERR }, answers: answers(KEY) });
  t.run('menuNeisSetup()');
  assert.equal(t.props.NEIS_API_KEY, undefined);
  assert.equal(t.alerts.at(-1).title, '인증키를 확인해 주세요');
  assert.match(t.alerts.at(-1).msg, /인증키가 없어도 급식·학사일정·주간 시간표는 나옵니다/);
  assert.ok(!JSON.stringify(t.alerts).includes(KEY));
});

test('설정 메뉴: 후보가 하나여도 번호 확인을 받고, 목록에 학교급·교육청·주소 앞부분이 보인다', () => {
  const t = open({ configured: false, answers: answers(KEY, '가나다', '1') });
  t.run('menuNeisSetup()');
  assert.equal(t.prompts.length, 3, '하나뿐이어도 사용자가 확인한다');
  assert.match(t.prompts[2].msg, /1\. 가나다초등학교 \(초등학교\) \/ 가상교육청 \/ 가상시 나구 다로/);
  const none = open({ configured: false, answers: answers(KEY, '가나다', null) });
  none.run('menuNeisSetup()');
  assert.deepEqual(neisProps(none), [], '번호 입력을 취소하면 키도 저장하지 않는다');
});

test('설정 메뉴: 후보가 여러 곳이면 고른 번호의 코드를 저장한다 (같은 이름의 다른 지역 구분)', () => {
  const t = open({ configured: false, responses: { school: SCHOOLS([SROW(), ...others]) }, answers: answers(KEY, '가나다', '2번') });
  t.run('menuNeisSetup()');
  assert.match(t.prompts[2].msg, /2\. 가나다초등학교 \(초등학교\) \/ 다른교육청 \/ 다른시 가구 나로/);
  assert.equal(t.props.NEIS_OFFICE_CODE, 'Y88');
  assert.equal(t.props.NEIS_SCHOOL_CODE, '7000002');
});

test('설정 메뉴: 입력이 틀리거나 취소하면 아무것도 저장하지 않는다', () => {
  const cases = [
    ['키 모양 틀림', answers('짧음')], ['키 비어 있음', answers('')], ['키 취소', answers(null)],
    ['학교 이름 취소', answers(KEY, null)], ['학교 이름 비어 있음', answers(KEY, '   ')],
    ['번호 범위 밖', answers(KEY, '가나다', '2')], ['번호 아님', answers(KEY, '가나다', '첫째')], ['번호 비어 있음', answers(KEY, '가나다', '')], ['번호 0', answers(KEY, '가나다', '0')],
  ];
  for (const [name, a] of cases) {
    const t = open({ configured: false, answers: a });
    t.run('menuNeisSetup()');
    assert.deepEqual(neisProps(t), [], name);
    assert.ok(!JSON.stringify(t.alerts).includes('짧음'), name + ': 틀린 키도 안내창에 되풀이하지 않는다');
  }
  const empty = open({ configured: false, answers: answers(KEY, '   ') });
  empty.run('menuNeisSetup()');
  assert.equal(schoolFetches(empty).length, 0, '이름이 비면 NEIS를 부르지 않는다');
  assert.equal(empty.alerts.at(-1).title, '학교 이름을 입력하세요');
});

test('설정 메뉴: 결과 없음·후보 너무 많음·인증키 오류·오류는 각각 안내하고 저장하지 않는다', () => {
  const many = SCHOOLS(Array.from({ length: 10 }, (_, i) => SROW({ SD_SCHUL_CODE: String(7000100 + i) })), 23);
  const cases = [
    ['결과 없음', NO_DATA, '찾은 학교가 없습니다'],
    ['너무 많음', many, '학교가 너무 많습니다'],
    ['인증키 오류', KEY_ERR, '인증키를 확인해 주세요'],
    ['서버 오류 응답', { RESULT: { CODE: 'ERROR-500', MESSAGE: 'x' } }, '학교를 찾지 못했습니다'],
    ['HTTP 오류', { code: 500, body: 'x' }, '학교를 찾지 못했습니다'],
    ['모양이 다른 응답', { x: 1 }, '학교를 찾지 못했습니다'],
    ['예외', 'throw', '학교를 찾지 못했습니다'],
  ];
  for (const [name, school, title] of cases) {
    const t = open({ configured: false, responses: { school }, answers: answers(KEY, '가나다') });
    t.run('menuNeisSetup()');
    assert.equal(t.alerts.at(-1).title, title, name);
    assert.equal(t.prompts.length, 2, name + ': 번호 입력창으로 가지 않는다');
    assert.deepEqual(neisProps(t), [], name);
    for (const text of [JSON.stringify(t.alerts), JSON.stringify(t.prompts), JSON.stringify(t.events)]) {
      assert.ok(!text.includes(KEY), name + ': 키가 새지 않는다');
      assert.ok(!text.includes('open.neis.go.kr'), name + ': 요청 주소가 새지 않는다');
    }
  }
});

test('설정 메뉴: 편집자가 아니면 거부하고 아무것도 저장하지 않는다', () => {
  const t = open({ configured: false, email: 'other@example.com', answers: answers(KEY, '가나다', '1') });
  t.run('menuNeisSetup()');
  assert.equal(t.props.NEIS_API_KEY, undefined);
  assert.equal(t.prompts.length, 0);
  assert.equal(schoolFetches(t).length, 0);
  assert.match(t.alerts[0].msg, /편집자/);
});

test('지우기 메뉴: 확인하면 키·코드·마지막 성공값·캐시를 지우고, 아니오면 그대로', () => {
  const t = open({ answers: { alerts: ['NO', 'YES'] } });
  t.info();
  t.run('menuNeisClear()');
  assert.equal(t.props.NEIS_API_KEY, KEY);
  t.run('menuNeisClear()');
  assert.deepEqual(Object.keys(t.props).filter((k) => k.startsWith('NEIS_')), []);
  assert.equal(t.cache.NEIS_INFO, undefined);
  assert.deepEqual(t.info(), { ok: true, configured: false, apiVersion: 1 });
});

test('지우기 메뉴: 학교급과 학급별 시간표 마지막 성공값도 지운다', () => {
  const t = open({ ...KIND_PROPS('초등학교'), answers: { alerts: ['YES'] } });
  t.info(TOKEN, 2, 3); t.info(TOKEN, 1, 4);
  assert.equal(Object.keys(t.props).filter((k) => k.startsWith('NEIS_LG_TT_')).length, 2);
  t.run('menuNeisClear()');
  assert.deepEqual(Object.keys(t.props).filter((k) => k.startsWith('NEIS_')), []);
});

test('지우기 메뉴도 편집자만', () => {
  const t = open({ email: 'other@example.com' });
  t.run('menuNeisClear()');
  assert.equal(t.props.NEIS_API_KEY, KEY);
});

test('도우미는 밑줄로 끝나 화면에서 부를 수 없고, 공개 함수는 boardInfo와 메뉴 함수뿐이다', () => {
  const t = open();
  const added = ['boardInfo', 'menuNeisSetup', 'menuNeisStatus', 'menuNeisClear'];
  for (const g of Object.keys(t.sandbox).filter((k) => typeof t.sandbox[k] === 'function' && /^(neis|boardInfo|menuNeis)/.test(k))) {
    assert.ok(added.includes(g) || g.endsWith('_'), g);
  }
  for (const h of ['neisConfig_', 'neisInfoFor_', 'neisFetchParsed_', 'neisClearCache_']) assert.equal(t.run(`typeof ${h}`), 'function');
});

// ---------- 상태 확인 메뉴 (이슈 #92) ----------
const statusAlert = (t) => t.alerts.at(-1);

test('상태 확인: 설정이 맞고 NEIS가 정상이면 급식과 일정을 한 번씩만 요청하고 정상으로 보인다', () => {
  const t = open();
  t.run('menuNeisStatus()');
  assert.equal(statusAlert(t).title, 'NEIS 상태');
  assert.match(statusAlert(t).msg, /급식 요청: 정상/);
  assert.match(statusAlert(t).msg, /학사일정 요청: 정상/);
  assert.equal(t.fetched.length, 2);
  assert.equal(mealFetches(t), 1);
});

test('상태 확인: 키 거부, 한도, 통신 오류, 권한 없음, 데이터 없음을 가려 보인다 (표)', () => {
  const rows = [
    ['키 거부', { meal: KEY_ERR, schedule: KEY_ERR }, /급식 요청: 키 거부됨.*ERROR-290/],
    ['요청 한도', { meal: { RESULT: { CODE: 'ERROR-337', MESSAGE: '시험용' } } }, /급식 요청: 요청 한도 초과/],
    ['HTTP 500', { meal: { code: 500, body: {} } }, /급식 요청: 통신 오류/],
    ['통신 예외', { meal: 'throw' }, /급식 요청: 통신 오류/],
    ['데이터 없음', { meal: NO_DATA }, /급식 요청: 데이터 없음/],
  ];
  for (const [name, responses, re] of rows) {
    const t = open({ responses });
    t.run('menuNeisStatus()');
    assert.match(statusAlert(t).msg, re, name);
  }
});

test('상태 확인: 구글 외부 요청 권한이 없을 때를 알려 준다', () => {
  const t = open();
  t.sandbox.UrlFetchApp.fetch = () => { throw new Error('You do not have permission to call UrlFetchApp.fetch'); };
  t.run('menuNeisStatus()');
  assert.match(statusAlert(t).msg, /구글 외부 요청 권한 없음/);
});

test('상태 확인: 설정이 없으면 NEIS를 부르지 않고 없음으로 보인다', () => {
  const t = open({ configured: false });
  t.run('menuNeisStatus()');
  assert.equal(t.fetched.length, 0);
  assert.match(statusAlert(t).msg, /인증키: 없음/);
  assert.match(statusAlert(t).msg, /NEIS 요청: 하지 않음/);
});

test('상태 확인: 값은 저장돼 있어도 모양이 틀리면 부르지 않고, 값 자체는 보이지 않는다', () => {
  const t = open({ props: { NEIS_OFFICE_CODE: 'bad' } });
  t.run('menuNeisStatus()');
  assert.equal(t.fetched.length, 0);
  assert.match(statusAlert(t).msg, /교육청 코드: 저장됨 \(모양이 맞지 않음\)/);
  assert.ok(!statusAlert(t).msg.includes('bad'));
});

test('상태 확인: 캐시와 쉬는 중과 마지막 성공값을 보이고, 그것들을 바꾸지 않는다', () => {
  const t = open();
  t.info(); // 캐시가 채워진다
  const before = JSON.stringify([t.cache, t.props]);
  t.run('menuNeisStatus()');
  assert.match(statusAlert(t).msg, /캐시에 있음/);
  assert.match(statusAlert(t).msg, /마지막 성공값: 급식 있음, 학사일정 있음/);
  assert.equal(JSON.stringify([t.cache, t.props]), before);
  const f = open({ responses: { meal: 'throw' } });
  f.info(); // 실패해서 쉬는 중이 된다
  f.run('menuNeisStatus()');
  assert.match(statusAlert(f).msg, /쉬는 중\(5분\): 예/);
});

test('상태 확인: 키·코드·요청 주소·예외 문구가 안내창과 로그 어디에도 나오지 않는다', () => {
  for (const responses of [{}, { meal: 'throw', schedule: 'throw' }, { meal: KEY_ERR, schedule: KEY_ERR }]) {
    const t = open({ responses });
    t.run('menuNeisStatus()');
    const all = JSON.stringify([t.alerts, t.prompts, t.events]);
    for (const secret of [KEY, OFFICE, SCHOOL, 'KEY=', 'open.neis.go.kr', '실패 https']) assert.ok(!all.includes(secret), secret);
  }
});

test('상태 확인: 편집자만 실행하고, 아니면 NEIS를 부르지 않는다', () => {
  const t = open({ email: 'other@example.com' });
  t.run('menuNeisStatus()');
  assert.equal(t.fetched.length, 0);
  assert.match(statusAlert(t).msg, /편집자/);
});

// ---------- 인증키 없이 (이슈 #187, docs/design-admin-setup.md 2-4) ----------
// 키 없는 NEIS 흉내: 범위 안 행을 날짜순 앞에서 5개만 주고 전체 개수는 맞게 준다
const keylessSchedule = (rows) => (url) => {
  const q = new URL(url).searchParams;
  const hit = rows.filter((r) => r.AA_YMD >= q.get('AA_FROM_YMD') && r.AA_YMD <= q.get('AA_TO_YMD'));
  if (hit.length === 0) return NO_DATA;
  return { SchoolSchedule: [{ head: [{ list_total_count: hit.length }, { RESULT: { CODE: 'INFO-000' } }] }, { row: q.has('KEY') ? hit : hit.slice(0, 5) }] };
};

test('키 없음: 학교만 있으면 키 없이 급식(오늘 하루)·학사일정을 가져오고, 시간표는 목록 서비스 중계로 받는다 (2026-12-31)', () => {
  const t = open({ ...SCHOOL_ONLY, props: { ...SCHOOL_ONLY.props, NEIS_SCHOOL_KIND: '초등학교' } });
  const res = t.info(TOKEN, 2, 3);
  assert.equal(res.configured, true);
  assert.equal(res.info.meals.status, 'ok');
  assert.deepEqual(res.info.events.today, ['가명 행사']);
  assert.equal(res.info.timetable.status, 'ok');
  assert.equal(res.info.timetable.source, 'operator');
  assert.deepEqual(res.info.timetable.days[0], { ymd: WEEK0, periods: [{ period: 1, subject: '가명중계1' }, { period: 2, subject: '가명중계2' }] });
  assert.equal(t.fetched.filter((u) => u.includes('Timetable')).length, 0, '학교 서버는 NEIS 시간표를 직접 부르지 않는다');
  const neis = t.fetched.filter((u) => u.startsWith('https://open.neis.go.kr/'));
  assert.ok(neis.length > 0 && neis.every((u) => !new URL(u).searchParams.has('KEY')), '모든 NEIS 요청에 KEY가 없다');
  assert.equal(new URL(t.fetched.find((u) => u.includes('mealServiceDietInfo'))).searchParams.get('MLSV_YMD'), TODAY);
  const n = t.fetched.length;
  t.info(TOKEN, 2, 3);
  assert.equal(t.fetched.length, n, '캐시는 키가 있을 때와 같다');
});

// ---------- 시간표 중계 (2026-12-31 사용자 결정, core/neis-relay.js) ----------
const relayFetches = (t) => t.fetched.map((u, i) => ({ u, o: t.fetchOptions[i] })).filter((x) => x.u.startsWith('https://script.google.com/'));

test('중계: 목록 서비스에 보내는 것은 학교 코드·학년·반·주 네 칸뿐이다 (토큰·키·학생 정보 없음)', () => {
  const t = open({ ...SCHOOL_ONLY, props: { ...SCHOOL_ONLY.props, NEIS_SCHOOL_KIND: '초등학교', TEACHER_KEY: 'z'.repeat(43), NEIS_API_KEY: '짧음' } });
  t.info(TOKEN, 2, 3, 1);
  const calls = relayFetches(t);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].o.method, 'post');
  assert.deepEqual(relayBody(calls[0].o), { action: 'timetable', code: SCHOOL, grade: 2, klass: 3, week: WEEK1 });
  for (const secret of [TOKEN, HASH, 'z'.repeat(43), OFFICE]) assert.ok(!calls[0].o.payload.includes(secret), secret);
  assert.ok(!calls[0].u.includes('?'), '주소에 쿼리를 붙이지 않는다');
});

test('중계: 학교 키가 있으면 학교 키로 직접(중계를 부르지 않는다)', () => {
  const t = open(KIND_PROPS('초등학교'));
  assert.equal(ttOf(t.info(TOKEN, 2, 3)).source, 'school');
  assert.equal(relayFetches(t).length, 0);
});

test('중계: 학급·주마다 6시간 캐시라 보드가 몇 대여도 목록 서비스를 다시 부르지 않는다', () => {
  const t = open({ ...SCHOOL_ONLY, props: { ...SCHOOL_ONLY.props, NEIS_SCHOOL_KIND: '초등학교' } });
  const first = t.info(TOKEN, 2, 3);
  for (let i = 0; i < 10; i++) assert.deepEqual(t.info(TOKEN, 2, 3), first);
  assert.equal(relayFetches(t).length, 1);
  t.info(TOKEN, 2, 4);
  assert.equal(relayFetches(t).length, 2, '다른 학급은 따로');
});

test('중계: 목록에 등록되지 않은 학교(not_registered)면 no_key로 숨기고 10분 동안 다시 묻지 않는다', () => {
  const t = open({ ...SCHOOL_ONLY, responses: { relay: { ok: false, error: 'not_registered' } } });
  assert.deepEqual(ttOf(t.info(TOKEN, 2, 3)), { status: 'no_key', days: [], weekOffset: 0 });
  t.info(TOKEN, 2, 3);
  t.info(TOKEN, 1, 1);
  assert.equal(relayFetches(t).length, 1);
  assert.ok(t.cache.NEIS_TTR_OFF);
  assert.equal(t.info(TOKEN, 2, 3).info.meals.status, 'ok', '급식은 그대로');
});

test('중계: 오류·busy·닿지 못함은 error로, 그 학급·주만 5분 쉬고 같은 주 마지막 성공값을 쓴다', () => {
  const NEIS_ERR = { code: 200, body: { ok: true, status: 'error', code: 'ERROR-336' } }; // 응답에 code 칸이 있어 HTTP 모양으로 감싼다
  for (const bad of [NEIS_ERR, { ok: false, error: 'busy' }, 'throw', { code: 500, body: 'x' }]) {
    const t = open({ ...SCHOOL_ONLY, props: { ...SCHOOL_ONLY.props, NEIS_SCHOOL_KIND: '초등학교' } });
    const good = ttOf(t.info(TOKEN, 2, 3));
    assert.equal(good.status, 'ok');
    for (const k of Object.keys(t.cache)) if (k.startsWith('NEIS_TT2_')) delete t.cache[k];
    t.responses.relay = bad;
    const r = ttOf(t.info(TOKEN, 2, 3));
    assert.equal(r.status, 'ok', `${JSON.stringify(bad)}: 마지막 성공값`);
    assert.ok(Object.keys(t.cache).some((k) => k.startsWith('NEIS_TTF_')), '쉬는 표시');
    const t2 = open({ ...SCHOOL_ONLY, props: { ...SCHOOL_ONLY.props, NEIS_SCHOOL_KIND: '초등학교' }, responses: { relay: bad } });
    const e = ttOf(t2.info(TOKEN, 2, 3));
    assert.equal(e.status, 'error', JSON.stringify(bad));
    if (bad === NEIS_ERR) assert.equal(e.code, 'ERROR-336');
  }
});

test('중계: 목록 서비스가 학교급 미지원이라 하면 unsupported, 데이터 없음은 empty', () => {
  const u = open({ ...SCHOOL_ONLY, responses: { relay: { ok: true, status: 'unsupported' } } });
  assert.equal(ttOf(u.info(TOKEN, 2, 3)).status, 'unsupported');
  const e = open({ ...SCHOOL_ONLY, responses: { relay: (url, o) => ({ ok: true, status: 'empty', weekStartYmd: relayBody(o).week }) } });
  assert.deepEqual(ttOf(e.info(TOKEN, 2, 3)), { status: 'empty', days: [], weekStartYmd: WEEK0, weekOffset: 0, source: 'operator' });
});

test('중계: 학교급이 저장돼 있지 않아도 학교기본정보를 묻지 않고 중계한다 (학교급은 목록 서비스가 정한다)', () => {
  const t = open(SCHOOL_ONLY);
  assert.equal(ttOf(t.info(TOKEN, 2, 3)).status, 'ok');
  assert.equal(t.fetched.filter((u) => u.includes('schoolInfo')).length, 0);
});

test('인증키 넣기·NEIS 설정 지우기는 공지 번호를 올려 칠판이 곧 정보를 다시 받는다', () => {
  const t = open({ ...SCHOOL_ONLY, props: { ...SCHOOL_ONLY.props, NEIS_SCHOOL_KIND: '중학교' }, answers: { ...answers(KEY), alerts: ['YES'] } });
  t.cache.NEIS_TTR_OFF = '1';
  assert.equal(t.props.NOTICE_REV, undefined);
  t.run('menuNeisSetup()');
  const first = t.props.NOTICE_REV;
  assert.ok(first, '키 저장 뒤 번호');
  assert.equal(t.cache.NEIS_TTR_OFF, undefined, '중계 쉬는 표시도 지운다');
  t.run('menuNeisClear()');
  assert.ok(t.props.NOTICE_REV && t.props.NOTICE_REV !== first, '지우기 뒤 번호가 바뀐다');
});

test('키 없음: 학사일정이 5행에서 잘리면 마지막 날짜부터 좁혀 다시 부르고, 키 있을 때와 같은 오늘·다가오는 일정이 나온다', () => {
  const rows = [
    { AA_YMD: TODAY, EVENT_NM: '가명 행사 가' }, { AA_YMD: TODAY, EVENT_NM: '가명 행사 나' }, { AA_YMD: TODAY, EVENT_NM: '가명 행사 다' },
    { AA_YMD: '20261211', EVENT_NM: '가명 라' }, { AA_YMD: '20261211', EVENT_NM: '가명 마' }, { AA_YMD: '20261211', EVENT_NM: '가명 바' },
    { AA_YMD: '20261219', EVENT_NM: '가명 사' }, { AA_YMD: '20261222', EVENT_NM: '가명 방학식' },
  ];
  const keyless = open({ ...SCHOOL_ONLY, responses: { schedule: keylessSchedule(rows) } });
  const a = keyless.info();
  const calls = keyless.fetched.filter((u) => u.includes('SchoolSchedule')).map((u) => new URL(u).searchParams.get('AA_FROM_YMD'));
  assert.deepEqual(calls, [TODAY, '20261211'], '두 번째 요청은 잘린 마지막 날짜부터');
  const keyed = open({ responses: { schedule: keylessSchedule(rows) } });
  const b = keyed.info();
  assert.equal(keyed.fetched.filter((u) => u.includes('SchoolSchedule')).length, 1, '키가 있으면 한 번');
  assert.deepEqual(a.info.events, b.info.events);
  assert.equal(a.info.events.upcoming.length, 5, '다가오는 일정은 5개까지(MAX_UPCOMING)');
});

test('키 없음: 첫 학사일정 요청이 실패하면 지금처럼 error, 5분 쉬고 마지막 성공값을 쓴다', () => {
  const t = open({ ...SCHOOL_ONLY, responses: { schedule: 'throw' } });
  const res = t.info();
  assert.equal(res.info.events.status, 'error');
  assert.equal(res.info.meals.status, 'ok');
  assert.ok(t.cache.NEIS_FAIL);
});

test('키 모양이 틀리게 저장돼 있으면 키 없이 부른다 (틀린 키를 주소에 싣지 않는다)', () => {
  const t = open({ ...SCHOOL_ONLY, props: { ...SCHOOL_ONLY.props, NEIS_API_KEY: '짧음' } });
  assert.equal(t.info().configured, true);
  assert.ok(t.fetched.every((u) => !u.includes('KEY=')));
});

test('등록 기록만 있는 서버(이슈 #187 전): boardInfo가 등록한 학교 코드로 교육청 코드를 한 번 찾아 저장하고 급식을 준다', () => {
  const t = open({ configured: false, props: { DIRECTORY_CODE: SCHOOL } });
  const res = t.info();
  assert.equal(res.configured, true);
  assert.equal(t.props.NEIS_OFFICE_CODE, OFFICE);
  assert.equal(t.props.NEIS_SCHOOL_CODE, SCHOOL);
  assert.equal(t.props.NEIS_SCHOOL_KIND, '초등학교');
  const lookup = new URL(schoolFetches(t)[0]).searchParams;
  assert.equal(lookup.get('SD_SCHUL_CODE'), SCHOOL);
  assert.equal(lookup.has('KEY'), false);
  const n = schoolFetches(t).length;
  t.info();
  assert.equal(schoolFetches(t).length, n, '한 번 채우면 다시 찾지 않는다');
});

test('등록 기록으로 학교를 못 찾으면 configured: false이고 5분 동안 다시 찾지 않는다', () => {
  const t = open({ configured: false, props: { DIRECTORY_CODE: SCHOOL }, responses: { school: 'throw' } });
  assert.deepEqual(t.info(), { ok: true, configured: false, apiVersion: 1 });
  assert.deepEqual(t.info(), { ok: true, configured: false, apiVersion: 1 });
  assert.equal(schoolFetches(t).length, 1);
  assert.equal(t.props.NEIS_SCHOOL_CODE, undefined);
  assert.ok(!JSON.stringify(t.events).includes('실패 https'), '예외 문구(요청 주소)를 남기지 않는다');
});

test('상태 확인: 키가 없어도 학교가 있으면 한 번씩 부르고, 시간표는 등록 여부에 따라 공용 키 중계 또는 등록 필요로 보인다', () => {
  const t = open(SCHOOL_ONLY);
  t.run('menuNeisStatus()');
  assert.equal(t.fetched.length, 2);
  assert.ok(t.fetched.every((u) => !u.includes('KEY=')));
  assert.match(statusAlert(t).msg, /인증키: 없음 \(선택: 보통 필요 없습니다/);
  assert.match(statusAlert(t).msg, /급식 요청: 정상/);
  assert.match(statusAlert(t).msg, /주간 시간표: 나오지 않음 \(학교 등록이 필요합니다/);
  const r = open({ ...SCHOOL_ONLY, props: { ...SCHOOL_ONLY.props, DIRECTORY_CODE: SCHOOL } });
  r.run('menuNeisStatus()');
  assert.match(statusAlert(r).msg, /주간 시간표: 개발자 공용 키로 가져옴/);
  assert.equal(relayFetches(r).length, 0, '상태 확인은 목록 서비스를 부르지 않는다');
  const k = open({ props: { DIRECTORY_CODE: SCHOOL } });
  k.run('menuNeisStatus()');
  assert.match(statusAlert(k).msg, /주간 시간표: 학교 인증키로 가져옴/);
});

test('`NEIS 설정 지우기`를 했으면 boardInfo가 등록한 학교로 다시 채우지 않는다. 학교를 직접 고르면(인증키 넣기) 다시 나온다', () => {
  const t = open({ props: { DIRECTORY_CODE: SCHOOL }, answers: { alerts: ['YES'], prompts: [{ button: 'OK', text: KEY }, { button: 'OK', text: '가나다' }, { button: 'OK', text: '1' }] } });
  t.run('menuNeisClear()');
  assert.equal(t.props.SCHOOL_INFO_OFF, '1');
  assert.deepEqual(t.info(), { ok: true, configured: false, apiVersion: 1 });
  assert.equal(schoolFetches(t).length, 0, '등록 기록으로 찾지 않는다');
  t.run('menuNeisSetup()');
  assert.equal(t.props.SCHOOL_INFO_OFF, undefined);
  assert.equal(t.info().configured, true);
});

// ---- 연간 학사일정: D-day 방울 쪽 (2026-12-31 결정, docs/design-board-pages.md 3장) ----
// 가상의 한 해: 토요휴업일(버림), 여러 날 이어지는 방학(한 덩어리), 하루짜리 행사들
const YEAR_ROWS = (() => {
  const rows = [];
  const add = (ymd, name) => rows.push({ AA_YMD: ymd, EVENT_NM: name });
  add('20261212', '토요휴업일'); add('20261219', '토요휴업일'); add('20261226', '토요휴업일');
  add('20261218', '가명 체육대회');
  for (const d of ['20261228', '20261229', '20261230', '20261231', '20270104', '20270105']) add(d, '가명 겨울방학');
  add('20270106', '가명 종업식'); add('20270302', '가명 입학식'); add('20270427', '가명 중간고사');
  add('20270311', '가명 학부모총회'); add('20270320', '가명 과학의 날'); add('20270401', '가명 식목 행사'); add('20270505', '가명 어린이날'); add('20270515', '가명 스승의 날');
  return rows.sort((a, b) => (a.AA_YMD < b.AA_YMD ? -1 : 1));
})();
const yearCalls = (t) => t.yearFetched.map((u) => new URL(u).searchParams);

test('연간 학사일정(키 없음): boardInfo가 NEIS를 새로 받을 때 3번까지 이어 받고, 정리 작업이 끝까지 모은다', () => {
  const t = open({ ...SCHOOL_ONLY, responses: { year: keylessSchedule(YEAR_ROWS) } });
  const first = t.info();
  assert.equal(t.yearFetched.length, 3, 'boardInfo는 3번까지만 (호출을 오래 막지 않게)');
  assert.deepEqual(yearCalls(t).map((q) => q.get('AA_FROM_YMD')), [TODAY, '20261228', '20270104'], '잘린 마지막 날짜부터 다시');
  assert.ok(yearCalls(t).every((q) => q.get('AA_TO_YMD') === '20270628' && !q.has('KEY')));
  const mid = t.info();
  assert.deepEqual(first.yearEvents, mid.yearEvents, '받은 만큼 이번 응답에 바로 실린다');
  assert.deepEqual(mid.yearEvents.map((e) => e.title), ['가명 체육대회', '가명 겨울방학', '가명 종업식', '가명 입학식'], '받은 날짜까지만 (토요휴업일은 버림)');
  assert.equal(t.yearFetched.length, 3, '캐시가 있으면 더 받지 않는다');
  t.run('cleanupCalls()');
  const done = t.info();
  assert.deepEqual(done.yearEvents.map((e) => e.title), ['가명 체육대회', '가명 겨울방학', '가명 종업식', '가명 입학식', '가명 학부모총회', '가명 과학의 날', '가명 식목 행사', '가명 중간고사', '가명 어린이날', '가명 스승의 날']);
  assert.deepEqual(done.yearEvents[1], { ymd: '20261228', end: '20270105', title: '가명 겨울방학' }, '방학은 한 덩어리');
  assert.deepEqual(yearCalls(t).map((q) => q.get('AA_FROM_YMD')).slice(3), ['20270311', '20270505'], '정리 작업이 이어 받는다');
  const n = t.yearFetched.length;
  t.run('cleanupCalls()');
  assert.equal(t.yearFetched.length, n, '오늘 다 모았으면 다시 부르지 않는다');
  assert.ok(Buffer.byteLength(t.props.NEIS_YEAR, 'utf8') <= 8500);
  for (const secret of [OFFICE, TOKEN]) assert.ok(!t.props.NEIS_YEAR.includes(secret));
});

test('연간 학사일정(키 있음): 200일 범위를 1000행으로 한 번에 받는다', () => {
  const t = open({ responses: { year: keylessSchedule(YEAR_ROWS) } });
  t.info();
  assert.equal(t.yearFetched.length, 1);
  const q = yearCalls(t)[0];
  assert.equal(q.get('pSize'), '1000');
  assert.equal(q.get('AA_FROM_YMD'), TODAY);
  assert.equal(q.get('AA_TO_YMD'), '20270628');
  assert.equal(t.info().yearEvents.length, 10);
});

test('연간 학사일정: 날이 바뀌면 다시 모으고, 그동안은 앞서 모은 것을 보인다. 지난 일정은 빠진다', () => {
  const t = open({ responses: { year: keylessSchedule(YEAR_ROWS) } });
  t.info();
  t.clock.now = '2026-12-20T01:00:00.000Z'; // 한국 시간 12월 20일
  t.responses.year = 'throw';
  const res = t.info();
  assert.equal(t.yearFetched.length, 2, '날이 바뀌어 다시 부른다');
  assert.equal(res.info.meals.status, 'ok', '연간 일정이 실패해도 급식·일정은 그대로');
  assert.deepEqual(t.info().yearEvents.map((e) => e.title).slice(0, 3), ['가명 겨울방학', '가명 종업식', '가명 입학식'], '앞서 모은 것(지난 체육대회 빼고)');
  assert.equal(t.info().yearEvents.length, 9);
});

test('연간 학사일정: 학교를 지우면(NEIS 설정 지우기) 모은 것도 지운다. NEIS 설정이 없으면 칸이 없다', () => {
  const t = open({ responses: { year: keylessSchedule(YEAR_ROWS) }, answers: { 'NEIS 설정을 지울까요?': 'YES' } });
  t.info();
  assert.ok(t.props.NEIS_YEAR);
  t.run('menuNeisClear()');
  assert.equal(t.props.NEIS_YEAR, undefined);
  const off = open({ configured: false });
  assert.equal(off.info().yearEvents, undefined);
  off.run('cleanupCalls()');
  assert.equal(off.yearFetched.length, 0, '학교가 없으면 정리 작업도 부르지 않는다');
});

test('연간 학사일정: 정리 작업이 이미 모으는 중이면(캐시 표시) 겹쳐 돌지 않는다', () => {
  const t = open({ ...SCHOOL_ONLY, responses: { year: keylessSchedule(YEAR_ROWS) } });
  t.cache.NEIS_YEAR_BUSY = '1';
  t.run('cleanupCalls()');
  assert.equal(t.yearFetched.length, 0);
  delete t.cache.NEIS_YEAR_BUSY;
  t.run('cleanupCalls()');
  assert.ok(t.yearFetched.length > 0);
  assert.equal(t.cache.NEIS_YEAR_BUSY, undefined, '끝나면 표시를 지운다');
});
