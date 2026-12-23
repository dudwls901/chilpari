// 명단 등록 창(server/RosterDialog.js, server/RosterDialogPage.html)을 가짜 Apps Script와 가짜 화면으로 시험한다.
// 진짜 시트 메뉴에서 창을 열고 붙여넣어 등록하는 것은 사람이 확인한다 (needs-device-test).
// 이름은 모두 가명이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const PAGE = readFileSync(new URL('../server/RosterDialogPage.html', import.meta.url), 'utf8');
const SERVER = readFileSync(new URL('../server/RosterDialog.js', import.meta.url), 'utf8');
// 서버가 내려 주는 모양: core 묶음이 끼워진 것
const EXPANDED = setup({ sheets: [] }).run("HtmlService.createTemplateFromFile('RosterDialogPage').evaluate().getContent()");
const HEADERS_S = ['학년', '반', '번호', '이름', '표시여부'];

// 진짜 시트처럼 맨 앞 작은따옴표를 저장값에서 빼고 읽어 준다 (stripQuote)
const studentSheet = (data = null, extra = {}) => fakeSheet('학생', { header: HEADERS_S, data, stripQuote: true, ...extra });
// 시트에 저장된 모양: 이름 앞에 작은따옴표 접두 (이 가짜 시트는 그대로 저장한다)
const stored = (g, c, n, name, v = 'Y') => [g, c, n, "'" + name, v];
const OTHERS = [stored(1, 2, 1, '숲바람'), stored(2, 1, 1, '달빛', 'N'), stored(1, 2, 2, '구름')];
const OLD_1_1 = [stored(1, 1, 1, '옛하나'), stored(1, 1, 2, '옛둘'), stored(1, 1, 3, '옛셋', 'N')];
const PASTE = '번호\t이름\n1\t별하늘\n2\t봄이슬\n3\t노을\n합계\t3';

const data = (sheet) => plain(sheet.cells.slice(1).filter((r) => r && r.some((v) => v !== '' && v !== undefined)));

// ================= 서버: 메뉴 =================
test('메뉴: 편집자가 열면 명단 등록 창이 뜬다 (제목·크기·내용)', () => {
  const t = setup({ sheets: [studentSheet()] });
  t.run('menuRosterDialog()');
  assert.equal(t.dialogs.length, 1);
  assert.equal(t.dialogs[0].title, '명단 등록');
  assert.equal(t.dialogs[0].output.content, EXPANDED);
  assert.ok(!EXPANDED.includes('<?'), '풀리지 않은 템플릿 표시가 없다');
  assert.ok(EXPANDED.includes('const rosterFile_ ='), '화면용 core 묶음이 들어간다');
  assert.ok(t.dialogs[0].output.width > 0 && t.dialogs[0].output.height > 0);
  assert.equal(t.alerts.length, 0);
});

test('메뉴: 편집자가 아니면 창을 열지 않고 이유를 알린다', () => {
  const t = setup({ email: 'stranger@example.com', sheets: [studentSheet()] });
  t.run('menuRosterDialog()');
  assert.equal(t.dialogs.length, 0);
  assert.match(t.alerts.at(-1).msg, /편집자만/);
});

test('메뉴: 실행자 메일을 알 수 없으면(익명) 거부한다', () => {
  const t = setup({ email: '', sheets: [studentSheet()] });
  t.run('menuRosterDialog()');
  assert.equal(t.dialogs.length, 0);
});

test("메뉴: '학생' 시트가 없으면 조용히 만들고(정리 작업도 켠다) 창을 연다 (이슈 #187)", () => {
  const t = setup({ sheets: [] });
  t.run('menuRosterDialog()');
  assert.equal(t.dialogs.length, 1);
  assert.deepEqual(t.list.map((s) => s.getName()).sort(), ['학생', '호출']);
  assert.deepEqual(t.triggers.map((x) => x.handler), ['cleanupCalls']);
  assert.equal(t.alerts.length, 0);
});

test("메뉴: '학생' 시트의 머리글이 다르면 건드리지 않고 탭 이름을 바꾸라고 알린다", () => {
  const wrong = fakeSheet('학생', { header: ['학년', '반', '번호', '성명', '표시여부'] });
  const t = setup({ sheets: [wrong] });
  t.run('menuRosterDialog()');
  assert.equal(t.dialogs.length, 0);
  assert.deepEqual(wrong.log.values, []);
  assert.match(t.alerts.at(-1).msg, /머리글이 칠팔이와 다릅니다/);
});

// ================= 서버: 미리보기 =================
const preview = (t, req) => plain(t.sandbox.rosterPreview(req));
const register = (t, req) => plain(t.sandbox.rosterRegister(req));
const REQ = (extra = {}) => ({ grade: 1, class: 1, text: PASTE, ...extra });

test('미리보기: 읽은 행 수와 등록할 행 수, 건너뛴 줄, 기존 줄 수를 돌려주고 시트에는 쓰지 않는다', () => {
  const sheet = studentSheet([...OLD_1_1, ...OTHERS]);
  const t = setup({ sheets: [sheet] });
  const r = preview(t, REQ({ text: PASTE + '\n3\t중복' }));
  assert.equal(r.ok, true);
  assert.deepEqual([r.grade, r.class, r.readCount, r.registerCount, r.existingCount], [1, 1, 4, 2, 3]);
  assert.deepEqual(r.rows, [{ number: 1, name: '별하늘' }, { number: 2, name: '봄이슬' }]);
  assert.deepEqual(r.skipped.map((s) => s.reason), ['header', 'summary']);
  assert.deepEqual(r.problems.map((p) => [p.code, p.line]), [['duplicate_number', 4]]);
  assert.match(r.problems[0].message, /3번이 2줄에 겹칩니다/);
  assert.deepEqual(sheet.log.values, []);
  assert.deepEqual(sheet.log.cleared, []);
  assert.ok(!t.events.includes('lock'), '읽기만 하므로 잠금도 잡지 않는다');
});

test('미리보기: 처음 등록하는 학급은 기존 줄이 0이다', () => {
  const t = setup({ sheets: [studentSheet(OTHERS)] });
  assert.equal(preview(t, REQ()).existingCount, 0);
  assert.equal(preview(t, REQ({ grade: '1', class: '2' })).existingCount, 2, '글자로 온 학년·반도 받는다');
});

