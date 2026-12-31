// 가짜 보드 서버 (이슈 #56, docs/spec-poc2.md 3-3·5장).
// 실제 server/*.js를 가짜 Apps Script 환경(tools/fake-apps-script.mjs)에서 그대로 돌리는 작은 HTTP 서버다.
// 안드로이드 앱(에뮬레이터·폰)과 부하 시뮬레이터가 여기에 붙어 doPost 계약과 실패 상황을 시험한다.
// 개발 컴퓨터에서만 돈다. 구글·학교 정보는 쓰지 않고, 명단과 토큰은 가명·가짜 값이다.
//
// 사용: node tools/fake-board-server.mjs --port 8787 [--redirect] [--run-shim] [--host 127.0.0.1]
//   POST /exec                  doPost와 같은 JSON 계약 (--redirect면 302 뒤 /macros/echo에서 JSON)
//   GET  /exec[?page=board]     doGet과 같은 결과. 보드 화면은 &wrap=iframe이면 srcdoc iframe으로 한 번 감싼다
//   POST /gas/call              (runShim 옵션을 켰을 때만) 화면의 google.script.run 대역이 부르는 길. boardInfo만 실제 server/Info.js로 돌린다
//   GET  /directory?q=          가짜 공개 학교 목록 검색 (칠판 QR 연결, tools/fake-pairing.mjs)
//   /admin/*                    제어용 관리 경로 (루프백에서 온 요청만). QR 연결 승인은 POST /admin/approve
//                               데이터 이전 ②(옮김)는 POST /admin/handover { movedTo?, selfUrl?, seqFloor? }
//
// 규칙: 토큰·호출 본문은 콘솔에 찍지 않는다 (호출 ID 앞 8자와 단계만).
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';
import { generateRoster } from '../core/pseudonym.js';
import { addDaysYmd, ymdKst } from '../core/neis.js';
import { serializeBells, validateSchedule } from '../core/bell.js';
import { FAKE_TOKEN, FAKE_URL } from './make-board-fixtures.mjs';
import { createFakePairing, PAIR_ACTIONS } from './fake-pairing.mjs';

export { FAKE_TOKEN };

const STUDENT_HEADER = ['학년', '반', '번호', '이름', '표시여부'];
const CALL_HEADER = ['순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형', '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태'];
const ROSTER_OPTIONS = { classCount: 6, perClass: 4, seed: 782 }; // 가명 명단 (core/pseudonym.js)
const BODY_LIMIT = 1024 * 1024; // 이보다 큰 본문은 읽지 않는다 (doPost는 2048바이트부터 bad_request)
const ADMIN_BODY_LIMIT = 8 * 1024;
const ECHO_KEEP = 200; // 302 뒤에 가져갈 응답을 기억하는 개수
export const INJECT_KINDS = Object.freeze(['busy', 'server_error', 'html', 'drop', 'hang']);
export const NEIS_PARTS = Object.freeze(['ok', 'empty', 'error']);
// 가짜 학교의 학교급. 이 이름이 학교기본정보(schoolInfo)로 조회되고, 시간표 주소(학교급별)도 여기에 맞춰야 답한다. 유치원은 시간표를 지원하지 않는 학교급이다.
export const SCHOOL_KINDS = Object.freeze(['초등학교', '중학교', '고등학교', '특수학교', '유치원']);
const KIND_ENDPOINT = Object.freeze({ 초등학교: 'elsTimetable', 중학교: 'misTimetable', 고등학교: 'hisTimetable', 특수학교: 'spsTimetable' });
export const FAKE_NEIS_KEY = 'FAKEKEY0123456789abcdef';
// 급식·학사일정(boardInfo)용 가짜 NEIS 설정. 실제 키·학교 코드가 아니다(모양만 맞다).
const FAKE_NEIS = Object.freeze({ NEIS_API_KEY: FAKE_NEIS_KEY, NEIS_OFFICE_CODE: 'X99', NEIS_SCHOOL_CODE: '7654321' });
const NEIS_HEAD = (code) => ({ head: [{ list_total_count: 1 }, { RESULT: { CODE: code, MESSAGE: '시험용 가짜 응답' } }] });

