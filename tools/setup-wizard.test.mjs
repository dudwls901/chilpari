// `처음 설정` 창과 자동 초기화(server/SetupWizard.js, SetupPage.html)를 가짜 Apps Script로 시험한다 (이슈 #187).
// 진짜 구글 시트에서 창이 뜨고 창끼리 바뀌는지(명단 등록 ↔ 처음 설정)는 사람이 확인한다 (needs-device-test). 학교는 가상(샘플중학교).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const fakeUrl = (c) => 'https://script.google.com/macros/s/' + c.repeat(40) + '/exec';
const DIR_URL = fakeUrl('D');
const SERVER_URL = fakeUrl('S');
const SECRET = 'c'.repeat(64);
const BOARD_TOKEN = 'a'.repeat(64);
const BOARD_HASH = createHash('sha256').update(BOARD_TOKEN).digest('hex');
const HEAD_S = ['학년', '반', '번호', '이름', '표시여부'];
const setDirectoryUrl = (v) => (src) => src.replace(/^const DIRECTORY_URL = '[^']*';/m, `const DIRECTORY_URL = '${v}';`);
const NEIS_ROW = (o = {}) => ({ ATPT_OFCDC_SC_CODE: 'Z99', ATPT_OFCDC_SC_NM: 'OO교육청', SD_SCHUL_CODE: '1234567', SCHUL_NM: '샘플중학교', SCHUL_KND_SC_NM: '중학교', ORG_RDNMA: '가상시 나구 다로 1', ...o });
const neisAnswer = (url) => {
  const q = new URL(url).searchParams;
  const rows = [NEIS_ROW(), NEIS_ROW({ SD_SCHUL_CODE: '7654321', SCHUL_NM: '샘플여자중학교' })];
  const hit = q.has('SD_SCHUL_CODE') ? rows.filter((r) => r.SD_SCHUL_CODE === q.get('SD_SCHUL_CODE')) : rows.filter((r) => r.SCHUL_NM.includes(q.get('SCHUL_NM')));
  if (hit.length === 0) return { RESULT: { CODE: 'INFO-200' } };
  return { schoolInfo: [{ head: [{ list_total_count: hit.length }, { RESULT: { CODE: 'INFO-000' } }] }, { row: hit }] };
};

// sheets: 'none'(빈 새 시트) | 'ready'(학생·호출, 명단 있음) | 시트 배열
function make({ sheets = 'none', props = {}, email = 'admin@example.com', directory = () => ({ ok: true, state: 'public', school: { code: '1234567', name: '샘플중학교', region: 'OO교육청', kind: '중학교' }, secret: SECRET }), dirUrl = DIR_URL, selfLive = true, initialTriggers = [] } = {}) {
  const posts = [];
  let t;
  const callHeader = plain(setup().run('schema_.CALL_COLUMNS'));
  const list = sheets === 'none' ? [fakeSheet('시트1')]
    : sheets === 'ready' ? [fakeSheet('학생', { header: HEAD_S, data: [['1', '1', '1', '가명하나', ''], ['1', '2', '1', '가명둘', ''], ['1', '2', '2', '가명셋', '']] }), fakeSheet('호출', { header: callHeader })]
    : sheets;
  t = setup({
    sheets: list,
    props,
    email,
    teacherKey: null,
    serverUrl: SERVER_URL,
    initialTriggers,
    patch: { 'Directory.js': setDirectoryUrl(dirUrl) },
    fetchHandler: (url, options) => {
      if (url.startsWith('https://open.neis.go.kr/')) return { code: 200, body: neisAnswer(url) };
      if (url.startsWith(SERVER_URL + '?')) {
        if (!selfLive) return { code: 404, body: 'Not Found' };
        return { code: 200, body: t.run(`doGet(${JSON.stringify({ parameter: Object.fromEntries(new URL(url).searchParams) })})`).text };
      }
      if (url !== DIR_URL) return { code: 404, body: 'Not Found' };
      const body = JSON.parse(options.payload);
      posts.push(body);
      return { code: 200, body: directory(body) };
    },
  });
  t.posts = posts;
  t.setup = (req) => plain(t.sandbox.setupRun(req));
  return t;
}
const stepOf = (state, id) => state.steps.find((s) => s.id === id);

