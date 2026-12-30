// 시나리오 실행 맥락 (이슈 #69): 한 대의 기기와 가짜 보드 서버를 묶어 시나리오가 쓰는 도우미를 준다.
// 기기 쪽 모든 명령은 adb.mjs의 방패(-s 일련번호, 에뮬레이터는 emulator-숫자만, 폰은 허락 필요)를 거친다.
// 학생 정보는 가짜 서버의 가명 명단뿐이다. 서버·토큰·연결 코드는 저장소에 쓰지 않고 실행 때 만든다.
import { createFakeBoardServer, FAKE_TOKEN } from '../../fake-board-server.mjs';
import { evaluate, CALL_PROBE, INFO_PROBE, STANDBY_PROBE } from '../webview-eval.mjs';
import { judge } from './judge.mjs';
import { overlayWindowState, parseRawScreencap } from './screen-truth.mjs';

export const PKG = 'kr.chilpari.board';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CRASH_WAIT_MS = 15000; // Page.crash 뒤 페이지가 사라졌다는 알림을 기다리는 한도(crashRenderer)

// 조건이 참이 될 때까지 기다린다. 참이 된 값을 돌려주고, 시간이 지나면 null.
export async function until(fn, timeoutMs, stepMs = 500) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() >= end) return null;
    await sleep(stepMs);
  }
}