// 실제 NEIS 응답 모양의 가짜 급식. today: YYYYMMDD
export function fakeMealResponse(today, part = 'ok') {
  if (part === 'empty') return { RESULT: { CODE: 'INFO-200', MESSAGE: '해당하는 데이터가 없습니다.' } };
  if (part === 'error') return { RESULT: { CODE: 'ERROR-500', MESSAGE: '시험용 서버 오류' } };
  return { mealServiceDietInfo: [NEIS_HEAD('INFO-000'), { row: [{ MMEAL_SC_NM: '중식', MLSV_YMD: today, DDISH_NM: '가짜밥<br/>가짜국 (5.6)<br/>가짜반찬 (1.2.13)<br/>가짜과일', CAL_INFO: '650.5 Kcal' }] }] };
}

// 실제 NEIS 응답 모양의 가짜 학사일정: 오늘 하나, 5일 뒤 하나
export function fakeScheduleResponse(today, part = 'ok') {
  if (part === 'empty') return { RESULT: { CODE: 'INFO-200', MESSAGE: '해당하는 데이터가 없습니다.' } };
  if (part === 'error') return { RESULT: { CODE: 'ERROR-500', MESSAGE: '시험용 서버 오류' } };
  return { SchoolSchedule: [NEIS_HEAD('INFO-000'), { row: [{ AA_YMD: today, EVENT_NM: '가짜 체험학습' }, { AA_YMD: addDaysYmd(today, 5), EVENT_NM: '가짜 방학식' }] }] };
}

// 가짜 시간표 과목: 요일(0=월)·교시·학급마다 정해진 가짜 이름. 시험이 화면에 뜬 글자를 이 값과 맞춰 본다(학급이 다르면 과목도 다르다).
export const FAKE_PERIODS_PER_DAY = Object.freeze([5, 5, 5, 5, 4]); // 월~목 5교시, 금 4교시(빈 칸이 생긴다)
const FAKE_SUBJECTS = Object.freeze(['가짜국어', '가짜수학', '가짜과학', '가짜체육', '가짜음악', '가짜미술', '가짜영어']);
export const fakeSubject = (grade, klass, dayIndex, period) => FAKE_SUBJECTS[(Number(grade) * 3 + Number(klass) + dayIndex * 2 + period) % FAKE_SUBJECTS.length];

const ymdDow = (ymd) => new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)))).getUTCDay(); // 0=일

// 실제 NEIS 응답 모양의 가짜 시간표(예: misTimetable). url은 buildTimetableUrl이 만든 주소이고, 그 안의 학교급 주소·기간·학년·반·쪽을 읽어 답한다.
// 실제 NEIS처럼 공휴일(1월 1일)은 교시마다 과목 자리에 휴일 이름 '신정'을 넣는다(2026-12-31 현장 사진).
// 학교급 주소가 가짜 학교의 학교급과 다르면 실제 NEIS처럼 결과 없음(최상위 INFO-200)이다. 결과 없음·오류는 part로도 낼 수 있다.
export function fakeTimetableResponse(url, kind = '중학교', part = 'ok') {
  const u = new URL(url);
  const endpoint = u.pathname.split('/').pop();
  const q = (k) => u.searchParams.get(k) ?? '';
  if (part === 'error') return { RESULT: { CODE: 'ERROR-500', MESSAGE: '시험용 서버 오류' } };
  if (part === 'empty' || KIND_ENDPOINT[kind] !== endpoint) return { RESULT: { CODE: 'INFO-200', MESSAGE: '해당하는 데이터가 없습니다.' } };
  const grade = Number(q('GRADE'));
  const klass = Number(q('CLASS_NM'));
  const from = q('TI_FROM_YMD');
  const to = q('TI_TO_YMD');
  const all = [];
  for (let ymd = from; ymd <= to; ymd = addDaysYmd(ymd, 1)) {
    const dow = ymdDow(ymd);
    if (dow < 1 || dow > 5) continue;
    for (let p = 1; p <= FAKE_PERIODS_PER_DAY[dow - 1]; p++) {
      all.push({ ATPT_OFCDC_SC_CODE: q('ATPT_OFCDC_SC_CODE'), SD_SCHUL_CODE: q('SD_SCHUL_CODE'), SCHUL_NM: '가짜학교', AY: ymd.slice(0, 4), SEM: '2', ALL_TI_YMD: ymd, DGHT_CRSE_SC_NM: '주간', GRADE: String(grade), CLASS_NM: String(klass), PERIO: String(p), ITRT_CNTNT: ymd.slice(4) === '0101' ? '신정' : fakeSubject(grade, klass, dow - 1, p) });
    }
  }
  if (all.length === 0) return { RESULT: { CODE: 'INFO-200', MESSAGE: '해당하는 데이터가 없습니다.' } };
  const size = Number(q('pSize')) || 100;
  const index = Number(q('pIndex')) || 1;
  return { [endpoint]: [{ head: [{ list_total_count: all.length }, { RESULT: { CODE: 'INFO-000', MESSAGE: '시험용 가짜 응답' } }] }, { row: all.slice((index - 1) * size, index * size) }] };
}