test('메뉴 `처음 설정`: 창 맨 위에 그림 설치 안내 링크가 있다 (SCREEN_PAGE_URL에서 만든 주소, 새 탭, referrer 없음)', () => {
  const t = make();
  t.run('menuSetup()');
  const html = t.dialogs[0].output.content;
  const a = (html.match(/<a [^>]*id="install-guide"[^>]*>[^<]*<\/a>/) || [''])[0];
  const checks = [
    ['주소', `href="${t.run('SCREEN_PAGE_URL')}guide/"`],
    ['새 탭', 'target="_blank"'],
    ['opener·referrer 없음', 'rel="noopener noreferrer"'],
    ['referrer 정책', 'referrerpolicy="no-referrer"'],
    ['글자', '그림으로 된 설치 안내 보기'],
  ];
  for (const [what, want] of checks) assert.ok(a.includes(want), `${what}: ${want}`);
  assert.ok(html.indexOf('id="install-guide"') < html.indexOf('id="steps"'), '체크리스트보다 위에 있다');
  assert.ok(!html.includes('<?'), '풀리지 않은 템플릿 표시가 없다');
  assert.ok(readFileSync(new URL('../server/SetupPage.html', import.meta.url), 'utf8').includes('href="<?= installGuide ?>"'), '창 파일에는 주소를 쓰지 않고 서버가 끼운다');
});

test('메뉴 `처음 설정`: 창을 열기 전에 시트와 정리 작업을 조용히 준비한다 (편집자만)', () => {
  const t = make();
  t.run('menuSetup()');
  assert.equal(t.dialogs.length, 1);
  assert.equal(t.dialogs[0].title, '칠팔이 처음 설정');
  assert.equal(t.dialogs[0].output.width, 720);
  assert.deepEqual(t.list.map((s) => s.getName()).sort(), ['학생', '호출']);
  assert.deepEqual(t.triggers.map((x) => x.handler), ['cleanupCalls']);
  assert.equal(t.alerts.length, 0);
  const stranger = make({ email: 'stranger@example.com' });
  stranger.run('menuSetup()');
  assert.equal(stranger.dialogs.length, 0);
  assert.match(stranger.alerts[0].msg, /편집자만/);
  assert.deepEqual(stranger.list.map((s) => s.getName()), ['시트1'], '편집자가 아니면 아무것도 만들지 않는다');
});

test('setupRun: 편집자가 아니면 어떤 action이든 forbidden이고 아무것도 바꾸지 않는다', () => {
  for (const action of ['state', 'init', 'webapp', 'roster', 'bells', 'search', 'register', 'link']) {
    const t = make({ email: 'stranger@example.com' });
    assert.deepEqual(t.setup({ action, url: SERVER_URL, q: '샘플', code: '1234567', confirm: true }), { ok: false, error: 'forbidden' }, action);
    assert.equal(t.list.length, 1, action);
    assert.equal(t.triggers.length, 0, action);
    assert.deepEqual(Object.keys(t.props), [], action);
    assert.deepEqual(t.posts, [], action);
  }
  const t = make();
  assert.deepEqual(t.setup({ action: '이상함' }), { ok: false, error: 'bad_request' });
  assert.deepEqual(t.setup(null), { ok: false, error: 'bad_request' });
});

