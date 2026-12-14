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
// 이 이슈(#18)에서 화면이 부를 수 있는 서버 함수. #19가 sendCall·getCallStatuses를 더할 때 여기를 고친다.
const ALLOWED_SERVER_CALLS = ['listClasses', 'listStudents'];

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

test('서버와의 통신은 이 이슈가 허용한 함수뿐이다 (sendCall은 #19)', () => {
  const names = new Set([...PAGE_SCRIPT.matchAll(/google\.script\.run[\s\S]*?\.(boardPoll|boardReport|sendCall|listClasses|listStudents|getCallStatuses|rosterPreview|rosterRegister|cleanupCalls)\(/g)].map((m) => m[1]));
  assert.deepEqual([...names].sort(), [...ALLOWED_SERVER_CALLS].sort());
  assert.ok(!/\.sendCall\(/.test(PAGE), 'sendCall을 부르지 않는다');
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

function openPage({ stored = null, storageFails = false, setItemFails = false } = {}) {
  const els = makeDom();
  const storage = {};
  if (stored !== null) storage[KEY] = stored;
  const pending = []; // { name, args, ok(result), fail() } 서버 호출 기록
  const sandbox = {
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
  return { els, storage, pending, sandbox, sel, last };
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

test('이 이슈의 화면은 호출을 보내지 않는다: sendCall·getCallStatuses를 부르는 일이 한 번도 없다', () => {
  const p = openPage({ stored: saved() });
  p.last('listClasses').ok(CLASSES);
  chip(p, '1학년 1반').fire('click');
  p.last('listStudents').ok(STUDENTS_1_1);
  student(p, '1 가명일').fire('click');
  student(p, '1 가명일').fire('click');
  p.els['rename-btn'].fire('click');
  assert.deepEqual([...new Set(p.pending.map((x) => x.name))].sort(), ['listClasses', 'listStudents']);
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
