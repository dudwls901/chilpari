// 학교 서버의 `학교 등록`·`학교 등록 해제` 메뉴와 ?page=listcheck (server/Directory.js)를 가짜 Apps Script로 시험한다.
// 목록 서비스 주소는 시험에서만 가짜 값으로 바꿔 불러온다(저장소의 DIRECTORY_URL은 빈 값). 학교는 가상(샘플중학교).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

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
// self(url) → 이 서버가 자기 웹앱 주소(getUrl())를 불렀을 때의 답 { code, body } (기본: 이 코드의 doGet이 답한다 = 최신 코드로 배포됨)
// live → 이 코드가 답하는 다른 웹앱 주소들(붙여 넣은 주소 등). 그 밖의 주소는 닿지 않는다(없어진 배포)
// NEIS 학교기본정보 흉내(키 없이 부른 것처럼 최대 5행, 전체 개수는 맞게). rows: 학교 행 목록. 이름 검색은 부분 일치, 코드 조회는 같은 코드.
const NEIS_ROW = (o = {}) => ({ ATPT_OFCDC_SC_CODE: 'Z99', ATPT_OFCDC_SC_NM: 'OO교육청', SD_SCHUL_CODE: '1234567', SCHUL_NM: '샘플중학교', SCHUL_KND_SC_NM: '중학교', ORG_RDNMA: '가상시 나구 다로 1', ...o });
const NEIS_TWO = [NEIS_ROW(), NEIS_ROW({ SD_SCHUL_CODE: '7654321', SCHUL_NM: '샘플여자중학교', ORG_RDNMA: '가상시' })];
const neisFake = (rows = NEIS_TWO, { total = null, fail = false } = {}) => (url) => {
  if (fail) return { RESULT: { CODE: 'ERROR-500', MESSAGE: '시험용' } };
  const q = new URL(url).searchParams;
  const hit = q.has('SD_SCHUL_CODE') ? rows.filter((r) => r.SD_SCHUL_CODE === q.get('SD_SCHUL_CODE')) : rows.filter((r) => r.SCHUL_NM.includes(q.get('SCHUL_NM')));
  if (hit.length === 0) return { RESULT: { CODE: 'INFO-200', MESSAGE: '없음' } };
  return { schoolInfo: [{ head: [{ list_total_count: total ?? hit.length }, { RESULT: { CODE: 'INFO-000' } }] }, { row: hit.slice(0, q.has('KEY') ? 10 : 5) }] };
};
// 등록이 성공하면 교사용 링크 창이 바로 열린다(이슈 #187). 그 창의 안내 첫 줄(등록 결과)을, 창이 없으면 마지막 안내창 제목을 돌려준다
const ended = (t) => (t.dialogs.length > 0 ? 'link:' + (t.dialogs.at(-1).output.content.match(/<p id="note">([^<.]*)/)?.[1] ?? '') : t.alerts.at(-1)?.title);

function make({ live = [],  props = { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH }, prompts = [], alerts = [], directory = () => ({ ok: true }), neis = neisFake(), email = 'admin@example.com', patch = withDirectory, teacherKey = null, self = null } = {}) {
  const posts = [];
  const checks = [];
  const selfChecks = [];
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
      const liveBase = live.find((u) => url.startsWith(u + '?'));
      if (url.startsWith(SERVER_URL + '?') || liveBase) {
        selfChecks.push(url);
        if (self && !liveBase) return self(url);
        const param = Object.fromEntries(new URL(url).searchParams);
        return { code: 200, body: t.run(`doGet(${JSON.stringify({ parameter: param })})`).text };
      }
      if (url !== DIR_URL) throw new Error('닿지 않는 주소 (시험용)');
      const body = JSON.parse(options.payload);
      posts.push(body);
      if (body.action === 'register') checks.push(t.run(`doGet(${JSON.stringify({ parameter: { page: 'listcheck', n: body.nonce } })})`).text);
      const r = directory(body);
      if (r === null) throw new Error('네트워크 없음 (시험용)');
      return { code: 200, body: r };
    },
  });
  return { t, posts, checks, selfChecks };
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

// ---- 학교 등록이 빠진 준비를 알아서 만든다 (2026-12-22 결정) ----
const REGISTER_FLOW = { prompts: [{ button: 'OK', text: '샘플' }, { button: 'OK', text: '1' }] };
const publicAnswer = answerFor(() => ({ ok: true, state: 'public', school: SCHOOL, secret: SECRET }));
const TEACHER_NOTE = /교사용 링크를 새로 만들었습니다\. 아래 링크를 복사해/;

