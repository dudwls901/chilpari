// 교사용 링크 열쇠의 서버 쪽(server/TeacherKey.js, 교사 함수 6개의 검사, doGet, 시트 메뉴 2개)을 가짜 Apps Script 환경으로 시험한다.
// 실제 배포에서 링크 복사·폰 브라우저 기억·아이폰 사파리는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const TK = TEST_TEACHER_KEY;
const OTHER = 'otherTeacherKey_0123456789abcdefghijklmnopq';
const URL_ = 'https://script.google.com/macros/s/EXAMPLE/exec';
const STUDENT_HEADER = ['학년', '반', '번호', '이름', '표시여부'];
const CALL_HEADER = ['순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형', '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태'];
const ROSTER = [[1, 1, 1, '별하율', 'Y'], [1, 2, 1, '숲서윤', 'Y']];
const REQ = { sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1, message: '', place: '' };

function env(opts = {}) {
  const students = fakeSheet('학생', { header: STUDENT_HEADER, data: ROSTER });
  const calls = fakeSheet('호출', { header: CALL_HEADER });
  const t = setup({ sheets: [students, calls], ...opts });
  t.run("nowIso_ = () => '2026-12-21T01:00:00.000Z'");
  t.calls = calls;
  return t;
}

// 교사 함수 6개를 (열쇠, ...나머지)로 부른다
const CALLS = {
  listClasses: (t, k) => plain(t.run('(k) => listClasses(k)')(k)),
  listStudents: (t, k) => plain(t.run('(k) => listStudents(k, 1, 1)')(k)),
  sendCall: (t, k) => plain(t.run('(k, r) => sendCall(k, r)')(k, REQ)),
  getCallStatuses: (t, k) => plain(t.run('(k) => getCallStatuses(k, [])')(k)),
  listNotices: (t, k) => plain(t.run('(k) => listNotices(k)')(k)),
  saveNotices: (t, k) => plain(t.run("(k) => saveNotices(k, { action: 'add', text: '내일은 체육복' })")(k)),
};

for (const [name, call] of Object.entries(CALLS)) {
  test(`${name}: 맞는 열쇠면 일한다`, () => {
    const t = env();
    assert.equal(call(t, TK).ok, true);
  });
  for (const [label, key] of [['틀림', OTHER], ['없음', undefined], ['빈 글자', ''], ['모양 틀림', 'x'], ['옛 인자 자리(요청 객체)', { grade: 1 }]]) {
    test(`${name}: 열쇠 ${label} → bad_key, 시트·속성·캐시를 건드리지 않는다`, () => {
      const t = env();
      const before = JSON.stringify([t.props, t.cache, t.calls.cells]);
      assert.deepEqual(call(t, key), { ok: false, error: 'bad_key' });
      assert.equal(JSON.stringify([t.props, t.cache, t.calls.cells]), before);
      assert.deepEqual(t.events.filter((e) => e === 'lock'), [], '잠금도 잡지 않는다');
    });
  }
  test(`${name}: 열쇠가 없는 서버(이행 중)는 지금처럼 열쇠 없이 일한다`, () => {
    const t = env({ teacherKey: null });
    assert.equal(call(t, undefined).ok, true);
    assert.equal(call(t, '').ok, true);
  });
  test(`${name}: 서버의 열쇠 값이 망가졌으면 아무도 통과하지 못한다`, () => {
    const t = env({ props: { TEACHER_KEY: 'broken' } });
    assert.deepEqual(call(t, 'broken'), { ok: false, error: 'bad_key' });
  });
}