export async function createContext({ adb, apk, log = () => {} }) {
  const kind = adb.kind;
  const serverLog = []; // 가짜 서버가 남긴 줄(토큰이 없어야 한다. 시나리오 11이 확인한다)
  const fake = createFakeBoardServer({ log: (line) => { serverLog.push(line); if (serverLog.length > 5000) serverLog.shift(); }, runShim: true }); // runShim: 화면의 google.script.run 대역(boardInfo용)
  const port = await fake.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const api = Number(adb.shout('getprop', 'ro.build.version.sdk'));
  const sizeText = adb.shout('wm', 'size');
  const m = sizeText.match(/(\d+)x(\d+)/);
  const screen = m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 1080, h: 1920 };
  const restore = []; // 끝에 되돌릴 일(폰의 설정을 바꿨다면 반드시)
  const forwards = new Map(); // 앱 pid -> 로컬 포트

  async function admin(method, path, body, at = base) {
    let last;
    for (let i = 0; i < 3; i++) {
      try {
        const r = await fetch(at + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
        return await r.json();
      } catch (e) {
        last = e;
        await sleep(400);
      }
    }
    throw new Error(`admin ${method} ${path} 실패: ${last?.cause?.code ?? last?.message}`);
  }

  // 기기에서 가짜 서버로 가는 주소: 에뮬레이터는 10.0.2.2(호스트 루프백), 폰은 adb reverse로 연 루프백.
  let deviceHost;
  if (kind === 'phone') {
    const r = adb.run(['reverse', `tcp:${port}`, `tcp:${port}`]);
    if (r.code !== 0) throw new Error('adb_reverse_failed');
    restore.push(() => adb.run(['reverse', '--remove', `tcp:${port}`]));
    deviceHost = `127.0.0.1:${port}`;
  } else {
    deviceHost = `10.0.2.2:${port}`;
  }
  const code = (token = FAKE_TOKEN) => `http://${deviceHost}/exec#${token}`;
  const deviceUrl = `http://${deviceHost}/exec`; // 기기가 보는 이 서버의 웹앱 주소

  // ---- 데이터 이전 ②: 같은 토큰을 가진 두 번째 가짜 서버(새 계정의 칠팔이 흉내). 한 번만 만든다 ----
  const extra = [];
  async function newServer() {
    const b = createFakeBoardServer({ log: (line) => { serverLog.push('[B] ' + line); }, runShim: true });
    const bPort = await b.listen(0, '127.0.0.1');
    const bBase = `http://127.0.0.1:${bPort}`;
    extra.push(b);
    let host;
    if (kind === 'phone') {
      const r = adb.run(['reverse', `tcp:${bPort}`, `tcp:${bPort}`]);
      if (r.code !== 0) throw new Error('adb_reverse_failed');
      restore.push(() => adb.run(['reverse', '--remove', `tcp:${bPort}`]));
      host = `127.0.0.1:${bPort}`;
    } else {
      host = `10.0.2.2:${bPort}`;
    }
    const bAdmin = (method, path, body) => admin(method, path, body, bBase);
    return {
      port: bPort,
      deviceUrl: `http://${host}/exec`,
      admin: bAdmin,
      pollCount: async () => (await bAdmin('GET', '/admin/state')).pollCount,
      reports: async () => (await bAdmin('GET', '/admin/reports')).reports,
      async seed(number, key = `b${number}`) {
        const res = await bAdmin('POST', '/admin/seed', { grade: 1, class: 1, type: 'STUDENT', number });
        if (!res.ok) throw new Error('seed_failed');
        return { key, number, tail: res.call.id.slice(-8), id: res.call.id, seq: res.call.seq, seededAtMs: Date.now() };
      },
      async waitStage(call, stage, timeoutMs) {
        return await until(async () => (await bAdmin('GET', '/admin/reports')).reports.find((r) => r.tail === call.tail && r.stage === stage && String(r.outcome).startsWith('ok:')), timeoutMs, 300);
      },
    };
  }

  const pidOf = () => adb.shout('pidof', PKG).split(/\s+/)[0] || '';
  const serviceDump = () => adb.sh('dumpsys', 'activity', 'services', PKG).stdout;
  const serviceRunning = () => /ServiceRecord.*BoardService/.test(serviceDump());
  const serviceForeground = () => serviceRunning() && /isForeground=true/.test(serviceDump());
  const focusLine = () => adb.sh('dumpsys', 'window').stdout.split('\n').filter((l) => /mCurrentFocus/.test(l)).join(' ');
  const appInFront = () => focusLine().includes(PKG);
  const logcat = () => adb.run(['logcat', '-d', '-v', 'threadtime', '-s', 'ChilpariService:I', 'ChilpariFakeTts:I', 'ChilpariBoot:I', 'AndroidRuntime:E']).stdout;
  const logLines = (re) => logcat().split('\n').filter((l) => re.test(l));
  const wakefulness = () => (adb.sh('dumpsys', 'power').stdout.match(/mWakefulness=(\w+)/) ?? [])[1] ?? '';
  const pollCount = async () => (await admin('GET', '/admin/state')).pollCount;
  const reports = async () => (await admin('GET', '/admin/reports')).reports;
  const infoCount = async () => (await admin('GET', '/admin/state')).infoCount;

  // ---- 화면의 글자(WebView 원격 점검) ----
  async function webPort() {
    const pid = pidOf();
    if (!pid) return null;
    if (forwards.has(pid)) return forwards.get(pid);
    const r = adb.run(['forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`]);
    if (r.code !== 0) return null;
    const p = Number(r.stdout.trim());
    if (!Number.isInteger(p)) return null;
    for (const [oldPid, oldPort] of forwards) { adb.run(['forward', '--remove', `tcp:${oldPort}`]); forwards.delete(oldPid); }
    forwards.set(pid, p);
    return p;
  }
  async function probe(expr = CALL_PROBE) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const p = await webPort();
      if (p === null) return null;
      try {
        return JSON.parse(await evaluate({ port: p, expr, timeoutMs: 3000 }));
      } catch (e) {
        for (const [pid, port] of forwards) { adb.run(['forward', '--remove', `tcp:${port}`]); forwards.delete(pid); }
      }
    }
    return null;
  }
  const probeInfo = () => probe(INFO_PROBE);
  const probeStandby = () => probe(STANDBY_PROBE);
  // 렌더러를 죽이고 { ok, detail }을 돌려준다. ok는 CDP가 페이지가 사라졌다고 알렸거나(Inspector.detached·targetCrashed)
  // 명령을 보낸 뒤 연결이 끊겼다는 뜻이다. 에뮬레이터에서는 Page.crash 뒤 그 알림까지 2~3초 걸릴 때가 있어
  // 예전 3초 한도에 걸려 렌더러가 실제로 죽었는데도 실패로 나왔다(이슈 #177). 기다림은 넉넉히 15초로 둔다.
  async function crashRenderer() {
    const p = await webPort();
    if (p === null) return { ok: false, detail: '점검 포트 없음' };
    const t0 = Date.now();
    try {
      const r = await evaluate({ port: p, method: 'Page.crash', timeoutMs: CRASH_WAIT_MS });
      if (r && r.gone) return { ok: true, detail: `${r.gone}, ${Date.now() - t0}ms` };
      return { ok: false, detail: 'Page.crash에 응답이 왔다(페이지가 살아 있다)' };
    } catch (e) {
      return { ok: false, detail: `${e.message}, ${Date.now() - t0}ms` };
    }
  }
  const isShown = (pr, number) => !!pr && pr.visible.includes('call') && new RegExp(`^${number}번 \\S+`).test(pr.title);

  // ---- 호출 ----
  const observations = [];
  const calls = [];
  async function seed(number, key = `n${number}`, extra = {}) {
    const res = await admin('POST', '/admin/seed', { grade: 1, class: 1, type: 'STUDENT', number, ...extra });
    if (!res.ok) throw new Error('seed_failed');
    const call = { key, number, tail: res.call.id.slice(-8), id: res.call.id, seededAtMs: Date.now(), expect: 'full' };
    calls.push(call);
    return call;
  }
  async function observe(call) {
    const pr = await probe();
    const visible = isShown(pr, call.number);
    observations.push({ wallMs: Date.now(), key: call.key, visible });
    return { pr, visible };
  }
  async function waitStage(call, stage, timeoutMs) {
    return await until(async () => (await reports()).find((r) => r.tail === call.tail && r.stage === stage && String(r.outcome).startsWith('ok:')), timeoutMs, 300);
  }
  // 호출이 보이는 동안 주기적으로 관찰한다(기록은 판정에 쓰인다). 마지막으로 보인 시각을 돌려준다.
  async function watchVisible(call, ms, stepMs = 400) {
    let lastVisible = null;
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const { visible } = await observe(call);
      if (visible) lastVisible = Date.now();
      await sleep(stepMs);
    }
    return lastVisible;
  }
  // 보이던 호출이 사라질 때까지. wasVisible: 이미 보이는 것을 확인한 뒤 부른 경우(터치 직후처럼 첫 관찰이 이미 닫힘이어도 닫힌 것으로 본다)
  async function untilHidden(call, timeoutMs, { wasVisible = false } = {}) {
    let lastVisible = wasVisible ? Date.now() : null;
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const { visible } = await observe(call);
      if (visible) lastVisible = Date.now();
      else if (lastVisible !== null) return { closed: true, lastVisible };
      await sleep(500);
    }
    return { closed: false, lastVisible };
  }

  // ---- 기기 준비 ----
  let installed = false;
  function install() {
    if (installed) return;
    const r = adb.run(['install', '-r', apk], { timeoutMs: 180000 });
    if (r.code !== 0 || !/Success/.test(r.stdout)) throw new Error('install_failed');
    installed = true;
  }
  let ttsPrev;
  function useFakeTts() {
    if (ttsPrev === undefined) {
      const cur = adb.shout('settings', 'get', 'secure', 'tts_default_synth');
      ttsPrev = cur;
      restore.push(() => (cur === '' || cur === 'null' ? adb.sh('settings', 'delete', 'secure', 'tts_default_synth') : adb.sh('settings', 'put', 'secure', 'tts_default_synth', cur)));
    }
    adb.sh('settings', 'put', 'secure', 'tts_default_synth', PKG);
  }
  // 시나리오 시작 상태: 서버 초기화, 앱 데이터 지움, 권한, 연결. 연결 코드는 디버그 입구로 넣는다.
  // neis: 가짜 서버의 급식·학사일정·시간표 설정({ configured, meal, schedule, timetable, schoolKind }). 화면이 처음 불러 가기 전에(연결 전에) 정한다.
  // bells: 가짜 서버의 종 시간({ periods: [{ start, end }], lunch? }, 'HH:MM' 가짜 시각). 보드는 기기 시계로 지금 교시를 가른다.
  // serverNow: 가짜 서버의 시계를 이 시각(ISO)으로 옮긴다(기기 시계는 그대로). 주말·평일 시간표처럼 서버가 말하는 '오늘'을 시험할 때만 쓴다.
  async function setup({ overlay = 'allow', notifications = 'grant', connect = true, token, neis, serverNow, bells } = {}) {
    install();
    await admin('POST', '/admin/reset', {});
    if (neis) await admin('POST', '/admin/neis', neis);
    if (serverNow) await admin('POST', '/admin/clock', { setIso: serverNow });
    if (bells) await admin('POST', '/admin/bells', bells);
    serverLog.length = 0;
    // 앞 시나리오가 남긴 화면(예: 설정 앱)을 걷고 홈 화면에서 시작한다. 설정 앱은 다른 앱의 오버레이를 숨겨서
    // 그 위에서는 호출이 화면에 없고 표시 시도도 보고되지 않는다(#245). 앞 화면이 필요한 시나리오는 setup 뒤에 스스로 정한다.
    adb.sh('input', 'keyevent', 'KEYCODE_HOME');
    calls.length = 0;
    observations.length = 0;
    adb.sh('dumpsys', 'deviceidle', 'unforce');
    adb.sh('am', 'force-stop', PKG);
    adb.sh('pm', 'clear', PKG);
    if (kind !== 'phone') useFakeTts(); // 폰에서는 시스템 TTS 설정을 바꾸지 않는다
    adb.sh('appops', 'set', PKG, 'SYSTEM_ALERT_WINDOW', overlay);
    if (api >= 33) adb.sh('pm', notifications === 'grant' ? 'grant' : 'revoke', PKG, 'android.permission.POST_NOTIFICATIONS');
    adb.run(['logcat', '-c']);
    if (!connect) return { saved: null };
    // API 31+는 앱이 뒤에 있으면 foreground 서비스를 못 띄운다(ForegroundServiceStartNotAllowedException). 연결 저장 전에 앱 화면을 앞으로 한 번 올린다.
    if (api >= 31) {
      adb.sh('am', 'start', '-n', `${PKG}/.MainActivity`);
      await sleep(1500);
    }
    // 에뮬레이터를 막 켠 뒤 첫 시나리오에서는 앱 프로세스가 처음 뜨는 중이라 방송에 결과(data)가 없을 수 있다. 몇 번 다시 보낸다(저장은 멱등).
    let saved = null;
    for (let attempt = 0; attempt < 4 && saved !== 'Saved'; attempt++) {
      if (attempt > 0) await sleep(3000);
      const out = adb.sh('am', 'broadcast', '-n', `${PKG}/.debug.DebugConnectionReceiver`, '-a', 'kr.chilpari.board.debug.SET_CONNECTION', '--es', 'code', code(token), '--ei', 'grade', '1', '--ei', 'class', '1').stdout;
      saved = (out.match(/data="(\w+)"/) ?? [])[1] ?? null;
    }
    if (saved !== 'Saved') throw new Error(`connect_failed:${saved}`);
    const first = await until(async () => (await pollCount()) > 0, 40000, 500);
    if (!first) throw new Error('no_first_poll');
    return { saved };
  }
  // 화면: 켜고 잠금 해제
  function wake() {
    adb.sh('input', 'keyevent', 'KEYCODE_WAKEUP');
    adb.sh('wm', 'dismiss-keyguard');
  }
  // 다른 앱을 앞에 둔다. 폰은 개인 화면이 나오지 않게 설정 앱 대신 홈으로 간다.
  function foreignAppFront() {
    if (kind === 'phone') adb.sh('input', 'keyevent', 'KEYCODE_HOME');
    else adb.sh('am', 'start', '-a', 'android.settings.SETTINGS');
  }
  function tapCenter() { adb.sh('input', 'tap', String(Math.round(screen.w / 2)), String(Math.round(screen.h / 2))); }

  async function judged() { return judge({ calls: calls.map((c) => ({ ...c })), reports: await reports(), observations: observations.slice() }); }

  async function screenshot(file, writeFile) {
    if (kind === 'phone' && !appInFront()) return false; // 폰: 우리 앱이 앞에 있을 때만 캡처한다(개인 화면 보호)
    const r = adb.run(['exec-out', 'screencap', '-p']);
    if (r.code !== 0 || r.raw.length === 0) return false;
    writeFile(file, r.raw);
    return true;
  }

  // 우리 오버레이 창이 창 관리자 기준으로 화면에 있는가(#245). WebView 글자 점검은 시스템이 창을 숨겨도 '보인다'고 답한다.
  function overlayWindow() { return overlayWindowState(adb.sh('dumpsys', 'window', 'windows').stdout, PKG); }
  // 원본 화면 캡처(픽셀 비교용, 파일로 남기지 않는다). 폰은 개인 화면이 담길 수 있어 찍지 않는다(null).
  function rawScreen() {
    if (kind === 'phone') return null;
    const r = adb.run(['exec-out', 'screencap']);
    return r.code === 0 ? parseRawScreencap(r.raw) : null;
  }

  async function cleanup() {
    adb.sh('dumpsys', 'deviceidle', 'unforce');
    adb.sh('dumpsys', 'battery', 'reset');
    wake();
    adb.sh('am', 'force-stop', PKG);
    adb.sh('appops', 'set', PKG, 'SYSTEM_ALERT_WINDOW', 'default');
    if (api >= 33) adb.sh('pm', 'revoke', PKG, 'android.permission.POST_NOTIFICATIONS');
    adb.sh('pm', 'clear', PKG);
    for (const [pid, p] of forwards) { adb.run(['forward', '--remove', `tcp:${p}`]); forwards.delete(pid); }
    for (const undo of restore.reverse()) { try { undo(); } catch (e) { /* 되돌리기 실패는 보고서 쪽에서 알린다 */ } }
    if (kind === 'phone') adb.run(['uninstall', PKG]);
    for (const b of extra) await b.close();
    await fake.close();
  }

  return {
    adb, kind, api, screen, port, admin, code, deviceUrl, newServer, calls, observations, install, setup, wake, foreignAppFront, tapCenter, seed, observe, watchVisible, untilHidden,
    waitStage, probe, probeInfo, probeStandby, infoCount, serverLog, crashRenderer, reports, pollCount, pidOf, serviceRunning, serviceForeground, focusLine, appInFront, logcat, logLines, wakefulness,
    judged, screenshot, overlayWindow, rawScreen, cleanup, until, sleep, log,
  };
}
