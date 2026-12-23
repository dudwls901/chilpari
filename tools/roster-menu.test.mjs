// server/Roster.js(가명 명단 만들기 메뉴)를 가짜 SpreadsheetApp으로 시험한다.
// 진짜 Apps Script에서 도는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeSheet, plain, setup } from './fake-apps-script.mjs';

const HEADERS_S = ['학년', '반', '번호', '이름', '표시여부'];
const ok = (text) => ({ button: 'OK', text });
const studentSheet = (extra = {}) => fakeSheet('학생', { header: HEADERS_S, ...extra });
const run = (t) => t.run('menuPseudonymRoster()');

test('기본값(비워 두고 확인)이면 23학급 × 26명 = 598명을 쓴다', () => {
  const sheet = studentSheet();
  const t = setup({ sheets: [sheet], answers: { prompts: [ok(''), ok('')] } });
  run(t);
  assert.equal(sheet.getLastRow(), 599, '머리글 + 598명');
  assert.match(t.alerts.at(-1).msg, /598명\(23학급 × 26명\)/);
  assert.equal(t.alerts.at(-1).title, '가명 명단');
});

test('입력한 학급 수와 인원대로 쓴다', () => {
  const sheet = studentSheet();
  const t = setup({ sheets: [sheet], answers: { prompts: [ok('3'), ok('4')] } });
  run(t);
  assert.equal(sheet.getLastRow(), 13);
  const rows = plain(sheet.getRange(2, 1, 12, 5).getValues());
  assert.deepEqual(rows.map((r) => r[0]), [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]);
  assert.deepEqual(rows.map((r) => r[2]), [1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4]);
  assert.ok(rows.every((r) => r[4] === 'Y'));
});

test('이름은 쓰기 규칙대로 맨 앞에 작은따옴표를 붙여 쓴다 (appendRow 아님)', () => {
  const sheet = studentSheet();
  const t = setup({ sheets: [sheet], answers: { prompts: [ok('1'), ok('3')] } });
  run(t);
  const names = plain(sheet.getRange(2, 4, 3, 1).getValues()).map((r) => r[0]);
  assert.ok(names.every((n) => n.startsWith("'") && [...n].length === 4), names.join(','));
  assert.equal(sheet.log.values.length, 1, '한 번의 setValues로 쓴다');
  assert.equal(plain(sheet.log.values[0]).r, 2, '머리글 아래부터');
});

test('프롬프트에는 기본값 안내가 있다', () => {
  const t = setup({ sheets: [studentSheet()], answers: { prompts: [ok(''), ok('')] } });
  run(t);
  assert.match(t.prompts[0].msg, /23/);
  assert.match(t.prompts[1].msg, /26/);
});

test('기존 명단이 있으면 지우기 전에 묻고, 예를 누르면 지우고 새로 쓴다', () => {
  const old = [1, 2, 3, 4, 5].map((n) => [1, 1, n, "'옛이름" + n, 'Y']);
  const sheet = studentSheet({ data: old });
  const t = setup({ sheets: [sheet], answers: { prompts: [ok('1'), ok('2')], alerts: ['YES'] } });
  run(t);
  const confirm = t.alerts.find((a) => a.title === '기존 명단을 지울까요?');
  assert.ok(confirm, '확인을 물었다');
  assert.match(confirm.msg, /5행/);
  assert.equal(sheet.getLastRow(), 3, '머리글 + 2명만 남는다 (예전 5행은 지워짐)');
  assert.equal(sheet.log.cleared.length, 1);
});

test('기존 명단이 있고 아니오를 누르면 아무것도 바꾸지 않는다', () => {
  const old = [1, 2].map((n) => [1, 1, n, "'옛이름" + n, 'Y']);
  const sheet = studentSheet({ data: old });
  const t = setup({ sheets: [sheet], answers: { prompts: [ok('1'), ok('2')], alerts: ['NO'] } });
  run(t);
  assert.deepEqual(sheet.log.values, []);
  assert.deepEqual(sheet.log.cleared, []);
  assert.equal(sheet.getLastRow(), 3);
});

