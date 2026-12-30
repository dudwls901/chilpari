// 버전 확인 0단계(server/Version.js, docs/design-auto-update.md 6장·7장)를 가짜 Apps Script 환경으로 시험한다.
//   1. 공개 함수의 성공 응답에 apiVersion이 붙는다 (실패 응답·listcheck 답·doGet 기본 글은 그대로)
//   2. 정리 작업 트리거가 12시간에 한 번 release/latest.json을 GET해 Script Properties에 둔다
//   3. onOpen(단순 트리거)은 외부 요청 없이 저장된 값만 보고 새 버전을 알린다
// 진짜 시트에서 onOpen 알림(toast)이 뜨는지, 트리거에서 raw.githubusercontent.com을 읽는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';
import { API_VERSION, SERVER_VERSION } from '../core/version.js';
import { isListcheckOk } from '../core/directory-link.js';

const STUDENT_HEADER = ['학년', '반', '번호', '이름', '표시여부'];
const CALL_HEADER = ['순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형', '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태'];
const ROSTER = [[1, 1, 1, '별하율', 'Y'], [1, 2, 1, '솔민준', 'Y']];
const TOKEN = 'a1'.repeat(32);
const HASH = createHash('sha256').update(TOKEN).digest('hex');
const TK = TEST_TEACHER_KEY;
const LATEST_URL = 'https://raw.githubusercontent.com/dudwls901/chilpari/main/release/latest.json';
const NOW = Date.parse('2026-12-23T03:00:00.000Z');
const H = 3600 * 1000;

function env(opts = {}) {
  const students = fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER });
  const calls = fakeSheet('호출', { header: CALL_HEADER, stripQuote: true });
  const t = setup({ sheets: [students, calls], ...opts, props: { BOARD_TOKEN_HASH: HASH, ...(opts.props ?? {}) } });
  t.run("nowIso_ = () => '2026-12-23T03:00:00.000Z'");
  t.clock = { now: NOW };
  t.sandbox.__clock = t.clock;
  t.run('Date.now = () => __clock.now');
  t.call = (expr) => plain(t.run(expr));
  return t;
}

// ---------- 1. 응답의 apiVersion ----------
test('API 버전은 1에서 시작한다', () => assert.equal(API_VERSION, 1));

test('성공 응답에는 apiVersion이 붙는다: boardPoll·boardInfo와 교사 함수 6개', () => {
  const t = env();
  const sent = t.call(`sendCall('${TK}', { sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1, message: '', place: '' })`);
  const results = {
    sendCall: sent,
    listClasses: t.call(`listClasses('${TK}')`),
    listStudents: t.call(`listStudents('${TK}', 1, 1)`),
    getCallStatuses: t.call(`getCallStatuses('${TK}', ['${sent.call.id}'])`),
    getCallStatusesEmpty: t.call(`getCallStatuses('${TK}', [])`),
    listNotices: t.call(`listNotices('${TK}')`),
    saveNotices: t.call(`saveNotices('${TK}', { action: 'add', text: '가명 공지' })`),
    boardPollRead: t.call(`boardPoll('${TOKEN}', 1, 1, 0)`),
    boardPollSkip: t.call(`boardPoll('${TOKEN}', 1, 1, 1)`), // 캐시 LAST_SEQ가 커서 이하라 시트를 읽지 않는 길
    boardInfo: t.call(`boardInfo('${TOKEN}', 1, 1)`),
  };
  for (const [name, r] of Object.entries(results)) {
    assert.equal(r.ok, true, name);
    assert.equal(r.apiVersion, API_VERSION, name);
  }
});

test('boardInfo: NEIS가 설정돼 있어도 apiVersion이 붙는다', () => {
  const t = env({ props: { NEIS_API_KEY: 'k'.repeat(20), NEIS_OFFICE_CODE: 'X99', NEIS_SCHOOL_CODE: '7654321', NEIS_SCHOOL_KIND: '기타' } });
  const r = t.call(`boardInfo('${TOKEN}', 1, 1)`);
  assert.equal(r.configured, true);
  assert.equal(r.apiVersion, API_VERSION);
});

test('실패 응답과 boardReport 응답의 모양은 그대로다 (apiVersion을 더하지 않는다)', () => {
  const t = env();
  assert.deepEqual(t.call(`listClasses('${'x'.repeat(43)}')`), { ok: false, error: 'bad_key' });
  assert.deepEqual(t.call(`boardPoll('${'b'.repeat(64)}', 1, 1, 0)`), { ok: false, error: 'bad_token' });
  assert.deepEqual(t.call(`boardInfo('${'b'.repeat(64)}', 1, 1)`), { ok: false, error: 'bad_token' });
  const sent = t.call(`sendCall('${TK}', { sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1, message: '', place: '' })`);
  assert.deepEqual(t.call(`boardReport('${TOKEN}', '${sent.call.id}', 'RECEIVED', '')`), { ok: true, status: 'BOARD_RECEIVED' });
});

