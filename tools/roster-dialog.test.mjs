// 명단 등록 창(server/RosterDialog.js, server/RosterDialogPage.html)을 가짜 Apps Script와 가짜 화면으로 시험한다.
// 진짜 시트 메뉴에서 창을 열고 붙여넣어 등록하는 것은 사람이 확인한다 (needs-device-test).
// 이름은 모두 가명이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fakeSheet, plain, setup } from './fake-apps-script.mjs';

const PAGE = readFileSync(new URL('../server/RosterDialogPage.html', import.meta.url), 'utf8');
const SERVER = readFileSync(new URL('../server/RosterDialog.js', import.meta.url), 'utf8');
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
  assert.equal(t.dialogs[0].output.content, PAGE);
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

test("메뉴: '학생' 시트가 없거나 머리글이 다르면 초기화부터 하라고 알린다", () => {
  for (const sheets of [[], [fakeSheet('학생', { header: ['학년', '반', '번호', '성명', '표시여부'] })]]) {
    const t = setup({ sheets });
    t.run('menuRosterDialog()');
    assert.equal(t.dialogs.length, 0);
    assert.match(t.alerts.at(-1).msg, /초기화/);
  }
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
  const r = plain(t.run('listStudents(1, 1)'));
  assert.deepEqual(r.students.map((s) => s.name), ['별하늘', '봄이슬', '노을']);
});

// ================= 화면: 정적 검사 =================
const scripts = [...PAGE.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const PAGE_SCRIPT = scripts.at(-1);

test('화면: 외부 주소·외부 자원·네트워크 API를 쓰지 않는다 (절대 규칙 2)', () => {
  assert.ok(!/https?:\/\//i.test(PAGE), '주소가 없다');
  for (const bad of ['<script src', '<link', '<img', '<iframe', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'eval(', 'new Function', 'innerHTML', 'document.write', 'import(', 'localStorage', 'console.']) {
    assert.ok(!PAGE.includes(bad), `${bad} 없음`);
  }
});

test('화면: 서버와의 통신은 rosterPreview와 rosterRegister뿐이다', () => {
  assert.ok(/\.rosterPreview\(/.test(PAGE_SCRIPT) && /\.rosterRegister\(/.test(PAGE_SCRIPT));
  assert.ok(!/\.(listClasses|listStudents|sendCall|getCallStatuses|boardPoll|boardReport|onOpen|menu\w+|assertEditor_|\w+_)\(/.test(PAGE_SCRIPT), '다른 서버 함수를 부르지 않는다');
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
    els[m[3]] = {
      tag: m[1],
      hidden: /(^|\s)hidden(\s|$)/.test(attrs),
      disabled: /(^|\s)disabled(\s|$)/.test(attrs),
      value: (attrs.match(/value="([^"]*)"/) || [])[1] ?? '',
      textContent: '',
      className: '',
      listeners: {},
      addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
      fire(type) { (this.listeners[type] ?? []).forEach((fn) => fn({})); },
    };
  }
  return els;
}

// 화면이 부르는 서버 함수는 가짜 환경의 진짜 서버 함수로 이어진다. 답은 deliver로 돌려준다 (그 사이 화면의 상태를 볼 수 있게).
function openDialog({ sheet = studentSheet([...OLD_1_1, ...OTHERS]), env = {} } = {}) {
  const t = setup({ sheets: [sheet], ...env });
  const els = makeDom();
  const calls = []; // { name, args, ok, fail }
  const closed = { n: 0 };
  const sandbox = {
    document: { getElementById: (id) => els[id] },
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

test('화면: 닫기는 창을 닫는다', () => {
  const d = openDialog();
  d.els['close-btn'].fire('click');
  assert.equal(d.closed.n, 1);
});
