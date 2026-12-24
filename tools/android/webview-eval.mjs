// 앱의 WebView 화면에서 자바스크립트 식을 한 번 평가해 결과를 출력한다 (이슈 #69, 시나리오 ①의 "화면의 가명 글자 확인").
// debug 빌드는 WebView 원격 점검이 켜져 있다(OverlayWebViewHost의 webDebugging). release는 꺼져 있어 이 길이 없다.
// 이 도구는 adb forward로 열린 로컬 포트(루프백)에만 붙는다. 학생 정보는 화면에 있는 가명 글자뿐이다.
//
// 사용: node tools/android/webview-eval.mjs --port <forward한 로컬 포트> [--expr <식>] [--timeout-ms 5000]
//   --method <CDP 명령>  식 대신 이 명령을 보낸다(예: Page.crash, 렌더러 종료 시험용)
//   --expr 기본값: 화면에 보이는 main 구획과 호출 화면의 글자를 JSON으로 돌려주는 식(CALL_PROBE)
// 종료 코드: 0 성공(결과는 표준 출력의 JSON 한 줄), 2 사용법 오류, 3 연결·평가 실패
import { argv, exit, stdout, stderr } from 'node:process';
import { fileURLToPath } from 'node:url';

// 화면에 보이는 구획의 id와 호출 화면 글자. 숨겨진([hidden]) 것은 빼고, 글자는 화면에 렌더된 것(innerText)만 쓴다.
export const CALL_PROBE = `(() => {
  const visible = [...document.querySelectorAll('main')].filter((m) => !m.hidden && getComputedStyle(m).display !== 'none').map((m) => m.id);
  const text = (id) => { const e = document.getElementById(id); return e && !e.closest('[hidden]') ? e.innerText : ''; };
  return JSON.stringify({ visible, title: text('call-title'), place: text('call-place'), message: text('call-message'), standby: text('class-name') });
})()`;

// 대기 화면의 급식·학사일정 구획(#meal, #ev)과 화면 전체 글자. 숨겨진 것은 빈 글자로 본다(가짜 급식·일정 글자만 나오는 시험용).
// infoVisible: 급식 목록(#meal-list) 또는 학사일정 목록(#ev-list)이 보인다. infoText: 두 구획의 글자.
export const INFO_PROBE = `(() => {
  const shown = (e) => !!e && !e.closest('[hidden]') && e.getClientRects().length > 0;
  const byId = (id) => document.getElementById(id);
  const meal = shown(byId('meal-list'));
  const ev = shown(byId('ev-list'));
  const text = (id, on) => (on ? byId(id).innerText : '');
  return JSON.stringify({ standbyVisible: shown(byId('standby')), infoVisible: meal || ev, mealVisible: meal, evVisible: ev, infoText: (text('meal-list', meal) + '\\n' + text('ev-list', ev)).trim(), bodyText: document.body ? document.body.innerText : '' });
})()`;

