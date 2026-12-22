// 학교 서버의 `학교 등록`·`학교 등록 해제` 메뉴와 ?page=listcheck (server/Directory.js)를 가짜 Apps Script로 시험한다.
// 목록 서비스 주소는 시험에서만 가짜 값으로 바꿔 불러온다(저장소의 DIRECTORY_URL은 빈 값). 학교는 가상(샘플중학교).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const fakeUrl = (c) => 'https://script.google.com/macros/s/' + c.repeat(40) + '/exec';
const DIR_URL = fakeUrl('D');
const SERVER_URL = fakeUrl('S');
// QR 연결 준비(pairReadiness_)가 실제로 통과하는 값: 모양이 맞는 교사 열쇠, 토큰 평문과 그 해시
const TEACHER_KEY = TEST_TEACHER_KEY;
const BOARD_TOKEN = 'a'.repeat(64);
const BOARD_HASH = createHash('sha256').update(BOARD_TOKEN).digest('hex');
const SECRET = 'c'.repeat(64);
const SCHOOL = { code: '1234567', name: '샘플중학교', region: 'OO교육청', kind: '중학교' };
// 저장소 값(빈 값이든 실제 주소든)을 시험에서만 가짜 주소 / 빈 값(자리표시)으로 바꿔 불러온다
const setDirectoryUrl = (v) => (src) => src.replace(/^const DIRECTORY_URL = '[^']*';/m, `const DIRECTORY_URL = '${v}';`);
const withDirectory = { 'Directory.js': setDirectoryUrl(DIR_URL) };
const withPlaceholder = { 'Directory.js': setDirectoryUrl('') };

// directory(body) → 목록 서비스의 답. 등록 때는 실제 목록처럼 이 서버의 ?page=listcheck를 불러 본다.
function make({ props = { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH }, prompts = [], alerts = [], directory = () => ({ ok: true }), neis = null, email = 'admin@example.com', patch = withDirectory, teacherKey = null } = {}) {
  const posts = [];
  const checks = [];
  let t;
  t = setup({
    props,
    email,
    teacherKey,
    serverUrl: SERVER_URL,
    patch,
    answers: { prompts, alerts },
    fetchHandler: (url, options) => {
      if (url.startsWith('https://open.neis.go.kr/')) return { code: 200, body: neis(url) };
      if (url !== DIR_URL) throw new Error('닿지 않는 주소 (시험용)');
      const body = JSON.parse(options.payload);
      posts.push(body);
      if (body.action === 'register') checks.push(t.run(`doGet(${JSON.stringify({ parameter: { page: 'listcheck', n: body.nonce } })})`).text);
      const r = directory(body);
      if (r === null) throw new Error('네트워크 없음 (시험용)');
      return { code: 200, body: r };
    },
  });
  return { t, posts, checks };
}

const searchOk = { ok: true, status: 'ok', schools: [{ ...SCHOOL, address: '가상시 나구 다로' }, { code: '7654321', name: '샘플여자중학교', region: 'OO교육청', kind: '중학교', address: '가상시' }] };
const answerFor = (reg) => (body) => (body.action === 'neisSearch' ? searchOk : reg(body));

test('저장소의 DIRECTORY_URL은 빈 값(자리표시) 또는 웹앱 주소이고 한 줄 형식이다 (앱 빌드가 이 줄을 읽는다)', () => {
  const src = readFileSync(new URL('../server/Directory.js', import.meta.url), 'utf8');
  assert.match(src.match(/^const DIRECTORY_URL = '([^']*)'; \/\/ gitleaks:allow/m)?.[1] ?? 'x', /^(|https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec)$/);
  assert.equal(src.match(/^const DIRECTORY_URL\b/gm).length, 1);
});

test('자리표시가 남아 있으면 "목록 서비스 준비 중"만 보이고 아무 데도 요청하지 않는다', () => {
  const { t } = make({ patch: withPlaceholder });
  t.run('menuDirectoryRegister()');
  assert.equal(t.alerts[0].title, '목록 서비스 준비 중');
  assert.deepEqual(t.fetched, []);
  t.run('menuDirectoryUnregister()');
  assert.equal(t.alerts[1].title, '목록 서비스 준비 중');
});

test('교사 열쇠가 없으면 등록을 막는다 (주소가 공개되기 전에 교사 화면을 잠근다)', () => {
  const { t } = make({ props: {} });
  t.run('menuDirectoryRegister()');
  assert.equal(t.alerts[0].title, '학교 등록 전에 준비가 필요합니다');
  assert.match(t.alerts[0].msg, /교사용 링크 복사/);
  assert.deepEqual(t.fetched, []);
});