test('상태: 빈 새 시트에서 열면 시트 준비는 끝나 있고, 다음 할 일은 학생 명단이다 (웹앱이 이 코드로 답할 때)', () => {
  const t = make();
  const res = t.setup({ action: 'state' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.state.steps.map((s) => [s.id, s.done]), [['sheets', true], ['webapp', true], ['roster', false], ['school', false], ['link', false]]);
  assert.equal(res.state.next, 'roster');
  assert.equal(t.props.WEB_APP_URL, SERVER_URL, '점검을 통과한 주소를 저장한다');
  assert.deepEqual(res.state.extras.map((x) => [x.id, x.done]), [['bells', false], ['neisKey', false]]);
});

test('자동 초기화는 멱등하다: 여러 번 불러도 시트·트리거가 늘지 않고, 겹친 트리거는 하나만 남긴다', () => {
  const t = make({ sheets: 'ready', initialTriggers: [{ handler: 'cleanupCalls', type: 'CLOCK' }, { handler: 'cleanupCalls', type: 'CLOCK' }] });
  for (let i = 0; i < 3; i++) t.setup({ action: 'state' });
  t.run('menuRosterDialog()');
  t.run('ensureSetupQuietly_()');
  assert.deepEqual(t.triggers.map((x) => x.handler), ['cleanupCalls']);
  assert.deepEqual(t.list.map((s) => s.getName()), ['학생', '호출']);
  for (const s of t.list) assert.deepEqual(s.log.values, [], `${s.getName()}에 쓰지 않는다`);
});

test('머리글이 다른 시트는 건드리지 않고 시트 준비 항목에 남는다', () => {
  const wrong = fakeSheet('학생', { header: ['학년', '반', '번호', '성명', '표시여부'] });
  const t = make({ sheets: [wrong] });
  const res = t.setup({ action: 'init' });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'mismatch');
  assert.equal(res.state.next, 'sheets');
  assert.match(stepOf(res.state, 'sheets').detail, /'학생' 탭의 머리글이 칠팔이와 다릅니다/);
  assert.deepEqual(wrong.log.values, []);
  assert.ok(t.ss.getSheetByName('호출'), '맞는 쪽(호출)은 만든다');
  assert.equal(t.setup({ action: 'roster' }).error, 'mismatch');
  assert.equal(t.dialogs.length, 0);
});

test('트리거를 못 켜면(승인 전) 시트 준비가 끝나지 않은 것으로 남고 init은 trigger 오류', () => {
  const t = make({ sheets: 'ready' });
  t.sandbox.ScriptApp.newTrigger = () => { throw new Error('권한 없음 (시험용)'); };
  const res = t.setup({ action: 'init' });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'trigger');
  assert.equal(stepOf(res.state, 'sheets').done, false);
  assert.match(stepOf(res.state, 'sheets').detail, /정리 작업.*켜지 못했습니다/);
});

test('웹앱: 알던 주소가 열리지 않으면 웹앱 단계와 배포 절차를 보이고, 붙여 넣은 주소는 점검을 통과해야 저장한다', () => {
  const t = make({ sheets: 'ready', selfLive: false });
  const s = t.setup({ action: 'state' }).state;
  assert.equal(s.next, 'webapp');
  assert.equal(s.webapp, 'unreachable');
  assert.ok(s.deploySteps.length >= 5);
  assert.match(s.deploySteps.join('\n'), /모든 사용자/);
  assert.equal(t.setup({ action: 'webapp', url: 'https://example.com/x' }).error, 'bad_url');
  assert.equal(t.setup({ action: 'webapp', url: fakeUrl('Q') }).error, 'unreachable');
  assert.equal(t.props.WEB_APP_URL, undefined);
  t.sandbox.ScriptApp.getService = () => ({ getUrl: () => '' });
  assert.equal(t.setup({ action: 'state' }).state.webapp, 'none', '배포하지 않았으면 none');
});

test('명단: 명단 등록 창으로 바꿔 열고, 명단이 들어오면 항목이 끝난다 (학급 수·인원)', () => {
  const t = make();
  assert.deepEqual(t.setup({ action: 'roster' }), { ok: true });
  assert.equal(t.dialogs.at(-1).title, '명단 등록');
  const ready = make({ sheets: 'ready' }).setup({ action: 'state' }).state;
  assert.equal(stepOf(ready, 'roster').done, true);
  assert.equal(stepOf(ready, 'roster').detail, '2개 학급, 3명');
  assert.equal(ready.next, 'school');
});