// 대기 화면 한 화면(시계·지금 카드·오늘 하루 카드·주간 시간표·급식·일정·공지)의 DOM 점검 (이슈 #138). 보이는지는 숨김 속성·렌더 여부로, 오늘 열 강조는 th·td의 class(today/past/future/plain)로 본다.
// 숨겨진 구획의 글자는 빈 글자로 돌려준다. 학생 정보는 없고 가짜 과목·가짜 공지 글자뿐이다.
export const STANDBY_PROBE = `(() => {
  const shown = (e) => !!e && !e.closest('[hidden]') && e.getClientRects().length > 0;
  const byId = (id) => document.getElementById(id);
  const tt = byId('timetable');
  const table = shown(tt) ? byId('tt-table').querySelector('table') : null;
  const rows = table ? [...table.querySelectorAll('tr')] : [];
  const head = rows.length ? [...rows[0].querySelectorAll('th')].slice(1) : [];
  const notices = byId('notices');
  const mealOn = shown(byId('meal-list'));
  const evOn = shown(byId('ev-list'));
  const t = (e) => (e ? e.textContent : '');
  const tx = (e, sel) => t(e.querySelector(sel));
  const dayCards = (id) => [...byId(id).children].map((c) => ({ cls: c.className, text: c.textContent, n: tx(c, '.n'), s: tx(c, '.s'), t: tx(c, '.t') }));
  return JSON.stringify({
    standbyVisible: shown(byId('standby')),
    clockVisible: shown(byId('clock')),
    now: shown(byId('now')) ? { lab: t(byId('now-lab')), sub: t(byId('now-sub')), rem: t(byId('now-rem')), barVisible: shown(byId('now-bar')), tone: byId('now').className } : null,
    strip: dayCards('strip'),
    stripCls: byId('strip').className,
    tl: dayCards('tl'),
    timetableVisible: shown(tt),
    week: shown(tt) ? byId('tt-week').textContent : '',
    thisBtn: shown(byId('tt-this')),
    nextBtn: shown(byId('tt-next')),
    prevBtn: shown(byId('tt-prev')),
    thisDisabled: !!byId('tt-this') && byId('tt-this').disabled,
    tableDim: shown(tt) && byId('tt-table').classList.contains('loading'),
    head: head.map((th) => ({ dow: (th.querySelector('.tt-dow') || {}).textContent || '', md: (th.querySelector('.tt-md') || {}).textContent || '', cls: th.className })),
    rows: rows.slice(1).map((tr) => ({ period: (tr.querySelector('th') || {}).textContent || '', cells: [...tr.querySelectorAll('td')].map((td) => ({ text: td.textContent, cls: td.className })) })),
    ttNote: shown(tt) ? byId('tt-note').textContent : '',
    ttMsg: shown(byId('tt-msg')) ? byId('tt-msg').textContent : '',
    mealVisible: mealOn,
    mealTag: shown(byId('meal-tag')) ? byId('meal-tag').textContent : '',
    mealKcal: mealOn ? byId('meal-kcal').textContent : '',
    mealItems: mealOn ? [...byId('meal-list').children].map((li) => ({ name: [...li.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''), nums: tx(li, 'small') })) : [],
    mealMsg: shown(byId('meal-msg')) ? byId('meal-msg').textContent : '',
    evVisible: evOn,
    events: evOn ? [...byId('ev-list').children].map((r) => ({ d: tx(r, '.d'), title: [...(r.querySelector('.w') || { childNodes: [] }).childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''), sub: tx(r, '.w small'), today: /\\btoday\\b/.test(r.className) })) : [],
    evMsg: shown(byId('ev-msg')) ? byId('ev-msg').textContent : '',
    infoVisible: mealOn || evOn,
    infoText: ((mealOn ? byId('meal-list').innerText : '') + '\\n' + (evOn ? byId('ev-list').innerText : '')).trim(),
    noticeCardVisible: shown(byId('notice-card')),
    noticesVisible: shown(notices),
    noticesEmptyVisible: shown(byId('notices-empty')),
    notices: shown(notices) ? [...notices.querySelectorAll('.notice')].map((n) => n.textContent) : [],
    noticeDates: shown(notices) ? [...notices.querySelectorAll('.notice')].map((n) => tx(n, '.notice-date')) : [],
    bodyText: document.body ? document.body.innerText : ''
  });
})()`;

// /proc/net/unix 글에서 WebView 점검 소켓 이름들을 찾는다(앱 프로세스마다 pid가 붙는다).
export function findDevtoolsSockets(procNetUnix) {
  const names = [];
  for (const line of String(procNetUnix).split('\n')) {
    const m = line.match(/@(webview_devtools_remote_(\d+))\s*$/);
    if (m) names.push({ name: m[1], pid: Number(m[2]) });
  }
  return names;
}

// 앱 프로세스의 pid와 맞는 소켓을 고른다. pid를 모르면 하나뿐일 때만 돌려준다.
export function pickSocket(sockets, pid) {
  if (pid) return sockets.find((s) => s.pid === Number(pid)) ?? null;
  return sockets.length === 1 ? sockets[0] : null;
}