// 실제 NEIS 응답 모양의 가짜 학교기본정보(학교급 조회용). 학교 하나, 이름·주소는 가짜다.
export function fakeSchoolInfoResponse(kind = '중학교') {
  return { schoolInfo: [NEIS_HEAD('INFO-000'), { row: [{ ATPT_OFCDC_SC_CODE: FAKE_NEIS.NEIS_OFFICE_CODE, ATPT_OFCDC_SC_NM: '가짜교육청', SD_SCHUL_CODE: FAKE_NEIS.NEIS_SCHOOL_CODE, SCHUL_NM: '가짜학교', SCHUL_KND_SC_NM: kind, ORG_RDNMA: '가짜시 가짜로 1' }] }] };
}

// 보드 화면의 google.script.run 대역(이 서버가 내보내는 화면에만 넣는다). 부를 수 있는 것은 boardInfo뿐이고, 같은 출처의 /gas/call로 간다.
export const RUN_SHIM = `<script>(function(){var mk=function(ok,fail){var run={withSuccessHandler:function(f){return mk(f,fail)},withFailureHandler:function(f){return mk(ok,f)},boardInfo:function(){var a=[].slice.call(arguments);fetch('/gas/call',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fn:'boardInfo',args:a})}).then(function(r){return r.json()}).then(function(j){if(j&&j.ok===true){if(ok)ok(j.value)}else if(fail){fail(new Error('server_error'))}}).catch(function(){if(fail)fail(new Error('network'))})}};return run};window.google={script:{run:mk(null,null)}}})();</script>`;
export const withRunShim = (html) => (/<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + RUN_SHIM) : RUN_SHIM + html);

const HTML_ERROR_PAGE = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>오류</title></head><body>오류가 발생했습니다. (시험용 가짜 오류 화면)</body></html>';

// ---------- 순수한 도우미 (시험이 직접 부른다) ----------

// 루프백 주소인지 (IPv4 127.x.x.x, IPv6 ::1, IPv4-mapped)
export function isLoopbackAddress(addr) {
  if (typeof addr !== 'string') return false;
  const a = addr.startsWith('::ffff:') ? addr.slice(7) : addr;
  return a === '::1' || /^127(\.\d{1,3}){3}$/.test(a);
}

// Host 머리글이 루프백 이름인지 (다른 이름으로 열린 요청을 거른다)
export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false;
  const m = host.match(/^(\[[^\]]+\]|[^:]+)(?::\d+)?$/);
  if (!m) return false;
  const name = m[1].toLowerCase();
  return name === 'localhost' || name === '[::1]' || /^127(\.\d{1,3}){3}$/.test(name);
}