test('doPost(안드로이드 서비스)의 boardPoll JSON에도 apiVersion이 있다 (앱은 모르는 칸을 무시한다)', () => {
  const t = env();
  const out = t.run(`doPost({ postData: { contents: ${JSON.stringify(JSON.stringify({ action: 'boardPoll', token: TOKEN, grade: 1, class: 1, cursor: 0 }))} } })`);
  assert.equal(JSON.parse(out.text).apiVersion, API_VERSION);
});

test('?page=listcheck 답과 doGet 기본 글은 바꾸지 않는다 (목록 서비스가 글자 그대로 비교한다)', () => {
  const t = env();
  const nonce = 'c'.repeat(32);
  t.props.DIR_NONCE = nonce + '|' + (NOW + 60000);
  const reply = t.run(`doGet({ parameter: { page: 'listcheck', n: '${nonce}' } })`).text;
  assert.equal(reply, 'chilpari-listcheck:' + nonce);
  assert.ok(isListcheckOk(reply, nonce));
  assert.equal(t.run('doGet()').text, 'chilpari server: ok');
});

// ---------- 2. 최신 릴리스 확인 (정리 작업 트리거) ----------
const latestServer = (answers) => {
  const queue = [...answers];
  return () => {
    const a = queue.shift();
    if (a === 'down') throw new Error('네트워크 없음 (시험용)');
    return a;
  };
};