test('열쇠를 새로 만들면 옛 열쇠는 bad_key, 새 열쇠는 통과', () => {
  const t = env({ answers: { alerts: ['YES', 'YES'] } });
  assert.equal(CALLS.listClasses(t, TK).ok, true);
  t.run('menuTeacherKeyRenew()');
  const fresh = t.props.TEACHER_KEY;
  assert.notEqual(fresh, TK);
  assert.match(fresh, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(CALLS.listClasses(t, TK), { ok: false, error: 'bad_key' });
  assert.equal(CALLS.listClasses(t, fresh).ok, true);
});

test('보드 함수와 doPost는 열쇠와 상관없다 (토큰만 본다)', () => {
  const t = env();
  assert.deepEqual(plain(t.run("boardPoll('x', 1, 1, 0)")), { ok: false, error: 'bad_token' });
  const out = t.run("doPost({ postData: { contents: JSON.stringify({ action: 'sendCall', token: 'x' }) } })");
  assert.deepEqual(JSON.parse(out.text), { ok: false, error: 'bad_request' }, 'doPost로 교사 함수를 열지 않는다');
});

// ---------- doGet ----------
const teacherPage = (t, k) => t.run(`doGet(${JSON.stringify({ parameter: k === undefined ? { page: 'teacher' } : { page: 'teacher', k } })})`).content;
const injected = (html) => ({ key: html.match(/var URL_KEY = '([^']*)'/)[1], required: html.match(/var KEY_REQUIRED = '([^']*)'/)[1] });

test('doGet: 주소의 열쇠가 모양이 맞을 때만 화면에 끼우고, 서버에 열쇠가 있는지 알려 준다', () => {
  const t = env();
  assert.deepEqual(injected(teacherPage(t, TK)), { key: TK, required: 'yes' });
  assert.deepEqual(injected(teacherPage(t, OTHER)), { key: OTHER, required: 'yes' }, '값이 맞는지는 서버 함수가 본다');
  assert.deepEqual(injected(teacherPage(t)), { key: '', required: 'yes' });
  for (const bad of ["x'; alert(1); '", '<script>', TK + 'A', '']) assert.equal(injected(teacherPage(t, bad)).key, '', bad);
  assert.deepEqual(injected(teacherPage(env({ teacherKey: null }))), { key: '', required: 'no' });
});

// ---------- 메뉴: 교사용 링크 복사 ----------
const linkIn = (t) => t.dialogs.at(-1).output.content.match(/<textarea id="link" readonly>([^<]*)<\/textarea>/)[1];
const noteIn = (t) => t.dialogs.at(-1).output.content.match(/<p id="note">([^<]*)<\/p>/)[1];

test('교사용 링크 복사: 열쇠가 있으면 확인 없이 링크 창만 연다 (열쇠는 바뀌지 않는다)', () => {
  const t = env();
  t.run('menuTeacherLink()');
  assert.equal(t.alerts.length, 0);
  assert.equal(t.dialogs.length, 1);
  assert.equal(t.dialogs[0].title, '교사용 링크');
  assert.equal(linkIn(t), `${URL_}?page=teacher&amp;k=${TK}`, '창의 링크(HTML 이스케이프)');
  assert.equal(noteIn(t), '');
  assert.equal(t.props.TEACHER_KEY, TK);
  assert.ok(!t.dialogs[0].output.content.includes('<?'), '풀리지 않은 템플릿 표시가 없다');
});

test('교사용 링크 복사: 열쇠가 없으면 확인을 받고 만든다 (예전 주소가 막힌다는 안내)', () => {
  const t = env({ teacherKey: null });
  t.run('menuTeacherLink()');
  assert.equal(t.alerts.length, 1);
  assert.match(t.alerts[0].msg, /예전|지금까지 쓰던/);
  const key = t.props.TEACHER_KEY;
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(linkIn(t), `${URL_}?page=teacher&amp;k=${key}`);
  assert.match(noteIn(t), /예전 교사용 주소는 열리지 않습니다/);
});

test('교사용 링크 복사: 열쇠가 없을 때 [아니요]면 아무것도 만들지 않는다', () => {
  const t = env({ teacherKey: null, answers: { alerts: ['NO'] } });
  t.run('menuTeacherLink()');
  assert.equal(t.props.TEACHER_KEY, undefined);
  assert.equal(t.dialogs.length, 0);
});

test('교사용 링크 복사: 만들 때마다 다른 무작위 열쇠(UUID 2개)', () => {
  const a = env({ teacherKey: null });
  const b = env({ teacherKey: null, uuids: ['11111111-2222-4333-8444-555555555555', '66666666-7777-4888-9999-aaaaaaaaaaaa'] });
  a.run('menuTeacherLink()');
  b.run('menuTeacherLink()');
  assert.notEqual(a.props.TEACHER_KEY, b.props.TEACHER_KEY);
});

test('편집자가 아니면 두 메뉴 모두 거부하고 열쇠를 바꾸지 않는다', () => {
  for (const fn of ['menuTeacherLink()', 'menuTeacherKeyRenew()']) {
    const t = env({ email: 'student@example.com' });
    t.run(fn);
    assert.equal(t.props.TEACHER_KEY, TK);
    assert.equal(t.dialogs.length, 0);
    assert.match(t.alerts.at(-1).msg, /편집자만/);
  }
});

// ---------- 웹앱 주소 ----------
test('getUrl()이 배포 주소(/exec)가 아니면 관리자가 붙여 넣은 주소를 점검해 저장해 쓰고, 다음에는 묻지 않는다', () => {
  const DEV = 'https://script.google.com/macros/s/EXAMPLE/dev';
  const t = env({ serverUrl: DEV, webApps: { [URL_]: 'live' }, answers: { prompts: [{ button: 'OK', text: '  ' + URL_ + ' ' }] } });
  t.run('menuTeacherLink()');
  assert.equal(t.props.WEB_APP_URL, URL_);
  assert.equal(linkIn(t), `${URL_}?page=teacher&amp;k=${TK}`);
  t.run('menuTeacherLink()');
  assert.equal(t.prompts.length, 1, '두 번째는 저장한 주소를 쓴다');
});

test('getUrl()이 비었고 붙여 넣은 주소가 틀리거나 취소하면 링크를 만들지 않는다', () => {
  for (const answer of [{ button: 'OK', text: 'https://example.com/exec' }, { button: 'OK', text: URL_.replace('/exec', '/dev') }, { button: 'CANCEL', text: URL_ }]) {
    const t = env({ teacherKey: null, serverUrl: '', webApps: { [URL_]: 'live' }, answers: { prompts: [answer] } });
    t.run('menuTeacherLink()');
    assert.equal(t.dialogs.length, 0);
    assert.equal(t.props.TEACHER_KEY, undefined, '주소를 모르면 열쇠도 만들지 않는다');
    assert.equal(t.props.WEB_APP_URL, undefined);
  }
});

// 웹앱 주소 점검 표 (2026-12-22 실제 시트: getUrl()이 이미 없어진 배포 주소(404)를 줬다).
// 후보는 저장한 주소 → getUrl() 순서, ?page=listcheck 점검을 통과한 첫 주소를 쓴다. 다 안 되면 붙여 넣게 하고 그것도 점검한다.
const SAVED = 'https://script.google.com/macros/s/SAVEDDEPLOY/exec';
const PASTED = 'https://script.google.com/macros/s/PASTEDDEPLOY/exec';
test('웹앱 주소 점검 표: 통과한 주소만 링크에 쓰고, 다르면 저장한다', () => {
  const rows = [
    // [이름, 저장한 주소, webApps, 붙여 넣기, 기대 링크 주소(null=링크 없음), 기대 저장값, 기대 안내 제목]
    ['저장한 주소 404 + getUrl() 살아 있음 → getUrl()을 쓰고 저장', SAVED, { [SAVED]: 404, [URL_]: 'live' }, null, URL_, URL_, null],
    ['getUrl() 404 + 저장한 주소 살아 있음 → 저장한 주소', SAVED, { [SAVED]: 'live', [URL_]: 404 }, null, SAVED, SAVED, null],
    ['저장한 주소가 없고 getUrl() 살아 있음 → getUrl()을 저장', null, { [URL_]: 'live' }, null, URL_, URL_, null],
    ['저장한 주소 옛 코드 + getUrl() 살아 있음 → getUrl()', SAVED, { [SAVED]: 'old', [URL_]: 'live' }, null, URL_, URL_, null],
    ['둘 다 404 + 붙여 넣은 주소 살아 있음 → 붙여 넣은 주소를 저장', SAVED, { [SAVED]: 404, [URL_]: 404, [PASTED]: 'live' }, PASTED, PASTED, PASTED, null],
    ['둘 다 404 + 붙여 넣은 주소도 404 → 닿지 못함 안내', SAVED, { [SAVED]: 404, [URL_]: 404, [PASTED]: 404 }, PASTED, null, SAVED, '이 시트의 웹앱 주소에 닿지 못했습니다'],
    ['둘 다 404 + 붙여 넣은 주소 네트워크 오류 → 닿지 못함 안내', SAVED, { [SAVED]: 404, [URL_]: 404, [PASTED]: 'down' }, PASTED, null, SAVED, '이 시트의 웹앱 주소에 닿지 못했습니다'],
    ['둘 다 404 + 붙여 넣은 주소 옛 코드 → 옛 코드 안내', SAVED, { [SAVED]: 404, [URL_]: 404, [PASTED]: 'old' }, PASTED, null, SAVED, '이 시트의 웹앱 주소가 옛 코드로 배포돼 있습니다'],
  ];
  for (const [name, saved, webApps, pasted, link, stored, alertTitle] of rows) {
    const t = env({ props: saved ? { WEB_APP_URL: saved } : {}, webApps, answers: { prompts: pasted ? [{ button: 'OK', text: pasted }] : [] } });
    t.run('menuTeacherLink()');
    assert.equal(t.prompts.length, pasted ? 1 : 0, `${name}: 붙여 넣기를 묻는지`);
    if (pasted) assert.match(t.prompts[0].msg, /이 시트가 알고 있는 웹앱 주소가 열리지 않습니다.*배포 관리/, `${name}: 알던 주소가 안 열린다는 안내`);
    if (link) assert.equal(linkIn(t), `${link}?page=teacher&amp;k=${TK}`, name);
    else assert.equal(t.dialogs.length, 0, `${name}: 링크 창을 열지 않는다`);
    assert.equal(t.props.WEB_APP_URL, stored, `${name}: 저장값`);
    if (alertTitle) assert.equal(t.alerts.at(-1).title, alertTitle, name);
    assert.ok(t.fetched.every((u) => /\?page=listcheck&n=[0-9a-f]{32}$/.test(u)), `${name}: 점검 말고는 부르지 않는다`);
  }
});

test('웹앱 주소 점검: 아는 주소가 하나도 없을 때의 붙여 넣기 안내는 예전 그대로', () => {
  const t = env({ serverUrl: '', answers: { prompts: [{ button: 'CANCEL' }] } });
  t.run('menuTeacherLink()');
  assert.ok(!/열리지 않습니다/.test(t.prompts[0].msg));
  assert.match(t.prompts[0].msg, /배포 관리/);
});

test('webAppSelfCheck_: 머리말이면 ok, 200의 다른 답은 old, 그 밖(404·403·네트워크·모양 틀림)은 unreachable', () => {
  const t = env({ webApps: { [URL_]: 'live', [SAVED]: 'old', [PASTED]: 403 } });
  assert.equal(t.run(`webAppSelfCheck_(${JSON.stringify(URL_)})`), 'ok');
  assert.equal(t.run(`webAppSelfCheck_(${JSON.stringify(SAVED)})`), 'old');
  assert.equal(t.run(`webAppSelfCheck_(${JSON.stringify(PASTED)})`), 'unreachable');
  assert.equal(t.run("webAppSelfCheck_('https://script.google.com/macros/s/NOWHERE/exec')"), 'unreachable');
  assert.equal(t.run("webAppSelfCheck_('https://example.com/exec')"), 'unreachable');
  assert.equal(t.fetchOptions[0].followRedirects, true);
  assert.equal(t.fetchOptions[0].muteHttpExceptions, true);
});

// ---------- 메뉴: 교사용 열쇠 새로 만들기 ----------
for (const [name, answers] of [['첫 확인에서 아니요', ['NO']], ['두 번째 확인에서 아니요', ['YES', 'NO']]]) {
  test(`교사용 열쇠 새로 만들기: ${name}면 바꾸지 않는다`, () => {
    const t = env({ answers: { alerts: answers } });
    t.run('menuTeacherKeyRenew()');
    assert.equal(t.props.TEACHER_KEY, TK);
    assert.equal(t.dialogs.length, 0);
  });
}

test('교사용 열쇠 새로 만들기: 두 번 확인 뒤 바꾸고 새 링크 창을 연다', () => {
  const t = env({ answers: { alerts: ['YES', 'YES'] } });
  t.run('menuTeacherKeyRenew()');
  assert.equal(t.alerts.length, 2);
  assert.match(t.alerts[0].msg, /이전 교사용 링크는 더 이상 열리지 않습니다/);
  assert.notEqual(t.props.TEACHER_KEY, TK);
  assert.equal(linkIn(t), `${URL_}?page=teacher&amp;k=${t.props.TEACHER_KEY}`);
  assert.match(noteIn(t), /새로 만들었습니다/);
});

// ---------- 링크 창 ----------
const LINK_PAGE = readFileSync(new URL('../server/TeacherLinkPage.html', import.meta.url), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
test('링크 창은 서버를 부르지 않고 밖으로 아무것도 보내지 않는다', () => {
  for (const banned of ['google.script.run', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', '<img', '<iframe', 'src=', 'http://', 'https://', 'innerHTML']) {
    assert.ok(!LINK_PAGE.includes(banned), banned);
  }
  assert.ok(LINK_PAGE.includes('google.script.host.close()'));
  assert.match(LINK_PAGE, /<button[^>]*id="copy"[^>]*>복사<\/button>/);
});

test('열쇠는 로그(console)에 남기지 않는다', () => {
  const t = env({ teacherKey: null });
  t.run('menuTeacherLink()');
  CALLS.listClasses(t, 'wrong');
  assert.ok(!t.events.some((e) => e.includes(t.props.TEACHER_KEY)));
  const src = readFileSync(new URL('../server/TeacherKey.js', import.meta.url), 'utf8');
  assert.ok(!/console\.(log|error|info|warn)/.test(src));
});

test('링크 창: 링크를 QR로도 그린다(창 안의 화면용 core, 링크는 어디에도 보내지 않는다)', () => {
  const t = env();
  t.run('menuTeacherLink()');
  const html = t.dialogs.at(-1).output.content;
  assert.ok(html.includes('const qr_ ='), '화면용 core가 들어간다');
  const link = `${URL_}?page=teacher&k=${TK}`;
  // 창의 스크립트를 가짜 화면에서 돌린다
  const els = {};
  const el = (id, init = {}) => (els[id] = { id, hidden: false, value: '', textContent: '', className: '', listeners: {}, addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }, ...init });
  el('link', { value: link });
  el('message');
  el('copy');
  el('close');
  el('qr-box', { hidden: true });
  const ops = [];
  el('qr', { width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect(x, y, w, h) { ops.push([this.fillStyle, x, y, w, h]); } }) });
  const sandbox = { document: { getElementById: (id) => els[id] }, navigator: {}, google: { script: { host: { close() {} } } } };
  vm.createContext(sandbox);
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], sandbox);
  assert.equal(els['qr-box'].hidden, false);
  const qr = vm.runInContext(`qr_.encodeText(${JSON.stringify(link)}, 'M')`, sandbox);
  assert.equal(ops.length, 1 + qr.modules.flat().filter(Boolean).length);
  assert.ok(els.qr.width > 0 && els.qr.width === els.qr.height);
});

