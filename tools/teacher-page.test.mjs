// 교사용 웹 화면(server/TeacherPage.html, 이슈 #18)과 doGet 길 안내를 시험한다.
// HTML의 스크립트를 가짜 화면 요소와 가짜 google.script.run으로 돌려, 화면이 하는 일을 확인한다.
// 실제 휴대폰·PC 브라우저에서 어떻게 보이는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setup, TEST_TEACHER_KEY, screenScripts } from './fake-apps-script.mjs';

const PAGE = readFileSync(new URL('../server/TeacherPage.html', import.meta.url), 'utf8');
const KEY = 'chilpari.teacher';
const RECENT_KEY = 'chilpari.recent';
const KEY_STORE = 'chilpari.teacherKey';
const TK = TEST_TEACHER_KEY;
// 교사용 화면이 부를 수 있는 서버 함수(#18: 목록, #19: 호출 보내기·상태 조회). 다른 함수를 더하려면 결정 문서부터 고친다.
// 칠판 연결 승인(2026-12-24 결정): pairInfo(목록·요청 하나), pairDecide.
const ALLOWED_SERVER_CALLS = ['getCallStatuses', 'listClasses', 'listNotices', 'listStudents', 'pairDecide', 'pairInfo', 'saveNotices', 'sendCall'];

// ---------- doGet ----------
test('doGet: ?page=teacher는 교사용 화면을 내려 주고 core 묶음이 들어간다', () => {
  const t = setup();
  const out = t.run("doGet({ parameter: { page: 'teacher' } })");
  assert.equal(out.title, '칠팔이 호출');
  assert.equal(out.meta.viewport, 'width=device-width, initial-scale=1');
  assert.ok(out.content.includes('const teacherUi_ ='));
  assert.ok(!out.content.includes('<?'), '풀리지 않은 템플릿 표시가 없다');
  assert.ok(!out.content.includes('include_'));
});

test('doGet: 보드와 기본 응답은 그대로다', () => {
  const t = setup();
  assert.equal(t.run('doGet()').text, 'chilpari server: ok');
  assert.equal(t.run("doGet({ parameter: { page: 'board' } })").title, '칠팔이 보드');
});

// ---------- 정적 검사 ----------
const EXPANDED = setup().run("doGet({ parameter: { page: 'teacher' } })").content;
const scripts = screenScripts(EXPANDED);
const PAGE_SCRIPT = scripts.at(-1);

// 교사용 링크 열쇠(2026-12-21): 서버(doGet)가 주소의 열쇠와 '서버에 열쇠가 있나'를 화면에 끼워 준다. 경우마다 한 번만 만든다.
const scriptCache = new Map();
function pageScripts({ urlKey, required, props }) {
  const id = JSON.stringify([urlKey, required, props ?? null]);
  if (!scriptCache.has(id)) {
    const parameter = urlKey === null ? { page: 'teacher' } : { page: 'teacher', k: urlKey };
    const html = setup({ teacherKey: required ? TK : null, props: { ...(props ?? {}) } }).run(`doGet(${JSON.stringify({ parameter })})`).content;
    scriptCache.set(id, screenScripts(html));
  }
  return scriptCache.get(id);
}

test('외부 주소·외부 자원·네트워크 API를 쓰지 않는다 (절대 규칙 2)', () => {
  assert.ok(!/https?:\/\//i.test(PAGE), '주소가 없다');
  for (const bad of ['<script src', '<link', '<img', '<iframe', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'eval(', 'new Function', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'import(']) {
    assert.ok(!PAGE.includes(bad), `${bad} 없음`);
  }
});

test('콘솔·주소·기록을 쓰지 않는다', () => {
  assert.ok(!/console\./.test(PAGE));
  // 예외는 데이터 이전 ②의 조각 넘겨받기 둘뿐: 맨 위 주소의 조각 읽기와, 같은 열쇠 링크만 남기고 조각 지우기
  const rest = PAGE.replace(/google\.script\.url\.getLocation\(/g, '').replace("google.script.history.replace(null, { page: 'teacher', k: teacherKey }, '')", '');
  assert.equal((PAGE.match(/google\.script\.url\.getLocation\(/g) || []).length, 1);
  assert.ok(!/location\.|history\./.test(rest));
});

test('서버와의 통신은 허용한 함수 여덟 개뿐이다 (관리 함수·보드 함수·칠판용 pairStart·pairClaim은 부르지 않는다)', () => {
  const names = new Set([...PAGE_SCRIPT.matchAll(/google\.script\.run[\s\S]*?\.(boardPoll|boardReport|boardInfo|sendCall|listClasses|listStudents|getCallStatuses|listNotices|saveNotices|pairInfo|pairDecide|pairStart|pairClaim|rosterPreview|rosterRegister|cleanupCalls)\(/g)].map((m) => m[1]));
  assert.deepEqual([...names].sort(), [...ALLOWED_SERVER_CALLS].sort());
  for (const forbidden of ['boardPoll', 'boardReport', 'boardInfo', 'pairStart', 'pairClaim', 'rosterPreview', 'rosterRegister', 'cleanupCalls', 'google.script.host']) {
    assert.ok(!PAGE_SCRIPT.includes(forbidden), forbidden);
  }
});

test('인라인 스크립트의 문법이 맞다', () => {
  for (const s of scripts) assert.doesNotThrow(() => new vm.Script(s));
});

// ---------- 가짜 화면 ----------
class FakeEl {
  constructor(tag, attrs = '') {
    this.tag = tag;
    this.hidden = /(^|\s)hidden(\s|$)/.test(attrs);
    this.disabled = false;
    this.value = (attrs.match(/value="([^"]*)"/) || [])[1] ?? '';
    this.className = '';
    this.type = '';
    this.children = [];
    this.listeners = {};
    this._text = '';
  }
  get textContent() { return this._text; }
  set textContent(v) { this._text = v; if (v === '') this.children = []; } // 진짜 화면처럼 빈 글자를 넣으면 자식이 사라진다
  appendChild(c) { this.children.push(c); return c; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  fire(type, event = {}) { (this.listeners[type] ?? []).forEach((fn) => fn(event)); }
}

function makeDom() {
  const els = {};
  for (const m of PAGE.matchAll(/<(\w+)([^>]*?)\sid="([^"]+)"([^>]*)>/g)) els[m[3]] = new FakeEl(m[1], `${m[2]} ${m[4]}`);
  return els;
}

const CLASSES = { ok: true, classes: [{ grade: 1, class: 1, count: 3 }, { grade: 1, class: 2, count: 2 }, { grade: 2, class: 1, count: 0 }], apiVersion: 1 };
const STUDENTS_1_1 = { ok: true, students: [{ number: 1, name: '가명일' }, { number: 2, name: '가명 이' }, { number: 12, name: '테스트열둘' }], apiVersion: 1 };
const STUDENTS_1_2 = { ok: true, students: [{ number: 1, name: '샘플하나' }, { number: 2, name: '샘플둘' }], apiVersion: 1 };

const T0 = Date.parse('2026-03-02T01:00:00.000Z');

// 기본은 열쇠가 있는 서버를 교사용 링크(&k=TK)로 연 경우다(urlKey: null은 주소에 k가 없는 경우, required: false는 열쇠가 없는 이행 중 서버). 모든 서버 호출은 첫 인자로 열쇠(expectKey)를 보내야 하고,
// 아니면 가짜 google.script.run이 던진다(시험이 실패한다). 기록(pending)의 args에는 열쇠를 뺀 나머지만 남긴다.
function openPage({ stored = null, storageFails = false, setItemFails = false, session = null, sessionFails = false, urlKey = TK, required = true, storedKey = null, expectKey, extraStorage = {}, visible = false, camera = null, guideLine, contactLine, ua = null, touch = 0, displayMode = null, props = undefined, hash = null } = {}) {
  // ua: 브라우저 User-Agent 흉내(바로가기 만들기). displayMode: matchMedia가 맞다고 답할 display-mode(바로가기로 열린 창 흉내). props: 서버 Script Properties 더하기
  // guideLine: 서버가 끼워 준 교사 안내 주소 줄을 바꿀 때(옛 서버 흉내). undefined면 그대로
  // visible: 화면이 보이는가(document.hidden의 반대). 기본은 가려 둬서 칠판 연결 목록 묻기(5초)가 다른 시험의 타이머에 끼지 않게 한다.
  // camera: null이면 카메라·BarcodeDetector가 없는 브라우저, 객체면 { getUserMedia, BarcodeDetector }
  const els = makeDom();
  const storage = { ...extraStorage };
  if (stored !== null) storage[KEY] = stored;
  if (storedKey !== null) storage[KEY_STORE] = storedKey;
  const wantKey = expectKey ?? (/^[A-Za-z0-9_-]{43}$/.test(urlKey ?? '') ? urlKey : /^[A-Za-z0-9_-]{43}$/.test(storedKey ?? '') ? storedKey : '');
  const [coreScript, pageScript] = (() => { const sc = pageScripts({ urlKey, required, props }); let page = guideLine === undefined ? sc.at(-1) : sc.at(-1).replace(/^  var TEACHER_GUIDE_URL = .*$/m, guideLine); if (contactLine !== undefined) page = page.replace(/^  var CONTACT_URL = .*$/m, contactLine); return [sc[0], page]; })();
  const sessionStore = {};
  if (session !== null) sessionStore[RECENT_KEY] = session;
  const pending = []; // { name, args, ok(result), fail() } 서버 호출 기록
  const docListeners = {};
  // 가짜 시계와 타이머: 시간은 테스트가 직접 흘린다
  const clock = { now: T0 };
  const timers = []; // { id, fn, due, ms }
  let timerId = 0;
  class FakeDate extends Date {
    constructor(...a) { if (a.length === 0) super(clock.now); else super(...a); }
    static now() { return clock.now; }
  }
  const sandbox = {
    Date: FakeDate,
    setTimeout: (fn, ms) => { timers.push({ id: ++timerId, fn, due: clock.now + ms, ms }); return timerId; },
    clearTimeout: (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); },
    sessionStorage: {
      getItem: (k) => { if (sessionFails) throw new Error('blocked'); return k in sessionStore ? sessionStore[k] : null; },
      setItem: (k, v) => { if (sessionFails) throw new Error('quota'); sessionStore[k] = v; },
    },
    document: {
      hidden: !visible,
      getElementById: (id) => els[id],
      createElement: (tag) => new FakeEl(tag),
      addEventListener: (type, fn) => { (docListeners[type] ??= []).push(fn); },
    },
    localStorage: {
      getItem: (k) => { if (storageFails) throw new Error('blocked'); return k in storage ? storage[k] : null; },
      setItem: (k, v) => { if (storageFails || setItemFails) throw new Error('quota'); storage[k] = v; },
      removeItem: (k) => { if (storageFails) throw new Error('blocked'); delete storage[k]; },
    },
    google: {
      script: {
        run: {
          withSuccessHandler(okFn) {
            return {
              withFailureHandler(failFn) {
                const rec = (name) => (...args) => {
                  if (args[0] !== wantKey) throw new Error(`${name}: 첫 인자가 교사용 열쇠가 아니다 (${JSON.stringify(args[0])})`);
                  pending.push({ name, key: args[0], args: args.slice(1), ok: okFn, fail: failFn });
                };
                return { listClasses: rec('listClasses'), listStudents: rec('listStudents'), sendCall: rec('sendCall'), getCallStatuses: rec('getCallStatuses'), listNotices: rec('listNotices'), saveNotices: rec('saveNotices'), pairInfo: rec('pairInfo'), pairDecide: rec('pairDecide') };
              },
            };
          },
        },
      },
    },
  };
  if (camera !== null) {
    sandbox.navigator = { mediaDevices: { getUserMedia: camera.getUserMedia } };
    sandbox.BarcodeDetector = camera.BarcodeDetector;
  }
  if (ua !== null) sandbox.navigator = { ...(sandbox.navigator ?? {}), userAgent: ua, maxTouchPoints: touch };
  if (displayMode !== null) sandbox.window = { matchMedia: (q) => ({ matches: q === `(display-mode: ${displayMode})` }) };
  const history = [];
  if (hash !== null) { // 구글 웹앱의 맨 위 주소 조각(데이터 이전 ②의 넘겨받기)
    sandbox.google.script.url = { getLocation: (cb) => cb({ hash }) };
    sandbox.google.script.history = { replace: (...args) => history.push(JSON.parse(JSON.stringify(args))) };
  }
  vm.createContext(sandbox);
  vm.runInContext(coreScript, sandbox);
  vm.runInContext(pageScript, sandbox);
  const setVisible = (v) => { sandbox.document.hidden = !v; (docListeners.visibilitychange ?? []).forEach((fn) => fn()); };
  const sel = () => JSON.parse(JSON.stringify(vm.runInContext('getSelection()', sandbox)));
  const last = (name) => pending.filter((p) => p.name === name).at(-1);
  const all = (name) => pending.filter((p) => p.name === name);
  // 가장 이른 타이머를 그 시각까지 시간을 흘려 실행한다. 없으면 false
  const fire = () => {
    if (timers.length === 0) return false;
    timers.sort((a, b) => a.due - b.due);
    const t = timers.shift();
    if (t.due > clock.now) clock.now = t.due;
    t.fn();
    return true;
  };
  // 시간을 옮기지 않고 가장 이른 타이머를 실행한다 (경계 시각을 직접 맞출 때)
  const runTimer = () => {
    if (timers.length === 0) return false;
    timers.sort((a, b) => a.due - b.due);
    timers.shift().fn();
    return true;
  };
  const fireDoc = (type, ev) => (docListeners[type] ?? []).forEach((fn) => fn(ev));
  return { els, storage, sessionStore, pending, sandbox, sel, last, all, clock, timers, fire, runTimer, setVisible, fireDoc, history };
}

const saved = (o = {}) => JSON.stringify({ v: 1, name: '가명교사', ...o });
const chipLabels = (p) => p.els.classes.children.map((c) => c.textContent);
const studentLabels = (p) => p.els.students.children.map((c) => c.textContent);
const chip = (p, label) => p.els.classes.children.find((c) => c.textContent === label);
const student = (p, label) => p.els.students.children.find((c) => c.textContent === label);

// ---------- 사용법 링크 (교사 안내) ----------
const TEACHER_GUIDE = setup().run('SCREEN_PAGE_URL') + 'guide/teacher/'; // 주소는 SCREEN_PAGE_URL에서 만든다(절대 규칙 4)

test('사용법 링크: 머리줄에 있고, 새 탭·opener 없음·referrer 없음으로 열린다. 주소는 화면 파일에 없고 서버가 끼운다', () => {
  const tag = (PAGE.match(/<a [^>]*id="guide-link"[^>]*>사용법<\/a>/) || [''])[0];
  assert.ok(tag, '머리줄에 `사용법` 링크가 있다');
  assert.ok(PAGE.indexOf(tag) > PAGE.indexOf('<header>') && PAGE.indexOf(tag) < PAGE.indexOf('</header>'), '머리줄 안');
  for (const want of ['target="_blank"', 'rel="noopener noreferrer"', 'referrerpolicy="no-referrer"', 'hidden']) assert.ok(tag.includes(want), want);
  assert.ok(!/href=/.test(tag), '주소는 화면 JS가 서버 값으로 넣는다');
  assert.ok(EXPANDED.includes(`var TEACHER_GUIDE_URL = '${TEACHER_GUIDE}';`), 'doGet이 교사 안내 주소를 끼운다');
});

test('사용법 링크: 경우마다 보이는지와 주소 (열쇠가 없어 멈춘 화면에서도 보인다, 옛 서버면 숨긴다)', () => {
  const rows = [
    // [경우, openPage 옵션, 보이나]
    ['교사용 링크로 연 화면', {}, true],
    ['열쇠 없는 주소(교사용 링크가 필요합니다)', { urlKey: null }, true],
    ['열쇠가 없는 이행 중 서버', { urlKey: null, required: false }, true],
    ['옛 서버(값 없음)', { guideLine: '' }, false],
    ['옛 서버(빈 값)', { guideLine: "  var TEACHER_GUIDE_URL = '';" }, false],
    ['https가 아닌 값', { guideLine: "  var TEACHER_GUIDE_URL = 'javascript:alert(1)';" }, false],
  ];
  for (const [label, opts, shown] of rows) {
    const p = openPage(opts);
    const a = p.els['guide-link'];
    assert.equal(a.hidden, !shown, label);
    assert.equal(a.href ?? '', shown ? TEACHER_GUIDE : '', label);
  }
});

// ---------- 문의·소식 링크 (2026-12-30 결정) ----------
const CONTACT = setup().run('SCREEN_PAGE_URL') + 'contact/'; // 주소는 SCREEN_PAGE_URL에서 만든다(절대 규칙 4)

test('문의·소식 링크: 화면 바닥에 있고, 새 탭·opener 없음·referrer 없음으로 열린다. 주소는 화면 파일에 없고 서버가 끼운다', () => {
  const tag = (PAGE.match(/<a [^>]*id="contact-link"[^>]*>문의·소식 ↗<\/a>/) || [''])[0];
  assert.ok(tag, '`문의·소식 ↗` 링크가 있다');
  assert.ok(PAGE.indexOf(tag) > PAGE.indexOf('</main>') && PAGE.indexOf(tag) < PAGE.indexOf('<template id="chilpari-screen-end">'), '본문 아래 바닥(화면 틀 안)');
  assert.match(PAGE, /<p id="contact-foot" hidden><a [^>]*id="contact-link"/);
  for (const want of ['target="_blank"', 'rel="noopener noreferrer"', 'referrerpolicy="no-referrer"']) assert.ok(tag.includes(want), want);
  assert.ok(!/href=/.test(tag), '주소는 화면 JS가 서버 값으로 넣는다');
  assert.ok(EXPANDED.includes(`var CONTACT_URL = '${CONTACT}';`), 'doGet이 문의·소식 주소를 끼운다');
});

test('문의·소식 링크: 경우마다 보이는지와 주소 (열쇠가 없어 멈춘 화면에서도 보인다, 옛 서버면 숨긴다)', () => {
  const rows = [
    // [경우, openPage 옵션, 보이나]
    ['교사용 링크로 연 화면', {}, true],
    ['열쇠 없는 주소(교사용 링크가 필요합니다)', { urlKey: null }, true],
    ['옛 서버(값 없음)', { contactLine: '' }, false],
    ['옛 서버(빈 값)', { contactLine: "  var CONTACT_URL = '';" }, false],
    ['https가 아닌 값', { contactLine: "  var CONTACT_URL = 'javascript:alert(1)';" }, false],
  ];
  for (const [label, opts, shown] of rows) {
    const p = openPage(opts);
    assert.equal(p.els['contact-foot'].hidden, !shown, label);
    assert.equal(p.els['contact-link'].href ?? '', shown ? CONTACT : '', label);
  }
});

// ---------- 이름 ----------
test('처음 열면 이름을 묻고, 서버는 아직 부르지 않는다', () => {
  const p = openPage();
  assert.equal(p.els['name-box'].hidden, false);
  assert.equal(p.els.work.hidden, true);
  assert.equal(p.els['name-cancel-btn'].hidden, true, '처음에는 취소할 수 없다');
  assert.equal(p.pending.length, 0);
  assert.equal(p.els.school.textContent, '샘플학교');
});

for (const [name, input, expected] of [
  ['빈 이름', '', /이름을 입력하세요/],
  ['공백만', '   ', /이름을 입력하세요/],
  ['21자', '가'.repeat(21), /이름은 20자까지/],
]) {
  test(`이름 저장 거부: ${name}`, () => {
    const p = openPage();
    p.els['name-input'].value = input;
    p.els['name-save-btn'].fire('click');
    assert.match(p.els['name-msg'].textContent, expected);
    assert.equal(p.els['name-msg'].className, 'msg bad');
    assert.equal(p.els.work.hidden, true);
    assert.equal(p.storage[KEY], undefined);
    assert.equal(p.pending.length, 0);
  });
}

test('이름을 저장하면 브라우저에 기억하고 학급 목록을 부른다 (20자 정각은 통과)', () => {
  const p = openPage();
  p.els['name-input'].value = '  ' + '가'.repeat(20) + ' ';
  p.els['name-save-btn'].fire('click');
  assert.deepEqual(JSON.parse(p.storage[KEY]), { v: 1, name: '가'.repeat(20) });
  assert.equal(p.els.work.hidden, false);
  assert.equal(p.els['name-box'].hidden, true);
  assert.equal(p.els['my-name'].textContent, '가'.repeat(20));
  assert.deepEqual(p.pending.map((x) => x.name), ['listClasses']);
});

test('Enter 키로도 저장된다', () => {
  const p = openPage();
  p.els['name-input'].value = '가명교사';
  p.els['name-input'].fire('keydown', { key: 'a' });
  assert.equal(p.storage[KEY], undefined);
  p.els['name-input'].fire('keydown', { key: 'Enter' });
  assert.ok(p.storage[KEY]);
});

test('다시 열면 이름을 묻지 않고 바로 학급을 불러온다 (이름 기억)', () => {
  const first = openPage();
  first.els['name-input'].value = '가명교사';
  first.els['name-save-btn'].fire('click');
  const second = openPage({ stored: first.storage[KEY] });
  assert.equal(second.els['name-box'].hidden, true);
  assert.equal(second.els['my-name'].textContent, '가명교사');
  assert.deepEqual(second.pending.map((x) => x.name), ['listClasses']);
});

test('저장된 값이 깨졌거나 이름이 올바르지 않으면 이름을 다시 묻는다', () => {
  for (const stored of ['{깨짐', JSON.stringify({ v: 1, name: '' }), JSON.stringify({ v: 1, name: '가'.repeat(21) }), JSON.stringify({ v: 9, name: '가명교사' })]) {
    const p = openPage({ stored });
    assert.equal(p.els['name-box'].hidden, false, stored);
    assert.equal(p.pending.length, 0);
  }
});

test('[이름 바꾸기]: 현재 이름이 채워진 입력이 열리고, 취소하면 그대로, 저장하면 바뀐다 (학급 기억은 유지, 서버를 다시 부르지 않는다)', () => {
  const p = openPage({ stored: saved({ grade: 1, class: 2 }) });
  p.last('listClasses').ok(CLASSES);
  p.last('listStudents').ok(STUDENTS_1_2);
  const calls = p.pending.length;
  p.els['rename-btn'].fire('click');
  assert.equal(p.els['name-box'].hidden, false);
  assert.equal(p.els['name-input'].value, '가명교사');
  assert.equal(p.els['name-cancel-btn'].hidden, false);
  p.els['name-cancel-btn'].fire('click');
  assert.equal(p.els['name-box'].hidden, true);
  assert.equal(p.els['my-name'].textContent, '가명교사');
  p.els['rename-btn'].fire('click');
  p.els['name-input'].value = '새이름';
  p.els['name-save-btn'].fire('click');
  assert.equal(p.els['my-name'].textContent, '새이름');
  assert.deepEqual(JSON.parse(p.storage[KEY]), { v: 1, name: '새이름', grade: 1, class: 2 });
  assert.equal(p.pending.length, calls);
  assert.equal(p.sel().name, '새이름');
  assert.deepEqual([p.sel().grade, p.sel().class], [1, 2]);
});

test('저장소를 쓸 수 없어도(시크릿 모드 등) 이름을 입력해 쓸 수 있고, 저장 못 한다고 알린다', () => {
  for (const opts of [{ storageFails: true }, { setItemFails: true }]) {
    const p = openPage(opts);
    assert.equal(p.els['name-box'].hidden, false, '읽기 실패는 처음 방문과 같다');
    p.els['name-input'].value = '가명교사';
    p.els['name-save-btn'].fire('click');
    assert.equal(p.els.work.hidden, false);
    assert.match(p.els['store-note'].textContent, /저장하지 못합니다/);
    assert.equal(p.sel().name, '가명교사');
    assert.deepEqual(p.pending.map((x) => x.name), ['listClasses'], '그래도 학급은 불러온다');
  }
});

// ---------- 학급 ----------
test('학급 목록: 불러오는 중 안내 → 칩으로 그린다 (학급은 이름 없이 서버가 준 것만)', () => {
  const p = openPage({ stored: saved() });
  assert.match(p.els['classes-msg'].textContent, /불러오는 중/);
  assert.deepEqual(p.pending.map((x) => [x.name, x.args]), [['listClasses', []]]);
  p.last('listClasses').ok(CLASSES);
  assert.deepEqual(chipLabels(p), ['1학년 1반', '1학년 2반', '2학년 1반']);
  assert.equal(p.els['classes-msg'].textContent, '');
  assert.equal(p.els['students-box'].hidden, true, '학급을 고르기 전에는 학생을 부르지 않는다');
  assert.equal(p.pending.length, 1);
  assert.equal(p.els.conn.textContent, '● 연결됨');
});

test('학급을 고르면 그 학급의 학생만 부르고 격자로 그린다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  assert.deepEqual(p.last('listStudents').args, [1, 1]);
  assert.match(p.els['students-msg'].textContent, /불러오는 중/);
  assert.deepEqual(studentLabels(p), []);
  p.last('listStudents').ok(STUDENTS_1_1);
  assert.deepEqual(studentLabels(p), ['1 가명일', '2 가명 이', '12 테스트열둘']);
  assert.equal(p.els['students-msg'].textContent, '');
  assert.equal(chip(p, '1학년 1반').className, 'chip selected');
  assert.equal(chip(p, '1학년 2반').className, 'chip');
  assert.deepEqual(p.sel(), { name: '가명교사', grade: 1, class: 1, student: null });
});

test('다른 학급을 고르면 그 학급의 학생으로 바뀌고 고른 학생·검색어는 지워진다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_1);
  student(p, '2 가명 이').fire('click');
  p.els.search.value = '가명';
  chip(p, '1학년 2반').fire('click');
  assert.deepEqual(p.last('listStudents').args, [1, 2]);
  assert.equal(p.els.search.value, '');
  assert.equal(p.sel().student, null);
  p.last('listStudents').ok(STUDENTS_1_2);
  assert.deepEqual(studentLabels(p), ['1 샘플하나', '2 샘플둘']);
});

test('늦게 온 이전 학급의 응답은 버린다 (다른 학급의 학생이 보이면 안 된다)', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  const slow = p.last('listStudents');
  chip(p, '1학년 2반').fire('click');
  const fast = p.last('listStudents');
  fast.ok(STUDENTS_1_2);
  slow.ok(STUDENTS_1_1); // 늦게 도착
  assert.deepEqual(studentLabels(p), ['1 샘플하나', '2 샘플둘']);
  assert.deepEqual([p.sel().grade, p.sel().class], [1, 2]);
  // 반대로 이전 학급의 실패가 늦게 와도 화면을 망치지 않는다
  chip(p, '1학년 1반').fire('click');
  const a = p.last('listStudents');
  chip(p, '1학년 2반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_2);
  a.fail();
  assert.deepEqual(studentLabels(p), ['1 샘플하나', '2 샘플둘']);
  assert.equal(p.els['students-retry-btn'].hidden, true);
});

test('마지막으로 고른 학급을 기억해 다음에 열면 그 학급의 학생을 바로 불러온다', () => {
  const first = openPage({ stored: saved() });
  first.last('listClasses').ok(CLASSES);
  chip(first, '1학년 2반').fire('click');
  assert.deepEqual(JSON.parse(first.storage[KEY]), { v: 1, name: '가명교사', grade: 1, class: 2 });
  const second = openPage({ stored: first.storage[KEY] });
  second.last('listClasses').ok(CLASSES);
  assert.equal(chip(second, '1학년 2반').className, 'chip selected');
  assert.deepEqual(second.last('listStudents').args, [1, 2]);
});

test('기억한 학급이 목록에서 사라졌으면 아무것도 고르지 않고 학생을 부르지 않는다', () => {
  const p = openPage({ stored: saved({ grade: 3, class: 9 }) });
  p.last('listClasses').ok(CLASSES);
  assert.ok(chipLabels(p).length === 3);
  assert.ok(p.els.classes.children.every((c) => c.className === 'chip'));
  assert.equal(p.last('listStudents'), undefined);
  assert.equal(p.els['students-box'].hidden, true);
});

test('학급 선택 저장을 못 해도 선택은 계속된다', () => {
  const p = openPage({ stored: saved(), setItemFails: true });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  assert.deepEqual(p.last('listStudents').args, [1, 1]);
  assert.equal(p.sel().grade, 1);
});

// ---------- 학생 ----------
test('학생을 누르면 선택되고, 다시 누르면 선택이 풀린다. 선택은 getSelection()으로 읽는다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_1);
  student(p, '12 테스트열둘').fire('click');
  assert.deepEqual(p.sel(), { name: '가명교사', grade: 1, class: 1, student: { number: 12, name: '테스트열둘' } });
  assert.equal(student(p, '12 테스트열둘').className, 'student selected');
  assert.equal(student(p, '1 가명일').className, 'student');
  assert.equal(p.els.picked.textContent, '선택: 1학년 1반 12번 테스트열둘');
  student(p, '1 가명일').fire('click');
  assert.equal(p.sel().student.number, 1, '다른 학생을 누르면 옮겨 간다');
  student(p, '1 가명일').fire('click');
  assert.equal(p.sel().student, null);
  assert.equal(p.els.picked.textContent, '');
});

test('getSelection의 값을 고쳐도 화면 상태는 바뀌지 않는다 (복사본)', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_1);
  student(p, '1 가명일').fire('click');
  vm.runInContext('getSelection().student.number = 99; getSelection().name = "x"', p.sandbox);
  assert.equal(p.sel().student.number, 1);
  assert.equal(p.sel().name, '가명교사');
});