test('준비 표: 열쇠 없음·토큰 없음은 말없이 만들고 등록한다, 열쇠를 만들었으면 끝 안내에 교사용 링크 복사를 적는다', () => {
  const rows = [
    // [이름, 시작 속성, 열쇠를 만드나, 토큰을 만드나]
    ['열쇠 없음', { BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH }, true, false],
    ['토큰 없음(해시·평문 없음)', { TEACHER_KEY }, false, true],
    ['둘 다 없음', {}, true, true],
    ['다 있음', { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH }, false, false],
  ];
  for (const [name, props, makesKey, makesToken] of rows) {
    const { t, posts } = make({ props: { ...props }, ...REGISTER_FLOW, directory: publicAnswer });
    t.run('menuDirectoryRegister()');
    assert.deepEqual(t.alerts.map((a) => a.title), ['학교 등록 3/3: 확인'], `${name}: 확인 말고는 묻지 않는다`);
    assert.equal(ended(t), 'link:등록했습니다', `${name}: 등록 뒤 교사용 링크 창이 바로 열린다`);
    assert.deepEqual(posts.map((p) => p.action), ['register'], `${name}: 학교 찾기는 NEIS를 직접 부른다(목록 서비스에 묻지 않는다)`);
    assert.ok(/^[A-Za-z0-9_-]{43}$/.test(t.props.TEACHER_KEY), `${name}: 교사 열쇠가 있다`);
    assert.equal(t.props.TEACHER_KEY !== TEACHER_KEY, makesKey, `${name}: 열쇠를 새로 만드는지`);
    assert.equal(t.props.BOARD_TOKEN !== BOARD_TOKEN, makesToken, `${name}: 토큰을 새로 만드는지`);
    assert.equal(createHash('sha256').update(t.props.BOARD_TOKEN).digest('hex'), t.props.BOARD_TOKEN_HASH, `${name}: 해시와 평문이 맞다`);
    assert.equal(plain(t.run('pairReadiness_()')).ok, true, `${name}: QR 연결이 준비됐다`);
    assert.equal(TEACHER_NOTE.test(t.dialogs.at(-1).output.content), makesKey, `${name}: 교사용 링크 안내`);
    const sent = JSON.stringify(posts);
    assert.ok(!sent.includes(t.props.TEACHER_KEY) && !sent.includes(t.props.BOARD_TOKEN) && !sent.includes(t.props.BOARD_TOKEN_HASH), `${name}: 열쇠·토큰은 목록에 가지 않는다`);
  }
});

test('준비 표: 해시만 있는 이전 서버는 학교를 고르기 전에 한 번 묻는다. 예면 만들고, 아니요면 아무것도 바꾸지 않는다', () => {
  const yes = make({ props: { TEACHER_KEY, BOARD_TOKEN_HASH: BOARD_HASH }, ...REGISTER_FLOW, alerts: ['YES', 'YES'], directory: publicAnswer });
  yes.t.run('menuDirectoryRegister()');
  assert.equal(yes.t.alerts[0].msg, '연결 코드로 이미 연결한 칠판이 있다면 QR로 다시 연결해야 합니다. 계속할까요?');
  assert.equal(yes.t.alerts[0].buttons, 'YES_NO');
  assert.equal(yes.t.prompts.length, 2, '묻고 나서 학교를 고른다');
  assert.notEqual(yes.t.props.BOARD_TOKEN_HASH, BOARD_HASH, '이전 해시는 바뀐다');
  assert.equal(plain(yes.t.run('pairReadiness_()')).ok, true);
  assert.equal(ended(yes.t), 'link:등록했습니다');

  const no = make({ props: { TEACHER_KEY, BOARD_TOKEN_HASH: BOARD_HASH }, ...REGISTER_FLOW, alerts: ['NO'], directory: publicAnswer });
  no.t.run('menuDirectoryRegister()');
  assert.equal(no.t.alerts.length, 1);
  assert.equal(no.t.prompts.length, 0, '학교를 고르지 않는다');
  assert.deepEqual(no.posts, []);
  assert.equal(no.t.props.BOARD_TOKEN_HASH, BOARD_HASH);
  assert.equal(no.t.props.BOARD_TOKEN, undefined);
});

test('준비는 마지막 확인에서 예를 누른 뒤에 만든다: 중간에 취소하면 열쇠·토큰이 생기지 않는다', () => {
  for (const opts of [{ prompts: [{ button: 'CANCEL' }] }, { ...REGISTER_FLOW, alerts: ['NO'] }]) {
    const { t, posts } = make({ props: {}, ...opts, directory: publicAnswer });
    t.run('menuDirectoryRegister()');
    assert.equal(t.props.TEACHER_KEY, undefined);
    assert.equal(t.props.BOARD_TOKEN, undefined);
    assert.equal(t.props.BOARD_TOKEN_HASH, undefined);
    assert.ok(!posts.some((p) => p.action === 'register'));
  }
});