test('기존 명단이 없으면 확인을 묻지 않는다', () => {
  const t = setup({ sheets: [studentSheet()], answers: { prompts: [ok('1'), ok('1')] } });
  run(t);
  assert.ok(!t.alerts.some((a) => a.title === '기존 명단을 지울까요?'));
});

test('첫 번째 질문에서 취소하면 아무것도 하지 않는다', () => {
  const sheet = studentSheet();
  const t = setup({ sheets: [sheet], answers: { prompts: [{ button: 'CANCEL', text: '' }] } });
  run(t);
  assert.deepEqual(sheet.log.values, []);
  assert.equal(t.alerts.length, 0);
});

test('두 번째 질문에서 취소해도 아무것도 하지 않는다', () => {
  const sheet = studentSheet();
  const t = setup({ sheets: [sheet], answers: { prompts: [ok('3'), { button: 'CANCEL', text: '' }] } });
  run(t);
  assert.deepEqual(sheet.log.values, []);
});

// [이름, 질문 답, 안내에 들어 있어야 할 말]
const BAD_INPUT = [
  ['글자를 입력', [ok('abc'), ok('4')], /숫자만/],
  ['학급 수 0', [ok('0'), ok('4')], /학급 수는 1~60/],
  ['학급 수가 너무 큼', [ok('61'), ok('4')], /학급 수는 1~60/],
  ['인원이 너무 큼', [ok('3'), ok('46')], /학급당 인원은 1~45/],
  ['소수', [ok('2.5'), ok('4')], /숫자만/],
];
for (const [name, prompts, expected] of BAD_INPUT) {
  test(`잘못된 입력: ${name} → 시트를 건드리지 않고 이유를 알린다`, () => {
    const sheet = studentSheet();
    const t = setup({ sheets: [sheet], answers: { prompts } });
    run(t);
    assert.deepEqual(sheet.log.values, []);
    assert.equal(t.alerts.at(-1).title, '가명 명단을 만들지 못했습니다');
    assert.match(t.alerts.at(-1).msg, expected);
  });
}

test("'학생' 시트가 없으면 조용히 만들고 이어 간다 (이슈 #187: 초기화를 잊어도 된다)", () => {
  const t = setup({ sheets: [], answers: { prompts: [ok(''), ok('')] } });
  run(t);
  assert.ok(t.ss.getSheetByName('학생'));
  assert.equal(t.prompts.length, 2, '묻고 만든다');
  assert.match(t.alerts.at(-1).msg, /가명 명단 \d+명/);
});

test('머리글이 다른 시트에는 쓰지 않는다', () => {
  const sheet = fakeSheet('학생', { header: ['학년', '반', '번호', '성명', '표시여부'] });
  const t = setup({ sheets: [sheet], answers: { prompts: [ok('1'), ok('1')] } });
  run(t);
  assert.deepEqual(sheet.log.values, []);
  assert.match(t.alerts.at(-1).msg, /머리글이 맞지 않습니다/);
});

test('편집자가 아니면 묻지도 쓰지도 않는다', () => {
  const sheet = studentSheet();
  const t = setup({ email: 'stranger@example.com', sheets: [sheet], answers: { prompts: [ok('1'), ok('1')] } });
  run(t);
  assert.equal(t.prompts.length, 0);
  assert.deepEqual(sheet.log.values, []);
  assert.match(t.alerts.at(-1).msg, /편집자만/);
});

test('행이 모자라는 시트는 늘린 뒤 쓴다', () => {
  const sheet = studentSheet({ rows: 10 });
  const t = setup({ sheets: [sheet], answers: { prompts: [ok('3'), ok('10')] } });
  run(t);
  assert.deepEqual(sheet.log.inserted, [{ pos: 10, n: 21 }], '머리글 + 30명 = 31행이 필요');
  assert.equal(sheet.getLastRow(), 31);
});

test('지금 있는 명단이 새 명단보다 길어도 남은 행이 없다', () => {
  const old = Array.from({ length: 30 }, (_, i) => [1, 1, i + 1, "'옛" + i, 'Y']);
  const sheet = studentSheet({ data: old });
  const t = setup({ sheets: [sheet], answers: { prompts: [ok('1'), ok('2')], alerts: ['YES'] } });
  run(t);
  assert.equal(sheet.getLastRow(), 3);
});