// [이름, 요청 바꾸기, 기대 오류]
const BAD_REQ = [
  ['학년 0', { grade: 0 }, 'bad_request'],
  ['학년 4', { grade: 4 }, 'bad_request'],
  ['반 0', { class: 0 }, 'bad_request'],
  ['반 글자', { class: 'a' }, 'bad_request'],
  ['글이 글자가 아님', { text: 5 }, 'bad_request'],
  ['글이 없음', { text: undefined }, 'bad_request'],
  ['글이 너무 김', { text: '1\t가\n'.repeat(6000) }, 'too_long'],
];
for (const [name, patch, error] of BAD_REQ) {
  test(`잘못된 요청: ${name} → ${error} (미리보기·등록 모두, 시트는 그대로)`, () => {
    const sheet = studentSheet(OTHERS);
    const t = setup({ sheets: [sheet] });
    assert.deepEqual(preview(t, REQ(patch)), { ok: false, error });
    assert.deepEqual(register(t, REQ({ ...patch, replace: true })), { ok: false, error });
    assert.deepEqual(sheet.log.values, []);
  });
}

test('잘못된 요청: 요청이 객체가 아니다', () => {
  const t = setup({ sheets: [studentSheet()] });
  for (const bad of [null, undefined, 'x', 3]) {
    assert.equal(preview(t, bad).error, 'bad_request');
    assert.equal(register(t, bad).error, 'bad_request');
  }
});

test('편집자가 아니면 미리보기도 등록도 forbidden이고 시트를 건드리지 않는다', () => {
  const sheet = studentSheet(OTHERS);
  const t = setup({ email: 'stranger@example.com', sheets: [sheet] });
  assert.deepEqual(preview(t, REQ()), { ok: false, error: 'forbidden' });
  assert.deepEqual(register(t, REQ({ replace: true })), { ok: false, error: 'forbidden' });
  assert.deepEqual(sheet.log.values, []);
  assert.ok(!t.events.includes('lock'));
});

test('실행자 메일을 알 수 없으면(익명) forbidden', () => {
  const t = setup({ email: '', sheets: [studentSheet()] });
  assert.equal(preview(t, REQ()).error, 'forbidden');
  assert.equal(register(t, REQ()).error, 'forbidden');
});

test('소유자는 편집자 목록에 없어도 쓸 수 있다', () => {
  const t = setup({ email: 'owner@example.com', editors: [], owner: 'owner@example.com', sheets: [studentSheet()] });
  assert.equal(register(t, REQ()).ok, true);
});

test("시트가 준비되지 않았으면 not_ready (학생 시트 없음, 머리글 다름)", () => {
  for (const sheets of [[], [fakeSheet('학생', { header: ['학년', '반', '번호', '성명', '표시여부'] })]]) {
    const t = setup({ sheets });
    assert.deepEqual(preview(t, REQ()), { ok: false, error: 'not_ready' });
    assert.deepEqual(register(t, REQ()), { ok: false, error: 'not_ready' });
  }
});

test('예외가 나도 문구를 내보내지 않는다 (server_error)', () => {
  const sheet = studentSheet(OTHERS);
  const t = setup({ sheets: [sheet] });
  const real = sheet.getRange;
  sheet.getRange = (r, ...rest) => { if (r >= 2) throw new Error('비밀 문구 SECRET-내부'); return real(r, ...rest); };
  const a = preview(t, REQ());
  const b = register(t, REQ());
  assert.deepEqual(a, { ok: false, error: 'server_error' });
  assert.deepEqual(b, { ok: false, error: 'server_error' });
  assert.ok(!JSON.stringify([a, b]).includes('SECRET'));
  assert.ok(t.events.some((e) => e.includes('SECRET')), '서버 로그에는 남는다');
});

// ================= 서버: 등록 =================
test('등록: 새 학급은 확인 없이 2행부터 한 번에 쓰고 이름에 접두가 붙는다 (appendRow 아님)', () => {
  const sheet = studentSheet(OTHERS);
  let appended = 0;
  sheet.appendRow = () => { appended++; };
  const t = setup({ sheets: [sheet] });
  const r = register(t, REQ({ grade: 3, class: 4 }));
  assert.deepEqual(r, { ok: true, registered: 3, replaced: 0, excluded: 0 });
  assert.equal(appended, 0);
  assert.equal(sheet.log.values.length, 1, '한 번의 setValues');
  assert.equal(sheet.log.values[0].r, 2);
  assert.deepEqual(data(sheet).slice(-3), [[3, 4, 1, "'별하늘", 'Y'], [3, 4, 2, "'봄이슬", 'Y'], [3, 4, 3, "'노을", 'Y']]);
  assert.equal(data(sheet).length, 6);
});

test('등록: 잠금 안에서 쓰고 풀기 전에 flush한다', () => {
  const t = setup({ sheets: [studentSheet()] });
  register(t, REQ());
  assert.deepEqual(t.events, ['lock', 'flush', 'unlock']);
});

test('등록: 쓰는 도중 실패해도 잠금은 풀린다', () => {
  const t = setup({ sheets: [studentSheet(null, { failWrite: true })] });
  assert.deepEqual(register(t, REQ()), { ok: false, error: 'server_error' });
  assert.deepEqual(t.events.filter((e) => e === 'lock' || e === 'unlock'), ['lock', 'unlock']);
});

test('등록: 잠금을 못 얻으면 busy이고 쓰지 않는다', () => {
  const sheet = studentSheet();
  const t = setup({ sheets: [sheet], lockTimeout: true });
  assert.deepEqual(register(t, REQ()), { ok: false, error: 'busy' });
  assert.deepEqual(sheet.log.values, []);
});

test('등록: 이름이 =로 시작해도 작은따옴표 접두로 글자가 된다', () => {
  const sheet = studentSheet();
  const t = setup({ sheets: [sheet] });
  register(t, REQ({ text: '1\t=HYPERLINK("x")\n2\t=1+1' }));
  assert.deepEqual(data(sheet).map((r) => r[3]), ["'=HYPERLINK(\"x\")", "'=1+1"]);
});

