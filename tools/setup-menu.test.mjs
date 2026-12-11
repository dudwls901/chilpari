// server/Setup.js를 가짜 SpreadsheetApp으로 시험한다 (Apps Script에서 돌리기 전에 논리를 확인).
// 진짜 Apps Script에서 도는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../server/${p}`, import.meta.url), 'utf8');
const HEADERS_S = ['학년', '반', '번호', '이름', '표시여부'];
// vm 안에서 만든 배열은 이 파일의 배열과 종류가 달라서, 값만 비교한다
const plain = (v) => JSON.parse(JSON.stringify(v));

function fakeSheet(name, { header = null, rows = 1000, hasContent = false } = {}) {
  const log = { formats: [], values: [], bold: [], frozen: null };
  return {
    log,
    getName: () => name,
    getMaxRows: () => rows,
    getLastRow: () => (hasContent || header ? 1 : 0),
    getLastColumn: () => (header ? header.length : hasContent ? 1 : 0),
    getRange: (r, c, nr, nc) => ({
      getValues: () => [header ? [...header] : []],
      setNumberFormat(f) { log.formats.push({ r, c, nr, nc, f }); return this; },
      setValues(v) { log.values.push({ r, c, v }); return this; },
      setFontWeight(w) { log.bold.push(w); return this; },
    }),
    setFrozenRows: (n) => { log.frozen = n; },
  };
}

function setup({ email = 'admin@example.com', editors = ['admin@example.com'], owner = null, sheets = [] } = {}) {
  const alerts = [];
  const menus = [];
  const list = [...sheets];
  const ss = {
    getSheetByName: (n) => list.find((s) => s.getName() === n) ?? null,
    getSheets: () => [...list],
    insertSheet: (n) => { const s = fakeSheet(n); list.push(s); return s; },
    deleteSheet: (s) => { list.splice(list.indexOf(s), 1); },
    getEditors: () => editors.map((e) => ({ getEmail: () => e })),
    getOwner: () => (owner ? { getEmail: () => owner } : null),
  };
  const ui = {
    ButtonSet: { OK: 'OK' },
    createMenu(title) { const m = { title, items: [] }; menus.push(m); return { addItem(l, f) { m.items.push([l, f]); return this; }, addToUi() {} }; },
    alert(title, msg) { alerts.push({ title, msg }); },
  };
  const sandbox = {
    SpreadsheetApp: { getUi: () => ui, getActiveSpreadsheet: () => ss },
    Session: { getActiveUser: () => ({ getEmail: () => email }) },
  };
  vm.createContext(sandbox);
  vm.runInContext(read('core_generated.js'), sandbox);
  vm.runInContext(read('Setup.js'), sandbox);
  return { sandbox, ss, list, alerts, menus, run: (code) => vm.runInContext(code, sandbox) };
}

test('onOpen: 메뉴 "칠팔이"에 "초기화"를 단다', () => {
  const t = setup();
  t.run('onOpen()');
  assert.deepEqual(t.menus, [{ title: '칠팔이', items: [['초기화', 'menuInit']] }]);
});

test('새 스프레드시트: 학생·호출 시트를 만들고 기본 빈 시트를 지운다', () => {
  const t = setup({ sheets: [fakeSheet('시트1')] });
  t.run('menuInit()');
  assert.deepEqual(t.list.map((s) => s.getName()).sort(), ['학생', '호출']);
  assert.match(t.alerts[0].msg, /'학생' 시트를 만들었습니다/);
  assert.match(t.alerts[0].msg, /'호출' 시트를 만들었습니다/);
});

test('만든 시트: 머리글을 쓰고, 열을 텍스트 서식으로 맞추고, 첫 행을 고정한다', () => {
  const t = setup({ sheets: [fakeSheet('Sheet1')] });
  t.run('menuInit()');
  const students = t.ss.getSheetByName('학생').log;
  assert.deepEqual(plain(students.values[0].v), [HEADERS_S]);
  assert.deepEqual(students.formats[0], { r: 1, c: 1, nr: 1000, nc: 5, f: '@' });
  assert.equal(students.frozen, 1);
  assert.deepEqual(students.bold, ['bold']);
  const calls = t.ss.getSheetByName('호출').log;
  assert.equal(calls.values[0].v[0].length, 16);
  assert.equal(calls.formats[0].nc, 16);
});