test('처음 정리 작업이 돌면 release/latest.json을 주소만 있는 GET으로 한 번 읽고 번호를 둔다', () => {
  const t = env({ fetchHandler: latestServer([{ code: 200, body: '{"version":"0.2.0"}' }]) });
  t.run('cleanupCalls()');
  assert.deepEqual(t.fetched, [LATEST_URL]);
  const o = t.fetchOptions[0];
  assert.equal(o.method, 'get');
  assert.equal(o.payload, undefined, '본문이 없다');
  assert.equal(o.headers, undefined, '헤더를 더하지 않는다');
  assert.ok(!/[?#]/.test(t.fetched[0]), '주소에 물음표 값이 없다');
  assert.equal(t.props.RELEASE_LATEST, '0.2.0');
  assert.equal(t.props.RELEASE_CHECKED_AT, String(NOW));
});

test('요청에 학교를 알아볼 값(토큰 해시·교사 열쇠·서버 주소·학교 코드)이 없다 (절대 규칙 2)', () => {
  const t = env({ props: { DIRECTORY_CODE: '7654321', NEIS_SCHOOL_CODE: '7654321' }, fetchHandler: latestServer([{ code: 200, body: '{"version":"0.2.0"}' }]) });
  t.run('cleanupCalls()');
  const sent = JSON.stringify([t.fetched, t.fetchOptions]);
  for (const secret of [HASH, TK, 'script.google.com', '7654321', TOKEN]) assert.ok(!sent.includes(secret), secret.slice(0, 8));
});

for (const [name, elapsed, fetches] of [
  ['1시간 뒤(다음 정리 작업)', 1 * H, 1],
  ['11시간 뒤', 11 * H, 1],
  ['12시간 뒤', 12 * H, 2],
  ['하루 뒤', 24 * H, 2],
]) {
  test(`12시간에 한 번만 묻는다: ${name} → 요청 ${fetches}번`, () => {
    const t = env({ fetchHandler: latestServer([{ code: 200, body: '{"version":"0.2.0"}' }, { code: 200, body: '{"version":"0.3.0"}' }]) });
    t.run('cleanupCalls()');
    t.clock.now = NOW + elapsed;
    t.run('cleanupCalls()');
    assert.equal(t.fetched.length, fetches);
    assert.equal(t.props.RELEASE_LATEST, fetches === 2 ? '0.3.0' : '0.2.0');
  });
}

for (const [name, answer, want] of [
  ['닿지 못함', 'down', 'failed'],
  ['404 (아직 main에 파일이 없음)', { code: 404, body: '404: Not Found' }, 'failed'],
  ['JSON이 아님', { code: 200, body: '<html>오류</html>' }, 'bad'],
  ['번호 모양이 틀림', { code: 200, body: '{"version":"<b>1</b>"}' }, 'bad'],
]) {
  test(`최신 릴리스를 못 읽으면(${name}) 이전 값을 두고, 시각은 남겨 12시간 동안 다시 묻지 않는다`, () => {
    const t = env({ props: { RELEASE_LATEST: '0.2.0' }, fetchHandler: latestServer([answer]) });
    assert.equal(t.run('refreshLatestRelease_()'), want);
    assert.equal(t.props.RELEASE_LATEST, '0.2.0');
    assert.equal(t.props.RELEASE_CHECKED_AT, String(NOW));
    assert.equal(t.run('refreshLatestRelease_()'), 'skipped');
    assert.equal(t.fetched.length, 1);
  });
}

test('최신 릴리스 확인이 실패해도 정리 작업은 끝까지 돌고 던지지 않는다', () => {
  const t = env(); // 기본 가짜 환경은 외부 요청이 던진다(네트워크 없음)
  t.run("nowIso_ = () => '2026-12-23T03:00:00.000Z'");
  assert.doesNotThrow(() => t.run('cleanupCalls()'));
  assert.equal(t.fetched.length, 1);
  assert.ok(!t.events.some((e) => e.startsWith('error: cleanupCalls')), '정리 작업은 실패하지 않았다');
  assert.ok(!t.events.some((e) => /네트워크 없음/.test(e)), '예외 문구는 로그에 남기지 않는다');
});

test('속성 읽기가 던져도 refreshLatestRelease_는 던지지 않는다', () => {
  const t = env();
  t.sandbox.PropertiesService = { getScriptProperties: () => { throw new Error('x'); } };
  assert.equal(t.run('refreshLatestRelease_()'), 'failed');
});

// ---------- 3. 시트를 열 때 알림 (onOpen, 단순 트리거) ----------
for (const [name, stored, toast] of [
  ['확인한 적 없음', undefined, false],
  ['같은 버전', SERVER_VERSION, false],
  ['더 새 버전', '9.0.0', true],
  ['더 옛 버전(개발자가 되돌림)', '0.0.1', false],
  ['저장값이 깨짐', '<script>', false],
]) {
  test(`onOpen: ${name} → 알림 ${toast ? '있음' : '없음'}, 메뉴는 늘 만들고 외부 요청은 하지 않는다`, () => {
    // 처음 설정이 끝난 서버(학교 등록 기록·교사용 열쇠·시트가 있음): 처음 설정 안내 대신 새 버전 알림을 본다
    // 백업은 받아 둔 서버(백업 알림이 끼지 않게, server/Handover.js)
    const t = env({ props: { DIRECTORY_CODE: '1234567', LAST_BACKUP_AT: String(NOW), ...(stored === undefined ? {} : { RELEASE_LATEST: stored }) } });
    t.run('onOpen()');
    assert.equal(t.menus.length, 1);
    assert.equal(t.fetched.length, 0, '단순 트리거는 외부 요청을 할 수 없다');
    assert.equal(t.toasts.length, toast ? 1 : 0);
    if (toast) {
      assert.equal(t.toasts[0].title, '칠팔이 업데이트');
      assert.equal(t.toasts[0].msg, `칠팔이 새 버전 9.0.0이 나왔습니다. 이 학교 서버는 ${SERVER_VERSION}입니다. 시트 메뉴 칠팔이 > 서버 업데이트를 누르세요.`);
    }
  });
}

test('onOpen: 알림이 실패해도(권한·속성 오류) 메뉴는 이미 만들어져 있고 던지지 않는다', () => {
  const t = env({ props: { DIRECTORY_CODE: '1234567', RELEASE_LATEST: '9.0.0' } });
  t.ss.toast = () => { throw new Error('x'); };
  assert.doesNotThrow(() => t.run('onOpen()'));
  assert.equal(t.menus.length, 1);
  const u = env();
  u.sandbox.PropertiesService = { getScriptProperties: () => { throw new Error('x'); } };
  assert.doesNotThrow(() => u.run('onOpen()'));
  assert.equal(u.menus.length, 1);
});

test('onOpen: 처음 설정이 덜 됐으면 처음 설정 안내를 띄우고(새 버전 알림보다 먼저), 외부 요청은 하지 않는다', () => {
  const t = env({ props: { RELEASE_LATEST: '9.0.0' } }); // 학교 등록 기록이 없다
  t.run('onOpen()');
  assert.equal(t.fetched.length, 0);
  assert.deepEqual(t.toasts.map((x) => x.title), ['칠팔이 처음 설정']);
  assert.match(t.toasts[0].msg, /칠팔이 > 처음 설정/);
});

test('버전 확인(0단계)은 메뉴를 늘리지 않는다. 업데이트 메뉴는 `화면 자동 업데이트 켜기·끄기`와 `서버 업데이트`(이슈 #180) 둘뿐이다', () => {
  const t = env();
  t.run('onOpen()');
  assert.deepEqual(t.menus[0].items.filter(([label]) => /업데이트|버전/.test(label)), [['화면 자동 업데이트 켜기·끄기', 'menuScreenUpdate'], ['서버 업데이트', 'menuServerUpdate']]);
});

// ---------- 주소는 한 곳에만 ----------
const ROOT = fileURLToPath(new URL('..', import.meta.url));
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (['.git', 'node_modules', 'build', '.gradle', 'reference', 'private', '.claude'].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(js|mjs|html|kt|kts|json)$/.test(name)) out.push(p);
  }
  return out;
}

test('최신 릴리스 주소(raw.githubusercontent.com)는 코드에서 server/Version.js의 한 줄에만 있다', () => {
  const hits = [];
  for (const file of [...walk(join(ROOT, 'server')), ...walk(join(ROOT, 'core')), ...walk(join(ROOT, 'directory')), ...walk(join(ROOT, 'android'))]) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => { if (line.includes('raw.githubusercontent.com')) hits.push(`${file.slice(ROOT.length)}:${i + 1}`); });
  }
  assert.equal(hits.length, 1, hits.join(', '));
  assert.match(hits[0], /^server\/Version\.js:\d+$/);
  assert.ok(readFileSync(join(ROOT, 'server', 'Version.js'), 'utf8').includes(`const RELEASE_LATEST_URL = '${LATEST_URL}';`));
});