// 보드 화면을 srcdoc iframe 안에 한 번 감싼다 (실제 서버는 HtmlService가 iframe으로 감싼다)
export function wrapInIframe(html, title = '칠팔이 보드') {
  const escaped = html.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%}</style></head><body><iframe id="userHtmlFrame" srcdoc="${escaped}"></iframe></body></html>`;
}

const sha256Hex = (text) => createHash('sha256').update(text).digest('hex');
const idPrefix = (id) => (typeof id === 'string' ? id.slice(0, 8).replace(/[^\w-]/g, '?') : '?');
// 같은 첫 8자를 쓰는 호출(가짜 서버의 순번 ID)을 시험이 구분하려고 마지막 8자도 기록한다(관리 경로로만 읽힌다, 콘솔에는 찍지 않는다)
const idTail = (id) => (typeof id === 'string' ? id.slice(-8).replace(/[^\w-]/g, '?') : '?');
const safeWord = (v) => (typeof v === 'string' && /^[A-Za-z_]{1,24}$/.test(v) ? v : '?'); // 로그에는 짧은 영문 글자만
const json = (res, status, obj) => {
  const text = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
};

// ---------- 서버 ----------

// options: { token, redirect, log, host }. log는 한 줄씩 받는다 (기본 console.log).
export function createFakeBoardServer(options = {}) {
  const token = options.token ?? FAKE_TOKEN;
  const log = options.log ?? ((line) => console.log(line));
  const initialRedirect = options.redirect === true;
  const runShim = options.runShim === true;

  let env;
  let state;
  let pairing;
  const timers = new Set();
  const hanging = new Set();
  const sockets = new Set();

  function freshState() {
    return { redirect: initialRedirect, delayMs: 0, echoDelayMs: 0, injections: [], reports: [], pollCount: 0, infoCount: 0, neis: { configured: false, meal: 'ok', schedule: 'ok', timetable: 'ok', schoolKind: '중학교' }, neisFetch: { schoolInfo: 0, timetable: 0 }, clock: { offsetMs: 0, frozenMs: null }, echo: new Map() };
  }

  function nowMs() {
    return state.clock.frozenMs ?? Date.now() + state.clock.offsetMs;
  }

  function buildEnv() {
    const roster = generateRoster(ROSTER_OPTIONS).map((r) => [r.grade, r.class, r.number, r.name, 'Y']);
    const students = fakeSheet('학생', { header: STUDENT_HEADER, data: roster });
    const calls = fakeSheet('호출', { header: CALL_HEADER, data: [], stripQuote: true });
    // 토큰 평문(BOARD_TOKEN)은 실제 서버처럼 Script Properties에 둔다(QR 연결과 boardKnow가 쓴다). 가짜 값이다
    const props = { BOARD_TOKEN: token, BOARD_TOKEN_HASH: sha256Hex(token), ...(state.neis.configured ? FAKE_NEIS : {}) };
    // NEIS 요청은 가짜로 답한다(네트워크 없음). 날짜는 서버 시계의 오늘이다.
    const fetchHandler = (url) => {
      const today = ymdKst(nowMs());
      if (url.includes('mealServiceDietInfo')) return { code: 200, body: fakeMealResponse(today, state.neis.meal) };
      if (url.includes('SchoolSchedule')) return { code: 200, body: fakeScheduleResponse(today, state.neis.schedule) };
      if (url.includes('schoolInfo')) { state.neisFetch.schoolInfo++; return { code: 200, body: fakeSchoolInfoResponse(state.neis.schoolKind) }; }
      if (/Timetable\?/.test(url)) { state.neisFetch.timetable++; return { code: 200, body: fakeTimetableResponse(url, state.neis.schoolKind, state.neis.timetable) }; }
      return { code: 404, body: '' };
    };
    const t = setup({ sheets: [students, calls], props, fetchHandler, serverUrl: options.serverUrl ?? FAKE_URL });
    t.sandbox.__clockNow = () => nowMs(); // 서버 시계: 관리 경로로 옮길 수 있다
    t.run('nowIso_ = () => new Date(__clockNow()).toISOString()');
    t.roster = roster;
    return t;
  }

  function reset() {
    for (const t of timers) clearTimeout(t);
    timers.clear();
    for (const res of hanging) res.socket?.destroy();
    hanging.clear();
    state = freshState();
    env = buildEnv();
    pairing = createFakePairing({ token, nowMs: () => nowMs(), classes: () => classSummary(env.roster) });
  }
  reset();

  const wait = (ms) => (ms > 0 ? new Promise((resolve) => { const t = setTimeout(() => { timers.delete(t); resolve(); }, ms); timers.add(t); }) : Promise.resolve());

  // 주입한 실패 중 이 요청에 맞는 것을 하나 꺼낸다 (횟수를 줄인다)
  function takeInjection(stage, action) {
    const i = state.injections.findIndex((r) => r.at === stage && (r.action === null || r.action === action));
    if (i === -1) return null;
    const rule = state.injections[i];
    if (rule.times !== null && --rule.times <= 0) state.injections.splice(i, 1);
    return rule.kind;
  }

  // 주입한 실패를 낸다. 처리했으면 true
  function applyInjection(kind, res) {
    if (kind === 'busy') json(res, 200, { ok: false, error: 'busy' });
    else if (kind === 'server_error') json(res, 200, { ok: false, error: 'server_error' });
    else if (kind === 'html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(HTML_ERROR_PAGE); }
    else if (kind === 'drop') res.socket.destroy();
    else if (kind === 'hang') hanging.add(res); // 아무것도 보내지 않는다 (닫을 때 끊는다)
  }

  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) { reject(new Error('too_large')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  // ---- /exec ----
  async function handleExecPost(req, res) {
    let raw;
    try {
      raw = await readBody(req, BODY_LIMIT);
    } catch (e) {
      return json(res, 413, { ok: false, error: 'bad_request' });
    }
    const contents = raw.toString('utf8');
    let parsed = null;
    try { parsed = JSON.parse(contents); } catch (e) { parsed = null; }
    const action = parsed && typeof parsed === 'object' ? parsed.action : undefined;
    const isReport = action === 'boardReport';
    const entry = isReport ? { n: state.reports.length + 1, at: new Date(nowMs()).toISOString(), wallMs: Date.now(), id: idPrefix(parsed.callId), tail: idTail(parsed.callId), stage: safeWord(parsed.stage), displayState: safeWord(parsed.displayState), outcome: '' } : null;
    if (entry) state.reports.push(entry);

    await wait(state.delayMs);
    const kind = takeInjection('exec', typeof action === 'string' ? action : null);
    if (kind) {
      if (entry) entry.outcome = 'injected:' + kind;
      log(`${typeof action === 'string' ? safeWord(action) : 'post'} ${entry ? entry.id + ' ' + entry.stage + ' ' : ''}주입 실패 ${kind}`);
      return applyInjection(kind, res);
    }

    let body;
    if (PAIR_ACTIONS.includes(action)) {
      body = JSON.stringify(pairing.handle(action, parsed, req.headers.host)); // 칠판 QR 연결은 가짜(fake-pairing.mjs)가 답한다
    } else {
      let out;
      try {
        out = env.run('(e) => doPost(e)')({ postData: { contents, type: 'application/json', length: raw.length } });
      } catch (e) {
        out = null;
      }
      body = out ? out.getContent() : JSON.stringify({ ok: false, error: 'server_error' });
    }
    let result = null;
    try { result = JSON.parse(body); } catch (e) { result = null; }
    if (entry) entry.outcome = result?.ok ? 'ok:' + safeWord(result.status) : 'error:' + safeWord(result?.error);
    if (action === 'boardPoll') state.pollCount++;
    log(entry ? `boardReport ${entry.id} ${entry.stage} -> ${entry.outcome}` : `${action === 'boardPoll' || PAIR_ACTIONS.includes(action) ? action : 'post'} -> ${result?.ok ? 'ok' + (result.state ? ':' + safeWord(result.state) : '') : 'error:' + safeWord(result?.error)}`);

    if (!state.redirect) return sendJsonText(res, body);
    // Apps Script처럼: 실행은 POST에서 끝나고, 응답은 다른 주소(echo)에서 가져가게 302로 보낸다
    const key = randomUUID();
    state.echo.set(key, { body, action: typeof action === 'string' ? action : null });
    if (state.echo.size > ECHO_KEEP) state.echo.delete(state.echo.keys().next().value);
    res.writeHead(302, { Location: `http://${req.headers.host}/macros/echo?user_content_key=${key}`, 'Content-Length': 0 });
    res.end();
  }

  function sendJsonText(res, text) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text) });
    res.end(text);
  }

  async function handleEcho(req, res, url) {
    const item = state.echo.get(url.searchParams.get('user_content_key') ?? '');
    await wait(state.echoDelayMs);
    const kind = takeInjection('echo', item?.action ?? null);
    if (kind) return applyInjection(kind, res);
    if (!item) { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(HTML_ERROR_PAGE); }
    sendJsonText(res, item.body);
  }

  function handleExecGet(req, res, url) {
    const parameter = Object.fromEntries(url.searchParams);
    const out = env.run('(e) => doGet(e)')({ parameter });
    if (typeof out.mime === 'string') { // ContentService 응답 (글자)
      res.writeHead(200, { 'Content-Type': out.mime === 'JSON' ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8' });
      return res.end(out.getContent());
    }
    const content = runShim && parameter.page === 'board' ? withRunShim(out.getContent()) : out.getContent();
    const html = parameter.wrap === 'iframe' ? wrapInIframe(content, out.title || undefined) : content;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
  }

  // ---- /gas/call: google.script.run 대역 (runShim). boardInfo만 실제 server/Info.js로 돌린다. 토큰은 받아서 넘기기만 하고 어디에도 남기지 않는다 ----
  async function handleGasCall(req, res) {
    let parsed = null;
    try { parsed = JSON.parse((await readBody(req, ADMIN_BODY_LIMIT)).toString('utf8')); } catch (e) { parsed = null; }
    if (!runShim || !parsed || parsed.fn !== 'boardInfo' || !Array.isArray(parsed.args)) return json(res, 400, { ok: false, error: 'bad_request' });
    await wait(state.delayMs);
    state.infoCount++;
    let value;
    const [tk, grade, klass, weekOffset] = parsed.args; // 토큰, 학년, 반, 주 이동(뒤의 셋은 없을 수 있다)
    try { value = plain(env.run('(a, g, k, w) => boardInfo(a, g, k, w)')(tk, grade, klass, weekOffset)); } catch (e) { value = { ok: false, error: 'server_error' }; }
    log(`boardInfo -> ${value?.ok ? (value.configured ? 'configured' : 'not_configured') : 'error:' + safeWord(value?.error)}`);
    return json(res, 200, { ok: true, value });
  }

  // ---- /admin ----
  async function handleAdmin(req, res, url) {
    if (!isLoopbackAddress(req.socket.remoteAddress) || !isLoopbackHost(req.headers.host)) return json(res, 403, { ok: false, error: 'forbidden' });
    const route = `${req.method} ${url.pathname}`;
    let body = {};
    if (req.method === 'POST') {
      try {
        const text = (await readBody(req, ADMIN_BODY_LIMIT)).toString('utf8');
        body = text === '' ? {} : JSON.parse(text);
      } catch (e) {
        return json(res, 400, { ok: false, error: 'bad_request' });
      }
      if (body === null || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { ok: false, error: 'bad_request' });
    }
    const bad = () => json(res, 400, { ok: false, error: 'bad_request' });
    const isNat = (v) => Number.isInteger(v) && v >= 0 && v <= 3600000;

    switch (route) {
      case 'GET /admin/state':
        return json(res, 200, { ok: true, now: new Date(nowMs()).toISOString(), redirect: state.redirect, delayMs: state.delayMs, echoDelayMs: state.echoDelayMs, injections: state.injections.map((r) => ({ ...r })), reportCount: state.reports.length, pollCount: state.pollCount, infoCount: state.infoCount, neis: { ...state.neis }, neisFetch: { ...state.neisFetch }, classes: classSummary(env.roster) });
      case 'GET /admin/reports':
        return json(res, 200, { ok: true, reports: state.reports.map((r) => ({ ...r })) });
      case 'GET /admin/connection-code': // 앱에 붙여 넣을 가짜 연결 코드 (콘솔에는 찍지 않는다)
        return json(res, 200, { ok: true, code: `http://${req.headers.host}/exec#${token}` });
      case 'POST /admin/seed': {
        const r = body;
        const sendReq = { sender: '가명교사', type: 'STUDENT', message: '', place: '', ...r };
        const result = plain(env.run(`(r) => sendCall('${TEST_TEACHER_KEY}', r)`)(JSON.parse(JSON.stringify(sendReq))));
        if (result.ok) log(`seed ${idPrefix(result.call.id)} ${safeWord(sendReq.type)}`);
        return json(res, 200, result);
      }
      case 'POST /admin/delay': {
        if ((body.ms !== undefined && !isNat(body.ms)) || (body.echoMs !== undefined && !isNat(body.echoMs))) return bad();
        if (body.ms !== undefined) state.delayMs = body.ms;
        if (body.echoMs !== undefined) state.echoDelayMs = body.echoMs;
        return json(res, 200, { ok: true, delayMs: state.delayMs, echoDelayMs: state.echoDelayMs });
      }
      case 'POST /admin/inject': {
        if (body.clear === true) { state.injections = []; return json(res, 200, { ok: true }); }
        const at = body.at ?? 'exec';
        const times = body.times === undefined ? 1 : body.times;
        const action = body.action ?? null;
        if (!INJECT_KINDS.includes(body.kind) || (at !== 'exec' && at !== 'echo') || (times !== null && !(Number.isInteger(times) && times >= 1 && times <= 100000)) || (action !== null && action !== 'boardPoll' && action !== 'boardReport')) return bad();
        state.injections.push({ kind: body.kind, at, times, action }); // times가 null이면 지울 때까지 계속
        return json(res, 200, { ok: true });
      }
      case 'POST /admin/clock': {
        if (body.reset === true) state.clock = { offsetMs: 0, frozenMs: null };
        else if (body.advanceMs !== undefined) {
          if (!Number.isInteger(body.advanceMs) || Math.abs(body.advanceMs) > 86400000 * 365) return bad();
          if (state.clock.frozenMs !== null) state.clock.frozenMs += body.advanceMs;
          else state.clock.offsetMs += body.advanceMs;
        } else if (typeof body.setIso === 'string' && Number.isFinite(Date.parse(body.setIso))) {
          const ms = Date.parse(body.setIso);
          state.clock = body.freeze === true ? { offsetMs: 0, frozenMs: ms } : { offsetMs: ms - Date.now(), frozenMs: null };
        } else return bad();
        return json(res, 200, { ok: true, now: new Date(nowMs()).toISOString() });
      }
      case 'POST /admin/neis': { // 가짜 NEIS 설정: configured(설정 있음/없음), meal·schedule·timetable('ok'|'empty'|'error'), schoolKind(SCHOOL_KINDS)
        if ((body.configured !== undefined && typeof body.configured !== 'boolean') || ['meal', 'schedule', 'timetable'].some((k) => body[k] !== undefined && !NEIS_PARTS.includes(body[k])) || (body.schoolKind !== undefined && !SCHOOL_KINDS.includes(body.schoolKind))) return bad();
        for (const k of ['configured', 'meal', 'schedule', 'timetable', 'schoolKind']) if (body[k] !== undefined) state.neis[k] = body[k];
        const props = env.props;
        for (const k of Object.keys(FAKE_NEIS)) { if (state.neis.configured) props[k] = FAKE_NEIS[k]; else delete props[k]; }
        delete props.NEIS_LAST_GOOD;
        delete props.NEIS_SCHOOL_KIND; // 학교급은 학교기본정보에서 다시 읽게 한다
        for (const k of Object.keys(props)) if (k.startsWith('NEIS_LG_TT_')) delete props[k];
        for (const k of Object.keys(env.cache)) if (k.startsWith('NEIS_TT')) delete env.cache[k]; // 시간표 캐시·쉬는 중 표시
        env.run('neisClearCache_()'); // 실제 Info.js의 캐시 지우기
        return json(res, 200, { ok: true, neis: { ...state.neis } });
      }
      case 'POST /admin/bells': { // 가짜 종 시간(교시 시간): { periods: [{ start, end }], lunch?: { start, end } }를 실제 저장 모양(Script Properties)으로 넣는다. { clear: true }면 지운다. 가짜 시각이다.
        if (body.clear === true) { delete env.props.BELL_SCHEDULE; return json(res, 200, { ok: true, bells: null }); }
        const checked = validateSchedule({ periods: body.periods, lunch: body.lunch ?? null });
        if (!checked.ok) return bad();
        env.props.BELL_SCHEDULE = serializeBells({ periods: checked.value.periods, lunch: checked.value.lunch });
        return json(res, 200, { ok: true, bells: { periods: checked.value.periods, lunch: checked.value.lunch } });
      }
      case 'POST /admin/notice': { // 공지 저장·삭제 (실제 Notice.js의 saveNotices를 그대로 부른다). 공지 번호가 바뀌어 boardPoll 응답의 noticeRev도 바뀐다
        const result = plain(env.run(`(r) => saveNotices('${TEST_TEACHER_KEY}', r)`)(JSON.parse(JSON.stringify(body))));
        return json(res, 200, result);
      }
      case 'POST /admin/approve': { // 교사 폰의 승인·거절 대신: { r?, decision?: 'approve'|'reject' } (r이 없으면 가장 최근 대기 요청)
        if ((body.r !== undefined && typeof body.r !== 'string') || (body.decision !== undefined && typeof body.decision !== 'string')) return bad();
        const out = pairing.decide(body.r, body.decision ?? 'approve');
        log(`pair decide -> ${out.ok ? out.decision : 'error:' + out.error}`);
        return json(res, 200, out);
      }
      case 'GET /admin/pairs': // 연결 요청 목록(r·확인 숫자·학년·반·상태, h·S·토큰 없음)
        return json(res, 200, { ok: true, pairs: pairing.list(), counts: pairing.counts(), mode: pairing.mode() });
      case 'POST /admin/pair-mode': { // { classes?: 'roster'|'empty'|'error', directory?: 'ok'|'empty'|'error', directoryLimit?(1~20), notReady?, claimNotReady?, claimBusy?(횟수), unsupported?, autoApprove?, expiresInSec? }
        const m = pairing.setMode(body);
        return m ? json(res, 200, { ok: true, mode: m }) : bad();
      }
      case 'POST /admin/handover': { // 데이터 이전 ②: { movedTo?: 새 주소 | null(옮김 풀기), selfUrl?: 이 서버의 웹앱 주소(boardKnow가 확인하는 주소), seqFloor?: 순번 바닥 }
        const isUrl = (v) => typeof v === 'string' && /^https?:\/\/[^\s?#"'<>\\]{3,380}\/exec$/.test(v);
        if ((body.movedTo !== undefined && body.movedTo !== null && !isUrl(body.movedTo)) || (body.selfUrl !== undefined && !isUrl(body.selfUrl)) || (body.seqFloor !== undefined && !(Number.isInteger(body.seqFloor) && body.seqFloor >= 0))) return bad();
        if (body.selfUrl !== undefined) env.props.WEB_APP_URL = body.selfUrl;
        if (body.seqFloor !== undefined) env.props.SEQ_FLOOR = String(body.seqFloor);
        if (body.movedTo === null) delete env.props.MOVED_TO;
        else if (body.movedTo !== undefined) env.props.MOVED_TO = JSON.stringify({ to: body.movedTo, at: nowMs() }); // server/HandoverMove.js의 옮김 상태 모양(core/handover-move.js serializeMoved)
        log(`handover ${body.movedTo === undefined ? '' : body.movedTo === null ? 'moved-off ' : 'moved-on '}${body.selfUrl === undefined ? '' : 'self '}`.trim());
        return json(res, 200, { ok: true, moved: env.props.MOVED_TO !== undefined });
      }
      case 'POST /admin/mode': {
        if (typeof body.redirect !== 'boolean') return bad();
        state.redirect = body.redirect;
        return json(res, 200, { ok: true, redirect: state.redirect });
      }
      case 'POST /admin/reset':
        reset();
        return json(res, 200, { ok: true });
      default:
        return json(res, 404, { ok: false, error: 'not_found' });
    }
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const run = async () => {
      if (url.pathname.startsWith('/admin/')) return handleAdmin(req, res, url);
      if (url.pathname === '/exec' && req.method === 'POST') return handleExecPost(req, res);
      if (url.pathname === '/exec' && req.method === 'GET') return handleExecGet(req, res, url);
      if (url.pathname === '/gas/call' && req.method === 'POST') return handleGasCall(req, res);
      if (url.pathname === '/macros/echo' && req.method === 'GET') return handleEcho(req, res, url);
      if (url.pathname === '/directory' && req.method === 'GET') { const r = pairing.search(url.searchParams.get('q'), req.headers.host); return json(res, r.status, r.body); }
      return json(res, 404, { ok: false, error: 'not_found' });
    };
    run().catch(() => { if (!res.headersSent) json(res, 500, { ok: false, error: 'server_error' }); else res.destroy(); });
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });

  return {
    server,
    listen(port = 8787, host = options.host ?? '127.0.0.1') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => resolve(server.address().port));
      });
    },
    close() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      for (const s of sockets) s.destroy();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

function classSummary(roster) {
  const map = new Map();
  for (const [g, c] of roster) map.set(`${g}-${c}`, (map.get(`${g}-${c}`) ?? 0) + 1);
  return [...map].map(([k, count]) => { const [grade, klass] = k.split('-').map(Number); return { grade, class: klass, count }; });
}

// ---------- 명령줄 ----------
function main() {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const port = Number(opt('--port') ?? 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error('--port는 0~65535 정수여야 합니다'); process.exit(1); }
  const fake = createFakeBoardServer({ redirect: args.includes('--redirect'), host: opt('--host'), runShim: args.includes('--run-shim') });
  fake.listen(port).then((p) => {
    console.log(`가짜 보드 서버: http://127.0.0.1:${p}/exec (에뮬레이터는 http://10.0.2.2:${p}, 폰은 adb reverse tcp:${p} tcp:${p})`);
    console.log(args.includes('--redirect') ? 'POST는 302 뒤 JSON으로 응답한다 (--redirect)' : 'POST는 바로 JSON으로 응답한다');
  });
  process.on('SIGINT', () => fake.close().then(() => process.exit(0)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