test('웹앱 주소를 모르면(준비 항목 url) 지금처럼 안내하고 멈춘다, 준비되면 다음으로', () => {
  const stop = make();
  stop.t.run("globalThis.pairReadiness_ = function () { return { ok: false, missing: ['url'] }; }");
  stop.t.run('menuDirectoryRegister()');
  assert.deepEqual(stop.posts, []);
  assert.equal(stop.t.alerts[0].title, '학교 등록 전에 준비가 필요합니다');
  assert.match(stop.t.alerts[0].msg, /웹앱 주소를 모릅니다/);
  assert.doesNotMatch(stop.t.alerts[0].msg, /연결 코드 만들기/, '없어진 메뉴를 안내하지 않는다');
  const go = make({ props: {}, prompts: [{ button: 'CANCEL' }] });
  go.t.run("globalThis.pairReadiness_ = function () { return { ok: true, missing: [] }; }");
  go.t.run('menuDirectoryRegister()');
  assert.equal(go.t.prompts[0].title, '학교 등록 1/3: 학교 이름', '준비 검사를 그 함수에 맡기고 다음으로 간다');
});

test('만든 뒤에도 준비가 안 되면 남은 것을 안내하고 등록 요청을 보내지 않는다', () => {
  const { t, posts } = make({ props: {}, ...REGISTER_FLOW, directory: publicAnswer });
  t.run("globalThis.pairReadiness_ = function () { return { ok: false, missing: ['board_token'] }; }");
  t.run('menuDirectoryRegister()');
  assert.equal(t.alerts.at(-1).title, '학교 등록 전에 준비가 필요합니다');
  assert.match(t.alerts.at(-1).msg, /칠판 토큰 새로 만들기/);
  assert.ok(!posts.some((p) => p.action === 'register'));
});

test('토큰이 이미 맞으면 준비 검사가 board_token을 말해도 다시 만들지 않는다 (연결된 칠판을 끊지 않는다)', () => {
  const { t } = make({ ...REGISTER_FLOW, directory: publicAnswer });
  t.run("globalThis.pairReadiness_ = function () { return { ok: false, missing: ['board_token'] }; }");
  t.run('menuDirectoryRegister()');
  assert.equal(t.props.BOARD_TOKEN, BOARD_TOKEN);
  assert.equal(t.props.BOARD_TOKEN_HASH, BOARD_HASH);
});

// ---- 자기 주소 점검 (2026-12-22): 옛 코드가 도는 배포 주소면 등록 요청 전에 멈춘다 ----
test('자기 주소 점검: 등록 요청 전에 이 서버의 ?page=listcheck를 한 번 불러 본다', () => {
  const { t, posts, selfChecks } = make({ ...REGISTER_FLOW, directory: publicAnswer });
  t.run('menuDirectoryRegister()');
  assert.equal(selfChecks.length, 1);
  assert.match(selfChecks[0], new RegExp('^' + SERVER_URL.replace(/[.?/]/g, '\\$&') + '\\?page=listcheck&n=[0-9a-f]{32}$'));
  assert.ok(t.fetched.indexOf(selfChecks[0]) < t.fetched.indexOf(DIR_URL), '목록 서비스보다 먼저');
  assert.equal(posts.at(-1).action, 'register');
});

