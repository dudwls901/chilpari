// 가짜 보드 서버(tools/fake-board-server.mjs)를 시험한다 (이슈 #56).
// 실제 HTTP로 붙여 doPost 계약, 302 리다이렉트 모드, 주입한 지연·실패, 관리 경로의 접근 제한, 로그에 본문 없음을 확인한다.
// 기다릴 때는 짧은 sleep 대신 눈에 보이는 상태(관리 경로의 상태)를 기다린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createFakeBoardServer, FAKE_TOKEN, FAKE_NEIS_KEY, RUN_SHIM, fakeMealResponse, fakeScheduleResponse, fakeTimetableResponse, fakeSchoolInfoResponse, fakeSubject, FAKE_PERIODS_PER_DAY, SCHOOL_KINDS, isLoopbackAddress, isLoopbackHost, withRunShim, wrapInIframe } from './fake-board-server.mjs';
import { setup } from './fake-apps-script.mjs';

async function start(options = {}) {
  const lines = [];
  const fake = createFakeBoardServer({ log: (l) => lines.push(l), ...options });
  const port = await fake.listen(0);
  const base = `http://127.0.0.1:${port}`;
  const post = (path, body, init = {}) => fetch(base + path, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...init });
  const exec = async (body, init) => (await post('/exec', body, init)).json();
  const admin = async (path, body) => (await post('/admin' + path, body ?? {})).json();
  const getAdmin = async (path) => (await fetch(base + '/admin' + path)).json();
  const t = { fake, lines, port, base, post, exec, admin, getAdmin, stop: () => fake.close() };
  t.cls = (await getAdmin('/state')).classes[0];
  t.pollBody = (over = {}) => ({ action: 'boardPoll', token: FAKE_TOKEN, grade: t.cls.grade, class: t.cls.class, cursor: 0, ...over });
  t.poll = (over = {}) => exec(t.pollBody(over));
  t.reportBody = (callId, stage, displayState = '', over = {}) => ({ action: 'boardReport', token: FAKE_TOKEN, callId, stage, displayState, ...over });
  t.report = (callId, stage, displayState = '', over = {}) => exec(t.reportBody(callId, stage, displayState, over));
  t.seed = (over = {}) => admin('/seed', { grade: t.cls.grade, class: t.cls.class, type: 'STUDENT', number: 1, message: '준비물', place: '과학실', ...over });
  return t;
}

async function waitFor(check, what) {
  const deadline = Date.now() + 5000;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) assert.fail('기다린 상태가 오지 않았다: ' + what);
    await new Promise((r) => setImmediate(r));
  }
}

async function withServer(options, fn) {
  const t = await start(options);
  try { await fn(t); } finally { await t.stop(); }
}

const rawGet = (port, path, headers) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path, headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  req.on('error', reject);
  req.end();
});

// ---------- 계약 표 ----------
test('계약: 호출을 심으면 boardPoll이 돌려주고 커서 이후만 준다', () => withServer({}, async (t) => {
  assert.deepEqual((await t.poll()).calls, []);
  const a = await t.seed();
  const b = await t.seed({ number: 2 });
  assert.equal(a.ok, true);
  const first = await t.poll();
  assert.equal(first.ok, true);
  assert.deepEqual(first.calls.map((c) => c.id), [a.call.id, b.call.id]);
  assert.equal(first.cursor, b.call.seq);
  assert.equal(first.lastSeq, b.call.seq);
  assert.ok(Number.isFinite(Date.parse(first.serverTime)));
  assert.deepEqual((await t.poll({ cursor: a.call.seq })).calls.map((c) => c.id), [b.call.id]);
  assert.deepEqual((await t.poll({ cursor: b.call.seq })).calls, []);
}));

for (const [label, body, error] of [
  ['틀린 토큰', () => ({ action: 'boardPoll', token: '0'.repeat(64), grade: 1, class: 1, cursor: 0 }), 'bad_token'],
  ['토큰 없음', () => ({ action: 'boardPoll', grade: 1, class: 1, cursor: 0 }), 'bad_token'],
  ['모르는 action', () => ({ action: 'sendCall', token: FAKE_TOKEN }), 'bad_request'],
  ['action 없음', () => ({ token: FAKE_TOKEN }), 'bad_request'],
  ['JSON 아님', () => 'not json', 'bad_request'],
  ['배열 본문', () => '[]', 'bad_request'],
  ['너무 큰 본문', () => JSON.stringify({ action: 'boardPoll', token: FAKE_TOKEN, pad: 'x'.repeat(3000) }), 'bad_request'],
]) {
  test(`계약: ${label}는 ${error}`, () => withServer({}, async (t) => {
    assert.deepEqual(await t.exec(body()), { ok: false, error });
  }));
}

test('계약: 보고는 RECEIVED 다음 DISPLAYED로 올라가고 순서가 기록된다', () => withServer({}, async (t) => {
  const { call } = await t.seed();
  const r1 = await t.report(call.id, 'RECEIVED');
  assert.equal(r1.ok, true);
  const r2 = await t.report(call.id, 'DISPLAYED', 'ANDROID');
  assert.equal(r2.ok, true);
  assert.notEqual(r1.status, r2.status);
  const { reports } = await t.getAdmin('/reports');
  assert.deepEqual(reports.map((r) => [r.n, r.id, r.stage, r.outcome.split(':')[0]]), [[1, call.id.slice(0, 8), 'RECEIVED', 'ok'], [2, call.id.slice(0, 8), 'DISPLAYED', 'ok']]);
  assert.ok(reports[0].wallMs <= reports[1].wallMs);
  assert.deepEqual(reports.map((r) => r.tail), [call.id.slice(-8), call.id.slice(-8)], '같은 첫 8자를 쓰는 호출을 구분할 마지막 8자');
  assert.ok(!JSON.stringify(reports).includes(call.id), '호출 ID는 앞 8자만 기록한다');
  assert.ok(!JSON.stringify(reports).includes(FAKE_TOKEN));
}));

