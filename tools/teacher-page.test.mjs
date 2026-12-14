// 교사용 웹 화면(server/TeacherPage.html, 이슈 #18)과 doGet 길 안내를 시험한다.
// HTML의 스크립트를 가짜 화면 요소와 가짜 google.script.run으로 돌려, 화면이 하는 일을 확인한다.
// 실제 휴대폰·PC 브라우저에서 어떻게 보이는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setup } from './fake-apps-script.mjs';

const PAGE = readFileSync(new URL('../server/TeacherPage.html', import.meta.url), 'utf8');
const KEY = 'chilpari.teacher';
const RECENT_KEY = 'chilpari.recent';
// 교사용 화면이 부를 수 있는 서버 함수(#18: 목록, #19: 호출 보내기·상태 조회). 다른 함수를 더하려면 결정 문서부터 고친다.
const ALLOWED_SERVER_CALLS = ['getCallStatuses', 'listClasses', 'listStudents', 'sendCall'];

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
const scripts = [...EXPANDED.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const PAGE_SCRIPT = scripts.at(-1);

test('외부 주소·외부 자원·네트워크 API를 쓰지 않는다 (절대 규칙 2)', () => {
  assert.ok(!/https?:\/\//i.test(PAGE), '주소가 없다');
  for (const bad of ['<script src', '<link', '<img', '<iframe', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'eval(', 'new Function', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'import(']) {
    assert.ok(!PAGE.includes(bad), `${bad} 없음`);
  }
});

test('콘솔·주소·기록을 쓰지 않는다', () => {
  assert.ok(!/console\./.test(PAGE));
  assert.ok(!/location\.|history\./.test(PAGE));
});

test('서버와의 통신은 허용한 함수 네 개뿐이다 (관리 함수·보드 함수는 부르지 않는다)', () => {
  const names = new Set([...PAGE_SCRIPT.matchAll(/google\.script\.run[\s\S]*?\.(boardPoll|boardReport|sendCall|listClasses|listStudents|getCallStatuses|rosterPreview|rosterRegister|cleanupCalls)\(/g)].map((m) => m[1]));
  assert.deepEqual([...names].sort(), [...ALLOWED_SERVER_CALLS].sort());
  for (const forbidden of ['boardPoll', 'boardReport', 'rosterPreview', 'rosterRegister', 'cleanupCalls', 'google.script.host']) {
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

const CLASSES = { ok: true, classes: [{ grade: 1, class: 1, count: 3 }, { grade: 1, class: 2, count: 2 }, { grade: 2, class: 1, count: 0 }] };
const STUDENTS_1_1 = { ok: true, students: [{ number: 1, name: '가명일' }, { number: 2, name: '가명 이' }, { number: 12, name: '테스트열둘' }] };
const STUDENTS_1_2 = { ok: true, students: [{ number: 1, name: '샘플하나' }, { number: 2, name: '샘플둘' }] };

const T0 = Date.parse('2026-03-02T01:00:00.000Z');

function openPage({ stored = null, storageFails = false, setItemFails = false, session = null, sessionFails = false } = {}) {
  const els = makeDom();
  const storage = {};
  if (stored !== null) storage[KEY] = stored;
  const sessionStore = {};
  if (session !== null) sessionStore[RECENT_KEY] = session;
  const pending = []; // { name, args, ok(result), fail() } 서버 호출 기록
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
    document: { getElementById: (id) => els[id], createElement: (tag) => new FakeEl(tag) },
    localStorage: {
      getItem: (k) => { if (storageFails) throw new Error('blocked'); return k in storage ? storage[k] : null; },
      setItem: (k, v) => { if (storageFails || setItemFails) throw new Error('quota'); storage[k] = v; },
    },
    google: {
      script: {
        run: {
          withSuccessHandler(okFn) {
            return {
              withFailureHandler(failFn) {
                const rec = (name) => (...args) => pending.push({ name, args, ok: okFn, fail: failFn });
                return { listClasses: rec('listClasses'), listStudents: rec('listStudents'), sendCall: rec('sendCall'), getCallStatuses: rec('getCallStatuses') };
              },
            };
          },
        },
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(scripts[0], sandbox);
  vm.runInContext(PAGE_SCRIPT, sandbox);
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
  return { els, storage, sessionStore, pending, sandbox, sel, last, all, clock, timers, fire, runTimer };
}

const saved = (o = {}) => JSON.stringify({ v: 1, name: '가명교사', ...o });
const chipLabels = (p) => p.els.classes.children.map((c) => c.textContent);
const studentLabels = (p) => p.els.students.children.map((c) => c.textContent);
const chip = (p, label) => p.els.classes.children.find((c) => c.textContent === label);
const student = (p, label) => p.els.students.children.find((c) => c.textContent === label);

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
  assert.deepEqual(Object.keys(p.storage), [KEY]);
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
  assert.match(p.els['recent-msg'].textContent, /서버에 닿지 않아/);
  assert.equal(p.els['recent-msg'].className, 'msg bad');
  assert.equal(p.els.conn.textContent, '○ 연결 안 됨');
  assert.deepEqual(chips(p), ['보드 수신'], '실패했다고 칩을 바꾸지 않는다');
  p.fire();
  p.last('getCallStatuses').ok(statusAnswer(1, 'BOARD_RECEIVED'));
  assert.deepEqual(p.timers.map((t) => t.ms), [3000]);
  assert.equal(p.els['recent-msg'].textContent, '');
  assert.equal(p.els.conn.textContent, '● 연결됨');
});

test('서버가 오류 코드로 답해도(server_error 등) 같은 방식으로 다시 시도하고 서버 문구는 내보내지 않는다', () => {
  const p = ready();
  send(p, 1);
  p.fire();
  p.last('getCallStatuses').ok({ ok: false, error: 'server_error' });
  assert.match(p.els['recent-msg'].textContent, /서버에서 호출 상태를 가져오지 못했습니다/);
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