// 알던 주소가 통과하지 못하면 붙여 넣게 하고, 붙여 넣은 주소도 점검한다. 통과하지 못하면 안내하고 멈춘다(학교를 묻지도 준비를 만들지도 않는다)
const OTHER_URL = fakeUrl('P');
const SAVED_URL = fakeUrl('V');
test('자기 주소 점검 표: getUrl()이 통과하지 못하고 붙여 넣은 주소도 통과하지 못하면 구체적으로 안내하고 멈춘다', () => {
  const old = () => ({ code: 200, body: '<!DOCTYPE html><html>교사 화면</html>' });
  const gone = () => ({ code: 404, body: 'Not Found' });
  const rows = [
    // [이름, getUrl()의 답, 붙여 넣은 주소, 안내 제목, 안내 내용]
    ['옛 코드(교사 화면 HTML) + 같은 주소', old, SERVER_URL, '이 시트의 웹앱 주소가 옛 코드로 배포돼 있습니다', /모든 배포를 최신 버전으로 바꾸거나.*옛 배포를 보관\(삭제\)/],
    ['빈 답 + 같은 주소', () => ({ code: 200, body: '' }), SERVER_URL, '이 시트의 웹앱 주소가 옛 코드로 배포돼 있습니다', /배포 관리/],
    ['없어진 배포(404) + 같은 주소', gone, SERVER_URL, '이 시트의 웹앱 주소에 닿지 못했습니다', /모든 사용자/],
    ['권한 없음(403) + 같은 주소', () => ({ code: 403, body: 'denied' }), SERVER_URL, '이 시트의 웹앱 주소에 닿지 못했습니다', /모든 사용자/],
    ['네트워크 오류 + 같은 주소', () => { throw new Error('네트워크 없음 (시험용)'); }, SERVER_URL, '이 시트의 웹앱 주소에 닿지 못했습니다', /배포가 남아 있는지/],
    ['없어진 배포(404) + 다른 404 주소', gone, OTHER_URL, '이 시트의 웹앱 주소에 닿지 못했습니다', /모든 사용자/],
  ];
  for (const [name, self, pasted, title, msg] of rows) {
    const { t, posts } = make({ props: {}, self, prompts: [{ button: 'OK', text: pasted }, ...REGISTER_FLOW.prompts], directory: publicAnswer });
    t.run('menuDirectoryRegister()');
    assert.equal(t.prompts.length, 1, `${name}: 웹앱 주소만 묻고 학교는 묻지 않는다`);
    assert.match(t.prompts[0].msg, /이 시트가 알고 있는 웹앱 주소가 열리지 않습니다/, name);
    assert.equal(t.alerts.length, 1, name);
    assert.equal(t.alerts[0].title, title, name);
    assert.match(t.alerts[0].msg, msg, name);
    assert.deepEqual(posts, [], `${name}: 목록 서비스에 아무것도 보내지 않는다`);
    assert.equal(t.props.TEACHER_KEY, undefined, `${name}: 열쇠를 만들지 않는다`);
    assert.equal(t.props.BOARD_TOKEN, undefined, `${name}: 토큰을 만들지 않는다`);
    assert.equal(t.props.WEB_APP_URL, undefined, `${name}: 통과하지 못한 주소는 저장하지 않는다`);
  }
});

test('자기 주소 점검: 닿지 못함(404·403·네트워크)이면 이어 가지 않는다(죽은 주소를 목록에 보내지 않는다)', () => {
  for (const [name, self] of [['없어진 배포', () => ({ code: 404, body: 'Not Found' })], ['권한 없음', () => ({ code: 403, body: 'denied' })], ['네트워크 오류', () => { throw new Error('네트워크 없음 (시험용)'); }]]) {
    const { t, posts } = make({ props: {}, self, prompts: [{ button: 'CANCEL' }], directory: publicAnswer });
    t.run('menuDirectoryRegister()');
    assert.ok(!posts.some((p) => p.action === 'register'), `${name}: 등록 요청을 보내지 않는다`);
    assert.equal(t.prompts.length, 1, `${name}: 지금 웹앱 주소를 붙여 넣게 한다`);
  }
});

test('웹앱 주소 표: 등록 요청에는 점검을 통과한 주소만 실리고, 그 주소를 저장한다', () => {
  const gone = () => ({ code: 404, body: 'Not Found' });
  const rows = [
    // [이름, 저장한 주소, getUrl()의 답, 이 코드가 답하는 다른 주소, 붙여 넣기, 기대 주소]
    ['저장한 주소 없어짐 + getUrl() 통과 → getUrl()', SAVED_URL, null, [], [], SERVER_URL],
    ['getUrl() 없어짐(404) + 저장한 주소 통과 → 저장한 주소', SAVED_URL, gone, [SAVED_URL], [], SAVED_URL],
    ['둘 다 없어짐 + 붙여 넣은 주소 통과 → 붙여 넣은 주소', SAVED_URL, gone, [OTHER_URL], [{ button: 'OK', text: OTHER_URL }], OTHER_URL],
  ];
  for (const [name, saved, self, live, paste, want] of rows) {
    const { t, posts } = make({ props: { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, WEB_APP_URL: saved }, self, live, prompts: [...paste, ...REGISTER_FLOW.prompts], directory: publicAnswer });
    t.run('menuDirectoryRegister()');
    assert.equal(ended(t), 'link:등록했습니다', name);
    assert.equal(posts.find((p) => p.action === 'register').url, want, `${name}: 등록 요청의 주소`);
    assert.equal(t.props.WEB_APP_URL, want, `${name}: 저장값`);
    assert.equal(t.prompts.length, paste.length + 2, `${name}: 붙여 넣기는 필요할 때만`);
  }
});