test('계약: 보고 오류(없는 호출, 틀린 단계, 토큰)와 기록', () => withServer({}, async (t) => {
  const { call } = await t.seed();
  assert.deepEqual(await t.report('0'.repeat(32), 'RECEIVED'), { ok: false, error: 'not_found' });
  assert.equal((await t.report(call.id, 'CLOSED')).error, 'bad_stage');
  assert.equal((await t.report(call.id, 'RECEIVED', '', { token: '0'.repeat(64) })).error, 'bad_token');
  assert.deepEqual((await t.getAdmin('/reports')).reports.map((r) => r.outcome), ['error:not_found', 'error:bad_stage', 'error:bad_token']);
}));

test('계약: 서버 시계를 옮기면 호출이 만료된다 (폴링에서 빠지고 보고는 expired)', () => withServer({}, async (t) => {
  const { call } = await t.seed();
  assert.equal((await t.poll()).calls.length, 1);
  await t.admin('/clock', { advanceMs: 601 * 1000 });
  assert.deepEqual((await t.poll()).calls, []);
  assert.equal((await t.report(call.id, 'RECEIVED')).error, 'expired');
  await t.admin('/clock', { reset: true });
  assert.equal((await t.poll()).calls.length, 1, '시계를 되돌리면 다시 보인다');
}));

test('계약: 시계 고정과 설정', () => withServer({}, async (t) => {
  await t.admin('/clock', { setIso: '2030-01-02T03:04:05.000Z', freeze: true });
  assert.equal((await t.getAdmin('/state')).now, '2030-01-02T03:04:05.000Z');
  await t.admin('/clock', { advanceMs: 1000 });
  assert.equal((await t.poll()).serverTime, '2030-01-02T03:04:06.000Z');
}));

// ---------- 리다이렉트 모드 ----------
test('리다이렉트 모드: POST는 302이고 echo 주소에서 같은 JSON을 준다', () => withServer({ redirect: true }, async (t) => {
  await t.seed();
  const body = JSON.stringify(t.pollBody());
  const res = await fetch(t.base + '/exec', { method: 'POST', body, redirect: 'manual' });
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get('location'));
  assert.notEqual(loc.pathname, '/exec', '다른 주소로 보낸다');
  const echoed = await fetch(loc);
  assert.equal(echoed.status, 200);
  assert.match(echoed.headers.get('content-type'), /application\/json/);
  const json = await echoed.json();
  assert.equal(json.ok, true);
  assert.equal(json.calls.length, 1);
  // 따라가는 클라이언트(fetch 기본)도 같은 JSON을 받는다
  assert.equal((await (await fetch(t.base + '/exec', { method: 'POST', body })).json()).calls.length, 1);
}));

test('리다이렉트 모드: 실행은 POST에서 끝난다 (echo를 안 가져가도 보고가 반영됨)', () => withServer({ redirect: true }, async (t) => {
  const { call } = await t.seed();
  const res = await t.post('/exec', t.reportBody(call.id, 'RECEIVED'), { redirect: 'manual' });
  assert.equal(res.status, 302);
  assert.equal((await t.getAdmin('/reports')).reports[0].outcome.startsWith('ok'), true);
}));

test('리다이렉트 모드는 끌 수 있고 기본은 바로 200이다', () => withServer({}, async (t) => {
  assert.equal((await t.post('/exec', t.pollBody(), { redirect: 'manual' })).status, 200);
  await t.admin('/mode', { redirect: true });
  assert.equal((await t.post('/exec', { action: 'x' }, { redirect: 'manual' })).status, 302);
  assert.equal((await t.admin('/mode', { redirect: 'yes' })).error, 'bad_request');
}));

test('echo 주소를 모르면 404 HTML이다', () => withServer({ redirect: true }, async (t) => {
  const res = await fetch(t.base + '/macros/echo?user_content_key=없음');
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type'), /text\/html/);
}));

// ---------- 주입한 실패와 지연 ----------
test('주입: busy와 server_error는 JSON 오류이고 횟수만큼만 난다', () => withServer({}, async (t) => {
  await t.admin('/inject', { kind: 'busy', times: 2 });
  assert.deepEqual(await t.poll(), { ok: false, error: 'busy' });
  assert.deepEqual(await t.poll(), { ok: false, error: 'busy' });
  assert.equal((await t.poll()).ok, true, '세 번째는 정상');
  await t.admin('/inject', { kind: 'server_error' });
  assert.deepEqual(await t.poll(), { ok: false, error: 'server_error' });
  assert.equal((await t.poll()).ok, true);
}));

test('주입: HTML 오류 화면은 JSON이 아니다', () => withServer({}, async (t) => {
  await t.admin('/inject', { kind: 'html' });
  const res = await t.post('/exec', t.pollBody());
  assert.match(res.headers.get('content-type'), /text\/html/);
  const text = await res.text();
  assert.ok(text.startsWith('<!DOCTYPE html>'));
  assert.throws(() => JSON.parse(text));
  assert.equal((await t.poll()).ok, true);
}));

