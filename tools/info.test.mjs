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
const KEY_ERR = { RESULT: { CODE: 'ERROR-290', MESSAGE: '인증키가 유효하지 않습니다.' } };

// responses: { meal, schedule } 각각 객체, { code, body }, 또는 'throw'
function env({ configured = true, responses = {}, now = NOW, ...opts } = {}) {
  const r = { meal: MEAL_OK, schedule: SCHED_OK, school: SCHOOLS([SROW()]), ...responses };
  const props = { BOARD_TOKEN_HASH: HASH, ...(configured ? { NEIS_API_KEY: KEY, NEIS_OFFICE_CODE: OFFICE, NEIS_SCHOOL_CODE: SCHOOL } : {}), ...(opts.props ?? {}) };
  const t = setup({
    ...opts,
    props,
    fetchHandler: (url) => {
      const which = url.includes('mealServiceDietInfo') ? 'meal' : url.includes('schoolInfo') ? 'school' : 'schedule';
      const x = t.responses[which];
      if (x === 'throw') throw new Error('실패 ' + url); // 진짜 예외는 요청 주소(키 포함)를 담을 수 있다
      return x && x.code !== undefined ? x : { code: 200, body: x };
    },
  });
  t.responses = r;
  t.clock = { now };
  return t;
}
function open(opts) {
  const t = env(opts);
  t.sandbox.__clock = t.clock;
  t.run('nowIso_ = () => __clock.now');
  t.info = (token = TOKEN) => plain(t.run('(x) => boardInfo(x)')(token));
  return t;
}
const mealFetches = (t) => t.fetched.filter((u) => u.includes('mealServiceDietInfo')).length;

test('설정이 없으면 configured: false이고 NEIS를 부르지 않는다', () => {
  const t = open({ configured: false });
  assert.deepEqual(t.info(), { ok: true, configured: false });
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

test('보드 응답에 학생 정보 자리가 없다 (키는 info, meals, events뿐)', () => {
  const res = open().info();
  assert.deepEqual(Object.keys(res).sort(), ['configured', 'info', 'ok']);
  assert.deepEqual(Object.keys(res.info).sort(), ['events', 'meals', 'ymd']);
});

test('boardInfo는 시트(학생·호출)를 건드리지 않는다', () => {
  const t = open();
  t.ss.getSheetByName = () => { throw new Error('시트를 읽으면 안 된다'); };
  assert.equal(t.info().ok, true);
});

// ---- 시트 메뉴 ----
const answers = (...texts) => ({ prompts: texts.map((text) => (text === null ? { button: 'CANCEL', text: '' } : { button: 'OK', text })) });

const schoolFetches = (t) => t.fetched.filter((u) => u.includes('schoolInfo'));
const others = [SROW({ ATPT_OFCDC_SC_CODE: 'Y88', ATPT_OFCDC_SC_NM: '다른교육청', SD_SCHUL_CODE: '7000002', ORG_RDNMA: '다른시 가구 나로 3' })];
const neisProps = (t) => Object.keys(t.props).filter((k) => k.startsWith('NEIS_'));

test('설정 메뉴: 키, 학교 이름, 번호를 받아 NEIS가 준 코드를 저장하고 안내창에는 키를 보이지 않는다', () => {
  const t = open({ configured: false, answers: answers(KEY, '가나다', '1') });
  t.run('menuNeisSetup()');
  assert.equal(t.props.NEIS_OFFICE_CODE, OFFICE);
  assert.equal(t.props.NEIS_SCHOOL_CODE, SCHOOL);
  assert.equal(t.props.NEIS_API_KEY, KEY);
  assert.equal(t.prompts.length, 3);
  assert.equal(t.alerts.at(-1).title, 'NEIS 설정을 저장했습니다');
  assert.match(t.alerts.at(-1).msg, /가나다초등학교/);
  const q = new URL(schoolFetches(t)[0]).searchParams;
  assert.equal(q.get('SCHUL_NM'), '가나다');
  assert.equal(q.get('pSize'), '10');
  for (const text of [JSON.stringify(t.alerts), JSON.stringify(t.prompts), JSON.stringify(t.events)]) assert.ok(!text.includes(KEY));
  assert.equal(t.info().configured, true, '저장 뒤 바로 쓸 수 있다');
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

test('설정 메뉴: 이미 키가 있으면 키를 묻지 않고, 코드를 바꾸면 캐시를 비운다', () => {
  const t = open({ responses: { school: SCHOOLS([SROW(), ...others]) }, answers: answers('가나다', '2') });
  t.info();
  assert.ok(t.cache.NEIS_INFO);
  t.run('menuNeisSetup()');
  assert.equal(t.prompts.length, 2, '키 입력창이 없다');
  assert.ok(!/인증키/.test(t.prompts[0].title + t.prompts[0].msg), '이미 저장된 키는 묻지 않는다');
  assert.equal(t.props.NEIS_API_KEY, KEY);
  assert.equal(t.props.NEIS_OFFICE_CODE, 'Y88');
  assert.equal(t.props.NEIS_SCHOOL_CODE, '7000002');
  assert.equal(t.cache.NEIS_INFO, undefined);
  assert.ok(!JSON.stringify(t.prompts).includes(KEY), '현재 키를 입력창에 보여 주지 않는다');
  assert.ok(schoolFetches(t)[0].includes(KEY), '저장된 키로 조회한다');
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

test('설정 메뉴: 저장된 키가 틀려도 키를 보이지 않고 지우고 다시 하라고 안내한다', () => {
  const t = open({ responses: { school: KEY_ERR }, answers: answers('가나다') });
  t.run('menuNeisSetup()');
  assert.match(t.alerts.at(-1).msg, /NEIS 설정 지우기/);
  assert.equal(t.props.NEIS_OFFICE_CODE, OFFICE, '기존 설정은 그대로');
  assert.ok(!JSON.stringify(t.alerts).includes(KEY));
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
  assert.deepEqual(t.info(), { ok: true, configured: false });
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