test('자기 주소 점검: 머리말만 맞으면(확인값이 달라 no여도) 통과한다', () => {
  const { t } = make({ self: () => ({ code: 200, body: 'chilpari-listcheck:no\n' }), ...REGISTER_FLOW, directory: publicAnswer });
  t.run('menuDirectoryRegister()');
  assert.equal(ended(t), 'link:등록했습니다');
});

test('이름 → 후보 → 번호 → 확인 → 등록: 공개되면 비밀·코드를 저장하고 확인값은 지운다', () => {
  const { t, posts, checks } = make({
    prompts: [{ button: 'OK', text: ' 샘플 ' }, { button: 'OK', text: '1' }],
    directory: answerFor(() => ({ ok: true, state: 'public', school: SCHOOL, secret: SECRET })),
  });
  t.run('menuDirectoryRegister()');
  const search = new URL(t.fetched.find((u) => u.includes('SCHUL_NM='))).searchParams;
  assert.equal(search.get('SCHUL_NM'), '샘플', '학교 서버가 NEIS를 직접 부른다');
  assert.equal(search.has('KEY'), false, '인증키 없이');
  assert.match(t.prompts[1].msg, /1\. 샘플중학교 \(중학교\) \/ OO교육청 \/ 가상시 나구 다로/);
  assert.equal(t.alerts[0].msg, '샘플중학교(OO교육청)를 공개 학교 목록에 올릴까요? 학교 이름과 이 서버 주소만 올라갑니다. 학생 정보와 연결 코드는 올라가지 않습니다.');
  assert.equal(posts.length, 1);
  const reg = posts[0];
  assert.deepEqual(Object.keys(reg).sort(), ['action', 'code', 'nonce', 'url']);
  assert.equal(reg.code, '1234567');
  assert.equal(reg.url, SERVER_URL);
  assert.match(reg.nonce, /^[0-9a-f]{32}$/);
  assert.deepEqual(checks, ['chilpari-listcheck:' + reg.nonce], '목록이 묻는 동안 이 서버가 확인값으로 답한다');
  assert.equal(t.props.DIRECTORY_SECRET, SECRET);
  assert.equal(t.props.DIRECTORY_CODE, '1234567');
  assert.equal(t.props.DIR_NONCE, undefined, '끝나면 확인값을 지운다');
  assert.equal(t.cache.DIR_NONCE, undefined, '확인값을 캐시에 두지 않는다(메뉴 실행과 웹앱 실행 사이에 바로 보이지 않는다)');
  assert.equal(ended(t), 'link:등록했습니다');
  assert.equal(t.props.DIRECTORY_NAME, '샘플중학교', '처음 설정 창에 보일 학교 이름');
  assert.equal(t.props.NEIS_OFFICE_CODE, 'Z99', '고른 학교를 NEIS 학교로도 저장한다(학교는 한 번만 고른다)');
  assert.equal(t.props.NEIS_SCHOOL_CODE, '1234567');
  assert.equal(t.props.NEIS_SCHOOL_KIND, '중학교');
  assert.equal(t.props.NEIS_API_KEY, undefined, '인증키는 없어도 된다');
  assert.match(t.dialogs.at(-1).output.content, /\?page=teacher&amp;k=/, '교사용 링크 창');
  assert.ok(!JSON.stringify(t.alerts).includes(SECRET), '안내창에 등록 비밀이 없다');
  const sent = JSON.stringify(posts);
  for (const secret of [TEACHER_KEY, BOARD_HASH]) assert.ok(!sent.includes(secret), '교사 열쇠·토큰은 목록에 가지 않는다');
  // 끝난 뒤에는 같은 확인값으로 물어도 no
  assert.equal(t.run(`doGet(${JSON.stringify({ parameter: { page: 'listcheck', n: reg.nonce } })})`).text, 'chilpari-listcheck:no');
});

test('NEIS 학교가 저장돼 있으면(인증키가 없어도) 이름을 묻지 않고 그 학교로 한다', () => {
  for (const key of [{ NEIS_API_KEY: 'k'.repeat(24) }, {}]) {
    const { t, posts } = make({
      props: { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, ...key, NEIS_OFFICE_CODE: 'Z99', NEIS_SCHOOL_CODE: '1234567' },
      directory: () => ({ ok: true, state: 'public', school: SCHOOL, secret: SECRET }),
    });
    t.run('menuDirectoryRegister()');
    assert.equal(t.prompts.length, 0);
    assert.deepEqual(posts.map((p) => p.action), ['register']);
    assert.equal(posts[0].code, '1234567');
    assert.equal(ended(t), 'link:등록했습니다');
  }
});