test('등록: 기존 줄이 있으면 확인(replace)이 없을 때 confirm_required이고 쓰지 않는다', () => {
  const sheet = studentSheet([...OLD_1_1, ...OTHERS]);
  const t = setup({ sheets: [sheet] });
  assert.deepEqual(register(t, REQ()), { ok: false, error: 'confirm_required', existingCount: 3 });
  assert.deepEqual(register(t, REQ({ replace: 'yes' })), { ok: false, error: 'confirm_required', existingCount: 3 }, 'true만 확인으로 본다');
  assert.deepEqual(sheet.log.values, []);
  assert.deepEqual(sheet.log.cleared, []);
});

test('등록: 확인하고 교체하면 그 학급만 바뀌고 다른 학급은 값 그대로다', () => {
  const sheet = studentSheet([...OLD_1_1, ...OTHERS]);
  const t = setup({ sheets: [sheet] });
  const before = data(sheet);
  const r = register(t, REQ({ replace: true }));
  assert.deepEqual(r, { ok: true, registered: 3, replaced: 3, excluded: 0 });
  const after = data(sheet);
  assert.deepEqual(after.filter((row) => !(row[0] === 1 && row[1] === 1)), before.filter((row) => !(row[0] === 1 && row[1] === 1)), '다른 학급 줄은 그대로 (표시여부 N 포함)');
  assert.deepEqual(after.filter((row) => row[0] === 1 && row[1] === 1).map((row) => row[3]), ["'별하늘", "'봄이슬", "'노을"]);
  assert.equal(after.length, 6, '옛 3줄이 남지 않는다');
});

test('등록: 진짜 시트처럼 접두를 빼고 읽어 주어도 다른 학급의 저장값은 그대로다', () => {
  const sheet = studentSheet([...OLD_1_1, ...OTHERS]);
  const t = setup({ sheets: [sheet] });
  const others = (rows) => rows.filter((row) => !(row[0] === 1 && row[1] === 1));
  const before = others(data(sheet));
  register(t, REQ({ replace: true }));
  assert.deepEqual(others(data(sheet)), before);
});

test('등록: 새 명단이 짧아지면 남는 줄이 지워진다', () => {
  const many = Array.from({ length: 10 }, (_, i) => stored(1, 1, i + 1, '옛' + i));
  const sheet = studentSheet([...many, ...OTHERS]);
  const t = setup({ sheets: [sheet] });
  register(t, REQ({ text: '1\t별하늘', replace: true }));
  assert.equal(sheet.getLastRow(), 1 + 1 + OTHERS.length);
  assert.equal(sheet.log.cleared.length, 1);
});

test('등록: 행이 모자라는 시트는 늘린 뒤 쓴다', () => {
  const sheet = studentSheet(null, { rows: 3 });
  const t = setup({ sheets: [sheet] });
  register(t, REQ());
  assert.deepEqual(sheet.log.inserted, [{ pos: 3, n: 1 }]);
  assert.equal(sheet.getLastRow(), 4);
});

test('등록: 문제가 있는 행은 빼고 나머지만 등록하고 뺀 줄 수를 알린다', () => {
  const sheet = studentSheet();
  const t = setup({ sheets: [sheet] });
  const r = register(t, REQ({ text: '1\t별하늘\n2\t봄이슬\n2\t노을\n3\t\n4\t숲바람' }));
  assert.deepEqual(r, { ok: true, registered: 2, replaced: 0, excluded: 3 });
  assert.deepEqual(data(sheet).map((row) => row[2]), [1, 4]);
});

test('등록: 등록할 행이 없으면 no_rows이고 잠금도 잡지 않는다', () => {
  const sheet = studentSheet(OLD_1_1);
  const t = setup({ sheets: [sheet] });
  assert.deepEqual(register(t, REQ({ text: '번호\t이름\n합계\t0', replace: true })), { ok: false, error: 'no_rows' });
  assert.deepEqual(sheet.log.cleared, []);
  assert.ok(!t.events.includes('lock'));
});

test('등록: 같은 명단을 다시 등록해도 줄이 늘지 않는다', () => {
  const sheet = studentSheet(OTHERS);
  const t = setup({ sheets: [sheet] });
  register(t, REQ());
  const once = data(sheet);
  register(t, REQ({ replace: true }));
  assert.deepEqual(data(sheet), once);
});

test('등록 뒤의 시트를 sendCall이 읽을 수 있다 (이름은 접두 없이 보인다)', () => {
  const sheet = studentSheet();
  const t = setup({ sheets: [sheet, fakeSheet('호출', { header: plain(setup().run('schema_.CALL_COLUMNS')) })] });
  register(t, REQ());
  const r = plain(t.run(`listStudents('${TEST_TEACHER_KEY}', 1, 1)`));
  assert.deepEqual(r.students.map((s) => s.name), ['별하늘', '봄이슬', '노을']);
});

