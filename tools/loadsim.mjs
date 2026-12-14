// 보드 23대 부하 시뮬레이터 (이슈 #74, docs/spec-poc2.md 4-4).
// 가상 보드 N대가 지터를 둔 간격으로 boardPoll을 부르고, 새 호출이 있으면 boardReport를 보내
// 응답 시간 분포와 실패를 단계별로 모은다. 호출을 보내는 길은 없다(doPost는 보드 동작만 받는다).
//
// 안전 규칙 (어기면 실행하지 않는다):
//   - 기본 대상은 이 프로세스 안에서 띄우는 가짜 보드 서버(루프백).
//   - 루프백이 아닌 주소는 --target 과 --i-understand-quota-risk 와 환경 변수 LOADSIM_CONFIRM_REAL=yes 가 모두 있어야 하고 https여야 한다.
//   - 초당 요청 수, 전체 시간, 전체 요청 수, 보드 수에 넘을 수 없는 상한이 있다.
//   - 토큰은 환경 변수 LOADSIM_TOKEN 이나 --token-stdin 으로만 받는다(명령줄 인자 금지). 출력에는 집계 숫자와 짧은 오류 코드만 쓴다.
//   - --dry-run 은 계획만 찍고 요청을 한 번도 보내지 않는다.
//
// 사용: node tools/loadsim.mjs [--dry-run] [--stages 1,3,6,12,23] [--stage-sec 120] [--seed-per-stage 0] [--out 결과.json]
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { setTimeout as sleepFor } from 'node:timers/promises';

// ---------- 상한과 기본값 ----------
export const HARD = Object.freeze({ maxBoards: 30, maxRatePerSec: 15, maxDurationSec: 1800, maxRequests: 20000, maxStages: 10, timeoutMs: 60000 });
export const DEFAULTS = Object.freeze({
  stages: [1, 3, 6, 12, 23], stageSec: 120, intervalSec: 3, jitterPct: 20,
  maxRatePerSec: 12, maxDurationSec: 900, maxRequests: 6000, timeoutMs: 20000,
  abortErrorRate: 0.05, abortP95Ms: 8000, abortMinSamples: 20, seed: 782, seedPerStage: 0,
});
const MIN_INTERVAL_MS = { external: 1000, local: 10 }; // 실서버에는 3초 폴링보다 촘촘하게 쏘지 못한다
const MAX_REDIRECTS = 3;
const QUOTA_TEXT = /할당량|과다|너무 많|quota|too many times|rate limit|exceeded/i;
export const CONFIRM_ENV = 'LOADSIM_CONFIRM_REAL';
export const TOKEN_ENV = 'LOADSIM_TOKEN';

// ---------- 순수한 도우미 ----------

// 루프백 주소(이름)인가. URL 파서를 거친 호스트 이름만 본다(사용자 정보·이어 붙인 이름으로 속일 수 없다).
export function isLoopbackHostname(name) {
  if (typeof name !== 'string') return false;
  const n = name.toLowerCase();
  return n === 'localhost' || n === '[::1]' || /^127(\.\d{1,3}){3}$/.test(n);
}