test('연결 지점: pairReadiness_가 있으면 빠진 항목마다 안내하고 멈춘다, 준비되면 다음으로', () => {
  const stop = make();
  stop.t.run("globalThis.pairReadiness_ = function () { return { ok: false, missing: ['board_token', 'url'] }; }");
  stop.t.run('menuDirectoryRegister()');
  assert.deepEqual(stop.t.fetched, []);
  assert.match(stop.t.alerts[0].msg, /연결 코드 만들기/);
  assert.match(stop.t.alerts[0].msg, /웹앱 주소를 모릅니다/);
  assert.doesNotMatch(stop.t.alerts[0].msg, /교사용 링크가 아직 없습니다/);
  const go = make({ props: {}, prompts: [{ button: 'CANCEL' }] });
  go.t.run("globalThis.pairReadiness_ = function () { return { ok: true, missing: [] }; }");
  go.t.run('menuDirectoryRegister()');
  assert.equal(go.t.prompts[0].title, '학교 등록 1/3: 학교 이름', '준비 검사를 그 함수에 맡기고 다음으로 간다');
});

test('이름 → 후보 → 번호 → 확인 → 등록: 공개되면 비밀·코드를 저장하고 확인값은 지운다', () => {
  const { t, posts, checks } = make({
    prompts: [{ button: 'OK', text: ' 샘플 ' }, { button: 'OK', text: '1' }],
    directory: answerFor(() => ({ ok: true, state: 'public', school: SCHOOL, secret: SECRET })),
  });
  t.run('menuDirectoryRegister()');
  assert.deepEqual(posts[0], { action: 'neisSearch', q: '샘플' });
  assert.match(t.prompts[1].msg, /1\. 샘플중학교 \(중학교\) \/ OO교육청 \/ 가상시 나구 다로/);
  assert.equal(t.alerts[0].msg, '샘플중학교(OO교육청)를 공개 학교 목록에 올릴까요? 학교 이름과 이 서버 주소만 올라갑니다. 학생 정보와 연결 코드는 올라가지 않습니다.');
  const reg = posts[1];
  assert.deepEqual(Object.keys(reg).sort(), ['action', 'code', 'nonce', 'url']);
  assert.equal(reg.code, '1234567');
  assert.equal(reg.url, SERVER_URL);
  assert.match(reg.nonce, /^[0-9a-f]{32}$/);
  assert.deepEqual(checks, ['chilpari-listcheck:' + reg.nonce], '목록이 묻는 동안 이 서버가 확인값으로 답한다');
  assert.equal(t.props.DIRECTORY_SECRET, SECRET);
  assert.equal(t.props.DIRECTORY_CODE, '1234567');
  assert.equal(t.cache.DIR_NONCE, undefined, '끝나면 확인값을 지운다');
  assert.equal(t.alerts.at(-1).title, '등록했습니다');
  assert.ok(!JSON.stringify(t.alerts).includes(SECRET), '안내창에 등록 비밀이 없다');
  const sent = JSON.stringify(posts);
  for (const secret of [TEACHER_KEY, BOARD_HASH]) assert.ok(!sent.includes(secret), '교사 열쇠·토큰은 목록에 가지 않는다');
  // 끝난 뒤에는 같은 확인값으로 물어도 no
  assert.equal(t.run(`doGet(${JSON.stringify({ parameter: { page: 'listcheck', n: reg.nonce } })})`).text, 'chilpari-listcheck:no');
});

test('NEIS 설정이 있으면 이름을 묻지 않고 그 학교로 한다', () => {
  const neisJson = { schoolInfo: [{ head: [{ list_total_count: 1 }, { RESULT: { CODE: 'INFO-000' } }] }, { row: [{ ATPT_OFCDC_SC_CODE: 'Z99', ATPT_OFCDC_SC_NM: 'OO교육청', SD_SCHUL_CODE: '1234567', SCHUL_NM: '샘플중학교', SCHUL_KND_SC_NM: '중학교', ORG_RDNMA: '가상시' }] }] };
  const { t, posts } = make({
    props: { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, NEIS_API_KEY: 'k'.repeat(24), NEIS_OFFICE_CODE: 'Z99', NEIS_SCHOOL_CODE: '1234567' },
    neis: () => neisJson,
    directory: () => ({ ok: true, state: 'public', school: SCHOOL, secret: SECRET }),
  });
  t.run('menuDirectoryRegister()');
  assert.equal(t.prompts.length, 0);
  assert.deepEqual(posts.map((p) => p.action), ['register']);
  assert.equal(posts[0].code, '1234567');
  assert.equal(t.alerts.at(-1).title, '등록했습니다');
});

test('다시 등록: 같은 학교 코드면 저장된 비밀을 보내고, 다른 학교면 보내지 않는다', () => {
  for (const [savedCode, want] of [['1234567', SECRET], ['7654321', undefined]]) {
    const { t, posts } = make({
      props: { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, DIRECTORY_SECRET: SECRET, DIRECTORY_CODE: savedCode },
      prompts: [{ button: 'OK', text: '샘플' }, { button: 'OK', text: '1' }],
      directory: answerFor(() => ({ ok: true, state: 'updated', school: SCHOOL })),
    });
    t.run('menuDirectoryRegister()');
    assert.equal(posts[1].secret, want, savedCode);
    assert.equal(t.props.DIRECTORY_SECRET, SECRET, '새 비밀이 오지 않으면 저장된 것을 그대로 둔다');
    assert.equal(t.alerts.at(-1).title, '주소를 바꿨습니다');
  }
});