// ================= 화면: 정적 검사 =================
const scripts = [...PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const PAGE_SCRIPT = scripts.at(-1);
// 서버가 끼워 주는 화면용 core 묶음 (EXPANDED의 앞쪽 스크립트들)
const CORE_SCRIPTS = [...EXPANDED.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).slice(0, -1).join('\n');

test('화면: 외부 주소·외부 자원·네트워크 API를 쓰지 않는다 (절대 규칙 2)', () => {
  assert.ok(!/https?:\/\//i.test(PAGE), '주소가 없다');
  for (const bad of ['<script src', '<link', '<img', '<iframe', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'eval(', 'new Function', 'innerHTML', 'document.write', 'import(', 'localStorage', 'console.']) {
    assert.ok(!PAGE.includes(bad), `${bad} 없음`);
  }
});

test('화면: 서버와의 통신은 rosterPreview와 rosterRegister, 처음 설정으로(menuSetup)뿐이다', () => {
  assert.ok(/\.rosterPreview\(/.test(PAGE_SCRIPT) && /\.rosterRegister\(/.test(PAGE_SCRIPT));
  assert.deepEqual([...PAGE_SCRIPT.matchAll(/\.(menu\w+)\(/g)].map((m) => m[1]), ['menuSetup'], '메뉴 함수는 처음 설정 하나만');
  assert.ok(!/\.(listClasses|listStudents|sendCall|getCallStatuses|boardPoll|boardReport|onOpen|menu(?!Setup\b)\w+|assertEditor_|\w+_)\(/.test(PAGE_SCRIPT), '다른 서버 함수를 부르지 않는다');
  assert.ok(!/google\.script\.(?!run\b|host\.close\b)/.test(PAGE_SCRIPT), 'google.script는 run과 host.close만 쓴다');
});

test('화면: 인라인 스크립트의 문법이 맞다', () => {
  for (const s of scripts) assert.doesNotThrow(() => new vm.Script(s));
});

test('서버 파일: appendRow를 호출하지 않는다 (설명 주석 밖)', () => {
  const code = SERVER.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  assert.ok(!code.includes('appendRow'));
});

// ================= 화면: 가짜 화면 + 진짜(가짜 환경의) 서버 =================
function makeDom() {
  const els = {};
  for (const m of PAGE.matchAll(/<(\w+)([^>]*?)\sid="([^"]+)"([^>]*)>/g)) {
    const attrs = `${m[2]} ${m[4]}`;
    els[m[3]] = fakeElement(m[1], {
      hidden: /(^|\s)hidden(\s|$)/.test(attrs),
      disabled: /(^|\s)disabled(\s|$)/.test(attrs),
      value: (attrs.match(/value="([^"]*)"/) || [])[1] ?? '',
    });
  }
  return els;
}

// 가짜 화면 요소. textContent에 ''를 넣으면 자식이 지워진다(진짜 요소처럼). 새 요소는 document.createElement로 만든다.
function fakeElement(tag, init = {}) {
  let text = '';
  return {
    tag,
    hidden: false,
    disabled: false,
    value: '',
    className: '',
    children: [],
    attrs: {},
    files: null,
    listeners: {},
    ...init,
    get textContent() { return text; },
    set textContent(v) { text = String(v); if (text === '') this.children = []; },
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
    fire(type) { (this.listeners[type] ?? []).forEach((fn) => fn({})); },
  };
}

// 가짜 FileReader: 고른 가짜 파일 { name, bytes }의 바이트를 ArrayBuffer로 돌려준다 (비동기)
class FakeFileReader {
  readAsArrayBuffer(file) {
    if (file.unreadable) { queueMicrotask(() => this.onerror?.()); return; }
    queueMicrotask(() => {
      this.result = file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength);
      this.onload?.();
    });
  }
}

// 화면이 부르는 서버 함수는 가짜 환경의 진짜 서버 함수로 이어진다. 답은 deliver로 돌려준다 (그 사이 화면의 상태를 볼 수 있게).
function openDialog({ sheet = studentSheet([...OLD_1_1, ...OTHERS]), env = {}, withBrowserInflate = true } = {}) {
  const t = setup({ sheets: [sheet], ...env });
  const els = makeDom();
  const calls = []; // { name, args, ok, fail }
  const closed = { n: 0 };
  const sandbox = {
    document: { getElementById: (id) => els[id], createElement: (tag) => fakeElement(tag) },
    FileReader: FakeFileReader,
    TextDecoder, // 브라우저에 있는 것. Blob·DecompressionStream은 withBrowserInflate일 때 아래에서 넣는다
    google: {
      script: {
        host: { close: () => { closed.n++; } },
        run: {
          withSuccessHandler: (ok) => ({
            withFailureHandler: (fail) => new Proxy({}, { get: (_, name) => (...args) => calls.push({ name, args: plain(args), ok, fail }) }),
          }),
        },
      },
    },
  };
  vm.createContext(sandbox);
  if (withBrowserInflate) Object.assign(sandbox, { Blob, DecompressionStream });
  vm.runInContext(CORE_SCRIPTS, sandbox); // 서버가 끼워 주는 화면용 core 묶음
  vm.runInContext(PAGE_SCRIPT, sandbox);
  const deliver = (i = calls.length - 1) => {
    const c = calls[i];
    c.ok(plain(t.sandbox[c.name](...c.args)));
  };
  return { t, sheet, els, calls, closed, deliver };
}
const paste = (d, { grade = '1', klass = '1', text = PASTE } = {}) => {
  d.els.grade.value = grade; d.els.klass.value = klass; d.els.text.value = text;
  d.els.text.fire('input');
};

test('화면: 처음에는 미리보기가 숨겨져 있고 등록 버튼이 꺼져 있다', () => {
  const d = openDialog();
  assert.equal(d.els.preview.hidden, true);
  assert.equal(d.els['register-btn'].disabled, true);
  assert.equal(d.els.grade.value, '1');
  assert.equal(d.calls.length, 0);
});

test('화면: 붙여넣은 글이 없으면 서버를 부르지 않고 안내한다', () => {
  const d = openDialog();
  d.els['preview-btn'].fire('click');
  assert.equal(d.calls.length, 0);
  assert.match(d.els.message.textContent, /붙여넣은 글이 없습니다/);
  assert.equal(d.els.message.className, 'bad');
});

test('화면: 미리보기는 읽은 행 수와 등록할 행 수를 나란히 보여 주고 문제를 목록으로 알린다', () => {
  const d = openDialog();
  paste(d, { text: '번호\t이름\n1\t별하늘\n2\t봄이슬\n2\t노을\n3\t\n\t숲바람\n4\t물결\n합계\t5' });
  d.els['preview-btn'].fire('click');
  assert.equal(d.els['preview-btn'].disabled, true, '기다리는 동안 다시 누를 수 없다');
  d.deliver();
  assert.equal(d.els['read-count'].textContent, '6');
  assert.equal(d.els['register-count'].textContent, '2');
  assert.equal(d.els.preview.hidden, false);
  const problems = d.els.problems.textContent;
  assert.match(problems, /3번째 줄: 2번이 2줄에 겹칩니다/);
  assert.match(problems, /5번째 줄: 3번의 이름이 비어 있습니다/);
  assert.match(problems, /6번째 줄: 번호가 없습니다/);
  assert.match(d.els.skipped.textContent, /머리글 1줄/);
  assert.match(d.els.skipped.textContent, /합계 1줄/);
  assert.equal(d.els.rows.textContent, '1번  별하늘\n4번  물결');
  assert.equal(d.els['register-btn'].disabled, false);
  assert.equal(d.els['preview-btn'].disabled, false);
});

test('화면: 문제가 없으면 문제 없음이라고 쓴다', () => {
  const d = openDialog();
  paste(d, { text: '1\t별하늘' });
  d.els['preview-btn'].fire('click');
  d.deliver();
  assert.equal(d.els.problems.textContent, '문제 없음');
});

test('화면: 입력을 바꾸면 미리보기가 사라지고 등록 버튼이 다시 꺼진다', () => {
  const d = openDialog();
  paste(d);
  d.els['preview-btn'].fire('click'); d.deliver();
  assert.equal(d.els['register-btn'].disabled, false);
  for (const id of ['grade', 'klass', 'text']) {
    d.els[id].fire('input');
    assert.equal(d.els.preview.hidden, true, id);
    assert.equal(d.els['register-btn'].disabled, true, id);
    paste(d); d.els['preview-btn'].fire('click'); d.deliver();
  }
});

test('화면: 등록할 행이 0이면 등록할 수 없다', () => {
  const d = openDialog();
  paste(d, { text: '번호\t이름\n합계\t0' });
  d.els['preview-btn'].fire('click'); d.deliver();
  assert.equal(d.els['register-btn'].disabled, true);
  assert.match(d.els.message.textContent, /등록할 행이 없습니다/);
});

test('화면: 새 학급은 한 번 눌러 등록한다 (확인 없이 replace=false)', () => {
  const d = openDialog();
  paste(d, { grade: '3', klass: '5' });
  d.els['preview-btn'].fire('click'); d.deliver();
  assert.equal(d.els['register-btn'].textContent, '등록');
  assert.equal(d.els.existing.textContent, '');
  d.els['register-btn'].fire('click');
  assert.equal(d.calls.length, 2);
  assert.equal(d.calls[1].name, 'rosterRegister');
  assert.equal(d.calls[1].args[0].replace, false);
  d.deliver();
  assert.match(d.els.message.textContent, /3명을 등록했습니다/);
  assert.equal(d.els.message.className, 'good');
  assert.equal(d.els['register-btn'].disabled, true, '같은 명단을 두 번 등록하지 않는다');
  assert.equal(data(d.sheet).filter((r) => r[0] === 3 && r[1] === 5).length, 3);
});

test('화면: 기존 학급은 두 번 눌러야 교체한다 (첫 번째는 확인만)', () => {
  const d = openDialog();
  paste(d);
  d.els['preview-btn'].fire('click'); d.deliver();
  assert.equal(d.els['register-btn'].textContent, '교체하고 등록');
  assert.match(d.els.existing.textContent, /1학년 1반에는 이미 3줄/);
  assert.match(d.els.existing.textContent, /다른 반은 바뀌지 않습니다/);
  const before = data(d.sheet);
  d.els['register-btn'].fire('click');
  assert.equal(d.calls.length, 1, '첫 번째 누름은 서버를 부르지 않는다');
  assert.match(d.els.message.textContent, /기존 3줄을 지우고 3명으로 바꿉니다/);
  assert.equal(d.els['register-btn'].textContent, '정말 교체합니다');
  assert.deepEqual(data(d.sheet), before, '아직 쓰지 않았다');
  d.els['register-btn'].fire('click');
  assert.equal(d.calls[1].args[0].replace, true);
  d.deliver();
  assert.match(d.els.message.textContent, /3명을 등록했습니다. \(기존 3줄을 바꿨습니다\)/);
  assert.deepEqual(data(d.sheet).filter((r) => !(r[0] === 1 && r[1] === 1)), before.filter((r) => !(r[0] === 1 && r[1] === 1)));
});

test('화면: 확인을 기다리다 입력을 바꾸면 확인이 취소된다', () => {
  const d = openDialog();
  paste(d);
  d.els['preview-btn'].fire('click'); d.deliver();
  d.els['register-btn'].fire('click');
  d.els.text.fire('input');
  assert.equal(d.els['register-btn'].disabled, true);
  assert.equal(d.els['register-btn'].textContent, '등록');
  paste(d); d.els['preview-btn'].fire('click'); d.deliver();
  d.els['register-btn'].fire('click');
  assert.equal(d.calls.length, 2, '다시 첫 번째 누름부터 시작한다 (등록 호출 없음)');
});

test('화면: 미리보기 뒤 다른 사람이 그 학급을 등록해 버리면 confirm_required로 다시 미리보기를 시킨다', () => {
  const d = openDialog();
  paste(d, { grade: '3', klass: '5' });
  d.els['preview-btn'].fire('click'); d.deliver();
  register(d.t, REQ({ grade: 3, class: 5 })); // 그 사이에 다른 창에서 등록
  d.els['register-btn'].fire('click'); // 화면은 기존 줄이 없다고 알고 있다
  d.deliver();
  assert.match(d.els.message.textContent, /그 사이 명단이 바뀌었습니다/);
  assert.equal(d.els.preview.hidden, true);
  assert.equal(data(d.sheet).filter((r) => r[0] === 3 && r[1] === 5).length, 3, '덮어쓰지 않았다');
});

// [서버 오류 코드, 화면 안내]
const ERROR_TEXT = [
  ['forbidden', /편집자만/], ['not_ready', /초기화/], ['bad_request', /학년\(1~3\)과 반\(1~99\)/], ['too_long', /너무 깁니다/],
  ['busy', /다른 작업 중/], ['server_error', /등록하지 못했습니다/], ['엉뚱한코드', /등록하지 못했습니다/],
];
for (const [code, expected] of ERROR_TEXT) {
  test(`화면: 서버 오류 ${code}는 안내 문장으로 바뀐다 (코드·예외 문구를 그대로 보이지 않는다)`, () => {
    const d = openDialog();
    paste(d);
    d.els['preview-btn'].fire('click');
    d.calls[0].ok({ ok: false, error: code });
    assert.match(d.els.message.textContent, expected);
    assert.equal(d.els.message.className, 'bad');
    assert.ok(!d.els.message.textContent.includes(code) || code === 'busy');
    assert.equal(d.els['preview-btn'].disabled, false, '다시 눌러 볼 수 있다');
    assert.equal(d.els['register-btn'].disabled, true);
  });
}

test('화면: 편집자가 아닌 사람의 화면은 서버가 거부해 안내만 나온다', () => {
  const d = openDialog({ env: { email: 'stranger@example.com' } });
  paste(d);
  d.els['preview-btn'].fire('click'); d.deliver();
  assert.match(d.els.message.textContent, /편집자만/);
  assert.equal(d.els.preview.hidden, true);
});

test('화면: 서버에 닿지 않으면 안내하고 다시 누를 수 있다', () => {
  const d = openDialog();
  paste(d);
  d.els['preview-btn'].fire('click');
  d.calls[0].fail();
  assert.match(d.els.message.textContent, /서버에 닿지 않았습니다/);
  assert.equal(d.els['preview-btn'].disabled, false);
  paste(d); d.els['preview-btn'].fire('click'); d.deliver();
  d.els['register-btn'].fire('click'); d.els['register-btn'].fire('click');
  d.calls.at(-1).fail();
  assert.match(d.els.message.textContent, /서버에 닿지 않았습니다/);
  assert.equal(d.els['register-btn'].disabled, false);
});

test('화면: 이름의 HTML 글자는 글자로만 들어간다', () => {
  const d = openDialog();
  paste(d, { text: '1\t<b>별하늘</b>' });
  d.els['preview-btn'].fire('click'); d.deliver();
  assert.equal(d.els.rows.textContent, '1번  <b>별하늘</b>');
});

test('화면: 등록이 끝나면 [처음 설정으로]가 나오고, 누르면 처음 설정 창(menuSetup)을 다시 연다 (이슈 #187)', () => {
  const d = openDialog();
  assert.equal(d.els['setup-btn'].hidden, true, '처음에는 숨어 있다');
  paste(d);
  d.els['preview-btn'].fire('click'); d.deliver();
  d.els['register-btn'].fire('click');
  if (d.els['register-btn'].textContent === '정말 교체합니다') d.els['register-btn'].fire('click');
  d.deliver();
  assert.equal(d.els['setup-btn'].hidden, false);
  d.els['setup-btn'].fire('click');
  assert.equal(d.calls.at(-1).name, 'menuSetup');
  d.t.sandbox.menuSetup(); // 메뉴 함수라 돌려주는 값이 없다
  assert.equal(d.t.dialogs.at(-1).title, '칠팔이 처음 설정');
});

test('화면: 닫기는 창을 닫는다', () => {
  const d = openDialog();
  d.els['close-btn'].fire('click');
  assert.equal(d.closed.n, 1);
});

// ================= 화면: 파일 올리기 (이슈 #17) =================
test('화면: google.script.run은 미리보기·등록·처음 설정으로 세 곳뿐이고 파일을 읽는 코드에는 서버 호출이 없다', () => {
  assert.equal((PAGE_SCRIPT.match(/google\.script\.run/g) || []).length, 3);
  const from = PAGE_SCRIPT.indexOf('// ---------- 파일 올리기');
  const to = PAGE_SCRIPT.indexOf("['grade', 'klass', 'text'].forEach");
  assert.ok(from > 0 && to > from);
  const fileCode = PAGE_SCRIPT.slice(from, to);
  assert.ok(fileCode.length > 1000 && !/google\.|rosterPreview|rosterRegister/.test(fileCode), '파일 코드는 서버를 부르지 않는다');
});

test('화면: 서버가 내려 주는 전체 페이지(core 묶음 포함)의 스크립트 문법이 맞고, 파일 읽기 core 파일은 환경 접근이 없다', () => {
  for (const s of [...EXPANDED.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1])) assert.doesNotThrow(() => new vm.Script(s));
  for (const f of ['roster-file', 'xlsx-read', 'zip-read', 'xml-lite', 'csv-read']) {
    const code = readFileSync(new URL(`../core/${f}.js`, import.meta.url), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    for (const bad of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'google', 'document', 'window', 'localStorage', 'require(', 'process', 'import(']) assert.ok(!code.includes(bad), `core/${f}.js에 ${bad} 없음`);
  }
});

const SAMPLE = (f) => new Uint8Array(readFileSync(new URL(`../samples/${f}`, import.meta.url)));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fileOf = (name, bytes) => ({ name, bytes });
// 파일 읽기는 비동기(압축 해제 등)라서 걸리는 시간이 환경마다 다르다. 고정 시간을 기다리면 느린 CI에서 깨지므로,
// 화면의 안내 글이 바뀔 때까지(최대 5초) 기다린다. 바뀔 것이 없는 경우(선택 취소)는 짧게만 기다린다.
const snapshot = (d) => JSON.stringify([d.els['file-info'].textContent, d.els.message.textContent, d.els.text.value, d.els.group.children.length]);
const pick = async (d, file) => {
  const before = snapshot(d);
  d.els.file.files = file === null ? [] : [file];
  d.els.file.fire('change');
  if (file === null) { await sleep(40); return; }
  // 바뀐 것이 보이면, 그 뒤로 100ms 동안 더 바뀌지 않을 때까지 기다린다 (읽기 중 안내 → 결과로 두 번 바뀔 수 있다)
  let waited = 0;
  while (waited < 5000 && snapshot(d) === before) { await sleep(10); waited += 10; }
  let last = snapshot(d);
  for (let quiet = 0; quiet < 100 && waited < 8000; ) {
    await sleep(20); waited += 20;
    const now = snapshot(d);
    if (now === last) quiet += 20; else { last = now; quiet = 0; }
  }
};
const upload = (d, f) => pick(d, fileOf(f, SAMPLE(f)));
const groupLabels = (d) => d.els.group.children.map((o) => o.textContent);

test('화면: 탭 버튼으로 붙여넣기와 파일 올리기 칸이 바뀐다 (글 칸은 그대로 보인다)', () => {
  const d = openDialog();
  assert.equal(d.els['panel-file'].hidden, true);
  d.els['tab-file'].fire('click');
  assert.deepEqual([d.els['panel-file'].hidden, d.els['panel-paste'].hidden, d.els['tab-file'].className, d.els['tab-file'].attrs['aria-selected']], [false, true, 'on', 'true']);
  d.els['tab-paste'].fire('click');
  assert.deepEqual([d.els['panel-file'].hidden, d.els['panel-paste'].hidden, d.els['tab-paste'].className], [true, false, 'on']);
});

test('화면: 학급별 탭 xlsx를 고르면 서버를 부르지 않고 첫 학급의 글과 학년·반이 채워진다', async () => {
  const d = openDialog();
  await upload(d, '01-sheet-per-class.xlsx');
  assert.equal(d.calls.length, 0, '파일을 읽는 동안 서버로 아무것도 가지 않는다');
  assert.deepEqual(groupLabels(d), ['1학년 1반 · 24줄 · 1-1', '1학년 2반 · 23줄 · 1-2', '2학년 1반 · 25줄 · 2-1']);
  assert.equal(d.els['group-box'].hidden, false);
  assert.deepEqual([d.els.grade.value, d.els.klass.value], ['1', '1']);
  assert.equal(d.els.text.value.split('\n').length, 24);
  assert.match(d.els.message.textContent, /1학년 1반으로 읽었습니다\(탭 이름에서\)/);
  assert.match(d.els['file-info'].textContent, /01-sheet-per-class\.xlsx: xlsx, 탭 4개/);
  assert.match(d.els['file-info'].textContent, /'안내'/);
  assert.equal(d.els['register-btn'].disabled, true, '미리보기를 하기 전에는 등록할 수 없다');
});

test('화면: 학급을 바꾸면 글·학년·반이 바뀌고 미리보기가 취소된다. 미리보기에는 고른 학급의 글만 간다', async () => {
  const d = openDialog();
  await upload(d, '01-sheet-per-class.xlsx');
  d.els['preview-btn'].fire('click'); d.deliver();
  assert.equal(d.els.preview.hidden, false);
  d.els.group.value = '2';
  d.els.group.fire('change');
  assert.equal(d.els.preview.hidden, true);
  assert.deepEqual([d.els.grade.value, d.els.klass.value], ['2', '1']);
  d.els['preview-btn'].fire('click');
  assert.equal(d.calls.length, 2);
  const sent = d.calls[1].args[0];
  assert.deepEqual([sent.grade, sent.class], ['2', '1']);
  assert.equal(sent.text.split('\n').length, 25, '다른 학급의 줄은 가지 않는다');
  d.deliver();
  assert.deepEqual([d.els['read-count'].textContent, d.els['register-count'].textContent], ['25', '25']);
});

test('화면: 병합 셀 전교 명단 → 학급을 골라 미리보기하고 등록하면 그 학급만 시트에 들어간다', async () => {
  const d = openDialog({ sheet: studentSheet(OTHERS) });
  await upload(d, '02-whole-school-merged.xlsx');
  assert.equal(d.els.group.children.length, 5);
  assert.match(d.els['file-info'].textContent, /학급 5개를 찾았습니다\. 한 번에 한 학급씩/);
  d.els.group.value = '3'; // 2학년 2반
  d.els.group.fire('change');
  assert.deepEqual([d.els.grade.value, d.els.klass.value], ['2', '2']);
  assert.match(d.els.message.textContent, /학년·반 열/);
  d.els['preview-btn'].fire('click'); d.deliver();
  assert.deepEqual([d.els['read-count'].textContent, d.els['register-count'].textContent, d.els.existing.textContent], ['8', '8', '']);
  d.els['register-btn'].fire('click'); d.deliver();
  assert.match(d.els.message.textContent, /8명을 등록했습니다/);
  const rows = data(d.sheet);
  assert.equal(rows.filter((r) => r[0] === 2 && r[1] === 2).length, 8);
  assert.equal(rows.length, OTHERS.length + 8);
});

test('화면: CP949 CSV는 글자가 깨지지 않고 제목 줄에서 2학년 4반으로 읽힌다', async () => {
  const d = openDialog();
  await upload(d, '05-cp949.csv');
  assert.deepEqual([d.els.grade.value, d.els.klass.value], ['2', '4']);
  assert.ok(!d.els.text.value.includes('�'));
  assert.match(d.els['file-info'].textContent, /CP949로 읽음/);
  assert.match(d.els.message.textContent, /제목 줄에서/);
  assert.equal(d.els['group-box'].hidden, true, '학급이 하나면 고르는 칸을 숨긴다');
  d.els['preview-btn'].fire('click'); d.deliver();
  assert.deepEqual([d.els['read-count'].textContent, d.els['register-count'].textContent, d.els.problems.textContent], ['20', '20', '문제 없음']);
});

test('화면: 5자리 학번과 반 블록 xlsx', async () => {
  const d = openDialog();
  await upload(d, '03-student-id-5digit.xlsx');
  assert.deepEqual(groupLabels(d), ['1학년 1반 · 8줄 · 학번 명단', '1학년 2반 · 8줄 · 학번 명단', '2학년 3반 · 8줄 · 학번 명단']);
  assert.match(d.els.message.textContent, /5자리 학번에서/);
  await upload(d, '04-class-blocks.xlsx');
  assert.deepEqual(groupLabels(d), ['1학년 1반 · 8줄 · 명렬표', '1학년 2반 · 7줄 · 명렬표', '2학년 1반 · 8줄 · 명렬표']);
});

test('화면: 학년·반이 없는 붙여넣기 텍스트 파일은 직접 정하라고 안내하고 학년·반 칸을 건드리지 않는다', async () => {
  const d = openDialog();
  d.els.grade.value = '3'; d.els.klass.value = '7';
  await upload(d, '06-paste-text.txt');
  assert.deepEqual(groupLabels(d), ['학년·반을 찾지 못함 · 12줄 · 06-paste-text']);
  assert.deepEqual([d.els.grade.value, d.els.klass.value], ['3', '7']);
  assert.match(d.els.message.textContent, /직접 정하고/);
  d.els['preview-btn'].fire('click'); d.deliver();
  assert.deepEqual([d.els['read-count'].textContent, d.els['register-count'].textContent], ['12', '12']);
});

test('화면: 까다로운 예 → 문제 행·알림이 표시되고 문제 없는 행만 등록할 수 있다', async () => {
  const d = openDialog({ sheet: studentSheet() });
  await upload(d, '07-tricky.csv');
  assert.deepEqual([d.els.grade.value, d.els.klass.value], ['3', '2']);
  d.els['preview-btn'].fire('click'); d.deliver();
  assert.deepEqual([d.els['read-count'].textContent, d.els['register-count'].textContent], ['11', '8']);
  const problems = d.els.problems.textContent;
  assert.match(problems, /7번이 2줄에 겹칩니다 \(이름: 들온, 달람\)/);
  assert.match(problems, /8번의 이름이 비어 있습니다/);
  assert.equal(d.els['notices-box'].hidden, false);
  const notices = d.els.notices.textContent;
  assert.match(notices, /1번 이름에 공백이 있습니다/);
  assert.match(notices, /3번 이름에 공백이 있습니다/);
  assert.match(notices, /4번 이름이 4글자 이상입니다/);
  assert.match(notices, /5번 이름에 로마자가 있습니다/);
  assert.match(d.els.skipped.textContent, /합계 1줄/);
  assert.equal(d.els.rows.textContent.split('\n').length, 8);
  assert.ok(!d.els.rows.textContent.includes('들온') && !d.els.rows.textContent.includes('달람'), '번호가 겹친 두 행은 모두 빠진다');
  d.els['register-btn'].fire('click'); d.deliver();
  assert.match(d.els.message.textContent, /8명을 등록했습니다\. 문제가 있어 뺀 행: 3줄/);
  const names = data(d.sheet).map((r) => r[3]);
  assert.ok(names.includes("'별 하늘") && names.includes("'숲 바람") && names.includes("'별빛하늘") && names.includes("'Bom Iseul"));
});

test('화면: 알림이 없으면 알림 칸을 숨긴다', () => {
  const d = openDialog();
  paste(d, { text: '1\t별하늘' });
  d.els['preview-btn'].fire('click'); d.deliver();
  assert.equal(d.els['notices-box'].hidden, true);
});

// [이름, 파일, 기대 안내]
const BAD_FILES = [
  ['예전 xls', fileOf('a.xls', Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0)), /예전 형식\(\.xls\)/],
  ['글자 파일이 아닌 바이너리', fileOf('a.pdf', Uint8Array.of(0x25, 0x50, 0x44, 0x46, 0, 1, 2)), /글자 파일\(csv, txt\)이나 xlsx가 아닙니다/],
  ['빈 파일', fileOf('a.csv', new Uint8Array(0)), /빈 파일/],
  ['깨진 xlsx', fileOf('a.xlsx', Uint8Array.from({ length: 30 }, (_, i) => (i < 4 ? [0x50, 0x4b, 3, 4][i] : i))), /파일을 읽지 못했습니다/],
  ['읽기 실패', { name: 'a.csv', bytes: new Uint8Array(1), unreadable: true }, /파일을 읽지 못했습니다/],
  ['명단이 없는 글자 파일', fileOf('a.txt', new TextEncoder().encode('안녕하세요\n오늘은 월요일')), /명단을 찾지 못했습니다/],
];
for (const [name, file, expected] of BAD_FILES) {
  test(`화면: 올릴 수 없는 파일(${name})은 안내만 나오고 글 칸과 서버는 그대로다`, async () => {
    const d = openDialog();
    d.els.text.value = '1\t남겨둔글';
    await pick(d, file);
    assert.match(d.els.message.textContent, expected);
    assert.equal(d.els.message.className, 'bad');
    assert.equal(d.els.text.value, '1\t남겨둔글');
    assert.equal(d.calls.length, 0);
    assert.ok(!/Error|code/.test(d.els.message.textContent), '예외 문구를 내보내지 않는다');
  });
}

test('화면: 브라우저가 압축 풀기(DecompressionStream)를 지원하지 않으면 CSV로 저장하라고 안내한다', async () => {
  const d = openDialog({ withBrowserInflate: false });
  await upload(d, '01-sheet-per-class.xlsx');
  assert.match(d.els.message.textContent, /이 브라우저는 xlsx의 압축을 풀지 못합니다/);
  await upload(d, '05-cp949.csv');
  assert.deepEqual([d.els.grade.value, d.els.klass.value], ['2', '4'], 'CSV는 압축 풀기 없이도 읽힌다');
});

test('화면: 파일 선택을 취소하면 이전 결과를 지우고 아무것도 하지 않는다', async () => {
  const d = openDialog();
  await upload(d, '01-sheet-per-class.xlsx');
  await pick(d, null);
  assert.equal(d.els.group.children.length, 0);
  assert.equal(d.els['group-box'].hidden, true);
  assert.equal(d.els['file-info'].textContent, '');
  assert.equal(d.calls.length, 0);
});

test('화면: 파일을 연달아 고르면 마지막 파일만 반영한다 (늦게 끝난 이전 읽기는 버림)', async () => {
  const d = openDialog();
  d.els.file.files = [fileOf('06-paste-text.txt', SAMPLE('06-paste-text.txt'))];
  d.els.file.fire('change');
  d.els.file.files = [fileOf('05-cp949.csv', SAMPLE('05-cp949.csv'))];
  d.els.file.fire('change');
  await sleep(60);
  assert.deepEqual([d.els.grade.value, d.els.klass.value], ['2', '4']);
  assert.equal(d.els.group.children.length, 1);
  assert.match(d.els['file-info'].textContent, /05-cp949\.csv/);
});

test('화면: 파일 이름의 HTML 글자는 글자로만 들어간다', async () => {
  const d = openDialog();
  await pick(d, fileOf('<b>1-2</b>.csv', new TextEncoder().encode('1\t별하늘')));
  assert.match(d.els['file-info'].textContent, /^<b>1-2<\/b>\.csv: /);
});

test('화면: 파일에서 채운 글을 고쳐도 미리보기는 고친 글을 서버로 보낸다 (파서는 서버 하나)', async () => {
  const d = openDialog();
  await upload(d, '01-sheet-per-class.xlsx');
  d.els.text.value = '1\t고친이름';
  d.els.text.fire('input');
  d.els['preview-btn'].fire('click');
  assert.equal(d.calls.at(-1).args[0].text, '1\t고친이름');
});