test('이미 맞는 시트에 다시 실행해도 아무것도 바꾸지 않는다', () => {
  const callHeader = plain(setup().run('schema_.CALL_COLUMNS'));
  const t = setup({ sheets: [fakeSheet('학생', { header: HEADERS_S }), fakeSheet('호출', { header: callHeader })] });
  t.run('menuInit()');
  assert.match(t.alerts[0].msg, /'학생' 시트는 이미 맞습니다/);
  assert.match(t.alerts[0].msg, /'호출' 시트는 이미 맞습니다/);
  for (const s of t.list) {
    assert.deepEqual(s.log.values, [], `${s.getName()}에 쓰지 않았다`);
    assert.deepEqual(s.log.formats, [], `${s.getName()}의 서식을 바꾸지 않았다`);
  }
});

test('머리글이 다른 시트는 건드리지 않고 알린다', () => {
  const wrong = fakeSheet('학생', { header: ['학년', '반', '번호', '성명', '표시여부'] });
  const t = setup({ sheets: [wrong] });
  t.run('menuInit()');
  assert.deepEqual(wrong.log.values, []);
  assert.deepEqual(wrong.log.formats, []);
  assert.match(t.alerts[0].msg, /머리글이 다릅니다/);
});

test('머리글이 빈 기존 시트는 머리글만 채운다 (새로 만들지 않는다)', () => {
  const empty = fakeSheet('학생', { hasContent: false });
  const t = setup({ sheets: [empty] });
  t.run('menuInit()');
  assert.equal(empty.log.values.length, 1);
  assert.match(t.alerts[0].msg, /'학생' 시트의 머리글을 채웠습니다/);
});

test('내용이 있는 기본 이름 시트는 지우지 않는다', () => {
  const mine = fakeSheet('시트1', { hasContent: true });
  const t = setup({ sheets: [mine] });
  t.run('menuInit()');
  assert.ok(t.list.includes(mine));
});

test('편집자가 아니면 아무것도 하지 않고 이유를 알린다', () => {
  const t = setup({ email: 'stranger@example.com', sheets: [fakeSheet('시트1')] });
  t.run('menuInit()');
  assert.deepEqual(t.list.map((s) => s.getName()), ['시트1']);
  assert.equal(t.alerts[0].title, '초기화하지 못했습니다');
  assert.match(t.alerts[0].msg, /편집자만/);
});

test('실행자 메일을 알 수 없으면(익명) 거부한다', () => {
  const t = setup({ email: '', sheets: [fakeSheet('시트1')] });
  t.run('menuInit()');
  assert.equal(t.list.length, 1);
  assert.match(t.alerts[0].msg, /편집자만/);
});

test('소유자는 편집자 목록에 없어도 실행할 수 있다', () => {
  const t = setup({ email: 'owner@example.com', editors: [], owner: 'owner@example.com', sheets: [fakeSheet('시트1')] });
  t.run('menuInit()');
  assert.deepEqual(t.list.map((s) => s.getName()).sort(), ['학생', '호출']);
});

test('전역에 새로 생긴 함수는 onOpen, menuInit 둘뿐이다 (나머지는 밑줄로 끝난다)', () => {
  const t = setup();
  const globals = Object.keys(t.sandbox).filter((k) => typeof t.sandbox[k] === 'function');
  assert.deepEqual(globals.sort(), ['assertEditor_', 'applyPlan_', 'menuInit', 'onOpen', 'readHeaders_', 'removeEmptyDefaultSheet_'].sort());
  for (const g of globals) {
    assert.ok(g === 'onOpen' || g === 'menuInit' || g.endsWith('_'), `${g}는 화면에서 부를 수 있는 이름이다`);
  }
});
