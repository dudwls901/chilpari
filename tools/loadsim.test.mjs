// 부하 시뮬레이터(tools/loadsim.mjs)를 시험한다 (이슈 #74).
// 대상은 가짜 보드 서버와 이 파일이 여는 루프백 서버뿐이다. 실제 서버에는 붙지 않는다.
// 기다릴 때는 짧은 sleep 대신 실행이 끝나기를 기다린다(실행 시간은 단계 길이로 정해진다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  HARD, DEFAULTS, CONFIRM_ENV, TOKEN_ENV, classifyTarget, checkTargetGuard, resolveOptions, createRng, jitteredInterval, startOffset,
  buildPlan, percentile, summarize, evaluateAbort, classifyResponse, createRateLimiter, runLoad, parseArgs, main,
} from './loadsim.mjs';
import { createFakeBoardServer, FAKE_TOKEN } from './fake-board-server.mjs';

const okOptions = (over = {}, kind = 'fake') => {
  const r = resolveOptions({ stages: [2], stageSec: 0.4, intervalSec: 0.05, jitterPct: 20, maxRatePerSec: 15, ...over }, kind);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.options;
};

async function withFake(options, fn) {
  const fake = createFakeBoardServer({ log: () => {}, ...options });
  const port = await fake.listen(0);
  const base = `http://127.0.0.1:${port}`;
  const admin = async (p, body) => (await fetch(`${base}/admin${p}`, { method: 'POST', body: JSON.stringify(body ?? {}) })).json();
  const state = async () => (await fetch(`${base}/admin/state`)).json();
  try { await fn({ base, url: `${base}/exec`, admin, state, fake }); } finally { await fake.close(); }
}