test('학교 찾기: 이름이 비면 저장된 NEIS 학교를 제안하고, 이름이면 NEIS에서 직접(키 없이) 찾는다. 후보에는 공개 값만 있다', () => {
  const t = make({ sheets: 'ready', props: { NEIS_OFFICE_CODE: 'Z99', NEIS_SCHOOL_CODE: '1234567' } });
  const sug = t.setup({ action: 'search', q: '' });
  assert.equal(sug.suggested, true);
  assert.deepEqual(sug.schools, [{ code: '1234567', name: '샘플중학교', region: 'OO교육청', kind: '중학교', address: '가상시 나구 다로' }]);
  const none = make({ sheets: 'ready' }).setup({ action: 'search', q: '' });
  assert.deepEqual([none.status, none.schools, none.suggested], ['empty', [], false]);
  const found = t.setup({ action: 'search', q: ' 샘플 ' });
  assert.equal(found.status, 'ok');
  assert.deepEqual(found.schools.map((c) => c.code), ['1234567', '7654321']);
  assert.deepEqual(Object.keys(found.schools[0]).sort(), ['address', 'code', 'kind', 'name', 'region']);
  assert.ok(t.fetched.filter((u) => u.includes('schoolInfo')).every((u) => !u.includes('KEY=')));
  assert.deepEqual(t.posts, [], '목록 서비스에 묻지 않는다');
  const empty = t.setup({ action: 'search', q: '없는학교' });
  assert.equal(empty.status, 'empty');
  assert.equal(empty.notice.title, '찾은 학교가 없습니다');
});

test('학교 등록: 고른 학교 코드로 NEIS 공식 정보를 다시 읽어 등록하고, 열쇠·토큰을 만들고, NEIS 학교로도 저장한다. 다음은 교사용 링크', () => {
  const t = make({ sheets: 'ready' });
  const res = t.setup({ action: 'register', code: '1234567' });
  assert.equal(res.ok, true);
  assert.equal(res.notice.title, '등록했습니다');
  assert.deepEqual(t.posts.map((p) => p.action), ['register']);
  assert.equal(t.posts[0].code, '1234567');
  assert.equal(t.posts[0].url, SERVER_URL);
  assert.equal(t.props.DIRECTORY_CODE, '1234567');
  assert.equal(t.props.DIRECTORY_NAME, '샘플중학교');
  assert.equal(t.props.NEIS_OFFICE_CODE, 'Z99');
  assert.equal(t.props.NEIS_SCHOOL_CODE, '1234567');
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(t.props.TEACHER_KEY), '교사용 열쇠를 만든다');
  assert.equal(createHash('sha256').update(t.props.BOARD_TOKEN).digest('hex'), t.props.BOARD_TOKEN_HASH, '칠판 토큰을 만든다');
  assert.equal(res.state.next, 'link');
  assert.match(stepOf(res.state, 'school').detail, /샘플중학교 등록됨 · 급식·학사일정 나옴/);
  const sent = JSON.stringify(t.posts);
  assert.ok(!sent.includes(t.props.TEACHER_KEY) && !sent.includes(t.props.BOARD_TOKEN));
});

test('학교 등록: 막히는 경우 (표) — 요청을 보내지 않고 고정 오류로 답한다', () => {
  const rows = [
    ['학교 코드 모양이 틀림', {}, { code: '12' }, 'bad_request'],
    ['목록 서비스 준비 전', { dirUrl: '' }, { code: '1234567' }, 'directory_not_ready'],
    ['웹앱이 열리지 않음', { selfLive: false }, { code: '1234567' }, 'webapp'],
    ['해시만 있는 이전 서버는 한 번 묻는다', { props: { TEACHER_KEY: TEST_TEACHER_KEY, BOARD_TOKEN_HASH: BOARD_HASH } }, { code: '1234567' }, 'confirm_token'],
  ];
  for (const [name, opts, req, error] of rows) {
    const t = make({ sheets: 'ready', ...opts });
    const res = t.setup({ action: 'register', ...req });
    assert.equal(res.ok, false, name);
    assert.equal(res.error, error, name);
    assert.deepEqual(t.posts, [], name);
    assert.equal(t.props.DIRECTORY_CODE, undefined, name);
  }
  const t = make({ sheets: 'ready', props: { TEACHER_KEY: TEST_TEACHER_KEY, BOARD_TOKEN_HASH: BOARD_HASH } });
  assert.match(t.setup({ action: 'register', code: '1234567' }).message, /QR로 다시 연결/);
  assert.equal(t.props.BOARD_TOKEN_HASH, BOARD_HASH, '묻기만 하고 바꾸지 않는다');
  const yes = t.setup({ action: 'register', code: '1234567', confirmToken: true });
  assert.equal(yes.ok, true);
  assert.notEqual(t.props.BOARD_TOKEN_HASH, BOARD_HASH);
});