test('주입: action별로 고르고, 실패한 보고는 기록에 남고 다시 보내면 처음 받은 것처럼 반영된다', () => withServer({}, async (t) => {
  const { call } = await t.seed();
  await t.admin('/inject', { kind: 'busy', action: 'boardReport', times: 1 });
  assert.equal((await t.poll()).ok, true, '폴링은 영향 없음');
  assert.deepEqual(await t.report(call.id, 'RECEIVED'), { ok: false, error: 'busy' });
  assert.equal((await t.report(call.id, 'RECEIVED')).status, 'BOARD_RECEIVED');
  assert.deepEqual((await t.getAdmin('/reports')).reports.map((r) => r.outcome.split(':').slice(0, 2).join(':')), ['injected:busy', 'ok:BOARD_RECEIVED']);
}));

test('주입: 리다이렉트 모드에서 echo 단계에서만 실패시킬 수 있다', () => withServer({ redirect: true }, async (t) => {
  await t.admin('/inject', { kind: 'html', at: 'echo' });
  const body = JSON.stringify(t.pollBody());
  const first = await fetch(t.base + '/exec', { method: 'POST', body, redirect: 'manual' });
  assert.equal(first.status, 302, 'POST 자체는 302');
  assert.match((await fetch(first.headers.get('location'))).headers.get('content-type'), /text\/html/);
  assert.equal((await (await fetch(t.base + '/exec', { method: 'POST', body })).json()).ok, true);
}));

test('주입: 연결 끊김은 응답 없이 끊기고 다음 요청은 정상', () => withServer({}, async (t) => {
  await t.admin('/inject', { kind: 'drop' });
  await assert.rejects(t.poll());
  assert.equal((await t.poll()).ok, true);
}));

test('주입: 무응답은 끊을 때까지 아무것도 오지 않는다', () => withServer({}, async (t) => {
  await t.admin('/inject', { kind: 'hang' });
  const ac = new AbortController();
  const outcome = fetch(t.base + '/exec', { method: 'POST', body: JSON.stringify(t.pollBody()), signal: ac.signal }).then(() => 'answered', (e) => e.name);
  await waitFor(async () => (await t.getAdmin('/state')).injections.length === 0, 'hang 규칙 소비 (요청이 서버에 닿음)');
  ac.abort();
  assert.equal(await outcome, 'AbortError');
  assert.equal((await t.poll()).ok, true);
}));

test('지연: 주입한 시간 이상 걸리고, 풀면 바로 온다', () => withServer({}, async (t) => {
  await t.admin('/delay', { ms: 200 });
  const t0 = performance.now();
  assert.equal((await t.poll()).ok, true);
  assert.ok(performance.now() - t0 >= 190, '200ms 지연');
  await t.admin('/delay', { ms: 0 });
  const t1 = performance.now();
  await t.poll();
  assert.ok(performance.now() - t1 < 190, '지연을 풀면 바로 온다');
}));

test('닫을 때 지연·무응답으로 붙잡힌 요청이 남지 않는다', async () => {
  const t = await start();
  const { call } = await t.seed();
  await t.admin('/delay', { ms: 600000 });
  const pending = t.report(call.id, 'RECEIVED').then(() => 'answered', () => 'closed');
  await waitFor(async () => (await t.getAdmin('/state')).reportCount === 1, '보고가 서버에 닿음 (지연 중)');
  await t.stop();
  assert.equal(await pending, 'closed');
});

test('관리 입력 검사: 모르는 종류, 횟수, 지연, 시계, 없는 학급, 없는 경로', () => withServer({}, async (t) => {
  for (const bad of [{ kind: 'boom' }, { kind: 'busy', times: 0 }, { kind: 'busy', at: 'x' }, { kind: 'busy', action: 'sendCall' }]) assert.equal((await t.admin('/inject', bad)).error, 'bad_request');
  assert.equal((await t.admin('/delay', { ms: -1 })).error, 'bad_request');
  assert.equal((await t.admin('/clock', {})).error, 'bad_request');
  assert.equal((await t.seed({ grade: 9, class: 9 })).ok, false);
  assert.equal((await t.getAdmin('/nothing')).error, 'not_found');
  assert.equal((await t.post('/admin/inject', 'not json')).status, 400);
}));

test('끝없는 주입(times: null)은 비울 때까지 계속, 초기화가 모두 되돌린다', () => withServer({}, async (t) => {
  await t.admin('/inject', { kind: 'busy', times: null });
  for (let i = 0; i < 3; i++) assert.equal((await t.poll()).error, 'busy');
  await t.admin('/inject', { clear: true });
  assert.equal((await t.poll()).ok, true);
  await t.seed();
  await t.admin('/inject', { kind: 'busy', times: null });
  await t.admin('/delay', { ms: 5 });
  await t.admin('/clock', { advanceMs: 5000 });
  await t.admin('/reset');
  const s = await t.getAdmin('/state');
  assert.deepEqual([s.injections.length, s.delayMs, s.reportCount, s.pollCount], [0, 0, 0, 0]);
  assert.ok(Math.abs(Date.parse(s.now) - Date.now()) < 2000, '시계도 되돌아갔다');
  assert.deepEqual((await t.poll()).calls, [], '호출도 비워졌다');
}));

// ---------- GET /exec ----------
test('GET /exec: 기본은 상태 글자, page=board는 실제 보드 화면(doGet과 같다)', () => withServer({}, async (t) => {
  assert.equal(await (await fetch(t.base + '/exec')).text(), 'chilpari server: ok');
  const res = await fetch(t.base + '/exec?page=board');
  assert.match(res.headers.get('content-type'), /text\/html/);
  const html = await res.text();
  assert.equal(html, setup().run("doGet({ parameter: { page: 'board' } })").content);
  assert.ok(html.includes('ChilpariBoardBridge'), '앱 모드 다리를 찾는 실제 화면');
}));