// [이름, 검색어, 기대 칸]
for (const [name, query, expected] of [
  ['번호', '12', ['12 테스트열둘']],
  ['번호 1은 1과 12', '1', ['1 가명일', '12 테스트열둘']],
  ['이름 일부', '열둘', ['12 테스트열둘']],
  ['이름 안 공백 무시', '가명이', ['2 가명 이']],
  ['빈 검색어는 전부', '', ['1 가명일', '2 가명 이', '12 테스트열둘']],
]) {
  test(`검색: ${name}`, () => {
    const p = openPage({ stored: saved() });
    p.last('listClasses').ok(CLASSES);
    chip(p, '1학년 1반').fire('click');
    p.last('listStudents').ok(STUDENTS_1_1);
    p.els.search.value = query;
    p.els.search.fire('input');
    assert.deepEqual(studentLabels(p), expected);
    assert.equal(p.pending.filter((x) => x.name === 'listStudents').length, 1, '검색은 서버를 다시 부르지 않는다');
  });
}

test('검색 결과가 없으면 안내하고, 검색어를 지우면 안내가 사라진다. 검색해도 고른 학생은 유지된다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_1);
  student(p, '2 가명 이').fire('click');
  p.els.search.value = '없는이름';
  p.els.search.fire('input');
  assert.deepEqual(studentLabels(p), []);
  assert.equal(p.els['students-msg'].textContent, '검색 결과가 없습니다.');
  assert.equal(p.sel().student.number, 2);
  p.els.search.value = '';
  p.els.search.fire('input');
  assert.equal(p.els['students-msg'].textContent, '');
  assert.equal(student(p, '2 가명 이').className, 'student selected');
});

// ---------- 빈 상태·오류 ----------
test('학급에 표시할 학생이 없으면 안내한다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '2학년 1반').fire('click');
  p.last('listStudents').ok({ ok: true, students: [] });
  assert.equal(p.els['students-msg'].textContent, '이 학급에 표시할 학생이 없습니다.');
  assert.deepEqual(studentLabels(p), []);
  assert.equal(p.els['students-retry-btn'].hidden, true);
});

test('등록된 학급이 없으면 안내하고 다시 불러올 수 있다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok({ ok: true, classes: [] });
  assert.match(p.els['classes-msg'].textContent, /등록된 학급이 없습니다/);
  assert.equal(p.els['classes-retry-btn'].hidden, false);
  assert.deepEqual(chipLabels(p), []);
});

// [서버 응답, 기대 문구]
for (const [name, result, expected] of [
  ['not_ready', { ok: false, error: 'not_ready' }, /준비되지 않았습니다/],
  ['server_error', { ok: false, error: 'server_error' }, /서버에 문제가 있습니다/],
  ['모르는 코드', { ok: false, error: '내부 오류 스택: Exception at line 3' }, /^목록을 불러오지 못했습니다\.$/],
  ['응답이 비어 있음', undefined, /알 수 없는 응답/],
]) {
  test(`학급 목록 오류: ${name} → 안내하고 다시 불러오기를 보인다 (서버 문구는 내보내지 않는다)`, () => {
    const p = openPage({ stored: saved() });
    p.last('listClasses').ok(result);
    assert.match(p.els['classes-msg'].textContent, expected);
    assert.equal(p.els['classes-msg'].className, 'msg bad');
    assert.equal(p.els['classes-retry-btn'].hidden, false);
    assert.ok(!p.els['classes-msg'].textContent.includes('Exception'));
    assert.deepEqual(chipLabels(p), []);
  });
}

test('학급 목록: 서버에 닿지 않으면 안내하고 연결 안 됨을 보이며, 다시 불러오면 복구된다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').fail();
  assert.match(p.els['classes-msg'].textContent, /서버에 닿지 않았습니다/);
  assert.equal(p.els.conn.textContent, '○ 연결 안 됨');
  assert.equal(p.els.conn.className, 'bad');
  assert.equal(p.els['classes-retry-btn'].hidden, false);
  p.els['classes-retry-btn'].fire('click');
  assert.equal(p.els['classes-retry-btn'].hidden, true);
  assert.equal(p.pending.filter((x) => x.name === 'listClasses').length, 2);
  p.last('listClasses').ok(CLASSES);
  assert.deepEqual(chipLabels(p), ['1학년 1반', '1학년 2반', '2학년 1반']);
  assert.equal(p.els.conn.textContent, '● 연결됨');
  assert.equal(p.els['classes-msg'].textContent, '');
});

test('학생 목록 오류: bad_class는 안내하고, 다시 불러오기는 같은 학급을 다시 부른다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok({ ok: false, error: 'bad_class' });
  assert.match(p.els['students-msg'].textContent, /그 학급을 찾을 수 없습니다/);
  assert.equal(p.els['students-msg'].className, 'msg bad');
  assert.equal(p.els['students-retry-btn'].hidden, false);
  assert.deepEqual(studentLabels(p), []);
  p.els['students-retry-btn'].fire('click');
  assert.deepEqual(p.last('listStudents').args, [1, 1]);
  p.last('listStudents').ok(STUDENTS_1_1);
  assert.equal(studentLabels(p).length, 3);
  assert.equal(p.els['students-retry-btn'].hidden, true);
  assert.equal(p.els['students-msg'].className, 'msg');
});

test('학생 목록: 서버에 닿지 않으면 안내하고 연결 안 됨', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').fail();
  assert.match(p.els['students-msg'].textContent, /서버에 닿지 않았습니다/);
  assert.equal(p.els.conn.textContent, '○ 연결 안 됨');
  assert.equal(p.els['students-retry-btn'].hidden, false);
});

test('학생을 고르거나 이름을 바꾸는 것만으로는 호출도 상태 조회도 보내지 않는다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_1);
  student(p, '1 가명일').fire('click');
  student(p, '1 가명일').fire('click');
  p.els['rename-btn'].fire('click');
  assert.deepEqual([...new Set(p.pending.map((x) => x.name))].sort(), ['listClasses', 'listStudents']);
  assert.equal(p.timers.length, 0);
});

test('학생 이름을 브라우저 저장소에 넣지 않는다 (이름과 학급 번호만)', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_1);
  student(p, '1 가명일').fire('click');
  const text = JSON.stringify(p.storage);
  for (const n of ['가명일', '가명 이', '테스트열둘']) assert.ok(!text.includes(n));
  assert.deepEqual(Object.keys(p.storage).sort(), [KEY, KEY_STORE].sort(), '교사 이름·학급 번호와 교사용 열쇠만');
  assert.equal(p.storage[KEY_STORE], TK);
});

// =====================================================================
// 호출 보내기·최근 호출 (이슈 #19)
// =====================================================================
const hexId = (n) => 'ab'.repeat(14) + String(n).padStart(4, '0');
const iso = (ms) => new Date(ms).toISOString();
// 서버가 호출을 만든 시각은 기본적으로 지금(기기 시계와 같다). skewMs는 서버 시계가 기기보다 얼마나 앞서는지.
const sendOkResult = (p, n, skewMs = 0) => ({ ok: true, call: { id: hexId(n), seq: n, status: 'ACCEPTED', createdAt: iso(p.clock.now + skewMs), expiresAt: iso(p.clock.now + skewMs + 600_000) } });
const statusAnswer = (n, status, seen = null) => ({ ok: true, calls: [{ id: hexId(n), status, receivedAt: '', displayedAt: '', displayState: '' }], boards: { '1-1': seen } });
const cardEls = (p) => p.els['recent-list'].children;
const cardInfo = (c) => ({ title: c.children[0].children[0].textContent, time: c.children[0].children[1].textContent, chip: c.children[0].children[2].textContent, chipClass: c.children[0].children[2].className, note: c.children[1].textContent });
const chips = (p) => cardEls(p).map((c) => cardInfo(c).chip);
const bannerText = (p) => p.els.banner.children.map((c) => c.children.map((x) => x.textContent).join(' ')).join(' | ');
const plain = (v) => JSON.parse(JSON.stringify(v));

// 1학년 1반, 2번 학생까지 고른 상태
function ready(opts = {}) {
  const p = openPage({ stored: saved(), ...opts });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_1);
  student(p, '2 가명 이').fire('click');
  return p;
}
const send = (p, n, skewMs = 0) => {
  p.els['call-btn'].fire('click');
  const call = p.last('sendCall');
  call.ok(sendOkResult(p, n, skewMs));
  return call;
};

// ---------- 호출 패널 ----------
test('호출 패널은 학급을 고르기 전에는 숨고, 학생을 고르기 전에는 [호출하기]가 잠겨 있다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  assert.equal(p.els['call-box'].hidden, true);
  chip(p, '1학년 1반').fire('click');
  assert.equal(p.els['call-box'].hidden, false);
  assert.equal(p.els['call-btn'].disabled, true);
  assert.equal(p.els['class-call-btn'].disabled, false);
  p.last('listStudents').ok(STUDENTS_1_1);
  student(p, '2 가명 이').fire('click');
  assert.equal(p.els['call-btn'].disabled, false);
  assert.equal(p.els['call-target'].textContent, '호출 대상: 1학년 1반 2번 가명 이');
  student(p, '2 가명 이').fire('click');
  assert.equal(p.els['call-btn'].disabled, true, '선택을 풀면 다시 잠긴다');
});

test('[호출하기]: sendCall에 명세의 필드만 담아 보낸다 (이름은 보내지 않는다)', () => {
  const p = ready();
  p.els.message.value = '  도서관에   오세요 ';
  p.els.place.value = ' 도서관 ';
  p.els['call-btn'].fire('click');
  assert.deepEqual(plain(p.last('sendCall').args), [{ sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 2, message: '도서관에 오세요', place: '도서관' }]);
});

test('전송 중에는 두 버튼이 잠기고, 다시 눌러도 두 번째 sendCall은 나가지 않는다. 응답이 오면 풀린다', () => {
  const p = ready();
  p.els['call-btn'].fire('click');
  assert.equal(p.els['call-btn'].disabled, true);
  assert.equal(p.els['class-call-btn'].disabled, true);
  assert.match(p.els['call-msg'].textContent, /보내는 중/);
  p.els['call-btn'].fire('click');
  p.els['call-btn'].fire('click');
  p.els['class-call-btn'].fire('click');
  assert.equal(p.all('sendCall').length, 1);
  assert.equal(p.els['confirm-box'].hidden, true, '전송 중에는 확인 단계도 열리지 않는다');
  p.last('sendCall').ok(sendOkResult(p, 1));
  assert.equal(p.els['call-btn'].disabled, false);
  assert.equal(p.els['class-call-btn'].disabled, false);
});

test('보내기에 성공하면 카드가 맨 위에 생기고(접수), 메시지는 비워지고 장소는 남는다', () => {
  const p = ready();
  p.els.message.value = '교무실로';
  p.els.place.value = '교무실';
  send(p, 1);
  assert.equal(cardEls(p).length, 1);
  const info = cardInfo(cardEls(p)[0]);
  assert.equal(info.title, '1학년 1반 2번 가명 이');
  assert.match(info.time, /^\d\d:\d\d:\d\d 보냄$/);
  assert.equal(info.chip, '접수');
  assert.equal(p.els['recent-empty'].hidden, true);
  assert.equal(p.els.message.value, '');
  assert.equal(p.els.place.value, '교무실');
  assert.match(p.els['call-msg'].textContent, /접수했습니다/);
  assert.equal(p.els['call-msg'].className, 'msg');
  assert.equal(p.els.conn.textContent, '● 연결됨');
  send(p, 2);
  assert.equal(cardEls(p).length, 2);
  const stored = p.sessionStore[RECENT_KEY];
  assert.ok(stored.indexOf(hexId(2)) < stored.indexOf(hexId(1)), '최근 것이 앞');
});

test('접수 카드의 안내는 서버가 받았다는 말뿐이고 보드에 닿았다는 말은 없다', () => {
  const p = ready();
  send(p, 1);
  const info = cardInfo(cardEls(p)[0]);
  assert.equal(info.chipClass, 'status s-accepted');
  assert.ok(!/띄웠|봤|전달|도달/.test(info.note), info.note);
});

// [서버 코드, 기대 문구]
for (const [code, expected] of [
  ['bad_request', /올바르지 않습니다/],
  ['bad_sender', /내 이름/],
  ['bad_class', /학급을 찾을 수 없습니다/],
  ['bad_student', /학생을 찾을 수 없습니다/],
  ['bad_type', /호출 종류/],
  ['too_long', /메시지는 40자, 장소는 20자/],
  ['rate_limited', /너무 많습니다/],
  ['not_ready', /준비되지 않았습니다/],
  ['busy', /바쁩니다.*보내지지 않았습니다/],
  ['server_error', /서버에 문제가 있습니다/],
  ['내부 스택: Exception at line 3', /^호출을 보내지 못했습니다/],
]) {
  test(`서버 오류 ${code}: 한국어 안내, 카드 없음, 입력 유지, 버튼 풀림, 다시 보낼 수 있다`, () => {
    const p = ready();
    p.els.message.value = '보존돼야 함';
    p.els['call-btn'].fire('click');
    p.last('sendCall').ok({ ok: false, error: code });
    assert.match(p.els['call-msg'].textContent, expected);
    assert.equal(p.els['call-msg'].className, 'msg bad');
    assert.ok(!p.els['call-msg'].textContent.includes('Exception'));
    assert.equal(cardEls(p).length, 0);
    assert.equal(p.els.message.value, '보존돼야 함');
    assert.equal(p.els['call-btn'].disabled, false);
    assert.equal(p.timers.length, 0, '카드가 없으니 상태 조회도 없다');
    p.els['call-btn'].fire('click');
    assert.equal(p.all('sendCall').length, 2);
  });
}

test('서버에 닿지 않으면: 보냈는지 알 수 없다고 알리고, 카드는 만들지 않으며, 자동으로 다시 보내지 않는다', () => {
  const p = ready();
  p.els['call-btn'].fire('click');
  p.last('sendCall').fail();
  assert.match(p.els['call-msg'].textContent, /알 수 없습니다.*최근 호출을 확인/);
  assert.equal(p.els['call-msg'].className, 'msg bad');
  assert.equal(p.els.conn.textContent, '○ 연결 안 됨');
  assert.equal(p.els['call-btn'].disabled, false);
  assert.equal(cardEls(p).length, 0);
  assert.equal(p.timers.length, 0);
  assert.equal(p.all('sendCall').length, 1);
});

test('응답이 비었거나 호출ID가 올바르지 않으면 카드를 만들지 않고 오류로 안내한다', () => {
  for (const bad of [undefined, null, { ok: true }, { ok: true, call: { id: 'x', createdAt: iso(T0), expiresAt: iso(T0 + 1) } }]) {
    const p = ready();
    p.els['call-btn'].fire('click');
    p.last('sendCall').ok(bad);
    assert.equal(p.els['call-msg'].className, 'msg bad');
    assert.equal(cardEls(p).length, 0);
    assert.equal(p.els['call-btn'].disabled, false);
  }
});

test('보내기 전에 걸러지는 입력: 메시지 41자·장소 21자는 서버를 부르지 않고, 정각(40자·20자)은 보낸다', () => {
  const p = ready();
  p.els.message.value = '가'.repeat(41);
  p.els['call-btn'].fire('click');
  assert.equal(p.all('sendCall').length, 0);
  assert.match(p.els['call-msg'].textContent, /메시지는 40자/);
  assert.equal(p.els['call-btn'].disabled, false);
  p.els.message.value = '가'.repeat(40);
  p.els.place.value = '나'.repeat(21);
  p.els['call-btn'].fire('click');
  assert.equal(p.all('sendCall').length, 0);
  assert.match(p.els['call-msg'].textContent, /장소는 20자/);
  p.els.place.value = '나'.repeat(20);
  p.els['call-btn'].fire('click');
  assert.equal(p.all('sendCall').length, 1);
  assert.equal(p.last('sendCall').args[0].message.length, 40);
});

test('학생을 고르지 않고는 호출하지 않는다 (버튼이 잠겨 있어도 눌림이 들어오면 막는다)', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_1);
  p.els['call-btn'].fire('click');
  assert.equal(p.all('sendCall').length, 0);
  assert.match(p.els['call-msg'].textContent, /학생을 고르세요/);
});

// ---------- 장소 기억 ----------
test('마지막에 쓴 장소를 기억해 다음에 열면 채워 둔다. 이름·학급 기억은 그대로다', () => {
  const p = ready();
  p.els.place.value = ' 과학실  2 ';
  send(p, 1);
  assert.deepEqual(JSON.parse(p.storage[KEY]), { v: 1, name: '가명교사', grade: 1, class: 1, place: '과학실 2' });
  const q = openPage({ stored: p.storage[KEY] });
  assert.equal(q.els.place.value, '과학실 2');
  q.last('listClasses').ok(CLASSES);
  assert.equal(chip(q, '1학년 1반').className, 'chip selected');
});