test('결과 문구 표: 보류, 확인 실패, 빈도 제한, 닿지 못함', () => {
  const rows = [
    [{ ok: true, state: 'pending', school: SCHOOL, secret: SECRET }, '운영자 확인 뒤 공개됩니다'],
    [{ ok: false, error: 'check_failed' }, '등록하지 못했습니다'],
    [{ ok: false, error: 'busy' }, '잠시 뒤 다시 시도해 주세요'],
    [null, '목록 서비스에 닿지 못했습니다'],
  ];
  for (const [answer, title] of rows) {
    const { t } = make({ prompts: [{ button: 'OK', text: '샘플' }, { button: 'OK', text: '1' }], directory: answerFor(() => answer) });
    t.run('menuDirectoryRegister()');
    assert.equal(t.alerts.at(-1).title, title, JSON.stringify(answer));
  }
});

test('확인에서 아니요를 누르면 등록 요청을 보내지 않는다', () => {
  const { t, posts } = make({ prompts: [{ button: 'OK', text: '샘플' }, { button: 'OK', text: '1' }], alerts: ['NO'], directory: answerFor(() => ({ ok: true })) });
  t.run('menuDirectoryRegister()');
  assert.deepEqual(posts.map((p) => p.action), ['neisSearch']);
});

test('후보 찾기: 짧은 이름, 결과 없음, 너무 많음, 잘못된 번호', () => {
  const cases = [
    [[{ button: 'OK', text: '샘' }], () => ({ ok: true }), '학교 이름을 확인해 주세요'],
    [[{ button: 'OK', text: '샘플' }], () => ({ ok: true, status: 'empty', schools: [] }), '찾은 학교가 없습니다'],
    [[{ button: 'OK', text: '샘플' }], () => ({ ok: true, status: 'too_many', schools: [] }), '학교가 너무 많습니다'],
    [[{ button: 'OK', text: '샘플' }], () => ({ ok: false, error: 'neis_error' }), '학교 정보를 가져오지 못했습니다'],
    [[{ button: 'OK', text: '샘플' }, { button: 'OK', text: '9' }], () => searchOk, '저장하지 않았습니다'],
  ];
  for (const [prompts, directory, title] of cases) {
    const { t, posts } = make({ prompts, directory });
    t.run('menuDirectoryRegister()');
    assert.equal(t.alerts.at(-1).title, title);
    assert.ok(!posts.some((p) => p.action === 'register'));
  }
});

test('편집자가 아니면 거부한다', () => {
  const { t } = make({ email: 'stranger@example.com' });
  t.run('menuDirectoryRegister()');
  assert.match(t.alerts[0].msg, /편집자만/);
  t.run('menuDirectoryUnregister()');
  assert.match(t.alerts[1].msg, /편집자만/);
});

test('해제: 기록이 없으면 안내만, 있으면 비밀로 해제하고 지운다', () => {
  const none = make();
  none.t.run('menuDirectoryUnregister()');
  assert.equal(none.t.alerts[0].title, '등록 기록이 없습니다');
  assert.deepEqual(none.posts, []);

  const { t, posts } = make({ props: { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, DIRECTORY_SECRET: SECRET, DIRECTORY_CODE: '1234567' }, directory: () => ({ ok: true, state: 'removed' }) });
  t.run('menuDirectoryUnregister()');
  assert.deepEqual(posts, [{ action: 'unregister', code: '1234567', secret: SECRET }]);
  assert.equal(t.props.DIRECTORY_SECRET, undefined);
  assert.equal(t.props.DIRECTORY_CODE, undefined);
  assert.equal(t.alerts.at(-1).title, '목록에서 내렸습니다');

  const bad = make({ props: { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, DIRECTORY_SECRET: SECRET, DIRECTORY_CODE: '1234567' }, directory: () => ({ ok: false, error: 'bad_secret' }) });
  bad.t.run('menuDirectoryUnregister()');
  assert.equal(bad.t.props.DIRECTORY_SECRET, SECRET, '실패하면 비밀을 남긴다');
  assert.equal(bad.t.alerts.at(-1).title, '해제하지 못했습니다');
});

test('?page=listcheck: 캐시의 확인값과 같을 때만 답한다', () => {
  const n = 'a'.repeat(32);
  const { t } = make();
  const ask = (param) => t.run(`doGet(${JSON.stringify({ parameter: param })})`).text;
  assert.equal(ask({ page: 'listcheck', n }), 'chilpari-listcheck:no');
  t.cache.DIR_NONCE = n;
  assert.equal(ask({ page: 'listcheck', n }), 'chilpari-listcheck:' + n);
  assert.equal(ask({ page: 'listcheck', n: 'b'.repeat(32) }), 'chilpari-listcheck:no');
  assert.equal(ask({ page: 'listcheck' }), 'chilpari-listcheck:no');
  assert.equal(t.cache.DIR_NONCE, n, '답해도 아무것도 바꾸지 않는다');
});