test('이미 다른 NEIS 학교가 저장돼 있으면 등록한 학교로 바꾸고, 앞 학교의 급식·시간표 마지막 성공값과 캐시를 지운다. 인증키는 그대로다 (2026-12-24 결정)', () => {
  const KEY = 'k'.repeat(24);
  const { t } = make({
    props: {
      TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, NEIS_API_KEY: KEY,
      NEIS_OFFICE_CODE: 'Y88', NEIS_SCHOOL_CODE: '7000009', NEIS_SCHOOL_KIND: '고등학교',
      NEIS_LAST_GOOD: '{"meal":{}}', NEIS_LG_TT_7000009_1_1_20261221: '{}', SCHOOL_INFO_OFF: '1',
    },
    ...REGISTER_FLOW,
    directory: publicAnswer,
  });
  t.cache.NEIS_INFO = '{"old":true}';
  t.cache.NEIS_FAIL = '1';
  t.run('menuDirectoryRegister()');
  assert.equal(t.props.DIRECTORY_CODE, '1234567');
  assert.equal(t.props.NEIS_SCHOOL_CODE, '1234567');
  assert.equal(t.props.NEIS_OFFICE_CODE, 'Z99');
  assert.equal(t.props.NEIS_SCHOOL_KIND, '중학교');
  assert.equal(t.props.NEIS_API_KEY, KEY, '인증키는 건드리지 않는다');
  assert.equal(t.props.NEIS_LAST_GOOD, undefined, '앞 학교의 급식·일정 마지막 성공값을 지운다');
  assert.equal(t.props.NEIS_LG_TT_7000009_1_1_20261221, undefined, '앞 학교의 시간표 마지막 성공값을 지운다');
  assert.equal(t.props.SCHOOL_INFO_OFF, undefined);
  assert.equal(t.cache.NEIS_INFO, undefined, '급식·일정 캐시를 지운다');
  assert.equal(t.cache.NEIS_FAIL, undefined);
  assert.equal(ended(t), 'link:등록했습니다');
  assert.match(t.dialogs.at(-1).output.content, /급식·학사일정도 이 학교 것으로 바꿨습니다/, '결과 안내에 짧게 알린다');
});

test('이미 같은 NEIS 학교면 그대로 두고 결과 안내에 바꿨다는 말을 붙이지 않는다', () => {
  const { t } = make({
    props: { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, NEIS_OFFICE_CODE: 'Z99', NEIS_SCHOOL_CODE: '1234567', NEIS_LAST_GOOD: '{"meal":{}}' },
    directory: publicAnswer,
  });
  t.run('menuDirectoryRegister()');
  assert.equal(t.props.NEIS_SCHOOL_CODE, '1234567');
  assert.equal(t.props.NEIS_LAST_GOOD, '{"meal":{}}', '같은 학교면 마지막 성공값을 그대로 쓴다');
  assert.doesNotMatch(t.dialogs.at(-1).output.content, /이 학교 것으로/);
});

test('키 없이 찾은 후보가 5곳을 넘으면 목록 서비스의 후보(10곳)를 쓰고, 고른 학교의 교육청 코드는 NEIS에서 학교 코드로 읽어 저장한다', () => {
  const many = Array.from({ length: 7 }, (_, i) => NEIS_ROW({ SD_SCHUL_CODE: String(1234567 + i), SCHUL_NM: '샘플중학교' + i }));
  const { t, posts } = make({ neis: neisFake(many), ...REGISTER_FLOW, directory: publicAnswer });
  t.run('menuDirectoryRegister()');
  assert.deepEqual(posts.map((p) => p.action), ['neisSearch', 'register']);
  assert.deepEqual(posts[0], { action: 'neisSearch', q: '샘플' }, '목록 서비스에는 지금처럼 검색어만 간다');
  assert.equal(posts[1].code, '1234567');
  assert.ok(t.fetched.some((u) => u.includes('SD_SCHUL_CODE=1234567')), '학교 코드로 교육청 코드를 읽는다');
  assert.equal(t.props.NEIS_OFFICE_CODE, 'Z99');
  assert.equal(t.props.NEIS_SCHOOL_CODE, '1234567');
});

test('등록은 됐는데 NEIS에서 교육청 코드를 못 읽으면 NEIS 학교는 비워 두고 등록 결과는 그대로다 (나중에 boardInfo가 채운다)', () => {
  const many = Array.from({ length: 7 }, (_, i) => NEIS_ROW({ SD_SCHUL_CODE: String(1234567 + i) }));
  const { t } = make({ neis: (url) => (url.includes('SCHUL_NM=') ? neisFake(many)(url) : { RESULT: { CODE: 'ERROR-500' } }), ...REGISTER_FLOW, directory: publicAnswer });
  t.run('menuDirectoryRegister()');
  assert.ok(t.fetched.some((u) => u.includes('SD_SCHUL_CODE=1234567')), '학교 코드로 읽어 보았다');
  assert.equal(t.props.DIRECTORY_CODE, '1234567');
  assert.equal(t.props.NEIS_SCHOOL_CODE, undefined);
  assert.equal(t.props.NEIS_OFFICE_CODE, undefined);
  assert.equal(ended(t), 'link:등록했습니다');
});