test('GET /exec: wrap=iframe은 srcdoc iframe 안에 같은 화면을 넣는다', () => withServer({}, async (t) => {
  const plainHtml = await (await fetch(t.base + '/exec?page=board')).text();
  const wrapped = await (await fetch(t.base + '/exec?page=board&wrap=iframe')).text();
  const m = wrapped.match(/<iframe id="userHtmlFrame" srcdoc="([^"]*)"><\/iframe>/);
  assert.ok(m, '안쪽에 srcdoc iframe');
  assert.equal(m[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&'), plainHtml, '풀어 보면 원래 화면');
  assert.ok(!wrapped.replace(m[0], '').includes('<script'), '바깥 문서에는 스크립트 태그가 직접 없다 (모두 srcdoc 안)');
  assert.ok(wrapInIframe('a"b&c').includes('srcdoc="a&quot;b&amp;c"'));
}));

test('GET /exec?page=teacher도 doGet 결과를 준다', () => withServer({}, async (t) => {
  assert.equal(await (await fetch(t.base + '/exec?page=teacher')).text(), setup().run("doGet({ parameter: { page: 'teacher' } })").content);
}));

// ---------- 관리 경로 접근 제한 ----------
test('관리 경로: 루프백 판정 표', () => {
  for (const [addr, want] of [['127.0.0.1', true], ['127.5.6.7', true], ['::1', true], ['::ffff:127.0.0.1', true], ['192.168.0.5', false], ['10.0.2.15', false], ['::ffff:10.0.0.1', false], ['', false], [undefined, false], ['1270.0.0.1', false]]) assert.equal(isLoopbackAddress(addr), want, String(addr));
  for (const [host, want] of [['127.0.0.1:8787', true], ['localhost:8787', true], ['LOCALHOST', true], ['[::1]:8787', true], ['10.0.2.2:8787', false], ['evil.example:8787', false], ['127.0.0.1.evil.example', false], [undefined, false]]) assert.equal(isLoopbackHost(host), want, String(host));
});

test('관리 경로: 루프백이 아닌 Host 머리글이면 거부하지만 /exec는 열려 있다', () => withServer({}, async (t) => {
  assert.equal(await rawGet(t.port, '/admin/state', { Host: 'evil.example' }), 403);
  assert.equal(await rawGet(t.port, '/exec', { Host: '10.0.2.2:8787' }), 200, '에뮬레이터 주소(10.0.2.2)로 온 /exec는 된다');
}));

test('관리 경로: 외부(루프백이 아닌) 주소로 온 요청은 거부한다', async (c) => {
  const ext = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
  if (!ext) return c.skip('이 컴퓨터에 루프백이 아닌 IPv4 주소가 없다');
  const fake = createFakeBoardServer({ log: () => {} });
  const port = await fake.listen(0, '0.0.0.0');
  try {
    assert.equal((await fetch(`http://${ext.address}:${port}/admin/state`)).status, 403);
    assert.equal((await fetch(`http://${ext.address}:${port}/admin/seed`, { method: 'POST', body: '{}' })).status, 403);
    assert.equal((await fetch(`http://${ext.address}:${port}/exec`)).status, 200, '/exec는 외부에서도 열려 있다');
    assert.equal((await fetch(`http://127.0.0.1:${port}/admin/state`)).status, 200);
  } finally { await fake.close(); }
});

test('기본으로는 루프백에만 연다', () => withServer({}, async (t) => {
  assert.equal(t.fake.server.address().address, '127.0.0.1');
}));

// ---------- 로그 ----------
test('로그: 토큰·호출 본문·전체 호출 ID가 없다', () => withServer({}, async (t) => {
  const marker = '비밀메모가명';
  const { call } = await t.seed({ message: marker, place: '가명장소' });
  await t.poll();
  await t.report(call.id, 'RECEIVED');
  await t.report(call.id, 'DISPLAYED', 'ANDROID');
  await t.report(call.id, 'BOOM', '', { token: '0'.repeat(64) });
  await t.admin('/inject', { kind: 'busy' });
  await t.poll();
  await t.getAdmin('/connection-code');
  const all = t.lines.join('\n');
  assert.ok(t.lines.length >= 5, '로그가 남는다');
  for (const secret of [FAKE_TOKEN, marker, '가명장소', '가명교사', call.id, '0'.repeat(64)]) assert.ok(!all.includes(secret), `로그에 없어야 함: ${secret.slice(0, 6)}`);
  assert.ok(all.includes(`boardReport ${call.id.slice(0, 8)} RECEIVED -> ok`), '호출 ID 앞 8자와 단계');
}));

test('연결 코드: 관리 경로에서만 주고 가짜 토큰이다', () => withServer({}, async (t) => {
  const { code } = await t.getAdmin('/connection-code');
  assert.equal(code, `http://127.0.0.1:${t.port}/exec#${FAKE_TOKEN}`);
  assert.match(FAKE_TOKEN, /^[0-9a-f]{64}$/);
}));

// ---------- 명령줄 ----------
test('명령줄: --port 0으로 켜면 안내를 내고 요청을 받는다', async () => {
  const child = spawn(process.execPath, [new URL('./fake-board-server.mjs', import.meta.url).pathname, '--port', '0', '--redirect'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise((r) => child.on('exit', r));
  try {
    let out = '';
    const port = await new Promise((resolve, reject) => {
      child.stdout.on('data', (d) => { out += d; const m = out.match(/127\.0\.0\.1:(\d+)\/exec/); if (m) resolve(Number(m[1])); });
      child.on('exit', (c) => reject(new Error('먼저 끝남 ' + c)));
    });
    assert.ok(port > 0);
    assert.match(out, /10\.0\.2\.2/);
    assert.match(out, /adb reverse/);
    assert.ok(!out.includes(FAKE_TOKEN), '콘솔에 토큰을 찍지 않는다');
    assert.equal((await fetch(`http://127.0.0.1:${port}/exec`, { method: 'POST', body: '{}', redirect: 'manual' })).status, 302, '--redirect');
  } finally {
    child.kill('SIGINT');
    await exited;
  }
});

// ---------- 급식·학사일정(boardInfo, 이슈 #131) ----------
const gas = (t, token = FAKE_TOKEN, fn = 'boardInfo', rest = []) => t.post('/gas/call', { fn, args: [token, ...rest] });
const info = async (t, token, ...rest) => (await (await gas(t, token, 'boardInfo', rest)).json()).value;

test('가짜 NEIS 응답은 실제 NEIS 응답 모양이다(성공 head·row, 결과 없음은 최상위 RESULT)', () => {
  const meal = fakeMealResponse('20261210');
  assert.equal(meal.mealServiceDietInfo[0].head[1].RESULT.CODE, 'INFO-000');
  const row = meal.mealServiceDietInfo[1].row[0];
  assert.deepEqual(Object.keys(row).sort(), ['CAL_INFO', 'DDISH_NM', 'MLSV_YMD', 'MMEAL_SC_NM']);
  assert.match(row.DDISH_NM, /^가짜밥<br\/>가짜국 \(5\.6\)<br\/>/);
  const sched = fakeScheduleResponse('20261210');
  assert.equal(sched.SchoolSchedule[1].row[1].AA_YMD, '20261215');
  assert.deepEqual(fakeMealResponse('20261210', 'empty'), { RESULT: { CODE: 'INFO-200', MESSAGE: '해당하는 데이터가 없습니다.' } });
  assert.equal(fakeScheduleResponse('20261210', 'empty').RESULT.CODE, 'INFO-200');
  assert.ok(!JSON.stringify([meal, sched]).match(/학교|초등|중학/), '실제 학교 이름이 없다');
});

test('runShim을 켜지 않으면 화면에 google.script.run 대역이 없고 /gas/call은 거부한다', () => withServer({}, async (t) => {
  assert.ok(!(await (await fetch(t.base + '/exec?page=board')).text()).includes('/gas/call'));
  assert.equal((await gas(t)).status, 400);
}));

test('runShim: 보드 화면에만 대역이 들어가고 다른 화면·글자 응답은 그대로다', () => withServer({ runShim: true }, async (t) => {
  const board = await (await fetch(t.base + '/exec?page=board')).text();
  assert.equal(board.split('/gas/call').length, 2);
  assert.ok(board.indexOf('/gas/call') < board.indexOf('id="standby"'), '화면 스크립트보다 앞에 있다');
  assert.ok(!(await (await fetch(t.base + '/exec?page=teacher')).text()).includes('/gas/call'));
  const wrapped = await (await fetch(t.base + '/exec?page=board&wrap=iframe')).text();
  assert.ok(wrapped.includes('/gas/call'), 'iframe 안쪽 화면에도 있다');
  assert.ok(withRunShim('<body>x</body>').startsWith('<script>'), 'head가 없으면 앞에 붙인다');
}));

test('대역 스크립트: boardInfo만 있고, 성공·실패 처리기를 부른다', () => withServer({ runShim: true }, async (t) => {
  await t.admin('/neis', { configured: true });
  const win = {};
  const fetchFromPage = (path, init) => fetch(t.base + path, init); // 화면의 상대 주소 -> 가짜 서버
  new Function('window', 'fetch', RUN_SHIM.replace(/^<script>|<\/script>$/g, ''))(win, fetchFromPage);
  const run = win.google.script.run;
  assert.equal(typeof run.boardPoll, 'undefined');
  const ok = await new Promise((resolve, reject) => run.withSuccessHandler(resolve).withFailureHandler(reject).boardInfo(FAKE_TOKEN));
  assert.equal(ok.configured, true);
  const bad = await new Promise((resolve) => run.withSuccessHandler(() => resolve('success')).withFailureHandler(() => resolve('failure')).boardInfo(5));
  assert.equal(bad, 'success', '서버가 bad_token으로 답해도 성공 처리기가 받는다(실제 Apps Script와 같다)');
}));

test('boardInfo: 기본은 NEIS 설정 없음, 토큰이 틀리면 bad_token', () => withServer({ runShim: true }, async (t) => {
  assert.deepEqual(await info(t), { ok: true, configured: false, apiVersion: 1 });
  assert.deepEqual(await info(t, 'x'.repeat(64)), { ok: false, error: 'bad_token' });
  assert.deepEqual(await info(t, null), { ok: false, error: 'bad_token' });
}));

test('boardInfo: 설정을 켜면 실제 Info.js가 가짜 급식·일정을 읽어 준다', () => withServer({ runShim: true }, async (t) => {
  assert.equal((await t.admin('/neis', { configured: true })).ok, true);
  const v = await info(t);
  assert.equal(v.ok, true);
  assert.equal(v.configured, true);
  const today = v.info.ymd;
  assert.match(today, /^\d{8}$/);
  assert.deepEqual(v.info.meals.items[0].dishes.map((d) => d.name), ['가짜밥', '가짜국', '가짜반찬', '가짜과일']);
  assert.deepEqual(v.info.meals.items[0].dishes[1].allergens, [5, 6]);
  assert.equal(v.info.meals.items[0].kcal, 651);
  assert.deepEqual(v.info.events.today, ['가짜 체험학습']);
  assert.deepEqual(v.info.events.upcoming, [{ title: '가짜 방학식', dday: 5 }]);
  const st = await t.getAdmin('/state');
  assert.equal(st.infoCount, 1);
  assert.deepEqual(st.neis, { configured: true, meal: 'ok', schedule: 'ok', timetable: 'ok', schoolKind: '중학교' });
}));

test('boardInfo: 서버 시계를 옮기면 가짜 응답의 오늘도 따라간다', () => withServer({ runShim: true }, async (t) => {
  await t.admin('/clock', { setIso: '2026-12-10T01:00:00Z', freeze: true });
  await t.admin('/neis', { configured: true });
  const v = await info(t);
  assert.equal(v.info.ymd, '20261210');
  assert.deepEqual(v.info.events.upcoming, [{ title: '가짜 방학식', dday: 5 }]);
}));

test('boardInfo: 설정을 껐다 켜면 캐시를 지우고 바로 따라간다, 결과 없음·오류도 낼 수 있다', () => withServer({ runShim: true }, async (t) => {
  await t.admin('/neis', { configured: true });
  assert.equal((await info(t)).configured, true);
  await t.admin('/neis', { configured: false });
  assert.deepEqual(await info(t), { ok: true, configured: false, apiVersion: 1 });
  await t.admin('/neis', { configured: true, meal: 'empty', schedule: 'error' });
  const v = await info(t);
  assert.equal(v.info.meals.status, 'empty');
  assert.equal(v.info.events.status, 'error');
  await t.admin('/reset');
  assert.deepEqual(await info(t), { ok: true, configured: false, apiVersion: 1 }, '초기화하면 설정 없음으로 돌아간다');
  assert.equal((await t.getAdmin('/state')).infoCount, 1, '초기화는 센 횟수도 지운다');
}));

test('관리 경로 /neis: 잘못된 값은 거부한다', () => withServer({ runShim: true }, async (t) => {
  for (const body of [{ configured: 'yes' }, { meal: 'bad' }, { schedule: 3 }]) assert.equal((await t.admin('/neis', body)).error, 'bad_request');
  assert.deepEqual((await t.getAdmin('/state')).neis, { configured: false, meal: 'ok', schedule: 'ok', timetable: 'ok', schoolKind: '중학교' });
}));

test('/gas/call: boardInfo가 아닌 함수와 모양이 틀린 본문은 거부한다', () => withServer({ runShim: true }, async (t) => {
  for (const fn of ['boardPoll', 'sendCall', 'neisInfoFor_', 'constructor']) assert.equal((await gas(t, FAKE_TOKEN, fn)).status, 400);
  assert.equal((await t.post('/gas/call', 'not json')).status, 400);
  assert.equal((await t.post('/gas/call', { fn: 'boardInfo', args: 'x' })).status, 400);
  assert.equal((await fetch(t.base + '/gas/call')).status, 404);
}));

test('로그: boardInfo 호출에도 토큰·가짜 NEIS 키가 없다', () => withServer({ runShim: true }, async (t) => {
  await t.admin('/neis', { configured: true });
  await info(t); await info(t, 'y'.repeat(64));
  const all = t.lines.join('\n');
  assert.ok(all.includes('boardInfo -> configured') && all.includes('error:bad_token'));
  assert.ok(!all.includes(FAKE_TOKEN) && !all.includes('FAKEKEY'));
}));

test('공지 번호: 공지가 없으면 폴링 응답에 noticeRev가 없고, 관리 경로로 공지를 바꾸면 번호가 바뀐다 (실제 서버 코드)', () => withServer({}, async (t) => {
  const first = await t.poll();
  assert.equal(first.ok, true);
  assert.equal('noticeRev' in first, false);
  const added = await t.admin('/notice', { action: 'add', text: '가명 공지' });
  assert.equal(added.ok, true);
  const a = (await t.poll()).noticeRev;
  assert.match(a, /^[0-9A-Za-z]{1,32}$/);
  assert.equal((await t.poll()).noticeRev, a, '바뀌지 않으면 같은 번호');
  await t.admin('/notice', { action: 'remove', id: added.notices[0].id });
  const b = (await t.poll()).noticeRev;
  assert.notEqual(b, a);
  assert.ok(!JSON.stringify(await t.poll()).includes('가명 공지'), '폴링 응답에 공지 글자는 없다');
}));

// ---------- 가짜 시간표·학교급 (이슈 #138) ----------
const TT_URL = (endpoint, over = {}) => { const q = new URLSearchParams({ KEY: FAKE_NEIS_KEY, Type: 'json', pIndex: '1', pSize: '200', ATPT_OFCDC_SC_CODE: 'X99', SD_SCHUL_CODE: '7654321', TI_FROM_YMD: '20261214', TI_TO_YMD: '20261218', GRADE: '1', CLASS_NM: '2', ...over }); return `https://open.neis.go.kr/hub/${endpoint}?${q}`; };

test('가짜 시간표는 실제 NEIS 응답 모양이다(head INFO-000 + row, 월~금, 결과 없음은 최상위 INFO-200)', () => {
  const r = fakeTimetableResponse(TT_URL('misTimetable'));
  assert.deepEqual(Object.keys(r), ['misTimetable']);
  assert.equal(r.misTimetable[0].head[1].RESULT.CODE, 'INFO-000');
  const rows = r.misTimetable[1].row;
  assert.equal(r.misTimetable[0].head[0].list_total_count, rows.length);
  assert.equal(rows.length, FAKE_PERIODS_PER_DAY.reduce((a, b) => a + b, 0));
  assert.deepEqual(Object.keys(rows[0]).sort(), ['ALL_TI_YMD', 'ATPT_OFCDC_SC_CODE', 'AY', 'CLASS_NM', 'DGHT_CRSE_SC_NM', 'GRADE', 'ITRT_CNTNT', 'PERIO', 'SCHUL_NM', 'SD_SCHUL_CODE', 'SEM']);
  assert.deepEqual([...new Set(rows.map((x) => x.ALL_TI_YMD))], ['20261214', '20261215', '20261216', '20261217', '20261218']);
  assert.equal(rows.filter((x) => x.ALL_TI_YMD === '20261218').length, 4, '금요일은 4교시(빈 칸이 생긴다)');
  assert.ok(rows.every((x) => x.GRADE === '1' && x.CLASS_NM === '2' && /^가짜/.test(x.ITRT_CNTNT)));
  assert.equal(rows[0].ITRT_CNTNT, fakeSubject(1, 2, 0, 1));
  assert.notEqual(fakeSubject(1, 1, 0, 1), fakeSubject(1, 2, 0, 1), '학급이 다르면 과목도 다르다');
  for (const part of ['empty']) assert.deepEqual(fakeTimetableResponse(TT_URL('misTimetable'), '중학교', part), { RESULT: { CODE: 'INFO-200', MESSAGE: '해당하는 데이터가 없습니다.' } });
  assert.equal(fakeTimetableResponse(TT_URL('misTimetable'), '중학교', 'error').RESULT.CODE, 'ERROR-500');
  assert.equal(fakeTimetableResponse(TT_URL('misTimetable', { TI_FROM_YMD: '20261219', TI_TO_YMD: '20261220' })).RESULT.CODE, 'INFO-200', '주말만 있는 기간은 결과 없음');
  const page2 = fakeTimetableResponse(TT_URL('misTimetable', { pSize: '10', pIndex: '2' }));
  assert.equal(page2.misTimetable[1].row.length, 10, '쪽을 나눠 줄 수 있다');
  assert.equal(page2.misTimetable[0].head[0].list_total_count, 24);
});

test('가짜 시간표: 학교급과 다른 주소는 결과 없음(실제 NEIS처럼)', () => {
  for (const [kind, endpoint] of [['초등학교', 'elsTimetable'], ['중학교', 'misTimetable'], ['고등학교', 'hisTimetable'], ['특수학교', 'spsTimetable']]) {
    assert.ok(fakeTimetableResponse(TT_URL(endpoint), kind)[endpoint], kind);
    assert.equal(fakeTimetableResponse(TT_URL('misTimetable'), kind === '중학교' ? '고등학교' : kind).RESULT?.CODE, 'INFO-200');
  }
  assert.equal(fakeTimetableResponse(TT_URL('misTimetable'), '유치원').RESULT.CODE, 'INFO-200');
});

test('가짜 학교기본정보는 schoolInfo 모양이다', () => {
  const r = fakeSchoolInfoResponse('고등학교');
  assert.equal(r.schoolInfo[0].head[1].RESULT.CODE, 'INFO-000');
  assert.equal(r.schoolInfo[1].row[0].SCHUL_KND_SC_NM, '고등학교');
  assert.match(r.schoolInfo[1].row[0].SD_SCHUL_CODE, /^\d{7}$/);
});

test('boardInfo: 학급을 넘기면 실제 Info.js가 학교급을 조회하고 그 학급의 주간 시간표를 만든다', () => withServer({ runShim: true }, async (t) => {
  await t.admin('/clock', { setIso: '2026-12-16T03:00:00Z', freeze: true }); // 수요일
  await t.admin('/neis', { configured: true });
  const v = await info(t, FAKE_TOKEN, 1, 2, 0);
  assert.equal(v.ok, true);
  const tt = v.info.timetable;
  assert.equal(tt.status, 'ok');
  assert.equal(tt.weekStartYmd, '20261214');
  assert.equal(tt.days.length, 5);
  assert.deepEqual(tt.days.map((d) => d.periods.length), FAKE_PERIODS_PER_DAY);
  assert.equal(tt.days[2].periods[0].subject, fakeSubject(1, 2, 2, 1));
  const st = await t.getAdmin('/state');
  assert.deepEqual(st.neisFetch, { schoolInfo: 1, timetable: 1 }, '학교급 조회 한 번, 시간표 한 번(미리 저장된 학교급이 없었다)');
  await info(t, FAKE_TOKEN, 1, 2, 0);
  assert.deepEqual((await t.getAdmin('/state')).neisFetch, { schoolInfo: 1, timetable: 1 }, '캐시: 같은 학급·주는 다시 부르지 않는다');
  const other = await info(t, FAKE_TOKEN, 3, 4, 0);
  assert.equal(other.info.timetable.days[0].periods[0].subject, fakeSubject(3, 4, 0, 1));
  assert.deepEqual((await t.getAdmin('/state')).neisFetch, { schoolInfo: 1, timetable: 2 }, '학급이 다르면 시간표만 새로 받고 학교급은 저장된 값을 쓴다');
  const next = await info(t, FAKE_TOKEN, 1, 2, 1);
  assert.equal(next.info.timetable.weekStartYmd, '20261221', '다음 주 요청');
}));

test('boardInfo: 주말은 다음 주가 기본이다(서버 시계를 토요일로)', () => withServer({ runShim: true }, async (t) => {
  await t.admin('/clock', { setIso: '2026-12-19T03:00:00Z', freeze: true });
  await t.admin('/neis', { configured: true });
  const v = await info(t, FAKE_TOKEN, 1, 1, 0);
  assert.equal(v.info.ymd, '20261219');
  assert.equal(v.info.timetable.weekStartYmd, '20261221');
}));

test('boardInfo: weekOffset은 기본 주 기준 정수(음수=지난 주)이고 -26~26 밖·정수가 아닌 값은 기본 주다', () => withServer({ runShim: true }, async (t) => {
  await t.admin('/clock', { setIso: '2026-12-16T03:00:00Z', freeze: true }); // 수요일: 기본 주 12/14
  await t.admin('/neis', { configured: true });
  const week = async (w) => { const v = await info(t, FAKE_TOKEN, 1, 2, w); return [v.info.timetable.weekStartYmd, v.info.timetable.weekOffset]; };
  assert.deepEqual(await week(-1), ['20261207', -1], '지난 주');
  assert.deepEqual(await week(-2), ['20261130', -2]);
  assert.deepEqual(await week(2), ['20261228', 2]);
  assert.deepEqual(await week(26), ['20270614', 26]);
  assert.deepEqual(await week(-26), ['20260615', -26]);
  for (const bad of [27, -27, 1.5, '1', null]) assert.deepEqual(await week(bad), ['20261214', 0], String(bad));
  const past = await info(t, FAKE_TOKEN, 1, 2, -1);
  assert.equal(past.info.timetable.status, 'ok');
  assert.equal(past.info.timetable.days[0].ymd, '20261207');
}));

test('boardInfo: 시간표 결과 없음·오류와 지원하지 않는 학교급은 시간표만 숨고 급식·일정은 그대로다', () => withServer({ runShim: true }, async (t) => {
  await t.admin('/clock', { setIso: '2026-12-16T03:00:00Z', freeze: true });
  await t.admin('/neis', { configured: true, timetable: 'empty' });
  let v = await info(t, FAKE_TOKEN, 1, 1, 0);
  assert.equal(v.info.timetable.status, 'empty');
  assert.equal(v.info.meals.status, 'ok');
  await t.admin('/neis', { timetable: 'error' });
  v = await info(t, FAKE_TOKEN, 1, 1, 0);
  assert.equal(v.info.timetable.status, 'error');
  assert.equal(v.info.events.status, 'ok');
  await t.admin('/neis', { timetable: 'ok', schoolKind: '유치원' });
  v = await info(t, FAKE_TOKEN, 1, 1, 0);
  assert.equal(v.info.timetable.status, 'unsupported');
  await t.admin('/neis', { schoolKind: '고등학교' });
  v = await info(t, FAKE_TOKEN, 1, 1, 0);
  assert.equal(v.info.timetable.status, 'ok', '학교급을 바꾸면 저장된 학교급·캐시를 지우고 새 주소로 간다');
}));

test('관리 경로 /neis: 시간표·학교급의 잘못된 값은 거부하고, 모든 학교급 이름을 받는다', () => withServer({ runShim: true }, async (t) => {
  for (const body of [{ timetable: 'bad' }, { timetable: 1 }, { schoolKind: '대학교' }, { schoolKind: 3 }]) assert.equal((await t.admin('/neis', body)).error, 'bad_request');
  for (const kind of SCHOOL_KINDS) assert.equal((await t.admin('/neis', { schoolKind: kind })).ok, true);
}));

test('공지: 학급 대상 공지는 그 학급에게만, 학교 공통은 모두에게 간다 (boardInfo에 학급을 넘길 때)', () => withServer({ runShim: true }, async (t) => {
  await t.admin('/notice', { action: 'add', text: '가짜 1-1 안내', grade: 1, class: 1 });
  await t.admin('/notice', { action: 'add', text: '가짜 2-3 안내', grade: 2, class: 3 });
  await t.admin('/notice', { action: 'add', text: '가짜 전교 안내' });
  const texts = async (...a) => ((await info(t, FAKE_TOKEN, ...a)).notices ?? []).map((n) => n.text).sort();
  assert.deepEqual(await texts(1, 1, 0), ['가짜 1-1 안내', '가짜 전교 안내']);
  assert.deepEqual(await texts(2, 3, 0), ['가짜 2-3 안내', '가짜 전교 안내']);
  assert.deepEqual(await texts(), ['가짜 전교 안내'], '학급을 안 넘기면 학교 공통만');
}));

test('로그·응답: 시간표·학교급 조회에도 토큰과 가짜 NEIS 키가 새지 않는다', () => withServer({ runShim: true }, async (t) => {
  await t.admin('/neis', { configured: true });
  const v = await info(t, FAKE_TOKEN, 1, 1, 0);
  const all = t.lines.join('\n') + JSON.stringify(v);
  assert.ok(!all.includes(FAKE_TOKEN) && !all.includes(FAKE_NEIS_KEY));
}));

test('관리: 종 시간(/admin/bells)은 검사를 거쳐 저장 모양으로 들어가고 지우면 사라진다', () => withServer({}, async (t) => {
  assert.equal((await t.admin('/bells', { periods: [{ start: '09:00', end: '08:00' }] })).error, 'bad_request');
  const good = [['09:00', '09:40'], ['09:45', '10:25'], ['10:30', '11:10'], ['11:15', '11:55'], ['12:00', '12:40']].map(([start, end]) => ({ start, end }));
  const ok = await t.admin('/bells', { periods: good });
  assert.equal(ok.ok, true);
  assert.equal(ok.bells.periods[1].start, '09:45');
  assert.equal((await t.admin('/bells', { clear: true })).bells, null);
}));