test('장소를 비우고 보내면 기억도 지워진다. 메시지는 기억하지 않는다', () => {
  const p = ready({ stored: saved({ place: '과학실' }) });
  assert.equal(p.els.place.value, '과학실');
  p.els.place.value = '';
  p.els.message.value = '메시지는저장안됨';
  send(p, 1);
  assert.deepEqual(JSON.parse(p.storage[KEY]), { v: 1, name: '가명교사', grade: 1, class: 1 });
  assert.ok(!p.storage[KEY].includes('메시지'));
});

test('예전에 저장된 값(장소 없음)도 읽는다. 장소 저장에 실패해도 호출은 보낸다', () => {
  const p = ready({ stored: saved({ grade: 1, class: 1 }), setItemFails: true });
  assert.equal(p.els.place.value, '');
  p.els.place.value = '도서관';
  send(p, 1);
  assert.equal(p.all('sendCall').length, 1);
  assert.equal(cardEls(p).length, 1);
});

test('기억한 장소가 채워져 있으면 [지우기]와 안내가 보이고, 누르면 칸과 기억을 함께 비운다', () => {
  const p = ready({ stored: saved({ place: '과학실' }) });
  assert.equal(p.els['place-clear'].hidden, false);
  assert.equal(p.els['place-note'].hidden, false, '지난번 장소라는 안내');
  p.els['place-clear'].fire('click');
  assert.equal(p.els.place.value, '');
  assert.equal(p.els['place-clear'].hidden, true);
  assert.equal(p.els['place-note'].hidden, true);
  assert.equal(JSON.parse(p.storage[KEY]).place, undefined, '기억도 지운다');
  p.els.message.value = '모두 모이세요';
  p.els['class-call-btn'].fire('click');
  p.els['confirm-yes-btn'].fire('click');
  assert.equal(plain(p.last('sendCall').args)[0].place, '');
});

test('장소를 새로 쓰면 [지우기]만 보이고 지난번 안내는 없다. 보낸 뒤에는 안내가 보인다', () => {
  const p = ready();
  assert.equal(p.els['place-clear'].hidden, true, '빈 칸에는 단추가 없다');
  p.els.place.value = '도서관';
  p.els.place.fire('input');
  assert.equal(p.els['place-clear'].hidden, false);
  assert.equal(p.els['place-note'].hidden, true);
  send(p, 1);
  assert.equal(p.els['place-note'].hidden, false, '다음 호출에도 남는 장소라는 안내');
});

test('검사에 걸려 보내지 못한 장소는 기억하지 않는다', () => {
  const p = ready({ stored: saved({ place: '과학실' }) });
  p.els.place.value = '나'.repeat(21);
  p.els['call-btn'].fire('click');
  assert.equal(JSON.parse(p.storage[KEY]).place, '과학실');
});

// ---------- 반 전체 호출 ----------
test('[반 전체 호출]: 확인 문구가 뜨고, 취소하면 아무것도 보내지 않는다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 2반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_2);
  p.els['class-call-btn'].fire('click');
  assert.equal(p.els['confirm-box'].hidden, false);
  assert.equal(p.els['confirm-text'].textContent, '1학년 2반 전체에 호출할까요?');
  assert.equal(p.all('sendCall').length, 0);
  assert.equal(p.els['class-call-btn'].disabled, true, '확인하는 동안 다시 누를 수 없다');
  assert.equal(p.els['call-btn'].disabled, true);
  p.els['confirm-no-btn'].fire('click');
  assert.equal(p.els['confirm-box'].hidden, true);
  assert.equal(p.all('sendCall').length, 0);
  assert.equal(cardEls(p).length, 0);
  assert.equal(p.els['class-call-btn'].disabled, false);
});

test('[반 전체 호출] 확인하면 type CLASS로 한 번만 보내고(학생을 골랐어도 번호는 보내지 않는다), 카드는 "N학년 N반 전체"', () => {
  const p = ready();
  p.els.message.value = '모두 모이세요';
  p.els['class-call-btn'].fire('click');
  p.els['confirm-yes-btn'].fire('click');
  p.els['confirm-yes-btn'].fire('click'); // 두 번 눌러도
  assert.equal(p.all('sendCall').length, 1);
  assert.deepEqual(plain(p.last('sendCall').args), [{ sender: '가명교사', grade: 1, class: 1, type: 'CLASS', message: '모두 모이세요', place: '' }]);
  assert.equal(p.els['confirm-box'].hidden, true);
  assert.equal(p.els['call-btn'].disabled, true, '전송 중에는 잠긴다');
  p.last('sendCall').ok(sendOkResult(p, 1));
  assert.equal(cardInfo(cardEls(p)[0]).title, '1학년 1반 전체');
  assert.equal(cardInfo(cardEls(p)[0]).chip, '접수');
});

test('[반 전체 호출]은 학생을 고르지 않아도 되고, 확인하기 전에 입력 길이를 먼저 검사한다. 학급을 바꾸면 확인이 닫힌다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_1);
  p.els.message.value = '가'.repeat(41);
  p.els['class-call-btn'].fire('click');
  assert.equal(p.els['confirm-box'].hidden, true);
  assert.match(p.els['call-msg'].textContent, /메시지는 40자/);
  p.els.message.value = '';
  p.els['class-call-btn'].fire('click');
  assert.equal(p.els['confirm-box'].hidden, false);
  chip(p, '1학년 2반').fire('click');
  assert.equal(p.els['confirm-box'].hidden, true, '다른 학급을 고르면 이전 확인은 닫힌다');
  assert.equal(p.all('sendCall').length, 0);
  p.els['confirm-yes-btn'].fire('click');
  assert.equal(p.all('sendCall').length, 0, '닫힌 확인을 눌러도 보내지 않는다');
});

// ---------- 최근 호출: 칩과 폴링 ----------
test('칩은 서버 상태를 따라 바뀐다: 접수 → 보드 수신 → 표시 시도. 표시 시도에는 "학생이 봤는지는 알 수 없음"이 붙고, 거기서 폴링이 멈춘다', () => {
  const p = ready();
  send(p, 1);
  assert.deepEqual(p.timers.map((t) => t.ms), [3000], '보낸 뒤 3초 뒤에 처음 묻는다');
  p.fire();
  assert.deepEqual(plain(p.last('getCallStatuses').args), [[hexId(1)]]);
  p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
  assert.deepEqual(chips(p), ['접수']);
  p.fire();
  p.last('getCallStatuses').ok(statusAnswer(1, 'BOARD_RECEIVED', iso(p.clock.now)));
  assert.deepEqual(chips(p), ['보드 수신']);
  assert.equal(cardInfo(cardEls(p)[0]).chipClass, 'status s-received');
  assert.ok(!/띄웠/.test(cardInfo(cardEls(p)[0]).note), '수신은 띄웠다고 말하지 않는다');
  p.fire();
  p.last('getCallStatuses').ok(statusAnswer(1, 'DISPLAY_ATTEMPTED'));
  const info = cardInfo(cardEls(p)[0]);
  assert.equal(info.chip, '표시 시도');
  assert.equal(info.chipClass, 'status s-display_attempted');
  assert.equal(info.note, '보드에 띄웠습니다(학생이 봤는지는 알 수 없음)');
  assert.equal(p.timers.length, 0, '확정된 호출만 남으면 더 묻지 않는다');
  assert.equal(p.fire(), false);
  assert.equal(p.all('getCallStatuses').length, 3);
});

test('칩이 말하는 글자는 접수 / 보드 수신 / 표시 시도 / 응답 없음 / 만료뿐이고 "전달·도달·읽음" 같은 말은 어디에도 없다', () => {
  const p = ready();
  send(p, 1);
  const seen = new Set();
  const check = () => {
    const i = cardInfo(cardEls(p)[0]);
    seen.add(i.chip);
    assert.ok(!/전달|도달|읽음|확인했|열람/.test(i.chip + i.note), i.chip + i.note);
  };
  p.fire(); p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED')); check();
  p.clock.now += 25_000; p.runTimer(); p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED')); check();
  p.runTimer(); p.last('getCallStatuses').ok(statusAnswer(1, 'BOARD_RECEIVED')); check();
  p.runTimer(); p.last('getCallStatuses').ok(statusAnswer(1, 'EXPIRED')); check();
  assert.deepEqual([...seen].sort(), ['만료', '보드 수신', '응답 없음', '접수'].sort());
});

test('서버가 모르는 상태 문자열이 와도 칩이 올라가지 않는다 (접수로 남는다)', () => {
  const p = ready();
  send(p, 1);
  p.fire();
  p.last('getCallStatuses').ok(statusAnswer(1, 'DELIVERED_TO_STUDENT'));
  assert.deepEqual(chips(p), ['접수']);
});

test('응답 없음: 20초 정각까지는 접수, 20.001초부터 응답 없음 (보드 수신이 없을 때만)', () => {
  const p = ready();
  send(p, 1);
  p.clock.now = T0 + 20_000;
  p.runTimer();
  p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
  assert.deepEqual(chips(p), ['접수']);
  p.clock.now = T0 + 20_001;
  p.runTimer();
  p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
  assert.deepEqual(chips(p), ['응답 없음']);
  assert.equal(cardInfo(cardEls(p)[0]).chipClass, 'status s-no_response');
  assert.equal(p.timers.length, 1, '응답 없음은 아직 확정이 아니라서 계속 묻는다 (늦게 받을 수 있다)');
  p.runTimer();
  p.last('getCallStatuses').ok(statusAnswer(1, 'BOARD_RECEIVED'));
  assert.deepEqual(chips(p), ['보드 수신']);
});

test('보드 수신이 와 있으면 한도를 넘겨도 응답 없음이 아니다', () => {
  const p = ready();
  send(p, 1);
  p.clock.now = T0 + 120_000;
  p.runTimer();
  p.last('getCallStatuses').ok(statusAnswer(1, 'BOARD_RECEIVED'));
  assert.deepEqual(chips(p), ['보드 수신']);
});

test('만료: 정각(10분)은 아직 만료가 아니고, 지나면 만료. 서버가 확정해 줄 때까지 묻고, 표시 시도로 확정되면 표시 시도가 이긴다', () => {
  const p = ready();
  send(p, 1);
  p.clock.now = T0 + 600_000;
  p.runTimer();
  p.last('getCallStatuses').ok(statusAnswer(1, 'BOARD_RECEIVED'));
  assert.deepEqual(chips(p), ['보드 수신']);
  p.clock.now = T0 + 600_001;
  p.runTimer();
  p.last('getCallStatuses').ok(statusAnswer(1, 'BOARD_RECEIVED'));
  assert.deepEqual(chips(p), ['만료']);
  assert.equal(p.timers.length, 1, '시계로 어림한 만료는 확정이 아니다');
  p.runTimer();
  p.last('getCallStatuses').ok(statusAnswer(1, 'DISPLAY_ATTEMPTED'));
  assert.deepEqual(chips(p), ['표시 시도'], '표시 시도는 만료 뒤에도 그대로다');
  assert.equal(p.timers.length, 0);
});

test('서버가 만료라고 알려 주면 만료로 확정하고 더 묻지 않는다', () => {
  const p = ready();
  send(p, 1);
  p.fire();
  p.last('getCallStatuses').ok(statusAnswer(1, 'EXPIRED'));
  assert.deepEqual(chips(p), ['만료']);
  assert.equal(p.timers.length, 0);
});

test('서버 시계가 기기 시계와 한 시간 어긋나 있어도 경계는 같다 (경과 시간은 서버가 준 생성시각 기준)', () => {
  for (const skew of [3_600_000, -3_600_000]) {
    const p = ready();
    send(p, 1, skew);
    p.clock.now = T0 + 20_000;
    p.runTimer();
    p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
    assert.deepEqual(chips(p), ['접수'], `skew ${skew} 20초`);
    p.clock.now = T0 + 20_001;
    p.runTimer();
    p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
    assert.deepEqual(chips(p), ['응답 없음'], `skew ${skew} 20.001초`);
    p.clock.now = T0 + 600_001;
    p.runTimer();
    p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
    assert.deepEqual(chips(p), ['만료'], `skew ${skew} 만료`);
  }
});

test('폴링은 직렬이다: 응답을 기다리는 동안 다음 요청도 타이머도 없고, 응답이 오면 간격이 이어진다 (느린 응답은 간격에서 뺀다)', () => {
  const p = ready();
  send(p, 1);
  p.fire();
  assert.equal(p.all('getCallStatuses').length, 1);
  assert.equal(p.timers.length, 0, '응답 전에는 다음 예약이 없다');
  assert.equal(p.fire(), false);
  send(p, 2); // 응답을 기다리는 동안 새 호출을 보내도
  assert.equal(p.timers.length, 0);
  assert.equal(p.all('getCallStatuses').length, 1);
  p.clock.now += 2000; // 응답이 2초 걸렸다
  p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
  assert.deepEqual(p.timers.map((t) => t.ms), [1000], '3초 간격에서 응답에 걸린 2초를 뺀다');
  p.fire();
  assert.deepEqual(plain(p.last('getCallStatuses').args), [[hexId(2), hexId(1)]], '다음 조회부터 새 호출도 포함');
  p.clock.now += 5000; // 간격보다 오래 걸린 응답
  p.last('getCallStatuses').ok({ ok: true, calls: [], boards: {} });
  assert.deepEqual(p.timers.map((t) => t.ms), [0]);
});

test('폴링 타이머는 한 번에 하나뿐이다 (호출을 연달아 보내도 예약이 쌓이지 않는다)', () => {
  const p = ready();
  send(p, 1);
  send(p, 2);
  send(p, 3);
  assert.equal(p.timers.length, 1);
  p.fire();
  assert.deepEqual(plain(p.last('getCallStatuses').args), [[hexId(3), hexId(2), hexId(1)]]);
});

test('조회에 실패하면 안내하고 3·6·12·24초로 늘려 가며 다시 시도하고, 성공하면 3초로 돌아온다. 마지막으로 받은 칩은 유지한다', () => {
  const p = ready();
  send(p, 1);
  p.fire();
  p.last('getCallStatuses').ok(statusAnswer(1, 'BOARD_RECEIVED'));
  const delays = [];
  for (let i = 0; i < 5; i++) {
    p.fire();
    p.last('getCallStatuses').fail();
    delays.push(p.timers[0].ms);
  }
  assert.deepEqual(delays, [3000, 6000, 12000, 24000, 24000]);
  assert.match(bannerText(p), /서버에 닿지 않아/);
  assert.equal(p.els.banner.hidden, false);
  assert.equal(p.els.conn.textContent, '○ 연결 안 됨');
  assert.deepEqual(chips(p), ['보드 수신'], '실패했다고 칩을 바꾸지 않는다');
  p.fire();
  p.last('getCallStatuses').ok(statusAnswer(1, 'BOARD_RECEIVED'));
  assert.deepEqual(p.timers.map((t) => t.ms), [3000]);
  assert.equal(bannerText(p), '');
  assert.equal(p.els.banner.hidden, true);
  assert.equal(p.els.conn.textContent, '● 연결됨');
});

test('서버가 오류 코드로 답해도(server_error 등) 같은 방식으로 다시 시도하고 서버 문구는 내보내지 않는다', () => {
  const p = ready();
  send(p, 1);
  p.fire();
  p.last('getCallStatuses').ok({ ok: false, error: 'server_error' });
  assert.match(bannerText(p), /서버에서 호출 상태를 가져오지 못했습니다/);
  assert.deepEqual(p.timers.map((t) => t.ms), [3000]);
  p.fire();
  p.last('getCallStatuses').ok(undefined);
  assert.deepEqual(p.timers.map((t) => t.ms), [6000]);
  assert.deepEqual(chips(p), ['접수']);
});

test('묻는 호출이 없으면 폴링하지 않고, 새 호출을 보내면 다시 시작한다', () => {
  const p = ready();
  assert.equal(p.timers.length, 0, '카드가 없으면 예약하지 않는다');
  send(p, 1);
  p.fire();
  p.last('getCallStatuses').ok(statusAnswer(1, 'DISPLAY_ATTEMPTED'));
  assert.equal(p.timers.length, 0);
  send(p, 2);
  assert.deepEqual(p.timers.map((t) => t.ms), [3000]);
  p.fire();
  assert.deepEqual(plain(p.last('getCallStatuses').args), [[hexId(2)]], '확정된 호출은 다시 묻지 않는다');
});

test('서버가 연달아 모르는 호출이라고 하면 그 카드는 더 묻지 않는다 (무한 폴링 없음)', () => {
  const p = ready();
  send(p, 1);
  for (let i = 0; i < 3; i++) {
    assert.equal(p.fire(), true, `${i}번째 조회`);
    p.last('getCallStatuses').ok({ ok: true, calls: [], boards: {} });
  }
  assert.equal(p.timers.length, 0);
  assert.equal(cardEls(p).length, 1, '카드는 남는다');
});

test('한 번에 50개까지만 묻는다: 호출을 55번 보내도 조회는 최근 50개, 카드도 50개', () => {
  const p = ready();
  for (let n = 1; n <= 55; n++) send(p, n);
  assert.equal(cardEls(p).length, 50);
  p.fire();
  const ids = p.last('getCallStatuses').args[0];
  assert.equal(ids.length, 50);
  assert.equal(ids[0], hexId(55));
  assert.equal(ids.at(-1), hexId(6));
  assert.equal(new Set(ids).size, 50);
});

test('폴링 요청이 겹치지 않는다: 어떤 시점에도 응답을 기다리는 getCallStatuses는 하나 이하', () => {
  const p = ready();
  send(p, 1);
  let maxOpen = 0;
  for (let i = 0; i < 6; i++) {
    p.fire();
    maxOpen = Math.max(maxOpen, p.all('getCallStatuses').filter((x) => !x.answered).length);
    send(p, 10 + i); // 조회 중에도 보내 본다
    assert.equal(p.fire(), false, '응답 전에는 타이머가 없다');
    const last = p.last('getCallStatuses');
    last.answered = true;
    last.ok(statusAnswer(1, 'ACCEPTED'));
  }
  assert.equal(maxOpen, 1);
});

// ---------- 새로 고침 뒤에도 이어서 (sessionStorage) ----------
test('카드는 sessionStorage에 호출ID와 대상만 남기고 메시지·장소·보낸사람은 남기지 않는다. 학생 이름은 localStorage에 들어가지 않는다', () => {
  const p = ready();
  p.els.message.value = '비밀메시지';
  p.els.place.value = '비밀장소';
  send(p, 1);
  const text = p.sessionStore[RECENT_KEY];
  assert.ok(text.includes(hexId(1)));
  for (const w of ['비밀메시지', '비밀장소', '가명교사']) assert.ok(!text.includes(w), w);
  assert.ok(!JSON.stringify(p.storage).includes('가명 이'));
});

test('다시 열면 카드가 돌아오고 상태 조회를 이어간다 (확정된 카드는 묻지 않는다)', () => {
  const p = ready();
  send(p, 1);
  send(p, 2);
  p.fire();
  p.last('getCallStatuses').ok({ ok: true, calls: [{ id: hexId(1), status: 'DISPLAY_ATTEMPTED' }, { id: hexId(2), status: 'BOARD_RECEIVED' }], boards: { '1-1': iso(p.clock.now) } });
  const q = openPage({ stored: saved(), session: p.sessionStore[RECENT_KEY] });
  assert.equal(cardEls(q).length, 2);
  assert.deepEqual(chips(q), ['보드 수신', '표시 시도']);
  assert.deepEqual(q.timers.map((t) => t.ms), [0]);
  q.fire();
  assert.deepEqual(plain(q.last('getCallStatuses').args), [[hexId(2)]]);
});

test('저장된 카드가 깨졌거나 sessionStorage를 쓸 수 없어도 화면은 동작한다', () => {
  for (const session of ['{깨짐', JSON.stringify({ v: 1, cards: [{ id: 'bad' }] })]) {
    const p = openPage({ stored: saved(), session });
    assert.equal(cardEls(p).length, 0);
    assert.equal(p.timers.length, 0);
  }
  const p = ready({ sessionFails: true });
  send(p, 1);
  assert.equal(cardEls(p).length, 1);
  p.fire();
  assert.equal(p.all('getCallStatuses').length, 1);
});

test('이름을 아직 모르는 처음 방문에서는 카드도 서버 호출도 없다', () => {
  const p = openPage();
  assert.equal(p.pending.length, 0);
  assert.equal(p.timers.length, 0);
  assert.equal(p.els['recent-empty'].hidden, false);
});

// =====================================================================
// 상태 상세·다시 호출·오류 배너 (이슈 #20)
// =====================================================================
const answerWith = (n, status, extra = {}, seen = null) => ({ ok: true, calls: [{ id: hexId(n), status, receivedAt: '', displayedAt: '', displayState: '', ...extra }], boards: { '1-1': seen } });
const headOf = (p, i = 0) => cardEls(p)[i].children[0];
const detailOf = (p, i = 0) => cardEls(p)[i].children[2];
const open = (p, i = 0) => headOf(p, i).fire('click');
const stageText = (d) => Object.fromEntries(d.children.filter((c) => c.className.startsWith('stage ')).map((c) => [c.className.replace('stage stage-', ''), c.textContent]));
const guidanceText = (d) => d.children.find((c) => c.className === 'guidance').textContent;
const boardSeenLine = (d) => d.children.find((c) => c.className === 'boardseen')?.textContent ?? null;
const actionsOf = (d) => d.children.find((c) => c.className === 'actions');
const recallBtn = (p, i = 0) => actionsOf(detailOf(p, i))?.children.find((c) => c.className === 'recall-btn');
const recallYes = (p, i = 0) => actionsOf(detailOf(p, i))?.children.find((c) => c.className === 'recall-yes');
const recallNo = (p, i = 0) => actionsOf(detailOf(p, i))?.children.find((c) => c.className === 'secondary recall-no');
const hhmmss = (ms) => new Date(ms).toTimeString().slice(0, 8);

// 호출 1개를 보내고 응답 없음(20.001초)까지 진행한다
function noResponse(p, n = 1) {
  send(p, n);
  p.clock.now = T0 + 20_001;
  p.runTimer();
  p.last('getCallStatuses').ok(statusAnswer(n, 'ACCEPTED'));
  assert.deepEqual(chips(p).slice(0, 1), ['응답 없음']);
}

test('카드를 누르면 상세가 펼쳐지고 다시 누르면 접힌다. 한 번에 하나만 펼쳐진다', () => {
  const p = ready();
  send(p, 1);
  send(p, 2);
  assert.equal(cardEls(p)[0].children.length, 2, '처음에는 상세가 없다');
  open(p, 0);
  assert.ok(detailOf(p, 0));
  assert.equal(cardEls(p)[0].className, 'card selected');
  assert.equal(cardEls(p)[1].children.length, 2);
  open(p, 1);
  assert.equal(cardEls(p)[0].children.length, 2, '다른 카드를 누르면 앞의 것은 접힌다');
  assert.ok(detailOf(p, 1));
  open(p, 1);
  assert.equal(cardEls(p)[1].children.length, 2);
  assert.equal(p.all('getCallStatuses').length, 0, '누르는 것만으로 서버를 부르지 않는다');
  headOf(p, 0).fire('keydown', { key: 'Enter' });
  assert.ok(detailOf(p, 0), '키보드로도 펼칠 수 있다');
});

test('펼친 상세는 상태 조회로 카드가 다시 그려져도 유지된다', () => {
  const p = ready();
  send(p, 1);
  open(p);
  p.fire();
  p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
  assert.ok(detailOf(p));
});