test('교육청 코드를 못 읽어 바꾸지 못했는데 다른 NEIS 학교가 남아 있으면 그 학교를 지운다 (boardInfo가 나중에 등록한 학교로 채운다)', () => {
  const many = Array.from({ length: 7 }, (_, i) => NEIS_ROW({ SD_SCHUL_CODE: String(1234567 + i) }));
  const { t } = make({
    props: { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, NEIS_OFFICE_CODE: 'Y88', NEIS_SCHOOL_CODE: '7000009', NEIS_LAST_GOOD: '{"meal":{}}', SCHOOL_INFO_OFF: '1' },
    neis: (url) => (url.includes('SCHUL_NM=') ? neisFake(many)(url) : { RESULT: { CODE: 'ERROR-500' } }),
    ...REGISTER_FLOW,
    directory: publicAnswer,
  });
  t.run('menuDirectoryRegister()');
  assert.equal(t.props.DIRECTORY_CODE, '1234567');
  assert.equal(t.props.NEIS_SCHOOL_CODE, undefined);
  assert.equal(t.props.NEIS_OFFICE_CODE, undefined);
  assert.equal(t.props.NEIS_LAST_GOOD, undefined);
  assert.equal(t.props.SCHOOL_INFO_OFF, undefined, '등록했으니 boardInfo가 채울 수 있게 한다');
  assert.match(t.dialogs.at(-1).output.content, /잠시 뒤 이 학교 것으로 나옵니다/);
});

test('다시 등록: 같은 학교 코드면 저장된 비밀을 보내고, 다른 학교면 보내지 않는다', () => {
  for (const [savedCode, want] of [['1234567', SECRET], ['7654321', undefined]]) {
    const { t, posts } = make({
      props: { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, DIRECTORY_SECRET: SECRET, DIRECTORY_CODE: savedCode },
      prompts: [{ button: 'OK', text: '샘플' }, { button: 'OK', text: '1' }],
      directory: answerFor(() => ({ ok: true, state: 'updated', school: SCHOOL })),
    });
    t.run('menuDirectoryRegister()');
    assert.equal(posts[0].secret, want, savedCode);
    assert.equal(t.props.DIRECTORY_SECRET, SECRET, '새 비밀이 오지 않으면 저장된 것을 그대로 둔다');
    assert.equal(ended(t), 'link:주소를 바꿨습니다');
  }
});

test('결과 문구 표: 보류, 확인 실패, 빈도 제한, 닿지 못함', () => {
  const rows = [
    [{ ok: true, state: 'pending', school: SCHOOL, secret: SECRET }, '아직 공개되지 않았습니다 (보류)'],
    [{ ok: false, error: 'check_failed' }, '등록하지 못했습니다'],
    [{ ok: false, error: 'busy' }, '잠시 뒤 다시 시도해 주세요'],
    [null, '목록 서비스에 닿지 못했습니다'],
  ];
  for (const [answer, title] of rows) {
    const { t } = make({ prompts: [{ button: 'OK', text: '샘플' }, { button: 'OK', text: '1' }], directory: answerFor(() => answer) });
    t.run('menuDirectoryRegister()');
    assert.equal(ended(t), title, JSON.stringify(answer));
  }
});