test('학교 등록: 목록 서비스가 거절하면 그 안내를 돌려주고 기록을 남기지 않는다', () => {
  const t = make({ sheets: 'ready', directory: () => ({ ok: false, error: 'check_failed' }) });
  const res = t.setup({ action: 'register', code: '1234567' });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'register');
  assert.equal(res.notice.title, '등록하지 못했습니다');
  assert.equal(t.props.DIRECTORY_CODE, undefined);
  assert.equal(t.props.NEIS_SCHOOL_CODE, undefined);
});

test('교사용 링크: 열쇠가 있으면 링크를 돌려주고 항목이 끝난다. 없으면 한 번 확인한 뒤 만든다', () => {
  const t = make({ sheets: 'ready', props: { TEACHER_KEY: TEST_TEACHER_KEY, DIRECTORY_CODE: '1234567' } });
  const res = t.setup({ action: 'link' });
  assert.equal(res.ok, true);
  assert.equal(res.link, SERVER_URL + '?page=teacher&k=' + TEST_TEACHER_KEY);
  assert.equal(t.props.TEACHER_LINK_SHOWN, '1');
  assert.equal(res.state.next, null, '모두 끝');
  const none = make({ sheets: 'ready' });
  const ask = none.setup({ action: 'link' });
  assert.equal(ask.error, 'confirm_key');
  assert.equal(none.props.TEACHER_KEY, undefined);
  const made = none.setup({ action: 'link', confirm: true });
  assert.equal(made.ok, true);
  assert.match(made.note, /새 교사용 링크/);
  assert.ok(made.link.endsWith('&k=' + none.props.TEACHER_KEY));
  assert.equal(make({ sheets: 'ready', selfLive: false, props: { TEACHER_KEY: TEST_TEACHER_KEY } }).setup({ action: 'link' }).error, 'webapp');
});

test('메뉴 `교사용 링크 복사`로 링크를 본 것도 처음 설정의 마지막 항목을 끝낸다', () => {
  const t = make({ sheets: 'ready', props: { TEACHER_KEY: TEST_TEACHER_KEY } });
  t.run('menuTeacherLink()');
  assert.equal(t.props.TEACHER_LINK_SHOWN, '1');
});

test('상태 응답에는 웹앱 주소·열쇠·토큰·등록 비밀이 없다', () => {
  const t = make({ sheets: 'ready', props: { TEACHER_KEY: TEST_TEACHER_KEY, BOARD_TOKEN, BOARD_TOKEN_HASH: BOARD_HASH, DIRECTORY_SECRET: SECRET, DIRECTORY_CODE: '1234567', DIRECTORY_NAME: '샘플중학교', TEACHER_LINK_SHOWN: '1' } });
  const text = JSON.stringify(t.setup({ action: 'state' }));
  for (const secret of [SERVER_URL, TEST_TEACHER_KEY, BOARD_TOKEN, BOARD_HASH, SECRET]) assert.ok(!text.includes(secret), secret.slice(0, 12));
  assert.match(text, /샘플중학교/);
});