// 요청 수를 세는 작은 루프백 서버. handler(req, res, count)를 바꿔 낄 수 있다.
async function withCounter(handler, fn) {
  const seen = { count: 0 };
  const server = http.createServer((req, res) => { seen.count++; req.resume(); handler(req, res, seen); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/exec`;
  try { await fn({ url, seen }); } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
}

const runOn = (url, options, extra = {}) => runLoad({ target: { url, kind: 'loopback' }, token: FAKE_TOKEN, options, grade: 1, classNo: 1, ...extra });

const capture = () => { const out = { stdout: '', stderr: '' }; return { out, io: { stdout: (s) => { out.stdout += s; }, stderr: (s) => { out.stderr += s; } } }; };

// ---------- 대상 안전장치 ----------
const ENV_OK = { [CONFIRM_ENV]: 'yes' };
for (const [name, input, expected] of [
  ['대상 없음 = 가짜 서버', { target: undefined }, { ok: true, kind: 'fake' }],
  ['127.0.0.1', { target: 'http://127.0.0.1:8787/exec' }, { ok: true, kind: 'loopback' }],
  ['localhost', { target: 'http://localhost:8787/exec' }, { ok: true, kind: 'loopback' }],
  ['IPv6 루프백', { target: 'http://[::1]:8787/exec' }, { ok: true, kind: 'loopback' }],
  ['127.x 다른 끝자리', { target: 'http://127.5.6.7/exec' }, { ok: true, kind: 'loopback' }],
  ['실서버 + 표시 둘 다 없음', { target: 'https://example.invalid/exec' }, { ok: false, reason: 'missing_risk_flag' }],
  ['실서버 + 플래그만', { target: 'https://example.invalid/exec', riskFlag: true }, { ok: false, reason: 'missing_env_confirm' }],
  ['실서버 + 환경 변수만', { target: 'https://example.invalid/exec', env: ENV_OK }, { ok: false, reason: 'missing_risk_flag' }],
  ['실서버 + 환경 변수 값이 yes가 아님', { target: 'https://example.invalid/exec', riskFlag: true, env: { [CONFIRM_ENV]: '1' } }, { ok: false, reason: 'missing_env_confirm' }],
  ['실서버 + 둘 다 있어도 http는 거부', { target: 'http://example.invalid/exec', riskFlag: true, env: ENV_OK }, { ok: false, reason: 'external_needs_https' }],
  ['실서버 + 둘 다 + https', { target: 'https://example.invalid/exec', riskFlag: true, env: ENV_OK }, { ok: true, kind: 'external' }],
  ['이름 끝에 붙여 속이기', { target: 'https://127.0.0.1.example.invalid/exec' }, { ok: false, reason: 'missing_risk_flag' }],
  ['localhost로 시작하는 다른 이름', { target: 'https://localhost.example.invalid/exec' }, { ok: false, reason: 'missing_risk_flag' }],
  ['사용자 정보로 속이기', { target: 'http://127.0.0.1@example.invalid/exec' }, { ok: false, reason: 'bad_target' }],
  ['0.0.0.0은 루프백이 아님', { target: 'https://0.0.0.0:8787/exec' }, { ok: false, reason: 'missing_risk_flag' }],
  ['주소가 아님', { target: 'not a url' }, { ok: false, reason: 'bad_target' }],
  ['http가 아닌 규약', { target: 'file:///tmp/x' }, { ok: false, reason: 'bad_target' }],
]) {
  test(`대상 검사: ${name}`, () => assert.deepEqual(checkTargetGuard({ env: {}, ...input }), expected));
}

test('classifyTarget: 루프백 판정은 파서가 낸 호스트 이름만 본다', () => {
  assert.equal(classifyTarget('http://127.0.0.1:9/x').kind, 'loopback');
  assert.equal(classifyTarget('https://script.google.com/macros/s/x/exec').kind, 'external');
});

// ---------- 값 검사와 상한 ----------
for (const [name, input, kind, bad] of [
  ['보드 수가 상한 초과', { stages: [1, HARD.maxBoards + 1] }, 'fake', 'stages'],
  ['단계가 줄어듦', { stages: [6, 3] }, 'fake', 'stages_not_ascending'],
  ['단계가 너무 많음', { stages: Array.from({ length: HARD.maxStages + 1 }, (_, i) => i + 1) }, 'fake', 'stages'],
  ['초당 요청 상한 초과', { maxRatePerSec: HARD.maxRatePerSec + 1 }, 'fake', 'maxRatePerSec'],
  ['전체 시간 상한 초과', { maxDurationSec: HARD.maxDurationSec + 1 }, 'fake', 'maxDurationSec'],
  ['요청 수 상한 초과', { maxRequests: HARD.maxRequests + 1 }, 'fake', 'maxRequests'],
  ['계획이 전체 시간보다 김', { stages: [1, 2, 3], stageSec: 100, maxDurationSec: 200 }, 'fake', 'plan_exceeds_maxDurationSec'],
  ['실서버에는 1초보다 촘촘한 간격 금지', { intervalSec: 0.5 }, 'external', 'intervalSec_too_small'],
  ['지터 상한', { jitterPct: 80 }, 'fake', 'jitterPct'],
  ['숫자가 아님', { stageSec: Number.NaN }, 'fake', 'stageSec'],
]) {
  test(`값 검사: ${name}`, () => {
    const r = resolveOptions(input, kind);
    assert.equal(r.ok, false);
    assert.ok(r.errors.includes(bad), r.errors.join());
  });
}

test('기본값은 상한 안이고 설계(1,3,6,12,23대, 2분, 약 10분)와 같다', () => {
  const r = resolveOptions({}, 'external');
  assert.equal(r.ok, true);
  assert.deepEqual(r.options.stages, [1, 3, 6, 12, 23]);
  assert.equal(r.options.stageMs, 120000);
  assert.equal(buildPlan(r.options).totalSeconds, 600);
  assert.ok(DEFAULTS.maxRatePerSec <= HARD.maxRatePerSec);
});

// ---------- 지터, 통계, 중단 조건 ----------
test('지터: 같은 시드는 같은 수열이고 범위 안이다', () => {
  const seq = (seed) => { const r = createRng(seed); return Array.from({ length: 200 }, () => jitteredInterval(3000, 20, r)); };
  assert.deepEqual(seq(782), seq(782));
  assert.notDeepEqual(seq(782), seq(783));
  const all = seq(1);
  assert.ok(all.every((v) => v >= 2400 && v <= 3600), '±20% 안');
  assert.ok(Math.min(...all) < 2700 && Math.max(...all) > 3300, '실제로 흩어진다');
  const rng = createRng(5);
  const offs = Array.from({ length: 100 }, () => startOffset(3000, rng));
  assert.ok(offs.every((v) => v >= 0 && v < 3000));
  assert.ok(new Set(offs).size > 50, '시작 시각이 고르게 흩어진다');
  assert.equal(jitteredInterval(3000, 0, createRng(1)), 3000);
});

test('백분위수·집계: 알려진 값', () => {
  const xs = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(xs, 50), 50);
  assert.equal(percentile(xs, 95), 95);
  assert.equal(percentile([], 95), null);
  const s = summarize([{ ms: 10, ok: true, code: 'ok' }, { ms: 30, ok: false, code: 'busy' }, { ms: 20, ok: false, code: 'busy' }, { ms: 40, ok: true, code: 'ok' }]);
  assert.deepEqual({ n: s.n, fail: s.fail, errorRate: s.errorRate, medianMs: s.medianMs, p95Ms: s.p95Ms, maxMs: s.maxMs, errors: s.errors }, { n: 4, fail: 2, errorRate: 0.5, medianMs: 20, p95Ms: 40, maxMs: 40, errors: { busy: 2 } });
  assert.equal(summarize([]).medianMs, null);
});

const th = { abortErrorRate: 0.05, abortP95Ms: 1000, abortMinSamples: 20 };
const mk = (n, over = {}) => Array.from({ length: n }, (_, i) => ({ ms: 100, ok: true, code: 'ok', ...(over.at?.(i) ?? {}) }));
for (const [name, samples, expected] of [
  ['표본이 모자라면 비율을 보지 않는다', mk(10, { at: () => ({ ok: false, code: 'busy' }) }), { abort: false }],
  ['오류율이 넘으면 중단', mk(40, { at: (i) => (i < 4 ? { ok: false, code: 'busy' } : {}) }), { abort: true, reason: 'error_rate' }],
  ['오류율이 경계(5%)면 계속', mk(40, { at: (i) => (i < 2 ? { ok: false, code: 'busy' } : {}) }), { abort: false }],
  ['p95가 넘으면 중단', mk(40, { at: (i) => (i < 4 ? { ms: 5000 } : {}) }), { abort: true, reason: 'p95' }],
  ['p95가 경계면 계속', mk(40, { at: () => ({ ms: 1000 }) }), { abort: false }],
  ['할당량 문구는 표본이 적어도 즉시 중단', mk(1, { at: () => ({ ok: false, code: 'quota_text' }) }), { abort: true, reason: 'quota_text' }],
  ['정상', mk(40), { abort: false }],
]) {
  test(`중단 조건: ${name}`, () => assert.deepEqual(evaluateAbort(samples, th), expected));
}

for (const [name, args, expected] of [
  ['정상 JSON', [200, 'application/json', '{"ok":true,"calls":[]}'], { ok: true, code: 'ok' }],
  ['서버 오류 코드', [200, 'application/json', '{"ok":false,"error":"busy"}'], { ok: false, code: 'busy' }],
  ['이상한 오류 값은 모양이 틀리면 버린다', [200, 'application/json', '{"ok":false,"error":"토큰 abc 이름"}'], { ok: false, code: 'unknown_error' }],
  ['HTML 오류 화면', [200, 'text/html', '<html>오류</html>'], { ok: false, code: 'html' }],
  ['JSON 아님', [200, 'text/plain', 'x'], { ok: false, code: 'bad_json' }],
  ['429', [429, 'text/plain', ''], { ok: false, code: 'http_429' }],
  ['500', [500, 'text/html', 'x'], { ok: false, code: 'http_500' }],
  ['한국어 할당량 문구', [200, 'text/html', '<div>하루 할당량을 초과했습니다</div>'], { ok: false, code: 'quota_text' }],
  ['영어 과다 호출 문구', [200, 'text/html', 'Service invoked too many times in a short time'], { ok: false, code: 'quota_text' }],
]) {
  test(`응답 분류: ${name}`, () => {
    const r = classifyResponse(...args);
    assert.equal(r.ok, expected.ok);
    assert.equal(r.code, expected.code);
  });
}

// ---------- 속도 상한 (가짜 시계, 기다리지 않는다) ----------
test('속도 상한: 가짜 시계에서 초당 maxPerSec를 넘기지 않는다', async () => {
  let t = 0;
  const starts = [];
  const lim = createRateLimiter({ maxPerSec: 10, now: () => t, sleep: async (ms) => { t += ms; } });
  for (let i = 0; i < 50; i++) { await lim.acquire(); starts.push(t); }
  for (let i = 10; i < starts.length; i++) assert.ok(starts[i] - starts[i - 10] >= 1000 - 1e-6, `${i}번째가 너무 빠름`);
  assert.ok(starts.at(-1) >= 4900);
});

test('속도 상한: 오래 쉬었다 와도 한꺼번에 몰아 보내지 못한다', async () => {
  let t = 0;
  const starts = [];
  const lim = createRateLimiter({ maxPerSec: 5, now: () => t, sleep: async (ms) => { t += ms; } });
  await lim.acquire(); t += 60000;
  for (let i = 0; i < 10; i++) { await lim.acquire(); starts.push(t); }
  for (let i = 5; i < starts.length; i++) assert.ok(starts[i] - starts[i - 5] >= 1000 - 1e-6);
});

// ---------- 가짜 서버에 실제로 돌리기 ----------
test('가짜 서버: 호출 없는 구간은 폴링만, 호출이 있으면 poll_calls와 보고가 따로 잡힌다', () => withFake({}, async (f) => {
  const cls = (await f.state()).classes[0];
  const options = okOptions({ stages: [2], stageSec: 0.5, intervalSec: 0.04 });
  const quiet = await runLoad({ target: { url: f.url, kind: 'fake' }, token: FAKE_TOKEN, options, grade: cls.grade, classNo: cls.class });
  assert.equal(quiet.aborted, null);
  assert.ok(quiet.total.byKind.poll_empty.n >= 5);
  assert.equal(quiet.total.byKind.report.n, 0);
  assert.equal(quiet.total.all.fail, 0);

  await f.admin('/reset');
  const withCalls = await runLoad({
    target: { url: f.url, kind: 'fake' }, token: FAKE_TOKEN, options, grade: cls.grade, classNo: cls.class,
    onStageStart: async () => { for (let n = 1; n <= 2; n++) await f.admin('/seed', { grade: cls.grade, class: cls.class, type: 'STUDENT', number: n, message: '시험', place: '' }); },
  });
  assert.equal(withCalls.aborted, null);
  assert.ok(withCalls.total.byKind.poll_calls.n >= 2, '두 보드가 호출을 받는다');
  const reports = (await (await fetch(`${f.base}/admin/reports`)).json()).reports;
  assert.equal(withCalls.total.byKind.report.n, reports.length, '서버가 받은 보고 수와 같다');
  assert.ok(reports.every((r) => r.outcome.startsWith('ok:')), '보고는 실제 호출 ID라 not_found가 아니다');
}));

test('가짜 서버: 302 모드에서도 돈다', () => withFake({ redirect: true }, async (f) => {
  const cls = (await f.state()).classes[0];
  const r = await runLoad({ target: { url: f.url, kind: 'fake' }, token: FAKE_TOKEN, options: okOptions({ stageSec: 0.3, stages: [1] }), grade: cls.grade, classNo: cls.class });
  assert.equal(r.aborted, null);
  assert.ok(r.total.all.n >= 3);
  assert.equal(r.total.all.fail, 0);
}));

test('주입한 지연이 응답 시간 분포에 나타난다', () => withFake({}, async (f) => {
  await f.admin('/delay', { ms: 60 });
  const cls = (await f.state()).classes[0];
  const r = await runLoad({ target: { url: f.url, kind: 'fake' }, token: FAKE_TOKEN, options: okOptions({ stages: [1], stageSec: 0.5, intervalSec: 0.02 }), grade: cls.grade, classNo: cls.class });
  assert.ok(r.total.all.n >= 3);
  assert.ok(r.total.all.medianMs >= 55, `median ${r.total.all.medianMs}`);
  assert.ok(r.total.all.maxMs >= r.total.all.p95Ms && r.total.all.p95Ms >= r.total.all.medianMs);
}));

test('주입한 실패: 오류율이 넘으면 그때까지의 집계만 남기고 멈춘다', () => withFake({}, async (f) => {
  await f.admin('/inject', { kind: 'busy', times: null, action: 'boardPoll' });
  const cls = (await f.state()).classes[0];
  const options = okOptions({ stages: [2, 4], stageSec: 30, maxDurationSec: 100, abortMinSamples: 5, intervalSec: 0.03 });
  const r = await runLoad({ target: { url: f.url, kind: 'fake' }, token: FAKE_TOKEN, options, grade: cls.grade, classNo: cls.class });
  assert.deepEqual(r.aborted, { stage: 1, reason: 'error_rate' });
  assert.equal(r.stages.length, 1, '다음 단계로 올리지 않는다');
  assert.ok(r.elapsedSec < 10, '30초 단계를 기다리지 않고 멈춘다');
  assert.equal(r.total.all.errors.busy, r.total.all.fail);
  assert.ok(r.total.all.fail >= 1);
}));

test('주입한 HTML 오류 화면은 html 코드로만 남는다', () => withFake({}, async (f) => {
  await f.admin('/inject', { kind: 'html', times: null });
  const cls = (await f.state()).classes[0];
  const r = await runLoad({ target: { url: f.url, kind: 'fake' }, token: FAKE_TOKEN, options: okOptions({ stages: [1], stageSec: 5, maxDurationSec: 10, abortMinSamples: 3, intervalSec: 0.02 }), grade: cls.grade, classNo: cls.class });
  assert.equal(r.aborted?.reason, 'error_rate');
  assert.ok(r.total.all.errors.html >= 3);
  assert.doesNotMatch(JSON.stringify(r), /오류가 발생했습니다/);
}));

test('p95가 넘으면 멈춘다', () => withFake({}, async (f) => {
  await f.admin('/delay', { ms: 80 });
  const cls = (await f.state()).classes[0];
  const r = await runLoad({ target: { url: f.url, kind: 'fake' }, token: FAKE_TOKEN, options: okOptions({ stages: [1], stageSec: 10, maxDurationSec: 20, abortP95Ms: 30, abortMinSamples: 3, intervalSec: 0.02 }), grade: cls.grade, classNo: cls.class });
  assert.equal(r.aborted?.reason, 'p95');
}));

test('시간 초과 요청은 timeout 코드로 센다', () => withFake({}, async (f) => {
  await f.admin('/inject', { kind: 'hang', times: null, action: 'boardPoll' });
  const cls = (await f.state()).classes[0];
  const r = await runLoad({ target: { url: f.url, kind: 'fake' }, token: FAKE_TOKEN, options: okOptions({ stages: [1], stageSec: 0.6, timeoutMs: 100, abortMinSamples: 1000, intervalSec: 0.02 }), grade: cls.grade, classNo: cls.class });
  assert.ok(r.total.all.errors.timeout >= 2, JSON.stringify(r.total.all.errors));
}));

test('할당량 문구를 받으면 즉시 멈춘다 (루프백 서버가 흉내)', () => withCounter((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<div>Service invoked too many times for one day: urlfetch.</div>');
}, async ({ url, seen }) => {
  const r = await runOn(url, okOptions({ stages: [3], stageSec: 30, maxDurationSec: 60, intervalSec: 0.02 }));
  assert.deepEqual(r.aborted, { stage: 1, reason: 'quota_text' });
  assert.ok(seen.count <= 6, `멈춘 뒤 더 보내지 않는다 (${seen.count})`);
  assert.equal(r.total.all.errors.quota_text >= 1, true);
  assert.doesNotMatch(JSON.stringify(r), /urlfetch|Service invoked/);
}));

test('전체 요청 수 상한이 지켜진다', () => withFake({}, async (f) => {
  const cls = (await f.state()).classes[0];
  const r = await runLoad({ target: { url: f.url, kind: 'fake' }, token: FAKE_TOKEN, options: okOptions({ stages: [3], stageSec: 5, maxDurationSec: 10, maxRequests: 7, intervalSec: 0.02 }), grade: cls.grade, classNo: cls.class });
  assert.equal(r.aborted?.reason, 'max_requests');
  assert.equal(r.requestsSent, 7);
  assert.equal((await f.state()).pollCount, 7);
}));

test('전체 시간 상한이 지켜진다', () => withFake({}, async (f) => {
  const cls = (await f.state()).classes[0];
  const options = { ...okOptions({ stages: [2], stageSec: 20, maxDurationSec: 30, intervalSec: 0.02 }), maxDurationSec: 0.25 }; // 값 검사 뒤에 줄여 단계보다 짧게 한다
  const r = await runLoad({ target: { url: f.url, kind: 'fake' }, token: FAKE_TOKEN, options, grade: cls.grade, classNo: cls.class });
  assert.equal(r.aborted?.reason, 'max_duration');
  assert.ok(r.elapsedSec < 5);
}));

test('초당 요청 상한이 실제 전송에도 걸려 있다', () => withFake({}, async (f) => {
  const cls = (await f.state()).classes[0];
  const t0 = performance.now();
  const options = okOptions({ stages: [6], stageSec: 1, maxRatePerSec: 5, intervalSec: 0.01 });
  const r = await runLoad({ target: { url: f.url, kind: 'fake' }, token: FAKE_TOKEN, options, grade: cls.grade, classNo: cls.class });
  const secs = (performance.now() - t0) / 1000;
  assert.ok(r.requestsSent <= 5 * secs + 2, `${r.requestsSent}건 / ${secs}초`);
  assert.ok(r.requestsSent >= 3);
}));

test('지터: 보드들의 시작이 한꺼번에 몰리지 않는다', () => withCounter((req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true,"calls":[],"cursor":0}'); }, async ({ url }) => {
  const times = [];
  const fetchImpl = (u, init) => { times.push(performance.now()); return fetch(u, init); };
  await runOn(url, okOptions({ stages: [8], stageSec: 0.3, intervalSec: 0.3, jitterPct: 0, maxRatePerSec: 15 }), { fetchImpl });
  const firsts = times.slice(0, 8);
  assert.ok(Math.max(...firsts) - Math.min(...firsts) > 60, '시작 시각이 흩어져 있다');
}));

test('302가 루프백 밖으로 나가면 따라가지 않는다', () => withCounter((req, res) => {
  res.writeHead(302, { Location: 'https://example.invalid/macros/echo' });
  res.end();
}, async ({ url }) => {
  const calls = [];
  const fetchImpl = (u, init) => { calls.push(String(u)); return fetch(u, init); };
  const r = await runOn(url, okOptions({ stages: [1], stageSec: 5, maxDurationSec: 10, abortMinSamples: 2, intervalSec: 0.02 }), { fetchImpl });
  assert.ok(r.total.all.errors.redirect_blocked >= 2);
  assert.ok(calls.every((c) => c.startsWith('http://127.0.0.1')), '바깥 주소로는 요청하지 않았다');
}));

// ---------- 명령줄 ----------
test('명령줄: 실서버는 표시 없이는 요청 한 번 없이 거부한다', async () => {
  for (const [args, env] of [
    [['--target', 'https://example.invalid/exec'], {}],
    [['--target', 'https://example.invalid/exec', '--i-understand-quota-risk'], {}],
    [['--target', 'https://example.invalid/exec'], ENV_OK],
  ]) {
    const { out, io } = capture();
    let readCalled = false;
    const code = await main(args, { env: { ...env, [TOKEN_ENV]: 'x' }, ...io, readToken: async () => { readCalled = true; return 'x'; } });
    assert.equal(code, 3);
    assert.equal(out.stdout, '');
    assert.equal(readCalled, false);
    assert.match(out.stderr, /거부/);
    assert.doesNotMatch(out.stderr, /example\.invalid/, '주소를 되풀이하지 않는다');
  }
});

test('명령줄: --dry-run은 계획만 찍고 어디에도 요청하지 않는다', () => withCounter((req, res) => { res.writeHead(200); res.end('{}'); }, async ({ url, seen }) => {
  for (const args of [['--dry-run'], ['--dry-run', '--target', url], ['--dry-run', '--target', 'https://example.invalid/exec']]) {
    const { out, io } = capture();
    const code = await main(args, { env: {}, ...io });
    assert.equal(code, 0);
    const doc = JSON.parse(out.stdout);
    assert.equal(doc.dryRun, true);
    assert.equal(doc.stages, undefined);
    assert.equal(doc.plan.stages.length, 5);
  }
  assert.equal(seen.count, 0);
}));

test('명령줄: 토큰을 인자로 받는 길은 없다', async () => {
  assert.deepEqual(parseArgs(['--token', 'abc']), { error: 'token_arg_forbidden' });
  assert.deepEqual(parseArgs(['--token=abc']), { error: 'token_arg_forbidden' });
  const { out, io } = capture();
  assert.equal(await main(['--token', 'SECRET-IN-ARGS'], { env: {}, ...io }), 2);
  assert.doesNotMatch(out.stderr + out.stdout, /SECRET-IN-ARGS/);
});

test('명령줄: 상한을 넘는 값은 실행하지 않는다', async () => {
  const { out, io } = capture();
  assert.equal(await main(['--max-rate', '1000'], { env: {}, ...io }), 2);
  assert.match(out.stderr, /maxRatePerSec/);
  assert.equal(await main(['--stages', '1,99'], { env: {}, ...io }), 2);
});

test('명령줄: 토큰·주소·호출 내용이 출력과 결과 파일에 없다', async () => {
  const SENTINEL = 'abcdef0123456789'.repeat(4); // 64자리 16진 가짜 토큰
  const dir = mkdtempSync(path.join(tmpdir(), 'loadsim-'));
  try {
    await withFake({ token: SENTINEL }, async (f) => {
      const cls = (await f.state()).classes[0];
      for (const mode of ['env', 'stdin']) {
        await f.admin('/seed', { grade: cls.grade, class: cls.class, type: 'STUDENT', number: 1, message: '비밀문장', place: '' });
        const outFile = path.join(dir, `${mode}.json`);
        const { out, io } = capture();
        const args = ['--target', f.url, '--grade', String(cls.grade), '--class', String(cls.class), '--stages', '2', '--stage-sec', '0.3', '--interval-sec', '0.05', '--out', outFile];
        const code = await main(mode === 'stdin' ? [...args, '--token-stdin'] : args, { env: mode === 'env' ? { [TOKEN_ENV]: SENTINEL } : {}, ...io, readToken: async () => SENTINEL });
        assert.equal(code, 0, out.stderr);
        const doc = JSON.parse(out.stdout);
        assert.ok(doc.total.all.n >= 3, out.stdout);
        assert.equal(doc.total.byKind.poll_calls.n >= 1, true, mode + JSON.stringify(doc.total));
        const file = readFileSync(outFile, 'utf8');
        for (const text of [out.stdout, out.stderr, file]) {
          assert.ok(!text.includes(SENTINEL), '토큰');
          assert.ok(!text.includes('127.0.0.1') && !text.includes(String(f.url)) && !/https?:\/\//.test(text), '주소');
          assert.ok(!text.includes('비밀문장'), '호출 내용');
        }
        assert.equal(file, out.stdout);
      }
    });
    // 이미 있는 결과 파일은 덮어쓰지 않는다
    writeFileSync(path.join(dir, 'keep.json'), 'old');
    const { io } = capture();
    await assert.rejects(main(['--stages', '1', '--stage-sec', '0.2', '--interval-sec', '0.05', '--out', path.join(dir, 'keep.json')], { env: {}, ...io }));
    assert.equal(readFileSync(path.join(dir, 'keep.json'), 'utf8'), 'old');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('명령줄: 기본(가짜 서버)은 인자 없이도 끝까지 돌고 코드 0', async () => {
  const { out, io } = capture();
  const code = await main(['--stages', '1,2', '--stage-sec', '0.3', '--interval-sec', '0.05', '--seed-per-stage', '1'], { env: {}, ...io });
  assert.equal(code, 0, out.stderr);
  const doc = JSON.parse(out.stdout);
  assert.equal(doc.mode, 'fake');
  assert.equal(doc.stages.length, 2);
  assert.equal(doc.aborted, null);
  assert.ok(doc.total.byKind.report.n >= 2);
});

test('중단하면 종료 코드 4와 중단 이유가 결과에 남는다', () => withFake({}, async (f) => {
  await f.admin('/inject', { kind: 'server_error', times: null });
  const cls = (await f.state()).classes[0];
  const { out, io } = capture();
  const code = await main(['--target', f.url, '--grade', String(cls.grade), '--class', String(cls.class), '--stages', '1,2', '--stage-sec', '10', '--interval-sec', '0.02'], { env: {}, ...io });
  assert.equal(code, 4);
  assert.equal(JSON.parse(out.stdout).aborted.reason, 'error_rate');
}));

test('저장소에 실제 주소·토큰이 없다 (소스 검사)', () => {
  const src = readFileSync(new URL('./loadsim.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /script\.google\.com|AKfycb|macros\/s\//);
  assert.equal(existsSync(new URL('./loadsim.mjs', import.meta.url)), true);
});
