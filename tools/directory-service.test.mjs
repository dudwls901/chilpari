// 운영자 공개 학교 목록 서비스(directory/*.js)를 가짜 Apps Script로 시험한다 (fake-apps-script.mjs).
// 학교 이름은 가상(샘플중학교), 서버 주소는 모양만 맞춘 가짜 값이다. 진짜 Apps Script에서 도는지는 사람이 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeSheet, plain, setup } from './fake-apps-script.mjs';

const DIR = new URL('../directory/', import.meta.url);
const COLUMNS = ['NEIS 학교 코드', '학교명', '교육청', '학교급', '서버 주소', '상태', '등록 시각', '마지막 확인 시각', '등록 비밀 해시'];
const url = (c) => 'https://script.google.com/macros/s/' + c.repeat(40) + '/exec';
const U1 = url('A');
const U2 = url('B');
const NEIS_KEY = 'k'.repeat(24);
const OWNER = 'operator@example.com';
const nonce = (c) => c.repeat(32);

const neisRow = (code, name = '샘플중학교') => ({ ATPT_OFCDC_SC_CODE: 'Z99', ATPT_OFCDC_SC_NM: 'OO교육청', SD_SCHUL_CODE: code, SCHUL_NM: name, SCHUL_KND_SC_NM: '중학교', ORG_RDNMA: '가상시 나구 다로 1' });
const neisOk = (rows) => ({ schoolInfo: [{ head: [{ list_total_count: rows.length }, { RESULT: { CODE: 'INFO-000' } }] }, { row: rows }] });

// servers: 주소 → 그 서버가 들고 있는 확인값 (listcheck에 답하는 학교 서버 흉내)
function make({ servers = {}, props = { NEIS_API_KEY: NEIS_KEY }, neis = (u) => neisOk([neisRow(new URL(u).searchParams.get('SD_SCHUL_CODE') ?? '1234567')]), rows = [], email = OWNER, answers } = {}) {
  const sheet = fakeSheet('학교', { header: COLUMNS, data: rows, stripQuote: true });
  const t = setup({
    dir: DIR,
    sheets: [sheet],
    props,
    email,
    owner: OWNER,
    answers,
    fetchHandler: (u) => {
      if (u.startsWith('https://open.neis.go.kr/')) return { code: 200, body: neis(u) };
      const m = u.match(/^(https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec)\?page=listcheck&n=([0-9a-f]+)$/);
      if (m && Object.hasOwn(servers, m[1])) return { code: 200, body: servers[m[1]] === m[2] ? `chilpari-listcheck:${m[2]}` : 'chilpari-listcheck:no' };
      throw new Error('닿지 않는 주소 (시험용)');
    },
  });
  t.run("nowMs_ = () => Date.UTC(2026, 11, 22, 0, 0, 0)");
  const post = (body) => JSON.parse(t.run(`doPost(${JSON.stringify({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } })})`).text);
  const get = (param) => JSON.parse(t.run(`doGet(${JSON.stringify({ parameter: param })})`).text);
  const rowsNow = () => plain(sheet.cells.slice(1).filter(Boolean));
  return { t, sheet, post, get, rowsNow };
}

test('GET: 검색어가 없으면 배포 확인용 응답', () => {
  const { get } = make();
  assert.deepEqual(get({}), { ok: true, service: 'chilpari-directory' });
});

test('등록 → 공개, 비밀 발급, 검색에 나옴 (비밀 해시·주인 정보는 검색에 없다)', () => {
  const { post, get, rowsNow, t } = make({ servers: { [U1]: nonce('a') } });
  const r = post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') });
  assert.equal(r.ok, true);
  assert.equal(r.state, 'public');
  assert.deepEqual(r.school, { code: '1234567', name: '샘플중학교', region: 'OO교육청', kind: '중학교' });
  assert.match(r.secret, /^[0-9a-f]{64}$/);
  const rows = rowsNow();
  assert.equal(rows.length, 1);
  assert.equal(rows[0][5], '공개');
  assert.equal(rows[0][4], "'" + U1);
  assert.ok(!JSON.stringify(rows).includes(r.secret), '시트에는 비밀 평문이 없다');
  // 확인 요청은 학교 서버 주소에 ?page=listcheck&n=<확인값>
  assert.ok(t.fetched.includes(`${U1}?page=listcheck&n=${nonce('a')}`));
  const s = get({ q: '샘플' });
  assert.deepEqual(s, { ok: true, schools: [{ code: '1234567', name: '샘플중학교', region: 'OO교육청', kind: '중학교', url: U1 }], more: false });
  assert.ok(!JSON.stringify(s).match(/[0-9a-f]{64}/), '검색 응답에 해시가 없다');
});

