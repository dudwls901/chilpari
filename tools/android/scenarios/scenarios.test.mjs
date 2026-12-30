// 시나리오 스위트의 순수 부분 시험 (이슈 #69): adb 방패, 판정, 실행 계획, 결과표, WebView 점검 도구의 인자.
// 기기·에뮬레이터는 쓰지 않는다(실제 시나리오 실행은 이 Mac과 CI의 에뮬레이터 결과).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { serialAllowed, createAdb, redact } from './adb.mjs';
import { judge, CLOSE_GRACE_MS } from './judge.mjs';
import { planTargets, parseOnly, labelFor, DEFAULT_AVDS } from './plan.mjs';
import { renderReport, summarize } from './report.mjs';
import { findDevtoolsSockets, pickSocket, parseArgs, targetGoneEvent } from '../webview-eval.mjs';
import { SCENARIOS } from './definitions.mjs';
import { parseNodes, center, contains, findText, findDesc, focusedOn } from './ui.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

// ---- adb 방패 ----
const SHIELD = [
  ['emulator', 'emulator-5554', false, true],
  ['emulator', 'emulator-5556', true, true],
  ['emulator', 'R3CW100700E', true, false],
  ['emulator', 'emulator-55;54', false, false],
  ['emulator', '', false, false],
  ['phone', 'R3CW100700E', false, false],
  ['phone', 'R3CW100700E', true, true],
  ['phone', 'emulator-5554', true, false],
  ['phone', '', true, false],
  ['other', 'emulator-5554', true, false],
];
for (const [kind, serial, confirmed, want] of SHIELD) {
  test(`방패 ${kind} '${serial}' 허락=${confirmed} -> ${want}`, () => assert.equal(serialAllowed(kind, serial, confirmed), want));
}

test('createAdb는 모든 호출에 -s 일련번호를 붙이고, 거부된 기기면 만들지도 못한다', () => {
  const calls = [];
  const runner = (bin, args) => { calls.push(args); return { status: 0, stdout: Buffer.from('ok'), stderr: Buffer.alloc(0) }; };
  const adb = createAdb({ kind: 'emulator', serial: 'emulator-5554', bin: 'adb', runner });
  adb.sh('id'); adb.run(['install', '-r', 'x.apk']);
  assert.deepEqual(calls, [['-s', 'emulator-5554', 'shell', 'id'], ['-s', 'emulator-5554', 'install', '-r', 'x.apk']]);
  assert.throws(() => createAdb({ kind: 'emulator', serial: 'R3CW100700E', runner }), /adb_refused/);
  assert.throws(() => createAdb({ kind: 'phone', serial: 'R3CW100700E', confirmed: false, runner }), /adb_refused/);
  assert.equal(calls.length, 2, '거부된 기기에는 어떤 명령도 가지 않았다');
});

test('폰의 일련번호는 오류 글자에서도 가려진다', () => {
  const runner = () => ({ status: 1, stdout: Buffer.alloc(0), stderr: Buffer.from('error: device PHONESERIAL01 not found') });
  const adb = createAdb({ kind: 'phone', serial: 'PHONESERIAL01', confirmed: true, runner });
  const r = adb.sh('id');
  assert.ok(!r.stderr.includes('PHONESERIAL01'));
  assert.equal(adb.serialLabel, '<기기>');
  assert.equal(redact('a PHONESERIAL01 b', 'PHONESERIAL01', 'phone'), 'a <기기> b');
});

// ---- 판정 ----
const T0 = 1_000_000;
const call = (over = {}) => ({ key: 'a', tail: '00000001', title: '2번', expect: 'full', ...over });
const rep = (n, stage, dt, over = {}) => ({ n, wallMs: T0 + dt, id: '00000000', tail: '00000001', stage, displayState: '?', outcome: 'ok:X', ...over });
const seen = (dt, visible = true) => ({ wallMs: T0 + dt, key: 'a', visible });
const rules = (input) => judge(input).violations.map((v) => v.rule).sort();

