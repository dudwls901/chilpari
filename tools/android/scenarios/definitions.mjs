// 기기 시나리오 11개 (이슈 #69, docs/spec-poc2.md 5-2·5-3). 각 시나리오는 (ctx, t)를 받아 `t.check(이름, 통과 여부, 설명)`로 확인을 쌓는다.
// 합격은 가짜 서버의 보고 기록과 화면(WebView 글자) 관찰로 `judge.mjs`가 정한다.
// 에뮬레이터는 소리가 안 나므로(-no-audio) 소리는 가짜 TTS 엔진이 받은 문장 횟수로만 본다. 실제 소리·HDMI·보드 펌웨어는 보드에서 사람이 본다.
import { CONFIG } from '../../../core/config.js';
import { PKG, sleep, until } from './context.mjs';
import { FAKE_TOKEN } from '../../fake-board-server.mjs';

const DISPLAY_WAIT_MS = 20000;
const AUTO_CLOSE_MS = CONFIG.AUTO_CLOSE_SEC * 1000;
const speakLines = (ctx) => ctx.logLines(/ChilpariFakeTts: speak n=/);

// 보고 두 개(RECEIVED, DISPLAYED)가 성공으로 기록되고 화면에 글자가 보이는 데까지를 확인한다.
async function expectFullDisplay(ctx, t, call, label) {
  const received = await ctx.waitStage(call, 'RECEIVED', DISPLAY_WAIT_MS);
  t.check(`${label}: RECEIVED 보고`, !!received);
  const displayed = await ctx.waitStage(call, 'DISPLAYED', DISPLAY_WAIT_MS);
  t.check(`${label}: DISPLAYED 보고`, !!displayed);
  const seen = await ctx.until(async () => (await ctx.observe(call)).visible, 6000, 400);
  const pr = await ctx.probe();
  t.check(`${label}: 화면에 호출 글자(가명)가 보인다`, !!seen, pr ? `보이는 구획 ${JSON.stringify(pr.visible)}, 제목 '${pr.title}'` : '화면 점검 실패');
  return { received, displayed };
}

// 대기 화면의 급식·일정 구획이 보일 때까지(가짜 서버가 준 가짜 글자). 보이면 { standbyVisible, infoVisible, infoText, bodyText }.
const waitInfoShown = (ctx, ms = 45000) => ctx.until(async () => { const p = await ctx.probeInfo(); return p && p.infoVisible && p.infoText ? p : null; }, ms, 700);

// 토큰이 로그(앱 태그와 전체 logcat)·화면 글자·보고 기록·가짜 서버 로그 어디에도 없다. 전체 값과 앞 24자 둘 다 찾는다.
async function expectNoTokenAnywhere(ctx, t, label) {
  const parts = [FAKE_TOKEN, FAKE_TOKEN.slice(0, 24)];
  const has = (text) => parts.some((p) => String(text).includes(p));
  const pr = await ctx.probeInfo();
  t.check(`${label}: 토큰이 앱 로그에 없다`, !has(ctx.logcat()));
  // adbd가 시험 도구의 adb 명령줄(디버그 연결 입구에 넣는 가짜 토큰)을 로그에 남기는 기기가 있다(폰). 앱이 낸 로그가 아니므로 adbd 줄은 뺀다.
  const deviceLog = ctx.adb.run(['logcat', '-d', '-v', 'threadtime']).stdout.split('\n').filter((l) => !/^\S+\s+\S+\s+\d+\s+\d+\s+\w\s+adbd\s*:/.test(l)).join('\n');
  t.check(`${label}: 토큰이 기기 전체 logcat에 없다(adbd 줄 제외)`, !has(deviceLog));
  t.check(`${label}: 토큰이 화면 글자에 없다`, !!pr && !has(pr.bodyText), pr ? '' : '화면 점검 실패');
  t.check(`${label}: 토큰이 서버 보고 기록에 없다`, !has(JSON.stringify(await ctx.reports())));
  t.check(`${label}: 토큰이 가짜 서버 로그에 없다`, !has(ctx.serverLog.join('\n')));
}