test('확인 콜백이 다른 값을 주면 check_failed, 시트에 쓰지 않는다', () => {
  const { post, rowsNow } = make({ servers: { [U1]: nonce('b') } });
  assert.deepEqual(post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') }), { ok: false, error: 'check_failed' });
  assert.deepEqual(rowsNow(), []);
});

test('닿지 않는 서버 주소도 check_failed', () => {
  const { post } = make();
  assert.deepEqual(post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') }), { ok: false, error: 'check_failed' });
});

test('중복 학교: 같은 코드에 다른 주소가 비밀 없이 오면 보류(검색에 안 나옴), 비밀이 맞으면 주소 바꿈', () => {
  const servers = { [U1]: nonce('a'), [U2]: nonce('b') };
  const { post, get, rowsNow } = make({ servers });
  const first = post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') });
  const pending = post({ action: 'register', code: '1234567', url: U2, nonce: nonce('b') });
  assert.equal(pending.state, 'pending');
  assert.match(pending.secret, /^[0-9a-f]{64}$/, '보류 학교도 비밀을 받는다(운영자 승인 뒤 쓰도록)');
  assert.deepEqual(get({ q: '샘플중' }).schools.map((s) => s.url), [U1]);
  assert.deepEqual(rowsNow().map((r) => r[5]), ['공개', '보류']);
  const moved = post({ action: 'register', code: '1234567', url: U2, nonce: nonce('b'), secret: first.secret });
  assert.equal(moved.state, 'updated');
  assert.equal(moved.secret, undefined, '주소만 바꾸면 비밀은 그대로');
  assert.deepEqual(get({ q: '샘플중' }).schools.map((s) => s.url), [U2]);
});

test('같은 주소가 다른 학교 코드로 공개돼 있으면 url_taken', () => {
  const { post } = make({ servers: { [U1]: nonce('a') } });
  post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') });
  assert.deepEqual(post({ action: 'register', code: '7654321', url: U1, nonce: nonce('a') }), { ok: false, error: 'url_taken' });
});

test('해제: 비밀이 맞으면 해제, 검색에서 빠진다. 틀리면 bad_secret', () => {
  const { post, get, rowsNow } = make({ servers: { [U1]: nonce('a') } });
  const r = post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') });
  assert.deepEqual(post({ action: 'unregister', code: '1234567', secret: 'f'.repeat(64) }), { ok: false, error: 'bad_secret' });
  assert.deepEqual(post({ action: 'unregister', code: '1234567', secret: r.secret }), { ok: true, state: 'removed' });
  assert.deepEqual(get({ q: '샘플' }).schools, []);
  assert.equal(rowsNow()[0][5], '해제');
  assert.deepEqual(post({ action: 'unregister', code: '1234567', secret: r.secret }), { ok: false, error: 'not_found' });
});

test('빈도 제한: 같은 코드 하루 5번 넘으면 busy (실패한 시도도 센다)', () => {
  const { post, t } = make({ servers: { [U1]: nonce('b') } });
  for (let i = 0; i < 5; i++) assert.equal(post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') }).error, 'check_failed');
  assert.deepEqual(post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') }), { ok: false, error: 'busy' });
  assert.equal(t.props.RATE_W_20261222_1234567, '5');
  // 다른 날이 되면 다시 되고, 지난 날의 계수는 지운다
  t.run("nowMs_ = () => Date.UTC(2026, 11, 23, 0, 0, 0)");
  assert.equal(post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') }).error, 'check_failed');
  assert.equal(t.props.RATE_W_20261222_1234567, undefined);
});

test('neisSearch: 후보를 주고 코드별로 캐시한다. 이어지는 등록은 NEIS를 다시 부르지 않는다', () => {
  const { post, t } = make({ servers: { [U1]: nonce('a') }, neis: () => neisOk([neisRow('1234567'), neisRow('7654321', '샘플여자중학교')]) });
  const r = post({ action: 'neisSearch', q: '샘플' });
  assert.deepEqual(r, { ok: true, status: 'ok', schools: [
    { code: '1234567', name: '샘플중학교', region: 'OO교육청', kind: '중학교', address: '가상시 나구 다로' },
    { code: '7654321', name: '샘플여자중학교', region: 'OO교육청', kind: '중학교', address: '가상시 나구 다로' },
  ] });
  const neisCalls = () => t.fetched.filter((u) => u.startsWith('https://open.neis.go.kr/')).length;
  assert.equal(neisCalls(), 1);
  post({ action: 'register', code: '7654321', url: U1, nonce: nonce('a') });
  assert.equal(neisCalls(), 1);
  assert.deepEqual(post({ action: 'neisSearch', q: '샘' }), { ok: false, error: 'bad_request' });
});

test('NEIS: 키가 없거나 NEIS가 실패하면 neis_error, 없는 학교면 not_found', () => {
  assert.deepEqual(make({ props: {} }).post({ action: 'neisSearch', q: '샘플' }), { ok: false, error: 'neis_error' });
  assert.deepEqual(make({ neis: () => ({ RESULT: { CODE: 'ERROR-290' } }) }).post({ action: 'neisSearch', q: '샘플' }), { ok: false, error: 'neis_error' });
  assert.deepEqual(make({ neis: () => ({ RESULT: { CODE: 'INFO-200' } }) }).post({ action: 'neisSearch', q: '샘플' }), { ok: true, status: 'empty', schools: [] });
  const { post } = make({ servers: { [U1]: nonce('a') }, neis: () => ({ RESULT: { CODE: 'INFO-200' } }) });
  assert.deepEqual(post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') }), { ok: false, error: 'not_found' });
});

test('잘못된 요청은 bad_request / bad_url', () => {
  const { post } = make();
  assert.deepEqual(post('not json'), { ok: false, error: 'bad_request' });
  assert.deepEqual(post({ action: 'nope' }), { ok: false, error: 'bad_request' });
  assert.deepEqual(post({ action: 'register', code: '1234567', url: 'https://example.com/exec', nonce: nonce('a') }), { ok: false, error: 'bad_url' });
  assert.deepEqual(post(JSON.stringify({ action: 'neisSearch', q: 'x'.repeat(3000) })), { ok: false, error: 'bad_request' });
});

test('검색: 짧은 검색어는 bad_request, 캐시가 사라져도 시트에서 다시 만든다', () => {
  const { post, get, t } = make({ servers: { [U1]: nonce('a') } });
  post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') });
  assert.deepEqual(get({ q: '샘' }), { ok: false, error: 'bad_request' });
  for (const k of Object.keys(t.cache)) delete t.cache[k];
  assert.equal(get({ q: '샘플' }).schools.length, 1);
  assert.ok(t.cache.IDX_META, '다시 만든 캐시를 둔다');
});

test('운영자 메뉴: 보류 승인 → 보류가 공개, 예전 공개는 해제, 검색 주소가 바뀐다', () => {
  const servers = { [U1]: nonce('a'), [U2]: nonce('b') };
  const { post, get, rowsNow, t } = make({ servers, answers: { prompts: [{ button: 'OK', text: '3' }] } });
  post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') });
  post({ action: 'register', code: '1234567', url: U2, nonce: nonce('b') });
  t.run('menuDirApprove()');
  assert.equal(t.alerts.at(-1).title, '승인했습니다');
  assert.deepEqual(rowsNow().map((r) => r[5]), ['해제', '공개']);
  assert.deepEqual(get({ q: '샘플' }).schools.map((s) => s.url), [U2]);
});

test('운영자 메뉴: 시트 주인이 아니면 거부한다', () => {
  const { t } = make({ email: 'someone@example.com' });
  t.run('menuDirRebuild()');
  assert.match(t.alerts[0].msg, /주인만/);
});

test('운영자 메뉴: onOpen 항목과 초기화', () => {
  const t = setup({ dir: DIR, email: OWNER, owner: OWNER });
  t.run('onOpen()');
  assert.deepEqual(t.menus[0].items.map((i) => i[1]), ['menuDirInit', 'menuDirNeisKey', 'menuDirPending', 'menuDirApprove', 'menuDirRebuild']);
  t.run('menuDirInit()');
  const sheet = t.ss.getSheetByName('학교');
  assert.deepEqual(plain(sheet.log.values[0].v), [COLUMNS]);
  assert.equal(sheet.log.frozen, 1);
});

test('운영자 메뉴: NEIS 인증키는 모양이 맞을 때만 저장하고 안내창에 다시 보이지 않는다', () => {
  const t = setup({ dir: DIR, email: OWNER, owner: OWNER, answers: { prompts: [{ button: 'OK', text: 'bad key!' }, { button: 'OK', text: NEIS_KEY }] } });
  t.run('menuDirNeisKey()');
  assert.equal(t.props.NEIS_API_KEY, undefined);
  t.run('menuDirNeisKey()');
  assert.equal(t.props.NEIS_API_KEY, NEIS_KEY);
  assert.ok(!JSON.stringify(t.alerts).includes(NEIS_KEY));
});

// ---------- 주간 시간표 중계 (2026-12-31 결정, core/neis-relay.js) ----------
const W = '20261221'; // nowMs_(2026-12-22 한국 9시, 화)가 든 주의 월요일
const TT_BODY = { action: 'timetable', code: '1234567', grade: 2, klass: 3, week: W };
const ttRows = (u) => ({ misTimetable: [{ head: [{ list_total_count: 2 }, { RESULT: { CODE: 'INFO-000' } }] }, { row: [
  { ALL_TI_YMD: new URL(u).searchParams.get('TI_FROM_YMD'), PERIO: '1', ITRT_CNTNT: '가명국어' },
  { ALL_TI_YMD: new URL(u).searchParams.get('TI_FROM_YMD'), PERIO: '2', ITRT_CNTNT: '가명수학' },
] }] });
// 학교기본정보와 시간표를 주소로 가른다
const neisBoth = (tt = ttRows) => (u) => (u.includes('/schoolInfo') ? neisOk([neisRow(new URL(u).searchParams.get('SD_SCHUL_CODE') ?? '1234567')]) : tt(u));
function registered(opts = {}) {
  const m = make({ servers: { [U1]: nonce('a') }, neis: neisBoth(opts.tt), ...opts });
  assert.equal(m.post({ action: 'register', code: '1234567', url: U1, nonce: nonce('a') }).state, 'public');
  m.t.fetched.length = 0;
  return m;
}
const ttFetches = (t) => t.fetched.filter((u) => u.includes('Timetable'));

test('시간표 중계: 공개 등록된 학교면 운영자 키로 그 주를 가져와 시간표 칸만 준다', () => {
  const { post, t } = registered();
  const r = post(TT_BODY);
  assert.deepEqual(r, { ok: true, status: 'ok', weekStartYmd: W, days: [
    { ymd: W, periods: [{ period: 1, subject: '가명국어' }, { period: 2, subject: '가명수학' }] },
    ...['20261222', '20261223', '20261224', '20261225'].map((ymd) => ({ ymd, periods: [] })),
  ] });
  const q = new URL(ttFetches(t)[0]).searchParams;
  assert.equal(new URL(ttFetches(t)[0]).pathname, '/hub/misTimetable', '학교급은 목록 항목 값(중학교)');
  assert.equal(q.get('KEY'), NEIS_KEY);
  assert.equal(q.get('ATPT_OFCDC_SC_CODE'), 'Z99', '교육청 코드는 NEIS 학교기본정보에서');
  assert.equal(q.get('SD_SCHUL_CODE'), '1234567');
  assert.equal(q.get('GRADE'), '2');
  assert.equal(q.get('CLASS_NM'), '3');
  assert.equal(q.get('TI_FROM_YMD'), W);
  assert.ok(!JSON.stringify(r).includes(NEIS_KEY) && !JSON.stringify(t.events).includes(NEIS_KEY), '키는 응답·로그에 없다');
});

test('시간표 중계: 같은 학급·주는 캐시(NEIS 다시 안 부름), 교육청 코드도 캐시', () => {
  const { post, t } = registered();
  post(TT_BODY);
  const n = t.fetched.length;
  post(TT_BODY);
  assert.equal(t.fetched.length, n);
  post({ ...TT_BODY, klass: 4 });
  assert.equal(ttFetches(t).length, 2);
  assert.equal(t.fetched.filter((u) => u.includes('/schoolInfo')).length, 1, '교육청 코드는 한 번만 찾는다');
});

test('시간표 중계: 목록에 공개 등록되지 않은 학교는 not_registered이고 NEIS를 부르지 않는다', () => {
  const { post, t } = make({ neis: neisBoth() });
  assert.deepEqual(post(TT_BODY), { ok: false, error: 'not_registered' });
  assert.equal(t.fetched.length, 0);
});

test('시간표 중계: 모양·범위가 틀리면 bad_request (표)', () => {
  const { post, t } = registered();
  for (const bad of [{ ...TT_BODY, code: '123' }, { ...TT_BODY, grade: 0 }, { ...TT_BODY, week: '20261222' }, { ...TT_BODY, week: '20280103' }]) {
    assert.deepEqual(post(bad), { ok: false, error: 'bad_request' }, JSON.stringify(bad));
  }
  assert.equal(t.fetched.length, 0);
});

test('시간표 중계: NEIS 오류면 error와 코드, 그 학급·주만 5분 쉰다. 데이터 없음은 empty', () => {
  const { post, t } = registered({ tt: () => ({ RESULT: { CODE: 'ERROR-336', MESSAGE: '비밀 문구' } }) });
  assert.deepEqual(post(TT_BODY), { ok: true, status: 'error', code: 'ERROR-336' });
  const n = ttFetches(t).length;
  assert.deepEqual(post(TT_BODY), { ok: true, status: 'error' });
  assert.equal(ttFetches(t).length, n, '쉬는 동안 부르지 않는다');
  const e = registered({ tt: () => ({ RESULT: { CODE: 'INFO-200' } }) });
  assert.deepEqual(e.post(TT_BODY), { ok: true, status: 'empty', weekStartYmd: W });
});

test('시간표 중계: 운영자 키가 없으면 neis_error', () => {
  const { post, t } = registered();
  delete t.props.NEIS_API_KEY;
  assert.deepEqual(post(TT_BODY), { ok: false, error: 'neis_error' });
});

test('시간표 중계: 학교 하나 한 시간 빈도 제한을 넘으면 busy (캐시 적중은 세지 않는다)', () => {
  const { post, t } = registered();
  t.cache['TTR_2026122209_1234567'] = '150';
  assert.deepEqual(post(TT_BODY), { ok: false, error: 'busy' });
  delete t.cache['TTR_2026122209_1234567'];
  assert.equal(post(TT_BODY).status, 'ok');
  assert.equal(t.cache['TTR_2026122209_1234567'], '1');
  post(TT_BODY);
  assert.equal(t.cache['TTR_2026122209_1234567'], '1', '캐시 적중은 세지 않는다');
});

test('directory/appsscript.json: 시간대 Asia/Seoul, 웹앱은 나로 실행·익명 포함 모든 사용자', async () => {
  const { readFileSync } = await import('node:fs');
  const m = JSON.parse(readFileSync(new URL('appsscript.json', DIR), 'utf8'));
  assert.equal(m.timeZone, 'Asia/Seoul');
  assert.equal(m.runtimeVersion, 'V8');
  assert.deepEqual(m.webapp, { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' });
});