const JUDGE_TABLE = [
  ['정상: 수신 + 표시 + 화면에 보임', { calls: [call()], reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 600)], observations: [seen(900)] }, []],
  ['화면 확인 없이 DISPLAYED', { calls: [call()], reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 600)], observations: [seen(900, false)] }, ['displayed_without_screen']],
  ['관찰이 너무 늦다(자동 닫힘 뒤)', { calls: [call()], reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 600)], observations: [seen(60000)] }, ['displayed_without_screen']],
  ['같은 단계 보고가 성공 뒤에 또 있다', { calls: [call()], reports: [rep(1, 'RECEIVED', 0), rep(2, 'RECEIVED', 100), rep(3, 'DISPLAYED', 600)], observations: [seen(900)] }, ['duplicate_report']],
  ['실패한 시도의 재시도는 허용', { calls: [call()], reports: [rep(1, 'RECEIVED', 0, { outcome: 'injected:busy' }), rep(2, 'RECEIVED', 2000), rep(3, 'DISPLAYED', 2600)], observations: [seen(2900)] }, []],
  ['DISPLAYED가 없다', { calls: [call()], reports: [rep(1, 'RECEIVED', 0)], observations: [] }, ['missing_report']],
  ['수신만 기대했는데 DISPLAYED가 있다', { calls: [call({ expect: 'received_only' })], reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 600)], observations: [seen(900)] }, ['displayed_not_allowed', 'shown_not_allowed']],
  ['수신만: 화면에 보이면 실패', { calls: [call({ expect: 'received_only' })], reports: [rep(1, 'RECEIVED', 0)], observations: [seen(900)] }, ['shown_not_allowed']],
  ['수신만 정상', { calls: [call({ expect: 'received_only' })], reports: [rep(1, 'RECEIVED', 0)], observations: [seen(900, false)] }, []],
  ['보고가 없어야 하는데 있다', { calls: [call({ expect: 'none' })], reports: [rep(1, 'RECEIVED', 0)], observations: [] }, ['report_not_allowed']],
  ['만료된 호출이 만료 뒤에 보고됐다', { calls: [call({ expect: 'none', expiredAtMs: T0 + 100 })], reports: [rep(1, 'RECEIVED', 500)], observations: [] }, ['expired_reported', 'report_not_allowed']],
  ['만료된 호출이 만료 뒤에 화면에 보였다', { calls: [call({ expect: 'none', expiredAtMs: T0 + 100 })], reports: [], observations: [seen(500)] }, ['expired_shown', 'shown_not_allowed']],
  ['만료 전 보고는 허용', { calls: [call({ expiredAtMs: T0 + 5000 })], reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 600)], observations: [seen(900)] }, []],
  ['닫힌 뒤에 보고가 생겼다', { calls: [call({ closedAtMs: T0 + 1000 })], reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 600), rep(3, 'DISPLAYED', 1000 + CLOSE_GRACE_MS + 50)], observations: [seen(900)] }, ['duplicate_report', 'report_after_close']],
  ['닫힌 뒤 새 단계 보고', { calls: [call({ closedAtMs: T0 + 1000, expect: 'received' })], reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 3000)], observations: [seen(3100)] }, ['report_after_close']],
  ['닫힌 직후 여유 안의 보고는 봐준다', { calls: [call({ closedAtMs: T0 + 1000, expect: 'received' })], reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 1000 + CLOSE_GRACE_MS)], observations: [seen(1000)] }, []],
  ['화면이 꺼져 있는 동안 DISPLAYED', { calls: [call({ expect: 'received', screenOnAtMs: T0 + 5000 })], reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 600)], observations: [seen(900)] }, ['displayed_while_screen_off']],
  ['화면이 켜진 뒤 DISPLAYED는 정상', { calls: [call({ expect: 'received', screenOnAtMs: T0 + 500 })], reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 600)], observations: [seen(900)] }, []],
  ['모르는 호출의 보고', { calls: [call()], reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 600), rep(3, 'RECEIVED', 700, { tail: 'ffffffff' })], observations: [seen(900)] }, ['unknown_call']],
  ['정해진 두 단계 말고 다른 단계', { calls: [call()], reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 600), rep(3, 'CLOSED', 30000)], observations: [seen(900)] }, ['unknown_stage']],
];
for (const [name, input, want] of JUDGE_TABLE) {
  test(`판정: ${name}`, () => {
    const r = judge(input);
    assert.deepEqual(rules(input), [...want].sort());
    assert.equal(r.ok, want.length === 0);
  });
}

test('판정: 호출 두 개가 서로의 보고를 가리지 않는다(마지막 8자로 구분)', () => {
  const b = { key: 'b', tail: '00000002', expect: 'full' };
  const r = judge({
    calls: [call(), b],
    reports: [rep(1, 'RECEIVED', 0), rep(2, 'DISPLAYED', 600), rep(3, 'RECEIVED', 700, { tail: '00000002' })],
    observations: [seen(900)],
  });
  assert.deepEqual(r.violations.map((v) => [v.rule, v.key]).sort(), [['missing_report', 'b']]);
});