test('onOpen: 설정이 덜 됐으면 처음 설정 안내 알림을 띄우고, 다 됐으면 띄우지 않는다 (외부 요청 없음, 트리거를 만들지 않음)', () => {
  const fresh = make();
  fresh.run('onOpen()');
  assert.deepEqual(fresh.toasts.map((x) => x.title), ['칠팔이 처음 설정']);
  assert.match(fresh.toasts[0].msg, /칠팔이 > 처음 설정/);
  assert.match(fresh.toasts[0].msg, /칠팔이 > 도움말/, '그림 안내를 찾는 메뉴도 알려 준다');
  assert.equal(fresh.fetched.length, 0);
  assert.equal(fresh.triggers.length, 0, '단순 트리거는 트리거를 만들 수 없다');
  assert.deepEqual(fresh.list.map((s) => s.getName()), ['시트1'], '단순 트리거에서 시트를 바꾸지 않는다');
  const done = make({ sheets: 'ready', props: { TEACHER_KEY: TEST_TEACHER_KEY, DIRECTORY_CODE: '1234567', LAST_BACKUP_AT: String(Date.now()) } }); // 백업 알림은 tools/handover.test.mjs
  done.run('onOpen()');
  assert.deepEqual(done.toasts, []);
});

test('학교 등록 보류: 상태에 보류 안내가 실리고 학교 등록 항목은 끝나지 않으며, 시트를 열면 보류 알림을 띄운다', () => {
  const props = { TEACHER_KEY: TEST_TEACHER_KEY, DIRECTORY_SECRET: SECRET, DIRECTORY_CODE: '1234567', DIRECTORY_NAME: '샘플중학교', DIRECTORY_PENDING: '1', TEACHER_LINK_SHOWN: '1', LAST_BACKUP_AT: String(Date.now()) };
  const t = make({ sheets: 'ready', props });
  const state = t.setup({ action: 'state' }).state;
  assert.match(state.pending, /^아직 공개되지 않았습니다 \(보류\)\. 샘플중학교는 이미 다른 서버 주소로/);
  assert.equal(state.steps.find((x) => x.id === 'school').done, false);
  assert.ok(!JSON.stringify(state).includes(SECRET));
  const opened = make({ sheets: 'ready', props });
  opened.run('onOpen()');
  assert.deepEqual(opened.toasts.map((x) => x.title), ['학교 등록이 보류 중입니다']);
  assert.equal(opened.fetched.length, 0);
  const ok = make({ sheets: 'ready', props: { ...props, DIRECTORY_PENDING: undefined } });
  assert.equal(ok.setup({ action: 'state' }).state.pending, '');
});

// ---------- 창 화면 (SetupPage.html) ----------
const PAGE = readFileSync(new URL('../server/SetupPage.html', import.meta.url), 'utf8');
const SCRIPT = [...PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
// 창이 끼우는 화면용 core(qr_ 등). 실제 창에서는 <?!= include_('core_client') ?>가 이 글을 넣는다
const CORE_CLIENT = readFileSync(new URL('../server/core_client.html', import.meta.url), 'utf8').replace(/^<script>\n/, '').replace(/<\/script>\n$/, '');

function fakeEl(tag, init = {}) {
  let text = '';
  const e = {
    tag, hidden: false, disabled: false, value: '', className: '', type: '', name: '', checked: false, children: [], listeners: {}, ...init,
    get textContent() { return text; },
    set textContent(v) { text = String(v); if (text === '') e.children = []; },
    get firstChild() { return e.children[0] ?? null; },
    removeChild(c) { e.children.splice(e.children.indexOf(c), 1); return c; },
    appendChild(c) { e.children.push(c); return c; },
    setAttribute() {},
    addEventListener(type, fn) { (e.listeners[type] ??= []).push(fn); },
    fire(type, ev = {}) { (e.listeners[type] ?? []).forEach((fn) => fn(ev)); },
    focus() {}, select() {},
  };
  return e;
}
const allText = (e) => e.textContent + e.children.map(allText).join(' ');

function openPage(opts = {}) {
  const t = make(opts);
  const els = {};
  for (const m of PAGE.matchAll(/<(\w+)([^>]*?)\sid="([^"]+)"([^>]*)>/g)) {
    const attrs = `${m[2]} ${m[4]}`;
    els[m[3]] = fakeEl(m[1], { hidden: /(^|\s)hidden(\s|$)/.test(attrs), disabled: /(^|\s)disabled(\s|$)/.test(attrs) });
  }
  const calls = [];
  const qrOps = [];
  els['link-qr'].getContext = () => ({ fillStyle: '', fillRect(x, y, w, h) { qrOps.push([this.fillStyle, x, y, w, h]); } });
  const sandbox = {
    document: { getElementById: (id) => els[id], createElement: (tag) => fakeEl(tag), execCommand: () => true },
    navigator: {},
    google: { script: { host: { close: () => {} }, run: { withSuccessHandler: (ok) => ({ withFailureHandler: (fail) => new Proxy({}, { get: (_, name) => (...args) => calls.push({ name, args: plain(args), ok, fail }) }) }) } } },
  };
  vm.createContext(sandbox);
  if (opts.core !== false) vm.runInContext(CORE_CLIENT, sandbox);
  vm.runInContext(SCRIPT, sandbox);
  // 쌓인 요청을 진짜 서버 함수로 하나씩 처리한다 (처리 중에 새 요청이 쌓일 수 있다)
  const flush = () => { let n = 0; while (calls.length > 0 && n++ < 20) { const c = calls.shift(); assert.equal(c.name, 'setupRun'); c.ok(plain(t.sandbox[c.name](...c.args))); } };
  return { t, els, calls, flush, qrOps, sandbox };
}