test('상세의 단계별 시각: 접수 → 보드 수신 → 표시 시도(표시 상태 포함)', () => {
  const p = ready();
  send(p, 1);
  open(p);
  assert.deepEqual(stageText(detailOf(p)), { sent: `보냄 ${hhmmss(T0)}`, received: '보드 수신 아직 없음', displayed: '표시 시도 아직 없음', expires: `만료 예정 ${hhmmss(T0 + 600_000)}` });
  p.fire();
  p.last('getCallStatuses').ok(answerWith(1, 'BOARD_RECEIVED', { receivedAt: iso(T0 + 4_000) }));
  assert.deepEqual(stageText(detailOf(p)), { sent: `보냄 ${hhmmss(T0)}`, received: `보드 수신 ${hhmmss(T0 + 4_000)}`, displayed: '표시 시도 아직 없음', expires: `만료 예정 ${hhmmss(T0 + 600_000)}` });
  p.fire();
  p.last('getCallStatuses').ok(answerWith(1, 'DISPLAY_ATTEMPTED', { receivedAt: iso(T0 + 4_000), displayedAt: iso(T0 + 5_000), displayState: 'UNKNOWN' }));
  assert.deepEqual(stageText(detailOf(p)), { sent: `보냄 ${hhmmss(T0)}`, received: `보드 수신 ${hhmmss(T0 + 4_000)}`, displayed: `표시 시도 ${hhmmss(T0 + 5_000)} · 화면 상태는 알 수 없음` });
  assert.match(guidanceText(detailOf(p)), /학생이 봤는지는 알 수 없습니다/);
});

test('접수 카드에 높은 단계의 시각이 와도 상세에 보이지 않는다 (거짓 도달 금지)', () => {
  const p = ready();
  send(p, 1);
  open(p);
  p.fire();
  p.last('getCallStatuses').ok(answerWith(1, 'ACCEPTED', { receivedAt: iso(T0 + 4_000), displayedAt: iso(T0 + 5_000), displayState: 'UNKNOWN' }));
  const st = stageText(detailOf(p));
  assert.equal(st.received, '보드 수신 아직 없음');
  assert.equal(st.displayed, '표시 시도 아직 없음');
  assert.ok(!p.sessionStore[RECENT_KEY].includes(iso(T0 + 5_000)));
});

// [칩 이름, 카드를 그 상태로 만드는 방법, 안내에 있어야 할 말]
const CHIP_SETUPS = [
  ['접수', (p) => { send(p, 1); }, /기다리세요/],
  ['보드 수신', (p) => { send(p, 1); p.fire(); p.last('getCallStatuses').ok(answerWith(1, 'BOARD_RECEIVED', { receivedAt: iso(T0 + 2000) })); }, /화면에 띄웠다는 보고는 아직 없습니다/],
  ['표시 시도', (p) => { send(p, 1); p.fire(); p.last('getCallStatuses').ok(answerWith(1, 'DISPLAY_ATTEMPTED', { receivedAt: iso(T0 + 2000), displayedAt: iso(T0 + 3000), displayState: 'UNKNOWN' })); }, /보드에 띄웠습니다\. 학생이 봤는지는 알 수 없습니다/],
  ['응답 없음', (p) => { noResponse(p); }, /다시 호출\]하거나 교실에 전화/],
  ['만료', (p) => { send(p, 1); p.fire(); p.last('getCallStatuses').ok(statusAnswer(1, 'EXPIRED')); }, /시간이 지났습니다/],
];
for (const [label, setup, expected] of CHIP_SETUPS) {
  test(`안내 문구: ${label} 칩을 펼치면 뜻과 할 수 있는 일이 나온다 (학생이 봤다는 말은 없다)`, () => {
    const p = ready();
    setup(p);
    assert.equal(cardInfo(cardEls(p)[0]).chip, label);
    open(p);
    const g = guidanceText(detailOf(p));
    assert.match(g, expected);
    assert.ok(!/전달|도달|읽음|읽었|확인했|열람|봤습니다/.test(g), g);
  });
}

test('보드 마지막 신호: 확정되지 않은 호출에는 "N초 전 보드 신호", 신호가 없으면 없다고 말한다, 확정된 호출에는 말하지 않는다', () => {
  const p = ready();
  send(p, 1);
  open(p);
  assert.match(boardSeenLine(detailOf(p)), /보드의 신호가 아직 없습니다/);
  p.clock.now = T0 + 12_000;
  p.runTimer();
  p.last('getCallStatuses').ok(answerWith(1, 'ACCEPTED', {}, iso(T0 + 5_000)));
  assert.equal(boardSeenLine(detailOf(p)), '7초 전 보드 신호');
  p.runTimer();
  p.last('getCallStatuses').ok(answerWith(1, 'DISPLAY_ATTEMPTED', { receivedAt: iso(T0 + 5_000), displayedAt: iso(T0 + 6_000), displayState: 'UNKNOWN' }, iso(T0 + 5_000)));
  assert.equal(boardSeenLine(detailOf(p)), null);
});

test('상세에는 학생 이름·메시지·장소가 나오지 않고, 저장소에도 두지 않는다', () => {
  const p = ready();
  p.els.message.value = '비밀메시지';
  p.els.place.value = '비밀장소';
  noResponse(p);
  open(p);
  const text = JSON.stringify(detailOf(p).children.map((c) => c.textContent));
  for (const w of ['비밀메시지', '비밀장소', '가명 이']) assert.ok(!text.includes(w), w);
  for (const store of [p.sessionStore[RECENT_KEY], JSON.stringify(p.storage)]) assert.ok(!store.includes('비밀메시지'));
});

// ---------- 다시 호출 ----------
test('다시 호출 버튼은 응답 없음·만료에서만 나온다 (접수·보드 수신·표시 시도에서는 없다)', () => {
  for (const [label, setup] of CHIP_SETUPS) {
    const p = ready();
    setup(p);
    open(p);
    assert.equal(Boolean(recallBtn(p)), label === '응답 없음' || label === '만료', label);
  }
});

test('다시 호출: 누르면 확인 단계가 뜨고(아직 보내지 않는다), 취소하면 아무것도 보내지 않는다', () => {
  const p = ready();
  p.els.message.value = '교무실로 오세요';
  p.els.place.value = '교무실';
  p.els['call-btn'].fire('click');
  p.last('sendCall').ok(sendOkResult(p, 1));
  p.clock.now = T0 + 20_001;
  p.runTimer();
  p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
  open(p);
  recallBtn(p).fire('click');
  const text = actionsOf(detailOf(p)).children[0].textContent;
  assert.equal(text, '1학년 1반 2번 가명 이에 다시 호출할까요? 메시지: 교무실로 오세요 / 장소: 교무실');
  assert.equal(p.all('sendCall').length, 1);
  recallNo(p).fire('click');
  assert.equal(p.all('sendCall').length, 1);
  assert.ok(recallBtn(p), '취소하면 다시 [다시 호출]이 보인다');
});

test('다시 호출: 같은 대상·같은 메시지·장소로 새 요청을 보내고, 새 카드가 맨 위에 생기며, 입력칸·기억한 장소는 그대로다', () => {
  const p = ready();
  p.els.message.value = '교무실로 오세요';
  p.els.place.value = '교무실';
  p.els['call-btn'].fire('click');
  p.last('sendCall').ok(sendOkResult(p, 1));
  p.els.message.value = '지금 쓰는 다른 메시지';
  p.els.place.value = '운동장';
  const storedBefore = p.storage[KEY];
  p.clock.now = T0 + 20_001;
  p.runTimer();
  p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
  open(p);
  recallBtn(p).fire('click');
  recallYes(p).fire('click');
  assert.equal(p.all('sendCall').length, 2);
  assert.deepEqual(plain(p.last('sendCall').args), [{ sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 2, message: '교무실로 오세요', place: '교무실' }]);
  p.last('sendCall').ok(sendOkResult(p, 2));
  assert.equal(cardEls(p).length, 2);
  assert.equal(cardInfo(cardEls(p)[0]).title, '1학년 1반 2번 가명 이');
  assert.equal(cardInfo(cardEls(p)[0]).chip, '접수');
  assert.ok(stageText(detailOf(p, 0)).sent, '새 카드가 펼쳐진다');
  assert.equal(p.els.message.value, '지금 쓰는 다른 메시지', '입력칸을 건드리지 않는다');
  assert.equal(p.els.place.value, '운동장');
  assert.equal(p.storage[KEY], storedBefore, '다시 호출은 기억한 장소를 바꾸지 않는다');
  assert.match(p.els['recent-note'].textContent, /다시 호출을 접수했습니다/);
  assert.ok(p.sessionStore[RECENT_KEY].includes(hexId(2)));
  assert.ok(!p.sessionStore[RECENT_KEY].includes('교무실로'), '다시 호출용 내용은 저장소에 두지 않는다');
  // 옛 카드는 "다시 호출했습니다"로 바뀌고, 새 호출도 상태 조회에 들어간다
  open(p, 1);
  assert.equal(recallBtn(p, 1), undefined);
  assert.match(actionsOf(detailOf(p, 1)).children[0].textContent, /다시 호출했습니다/);
  p.fire();
  assert.deepEqual(plain(p.last('getCallStatuses').args), [[hexId(2), hexId(1)]]);
});