// ---- 실행 계획 ----
test('계획: 기본은 Android 11 -> 13 순서', () => {
  const p = planTargets({});
  assert.deepEqual(p.targets.map((t) => t.spec), [...DEFAULT_AVDS]);
  assert.deepEqual(p.errors, []);
});

test('계획: 폰 -> running -> API 낮은 AVD 순서, 중복 제거', () => {
  const p = planTargets({ devices: ['Pixel_6_Pro_API_33', 'running', 'Pixel_4_API_30', 'phone', 'Pixel_4_API_30'], confirmPhone: true, env: { ANDROID_SERIAL: 'PHONESERIAL01' }, attached: ['PHONESERIAL01'] });
  assert.deepEqual(p.targets.map((t) => t.spec), ['phone', 'running', 'Pixel_4_API_30', 'Pixel_6_Pro_API_33']);
  assert.deepEqual(p.errors, []);
});

const PHONE_CASES = [
  ['허락 없음', { confirmPhone: false, env: { ANDROID_SERIAL: 'P1' }, attached: ['P1'] }, /허락/],
  ['ANDROID_SERIAL 없음(자동으로 고르지 않는다)', { confirmPhone: true, env: {}, attached: ['P1'] }, /ANDROID_SERIAL/],
  ['에뮬레이터 일련번호', { confirmPhone: true, env: { ANDROID_SERIAL: 'emulator-5554' }, attached: ['emulator-5554'] }, /에뮬레이터/],
  ['연결 안 됨', { confirmPhone: true, env: { ANDROID_SERIAL: 'P1' }, attached: [] }, /연결돼 있지 않다/],
];
for (const [name, extra, pattern] of PHONE_CASES) {
  test(`계획: 폰 거부 - ${name}`, () => {
    const p = planTargets({ devices: ['phone'], ...extra });
    assert.equal(p.targets.length, 0);
    assert.match(p.errors.join('\n'), pattern);
    assert.ok(!p.errors.join('\n').includes('P1'), '일련번호를 출력하지 않는다');
  });
}

test('계획: 이상한 대상 이름은 거부', () => {
  assert.match(planTargets({ devices: ['a b;c'] }).errors[0], /모양/);
});

for (const [text, want] of [['', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]], ['1,3,5-7', [1, 3, 5, 6, 7]], ['7,1,1', [1, 7]]]) {
  test(`시나리오 선택 '${text}'`, () => assert.deepEqual(parseOnly(text).ids, want));
}
for (const bad of ['0', '17', 'x', '3-1', '1,,2', '1-']) {
  test(`시나리오 선택 오류 '${bad}'`, () => assert.ok(parseOnly(bad).error));
}

test('결과표 이름은 일련번호·모델명 없이 Android 버전만', () => {
  assert.equal(labelFor('phone', 35), 'Android 15 폰');
  assert.equal(labelFor('emulator', 30), 'A11 에뮬레이터');
  assert.equal(labelFor('emulator', 33), 'A13 에뮬레이터');
});