test('창: 서버 호출은 setupRun 하나뿐이고 innerHTML·외부 요청이 없다, 스크립트 문법이 맞다', () => {
  assert.doesNotThrow(() => new vm.Script(SCRIPT));
  assert.deepEqual([...new Set([...SCRIPT.matchAll(/\.(\w+)\(req\)/g)].map((m) => m[1]))], ['setupRun']);
  assert.equal((SCRIPT.match(/google\.script\.run/g) || []).length, 1);
  for (const bad of ['innerHTML', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'localStorage']) assert.ok(!SCRIPT.includes(bad), bad);
});

test('창: 열면 상태를 읽어 체크리스트를 그리고, 다음 할 일(명단) 단추만 보인다', () => {
  const p = openPage();
  assert.deepEqual(p.calls.map((c) => c.args[0].action), ['state']);
  p.flush();
  const items = p.els.steps.children;
  assert.equal(items.length, 5);
  assert.deepEqual(items.map((li) => li.className), ['done', 'done', 'now', '', '']);
  assert.equal(items[0].children[0].textContent, '✓');
  assert.equal(p.els['panel-title'].textContent, '학생 명단을 넣습니다');
  assert.equal(p.els['p-roster'].hidden, false);
  assert.equal(p.els['p-school'].hidden, true);
  p.els['roster-btn'].fire('click');
  p.flush();
  assert.equal(p.t.dialogs.at(-1).title, '명단 등록');
});

test('창: 학교 찾기 → 고르기 → 등록 → 교사용 링크 → 복사까지 창 하나에서 끝난다', () => {
  const p = openPage({ sheets: 'ready' });
  p.flush(); // 상태 + 저장된 학교 제안(없음)
  assert.equal(p.els['p-school'].hidden, false);
  assert.equal(p.els['register-btn'].disabled, true);
  p.els['school-q'].value = '샘플';
  p.els['search-btn'].fire('click');
  p.flush();
  assert.equal(p.els.cands.children.length, 2);
  assert.match(allText(p.els.cands), /샘플중학교 \(중학교\)/);
  const radio = p.els.cands.children[0].children[0];
  radio.fire('change');
  assert.equal(p.els['register-btn'].disabled, false);
  p.els['register-btn'].fire('click');
  p.flush();
  assert.equal(p.t.props.DIRECTORY_CODE, '1234567');
  assert.match(p.els.message.textContent, /등록했습니다/);
  assert.equal(p.els['p-link'].hidden, false, '다음 할 일은 교사용 링크');
  p.els['link-btn'].fire('click');
  p.flush();
  assert.equal(p.els.link.hidden, false);
  assert.ok(p.els.link.value.startsWith(SERVER_URL + '?page=teacher&k='));
  assert.equal(p.els['copy-btn'].hidden, false);
  assert.equal(p.els['link-qr-box'].hidden, false, '링크 QR도 보인다');
  const qr = vm.runInContext(`qr_.encodeText(${JSON.stringify(p.els.link.value)}, 'M')`, p.sandbox);
  assert.equal(p.qrOps.length, 1 + qr.modules.flat().filter(Boolean).length, '링크 그대로를 QR로 그렸다');
  assert.equal(p.els['link-qr'].width, p.els['link-qr'].height);
  assert.equal(p.els['panel-title'].textContent, '모두 끝났습니다');
  p.els['copy-btn'].fire('click');
  assert.match(p.els.message.textContent, /복사했습니다/);
});