test('링크 창: 교사 안내 링크를 함께 보인다(공개 페이지 주소, 새 탭·referrer 없음, 열쇠 없음)', () => {
  const t = env();
  t.run('menuTeacherLink()');
  const html = t.dialogs.at(-1).output.content;
  const a = html.match(/<a [^>]*id="teacher-guide"[^>]*>/);
  assert.ok(a, '교사 안내 링크가 있다');
  const href = a[0].match(/href="([^"]*)"/)[1];
  assert.match(href, /^https:\/\/[^?#]*guide\/teacher\/$/, '서버가 guideUrls_().teacher를 끼운다');
  assert.ok(!href.includes(TK) && !a[0].includes(TK), '열쇠는 안내 링크에 들어가지 않는다');
  assert.match(a[0], /target="_blank"/);
  assert.match(a[0], /rel="noopener noreferrer"/);
  assert.match(a[0], /referrerpolicy="no-referrer"/);
  assert.ok(LINK_PAGE.includes('href="<?= teacherGuide ?>"'), '창 파일에는 주소를 쓰지 않는다');

  // https로 시작할 때만 보인다
  const shown = (hrefValue) => {
    const els = {};
    const el = (id, init = {}) => (els[id] = { id, hidden: false, value: '', textContent: '', className: '', listeners: {}, addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }, ...init });
    el('link', { value: `${URL_}?page=teacher&k=${TK}` });
    el('message'); el('copy'); el('close'); el('qr-box', { hidden: true }); el('qr');
    el('teacher-guide', { hidden: true, getAttribute: (n) => (n === 'href' ? hrefValue : null) });
    const sandbox = { document: { getElementById: (id) => els[id] }, navigator: {}, google: { script: { host: { close() {} } } } };
    vm.createContext(sandbox);
    for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], sandbox);
    return !els['teacher-guide'].hidden;
  };
  assert.equal(shown(href), true);
  assert.equal(shown(''), false);
  assert.equal(shown('http://example.test/'), false);
  assert.equal(shown('javascript:alert(1)'), false);
});