export function classifyTarget(target) {
  if (target === undefined || target === null) return { kind: 'fake', url: null };
  let u;
  try { u = new URL(String(target)); } catch (e) { return { kind: 'invalid', url: null }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { kind: 'invalid', url: null };
  if (u.username || u.password) return { kind: 'invalid', url: null };
  return { kind: isLoopbackHostname(u.hostname) ? 'loopback' : 'external', url: u };
}

// 대상 허용 검사. 허용하면 { ok: true, kind }, 아니면 { ok: false, reason } (reason은 짧은 코드)
export function checkTargetGuard({ target, riskFlag, env }) {
  const c = classifyTarget(target);
  if (c.kind === 'invalid') return { ok: false, reason: 'bad_target' };
  if (c.kind === 'fake' || c.kind === 'loopback') return { ok: true, kind: c.kind };
  if (c.url.protocol !== 'https:') return { ok: false, reason: 'external_needs_https' };
  if (riskFlag !== true) return { ok: false, reason: 'missing_risk_flag' };
  if ((env ?? {})[CONFIRM_ENV] !== 'yes') return { ok: false, reason: 'missing_env_confirm' };
  return { ok: true, kind: 'external' };
}

// 값 검사. 통과하면 { ok: true, options } (기본값을 채우고 ms로 바꾼 값), 아니면 { ok: false, errors }
export function resolveOptions(input = {}, kind = 'fake') {
  const o = { ...DEFAULTS, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
  const errors = [];
  const num = (name, v, min, max) => { if (!Number.isFinite(v) || v < min || v > max) errors.push(name); };
  const int = (name, v, min, max) => { if (!Number.isInteger(v) || v < min || v > max) errors.push(name); };
  if (!Array.isArray(o.stages) || o.stages.length < 1 || o.stages.length > HARD.maxStages) errors.push('stages');
  else {
    o.stages.forEach((n) => { if (!Number.isInteger(n) || n < 1 || n > HARD.maxBoards) errors.push('stages'); });
    for (let i = 1; i < o.stages.length; i++) if (o.stages[i] < o.stages[i - 1]) errors.push('stages_not_ascending');
  }
  num('stageSec', o.stageSec, 0.05, HARD.maxDurationSec);
  num('intervalSec', o.intervalSec, 0.01, 60);
  if (o.intervalSec * 1000 < MIN_INTERVAL_MS[kind === 'external' ? 'external' : 'local']) errors.push('intervalSec_too_small');
  num('jitterPct', o.jitterPct, 0, 50);
  num('maxRatePerSec', o.maxRatePerSec, 0.1, HARD.maxRatePerSec);
  num('maxDurationSec', o.maxDurationSec, 0.05, HARD.maxDurationSec);
  int('maxRequests', o.maxRequests, 1, HARD.maxRequests);
  num('timeoutMs', o.timeoutMs, 100, HARD.timeoutMs);
  num('abortErrorRate', o.abortErrorRate, 0, 1);
  num('abortP95Ms', o.abortP95Ms, 1, 600000);
  int('abortMinSamples', o.abortMinSamples, 1, 100000);
  int('seed', o.seed, 0, 2 ** 31);
  int('seedPerStage', o.seedPerStage, 0, 20);
  if (Array.isArray(o.stages) && Number.isFinite(o.stageSec) && o.stages.length * o.stageSec > o.maxDurationSec) errors.push('plan_exceeds_maxDurationSec');
  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  return { ok: true, options: { ...o, stageMs: Math.round(o.stageSec * 1000), intervalMs: Math.round(o.intervalSec * 1000) } };
}

// 시드 고정 난수 (mulberry32)
export function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 다음 폴링까지 간격: 기준 간격 ±jitterPct%
export function jitteredInterval(intervalMs, jitterPct, rng) {
  return Math.max(1, Math.round(intervalMs * (1 + ((rng() * 2 - 1) * jitterPct) / 100)));
}

// 처음 시작 시각: 0 ~ 기준 간격 사이에 고르게 흩어 보드가 한꺼번에 시작하지 않게 한다
export function startOffset(intervalMs, rng) {
  return Math.floor(rng() * intervalMs);
}

// 단계 계획(요청 수 어림 포함). 요청은 보내지 않는다
export function buildPlan(options) {
  const perStage = options.stages.map((boards, i) => {
    const polls = Math.round((boards * options.stageMs) / options.intervalMs);
    return { stage: i + 1, boards, seconds: options.stageMs / 1000, estimatedPolls: polls, estimatedPollsPerSec: Number(((boards * 1000) / options.intervalMs).toFixed(2)) };
  });
  return { stages: perStage, totalSeconds: (options.stages.length * options.stageMs) / 1000, estimatedPolls: perStage.reduce((s, p) => s + p.estimatedPolls, 0), maxRatePerSec: options.maxRatePerSec, maxRequests: options.maxRequests, maxDurationSec: options.maxDurationSec };
}

// 백분위수 (가장 가까운 순위). 비었으면 null
export function percentile(sortedAsc, p) {
  if (sortedAsc.length === 0) return null;
  const rank = Math.ceil((p / 100) * sortedAsc.length);
  return sortedAsc[Math.min(sortedAsc.length, Math.max(1, rank)) - 1];
}

export function summarize(samples) {
  const lat = samples.map((s) => s.ms).sort((a, b) => a - b);
  const errors = {};
  let fail = 0;
  for (const s of samples) if (!s.ok) { fail++; errors[s.code] = (errors[s.code] ?? 0) + 1; }
  const round = (v) => (v === null ? null : Math.round(v));
  return { n: samples.length, ok: samples.length - fail, fail, errorRate: samples.length ? Number((fail / samples.length).toFixed(4)) : 0, medianMs: round(percentile(lat, 50)), p95Ms: round(percentile(lat, 95)), maxMs: round(lat.length ? lat[lat.length - 1] : null), errors };
}

export const KINDS = Object.freeze(['poll_empty', 'poll_calls', 'report']);

// 단계 하나의 집계: 전체 + 종류별. 새 호출이 있던 응답(poll_calls, report)은 따로 센다
export function aggregateStage(samples) {
  const byKind = {};
  for (const k of KINDS) byKind[k] = summarize(samples.filter((s) => s.kind === k));
  return { all: summarize(samples), byKind };
}

// 즉시 중단할지. 단계 표본이 충분할 때만 비율·p95를 본다. 할당량 문구는 한 번이라도 있으면 바로 중단
export function evaluateAbort(stageSamples, th) {
  if (stageSamples.some((s) => s.code === 'quota_text')) return { abort: true, reason: 'quota_text' };
  if (stageSamples.length < th.abortMinSamples) return { abort: false };
  const s = summarize(stageSamples);
  if (s.errorRate > th.abortErrorRate) return { abort: true, reason: 'error_rate' };
  if (s.p95Ms !== null && s.p95Ms > th.abortP95Ms) return { abort: true, reason: 'p95' };
  return { abort: false };
}

// 응답을 짧은 오류 코드로 줄인다. 응답 글을 그대로 남기지 않는다.
export function classifyResponse(status, contentType, text) {
  if (status === 429) return { ok: false, code: 'http_429' };
  if (typeof text === 'string' && QUOTA_TEXT.test(text)) return { ok: false, code: 'quota_text' };
  if (status < 200 || status >= 300) return { ok: false, code: `http_${status}` };
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { return { ok: false, code: /html/i.test(contentType ?? '') ? 'html' : 'bad_json' }; }
  if (parsed && parsed.ok === true) return { ok: true, code: 'ok', body: parsed };
  const err = parsed && typeof parsed.error === 'string' && /^[a-z_]{1,24}$/.test(parsed.error) ? parsed.error : 'unknown_error';
  return { ok: false, code: err };
}

// 초당 요청 수 상한: 요청 시작 시각을 최소 간격으로 벌린다. 시계와 잠은 바꿔 끼울 수 있다.
export function createRateLimiter({ maxPerSec, now, sleep }) {
  const gap = 1000 / maxPerSec;
  let next = null;
  return {
    async acquire() {
      const t = now();
      if (next === null || next < t) next = t;
      const wait = next - t;
      next += gap;
      if (wait > 0) await sleep(wait);
    },
  };
}

// ---------- 실행 ----------

const defaultClock = { now: () => performance.now(), sleep: (ms, signal) => sleepFor(ms, undefined, { signal }).catch(() => {}) };

// target: { url(문자열), kind }, token: 문자열. 호출 없는 구간과 있는 구간은 표본 종류로 나뉜다.
export async function runLoad({ target, token, options, grade, classNo, clock = defaultClock, fetchImpl = fetch, onStageStart, progress }) {
  const limiter = createRateLimiter({ maxPerSec: options.maxRatePerSec, now: clock.now, sleep: (ms) => clock.sleep(ms) });
  const controller = new AbortController();
  const samples = []; // { stage, kind, ms, ok, code }
  const runStart = clock.now();
  let sent = 0;
  let abortInfo = null;
  let currentStage = 0;
  const stop = (reason) => { if (!abortInfo) { abortInfo = { stage: currentStage + 1, reason }; controller.abort(); } };

  const base = new URL(target.url);
  const allowHop = (u) => (target.kind === 'external' ? u.protocol === 'https:' : isLoopbackHostname(u.hostname));

  async function request(body) {
    if (controller.signal.aborted) return null;
    if (sent >= options.maxRequests) { stop('max_requests'); return null; }
    if (clock.now() - runStart > options.maxDurationSec * 1000) { stop('max_duration'); return null; }
    await limiter.acquire();
    if (controller.signal.aborted) return null;
    sent++;
    const t0 = clock.now();
    let result;
    try {
      let url = base;
      let init = { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' } };
      for (let hop = 0; ; hop++) {
        const res = await fetchImpl(url, { ...init, redirect: 'manual', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(options.timeoutMs)]) });
        if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
          const next = new URL(res.headers.get('location'), url);
          await res.arrayBuffer().catch(() => {});
          if (hop >= MAX_REDIRECTS || !allowHop(next)) { result = { ok: false, code: 'redirect_blocked' }; break; }
          url = next;
          init = { method: 'GET', headers: {} }; // Apps Script처럼 302 뒤에는 GET으로 응답을 가져온다
          continue;
        }
        result = classifyResponse(res.status, res.headers.get('content-type'), await res.text());
        break;
      }
    } catch (e) {
      if (controller.signal.aborted) return null; // 중단으로 끊긴 요청은 표본에 넣지 않는다
      result = { ok: false, code: e && e.name === 'TimeoutError' ? 'timeout' : 'network' };
    }
    return { ...result, ms: clock.now() - t0 };
  }

  const record = (kind, r) => {
    samples.push({ stage: currentStage, kind, ms: r.ms, ok: r.ok, code: r.code });
    const verdict = evaluateAbort(samples.filter((s) => s.stage === currentStage), options);
    if (verdict.abort) stop(verdict.reason);
  };

  async function boardLoop(index) {
    const boardRng = createRng(options.seed * 1000 + index + 1);
    let cursor = 0;
    await clock.sleep(startOffset(options.intervalMs, boardRng), controller.signal);
    while (!controller.signal.aborted) {
      const r = await request({ action: 'boardPoll', token, grade, class: classNo, cursor });
      if (r) {
        const calls = r.ok && Array.isArray(r.body.calls) ? r.body.calls : [];
        record(calls.length ? 'poll_calls' : 'poll_empty', r);
        if (r.ok) {
          if (Number.isInteger(r.body.lastSeq) && r.body.lastSeq < cursor) cursor = 0; // 호출 시트가 비워짐: 처음부터 다시 받는다
          else if (Number.isInteger(r.body.cursor)) cursor = r.body.cursor;
          for (const c of calls) {
            if (typeof c.id !== 'string') continue;
            for (const [stage, displayState] of [['RECEIVED', ''], ['DISPLAYED', 'ANDROID']]) {
              const rep = await request({ action: 'boardReport', token, callId: c.id, stage, displayState });
              if (rep) record('report', rep);
            }
          }
        }
      }
      await clock.sleep(jitteredInterval(options.intervalMs, options.jitterPct, boardRng), controller.signal);
    }
  }

  const loops = [];
  for (let s = 0; s < options.stages.length && !abortInfo; s++) {
    currentStage = s;
    progress?.(`단계 ${s + 1}/${options.stages.length}: 보드 ${options.stages[s]}대`);
    while (loops.length < options.stages[s]) loops.push(boardLoop(loops.length));
    if (onStageStart) await onStageStart(s);
    await clock.sleep(options.stageMs, controller.signal);
  }
  controller.abort(); // 남은 보드를 모두 멈춘다 (정상 종료도 같은 길)
  await Promise.all(loops);

  const stages = options.stages.map((boards, i) => ({ stage: i + 1, boards, ...aggregateStage(samples.filter((s) => s.stage === i)) })).filter((st) => st.stage <= currentStage + 1);
  return { stages, total: aggregateStage(samples), requestsSent: sent, aborted: abortInfo, elapsedSec: Number(((clock.now() - runStart) / 1000).toFixed(1)) };
}

