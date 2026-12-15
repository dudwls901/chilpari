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
const KEY_ERR = { RESULT: { CODE: 'ERROR-290', MESSAGE: '인증키가 유효하지 않습니다.' } };

// responses: { meal, schedule } 각각 객체, { code, body }, 또는 'throw'
function env({ configured = true, responses = {}, now = NOW, ...opts } = {}) {
  const r = { meal: MEAL_OK, schedule: SCHED_OK, ...responses };
  const props = { BOARD_TOKEN_HASH: HASH, ...(configured ? { NEIS_API_KEY: KEY, NEIS_OFFICE_CODE: OFFICE, NEIS_SCHOOL_CODE: SCHOOL } : {}), ...(opts.props ?? {}) };
  const t = setup({
    ...opts,
    props,
    fetchHandler: (url) => {
      const which = url.includes('mealServiceDietInfo') ? 'meal' : 'schedule';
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

test('설정 메뉴: 교육청·학교 코드·키를 Script Properties에 저장하고 안내창에는 키를 보이지 않는다', () => {
  const t = open({ configured: false, answers: answers(OFFICE, SCHOOL, KEY) });
  t.run('menuNeisSetup()');
  assert.equal(t.props.NEIS_OFFICE_CODE, OFFICE);
  assert.equal(t.props.NEIS_SCHOOL_CODE, SCHOOL);
  assert.equal(t.props.NEIS_API_KEY, KEY);
  assert.equal(t.prompts.length, 3);
  assert.equal(t.alerts.at(-1).title, 'NEIS 설정을 저장했습니다');
  for (const text of [JSON.stringify(t.alerts), JSON.stringify(t.prompts), JSON.stringify(t.events)]) assert.ok(!text.includes(KEY));
  assert.equal(t.info().configured, true, '저장 뒤 바로 쓸 수 있다');
});

test('설정 메뉴: 이미 키가 있으면 키를 비워 두어 그대로 둘 수 있다, 코드를 바꾸면 캐시를 비운다', () => {
  const t = open({ answers: answers('B10', '1111111', '') });
  t.info();
  assert.ok(t.cache.NEIS_INFO);
  t.run('menuNeisSetup()');
  assert.equal(t.props.NEIS_API_KEY, KEY);
  assert.equal(t.props.NEIS_OFFICE_CODE, 'B10');
  assert.equal(t.props.NEIS_SCHOOL_CODE, '1111111');
  assert.equal(t.cache.NEIS_INFO, undefined);
  assert.ok(!JSON.stringify(t.prompts).includes(KEY), '현재 키를 입력창에 보여 주지 않는다');
});

test('설정 메뉴: 모양이 틀린 값, 취소, 키 없음은 아무것도 저장하지 않는다', () => {
  const cases = [answers('b10', SCHOOL, KEY), answers(OFFICE, '123', KEY), answers(OFFICE, SCHOOL, '짧음'), answers(OFFICE, SCHOOL, ''), answers(null), answers(OFFICE, null), answers(OFFICE, SCHOOL, null)];
  for (const a of cases) {
    const t = open({ configured: false, answers: a });
    t.run('menuNeisSetup()');
    assert.deepEqual(Object.keys(t.props).filter((k) => k.startsWith('NEIS_')), [], JSON.stringify(a));
  }
  const t = open({ configured: false, answers: answers(OFFICE, SCHOOL, '짧음') });
  t.run('menuNeisSetup()');
  assert.ok(!JSON.stringify(t.alerts).includes('짧음'), '틀린 키도 안내창에 되풀이하지 않는다');
});

test('설정 메뉴: 편집자가 아니면 거부하고 아무것도 저장하지 않는다', () => {
  const t = open({ configured: false, email: 'other@example.com', answers: answers(OFFICE, SCHOOL, KEY) });
  t.run('menuNeisSetup()');
  assert.equal(t.props.NEIS_API_KEY, undefined);
  assert.equal(t.prompts.length, 0);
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
  const added = ['boardInfo', 'menuNeisSetup', 'menuNeisClear'];
  for (const g of Object.keys(t.sandbox).filter((k) => typeof t.sandbox[k] === 'function' && /^(neis|boardInfo|menuNeis)/.test(k))) {
    assert.ok(added.includes(g) || g.endsWith('_'), g);
  }
  for (const h of ['neisConfig_', 'neisInfoFor_', 'neisFetchParsed_', 'neisClearCache_']) assert.equal(t.run(`typeof ${h}`), 'function');
});