test('링크 창: 교사 안내 옆에 문의·소식 링크도 보인다(공개 페이지 주소, 새 탭·referrer 없음, 열쇠 없음)', () => {
  const t = env();
  t.run('menuTeacherLink()');
  const html = t.dialogs.at(-1).output.content;
  const a = html.match(/<a [^>]*id="contact-page"[^>]*>문의·소식 ↗<\/a>/);
  assert.ok(a, '문의·소식 링크가 있다');
  assert.ok(html.indexOf(a[0]) > html.indexOf('id="teacher-guide"'), '교사 안내 바로 뒤');
  const href = a[0].match(/href="([^"]*)"/)[1];
  assert.equal(href, t.run('SCREEN_PAGE_URL') + 'contact/', '서버가 guideUrls_().contact를 끼운다');
  assert.ok(!a[0].includes(TK), '열쇠는 링크에 들어가지 않는다');
  for (const want of ['target="_blank"', 'rel="noopener noreferrer"', 'referrerpolicy="no-referrer"', 'hidden']) assert.ok(a[0].includes(want), want);
  assert.ok(LINK_PAGE.includes('href="<?= contactPage ?>"'), '창 파일에는 주소를 쓰지 않는다');

  // https로 시작할 때만 보인다
  const shown = (hrefValue) => {
    const els = {};
    const el = (id, init = {}) => (els[id] = { id, hidden: false, value: '', textContent: '', className: '', listeners: {}, addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }, ...init });
    el('link', { value: `${URL_}?page=teacher&k=${TK}` });
    el('message'); el('copy'); el('close'); el('qr-box', { hidden: true }); el('qr');
    el('teacher-guide', { hidden: true, getAttribute: () => '' });
    el('contact-page', { hidden: true, getAttribute: (n) => (n === 'href' ? hrefValue : null) });
    const sandbox = { document: { getElementById: (id) => els[id] }, navigator: {}, google: { script: { host: { close() {} } } } };
    vm.createContext(sandbox);
    for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) vm.runInContext(m[1], sandbox);
    return !els['contact-page'].hidden;
  };
  assert.equal(shown(href), true);
  assert.equal(shown(''), false);
  assert.equal(shown('http://example.test/'), false);
  assert.equal(shown('javascript:alert(1)'), false);
});