export function parseArgs(args) {
  const out = { port: null, expr: CALL_PROBE, timeoutMs: 5000, method: null };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--port') out.port = Number(args[++i]);
    else if (a === '--expr') out.expr = args[++i];
    else if (a === '--timeout-ms') out.timeoutMs = Number(args[++i]);
    else if (a === '--method') out.method = args[++i];
    else return { error: `알 수 없는 인자: ${a}` };
  }
  if (!Number.isInteger(out.port) || out.port < 1024 || out.port > 65535) return { error: '--port는 1024~65535 숫자여야 한다' };
  if (typeof out.expr !== 'string' || out.expr === '') return { error: '--expr가 비었다' };
  if (!Number.isInteger(out.timeoutMs) || out.timeoutMs < 500 || out.timeoutMs > 60000) return { error: '--timeout-ms는 500~60000이어야 한다' };
  return out;
}

// CDP가 "페이지(렌더러)가 사라졌다"고 알리는 이벤트를 알아본다. 아니면 null.
// 렌더러가 죽으면 브라우저 쪽 점검 서버가 먼저 `Inspector.detached`(reason "Render process gone.")나
// `Inspector.targetCrashed`를 보내고, 소켓은 앱이 죽은 WebView를 치운 뒤에야 닫힌다(이슈 #177).
export function targetGoneEvent(msg) {
  if (!msg || typeof msg.method !== 'string') return null;
  if (msg.method === 'Inspector.targetCrashed') return 'targetCrashed';
  if (msg.method === 'Inspector.detached') return `detached(${msg.params?.reason ?? ''})`;
  return null;
}

// method를 주면 식 평가 대신 그 CDP 명령을 보낸다. `Page.crash`처럼 응답 없이 페이지가 사라지는 명령은
// 사라졌다는 이벤트(targetGoneEvent)나 명령을 보낸 뒤의 연결 끊김을 성공으로 보고 { gone: '<무엇을 봤는지>' }를 돌려준다.
// 응답(id 1)이 오면 { result }를 돌려준다. timeoutMs는 /json 조회와 소켓 대기에 각각 걸린다.
export async function evaluate({ port, expr, timeoutMs, method, params }) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(timeoutMs) })).json();
  const page = list.find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
  if (!page) throw new Error('page_not_found');
  const wsUrl = new URL(page.webSocketDebuggerUrl);
  if (wsUrl.hostname !== '127.0.0.1' && wsUrl.hostname !== 'localhost') wsUrl.hostname = '127.0.0.1'; // 루프백으로만
  wsUrl.port = String(port);
  return await new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl.toString());
    let sent = false;
    let settled = false;
    const finish = (fn, v) => { if (settled) return; settled = true; clearTimeout(timer); try { ws.close(); } catch (e) { /* 이미 닫힘 */ } fn(v); };
    const timer = setTimeout(() => finish(reject, new Error('timeout')), timeoutMs);
    ws.onopen = () => { ws.send(JSON.stringify(method ? { id: 1, method, params: params ?? {} } : { id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true } })); sent = true; };
    // 명령을 보내기 전의 오류·끊김은 실패다(페이지가 사라졌다는 증거가 아니다).
    ws.onerror = () => { if (method && sent) finish(resolve, { gone: 'socket_error' }); else finish(reject, new Error('ws_error')); };
    ws.onclose = () => { if (method && sent) finish(resolve, { gone: 'socket_closed' }); else finish(reject, new Error('ws_closed')); };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      const gone = method ? targetGoneEvent(msg) : null;
      if (gone) { finish(resolve, { gone }); return; }
      if (msg.id !== 1) return;
      if (msg.error || msg.result?.exceptionDetails) finish(reject, new Error('eval_error'));
      else finish(resolve, method ? { result: msg.result ?? null } : msg.result?.result?.value);
    };
  });
}

if (fileURLToPath(import.meta.url) === argv[1]) {
  const opts = parseArgs(argv.slice(2));
  if (opts.error) { stderr.write(opts.error + '\n'); exit(2); }
  try {
    const value = await evaluate(opts);
    stdout.write((typeof value === 'string' ? value : JSON.stringify(value)) + '\n');
    exit(0);
  } catch (e) {
    stderr.write(`평가 실패: ${e.message}\n`);
    exit(3);
  }
}