// ---------- 명령줄 ----------

export function parseArgs(argv) {
  const out = { flags: new Set(), values: {} };
  const valued = new Set(['--target', '--stages', '--stage-sec', '--interval-sec', '--jitter-pct', '--max-rate', '--max-duration-sec', '--max-requests', '--timeout-ms', '--abort-error-rate', '--abort-p95-ms', '--seed', '--seed-per-stage', '--out', '--grade', '--class']);
  const bare = new Set(['--dry-run', '--i-understand-quota-risk', '--token-stdin']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (bare.has(a)) out.flags.add(a);
    else if (valued.has(a) && i + 1 < argv.length) out.values[a] = argv[++i];
    else return { error: a.startsWith('--token') ? 'token_arg_forbidden' : 'unknown_arg' }; // 토큰은 인자로 받지 않는다
  }
  return out;
}

const numOrUndef = (v) => (v === undefined ? undefined : Number(v));

export function optionsFromArgs(parsed) {
  const v = parsed.values;
  return {
    stages: v['--stages'] === undefined ? undefined : v['--stages'].split(',').map(Number),
    stageSec: numOrUndef(v['--stage-sec']), intervalSec: numOrUndef(v['--interval-sec']), jitterPct: numOrUndef(v['--jitter-pct']),
    maxRatePerSec: numOrUndef(v['--max-rate']), maxDurationSec: numOrUndef(v['--max-duration-sec']), maxRequests: numOrUndef(v['--max-requests']),
    timeoutMs: numOrUndef(v['--timeout-ms']), abortErrorRate: numOrUndef(v['--abort-error-rate']), abortP95Ms: numOrUndef(v['--abort-p95-ms']),
    seed: numOrUndef(v['--seed']), seedPerStage: numOrUndef(v['--seed-per-stage']),
  };
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8').trim();
}