test('창: 저장된 NEIS 학교가 있으면 미리 골라 두고 바로 등록할 수 있다', () => {
  const p = openPage({ sheets: 'ready', props: { NEIS_OFFICE_CODE: 'Z99', NEIS_SCHOOL_CODE: '1234567' } });
  p.flush();
  assert.equal(p.els.cands.children.length, 1);
  assert.equal(p.els.cands.children[0].children[0].checked, true);
  assert.equal(p.els['register-btn'].disabled, false);
  assert.match(p.els.message.textContent, /이미 저장된 학교/);
});

test('창: 확인이 필요한 단계(이전 서버의 칠판 토큰)는 창 안에서 묻고, 그만두면 아무것도 바꾸지 않는다', () => {
  const p = openPage({ sheets: 'ready', props: { TEACHER_KEY: TEST_TEACHER_KEY, BOARD_TOKEN_HASH: BOARD_HASH, NEIS_OFFICE_CODE: 'Z99', NEIS_SCHOOL_CODE: '1234567' } });
  p.flush();
  p.els['register-btn'].fire('click');
  p.flush();
  assert.equal(p.els['p-confirm'].hidden, false);
  assert.match(p.els.message.textContent, /QR로 다시 연결/);
  p.els['confirm-no'].fire('click');
  assert.equal(p.calls.length, 0);
  assert.equal(p.t.props.BOARD_TOKEN_HASH, BOARD_HASH);
  p.els['register-btn'].fire('click');
  p.flush();
  p.els['confirm-yes'].fire('click');
  p.flush();
  assert.equal(p.t.props.DIRECTORY_CODE, '1234567');
});

test('창: 웹앱 단계는 배포 절차를 번호로 보이고, 붙여 넣은 주소가 틀리면 고정 문구로 알린다', () => {
  const p = openPage({ sheets: 'ready', selfLive: false });
  p.flush();
  assert.equal(p.els['p-webapp'].hidden, false);
  assert.ok(p.els['deploy-steps'].children.length >= 5);
  p.els['webapp-url'].value = 'https://example.com';
  p.els['webapp-btn'].fire('click');
  p.flush();
  assert.match(p.els.message.textContent, /\/exec 로 끝나는 주소/);
  assert.equal(p.els.message.className, 'bad');
});

test('창: 교사용 링크 QR은 창 안에서만 그리고, 그릴 수 없으면(core 없음) 숨긴 채 링크·복사는 그대로', () => {
  assert.ok(PAGE.includes("<?!= include_('core_client') ?>"), '화면용 core를 끼운다(외부 자원 없음)');
  assert.ok(!/<script[^>]+src=/i.test(PAGE));
  const p = openPage({ sheets: 'ready', core: false, props: { NEIS_OFFICE_CODE: 'Z99', NEIS_SCHOOL_CODE: '1234567' } });
  p.flush();
  p.els['register-btn'].fire('click');
  p.flush();
  p.els['link-btn'].fire('click');
  p.flush();
  assert.equal(p.els.link.hidden, false);
  assert.equal(p.els['link-qr-box'].hidden, true);
  assert.equal(p.qrOps.length, 0);
  assert.equal(p.els['copy-btn'].hidden, false);
});