test('plan.mjs 명령줄: 순서 출력과 오류 종료 코드', () => {
  const ok = spawnSync('node', [join(HERE, 'plan.mjs'), '--only', '2-3'], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.deepEqual(ok.stdout.trim().split('\n'), ['Pixel_4_API_30:30', 'Pixel_6_Pro_API_33:33', '# only=2,3']);
  const bad = spawnSync('node', [join(HERE, 'plan.mjs'), '--device', 'phone'], { encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.equal(bad.status, 2);
});

// ---- 결과표 ----
test('결과표: 시나리오 x 대상 표와 실패 상세, 요약', () => {
  const results = [
    { label: 'A11 에뮬레이터', api: 30, rank: 30, scenarios: [{ id: 1, name: '호출', status: 'PASS', seconds: 5, checks: [{ name: 'x', ok: true }] }, { id: 2, name: '앞', status: 'FAIL', checks: [{ name: 'y', ok: false, detail: '왜' }] }] },
    { label: 'A13 에뮬레이터', api: 33, rank: 33, scenarios: [{ id: 1, name: '호출', status: 'SKIP', skipReason: '해당 없음', checks: [] }] },
  ];
  const md = renderReport(results);
  assert.match(md, /\| 1\. 호출 \| PASS \| SKIP \|/);
  assert.match(md, /\| 2\. 앞 \| FAIL \| - \|/);
  assert.match(md, /FAIL {2}y — 왜/);
  assert.deepEqual(summarize(results), { pass: 1, fail: 1, skip: 1, targetErrors: 0 });
});

// ---- 시나리오 정의 ----
test('시나리오 16개가 1~16번으로 있고 이름이 있다', () => {
  assert.deepEqual(SCENARIOS.map((s) => s.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  for (const s of SCENARIOS) { assert.ok(s.name.length > 5); assert.equal(typeof s.run, 'function'); }
});

// ---- WebView 점검 도구 ----
test('WebView 소켓 찾기와 고르기', () => {
  const text = 'Num RefCount\n0000: 2 0 10000 1 01 1 @webview_devtools_remote_4288\n0000: 2 0 10000 1 01 2 @other_socket\n0000: 2 0 10000 1 01 3 @webview_devtools_remote_999';
  const s = findDevtoolsSockets(text);
  assert.deepEqual(s.map((x) => x.pid), [4288, 999]);
  assert.equal(pickSocket(s, 999).name, 'webview_devtools_remote_999');
  assert.equal(pickSocket(s, 1), null);
  assert.equal(pickSocket(s), null, '여러 개면 고르지 않는다');
  assert.equal(pickSocket([s[0]]).pid, 4288);
});

test('webview-eval 인자 검사', () => {
  assert.ok(parseArgs([]).error);
  assert.ok(parseArgs(['--port', '80']).error);
  assert.ok(parseArgs(['--port', '19222', '--timeout-ms', '1']).error);
  assert.ok(parseArgs(['--port', '19222', '--x']).error);
  assert.equal(parseArgs(['--port', '19222']).port, 19222);
});

test('렌더러가 사라졌다는 CDP 이벤트를 알아본다 (이슈 #177)', () => {
  const cases = [
    [{ method: 'Inspector.detached', params: { reason: 'Render process gone.' } }, 'detached(Render process gone.)'],
    [{ method: 'Inspector.detached', params: { reason: 'target_closed' } }, 'detached(target_closed)'],
    [{ method: 'Inspector.detached' }, 'detached()'],
    [{ method: 'Inspector.targetCrashed', params: {} }, 'targetCrashed'],
    [{ method: 'Runtime.consoleAPICalled', params: {} }, null],
    [{ id: 1, result: {} }, null],
    [null, null],
  ];
  for (const [msg, want] of cases) assert.equal(targetGoneEvent(msg), want, JSON.stringify(msg));
});

// ---- 화면 조작 도우미 (이슈 #81) ----
const XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node index="0" text="" resource-id="" class="android.widget.LinearLayout" content-desc="" focused="true" bounds="[0,688][1080,886]">
<node index="0" text="chilpari-code.txt" resource-id="android:id/title" class="android.widget.TextView" content-desc="" focused="false" bounds="[198,735][512,794]" />
</node>
<node index="1" text="Tom &amp; &lt;b&gt;" resource-id="" class="android.widget.TextView" content-desc="Show roots" focused="false" bounds="[22,105][176,237]" />
<node index="2" text="" resource-id="" class="android.view.View" content-desc="" focused="false" />
</hierarchy>`;

test('덤프 읽기: 글자·설명·초점·경계를 읽고 이스케이프를 풀며 경계 없는 노드는 건너뛴다', () => {
  const nodes = parseNodes(XML);
  assert.equal(nodes.length, 3);
  assert.equal(findText(nodes, 'Tom & <b>').desc, 'Show roots');
  assert.deepEqual(findDesc(nodes, 'Show roots').bounds, [22, 105, 176, 237]);
  assert.deepEqual(center(findText(nodes, 'chilpari-code.txt')), [355, 765]);
  assert.equal(findText(nodes, '없는 글자'), null);
});

test('파일 항목 선택: 글자를 품은 노드에 초점이 있을 때만 참이다', () => {
  const nodes = parseNodes(XML);
  const title = findText(nodes, 'chilpari-code.txt');
  assert.ok(contains(nodes[0], title));
  assert.equal(focusedOn(nodes, title), true);
  assert.equal(focusedOn(nodes.map((n) => ({ ...n, focused: false })), title), false);
  assert.equal(focusedOn(nodes, null), false);
  const other = nodes.map((n) => (n.focused ? { ...n, bounds: [0, 0, 100, 100] } : n));
  assert.equal(focusedOn(other, title), false, '다른 곳에 초점이 있으면 거짓');
});
