// server/Setup.js를 가짜 SpreadsheetApp으로 시험한다 (가짜 환경은 fake-apps-script.mjs) (Apps Script에서 돌리기 전에 논리를 확인).
// 진짜 Apps Script에서 도는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeSheet, plain, setup } from './fake-apps-script.mjs';

const HEADERS_S = ['학년', '반', '번호', '이름', '표시여부'];

test('onOpen: 메뉴 "칠팔이"는 맨 위가 처음 설정이고, 관리자 흐름 순서이며, 예비·되돌리기 어려운 메뉴는 맨 뒤에 있다 (이슈 #187)', () => {
  const t = setup();
  t.run('onOpen()');
  assert.deepEqual(t.menus, [{ title: '칠팔이', items: [
    ['처음 설정', 'menuSetup'], ['도움말 (설치 안내)', 'menuHelp'],
    ['---'],
    ['명단 등록', 'menuRosterDialog'], ['가명 명단 만들기', 'menuPseudonymRoster'], ['학교 등록', 'menuDirectoryRegister'], ['교사용 링크 복사', 'menuTeacherLink'], ['교시 시간 설정', 'menuBellSchedule'], ['NEIS 인증키 넣기 (선택, 보통 필요 없음)', 'menuNeisSetup'],
    ['---'],
    ['칠판 연결 기록 보기', 'menuPairLog'], ['NEIS 상태 확인', 'menuNeisStatus'], ['화면 자동 업데이트 켜기·끄기', 'menuScreenUpdate'], ['서버 업데이트', 'menuServerUpdate'], ['데이터 이전', 'menuHandover'],
    ['---'],
    ['초기화', 'menuInit'], ['연결 코드 보기 (예비)', 'menuConnectionCode'], ['NEIS 설정 지우기', 'menuNeisClear'], ['학교 등록 해제', 'menuDirectoryUnregister'], ['교사용 열쇠 새로 만들기', 'menuTeacherKeyRenew'], ['칠판 토큰 새로 만들기', 'menuBoardTokenRenew'],
  ] }]);
  const labels = t.menus[0].items.map((x) => x[0]);
  assert.ok(!labels.includes('연결 코드 만들기'), '연결 코드를 만드는 메뉴는 없다 (토큰은 학교 등록이 만든다)');
  for (const later of ['연결 코드 보기 (예비)', '칠판 토큰 새로 만들기', '교사용 열쇠 새로 만들기', '학교 등록 해제']) {
    assert.ok(labels.indexOf(later) > labels.indexOf('교사용 링크 복사'), `${later}는 처음 설치 메뉴 뒤에 있다`);
  }
});

// ---------- 도움말 (설치 안내) ----------
// 안내 주소는 SCREEN_PAGE_URL(server/ScreenUpdate.js 한 줄)에서 만든다. 시험도 주소를 따로 쓰지 않고 그 상수에서 읽는다(절대 규칙 4).
const SCREEN_BASE = setup().run('SCREEN_PAGE_URL');
const GUIDE_LINKS = [
  // [링크 id, 주소, 보이는 글자]
  ['install-guide', SCREEN_BASE + 'guide/', '설치 안내'],
  ['teacher-guide', SCREEN_BASE + 'guide/teacher/', '교사 안내'],
  ['contact-page', SCREEN_BASE + 'contact/', '문의·소식'], // 2026-12-30 결정
];
const anchorTag = (html, id) => (html.match(new RegExp(`<a [^>]*id="${id}"[^>]*>`)) || [''])[0];