test('보류: 교사용 링크 창에 묻지 않고 따로 크게 알리며, 보류 표시를 남긴다. 다시 등록해 공개되면 지운다. 해제하면 지운다', () => {
  const { t } = make({ prompts: [{ button: 'OK', text: '샘플' }, { button: 'OK', text: '1' }], directory: answerFor(() => ({ ok: true, state: 'pending', school: SCHOOL, secret: SECRET })) });
  t.run('menuDirectoryRegister()');
  assert.equal(t.dialogs.length, 0, '교사용 링크 창을 열지 않는다');
  const last = t.alerts.at(-1);
  assert.equal(last.title, '아직 공개되지 않았습니다 (보류)');
  assert.match(last.msg, /예전 서버로 연결됩니다\(이 서버가 아님\)/);
  assert.match(last.msg, /학교 등록 해제 → 이 시트에서 칠팔이 > 학교 등록을 다시/);
  assert.equal(t.props.DIRECTORY_PENDING, '1');
  assert.equal(t.props.DIRECTORY_CODE, '1234567', '보류여도 등록 기록(비밀)은 남겨 다시 등록할 수 있다');

  const again = make({ props: { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, DIRECTORY_SECRET: SECRET, DIRECTORY_CODE: '1234567', DIRECTORY_PENDING: '1' }, prompts: [{ button: 'OK', text: '샘플' }, { button: 'OK', text: '1' }], directory: answerFor(() => ({ ok: true, state: 'public', school: SCHOOL })) });
  again.t.run('menuDirectoryRegister()');
  assert.equal(again.t.props.DIRECTORY_PENDING, undefined);
  assert.equal(ended(again.t), 'link:등록했습니다');

  const off = make({ props: { TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, DIRECTORY_SECRET: SECRET, DIRECTORY_CODE: '1234567', DIRECTORY_PENDING: '1' }, directory: () => ({ ok: true, state: 'removed' }) });
  off.t.run('menuDirectoryUnregister()');
  assert.equal(off.t.props.DIRECTORY_PENDING, undefined);
  assert.match(off.t.alerts.at(-1).msg, /보류돼 있었다면/);
});

test('확인에서 아니요를 누르면 등록 요청을 보내지 않는다', () => {
  const { t, posts } = make({ prompts: [{ button: 'OK', text: '샘플' }, { button: 'OK', text: '1' }], alerts: ['NO'], directory: answerFor(() => ({ ok: true })) });
  t.run('menuDirectoryRegister()');
  assert.deepEqual(posts, []);
  assert.equal(t.dialogs.length, 0);
});

test('후보 찾기: 빈 이름, 결과 없음, 너무 많음, NEIS 오류, 목록 서비스 후보의 너무 많음·오류, 잘못된 번호', () => {
  const seven = Array.from({ length: 7 }, (_, i) => NEIS_ROW({ SD_SCHUL_CODE: String(1234567 + i) }));
  const cases = [
    [[{ button: 'OK', text: '   ' }], neisFake(), () => ({ ok: true }), '학교 이름을 입력하세요'],
    [[{ button: 'OK', text: '없는학교' }], neisFake(), () => ({ ok: true }), '찾은 학교가 없습니다'],
    [[{ button: 'OK', text: '샘플' }], neisFake(seven, { total: 23 }), () => ({ ok: true }), '학교가 너무 많습니다'],
    [[{ button: 'OK', text: '샘플' }], neisFake([], { fail: true }), () => ({ ok: true }), '학교를 찾지 못했습니다'],
    [[{ button: 'OK', text: '샘플' }], neisFake(seven), () => ({ ok: true, status: 'too_many', schools: [] }), '학교가 너무 많습니다'],
    [[{ button: 'OK', text: '샘플' }], neisFake(seven), () => ({ ok: false, error: 'neis_error' }), '학교를 찾지 못했습니다'],
    [[{ button: 'OK', text: '샘플' }, { button: 'OK', text: '9' }], neisFake(), () => searchOk, '저장하지 않았습니다'],
  ];
  for (const [prompts, neis, directory, title] of cases) {
    const { t, posts } = make({ prompts, neis, directory });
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

test('?page=listcheck: 저장된 확인값(기한 안)과 같을 때만 답한다', () => {
  const n = 'a'.repeat(32);
  const { t } = make();
  const ask = (param) => t.run(`doGet(${JSON.stringify({ parameter: param })})`).text;
  assert.equal(ask({ page: 'listcheck', n }), 'chilpari-listcheck:no');
  t.cache.DIR_NONCE = n;
  assert.equal(ask({ page: 'listcheck', n }), 'chilpari-listcheck:no', '캐시에 있는 값은 보지 않는다');
  const stored = n + '|' + (Date.now() + 60000);
  t.props.DIR_NONCE = stored;
  assert.equal(ask({ page: 'listcheck', n }), 'chilpari-listcheck:' + n);
  assert.equal(ask({ page: 'listcheck', n: 'b'.repeat(32) }), 'chilpari-listcheck:no');
  assert.equal(ask({ page: 'listcheck' }), 'chilpari-listcheck:no');
  assert.equal(t.props.DIR_NONCE, stored, '답해도 아무것도 바꾸지 않는다');
  t.props.DIR_NONCE = n + '|' + (Date.now() - 1);
  assert.equal(ask({ page: 'listcheck', n }), 'chilpari-listcheck:no', '기한이 지나면 no');
  t.props.DIR_NONCE = n;
  assert.equal(ask({ page: 'listcheck', n }), 'chilpari-listcheck:no', '기한이 없는 모양이면 no');
});