export const SCENARIOS = [
  {
    id: 1,
    name: '호출 전 과정 (접수 → 보드 수신 → 표시 시도, 자동 닫힘·터치 뒤 보고 없음)',
    async run(ctx, t) {
      await ctx.setup();
      const a = await ctx.seed(2, 'auto');
      await expectFullDisplay(ctx, t, a, '호출 A');
      const pr = await ctx.probe();
      t.check('호출 A 제목이 "번호 이름" 모양이다', !!pr && /^2번 \S+/.test(pr.title), pr?.title);
      // 자동 닫힘: 보고 경로가 없으므로 닫힌 뒤 서버에 새 보고가 없어야 한다
      const closing = await ctx.untilHidden(a, AUTO_CLOSE_MS + 15000);
      t.check(`호출 A가 자동으로 닫힌다(${CONFIG.AUTO_CLOSE_SEC}초)`, closing.closed);
      a.closedAtMs = closing.lastVisible ?? Date.now();
      await sleep(5000);
      // 터치로 닫기
      const b = await ctx.seed(3, 'touch');
      await expectFullDisplay(ctx, t, b, '호출 B');
      b.closedAtMs = Date.now();
      ctx.tapCenter();
      const touched = await ctx.untilHidden(b, 8000, { wasVisible: true });
      t.check('화면을 터치하면 호출 B가 닫힌다', touched.closed);
      await sleep(5000);
      await t.judge();
    },
  },
  {
    id: 2,
    name: '다른 앱이 앞에 있을 때 (오버레이 권한 있음/없음, 앱 화면이 앞이면 앱 화면)',
    async run(ctx, t) {
      // (a) 권한 있음: 다른 앱이 앞에 있어도 오버레이로 뜨고 보고된다
      await ctx.setup({ overlay: 'allow' });
      ctx.foreignAppFront();
      await sleep(2500);
      t.check('다른 앱이 앞에 있다(우리 앱이 아니다)', !ctx.appInFront(), ctx.kind === 'phone' ? '(폰: 홈 화면)' : ctx.focusLine().replace(/.*Window\{\S+ \S+ /, '').slice(0, 60));
      const a = await ctx.seed(2, 'allow');
      await expectFullDisplay(ctx, t, a, '권한 있음');
      a.closedAtMs = Date.now();
      ctx.tapCenter();
      await sleep(1500);
      await t.judge('권한 있음 구간');
      // (b) 권한 없음, 다른 앱이 앞에: 화면에 못 띄우므로 수신까지만 보고한다(표시 시도 없음)
      await ctx.setup({ overlay: 'deny' });
      ctx.foreignAppFront();
      await sleep(2500);
      const b = await ctx.seed(3, 'deny');
      b.expect = 'received_only';
      t.check('권한 없음: RECEIVED 보고', !!(await ctx.waitStage(b, 'RECEIVED', DISPLAY_WAIT_MS)));
      await ctx.watchVisible(b, 7000);
      t.check('권한 없음: DISPLAYED가 없다', !(await ctx.reports()).some((r) => r.tail === b.tail && r.stage === 'DISPLAYED'));
      t.check('권한 없음: 소리·알림만 내는 경로로 갔다(host fallback_alert)', ctx.logLines(/host fallback_alert/).length >= 1);
      await t.judge('권한 없음 구간');
      // (c) 권한 없음, 우리 앱 화면이 앞에: 앱 화면에 띄우고 그때는 표시 시도를 보고한다
      await ctx.setup({ overlay: 'deny' });
      ctx.adb.sh('am', 'start', '-f', '0x04000000', '-n', `${PKG}/.MainActivity`); // CLEAR_TOP: 연결 전에 떠 있던 설정 화면을 걷고 보드 화면을 앞에 둔다
      await sleep(3000);
      t.check('우리 앱 화면이 앞에 있다', ctx.appInFront(), ctx.focusLine().replace(/.*Window\{\S+ \S+ /, '').slice(0, 60));
      const c = await ctx.seed(4, 'activity');
      await expectFullDisplay(ctx, t, c, '권한 없음·앱 화면');
      await t.judge('앱 화면 구간');
      // (d) 진단: 첫 실행이 아니라 앱 화면이 한 번 뒤로 갔다 다시 앞으로 왔을 때(재개)는 앱 화면 방식이 동작하는가
      await ctx.setup({ overlay: 'deny' });
      ctx.adb.sh('am', 'start', '-f', '0x04000000', '-n', `${PKG}/.MainActivity`); // CLEAR_TOP: 연결 전에 떠 있던 설정 화면을 걷고 보드 화면을 앞에 둔다
      await sleep(2500);
      ctx.adb.sh('input', 'keyevent', 'KEYCODE_HOME');
      await sleep(1500);
      ctx.adb.sh('am', 'start', '-n', `${PKG}/.MainActivity`); // 일부러 CLEAR_TOP 없이: 멈춰 있던 화면을 다시 앞으로(resume)
      await sleep(3000);
      t.check('(재개) 우리 앱 화면이 다시 앞에 있다', ctx.appInFront());
      const d = await ctx.seed(1, 'activity-resumed');
      await expectFullDisplay(ctx, t, d, '권한 없음·앱 화면(홈에 갔다 돌아온 뒤)');
      await t.judge('앱 화면(재개) 구간');
    },
  },
  {
    id: 3,
    name: '서비스가 죽었다 되살아남 (am kill, 프로세스 강제 종료) 과 되살아난 뒤 같은 호출이 다시 뜨지 않음',
    async run(ctx, t) {
      await ctx.setup();
      const a = await ctx.seed(2, 'before');
      await expectFullDisplay(ctx, t, a, '죽기 전 호출');
      const pid0 = ctx.pidOf();
      ctx.adb.sh('am', 'kill', PKG);
      await sleep(2500);
      t.check('am kill은 포그라운드 서비스를 죽이지 못한다(프로세스 그대로, 정상)', ctx.pidOf() === pid0, `pid ${pid0 ? '있음' : '없음'}`);
      // am crash는 WebView 렌더러만 죽이고 run-as kill은 권한 거부라, debug 빌드의 입구(DebugKillReceiver)로 앱이 스스로 종료하게 한다.
      const ko = ctx.adb.sh('am', 'broadcast', '-n', `${PKG}/.debug.DebugKillReceiver`, '-a', 'kr.chilpari.board.debug.KILL_PROCESS');
      const gone = await until(() => ctx.pidOf() !== pid0, 15000, 300);
      t.check('앱 프로세스를 죽였다(debug 입구로 종료)', !!gone, gone ? '' : `status=${ko.status} ${String(ko.stdout).slice(0, 120)} ${String(ko.stderr ?? '').slice(0, 120)}`);
      const t0 = Date.now();
      const back = await until(() => ctx.pidOf() && ctx.pidOf() !== pid0 && ctx.serviceForeground(), 90000, 500);
      t.check('서비스가 되살아나 포그라운드가 된다', !!back, back ? `${Math.round((Date.now() - t0) / 1000)}초 뒤` : '90초 안에 되살아나지 않음');
      const pc = await ctx.pollCount();
      const polling = await until(async () => (await ctx.pollCount()) > pc + 1, 30000, 500);
      t.check('되살아난 뒤 폴링이 이어진다', !!polling);
      // 같은 호출이 다시 뜨거나 다시 보고되면 안 된다
      let shownAgain = false;
      for (let i = 0; i < 12; i++) { if ((await ctx.observe(a)).visible) shownAgain = true; await sleep(700); }
      t.check('되살아난 뒤 같은 호출이 다시 뜨지 않는다', !shownAgain);
      const b = await ctx.seed(3, 'after');
      await expectFullDisplay(ctx, t, b, '되살아난 뒤 새 호출');
      await t.judge();
    },
  },
  {
    id: 4,
    name: '네트워크 복구 (끊긴 동안 만료된 호출은 안 뜨고, 만료 전 호출은 복구 뒤 뜬다)',
    async run(ctx, t) {
      await ctx.setup();
      await ctx.admin('POST', '/admin/inject', { kind: 'drop', times: null, action: 'boardPoll' });
      await sleep(7000);
      const a = await ctx.seed(2, 'expires');
      await ctx.admin('POST', '/admin/clock', { advanceMs: 300 * 1000 });
      const b = await ctx.seed(3, 'valid');
      await ctx.admin('POST', '/admin/clock', { advanceMs: 400 * 1000 }); // A(10분)는 만료, B는 아직(5분 남음)
      a.expiredAtMs = Date.now();
      a.expect = 'none';
      t.check('끊긴 동안 로그에 네트워크 오류가 남는다', ctx.logLines(/poll error=network/).length >= 2);
      await ctx.admin('POST', '/admin/inject', { clear: true });
      const got = await ctx.waitStage(b, 'RECEIVED', 60000);
      t.check('복구 뒤 만료 전 호출 B가 수신된다', !!got);
      await expectFullDisplay(ctx, t, b, '호출 B');
      for (let i = 0; i < 8; i++) { await ctx.observe(a); await sleep(500); }
      t.check('끊긴 동안 만료된 호출 A는 복구 뒤에도 뜨지 않는다', !(await ctx.reports()).some((r) => r.tail === a.tail));
      await t.judge();
    },
  },
  {
    id: 5,
    name: '알림 권한 거부 (서비스는 돌고 호출은 뜬다)',
    async run(ctx, t) {
      if (ctx.api < 33) return t.skip(`API ${ctx.api}: 알림 권한이 런타임에 없다(요청·거부 분기 없음). Android 13 이상에서만 본다`);
      await ctx.setup({ notifications: 'revoke' });
      const permLine = ctx.adb.sh('dumpsys', 'package', PKG).stdout.split('\n').filter((l) => l.includes('POST_NOTIFICATIONS') && l.includes('granted=')).join(' ');
      t.check('알림 권한이 거부돼 있다', /granted=false/.test(permLine), permLine.trim().slice(0, 80));
      const fg = await until(() => ctx.serviceForeground(), 20000, 500);
      t.check('알림 권한이 없어도 서비스가 포그라운드로 돈다', !!fg);
      const a = await ctx.seed(2, 'nonotif');
      await expectFullDisplay(ctx, t, a, '알림 권한 거부');
      await t.judge();
    },
  },
  {
    id: 6,
    name: 'bad_token (서비스가 스스로 멈추고 되살아남을 반복하지 않는다)',
    async run(ctx, t) {
      await ctx.setup({ connect: false });
      // API 31+는 앱이 뒤에 있으면 서비스를 시작할 수 없다(START_REFUSED). 앱 화면을 앞으로 올린 뒤 코드를 저장한다.
      if (ctx.api >= 31) {
        ctx.adb.sh('am', 'start', '-n', `${PKG}/.MainActivity`);
        await sleep(1500);
      }
      const wrong = 'a'.repeat(64);
      t.check('서버 토큰과 다른 코드를 저장한다', wrong !== FAKE_TOKEN);
      const out = ctx.adb.sh('am', 'broadcast', '-n', `${PKG}/.debug.DebugConnectionReceiver`, '-a', 'kr.chilpari.board.debug.SET_CONNECTION', '--es', 'code', ctx.code(wrong), '--ei', 'grade', '1', '--ei', 'class', '1').stdout;
      t.check('코드가 저장된다(모양은 올바르다)', /data="Saved"/.test(out));
      const stopped = await until(() => !ctx.serviceRunning() && ctx.logLines(/service stop reason=/).length > 0, 40000, 1000);
      t.check('bad_token이면 서비스가 스스로 멈춘다', !!stopped, ctx.logLines(/service stop reason=/).map((l) => l.replace(/^.*ChilpariService: /, '')).join('; '));
      await sleep(12000);
      t.check('멈춘 뒤 12초 동안 다시 살아나지 않는다(재시작 반복 없음)', !ctx.serviceRunning());
      t.check('서버에 보고가 가지 않았다', (await ctx.reports()).length === 0);
      t.check('호출 내용·토큰이 로그에 없다', !ctx.logcat().includes('a'.repeat(32)));
    },
  },
  {
    id: 7,
    name: '화면 꺼짐·켜짐과 Doze 강제 (폴링은 이어지고, 꺼진 동안 표시 시도는 없다)',
    async run(ctx, t) {
      await ctx.setup();
      // 화면 꺼짐
      ctx.adb.sh('input', 'keyevent', 'KEYCODE_SLEEP');
      const off = await until(() => /Asleep|Dozing/.test(ctx.wakefulness()), 8000, 500);
      t.check('화면이 꺼졌다', !!off, ctx.wakefulness());
      const pc0 = await ctx.pollCount();
      const a = await ctx.seed(2, 'screen-off');
      a.expect = 'received';
      await sleep(12000);
      const pc1 = await ctx.pollCount();
      t.check('화면이 꺼진 동안에도 폴링이 이어진다(12초에 2회 이상)', pc1 - pc0 >= 2, `${pc1 - pc0}회`);
      t.check('화면이 꺼진 동안 호출이 수신으로 보고된다', !!(await ctx.waitStage(a, 'RECEIVED', 10000)));
      t.check('화면이 꺼진 동안 DISPLAYED가 없다', !(await ctx.reports()).some((r) => r.tail === a.tail && r.stage === 'DISPLAYED'));
      ctx.wake();
      a.screenOnAtMs = Date.now();
      await sleep(1500);
      t.check('화면이 켜졌다', ctx.wakefulness() === 'Awake', ctx.wakefulness());
      const later = (await ctx.reports()).some((r) => r.tail === a.tail && r.stage === 'DISPLAYED');
      t.note(`꺼진 동안 온 호출은 화면이 켜진 뒤 ${later ? '표시 시도가 보고됐다' : '표시 시도가 보고되지 않았다(수신까지만)'}`);
      await ctx.watchVisible(a, 4000);
      const b = await ctx.seed(3, 'after-wake');
      await expectFullDisplay(ctx, t, b, '화면이 켜진 뒤 새 호출');
      ctx.tapCenter();
      await sleep(1500);
      // Doze 강제 (화면 끔 + force-idle). 에뮬레이터는 충전 중으로 보고돼 실제 기기의 Doze와 다를 수 있다.
      ctx.adb.sh('dumpsys', 'battery', 'unplug');
      ctx.adb.sh('input', 'keyevent', 'KEYCODE_SLEEP');
      await sleep(1500);
      ctx.adb.sh('dumpsys', 'deviceidle', 'force-idle');
      const idle = await until(() => /IDLE/.test(ctx.adb.shout('dumpsys', 'deviceidle', 'get', 'deep')) && !/IDLE_/.test(ctx.adb.shout('dumpsys', 'deviceidle', 'get', 'deep')), 10000, 1000);
      t.check('Doze(deep idle)에 들어갔다', !!idle, ctx.adb.shout('dumpsys', 'deviceidle', 'get', 'deep'));
      const pc2 = await ctx.pollCount();
      const c = await ctx.seed(4, 'doze');
      c.expect = 'received';
      await sleep(20000);
      const pc3 = await ctx.pollCount();
      t.check('Doze 중에도 폴링이 이어진다(20초에 3회 이상)', pc3 - pc2 >= 3, `${pc3 - pc2}회`);
      t.check('Doze 중 호출이 수신으로 보고된다', !!(await ctx.waitStage(c, 'RECEIVED', 15000)));
      ctx.adb.sh('dumpsys', 'deviceidle', 'unforce');
      ctx.adb.sh('dumpsys', 'battery', 'reset');
      ctx.wake();
      c.screenOnAtMs = Date.now();
      await sleep(2000);
      await ctx.watchVisible(c, 4000);
      await t.judge();
    },
  },
  {
    id: 8,
    name: '렌더러 종료 복구 (WebView 화면 프로세스가 죽어도 폴링은 이어지고 화면이 다시 만들어진다)',
    async run(ctx, t) {
      await ctx.setup();
      const pid0 = ctx.pidOf();
      const a = await ctx.seed(2, 'before-crash');
      await expectFullDisplay(ctx, t, a, '렌더러가 죽기 전 호출');
      ctx.tapCenter();
      await sleep(1500);
      const crashed = await ctx.crashRenderer();
      t.check('WebView 렌더러를 종료시켰다(Page.crash)', crashed);
      const gone = await until(() => ctx.logLines(/host renderer_gone/).length > 0, 15000, 500);
      t.check('앱이 렌더러 종료를 알아챘다(host renderer_gone)', !!gone);
      t.check('앱 프로세스는 그대로 산다', ctx.pidOf() === pid0);
      const pc = await ctx.pollCount();
      t.check('렌더러가 죽은 뒤에도 폴링이 이어진다', !!(await until(async () => (await ctx.pollCount()) > pc + 1, 20000, 500)));
      const back = await until(async () => { const p = await ctx.probe(); return !!p; }, 30000, 1000);
      t.check('화면(WebView)이 다시 만들어져 응답한다', !!back);
      const b = await ctx.seed(3, 'after-crash');
      await expectFullDisplay(ctx, t, b, '렌더러 복구 뒤 새 호출');
      t.check('FATAL EXCEPTION이 없다', !/FATAL EXCEPTION/.test(ctx.adb.run(['logcat', '-d', '-b', 'crash']).stdout.split('\n').filter((l) => l.includes(PKG)).join('\n')));
      await t.judge();
    },
  },
  {
    id: 9,
    name: '소리 이중 발생 없음 (가짜 TTS 엔진이 받은 문장 횟수가 ALERT_REPEAT)',
    async run(ctx, t) {
      await ctx.setup();
      const repeat = CONFIG.ALERT_REPEAT;
      const before = speakLines(ctx).length;
      const a = await ctx.seed(2, 'sound-1');
      await expectFullDisplay(ctx, t, a, '호출 A');
      await sleep(6000);
      const n1 = speakLines(ctx).length - before;
      t.check(`엔진이 받은 문장이 ALERT_REPEAT(${repeat})번이다`, n1 === repeat, `${n1}번`);
      const beginsNow = () => { const p = String(ctx.pidOf()); return ctx.logLines(/speech begin id=/).filter((l) => l.split(/\s+/)[2] === p).length; };
      t.check('호출 한 건에 소리 시작이 한 번이다(speech begin, 지금 프로세스)', beginsNow() === 1, `${beginsNow()}번`);
      await ctx.untilHidden(a, AUTO_CLOSE_MS + 10000);
      const b = await ctx.seed(3, 'sound-2');
      await expectFullDisplay(ctx, t, b, '호출 B');
      await sleep(6000);
      const n2 = speakLines(ctx).length - before;
      t.check(`두 번째 호출 뒤 누적 ${2 * repeat}번(호출당 ${repeat}번, 이중 발생 없음)`, n2 === 2 * repeat, `${n2}번`);
      t.check('엔진이 받은 문장 길이가 모두 0이 아니다(문장이 실제로 넘어갔다)', speakLines(ctx).every((l) => !/len=0\b/.test(l)));
      await t.judge();
    },
  },
  {
    id: 10,
    name: 'adb reboot 뒤 자동 시작 (에뮬레이터만. 폰은 잠금 화면 때문에 제외하고 사람 확인으로)',
    async run(ctx, t) {
      if (ctx.kind === 'phone') return t.skip('폰은 잠금 화면 때문에 부팅 시나리오에서 제외한다(사람이 보드에서 확인: PoC-2 6장 ②)');
      await ctx.setup();
      const pidBefore = ctx.pidOf();
      t.check('재부팅 전 서비스가 돈다', ctx.serviceRunning());
      ctx.adb.run(['reboot'], { timeoutMs: 20000 });
      await sleep(8000);
      const bootT0 = Date.now();
      const booted = await until(() => ctx.adb.run(['shell', 'getprop', 'sys.boot_completed']).stdout.trim() === '1', 240000, 3000);
      t.check('재부팅이 끝났다', !!booted, booted ? `${Math.round((Date.now() - bootT0) / 1000)}초` : '240초 안에 끝나지 않음');
      if (!booted) return;
      await until(() => /true/i.test(ctx.adb.shout('cmd', 'user', 'is-user-unlocked')), 60000, 2000);
      const pc = await ctx.pollCount();
      const svc = await until(() => ctx.serviceRunning(), 120000, 2000);
      t.check('재부팅 뒤 사람 손 없이 서비스가 떠 있다', !!svc, svc ? '' : '120초 안에 뜨지 않음');
      t.check('서비스가 포그라운드다', !!(await until(() => ctx.serviceForeground(), 20000, 1000)));
      t.check('앱 프로세스가 새로 시작됐다', ctx.pidOf() !== pidBefore);
      const polling = await until(async () => (await ctx.pollCount()) > pc, 60000, 1000);
      t.check('첫 폴링이 일어났다', !!polling);
      ctx.wake();
      const a = await ctx.seed(2, 'after-boot');
      await expectFullDisplay(ctx, t, a, '재부팅 뒤 호출');
      await t.judge();
    },
  },
  {
    id: 11,
    name: '앱 모드 대기 화면에 급식·일정이 뜬다 (호출이 오면 호출 화면이 우선, NEIS 설정이 없으면 급식만 숨는다)',
    async run(ctx, t) {
      // (a) 설정 있음: 대기 중에 가짜 급식·일정 글자가 보이고, 호출이 오면 호출 화면이 우선한다
      await ctx.setup({ neis: { configured: true } });
      const shown = await waitInfoShown(ctx);
      t.check('대기 화면에 급식·일정 구획이 보인다', !!shown);
      const text = shown?.infoText ?? '';
      t.check('급식 글자(가짜)가 보인다', /가짜밥/.test(text) && /가짜국/.test(text), text.replace(/\s+/g, ' ').slice(0, 80));
      t.check('알레르기 안내가 보인다', /알레르기/.test(text));
      t.check('학사일정(가짜)이 보인다: 오늘 일정과 D-5', /오늘: 가짜 체험학습/.test(text) && /D-5 가짜 방학식/.test(text));
      t.check('화면이 boardInfo를 서버에 불렀다', (await ctx.infoCount()) >= 1);
      const a = await ctx.seed(2, 'with-info');
      await expectFullDisplay(ctx, t, a, '급식이 떠 있는 중 호출 A');
      const during = await ctx.probeInfo();
      t.check('호출이 오면 호출 화면이 우선한다(대기 화면의 급식은 안 보인다)', !!during && !during.standbyVisible && !during.infoVisible && !/가짜밥/.test(during.infoText));
      const closing = await ctx.untilHidden(a, AUTO_CLOSE_MS + 15000);
      t.check(`호출 A가 자동으로 닫힌다(${CONFIG.AUTO_CLOSE_SEC}초)`, closing.closed);
      a.closedAtMs = closing.lastVisible ?? Date.now();
      const back = await waitInfoShown(ctx, 15000);
      t.check('호출이 닫히면 대기 화면의 급식·일정이 다시 보인다', !!back);
      await sleep(4000);
      await expectNoTokenAnywhere(ctx, t, '급식이 있는 구간');
      await t.judge('급식 있음 구간');
      // (b) 서버에 NEIS 설정이 없다(configured:false): 급식·일정은 숨고 호출은 정상이다
      await ctx.setup({ neis: { configured: false } });
      t.check('(b) 화면이 boardInfo를 불렀다', !!(await ctx.until(async () => (await ctx.infoCount()) >= 1, 30000, 700)));
      await sleep(1500);
      const idle = await ctx.probeInfo();
      t.check('(b) 대기 화면이다', !!idle && idle.standbyVisible);
      t.check('(b) 급식·일정 구획이 숨겨져 있다', !!idle && !idle.infoVisible && idle.infoText === '');
      t.check('(b) 급식·일정 글자가 화면 어디에도 없다', !!idle && !/가짜밥|가짜 체험학습|가짜 방학식/.test(idle.bodyText));
      const b = await ctx.seed(3, 'no-info');
      await expectFullDisplay(ctx, t, b, '급식이 없을 때 호출 B');
      await expectNoTokenAnywhere(ctx, t, '급식이 없는 구간');
      await t.judge('급식 없음 구간');
    },
  },
];