test('도움말: 처음 설정 바로 아래에 있고, 누르면 작은 창에 설치 안내·교사 안내 링크가 새 탭·referrer 없이 열린다', () => {
  const t = setup();
  t.run('onOpen()');
  const items = t.menus[0].items;
  assert.deepEqual(items[1], ['도움말 (설치 안내)', 'menuHelp'], '처음 설정 바로 아래');
  t.run('menuHelp()');
  assert.equal(t.dialogs.length, 1);
  assert.equal(t.dialogs[0].title, '칠팔이 도움말');
  const html = t.dialogs[0].output.content;
  assert.ok(!html.includes('<?'), '풀리지 않은 템플릿 표시가 없다');
  assert.ok(!/<script/i.test(html), '창은 스크립트 없이 링크만 있다(서버 함수를 부르지 않는다)');
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  for (const [id, url, label] of GUIDE_LINKS) {
    const a = anchorTag(html, id);
    assert.ok(a, `${id} 링크가 있다`);
    assert.ok(a.includes(`href="${url}"`), `${id}: ${url}`);
    assert.ok(a.includes('target="_blank"'), `${id}: 새 탭`);
    assert.ok(a.includes('rel="noopener noreferrer"'), `${id}: noopener noreferrer`);
    assert.ok(a.includes('referrerpolicy="no-referrer"'), `${id}: referrer 없음`);
    assert.ok(html.includes(label), label);
  }
  assert.equal(t.alerts.length, 0);
});

test('도움말: 창 파일에 주소를 쓰지 않는다(서버가 SCREEN_PAGE_URL에서 만들어 끼운다)', () => {
  const raw = readFileSync(new URL('../server/HelpPage.html', import.meta.url), 'utf8');
  assert.ok(!/https?:\/\//.test(raw), '주소가 없다');
  for (const [id] of GUIDE_LINKS) assert.ok(anchorTag(raw, id), id);
});

test('도움말: 시트 편집자가 아니면 창을 열지 않고 이유를 알린다', () => {
  const t = setup({ email: 'stranger@example.com' });
  t.run('menuHelp()');
  assert.equal(t.dialogs.length, 0);
  assert.equal(t.alerts[0].title, '도움말을 열지 못했습니다');
  assert.match(t.alerts[0].msg, /편집자만/);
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

test('화면에서 부를 수 있는 전역 함수는 진입점과 메뉴용 함수뿐이다 (나머지는 밑줄로 끝난다)', () => {
  const t = setup();
  const globals = Object.keys(t.sandbox).filter((k) => typeof t.sandbox[k] === 'function');
  const menuFunctions = ['onOpen', 'menuSetup', 'menuHelp', 'menuInit', 'menuPseudonymRoster', 'menuRosterDialog', 'menuConnectionCode', 'menuBoardTokenRenew', 'menuTeacherLink', 'menuTeacherKeyRenew', 'menuPairLog', 'menuBellSchedule', 'menuNeisSetup', 'menuNeisStatus', 'menuNeisClear', 'menuDirectoryRegister', 'menuDirectoryUnregister', 'menuScreenUpdate', 'menuServerUpdate', 'menuHandover'];
  const entryPoints = ['doGet', 'doPost', 'listClasses', 'listStudents', 'sendCall', 'getCallStatuses', 'boardPoll', 'boardReport', 'boardInfo', 'cleanupCalls', 'listNotices', 'saveNotices', 'pairStart', 'pairClaim', 'pairInfo', 'pairDecide', 'rosterPreview', 'rosterRegister', 'bellSave', 'bellClear', 'setupRun', 'serverUpdateRun', 'handoverRun']; // cleanupCalls는 시간 트리거 진입점이라 이름이 밑줄로 끝날 수 없다. // 화면에서 부르는 공개 서버 함수는 9개(listClasses, listStudents, sendCall, getCallStatuses, boardPoll, boardReport, boardInfo, listNotices, saveNotices). 나머지는 웹앱·트리거·창 진입점. 공지 함수 2개는 2026-12-16 결정. 칠판 연결 4개(pairStart, pairClaim, pairInfo, pairDecide)는 2026-12-21 결정으로 13개
  for (const g of globals) {
    assert.ok(menuFunctions.includes(g) || entryPoints.includes(g) || g.endsWith('_'), `${g}는 화면에서 부를 수 있는 이름이다`);
  }
  for (const m of menuFunctions) assert.ok(globals.includes(m), m);
});