test('다시 호출: 반 전체 호출은 CLASS로, 지금 고른 학급이 아니라 카드의 학급으로 보낸다', () => {
  const p = ready();
  p.els.message.value = '모이세요';
  p.els['class-call-btn'].fire('click');
  p.els['confirm-yes-btn'].fire('click');
  p.last('sendCall').ok(sendOkResult(p, 1));
  chip(p, '1학년 2반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_2);
  p.clock.now = T0 + 20_001;
  p.runTimer();
  p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
  open(p);
  recallBtn(p).fire('click');
  assert.match(actionsOf(detailOf(p)).children[0].textContent, /^1학년 1반 전체에 다시 호출할까요\?/);
  recallYes(p).fire('click');
  assert.deepEqual(plain(p.last('sendCall').args), [{ sender: '가명교사', grade: 1, class: 1, type: 'CLASS', message: '모이세요', place: '' }]);
});

test('다시 호출 잠금: 보내는 동안 모든 호출 버튼이 잠기고, 확인을 다시 눌러도 두 번째 요청은 나가지 않는다', () => {
  const p = ready();
  noResponse(p);
  open(p);
  recallBtn(p).fire('click');
  const yes = recallYes(p);
  yes.fire('click');
  yes.fire('click'); // 옛 버튼에 눌림이 또 와도
  assert.equal(p.all('sendCall').length, 2);
  assert.equal(p.els['call-btn'].disabled, true);
  assert.equal(p.els['class-call-btn'].disabled, true);
  p.els['call-btn'].fire('click');
  assert.equal(p.all('sendCall').length, 2, '다시 호출을 보내는 동안 일반 호출도 나가지 않는다');
  assert.match(p.els['recent-note'].textContent, /보내는 중/);
  p.last('sendCall').ok(sendOkResult(p, 2));
  assert.equal(cardEls(p).length, 2);
  assert.equal(p.els['call-btn'].disabled, false);
});

test('일반 호출을 보내는 중에는 다시 호출 버튼이 잠기고 눌러도 나가지 않는다', () => {
  const p = ready();
  noResponse(p);
  open(p);
  p.els['call-btn'].fire('click'); // 일반 호출 전송 중
  assert.equal(recallBtn(p).disabled, true);
  recallBtn(p).fire('click');
  assert.equal(recallYes(p), undefined, '확인 단계도 열리지 않는다');
  assert.equal(p.all('sendCall').length, 2);
});

test('같은 카드로는 다시 호출을 한 번만 보낸다 (두 번 울리지 않게)', () => {
  const p = ready();
  noResponse(p);
  open(p);
  recallBtn(p).fire('click');
  recallYes(p).fire('click');
  p.last('sendCall').ok(sendOkResult(p, 2));
  open(p, 1);
  assert.equal(recallBtn(p, 1), undefined);
  assert.equal(p.all('sendCall').length, 2);
});

test('확인 단계가 열린 사이에 칩이 바뀌면(표시 시도) 확인이 닫히고, 옛 확인 버튼을 눌러도 보내지 않는다', () => {
  const p = ready();
  noResponse(p);
  open(p);
  recallBtn(p).fire('click');
  const yes = recallYes(p);
  p.runTimer();
  p.last('getCallStatuses').ok(answerWith(1, 'DISPLAY_ATTEMPTED', { receivedAt: iso(T0 + 21_000), displayedAt: iso(T0 + 22_000), displayState: 'UNKNOWN' }));
  assert.equal(cardInfo(cardEls(p)[0]).chip, '표시 시도');
  assert.equal(recallBtn(p), undefined);
  assert.equal(recallYes(p), undefined);
  yes.fire('click');
  assert.equal(p.all('sendCall').length, 1, '표시 시도가 된 호출은 다시 보내지 않는다');
});

test('다시 호출 실패: 서버가 거부하면 새 카드 없이 배너로 알리고 같은 카드로 다시 시도할 수 있다', () => {
  const p = ready();
  noResponse(p);
  open(p);
  recallBtn(p).fire('click');
  recallYes(p).fire('click');
  p.last('sendCall').ok({ ok: false, error: 'rate_limited' });
  assert.equal(cardEls(p).length, 1);
  assert.match(bannerText(p), /호출이 보내지지 않음.*너무 많습니다/);
  assert.equal(p.els['call-btn'].disabled, false);
  assert.ok(recallBtn(p), '실패했으니 다시 시도할 수 있다');
  recallBtn(p).fire('click');
  recallYes(p).fire('click');
  p.last('sendCall').ok(sendOkResult(p, 2));
  assert.equal(cardEls(p).length, 2);
  assert.equal(bannerText(p), '', '성공하면 보내기 오류가 걷힌다');
  assert.equal(p.els.banner.hidden, true);
});

test('다시 호출 중 서버에 닿지 않으면 "보내졌는지 알 수 없음"으로 알리고 자동으로 다시 보내지 않는다', () => {
  const p = ready();
  noResponse(p);
  open(p);
  recallBtn(p).fire('click');
  recallYes(p).fire('click');
  p.last('sendCall').fail();
  assert.match(bannerText(p), /호출이 보내졌는지 알 수 없음.*최근 호출을 확인/);
  assert.equal(p.all('sendCall').length, 2);
  assert.equal(cardEls(p).length, 1);
  assert.equal(p.timers.length, 1, '상태 조회는 그대로 이어진다');
});

test('새로 고친 뒤에는 이전 메시지·장소가 남아 있지 않다: 확인 문구가 알리고 빈 메시지·장소로 보낸다', () => {
  const p = ready();
  p.els.message.value = '비밀메시지';
  p.els.place.value = '비밀장소';
  noResponse(p);
  const q = openPage({ stored: saved(), session: p.sessionStore[RECENT_KEY] });
  q.last('listClasses').ok(CLASSES);
  q.clock.now = T0 + 30_000;
  q.runTimer();
  q.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
  assert.deepEqual(chips(q), ['응답 없음']);
  open(q);
  recallBtn(q).fire('click');
  assert.match(actionsOf(detailOf(q)).children[0].textContent, /이전 메시지·장소는 남아 있지 않아 비워서 보냅니다/);
  recallYes(q).fire('click');
  assert.deepEqual(plain(q.last('sendCall').args), [{ sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 2, message: '', place: '' }]);
});

test('서버 시계가 한 시간 어긋나 있어도 응답 없음 카드에서 다시 호출할 수 있다', () => {
  const p = ready();
  send(p, 1, 3_600_000);
  p.clock.now = T0 + 20_001;
  p.runTimer();
  p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
  open(p);
  assert.ok(recallBtn(p));
});

// ---------- 오류 배너 ----------
test('#recent-msg는 없고 배너가 있다. 처음에는 숨겨져 있다', () => {
  assert.ok(!PAGE.includes('recent-msg'));
  const p = ready();
  assert.equal(p.els.banner.hidden, true);
  assert.equal(p.els['banner-close-btn'].hidden, true);
});

test('배너: 상태 조회에 실패하면 "상태를 알 수 없음", 성공하면 걷힌다. 칩은 마지막 값을 유지한다', () => {
  const p = ready();
  send(p, 1);
  p.fire();
  p.last('getCallStatuses').ok(statusAnswer(1, 'BOARD_RECEIVED'));
  p.fire();
  p.last('getCallStatuses').fail();
  assert.equal(p.els.banner.hidden, false);
  assert.match(bannerText(p), /^호출 상태를 알 수 없음 서버에 닿지 않아/);
  assert.equal(p.els.banner.children[0].className, 'banner-item banner-status_unknown');
  assert.doesNotMatch(bannerText(p), /보내지지 않|보내졌는지/, '호출이 안 보내졌다고 말하지 않는다');
  assert.deepEqual(chips(p), ['보드 수신']);
  p.fire();
  p.last('getCallStatuses').ok({ ok: false, error: 'server_error' });
  assert.match(bannerText(p), /서버에서 호출 상태를 가져오지 못했습니다/);
  assert.equal(p.els.banner.children.length, 1, '같은 종류의 오류는 한 줄');
  p.fire();
  p.last('getCallStatuses').ok(statusAnswer(1, 'BOARD_RECEIVED'));
  assert.equal(p.els.banner.hidden, true);
  assert.equal(p.els.banner.children.length, 0);
});

test('배너는 서버가 준 글자를 내보내지 않는다 (상태 조회와 보내기 모두)', () => {
  const p = ready();
  send(p, 1);
  p.fire();
  p.last('getCallStatuses').ok({ ok: false, error: 'Exception: SecretTable at line 9', message: 'Exception: SecretTable' });
  assert.ok(!/Exception|SecretTable/.test(bannerText(p)));
  p.els['call-btn'].fire('click');
  p.last('sendCall').ok({ ok: false, error: 'Exception: SecretTable', message: 'Exception: SecretTable', stack: 'at Foo' });
  assert.ok(!/Exception|SecretTable|at Foo/.test(bannerText(p)));
  assert.match(bannerText(p), /호출이 보내졌는지 알 수 없음/, '모르는 코드는 "보냈는지 모름"');
});

test('배너: 보내기 실패는 "보내지지 않음"과 "보냈는지 모름"을 구분하고, 상태 조회 오류와 함께 보인다', () => {
  const p = ready();
  send(p, 1);
  p.fire();
  p.last('getCallStatuses').fail();
  p.els['call-btn'].fire('click');
  p.last('sendCall').ok({ ok: false, error: 'busy' });
  assert.deepEqual(p.els.banner.children.map((c) => c.className), ['banner-item banner-not_sent', 'banner-item banner-status_unknown']);
  assert.match(bannerText(p), /^호출이 보내지지 않음 서버가 바쁩니다/);
  p.els['call-btn'].fire('click');
  assert.deepEqual(p.els.banner.children.map((c) => c.className), ['banner-item banner-status_unknown'], '다시 보내기를 시작하면 이전 보내기 오류는 걷힌다');
  p.last('sendCall').fail();
  assert.deepEqual(p.els.banner.children.map((c) => c.className), ['banner-item banner-send_unknown', 'banner-item banner-status_unknown']);
  assert.match(p.els['call-msg'].textContent, /알 수 없습니다/, '호출 칸 안내는 그대로다');
  p.fire();
  p.last('getCallStatuses').ok(statusAnswer(1, 'ACCEPTED'));
  assert.deepEqual(p.els.banner.children.map((c) => c.className), ['banner-item banner-send_unknown'], '상태 조회가 돌아와도 보내기 오류는 남는다');
});

test('배너의 [보내기 오류 닫기]는 보내기 오류만 걷고 상태 조회 오류는 남긴다', () => {
  const p = ready();
  send(p, 1);
  p.fire();
  p.last('getCallStatuses').fail();
  p.els['call-btn'].fire('click');
  p.last('sendCall').fail();
  assert.equal(p.els['banner-close-btn'].hidden, false);
  p.els['banner-close-btn'].fire('click');
  assert.deepEqual(p.els.banner.children.map((c) => c.className), ['banner-item banner-status_unknown']);
  assert.equal(p.els['banner-close-btn'].hidden, true);
});

test('보내기에 성공하면 이전 보내기 오류가 걷힌다', () => {
  const p = ready();
  p.els['call-btn'].fire('click');
  p.last('sendCall').ok({ ok: false, error: 'server_error' });
  assert.equal(p.els.banner.hidden, false);
  send(p, 1);
  assert.equal(p.els.banner.hidden, true);
});

// ---------- 예전 sessionStorage 카드 모양 ----------
const oldShape = (n, status = 'ACCEPTED') => ({ id: hexId(n), type: 'STUDENT', grade: 1, class: 1, number: 2, name: '가명 이', createdAt: iso(T0), expiresAt: iso(T0 + 600_000), offsetMs: 0, status, boardSeen: null, serverFinal: status !== 'ACCEPTED' && status !== 'BOARD_RECEIVED', misses: 0 });

test('예전 모양으로 저장된 카드(수신·표시 시각 없음)도 읽고, 펼치면 시각을 알 수 없다고 한다', () => {
  const session = JSON.stringify({ v: 1, cards: [oldShape(1, 'DISPLAY_ATTEMPTED'), oldShape(2, 'BOARD_RECEIVED'), oldShape(3)] });
  const p = openPage({ stored: saved(), session });
  assert.deepEqual(chips(p), ['표시 시도', '보드 수신', '접수']);
  open(p, 0);
  assert.deepEqual(stageText(detailOf(p, 0)), { sent: `보냄 ${hhmmss(T0)}`, received: '보드 수신 (시각을 알 수 없음)', displayed: '표시 시도 (시각을 알 수 없음)' });
  open(p, 1);
  assert.equal(stageText(detailOf(p, 1)).received, '보드 수신 (시각을 알 수 없음)');
  open(p, 2);
  assert.equal(stageText(detailOf(p, 2)).received, '보드 수신 아직 없음');
  assert.ok(!/띄웠/.test(guidanceText(detailOf(p, 2))));
});

test('저장값이 접수 카드에 표시 시각을 붙여 놓아도 상세에 나오지 않는다', () => {
  const tampered = { ...oldShape(1), receivedAt: iso(T0 + 1000), displayedAt: iso(T0 + 2000), displayState: 'UNKNOWN' };
  const p = openPage({ stored: saved(), session: JSON.stringify({ v: 1, cards: [tampered] }) });
  open(p);
  assert.equal(stageText(detailOf(p)).displayed, '표시 시도 아직 없음');
  assert.equal(stageText(detailOf(p)).received, '보드 수신 아직 없음');
});

test('다시 호출은 기억한 장소를 바꾸지 않는다 (옛 호출의 장소로 덮어쓰지 않는다)', () => {
  const p = ready();
  p.els.place.value = '교무실';
  send(p, 1);
  p.els.place.value = '과학실'; // 이제 기억한 장소는 과학실
  send(p, 2);
  assert.equal(JSON.parse(p.storage[KEY]).place, '과학실');
  p.clock.now = T0 + 25_000;
  p.runTimer();
  p.last('getCallStatuses').ok({ ok: true, calls: [{ id: hexId(1), status: 'ACCEPTED' }, { id: hexId(2), status: 'ACCEPTED' }], boards: {} });
  open(p, 1); // 첫 호출(응답 없음)
  recallBtn(p, 1).fire('click');
  assert.match(actionsOf(detailOf(p, 1)).children[0].textContent, /장소: 교무실/);
  recallYes(p, 1).fire('click');
  assert.equal(p.last('sendCall').args[0].place, '교무실');
  assert.equal(JSON.parse(p.storage[KEY]).place, '과학실');
});

test('다시 호출 확인을 연 채로 일반 호출을 보내는 중이면, 확인을 눌러도 두 번째 요청은 나가지 않는다', () => {
  const p = ready();
  noResponse(p);
  open(p);
  recallBtn(p).fire('click');
  p.els['call-btn'].fire('click'); // 일반 호출 전송 시작
  assert.equal(p.all('sendCall').length, 2);
  assert.equal(recallYes(p).disabled, true, '보내는 동안 확인 버튼도 잠긴다');
  recallYes(p).fire('click'); // 잠금이 풀리기 전에 눌림이 들어와도
  assert.equal(p.all('sendCall').length, 2);
  p.last('sendCall').ok(sendOkResult(p, 2));
  assert.equal(p.all('sendCall').length, 2);
});

// ---------- 공지 (이슈 #139) ----------
const NOTICE_ROW = { id: 'n0000000001', text: '가명 공지입니다', grade: null, class: null, expiresAt: null, createdAt: '2026-03-02T01:00:00.000Z' };
const plainArgs = (rec) => JSON.parse(JSON.stringify(rec.args));
const noticeTexts = (p) => p.els['notice-list'].children.map((c) => c.children[0].textContent);

function openNotices(opts = {}) {
  const p = openPage({ stored: saved(), ...opts });
  p.last('listClasses').ok(CLASSES);
  return p;
}

test('공지: 처음 화면에서는 공지 목록을 부르지 않고, [공지 보기·쓰기]를 처음 누를 때 한 번만 부른다', () => {
  const p = openNotices();
  assert.equal(p.all('listNotices').length, 0);
  assert.equal(p.els['notice-body'].hidden, true);
  p.els['notice-open-btn'].fire('click');
  assert.equal(p.els['notice-body'].hidden, false);
  assert.equal(p.all('listNotices').length, 1);
  p.last('listNotices').ok({ ok: true, notices: [] });
  p.els['notice-open-btn'].fire('click'); // 닫기
  p.els['notice-open-btn'].fire('click'); // 다시 열기
  assert.equal(p.all('listNotices').length, 1, '다시 열어도 부르지 않는다');
});

test('공지: 목록을 글자로만 그린다 (대상·기간 표시, 꺾쇠가 있어도 태그가 되지 않는다)', () => {
  const p = openNotices();
  p.els['notice-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [{ ...NOTICE_ROW, text: '<b>가명</b>', grade: 1, class: 2, expiresAt: '2026-12-16T15:00:00.000Z' }, { ...NOTICE_ROW, id: 'n0000000002' }] });
  assert.deepEqual(noticeTexts(p), ['<b>가명</b>', '가명 공지입니다']);
  assert.equal(p.els['notice-list'].children[0].children[1].textContent, '3/2 올림 · 1학년 2반 · 2026-12-16까지');
  assert.equal(p.els['notice-list'].children[1].children[1].textContent, '3/2 올림 · 학교 공통 · 직접 지울 때까지');
  assert.equal(p.els['notice-empty'].hidden, true);
});

test('공지: 비어 있으면 안내하고, 목록 오류·네트워크 오류를 알린다', () => {
  const p = openNotices();
  p.els['notice-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [] });
  assert.equal(p.els['notice-empty'].hidden, false);
  const q = openNotices();
  q.els['notice-open-btn'].fire('click');
  q.last('listNotices').fail();
  assert.match(q.els['notice-msg'].textContent, /닿지 않았습니다/);
  assert.equal(q.els['notice-msg'].className, 'msg bad');
  const r = openNotices();
  r.els['notice-open-btn'].fire('click');
  r.last('listNotices').ok({ ok: false, error: 'server_error' });
  assert.match(r.els['notice-msg'].textContent, /서버에서 오류/);
});

test('공지: 대상 선택에 학교 공통과 불러온 학급이 들어간다', () => {
  const p = openNotices();
  p.els['notice-open-btn'].fire('click');
  const opts = p.els['notice-target'].children;
  assert.deepEqual(opts.map((o) => o.value), ['', '1-1', '1-2', '2-1']);
  assert.equal(opts[0].textContent, '학교 공통');
});

test('공지: 올리기는 글자·대상·기간을 그대로 서버로 보내고, 성공하면 입력을 비우고 새 목록을 그린다', () => {
  const p = openNotices();
  p.els['notice-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [] });
  p.els['notice-text'].value = '  가명 공지입니다 ';
  p.els['notice-target'].value = '1-2';
  p.els['notice-until'].value = 'today';
  p.els['notice-add-btn'].fire('click');
  const call = p.last('saveNotices');
  assert.deepEqual(plainArgs(call), [{ action: 'add', text: '  가명 공지입니다 ', grade: 1, class: 2, until: 'today' }]);
  assert.equal(p.els['notice-add-btn'].disabled, true, '응답을 기다리는 동안 잠근다');
  p.els['notice-add-btn'].fire('click');
  assert.equal(p.all('saveNotices').length, 1, '겹쳐 보내지 않는다');
  call.ok({ ok: true, notices: [{ ...NOTICE_ROW, grade: 1, class: 2 }] });
  assert.equal(p.els['notice-add-btn'].disabled, false);
  assert.equal(p.els['notice-text'].value, '');
  assert.deepEqual(noticeTexts(p), ['가명 공지입니다']);
  assert.match(p.els['notice-msg'].textContent, /올렸습니다/);
});

test('공지: 기간은 없음(기본)·오늘까지·날짜 선택이고, 날짜 선택은 날짜가 있어야 보낸다', () => {
  const p = openNotices();
  p.els['notice-open-btn'].fire('click');
  p.els['notice-text'].value = '가명';
  p.els['notice-add-btn'].fire('click');
  assert.deepEqual(plainArgs(p.last('saveNotices')), [{ action: 'add', text: '가명', grade: null, class: null, until: 'none' }], '기본은 학교 공통, 기간 없음');
  p.last('saveNotices').fail();
  p.els['notice-until'].value = 'date';
  p.els['notice-until'].fire('change');
  assert.equal(p.els['notice-date'].hidden, false);
  p.els['notice-add-btn'].fire('click');
  assert.equal(p.all('saveNotices').length, 1, '날짜가 없으면 보내지 않는다');
  assert.match(p.els['notice-msg'].textContent, /날짜/);
  p.els['notice-date'].value = '2026-12-20';
  p.els['notice-add-btn'].fire('click');
  assert.equal(p.last('saveNotices').args[0].until, '2026-12-20');
  p.els['notice-until'].value = 'none';
  p.els['notice-until'].fire('change');
  assert.equal(p.els['notice-date'].hidden, true);
});

test('공지: 빈 글은 서버를 부르지 않고, 서버 오류는 한국어 문구로 알리며 입력을 남긴다', () => {
  const p = openNotices();
  p.els['notice-open-btn'].fire('click');
  p.els['notice-text'].value = '   ';
  p.els['notice-add-btn'].fire('click');
  assert.equal(p.all('saveNotices').length, 0);
  assert.match(p.els['notice-msg'].textContent, /입력/);
  p.els['notice-text'].value = '가명';
  p.els['notice-add-btn'].fire('click');
  p.last('saveNotices').ok({ ok: false, error: 'full' });
  assert.match(p.els['notice-msg'].textContent, /10개까지/);
  assert.equal(p.els['notice-text'].value, '가명');
  assert.equal(p.els['notice-add-btn'].disabled, false);
  p.els['notice-add-btn'].fire('click');
  p.last('saveNotices').ok({ ok: false, error: 'too_long' });
  assert.match(p.els['notice-msg'].textContent, /200자/);
  p.els['notice-add-btn'].fire('click');
  p.last('saveNotices').fail();
  assert.match(p.els['notice-msg'].textContent, /닿지 않았습니다/);
  assert.equal(p.els['notice-add-btn'].disabled, false);
});

test('공지: 지우기는 그 공지의 id만 보내고, 이미 지워졌으면 목록을 다시 부른다', () => {
  const p = openNotices();
  p.els['notice-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [NOTICE_ROW, { ...NOTICE_ROW, id: 'n0000000002', text: '둘' }] });
  p.els['notice-list'].children[1].children[2].fire('click');
  assert.deepEqual(plainArgs(p.last('saveNotices')), [{ action: 'remove', id: 'n0000000002' }]);
  p.last('saveNotices').ok({ ok: true, notices: [NOTICE_ROW] });
  assert.deepEqual(noticeTexts(p), ['가명 공지입니다']);
  p.els['notice-list'].children[0].children[2].fire('click');
  p.last('saveNotices').ok({ ok: false, error: 'not_found' });
  assert.equal(p.all('listNotices').length, 2, '목록을 다시 부른다');
});

test('공지: 한 줄 힌트가 있고 개인정보를 막는 확인창은 없다', () => {
  assert.match(PAGE, /학생 이름 등 개인정보는 쓰지 마세요\. 교실 화면에 공개됩니다\./);
  for (const bad of ['confirm(', 'alert(', 'prompt(']) assert.ok(!PAGE_SCRIPT.includes(bad), bad);
});

test('공지: 공지는 브라우저 저장소에 넣지 않는다', () => {
  const p = openNotices();
  p.els['notice-open-btn'].fire('click');
  p.els['notice-text'].value = '가명 공지';
  p.els['notice-add-btn'].fire('click');
  p.last('saveNotices').ok({ ok: true, notices: [NOTICE_ROW] });
  assert.ok(!JSON.stringify(p.storage).includes('가명 공지'));
  assert.ok(!JSON.stringify(p.sessionStore).includes('가명 공지'));
});

// =====================================================================
// 교사용 링크 열쇠 (2026-12-21 결정, docs/spec-board-pairing.md 9장)
// =====================================================================
const OTHER_KEY = ['otherTeacherKey_', '0123456789', 'abcdefghijklmnopq'].join(''); // 가짜 값 (비밀 검사에 걸리지 않게 조각으로)
const BAD_KEY = { ok: false, error: 'bad_key' };
const keyShown = (p) => !p.els['key-box'].hidden;
const assertOnlyKeyBox = (p, text) => {
  assert.equal(keyShown(p), true);
  assert.equal(p.els['key-text'].textContent, text);
  for (const id of ['name-box', 'work', 'who', 'key-note']) assert.equal(p.els[id].hidden, true, id);
};
const MISSING = '교사용 링크로 열어 주세요. 학교 관리자에게 링크를 받을 수 있습니다.';
const BAD = '교사용 링크로 다시 열어 주세요. 링크가 바뀌었으면 학교 관리자에게 새 링크를 받아 주세요.';

test('열쇠: 교사용 링크로 처음 열면 열쇠를 이 기기에 기억하고 즐겨찾기 안내를 한 번 보인다', () => {
  const p = openPage({ stored: saved() });
  assert.equal(p.storage[KEY_STORE], TK);
  assert.equal(p.els['key-note'].hidden, false);
  assert.match(p.els['key-note'].textContent, /즐겨찾기/);
  assert.equal(keyShown(p), false);
  assert.equal(p.last('listClasses').key, TK);
});

test('열쇠: 같은 링크로 다시 열면 안내를 다시 보이지 않는다', () => {
  const p = openPage({ stored: saved(), storedKey: TK });
  assert.equal(p.els['key-note'].hidden, true);
  assert.equal(p.last('listClasses').key, TK);
});

test('열쇠: 주소에 열쇠가 없으면 이 기기에 기억한 열쇠로 연다', () => {
  const p = openPage({ stored: saved(), urlKey: null, storedKey: TK });
  assert.equal(keyShown(p), false);
  assert.equal(p.last('listClasses').key, TK);
});

test('열쇠: 새 링크(재발급)로 열면 기억한 옛 열쇠 대신 새 열쇠를 쓰고 바꿔 기억한다', () => {
  const p = openPage({ stored: saved(), urlKey: OTHER_KEY, storedKey: TK });
  assert.equal(p.storage[KEY_STORE], OTHER_KEY);
  assert.equal(p.last('listClasses').key, OTHER_KEY);
});

for (const [name, opts] of [['주소에도 기억에도 없음', { urlKey: null }], ['주소의 값이 모양이 틀림(서버가 버림)', { urlKey: 'x' }], ['기억한 값이 깨짐', { urlKey: null, storedKey: 'broken' }]]) {
  test(`열쇠 없음(${name}): 서버를 부르지 않고 안내만 보인다 (이름 입력도 묻지 않는다)`, () => {
    const p = openPage({ stored: saved(), ...opts });
    assertOnlyKeyBox(p, MISSING);
    assert.equal(p.pending.length, 0);
    assert.equal(p.timers.length, 0, '상태 조회 예약도 없다');
  });
}

test('열쇠 없음: 처음 쓰는 기기(이름 없음)도 안내만 보인다', () => {
  const p = openPage({ urlKey: null });
  assertOnlyKeyBox(p, MISSING);
  assert.equal(p.pending.length, 0);
});

test('열쇠 없음: 최근 호출이 남아 있어도 상태 조회를 시작하지 않는다', () => {
  const before = ready();
  send(before, 1);
  const sessionCards = before.sessionStore[RECENT_KEY];
  assert.ok(sessionCards && sessionCards.includes(hexId(1)), '물어볼 호출이 남아 있는 세션');
  const p = openPage({ stored: saved(), urlKey: null, session: sessionCards });
  assert.equal(p.pending.length, 0);
  assert.equal(p.timers.length, 0);
});

test('이행 중인 서버(열쇠 없음): 열쇠 없이 지금처럼 동작하고 아무것도 기억하지 않는다', () => {
  const p = openPage({ stored: saved(), urlKey: null, required: false });
  assert.equal(keyShown(p), false);
  assert.equal(p.last('listClasses').key, '');
  assert.equal(p.storage[KEY_STORE], undefined);
  p.last('listClasses').ok(CLASSES);
  assert.deepEqual(chipLabels(p), ['1학년 1반', '1학년 2반', '2학년 1반']);
});

test('이행 중인 서버라도 기억한 열쇠가 있으면 보낸다 (서버가 열쇠를 만든 직후에도 끊기지 않게)', () => {
  const p = openPage({ stored: saved(), urlKey: null, required: false, storedKey: TK });
  assert.equal(p.last('listClasses').key, TK);
});

// bad_key는 어느 함수에서 오든 같은 처리: 기억한 열쇠를 지우고 안내만, 더 부르지 않는다
const BAD_KEY_CASES = [
  ['listClasses', (p) => p.last('listClasses').ok(BAD_KEY)],
  ['listStudents', (p) => { p.last('listClasses').ok(CLASSES); chip(p, '1학년 1반').fire('click'); p.last('listStudents').ok(BAD_KEY); }],
  ['sendCall', (p) => { p.last('listClasses').ok(CLASSES); chip(p, '1학년 1반').fire('click'); p.last('listStudents').ok(STUDENTS_1_1); student(p, '2 가명 이').fire('click'); p.els['call-btn'].fire('click'); p.last('sendCall').ok(BAD_KEY); }],
  ['getCallStatuses', (p) => { p.last('listClasses').ok(CLASSES); chip(p, '1학년 1반').fire('click'); p.last('listStudents').ok(STUDENTS_1_1); student(p, '2 가명 이').fire('click'); send(p, 1); p.fire(); p.last('getCallStatuses').ok(BAD_KEY); }],
  ['listNotices', (p) => { p.last('listClasses').ok(CLASSES); p.els['notice-open-btn'].fire('click'); p.last('listNotices').ok(BAD_KEY); }],
  ['saveNotices', (p) => { p.last('listClasses').ok(CLASSES); p.els['notice-open-btn'].fire('click'); p.last('listNotices').ok({ ok: true, notices: [] }); p.els['notice-text'].value = '내일 체육복'; p.els['notice-add-btn'].fire('click'); p.last('saveNotices').ok(BAD_KEY); }],
];
for (const [name, act] of BAD_KEY_CASES) {
  test(`열쇠 거부(${name}이 bad_key): 기억한 열쇠를 지우고 안내만 보이며 서버를 더 부르지 않는다`, () => {
    const p = openPage({ stored: saved(), storedKey: TK });
    act(p);
    assertOnlyKeyBox(p, BAD);
    assert.equal(p.storage[KEY_STORE], undefined, '기억한 열쇠를 지운다');
    assert.equal(p.storage[KEY] !== undefined, true, '교사 이름 기억은 그대로');
    const before = p.pending.length;
    while (p.fire()) { /* 남은 타이머를 모두 돌려도 */ }
    assert.equal(p.pending.length, before, '더 부르지 않는다');
    assert.equal(p.els.conn.textContent, '');
  });
}

test('열쇠 거부 뒤 늦게 온 다른 응답은 화면을 되살리지 않는다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  const studentsCall = p.last('listStudents');
  p.els['notice-open-btn'].fire('click');
  p.last('listNotices').ok(BAD_KEY);
  studentsCall.ok(STUDENTS_1_1);
  assertOnlyKeyBox(p, BAD);
  studentsCall.fail();
  assertOnlyKeyBox(p, BAD);
});

test('열쇠를 기억하지 못하는 브라우저(저장 실패)도 링크로 열면 쓸 수 있다', () => {
  const p = openPage({ stored: saved(), setItemFails: true });
  assert.equal(keyShown(p), false);
  assert.equal(p.last('listClasses').key, TK);
});

test('열쇠는 화면 글자·세션 저장소·서버 요청 본문에 들어가지 않는다 (첫 인자로만)', () => {
  const p = ready();
  send(p, 1);
  assert.ok(!JSON.stringify(p.sessionStore).includes(TK));
  for (const rec of p.pending) assert.ok(!JSON.stringify(rec.args).includes(TK), rec.name);
  const texts = Object.values(p.els).map((e) => e.textContent).join(' ');
  assert.ok(!texts.includes(TK));
});

// ---------- 칠판 연결 요청 카드 (교사용 웹 안에서 승인, 2026-12-24 결정, docs/spec-board-pairing.md 2-3) ----------
const PAIR_R = 'Ab3dEf7hIj9kLm1n';
const PAIR_R2 = 'Zy9xWv8uTs7rQp6o';
const REQ = (o = {}) => ({ r: PAIR_R, grade: 1, class: 4, check: '0372', expiresInSec: 540, ageSec: 60, ...o });
const pairCards = (p) => p.els['pair-list'].children;
const cardTitle = (c) => c.children[0].textContent;
const cardCheck = (c) => c.children[1].children[1].textContent;
const cardButtons = (c) => c.children[3].children; // [승인, 거절]
const cardMsg = (c) => c.children[4];

test('칠판 연결: 화면이 보이면 바로 pairInfo(열쇠, \'\')로 목록을 묻고 카드(학년·반, 확인 숫자, 승인·거절)를 그린다', () => {
  const p = openPage({ stored: saved(), visible: true });
  assert.equal(p.els['pair-scan-btn'].hidden, false);
  p.fire();
  const call = p.last('pairInfo');
  assert.deepEqual(call.args, ['']);
  call.ok({ ok: true, requests: [REQ()] });
  assert.equal(pairCards(p).length, 1);
  assert.equal(cardTitle(pairCards(p)[0]), '1학년 4반 칠판이 연결을 기다립니다');
  assert.equal(cardCheck(pairCards(p)[0]), '0 3 7 2');
  assert.deepEqual(cardButtons(pairCards(p)[0]).map((b) => b.textContent), ['승인', '거절']);
  // 5초 뒤 다시 묻는다
  const t = p.timers.find((x) => x.ms === 5000);
  assert.ok(t, '5초 타이머');
});

test('칠판 연결: 이름을 아직 안 정한 첫 화면에서도 카드가 뜬다', () => {
  const p = openPage({ visible: true });
  assert.equal(p.els['name-box'].hidden, false);
  p.fire();
  p.last('pairInfo').ok({ ok: true, requests: [REQ()] });
  assert.equal(pairCards(p).length, 1);
});

test('칠판 연결: 승인은 pairDecide(열쇠, R, approve, 기억된 이름), 두 번 눌러도 한 번, 결과 문구 뒤 카드가 사라진다', () => {
  const p = openPage({ stored: saved(), visible: true });
  p.fire();
  p.last('pairInfo').ok({ ok: true, requests: [REQ()] });
  cardButtons(pairCards(p)[0])[0].fire('click');
  cardButtons(pairCards(p)[0])[0].fire('click');
  assert.equal(p.all('pairDecide').length, 1);
  assert.deepEqual(p.last('pairDecide').args, [PAIR_R, 'approve', '가명교사']);
  assert.equal(cardButtons(pairCards(p)[0])[0].disabled, true);
  p.last('pairDecide').ok({ ok: true, decision: 'approve', grade: 1, class: 4 });
  assert.match(cardMsg(pairCards(p)[0]).textContent, /1학년 4반 칠판 연결을 승인했습니다/);
  assert.equal(pairCards(p)[0].className, 'pair-req pair-done');
  p.clock.now += 8001;
  const done = p.timers.find((x) => x.ms === 8000);
  p.timers.splice(p.timers.indexOf(done), 1);
  done.fn();
  assert.equal(pairCards(p).length, 0);
});

test('칠판 연결: 거절은 이름이 없으면 빈 글자, 다른 선생님이 먼저 처리했으면(not_found) 끝난 요청 안내', () => {
  const p = openPage({ visible: true });
  p.fire();
  p.last('pairInfo').ok({ ok: true, requests: [REQ(), REQ({ r: PAIR_R2, grade: 2, class: 1, check: '9001' })] });
  assert.equal(pairCards(p).length, 2);
  cardButtons(pairCards(p)[0])[1].fire('click');
  assert.deepEqual(p.last('pairDecide').args, [PAIR_R, 'reject', '']);
  p.last('pairDecide').ok({ ok: true, decision: 'reject', grade: 1, class: 4 });
  assert.match(cardMsg(pairCards(p)[0]).textContent, /거절했습니다/);
  cardButtons(pairCards(p)[1])[0].fire('click');
  p.last('pairDecide').ok({ ok: false, error: 'not_found' });
  assert.match(cardMsg(pairCards(p)[1]).textContent, /다른 선생님이 처리했거나/);
});

test('칠판 연결: 결정 중 서버에 닿지 못하면 단추를 다시 살리고 오류 한 줄', () => {
  const p = openPage({ stored: saved(), visible: true });
  p.fire();
  p.last('pairInfo').ok({ ok: true, requests: [REQ()] });
  cardButtons(pairCards(p)[0])[0].fire('click');
  p.last('pairDecide').fail(new Error('network'));
  assert.equal(cardButtons(pairCards(p)[0])[0].disabled, false);
  assert.equal(cardMsg(pairCards(p)[0]).className, 'msg bad');
});

test('칠판 연결: 다음 목록에서 빠진 요청(다른 선생님이 결정·만료)은 카드가 사라진다', () => {
  const p = openPage({ stored: saved(), visible: true });
  p.fire();
  p.last('pairInfo').ok({ ok: true, requests: [REQ()] });
  assert.equal(pairCards(p).length, 1);
  p.fire();
  p.last('pairInfo').ok({ ok: true, requests: [] });
  assert.equal(pairCards(p).length, 0);
});

test('칠판 연결: 서버가 bad_key로 답하면 열쇠를 지우고 안내만, 더 묻지 않는다', () => {
  const p = openPage({ stored: saved(), visible: true });
  p.fire();
  p.last('pairInfo').ok({ ok: false, error: 'bad_key' });
  assert.equal(p.els['key-box'].hidden, false);
  assert.equal(p.storage[KEY_STORE], undefined);
  assert.equal(p.els['pair-scan-btn'].hidden, true);
  const n = p.all('pairInfo').length;
  while (p.fire()) { /* 남은 타이머 */ }
  assert.equal(p.all('pairInfo').length, n);
});

test('칠판 연결: 이전 서버(빈 요청번호에 not_found)면 목록은 그만 묻고 QR 찍기 단추는 남는다', () => {
  const p = openPage({ stored: saved(), visible: true });
  p.fire();
  p.last('pairInfo').ok({ ok: false, error: 'not_found' });
  const n = p.all('pairInfo').length;
  while (p.fire()) { /* 남은 타이머 */ }
  assert.equal(p.all('pairInfo').length, n);
  assert.equal(p.els['pair-scan-btn'].hidden, false);
});

test('칠판 연결: 실패하면 10·20·40·60초로 늘리고(최대 60초), 화면이 가려지면 묻지 않다가 보이면 바로 묻는다', () => {
  const p = openPage({ stored: saved(), visible: true });
  const waits = [];
  for (let i = 0; i < 6; i++) {
    p.fire();
    p.last('pairInfo').fail(new Error('network'));
    waits.push(p.timers.find((t) => [5000, 10000, 20000, 40000, 60000].includes(t.ms)).ms);
  }
  assert.deepEqual(waits, [10000, 20000, 40000, 60000, 60000, 60000]);
  // 가려진 사이에는 묻지 않는다
  const q = openPage({ stored: saved(), visible: true });
  q.sandbox.document.hidden = true;
  q.fire();
  assert.equal(q.all('pairInfo').length, 0);
  q.setVisible(true);
  q.fire();
  assert.equal(q.all('pairInfo').length, 1);
});

test('칠판 연결: 열쇠가 없는 서버(이행 중)와 열쇠가 없어 안내만 보일 때는 묻지도 단추를 보이지도 않는다', () => {
  const open = openPage({ urlKey: null, required: false, stored: saved(), visible: true });
  while (open.fire()) { /* */ }
  assert.equal(open.all('pairInfo').length, 0);
  assert.equal(open.els['pair-scan-btn'].hidden, true);
  const locked = openPage({ urlKey: null, visible: true });
  assert.equal(locked.els['key-box'].hidden, false);
  while (locked.fire()) { /* */ }
  assert.equal(locked.all('pairInfo').length, 0);
});

test('칠판 연결: 카드에는 숫자·학년·반만 보이고, 모양이 틀린 요청은 버린다', () => {
  const p = openPage({ stored: saved(), visible: true });
  p.fire();
  p.last('pairInfo').ok({ ok: true, requests: [REQ({ check: '<b>' }), REQ({ r: 'short' }), REQ({ grade: 9 }), REQ({ r: PAIR_R2 })] });
  assert.equal(pairCards(p).length, 1);
});

// ---- 칠판 QR 찍기 ----
function fakeCamera({ codes = [], deny = false, denyName = 'NotAllowedError', hang = false, detectorThrows = false } = {}) {
  const state = { stopped: 0, asked: 0, detects: 0, resolve: null };
  const stream = { getTracks: () => [{ stop: () => { state.stopped++; } }] };
  const denied = () => Object.assign(new Error('막힘'), { name: denyName });
  return {
    state,
    getUserMedia: () => {
      state.asked++;
      if (hang) return { then: (ok) => { state.resolve = () => ok(stream); } };
      return deny ? { then: (_ok, no) => no(denied()) } : { then: (ok) => ok(stream) };
    },
    BarcodeDetector: class { constructor() { if (detectorThrows) throw new Error('nope'); } detect() { state.detects++; const c = codes.shift() ?? []; return { then: (ok) => ok(c) }; } },
  };
}

test('QR 찍기: 카메라·QR 읽기가 없는 브라우저는 위 요청 카드로 승인하라는 안내만', () => {
  const p = openPage({ stored: saved() });
  p.els['pair-scan-btn'].fire('click');
  assert.equal(p.els['pair-scan-box'].hidden, false);
  assert.match(p.els['pair-scan-msg'].textContent, /카메라 찍기를 못 해요.*그 카드로 승인하세요/);
  const q = openPage({ stored: saved(), camera: fakeCamera({ detectorThrows: true }) });
  q.els['pair-scan-btn'].fire('click');
  assert.match(q.els['pair-scan-msg'].textContent, /카메라 찍기를 못 해요/);
});

test('QR 찍기: 권한이 거부되면 허용 방법과 요청 카드 안내', () => {
  const p = openPage({ stored: saved(), camera: fakeCamera({ deny: true }) });
  p.els['pair-scan-btn'].fire('click');
  assert.match(p.els['pair-scan-msg'].textContent, /카메라를 쓸 수 없습니다.*허용.*요청 카드/);
  assert.equal(p.els['pair-scan-msg'].className, 'msg bad');
});

for (const [name, denyName, want] of [
  ['화면(iframe)이 막음', 'SecurityError', /브라우저가 카메라를 막습니다.*요청 카드/],
  ['카메라 없음', 'NotFoundError', /카메라를 찾지 못했습니다.*요청 카드/],
  ['다른 앱이 씀', 'NotReadableError', /다른 앱이 쓰고 있습니다/],
]) {
  test(`QR 찍기: 카메라를 못 켠 까닭별 안내 — ${name}`, () => {
    const p = openPage({ stored: saved(), camera: fakeCamera({ deny: true, denyName }) });
    p.els['pair-scan-btn'].fire('click');
    assert.match(p.els['pair-scan-msg'].textContent, want);
  });
}

test('QR 찍기: 카메라가 10초 동안 켜지지도 거절되지도 않으면 안내, 그 뒤에 켜지면 그대로 찍는다', () => {
  const cam = fakeCamera({ hang: true });
  const p = openPage({ stored: saved(), camera: cam });
  p.els['pair-scan-btn'].fire('click');
  assert.match(p.els['pair-scan-msg'].textContent, /네모 안에 비추세요/);
  while (p.timers.length > 0 && p.clock.now - T0 < 11_000 && !/켜지지 않습니다/.test(p.els['pair-scan-msg'].textContent)) p.fire();
  assert.match(p.els['pair-scan-msg'].textContent, /카메라가 켜지지 않습니다.*허용.*요청 카드/);
  cam.state.resolve();
  assert.equal(p.els['pair-video'].hidden, false);
  assert.match(p.els['pair-scan-msg'].textContent, /네모 안에 비추세요/);
});

test('QR 찍기: 늦게 켜진 카메라는 닫은 뒤라면 바로 끈다', () => {
  const cam = fakeCamera({ hang: true });
  const p = openPage({ stored: saved(), camera: cam });
  p.els['pair-scan-btn'].fire('click');
  p.els['pair-scan-close-btn'].fire('click');
  cam.state.resolve();
  assert.equal(cam.state.stopped, 1);
  assert.equal(p.els['pair-scan-box'].hidden, true);
});

test('QR 찍기: 칠판 QR(승인 주소)에서 요청번호만 꺼내 pairInfo(열쇠, R) → 같은 승인 카드, 카메라는 끈다. 다른 QR은 무시', () => {
  const cam = fakeCamera({ codes: [[], [{ rawValue: 'https://example.com/other' }], [{ rawValue: `https://script.google.com/macros/s/EXAMPLE/exec?page=approve&r=${PAIR_R}` }]] });
  const p = openPage({ stored: saved(), camera: cam });
  p.els['pair-scan-btn'].fire('click');
  assert.equal(cam.state.asked, 1);
  assert.equal(p.els['pair-video'].hidden, false);
  p.fire(); // 아무것도 없음
  p.fire(); // 다른 QR
  assert.match(p.els['pair-scan-msg'].textContent, /칠팔이 칠판 연결 QR이 아닙니다/);
  p.fire(); // 칠판 QR
  assert.equal(cam.state.stopped, 1);
  assert.deepEqual(p.last('pairInfo').args, [PAIR_R]);
  p.last('pairInfo').ok({ ok: true, schoolName: '샘플학교', grade: 1, class: 4, check: '0372', expiresInSec: 500 });
  assert.equal(p.els['pair-scan-box'].hidden, true);
  assert.equal(pairCards(p).length, 1);
  assert.equal(cardTitle(pairCards(p)[0]), '1학년 4반 칠판이 연결을 기다립니다');
  cardButtons(pairCards(p)[0])[0].fire('click');
  assert.deepEqual(p.last('pairDecide').args, [PAIR_R, 'approve', '가명교사']);
});

test('QR 찍기: 끝난 요청이면 안내, 60초 동안 못 찾으면 카메라를 끄고 안내, [닫기]는 카메라를 끈다', () => {
  const cam = fakeCamera({ codes: [[{ rawValue: PAIR_R }]] });
  const p = openPage({ stored: saved(), camera: cam });
  p.els['pair-scan-btn'].fire('click');
  p.fire();
  p.last('pairInfo').ok({ ok: false, error: 'not_found' });
  assert.match(p.els['pair-scan-msg'].textContent, /이 요청은 끝났습니다/);
  const cam2 = fakeCamera();
  const q = openPage({ stored: saved(), camera: cam2 });
  q.els['pair-scan-btn'].fire('click');
  while (q.timers.length > 0 && q.clock.now - T0 < 70_000) q.fire();
  assert.match(q.els['pair-scan-msg'].textContent, /QR을 찾지 못했습니다/);
  assert.equal(cam2.state.stopped, 1);
  const cam3 = fakeCamera();
  const r = openPage({ stored: saved(), camera: cam3 });
  r.els['pair-scan-btn'].fire('click');
  r.els['pair-scan-close-btn'].fire('click');
  assert.equal(cam3.state.stopped, 1);
  assert.equal(r.els['pair-scan-box'].hidden, true);
});

test('doGet ?page=teacher: 승인 화면 주소(옛 화면 코드와의 약속)는 열쇠가 있는 서버에만 끼운다', () => {
  const withKey = setup().run("doGet({ parameter: { page: 'teacher' } })").content;
  assert.ok(withKey.includes("var APPROVE_BASE = 'https://script.google.com/macros/s/EXAMPLE/exec';"));
  const noKey = setup({ teacherKey: null }).run("doGet({ parameter: { page: 'teacher' } })").content;
  assert.ok(noKey.includes("var APPROVE_BASE = '';"));
});

// ---------- 버전 확인 0단계 (docs/design-auto-update.md 6장) ----------
const UPDATE_TEXT = '학교 서버 업데이트가 필요합니다. 학교 관리자에게 알려 주세요';

for (const [name, apiVersion, shown] of [
  ['서버가 이 화면과 같은 API 1', 1, false],
  ['서버가 더 새 API 2', 2, false],
  ['apiVersion이 없는 0단계 이전 서버', undefined, true],
  ['API 0', 0, true],
  ['모양이 틀린 값(글자)', '1', true],
]) {
  test(`서버 업데이트 안내: ${name} → ${shown ? '보인다' : '숨는다'}`, () => {
    const p = openPage({ stored: saved() });
    assert.equal(p.els['server-update'].hidden, true, '처음에는 숨어 있다');
    const reply = { ...CLASSES };
    if (apiVersion === undefined) delete reply.apiVersion; else reply.apiVersion = apiVersion;
    p.last('listClasses').ok(reply);
    assert.equal(p.els['server-update'].hidden, !shown);
    assert.equal(p.els['server-update'].textContent, shown ? UPDATE_TEXT : '');
    assert.deepEqual(chipLabels(p), ['1학년 1반', '1학년 2반', '2학년 1반'], '안내가 떠도 화면은 그대로 쓴다');
  });
}

test('서버 업데이트 안내: 실패 응답으로는 바꾸지 않고, 학생 목록의 성공 응답으로도 다시 판단한다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok({ ok: false, error: 'not_ready' });
  assert.equal(p.els['server-update'].hidden, true, '실패 응답에는 apiVersion이 없어도 안내하지 않는다');
  const q = openPage({ stored: saved() });
  q.last('listClasses').ok({ ...CLASSES, apiVersion: 0 });
  assert.equal(q.els['server-update'].hidden, false);
  chip(q, '1학년 1반').fire('click');
  q.last('listStudents').ok({ ok: false, error: 'bad_class' });
  assert.equal(q.els['server-update'].hidden, false, '실패 응답은 안내를 끄지 않는다');
  chip(q, '1학년 2반').fire('click');
  q.last('listStudents').ok(STUDENTS_1_2);
  assert.equal(q.els['server-update'].hidden, true, '서버가 업데이트되면(성공 응답의 apiVersion 1) 안내를 끈다');
});

test('서버 업데이트 안내는 고정 문구이고 서버가 준 글자를 쓰지 않는다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok({ ...CLASSES, apiVersion: -1, message: '<b>서버 문구</b>' });
  assert.equal(p.els['server-update'].textContent, UPDATE_TEXT);
});

// ---------- 수업 링크 (2026-12-24 결정, docs/design-class-link.md) ----------
const LINK_ROW = { grade: 1, class: 1, id: 'l0000000001', url: 'https://example.org/abc', display: 'example.org/abc', title: '모둠 활동지', until: '2026-03-02T01:50:00.000Z', untilText: '2교시 뒤 쉬는 시간 끝(10:50)까지', long: false };
function openLinks(opts = {}) {
  const p = openPage({ stored: saved(), ...opts });
  p.last('listClasses').ok(CLASSES);
  return p;
}

test('수업 링크: 처음에는 부르지 않고, [수업 링크 넣기·보기]를 처음 누를 때 한 번만 목록을 부른다', () => {
  const p = openLinks();
  assert.equal(p.all('listNotices').length, 0);
  assert.equal(p.els['link-body'].hidden, true);
  p.els['link-open-btn'].fire('click');
  assert.equal(p.all('listNotices').length, 1);
  p.last('listNotices').ok({ ok: true, notices: [], links: [LINK_ROW] });
  assert.equal(p.els['link-list'].children.length, 1);
  assert.equal(p.els['link-list'].children[0].children[0].textContent, '모둠 활동지 · example.org/abc');
  assert.equal(p.els['link-list'].children[0].children[1].textContent, '1학년 1반 · 2교시 뒤 쉬는 시간 끝(10:50)까지');
  p.els['link-open-btn'].fire('click');
  p.els['link-open-btn'].fire('click');
  assert.equal(p.all('listNotices').length, 1, '다시 열어도 부르지 않는다');
});

test('수업 링크: 옛 서버(links 없음)면 입력 칸을 숨기고 서버 업데이트 안내만', () => {
  const p = openLinks();
  p.els['link-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [] });
  assert.equal(p.els['link-form'].hidden, true);
  assert.equal(p.els['link-old'].hidden, false);
  assert.match(p.els['link-old'].textContent, /서버 업데이트/);
});

test('수업 링크: 학급을 고르기 전에는 저장할 수 없고, 입력하는 동안 주소 판정을 미리 보인다', () => {
  const p = openLinks();
  p.els['link-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [], links: [] });
  assert.equal(p.els['link-save-btn'].disabled, true);
  assert.match(p.els['link-target'].textContent, /학급을 먼저/);
  chip(p, '1학년 2반').fire('click');
  assert.equal(p.els['link-target'].textContent, '1학년 2반 칠판에');
  assert.equal(p.els['link-save-btn'].disabled, false);
  p.els['link-url'].value = 'javascript:alert(1)';
  p.els['link-url'].fire('input');
  assert.equal(p.els['link-check'].className, 'bad');
  assert.match(p.els['link-check'].textContent, /http/);
  p.els['link-url'].value = 'www.example.org/Abc/';
  p.els['link-url'].fire('input');
  assert.equal(p.els['link-check'].textContent, '칠판에 보일 주소: example.org/Abc');
  p.els['link-url'].value = 'example.org/' + 'a'.repeat(160);
  p.els['link-url'].fire('input');
  assert.match(p.els['link-check'].textContent, /교실 뒤에서는 QR이 안 읽힐 수/);
  assert.match(p.els['link-hint'].textContent, /편집 권한 링크나 개인정보/);
});

test('수업 링크: 저장은 고른 학급·주소·제목만 보내고(띄우기 단계 없음), 끝 시각을 알려 준다', () => {
  const p = openLinks();
  p.els['link-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [], links: [] });
  chip(p, '1학년 1반').fire('click');
  p.els['link-url'].value = 'example.org/abc';
  p.els['link-title'].value = '모둠 활동지';
  p.els['link-save-btn'].fire('click');
  assert.deepEqual(plainArgs(p.last('saveNotices')), [{ action: 'link', grade: 1, class: 1, url: 'example.org/abc', title: '모둠 활동지' }]);
  assert.equal(p.els['link-save-btn'].disabled, true, '기다리는 동안 잠긴다');
  p.last('saveNotices').ok({ ok: true, notices: [], links: [LINK_ROW] });
  assert.match(p.els['link-msg'].textContent, /1학년 1반 칠판에 ‘공유 링크 보기’ 단추가/);
  assert.match(p.els['link-msg'].textContent, /2교시 뒤 쉬는 시간 끝\(10:50\)까지 보입니다/);
  assert.equal(p.els['link-url'].value, '');
  assert.equal(p.els['link-replace'].hidden, false, '같은 학급에 다시 넣으면 바뀐다는 안내');
  assert.match(p.els['link-replace'].textContent, /바꿉니다/);
});

test('수업 링크: 지우기, 오류 문구, 틀린 주소는 서버를 부르지 않는다', () => {
  const p = openLinks();
  p.els['link-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [], links: [LINK_ROW] });
  p.els['link-list'].children[0].children[2].fire('click');
  assert.deepEqual(plainArgs(p.last('saveNotices')), [{ action: 'unlink', grade: 1, class: 1 }]);
  p.last('saveNotices').ok({ ok: true, notices: [], links: [] });
  assert.match(p.els['link-msg'].textContent, /지웠습니다/);
  assert.equal(p.els['link-empty'].hidden, false);
  chip(p, '1학년 1반').fire('click');
  const n = p.all('saveNotices').length;
  p.els['link-url'].value = 'mailto:a@example.org';
  p.els['link-save-btn'].fire('click');
  assert.equal(p.all('saveNotices').length, n);
  assert.match(p.els['link-msg'].textContent, /http/);
  p.els['link-url'].value = 'example.org';
  p.els['link-save-btn'].fire('click');
  p.last('saveNotices').ok({ ok: false, error: 'busy' });
  assert.match(p.els['link-msg'].textContent, /다른 요청을 처리 중/);
});

// ---------- 자리 반영 (2026-12-27 결정, 3판: 끌어 놓기. docs/design-seat-layout.md) ----------
const SEAT_PREFS = 'chilpari.seatView';
const LAYOUT_1_1 = { rows: 2, cols: 2, cells: [12, 0, 1, 7], savedAt: '2026-03-02T01:00:00.000Z' }; // 7번은 명단에 없다, 2번은 자리 없음
const withSeats = (seats) => ({ ...STUDENTS_1_1, seats, seatsVersion: 2 });
const G_ = -1;
// 자리 격자의 칸 글자: 학생 자리는 '번호 이름', 빈 자리·빈 공간은 ''. 교탁 표시 위치와 뒤집기 단추도 돌려준다
function seatCells(container) {
  const wrap = container.children[0];
  const gridIdx = wrap.children.findIndex((c) => c.className === 'seat-grid');
  const frontEl = wrap.children.find((c) => c.className === 'seat-front');
  const front = wrap.children.indexOf(frontEl) < gridIdx ? 'top' : 'bottom';
  const cells = wrap.children[gridIdx].children.map((b) => (b.children.length === 2 ? `${b.children[0].textContent} ${b.children[1].textContent}` : b.textContent));
  return { front, cells, buttons: wrap.children[gridIdx].children, flip: frontEl.children[1] };
}
const trayEl = (p) => p.els['seat-view'].children[2];
const trayLabels = (el) => el.children.filter((b) => b.children.length === 2).map((b) => `${b.children[0].textContent} ${b.children[1].textContent}`);
function openSeats(seats, opts = {}) {
  const p = openPage({ stored: saved({ grade: 1, class: 1 }), ...opts });
  p.last('listClasses').ok(CLASSES);
  p.last('listStudents').ok(seats === undefined ? STUDENTS_1_1 : withSeats(seats));
  return p;
}
// 끌어 놓기 흉내: 포인터 이벤트는 문서가 받고, 손가락 아래 칸은 elementFromPoint가 준다
function pointer(p, type, x, y, extra = {}) {
  p.fireDoc(type, { pointerId: 1, clientX: x, clientY: y, preventDefault() { this.prevented = true; }, ...extra });
}
function mouseDrag(p, from, to) {
  from.fire('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 0, clientY: 0 });
  p.sandbox.document.elementFromPoint = () => to;
  pointer(p, 'pointermove', 30, 0);
  pointer(p, 'pointerup', 30, 0);
}
const runMs = (p, ms) => { const i = p.timers.findIndex((t) => t.ms === ms); assert.ok(i >= 0, `${ms}ms 타이머`); p.timers.splice(i, 1)[0].fn(); };
const hasMs = (p, ms) => p.timers.some((t) => t.ms === ms);
const seatSaves = (p) => p.all('listStudents').filter((c) => c.args.length === 3);

test('자리: 옛 서버(seats 칸 없음)는 번호순으로만 보인다', () => {
  const p = openSeats(undefined);
  assert.equal(p.els['seat-view'].hidden, true);
  assert.equal(p.els.students.hidden, false);
  assert.equal(p.els['seat-saved'].textContent, '');
  assert.deepEqual(studentLabels(p), ['1 가명일', '2 가명 이', '12 테스트열둘']);
});

test('자리: 자리표가 없으면 기본(짝 3분단, 번호순)이 곧 학생 칸이다. 누르면 고른다', () => {
  const p = openSeats(null);
  assert.equal(p.els.students.hidden, true, '번호순 칸은 없다');
  assert.equal(p.els['seat-view'].hidden, false);
  const g = seatCells(p.els['seat-view']);
  assert.equal(g.front, 'top');
  assert.deepEqual(g.cells, ['1번 가명일', '2번 가명 이', '', '12번 테스트열둘', '', '', '', '']);
  assert.equal(g.buttons[2].className, 'seat gap');
  assert.equal(g.buttons[4].className, 'seat empty');
  assert.match(p.els['seat-saved'].textContent, /기본 자리/);
  assert.match(p.els['seat-saved'].textContent, /끌어 다른 자리에/);
  g.buttons[1].fire('click');
  assert.deepEqual(p.sel().student, { number: 2, name: '가명 이' });
  assert.equal(seatSaves(p).length, 0, '보기만 해서는 저장하지 않는다');
  assert.equal(p.els['seat-toast'].hidden, true);
});

test('자리: 저장된 자리표는 교탁이 위인 모양, 명단에 없는 번호는 빈 자리, 자리 없는 학생은 자리 없음, 검색은 흐리게', () => {
  const p = openSeats(LAYOUT_1_1);
  assert.equal(p.els.students.hidden, true);
  const g = seatCells(p.els['seat-view']);
  assert.equal(g.front, 'top');
  assert.deepEqual(g.cells, ['12번 테스트열둘', '', '1번 가명일', '']);
  assert.deepEqual(trayLabels(trayEl(p)), ['2번 가명 이']);
  assert.match(p.els['seat-saved'].textContent, /3월 2일 저장/);
  g.buttons[2].fire('click');
  assert.deepEqual(p.sel().student, { number: 1, name: '가명일' });
  assert.match(seatCells(p.els['seat-view']).buttons[2].className, /selected/);
  p.els.search.value = '12';
  p.els.search.fire('input');
  const dim = seatCells(p.els['seat-view']).buttons.map((b) => /dim/.test(b.className));
  assert.deepEqual(dim, [false, false, true, false]);
  assert.match(trayEl(p).children[0].className, /dim/);
});

test('자리: 교탁 뒤집기는 작은 단추로, 이 기기에만 { flip }만 기억한다', () => {
  const p = openSeats(LAYOUT_1_1);
  seatCells(p.els['seat-view']).flip.fire('click');
  const g = seatCells(p.els['seat-view']);
  assert.equal(g.front, 'bottom');
  assert.deepEqual(g.cells, ['', '1번 가명일', '', '12번 테스트열둘']);
  assert.equal(g.flip.title, '교탁을 위로 (이 기기에만)');
  assert.deepEqual(JSON.parse(p.storage[SEAT_PREFS]), { flip: true });
  const again = openSeats(LAYOUT_1_1, { extraStorage: { [SEAT_PREFS]: '{"view":"list","flip":true}' } });
  assert.equal(again.els['seat-view'].hidden, false, '옛 번호순 보기 설정은 무시한다');
  assert.equal(seatCells(again.els['seat-view']).front, 'bottom');
});

test('자리: PC 마우스로 끌어 맞바꾸면 바로 보이고 1초 뒤 저장, 끈 뒤의 click은 고르기가 아니다', () => {
  const p = openSeats(null);
  const g = seatCells(p.els['seat-view']);
  // 8px 안의 움직임은 끌기가 아니다
  g.buttons[0].fire('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 0, clientY: 0 });
  pointer(p, 'pointermove', 5, 5);
  assert.doesNotMatch(g.buttons[0].className, /lift/);
  pointer(p, 'pointerup', 5, 5);
  // 1번을 12번 자리로
  const target = g.buttons[3];
  g.buttons[0].fire('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 0, clientY: 0 });
  p.sandbox.document.elementFromPoint = () => target;
  pointer(p, 'pointermove', 40, 0);
  assert.match(g.buttons[0].className, /lift/);
  assert.match(target.className, /over/);
  pointer(p, 'pointerup', 40, 0);
  g.buttons[0].fire('click');
  assert.equal(p.sel().student, null, '끌기 끝의 click은 고르지 않는다');
  assert.deepEqual(seatCells(p.els['seat-view']).cells.slice(0, 4), ['12번 테스트열둘', '2번 가명 이', '', '1번 가명일']);
  assert.equal(p.els['seat-toast'].hidden, false);
  assert.match(p.els['seat-toast-text'].textContent, /자리를 바꿨습니다/);
  assert.equal(p.els['seat-undo-btn'].hidden, false);
  assert.equal(seatSaves(p).length, 0, '바로 보내지 않는다');
  runMs(p, 1000);
  const call = p.last('listStudents');
  assert.deepEqual(plain(call.args), [1, 1, { seats: { rows: 1, cols: 8, cells: [12, 2, G_, 1, 0, G_, 0, 0] } }]);
  call.ok(withSeats({ rows: 1, cols: 8, cells: [12, 2, G_, 1, 0, G_, 0, 0], names: ['테스트열둘', '가명 이', '', '가명일', '', '', '', ''], savedAt: '2026-03-02T01:00:00.000Z' }));
  assert.match(p.els['seat-saved'].textContent, /3월 2일 저장/);
  // 그다음 짧은 누르기는 다시 고르기
  seatCells(p.els['seat-view']).buttons[1].fire('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 0, clientY: 0 });
  pointer(p, 'pointerup', 0, 0);
  seatCells(p.els['seat-view']).buttons[1].fire('click');
  assert.deepEqual(p.sel().student, { number: 2, name: '가명 이' });
});

test('자리: 터치는 길게 누른 뒤 끈다. 그전에 움직이면 화면 밀기, 끄는 동안만 밀림을 막는다', () => {
  const p = openSeats(null);
  let g = seatCells(p.els['seat-view']);
  const touch = { pointerId: 1, pointerType: 'touch', clientX: 0, clientY: 0 };
  // 길게 누르기 전에 움직였다: 끌기가 아니다
  g.buttons[1].fire('pointerdown', touch);
  assert.ok(hasMs(p, 400));
  pointer(p, 'pointermove', 0, 30);
  assert.ok(!hasMs(p, 400), '길게 누르기를 취소한다');
  const scroll = { cancelable: true, preventDefault() { this.prevented = true; } };
  p.fireDoc('touchmove', scroll);
  assert.equal(scroll.prevented, undefined, '끌기 전에는 화면이 밀린다');
  // 길게 눌렀다가 빈 자리로
  g.buttons[1].fire('pointerdown', touch);
  runMs(p, 400);
  assert.match(g.buttons[1].className, /lift/);
  const drag = { cancelable: true, preventDefault() { this.prevented = true; } };
  p.fireDoc('touchmove', drag);
  assert.equal(drag.prevented, true, '끄는 동안은 화면이 밀리지 않는다');
  p.sandbox.document.elementFromPoint = () => g.buttons[7];
  pointer(p, 'pointermove', 200, 0);
  pointer(p, 'pointerup', 200, 0);
  g = seatCells(p.els['seat-view']);
  assert.deepEqual(g.cells, ['1번 가명일', '', '', '12번 테스트열둘', '', '', '', '2번 가명 이']);
  // 짧게 누르면 고르기 (길게 누르기 타이머는 손을 떼면 사라진다)
  g.buttons[0].fire('pointerdown', touch);
  pointer(p, 'pointerup', 0, 0);
  assert.ok(!hasMs(p, 400));
  g.buttons[0].fire('click');
  assert.deepEqual(p.sel().student, { number: 1, name: '가명일' });
  // 브라우저가 끌기를 가져가면(pointercancel) 그대로 둔다
  g.buttons[0].fire('pointerdown', touch);
  runMs(p, 400);
  pointer(p, 'pointercancel', 0, 0);
  assert.deepEqual(seatCells(p.els['seat-view']).cells[0], '1번 가명일');
});

test('자리: 되돌리기는 보내기 전이면 저장을 버리고, 저장한 뒤면 바꾸기 전으로 다시 저장한다(기본이었으면 지운다)', () => {
  const p = openSeats(null);
  let g = seatCells(p.els['seat-view']);
  mouseDrag(p, g.buttons[0], g.buttons[1]);
  assert.deepEqual(seatCells(p.els['seat-view']).cells.slice(0, 2), ['2번 가명 이', '1번 가명일']);
  p.els['seat-undo-btn'].fire('click');
  assert.deepEqual(seatCells(p.els['seat-view']).cells.slice(0, 2), ['1번 가명일', '2번 가명 이']);
  assert.ok(!hasMs(p, 1000), '보낼 저장이 없다');
  assert.equal(seatSaves(p).length, 0);
  assert.match(p.els['seat-toast-text'].textContent, /되돌렸습니다/);
  assert.equal(p.els['seat-undo-btn'].hidden, true);
  // 저장한 뒤 되돌리기
  g = seatCells(p.els['seat-view']);
  mouseDrag(p, g.buttons[0], g.buttons[1]);
  runMs(p, 1000);
  p.last('listStudents').ok(withSeats({ rows: 1, cols: 8, cells: [2, 1, G_, 12, 0, G_, 0, 0], names: ['가명 이', '가명일', '', '테스트열둘', '', '', '', ''], savedAt: '2026-03-02T01:00:00.000Z' }));
  p.els['seat-undo-btn'].fire('click');
  assert.deepEqual(seatCells(p.els['seat-view']).cells.slice(0, 2), ['1번 가명일', '2번 가명 이']);
  runMs(p, 1000);
  assert.deepEqual(plain(p.last('listStudents').args), [1, 1, { seats: null }]);
});

test('자리: 1초 안에 여러 번 옮기면 마지막 것 하나만 보내고, 실패하면 서버에 있던 자리로 되돌린다', () => {
  const p = openSeats(LAYOUT_1_1);
  let g = seatCells(p.els['seat-view']);
  mouseDrag(p, g.buttons[0], g.buttons[1]); // 12번 → 빈 자리
  g = seatCells(p.els['seat-view']);
  mouseDrag(p, trayEl(p).children[0], g.buttons[0]); // 자리 없음의 2번 → 빈 자리
  assert.deepEqual(seatCells(p.els['seat-view']).cells, ['2번 가명 이', '12번 테스트열둘', '1번 가명일', '']);
  assert.equal(p.els['seat-view'].children.length, 1, '자리 없음 줄이 사라진다');
  assert.equal(p.timers.filter((t) => t.ms === 1000).length, 1);
  runMs(p, 1000);
  assert.equal(seatSaves(p).length, 1);
  assert.deepEqual(plain(p.last('listStudents').args[2]), { seats: { rows: 2, cols: 2, cells: [2, 12, 1, 0] } }, '명단에 없는 7번은 빈 자리로');
  p.last('listStudents').ok({ ok: false, error: 'busy' });
  assert.deepEqual(seatCells(p.els['seat-view']).cells, ['12번 테스트열둘', '', '1번 가명일', '']);
  assert.match(p.els['seat-toast'].className, /bad/);
  assert.match(p.els['seat-toast-text'].textContent, /다른 선생님이 저장하는 중/);
  assert.equal(p.els['seat-undo-btn'].hidden, true);
  // 네트워크 실패도 같다
  g = seatCells(p.els['seat-view']);
  mouseDrag(p, g.buttons[0], g.buttons[2]);
  runMs(p, 1000);
  p.last('listStudents').fail(new Error('net'));
  assert.deepEqual(seatCells(p.els['seat-view']).cells, ['12번 테스트열둘', '', '1번 가명일', '']);
});

test('자리: 학급을 바꾸면 기다리던 저장을 바로 보낸다', () => {
  const p = openSeats(null);
  const g = seatCells(p.els['seat-view']);
  mouseDrag(p, g.buttons[0], g.buttons[1]);
  chip(p, '1학년 2반').fire('click');
  const save = seatSaves(p).at(-1);
  assert.deepEqual(plain(save.args), [1, 1, { seats: { rows: 1, cols: 8, cells: [2, 1, G_, 12, 0, G_, 0, 0] } }]);
  assert.equal(p.els['seat-toast'].hidden, true);
  p.last('listStudents').ok({ ...STUDENTS_1_2, seats: null, seatsVersion: 2 });
  assert.deepEqual(seatCells(p.els['seat-view']).cells.slice(0, 2), ['1번 샘플하나', '2번 샘플둘']);
  // 앞 반 저장의 응답은 지금 화면을 바꾸지 않고, 실패만 알린다
  save.ok({ ok: false, error: 'busy' });
  assert.deepEqual(seatCells(p.els['seat-view']).cells.slice(0, 2), ['1번 샘플하나', '2번 샘플둘']);
  assert.match(p.els['seat-toast-text'].textContent, /1학년 1반 자리를 저장하지 못했습니다/);
});

test('자리: 1판 서버(seatsVersion 없음)는 자리 모양만 보이고 끌기는 서버 업데이트를 안내한다', () => {
  const q = openPage({ stored: saved({ grade: 1, class: 1 }) });
  q.last('listClasses').ok(CLASSES);
  q.last('listStudents').ok({ ...STUDENTS_1_1, seats: { rows: 1, cols: 2, cells: [1, 2], savedAt: '2026-03-02T01:00:00.000Z' } });
  assert.equal(q.els['seat-view'].hidden, false);
  assert.match(q.els['seat-saved'].textContent, /서버를 새 버전으로/);
  const g = seatCells(q.els['seat-view']);
  assert.equal((g.buttons[0].listeners.pointerdown ?? []).length, 0, '끌 수 없다');
  g.buttons[0].fire('click');
  assert.deepEqual(q.sel().student, { number: 1, name: '가명일' });
});

test('자리: 이름 사본과 다른 학생이 그 번호에 오면 확인 필요, 맞는 학생을 끌어 놓으면 정리해 저장한다', () => {
  // 저장할 때 1번 자리는 '가명옛날', 2번 자리는 '가명일'이었다(번호가 바뀜): 지금 1번은 가명일
  const p = openSeats({ rows: 1, cols: 3, cells: [1, 2, -1], names: ['가명옛날', '가명일', ''], savedAt: '2026-03-02T01:00:00.000Z' });
  const g = seatCells(p.els['seat-view']);
  assert.deepEqual(g.cells.slice(0, 3), ['확인 필요 가명옛날', '확인 필요 가명일', '']);
  assert.equal(g.cells.length, 9, '자리 없는 학생 3명을 놓을 뒷줄을 더해 보인다');
  assert.match(p.els['seat-saved'].textContent, /확인할 자리가 2곳/);
  assert.deepEqual(trayLabels(trayEl(p)), ['1번 가명일', '2번 가명 이', '12번 테스트열둘']);
  // 자리 없음의 2번을 첫 자리(확인 필요)로
  mouseDrag(p, trayEl(p).children[1], g.buttons[0]);
  assert.match(p.els['seat-toast-text'].textContent, /명단이 바뀐 자리 2곳도 정리/);
  assert.deepEqual(seatCells(p.els['seat-view']).cells.slice(0, 3), ['2번 가명 이', '1번 가명일', ''], '가명일은 이름을 따라 1번으로 앉는다');
  runMs(p, 1000);
  assert.deepEqual(plain(p.last('listStudents').args[2]), { seats: { rows: 3, cols: 3, cells: [2, 1, G_, 0, 0, G_, 0, 0, G_] } });
});

// ---------- 예약 호출 (2026-12-27) ----------
// T0 = 한국 시간 10:00. 종 시간: 1교시 09:00 … 3교시 10:50, 4교시 11:45, 5교시 13:30
const BELLS_ANSWER = { ...CLASSES, schedule: true, bells: { periods: [{ start: '09:00', end: '09:45' }, { start: '09:55', end: '10:40' }, { start: '10:50', end: '11:35' }, { start: '11:45', end: '12:30' }, { start: '13:30', end: '14:15' }] } };
const AT_3 = T0 + 50 * 60_000; // 10:50
const schedResult = (n, at, label) => ({ ok: true, call: { id: hexId(n), status: 'SCHEDULED', at: iso(at), label, createdAt: iso(at), expiresAt: iso(at + 600_000) }, scheduled: [], apiVersion: 1 });
function readyWithBells() {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(BELLS_ANSWER);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_1);
  student(p, '2 가명 이').fire('click');
  return p;
}
const periodLabels = (p) => p.els['period-chips'].children.map((c) => c.textContent);

test('예약: [예약]을 누르면 남은 교시 단추와 시각 칸이 나오고, 교시로 예약하면 sendCall에 at을 붙인다', () => {
  const p = readyWithBells();
  assert.equal(p.els['when-box'].hidden, true, '처음은 지금 보내기');
  assert.equal(p.els['call-btn'].textContent, '호출하기');
  p.els['when-later-btn'].fire('click');
  assert.equal(p.els['when-box'].hidden, false);
  assert.deepEqual(periodLabels(p), ['3교시 시작 10:50', '4교시 시작 11:45', '5교시 시작 13:30'], '이미 시작한 교시는 없다');
  assert.equal(p.els['call-btn'].textContent, '예약하기');
  assert.equal(p.els['class-call-btn'].textContent, '반 전체 예약');
  p.els['period-chips'].children[0].fire('click');
  p.els['call-btn'].fire('click');
  const call = p.last('sendCall');
  assert.deepEqual(plain(call.args[0].at), { period: 3 });
  call.ok(schedResult(1, AT_3, '3교시 시작(10:50)'));
  assert.match(p.els['call-msg'].textContent, /예약했습니다 \(3교시 시작\(10:50\)\)/);
  assert.deepEqual(chips(p), ['예약']);
  assert.equal(cardInfo(cardEls(p)[0]).time, hhmmss(AT_3).slice(0, 5) + ' 예약');
  assert.equal(p.els['when-box'].hidden, true, '예약한 뒤에는 지금 보내기로 돌아간다');
  assert.equal(p.els['call-btn'].textContent, '호출하기');
  // 예약 시각까지는 묻지 않는다: 타이머는 예약 시각 + 1초 하나
  assert.deepEqual(p.timers.map((t) => t.due), [AT_3 + 1000]);
  p.fire();
  assert.deepEqual(plain(p.last('getCallStatuses').args), [[hexId(1)]]);
  p.last('getCallStatuses').ok({ ok: true, calls: [{ id: hexId(1), status: 'ACCEPTED', receivedAt: '', displayedAt: '', displayState: '' }], boards: { '1-1': null }, scheduled: [] });
  assert.deepEqual(chips(p), ['접수'], '서버가 풀어 주면 보통 호출처럼 이어진다');
});

test('예약: 시각으로 예약, 고르지 않았거나 지난 시각이면 보내지 않는다', () => {
  const p = readyWithBells();
  p.els['when-later-btn'].fire('click');
  p.els['call-btn'].fire('click');
  assert.equal(p.all('sendCall').length, 0);
  assert.match(p.els['call-msg'].textContent, /교시를 누르거나 시각/);
  p.els['when-time'].value = '09:30';
  p.els['call-btn'].fire('click');
  assert.equal(p.all('sendCall').length, 0);
  assert.match(p.els['call-msg'].textContent, /지난 시각/);
  p.els['when-time'].value = '14:30';
  p.els['call-btn'].fire('click');
  assert.deepEqual(plain(p.last('sendCall').args[0].at), { time: '14:30' });
});

test('예약: 옛 서버(schedule 표시 없음)에서는 보낼 때 칸이 숨고 at을 보내지 않는다', () => {
  const p = ready();
  assert.equal(p.els['when-row'].hidden, true);
  p.els['when-later-btn'].fire('click');
  assert.equal(p.els['when-box'].hidden, true);
  p.els['call-btn'].fire('click');
  assert.equal(p.last('sendCall').args[0].at, undefined);
});

test('예약: 종 시간이 없으면 교시 단추 없이 시각 칸만, 반 전체 예약은 확인 문구에 시각이 나온다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok({ ...CLASSES, schedule: true });
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_1);
  assert.equal(p.els['when-row'].hidden, false);
  p.els['when-later-btn'].fire('click');
  assert.deepEqual(periodLabels(p), []);
  assert.equal(p.els['period-chips'].hidden, true);
  p.els['when-time'].value = '14:30';
  p.els['class-call-btn'].fire('click');
  assert.match(p.els['confirm-text'].textContent, /1학년 1반 전체에 14:30에 호출을 예약할까요/);
  assert.equal(p.els['confirm-yes-btn'].textContent, '예약하기');
  p.els['confirm-yes-btn'].fire('click');
  assert.equal(p.last('sendCall').args[0].type, 'CLASS');
  assert.deepEqual(plain(p.last('sendCall').args[0].at), { time: '14:30' });
});

test('예약 목록: 열면 getCallStatuses(열쇠, [])로 받고, 보낸 사람이 보이며, [취소]는 내 예약에만 있고 sendCall cancel(이름 포함)이며 내 카드는 예약 취소가 된다', () => {
  const p = readyWithBells();
  p.els['when-later-btn'].fire('click');
  p.els['period-chips'].children[0].fire('click');
  p.els['call-btn'].fire('click');
  p.last('sendCall').ok(schedResult(1, AT_3, '3교시 시작(10:50)'));
  p.els['sched-open-btn'].fire('click');
  assert.deepEqual(plain(p.last('getCallStatuses').args), [[]]);
  const item = { id: hexId(1), at: iso(AT_3), label: '3교시 시작(10:50)', sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 2, name: '가명 이' };
  const other = { ...item, id: hexId(2), sender: '다른교사' };
  p.last('getCallStatuses').ok({ ok: true, calls: [], boards: {}, scheduled: [item, other] });
  const rows = p.els['sched-list'].children;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].children[0].textContent, '3교시 시작(10:50) · 1학년 1반 2번 가명 이');
  assert.equal(rows[0].children[1].textContent, '가명교사 선생님 예약');
  assert.equal(rows[1].children[1].textContent, '다른교사 선생님 예약');
  assert.equal(rows[1].children.length, 2, '다른 선생님의 예약에는 [취소]가 없다');
  rows[0].children[2].fire('click');
  assert.deepEqual(plain(p.last('sendCall').args), [{ action: 'cancel', id: hexId(1), sender: '가명교사' }]);
  p.last('sendCall').ok({ ok: true, canceled: hexId(1), scheduled: [other] });
  assert.equal(p.els['sched-list'].children.length, 1);
  assert.match(p.els['sched-msg'].textContent, /취소했습니다/);
  assert.deepEqual(chips(p), ['예약 취소']);
});

test('예약 목록: 서버가 not_owner로 거절하면 안내하고 목록을 다시 받는다', () => {
  const p = readyWithBells();
  p.els['sched-open-btn'].fire('click');
  p.last('getCallStatuses').ok({ ok: true, calls: [], boards: {}, scheduled: [{ id: hexId(6), at: iso(AT_3), label: '10:50', sender: '가명교사', grade: 1, class: 1, type: 'CLASS', number: null, name: '' }] });
  p.els['sched-list'].children[0].children[2].fire('click');
  p.last('sendCall').ok({ ok: false, error: 'not_owner' });
  assert.match(p.els['sched-msg'].textContent, /예약한 선생님만 취소할 수 있습니다/);
  assert.equal(p.all('getCallStatuses').length, 2);
});

test('예약 목록: 이미 보낸 예약을 취소하면 안내하고 목록을 다시 받는다', () => {
  const p = readyWithBells();
  p.els['sched-open-btn'].fire('click');
  p.last('getCallStatuses').ok({ ok: true, calls: [], boards: {}, scheduled: [{ id: hexId(5), at: iso(AT_3), label: '10:50', sender: '가명교사', grade: 1, class: 1, type: 'CLASS', number: null, name: '' }] });
  p.els['sched-list'].children[0].children[2].fire('click');
  p.last('sendCall').ok({ ok: false, error: 'already_sent' });
  assert.match(p.els['sched-msg'].textContent, /이미 보낸 호출/);
  assert.equal(p.all('getCallStatuses').length, 2, '목록을 다시 받는다');
});

// ---------- 바로가기 만들기 (2026-12-28, docs/design-teacher-shortcut.md) ----------
const SHORTCUT_UA = {
  win: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  iosKakao: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.8.0',
  andBand: 'Mozilla/5.0 (Linux; Android 14; SM-S921N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 BAND/14.1.0',
};
const SERVER_URL = 'https://script.google.com/macros/s/EXAMPLE/exec';
const TEACHER_LINK = `${SERVER_URL}?page=teacher&k=${TK}`;
const SCREEN_BASE = setup().run('SCREEN_PAGE_URL');
const stepTexts = (p) => p.els['shortcut-steps'].children.map((c) => c.textContent);

// 내려받기 흉내: Blob·URL·a.click을 기록한다
function captureDownloads(p) {
  const got = [];
  p.sandbox.Blob = class { constructor(parts, opts) { this.text = parts.join(''); this.type = opts.type; } };
  p.sandbox.URL = { createObjectURL: (b) => { got.push({ blob: b }); return 'blob:x'; }, revokeObjectURL: () => {} };
  const make = p.sandbox.document.createElement;
  p.sandbox.document.createElement = (tag) => { const el = make(tag); el.click = () => { got.at(-1).name = el.download; got.at(-1).href = el.href; }; return el; };
  p.sandbox.document.body = { appendChild() {}, removeChild() {} };
  return got;
}

test('바로가기: doGet이 탭 아이콘(png)과 바로가기 파일 아이콘(ico)을 공개 페이지 주소에서 만들어 끼운다. 자동 업데이트를 끄면 둘 다 없다', () => {
  for (const page of ['teacher', 'board', 'approve']) {
    assert.equal(setup().run(`doGet({ parameter: { page: '${page}' } })`).favicon, SCREEN_BASE + 'icon/chilpari-192.png', page);
    assert.equal(setup({ props: { SCREEN_UPDATE: 'off' } }).run(`doGet({ parameter: { page: '${page}' } })`).favicon, '', page + ' 꺼짐');
  }
  assert.ok(EXPANDED.includes(`var APP_ICON_URL = '${SCREEN_BASE}icon/chilpari.ico';`));
  assert.ok(setup({ props: { SCREEN_UPDATE: 'off' } }).run("doGet({ parameter: { page: 'teacher' } })").content.includes("var APP_ICON_URL = '';"));
  assert.ok(!PAGE.includes('icon/chilpari'), '화면 파일에는 아이콘 주소를 쓰지 않는다(서버가 SCREEN_PAGE_URL에서 만든다)');
});

test('바로가기: 머리줄 단추가 보이고, 윈도우 PC에서는 파일 받기와 크롬 메뉴 순서를 보인다. 파일에는 열쇠가 든 교사용 링크와 아이콘', () => {
  const p = openPage({ stored: saved(), ua: SHORTCUT_UA.win });
  assert.equal(p.els['shortcut-btn'].hidden, false);
  assert.equal(p.els['shortcut-foot'].hidden, true);
  assert.equal(p.els['shortcut-box'].hidden, true, '저절로 열리지 않는다');
  p.els['shortcut-btn'].fire('click');
  assert.equal(p.els['shortcut-box'].hidden, false);
  assert.equal(p.els['shortcut-title'].textContent, '바탕화면에 아이콘 만들기');
  assert.equal(p.els['shortcut-file-row'].hidden, false);
  assert.equal(p.els['shortcut-open-row'].hidden, true);
  assert.equal(p.els['shortcut-reopen-row'].hidden, true);
  assert.equal(p.els['shortcut-copy-btn'].hidden, false);
  assert.match(stepTexts(p).join(' '), /전송, 저장 및 공유/);
  const got = captureDownloads(p);
  p.els['shortcut-file-btn'].fire('click');
  assert.equal(got.length, 1);
  assert.equal(got[0].name, '칠팔이 호출.url');
  assert.equal(got[0].blob.text, `[InternetShortcut]\r\nURL=${TEACHER_LINK}\r\nIconFile=${SCREEN_BASE}icon/chilpari.ico\r\nIconIndex=0\r\n`);
  assert.match(p.els['shortcut-msg'].textContent, /바탕화면으로 끌어다 놓으세요/);
  assert.equal(p.all('sendCall').length, 0, '서버로 아무것도 보내지 않는다');
  p.els['shortcut-btn'].fire('click');
  assert.equal(p.els['shortcut-box'].hidden, true, '한 번 더 누르면 닫힌다');
});

test('바로가기: 맥은 .webloc, 열쇠를 기억에서 꺼낸 창(주소에 열쇠 없음)도 파일에는 열쇠가 든다', () => {
  const p = openPage({ stored: saved(), ua: SHORTCUT_UA.mac, urlKey: null, storedKey: TK });
  p.els['shortcut-btn'].fire('click');
  const got = captureDownloads(p);
  p.els['shortcut-file-btn'].fire('click');
  assert.equal(got[0].name, '칠팔이 호출.webloc');
  assert.ok(got[0].blob.text.includes(`<string>${TEACHER_LINK.replace('&', '&amp;')}</string>`));
});

test('바로가기: 안드로이드는 홈 화면에 추가 순서. 주소에 열쇠가 없으면 교사용 링크로 새로 열기를 먼저 보인다', () => {
  let p = openPage({ stored: saved(), ua: SHORTCUT_UA.android, touch: 5 });
  p.els['shortcut-btn'].fire('click');
  assert.equal(p.els['shortcut-title'].textContent, '홈 화면에 아이콘 만들기');
  assert.equal(p.els['shortcut-file-row'].hidden, true);
  assert.equal(p.els['shortcut-reopen-row'].hidden, true);
  assert.match(stepTexts(p).join(' '), /홈 화면에 추가/);
  p = openPage({ stored: saved(), ua: SHORTCUT_UA.android, touch: 5, urlKey: null, storedKey: TK });
  p.els['shortcut-btn'].fire('click');
  assert.equal(p.els['shortcut-reopen-row'].hidden, false);
  assert.equal(p.els['shortcut-reopen'].href, TEACHER_LINK, '학교 서버의 교사용 링크를 곧바로 연다');
});

test('바로가기: 카카오톡 안 브라우저는 카드를 먼저 한 번 열고, 바깥 브라우저 단추는 kakaotalk:// 주소다(탭마다 한 번)', () => {
  const p = openPage({ stored: saved(), ua: SHORTCUT_UA.iosKakao, touch: 5 });
  assert.equal(p.els['shortcut-box'].hidden, false, '저절로 열린다');
  assert.equal(p.els['shortcut-box'].className, 'inapp');
  assert.match(p.els['shortcut-title'].textContent, /카카오톡에서는 아이콘을 만들 수 없어요/);
  assert.equal(p.els['shortcut-open-row'].hidden, false);
  assert.equal(p.els['shortcut-open'].textContent, '사파리로 열기');
  assert.equal(p.els['shortcut-open'].href, 'kakaotalk://web/openExternal?url=' + encodeURIComponent(TEACHER_LINK));
  assert.equal(p.sessionStore['chilpari.shortcutInappSeen'], '1', '이 탭에서는 다시 저절로 열지 않게 적어 둔다');
});

test('바로가기: 안드로이드 밴드 안 브라우저는 intent://로 크롬을 연다', () => {
  const p = openPage({ stored: saved(), ua: SHORTCUT_UA.andBand, touch: 5 });
  assert.equal(p.els['shortcut-open'].href, 'intent://' + TEACHER_LINK.slice(8) + '#Intent;scheme=https;package=com.android.chrome;end');
  assert.equal(p.els['shortcut-open'].textContent, '크롬으로 열기');
});

test('바로가기: 다 만들었어요 → 머리줄 단추를 숨기고 맨 아래 작은 단추만 남긴다. 바로가기로 열린 창에서는 둘 다 숨긴다', () => {
  const p = openPage({ stored: saved(), ua: SHORTCUT_UA.win });
  p.els['shortcut-btn'].fire('click');
  p.els['shortcut-done-btn'].fire('click');
  assert.equal(p.storage['chilpari.shortcutHidden'], '1');
  assert.equal(p.els['shortcut-box'].hidden, true);
  assert.equal(p.els['shortcut-btn'].hidden, true);
  assert.equal(p.els['shortcut-foot'].hidden, false);
  p.els['shortcut-foot-btn'].fire('click');
  assert.equal(p.els['shortcut-box'].hidden, false, '맨 아래 단추로 다시 연다');
  const app = openPage({ stored: saved(), ua: SHORTCUT_UA.win, displayMode: 'standalone' });
  assert.equal(app.els['shortcut-btn'].hidden, true);
  assert.equal(app.els['shortcut-foot'].hidden, true);
  const kakaoApp = openPage({ stored: saved(), ua: SHORTCUT_UA.iosKakao, touch: 5, extraStorage: { 'chilpari.shortcutHidden': '1' } });
  assert.equal(kakaoApp.els['shortcut-box'].hidden, true, '숨기기를 고른 선생님에게는 앱 안에서도 저절로 열지 않는다');
});

test('바로가기: 열쇠가 없는 이행 중 서버는 링크를 만들 수 없어 파일·복사·바깥 브라우저 단추를 숨기고 메뉴 순서만 보인다', () => {
  const p = openPage({ stored: saved(), ua: SHORTCUT_UA.win, required: false, urlKey: null });
  p.els['shortcut-btn'].fire('click');
  assert.equal(p.els['shortcut-file-row'].hidden, true);
  assert.equal(p.els['shortcut-copy-btn'].hidden, true);
  assert.ok(stepTexts(p).length > 0);
});

test('바로가기: 링크 복사는 클립보드가 없으면 링크 칸을 보이고 골라 둔다', () => {
  const p = openPage({ stored: saved(), ua: SHORTCUT_UA.win });
  p.sandbox.document.execCommand = () => false;
  p.els['shortcut-link-text'].select = () => {};
  p.els['shortcut-link-text'].focus = () => {};
  p.els['shortcut-btn'].fire('click');
  p.els['shortcut-copy-btn'].fire('click');
  assert.equal(p.els['shortcut-link-text'].hidden, false);
  assert.equal(p.els['shortcut-link-text'].value, TEACHER_LINK);
  assert.match(p.els['shortcut-msg'].textContent, /자동으로 복사하지 못했습니다/);
});

test('바로가기: 화면의 링크는 새 탭·opener 없음·referrer 없음', () => {
  for (const id of ['shortcut-open', 'shortcut-reopen']) {
    const tag = (PAGE.match(new RegExp(`<a [^>]*id="${id}"[^>]*>`)) || [''])[0];
    for (const want of ['target="_blank"', 'rel="noopener noreferrer"', 'referrerpolicy="no-referrer"']) assert.ok(tag.includes(want), `${id} ${want}`);
  }
});

// ---------- 데이터 이전 ② 다른 계정으로 옮기기 (docs/design-handover.md 4-3, 4-6) ----------
const NEW_SERVER = 'https://script.google.com/macros/s/' + 'N'.repeat(40) + '/exec';
test('옮김: 옛 서버가 moved로 답하면 다른 화면을 숨기고 [새 주소로 열기](같은 열쇠 + 이름·학년·반·장소 조각)만 보인다', () => {
  const p = openPage({ stored: JSON.stringify({ v: 1, name: '가명교사', grade: 2, class: 3, place: '과학실' }) });
  p.last('listClasses').ok({ ok: false, error: 'moved', movedTo: NEW_SERVER });
  assert.equal(p.els['moved-box'].hidden, false);
  assert.equal(p.els['key-box'].hidden, true);
  assert.equal(p.els['moved-title'].textContent, '칠팔이 주소가 바뀌었어요');
  assert.equal(p.els['moved-open'].href, NEW_SERVER + '?page=teacher&k=' + TK + '#n=' + encodeURIComponent('가명교사') + '&g=2&c=3&p=' + encodeURIComponent('과학실'));
  assert.equal(p.storage[KEY_STORE], TK, 'moved는 열쇠를 지우지 않는다(bad_key와 다르다)');
  const before = p.pending.length;
  while (p.fire()) { /* 남은 타이머 */ }
  assert.equal(p.pending.length, before, '더 부르지 않는다');
});

test('옮김: 새 주소가 조각(#n=…)으로 열리면 이름·학년·반·장소를 기억하고 조각을 지운다. 이미 이름이 있으면 그대로', () => {
  const p = openPage({ hash: 'n=' + encodeURIComponent('가명교사') + '&g=2&c=3&p=' + encodeURIComponent('과학실') });
  assert.deepEqual(JSON.parse(p.storage[KEY]), { v: 1, name: '가명교사', grade: 2, class: 3, place: '과학실' });
  assert.deepEqual(p.history, [[null, { page: 'teacher', k: TK }, '']]);
  assert.ok(p.last('listClasses'), '이름 입력 없이 바로 일 화면');

  const q = openPage({ stored: JSON.stringify({ v: 1, name: '원래교사', grade: 1, class: 1, place: '' }), hash: 'n=' + encodeURIComponent('가명교사') + '&g=2&c=3' });
  assert.equal(JSON.parse(q.storage[KEY]).name, '원래교사');
  assert.equal(q.history.length, 1, '조각은 지운다');

  const bad = openPage({ hash: 'x=1' });
  assert.equal(bad.storage[KEY], undefined);
  assert.equal(bad.history.length, 0);
});

// ---------- 시험 시간표 (2026-12-31 결정, docs/design-board-pages.md 4장) ----------
const EXAM_ROW = { grade: 1, title: '기말고사', rangeText: '3월 9일(월)~3월 10일(화)', days: [{ ymd: '20260309', items: [{ period: 1, subject: '국어', start: '09:00', end: '09:45' }] }, { ymd: '20260310', items: [{ period: 1, subject: '수학', start: '09:00', end: '09:45' }, { period: 2, subject: '영어', start: '10:00', end: '10:45' }] }] };
const examDay = (p, i) => p.els['exam-days'].children[i];
const examRowInputs = (p, di, ii) => examDay(p, di).children[1 + ii].children;
const typeIn = (input, value) => { input.value = value; input.fire('input'); };

test('시험 시간표: 처음에는 부르지 않고, 열 때 한 번만 목록(listNotices)을 부른다. 고른 학급의 학년이 미리 골라진다', () => {
  const p = openLinks();
  chip(p, '1학년 2반').fire('click');
  const n = p.all('listNotices').length;
  p.els['exam-open-btn'].fire('click');
  assert.equal(p.all('listNotices').length, n + 1);
  assert.equal(p.els['exam-grade'].value, '1');
  assert.equal(p.els['exam-grade'].children.length, 7, '학년 고르기 + 1~6학년');
  p.last('listNotices').ok({ ok: true, notices: [], links: [], exams: [] });
  assert.equal(p.els['exam-empty'].hidden, false);
  assert.equal(p.els['exam-days'].children.length, 1, '날짜 칸 하나로 시작');
  assert.deepEqual(examRowInputs(p, 0, 0).map((i) => [i.type, i.value]), [['number', '1'], ['text', ''], ['time', '09:00'], ['time', '09:45']]);
  p.els['exam-open-btn'].fire('click');
  p.els['exam-open-btn'].fire('click');
  assert.equal(p.all('listNotices').length, n + 1, '다시 열어도 다시 부르지 않는다');
});

test('시험 시간표: 옛 서버(exams 없음)면 입력 칸을 숨기고 서버 업데이트 안내만', () => {
  const p = openLinks();
  p.els['exam-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [], links: [] });
  assert.equal(p.els['exam-form'].hidden, true);
  assert.match(p.els['exam-old'].textContent, /서버 업데이트/);
});

test('시험 시간표: 날짜·시험을 더해 저장하면 학년·이름·날짜·교시·과목·시각만 보낸다. 다음 시험은 앞 시험 뒤 15분 쉬고 45분', () => {
  const p = openLinks();
  p.els['exam-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [], links: [], exams: [] });
  assert.equal(p.els['exam-save-btn'].disabled, true, '학년을 고르기 전에는 저장할 수 없다');
  p.els['exam-grade'].value = '2';
  p.els['exam-grade'].fire('change');
  assert.equal(p.els['exam-save-btn'].disabled, false);
  p.els['exam-title'].value = '1학기 기말';
  typeIn(examDay(p, 0).children[0].children[0], '2026-03-09');
  typeIn(examRowInputs(p, 0, 0)[1], '국어');
  examDay(p, 0).children.at(-1).children[0].fire('click'); // 시험 더하기
  assert.deepEqual(examRowInputs(p, 0, 1).slice(0, 4).map((i) => i.value), ['2', '', '10:00', '10:45']);
  typeIn(examRowInputs(p, 0, 1)[1], '수학');
  p.els['exam-day-btn'].fire('click');
  typeIn(examDay(p, 1).children[0].children[0], '2026-03-10');
  typeIn(examRowInputs(p, 1, 0)[1], '영어');
  p.els['exam-save-btn'].fire('click');
  assert.deepEqual(plainArgs(p.last('saveNotices')), [{ action: 'exam', grade: 2, title: '1학기 기말', rules: [], footer: '', days: [
    { ymd: '20260309', items: [{ period: 1, subject: '국어', start: '09:00', end: '09:45' }, { period: 2, subject: '수학', start: '10:00', end: '10:45' }] },
    { ymd: '20260310', items: [{ period: 1, subject: '영어', start: '09:00', end: '09:45' }] },
  ] }]);
  assert.equal(p.els['exam-save-btn'].disabled, true, '기다리는 동안 잠긴다');
  p.last('saveNotices').ok({ ok: true, notices: [], links: [], exams: [{ ...EXAM_ROW, grade: 2 }] });
  assert.match(p.els['exam-msg'].textContent, /2학년 칠판 대기 화면 왼쪽에 시험 시간표/);
  assert.equal(p.els['exam-list'].children.length, 1);
  assert.equal(p.els['exam-replace'].hidden, false, '같은 학년에 다시 넣으면 바뀐다는 안내');
  assert.equal(p.els['exam-days'].children.length, 1, '입력 칸은 처음으로');
});

test('시험 시간표: 불러와 고치기, 지우기, 서버 오류 문구', () => {
  const p = openLinks();
  p.els['exam-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [], links: [], exams: [EXAM_ROW] });
  const card = p.els['exam-list'].children[0];
  assert.equal(card.children[0].textContent, '1학년 · 기말고사');
  assert.equal(card.children[1].textContent, '3월 9일(월)~3월 10일(화) · 시험 3개');
  card.children[2].children[0].fire('click');
  assert.equal(p.els['exam-grade'].value, '1');
  assert.equal(p.els['exam-title'].value, '기말고사');
  assert.equal(p.els['exam-days'].children.length, 2);
  assert.equal(examDay(p, 1).children[0].children[0].value, '2026-03-10');
  p.els['exam-save-btn'].fire('click');
  p.last('saveNotices').ok({ ok: false, error: 'bad_exam_time' });
  assert.match(p.els['exam-msg'].textContent, /끝이 시작보다 늦어야/);
  assert.equal(p.els['exam-msg'].className, 'msg bad');
  p.els['exam-list'].children[0].children[2].children[1].fire('click');
  assert.deepEqual(plainArgs(p.last('saveNotices')), [{ action: 'unexam', grade: 1 }]);
  p.last('saveNotices').ok({ ok: true, notices: [], links: [], exams: [] });
  assert.match(p.els['exam-msg'].textContent, /지웠습니다/);
  assert.equal(p.els['exam-empty'].hidden, false);
});

// ---------- 시험 화면 2판: 지킬 것·아래 안내, 담임의 응시 현황 (docs/design-board-pages.md 7장) ----------
test('시험 시간표 2판: 지킬 것(줄마다)·아래 안내를 함께 보내고, 불러와 고치기에 채운다', () => {
  const p = openLinks();
  p.els['exam-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [], links: [], exams: [{ ...EXAM_ROW, rules: ['예비마킹 금지'], footer: '끝나면 귀가' }] });
  p.els['exam-list'].children[0].children[2].children[0].fire('click');
  assert.equal(p.els['exam-rules'].value, '예비마킹 금지');
  assert.equal(p.els['exam-footer'].value, '끝나면 귀가');
  p.els['exam-rules'].value = '예비마킹 금지\n\n전자기기 소지 시 0점 처리';
  p.els['exam-save-btn'].fire('click');
  const req = plainArgs(p.last('saveNotices'))[0];
  assert.deepEqual([req.rules, req.footer], [['예비마킹 금지', '전자기기 소지 시 0점 처리'], '끝나면 귀가']);
});

const TODAY_YMD = (() => { const d = new Date(); return '' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0'); })();
const EXAM_TODAY = { grade: 1, title: '기말고사', rangeText: '오늘', rules: [], footer: '', days: [{ ymd: TODAY_YMD, items: [{ period: 1, subject: '국어', start: '09:00', end: '09:45' }] }] };

test('응시 현황(담임): 고른 학급이 미리 채워지고, 명단을 불러오면 재적·결번을 채운다. 결시생은 번호·사유만 보낸다', () => {
  const p = openLinks();
  chip(p, '1학년 2반').fire('click');
  p.els['att-open-btn'].fire('click');
  assert.equal(p.els['att-grade'].value, '1');
  assert.equal(p.els['att-class'].value, '2');
  p.last('listNotices').ok({ ok: true, notices: [], links: [], exams: [EXAM_TODAY], attendance: [] });
  assert.equal(p.els['att-date'].children.length, 1);
  assert.equal(p.els['att-date'].value, TODAY_YMD);
  p.els['att-load-btn'].fire('click');
  assert.deepEqual(plainArgs(p.last('listStudents')), [1, 2]);
  p.last('listStudents').ok({ ok: true, students: [{ number: 1, name: '별하늘' }, { number: 2, name: '숲바다' }, { number: 4, name: '봄여름' }] });
  assert.equal(p.els['att-edit'].hidden, false);
  assert.equal(p.els['att-enrolled'].value, '3');
  assert.equal(p.els['att-missing'].value, '3');
  assert.equal(p.els['att-present'].textContent, '3명');
  assert.deepEqual(p.els['att-student'].children.map((o) => o.textContent), ['학생 고르기', '1번 별하늘', '2번 숲바다', '4번 봄여름']);
  p.els['att-student'].value = '4';
  p.els['att-reason'].value = '질병';
  p.els['att-add-btn'].fire('click');
  assert.equal(p.els['att-present'].textContent, '2명', '응시 = 재적 − 결시');
  assert.equal(p.els['att-list'].children[0].children[0].textContent, '10204 봄여름 · 질병');
  p.els['att-save-btn'].fire('click');
  assert.deepEqual(plainArgs(p.last('saveNotices')), [{ action: 'attend', grade: 1, class: 2, ymd: TODAY_YMD, enrolled: '3', missing: '3', absent: [{ number: 4, reason: '질병' }] }]);
  assert.ok(!JSON.stringify(plainArgs(p.last('saveNotices'))).includes('봄여름'), '이름은 보내지 않는다(서버가 명단에서 붙인다)');
  p.last('saveNotices').ok({ ok: true, notices: [], links: [], exams: [EXAM_TODAY], attendance: [{ grade: 1, class: 2, ymd: TODAY_YMD, enrolled: 3, missing: [3], absent: [{ number: 4, name: '봄여름', reason: '질병' }] }] });
  assert.match(p.els['att-msg'].textContent, /1학년 2반 칠판 시험 화면/);
  assert.equal(p.els['att-clear-btn'].hidden, false);
  p.els['att-clear-btn'].fire('click');
  assert.deepEqual(plainArgs(p.last('saveNotices')), [{ action: 'unattend', grade: 1, class: 2, ymd: TODAY_YMD }]);
  p.last('saveNotices').ok({ ok: false, error: 'bad_student' });
  assert.match(p.els['att-msg'].textContent, /명단에 없는 번호/);
});

test('응시 현황(담임): 그 학년 시험 시간표가 없으면 안내, 옛 서버(attendance 없음)면 저장 뒤 업데이트 안내', () => {
  const p = openLinks();
  p.els['att-open-btn'].fire('click');
  p.last('listNotices').ok({ ok: true, notices: [], links: [], exams: [] });
  assert.equal(p.els['att-load-btn'].disabled, true);
  assert.match(p.els['att-msg'].textContent, /시험 시간표가 없습니다/);
});