// 결과 문서: 집계 숫자와 짧은 코드만. 주소·토큰·호출 내용은 넣지 않는다
export function buildResult({ kind, options, plan, run, dryRun }) {
  const base = { tool: 'chilpari-loadsim', mode: kind, dryRun, plan };
  if (dryRun) return base;
  return { ...base, thresholds: { abortErrorRate: options.abortErrorRate, abortP95Ms: options.abortP95Ms, abortMinSamples: options.abortMinSamples }, ...run };
}

export async function main(argv, { env = process.env, stdout = (s) => process.stdout.write(s), stderr = (s) => process.stderr.write(s), readToken = readStdin } = {}) {
  const parsed = parseArgs(argv);
  if (parsed.error) { stderr(`인자 오류: ${parsed.error}. 토큰은 환경 변수 ${TOKEN_ENV} 나 --token-stdin 으로만 받습니다.\n`); return 2; }
  const dryRun = parsed.flags.has('--dry-run');
  const guard = checkTargetGuard({ target: parsed.values['--target'], riskFlag: parsed.flags.has('--i-understand-quota-risk'), env });
  if (!guard.ok && !dryRun) { stderr(`실행을 거부합니다: ${guard.reason}. 루프백이 아닌 대상은 https 주소, --i-understand-quota-risk, 환경 변수 ${CONFIRM_ENV}=yes 가 모두 필요합니다.\n`); return 3; }
  const classified = classifyTarget(parsed.values['--target']);
  if (classified.kind === 'invalid') { stderr('실행을 거부합니다: bad_target\n'); return 3; }
  const kind = guard.ok ? guard.kind : 'external'; // 계획만 보는 --dry-run 이면 허용 조건이 모자라도 계획은 보여 준다
  const resolved = resolveOptions(optionsFromArgs(parsed), kind);
  if (!resolved.ok) { stderr(`값 오류: ${resolved.errors.join(', ')}\n`); return 2; }
  const options = resolved.options;
  const plan = buildPlan(options);

  if (dryRun) { // 요청은 한 번도 보내지 않는다
    stdout(JSON.stringify(buildResult({ kind, options, plan, dryRun: true }), null, 2) + '\n');
    return 0;
  }

  let token = env[TOKEN_ENV];
  if (parsed.flags.has('--token-stdin')) token = await readToken();
  let fake = null;
  let target;
  let grade = numOrUndef(parsed.values['--grade']);
  let classNo = numOrUndef(parsed.values['--class']);
  let admin = null;
  try {
    if (kind === 'fake') {
      const { createFakeBoardServer, FAKE_TOKEN } = await import('./fake-board-server.mjs');
      fake = createFakeBoardServer({ log: () => {} }); // 가짜 서버는 콘솔에 아무것도 찍지 않게 한다
      const port = await fake.listen(0, '127.0.0.1');
      target = { url: `http://127.0.0.1:${port}/exec`, kind };
      token = token || FAKE_TOKEN;
      admin = `http://127.0.0.1:${port}/admin`;
      if (grade === undefined || classNo === undefined) {
        const cls = (await (await fetch(admin + '/state')).json()).classes[0];
        grade = cls.grade; classNo = cls.class;
      }
    } else {
      target = { url: parsed.values['--target'], kind };
      if (kind === 'loopback' && !token) token = (await import('./fake-board-server.mjs')).FAKE_TOKEN; // 루프백은 가짜 토큰
      if (!token) { stderr(`토큰이 없습니다. 환경 변수 ${TOKEN_ENV} 나 --token-stdin 으로 주세요.\n`); return 2; }
      if (grade === undefined || classNo === undefined) { stderr('--grade 와 --class 가 필요합니다.\n'); return 2; }
    }
    const onStageStart = admin && options.seedPerStage > 0
      ? async () => { for (let i = 0; i < options.seedPerStage; i++) await fetch(admin + '/seed', { method: 'POST', body: JSON.stringify({ grade, class: classNo, type: 'STUDENT', number: 1 + (i % 4), message: '시험', place: '' }) }); }
      : undefined;
    const run = await runLoad({ target, token, options, grade, classNo, onStageStart, progress: (m) => stderr(m + '\n') });
    const text = JSON.stringify(buildResult({ kind, options, plan, run, dryRun: false }), null, 2) + '\n';
    stdout(text);
    if (parsed.values['--out']) writeFileSync(parsed.values['--out'], text, { flag: 'wx' }); // 이미 있는 파일은 덮어쓰지 않는다(반복 실행 방지)
    return run.aborted ? 4 : 0;
  } finally {
    if (fake) await fake.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, () => { console.error('예상하지 못한 오류'); process.exitCode = 1; });
}
