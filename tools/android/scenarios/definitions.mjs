// 기기 시나리오 16개 (이슈 #69, docs/spec-poc2.md 5-2·5-3). 각 시나리오는 (ctx, t)를 받아 `t.check(이름, 통과 여부, 설명)`로 확인을 쌓는다.
// 합격은 가짜 서버의 보고 기록과 화면(WebView 글자) 관찰로 `judge.mjs`가 정한다.
// 에뮬레이터는 소리가 안 나므로(-no-audio) 소리는 가짜 TTS 엔진이 받은 문장 횟수로만 본다. 실제 소리·HDMI·보드 펌웨어는 보드에서 사람이 본다.
import { CONFIG } from '../../../core/config.js';
import { PKG, sleep, until } from './context.mjs';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createUi, findText, findTextStarting, findDesc, focusedOn } from './ui.mjs';
import { changedFraction, CALL_COVERS_FRACTION } from './screen-truth.mjs';
import { FAKE_TOKEN, FAKE_NEIS_KEY, FAKE_PERIODS_PER_DAY, fakeSubject } from '../../fake-board-server.mjs';

const DISPLAY_WAIT_MS = 20000;
const AUTO_CLOSE_MS = CONFIG.AUTO_CLOSE_SEC * 1000;
const speakLines = (ctx) => ctx.logLines(/ChilpariFakeTts: speak n=/);

// 연결돼 있는데 빠진 권한이 있으면 앱 화면(MainActivity)이 뜰 때 권한 화면을 한 번 덮는다(#202, PermissionSetupFlow).
// 관리자가 [나중에]를 누른 뒤의 상태(앱 화면이 앞)를 만들려고, 권한 화면이 떠 있으면 [나중에]를 누른다.
// 권한 화면은 우리 앱 화면이라 폰에서도 덤프해도 된다. 앞에 없으면 아무것도 하지 않는다.
async function dismissPermissionScreen(ctx, t, label) {
  const front = await until(() => /PermissionSetupActivity/.test(ctx.focusLine()), 4000, 400);
  if (!front) return;
  const ui = createUi({ adb: ctx.adb, sleep, until });
  try {
    const nodes = await ui.waitFor((n) => !!findText(n, '나중에'), 8000);
    t.check(`${label}: 빠진 권한이 있어 권한 화면이 먼저 떴고 [나중에]가 있다`, !!nodes);
    if (nodes) ui.tap(findText(nodes, '나중에'));
    const gone = await until(() => /MainActivity/.test(ctx.focusLine()), 8000, 400);
    t.check(`${label}: [나중에]를 누르면 앱 화면(MainActivity)이 앞에 온다`, !!gone, ctx.focusLine().replace(/.*Window\{\S+ \S+ /, '').slice(0, 60));
    await sleep(1500);
  } finally {
    ui.cleanup();
  }
}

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
// extra: 같은 곳에 없어야 하는 다른 글자(예: 서버에만 있는 가짜 NEIS 키). noun: 결과표에 쓰는 이름(조사까지)
async function expectNoTokenAnywhere(ctx, t, label, { extra = [], noun = '토큰이' } = {}) {
  const parts = [FAKE_TOKEN, FAKE_TOKEN.slice(0, 24), ...extra];
  const has = (text) => parts.some((p) => String(text).includes(p));
  const pr = await ctx.probeInfo();
  t.check(`${label}: ${noun} 앱 로그에 없다`, !has(ctx.logcat()));
  // adbd가 시험 도구의 adb 명령줄(디버그 연결 입구에 넣는 가짜 토큰)을 로그에 남기는 기기가 있다(폰). 앱이 낸 로그가 아니므로 adbd 줄은 뺀다.
  const deviceLog = ctx.adb.run(['logcat', '-d', '-v', 'threadtime']).stdout.split('\n').filter((l) => !/^\S+\s+\S+\s+\d+\s+\d+\s+\w\s+adbd\s*:/.test(l)).join('\n');
  t.check(`${label}: ${noun} 기기 전체 logcat에 없다(adbd 줄 제외)`, !has(deviceLog));
  t.check(`${label}: ${noun} 화면 글자에 없다`, !!pr && !has(pr.bodyText), pr ? '' : '화면 점검 실패');
  t.check(`${label}: ${noun} 서버 보고 기록에 없다`, !has(JSON.stringify(await ctx.reports())));
  t.check(`${label}: ${noun} 가짜 서버 로그에 없다`, !has(ctx.serverLog.join('\n')));
}

// 보드 화면(WebView)의 크기·배율과 대기 화면이 보이는지. 1x1 오버레이 창에 있으면 폭이 1 안팎이다.
// 2026-12-30 A13 칠판: 1x1 창에서 처음 그린 페이지가 전체 크기로 키운 뒤에도 크게 확대돼 보였다. 그래서 CSS 폭 x 기기 배율이
// 화면 폭과 맞는지(확대되면 CSS 폭이 줄어든다)와 확대 배율(visualViewport.scale)이 1인지 본다.
const SIZE_PROBE = `(() => {
  const e = document.getElementById('standby');
  const shown = !!e && !e.closest('[hidden]') && e.getClientRects().length > 0;
  return JSON.stringify({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, scale: window.visualViewport ? visualViewport.scale : 1, standby: shown });
})()`;
// 화면 폭(세로면 짧은 쪽, 가로면 긴 쪽)과 페이지 폭 x 배율이 15% 안에서 맞고, 확대 배율이 1 근처다
const fillsScreen = (ctx, p) => !!p && [ctx.screen.w, ctx.screen.h].some((sw) => Math.abs(p.w * p.dpr - sw) < sw * 0.15) && Math.abs(p.scale - 1) < 0.1;
const sizeText = (p) => (p ? `페이지 ${p.w}x${p.h} CSS px, 배율 ${p.dpr}, 확대 ${p.scale}` : '화면 점검 실패');

// 시나리오 2 (e) (2026-12-30 A13 칠판, release v0.2.0): 오버레이 권한이 있고 우리 앱 화면이 앞이면 앱 화면에 대기 화면이 가득 보인다
// (예전에는 WebView가 1x1 오버레이 창에만 있어 앱 화면이 제목 막대만 있는 빈 화면이었다). 호출도 앱 화면에 뜨고,
// 호출이 떠 있는 동안 홈으로 가면 오버레이 창이 전체 크기로 이어받는다. 다시 앱 화면으로 오면 대기 화면이 보인다.
async function frontWithOverlay(ctx, t) {
  const L = '(e) 권한 있음·앱 화면';
  const sizeOk = (p) => fillsScreen(ctx, p);
  await ctx.setup({ overlay: 'allow' });
  ctx.adb.sh('am', 'start', '-f', '0x04000000', '-n', `${PKG}/.MainActivity`); // CLEAR_TOP: 연결 전에 떠 있던 설정 화면을 걷고 보드 화면을 앞에 둔다
  await sleep(3000);
  await dismissPermissionScreen(ctx, t, L);
  t.check(`${L}: 우리 앱 화면(MainActivity)이 앞에 있다`, /MainActivity/.test(ctx.focusLine()), ctx.focusLine().replace(/.*Window\{\S+ \S+ /, '').slice(0, 60));
  const standby = await ctx.until(async () => { const p = await ctx.probe(SIZE_PROBE); return sizeOk(p) && p.standby ? p : null; }, 30000, 700);
  const last = standby ?? (await ctx.probe(SIZE_PROBE));
  t.check(`${L}: 대기 화면이 앱 화면을 채운다(1x1 창이 아니다)`, !!standby, last ? `${sizeText(last)}, 대기 화면 ${last.standby ? '보임' : '안 보임'}` : '화면 점검 실패');
  const ui = createUi({ adb: ctx.adb, sleep, until });
  try {
    const nodes = ui.dump();
    t.check(`${L}: 제목 막대가 없다`, nodes.length > 0 && !nodes.some((n) => n.id === 'android:id/action_bar' || n.id === 'android:id/action_bar_container'), nodes.length ? '' : '화면 덤프 실패');
  } finally {
    ui.cleanup();
  }
  await shot(ctx, '2e-front-standby');
  const e = await ctx.seed(2, 'front-overlay'); // 가짜 명단은 반마다 1~4번
  await expectFullDisplay(ctx, t, e, `${L}: 호출`);
  ctx.adb.sh('input', 'keyevent', 'KEYCODE_HOME');
  await sleep(2500);
  t.check(`${L}: 홈으로 가면 우리 앱 화면은 뒤에 있다`, !/MainActivity/.test(ctx.focusLine()), ctx.focusLine().replace(/.*Window\{\S+ \S+ /, '').slice(0, 60));
  const over = await ctx.until(async () => { const { pr, visible } = await ctx.observe(e); const p = await ctx.probe(SIZE_PROBE); return visible && sizeOk(p) ? { pr, p } : null; }, 8000, 500);
  t.check(`${L}: 호출 중에 홈으로 가면 오버레이 창이 전체 크기로 이어받아 호출이 계속 보인다`, !!over, over ? sizeText(over.p) : sizeText(await ctx.probe(SIZE_PROBE)));
  await shot(ctx, '2e-overlay-call');
  t.check(`${L}: 권한이 있으니 홈으로 가도 소리·알림 대체 경로로 가지 않는다`, ctx.logLines(/host fallback_alert/).length === 0);
  e.closedAtMs = Date.now();
  ctx.tapCenter(); // 전체 크기 오버레이를 눌러 닫는다
  await sleep(1500);
  ctx.adb.sh('am', 'start', '-n', `${PKG}/.MainActivity`);
  await sleep(3000);
  const back = await ctx.until(async () => { const p = await ctx.probe(SIZE_PROBE); return sizeOk(p) && p.standby ? p : null; }, 15000, 700);
  t.check(`${L}: 앱 화면으로 돌아오면 대기 화면이 다시 보인다`, !!back && /MainActivity/.test(ctx.focusLine()));
  await t.judge('권한 있음·앱 화면 구간');
}

// ---- 시나리오 12: 한 화면 대기 화면 (이슈 #138, #139) ----
// 한국 시간 날짜 계산은 core를 쓰지 않고 여기서 따로 한다(화면이 쓰는 계산과 같은 값을 우연히 맞추지 않게).
const kstYmdOf = (iso) => new Date(Date.parse(iso) + 9 * 3600 * 1000).toISOString().slice(0, 10).replaceAll('-', '');
const ymdParts = (ymd) => [Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)), Number(ymd.slice(6, 8))];
const dowMon0 = (ymd) => { const [y, m, d] = ymdParts(ymd); return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; }; // 0=월 ... 6=일
const addDaysOf = (ymd, n) => { const [y, m, d] = ymdParts(ymd); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10).replaceAll('-', ''); };
const mdOf = (ymd) => `${Number(ymd.slice(4, 6))}/${Number(ymd.slice(6, 8))}`;
const DOW_NAMES = ['월', '화', '수', '목', '금'];

// 대기 화면에 주간 시간표와 급식·일정이 같이 보일 때까지 (가짜 서버가 준 가짜 글자)
const waitStandbyAll = (ctx, ms = 45000) => ctx.until(async () => { const p = await ctx.probeStandby(); return p && p.standbyVisible && p.timetableVisible && p.infoVisible ? p : null; }, ms, 700);

// 서버가 말하는 오늘(todayYmd)을 기준으로 화면의 주간 표를 하나하나 맞춰 본다(1학년 1반의 가짜 과목).
// 평일: 이번 주, 오늘 열만 today, 앞 요일 past, 뒤 요일 future. 토·일: 다음 주, 버튼 없음, 모든 칸 plain(강조·흐림 없음).
function expectGrid(t, p, todayYmd, label) {
  const dow = dowMon0(todayYmd);
  const weekend = dow >= 5;
  const start = addDaysOf(todayYmd, weekend ? 7 - dow : -dow);
  const mark = (i) => (weekend ? 'plain' : i < dow ? 'past' : i === dow ? 'today' : 'future');
  t.check(`${label}: 주 제목이 ${weekend ? '다음 주' : '이번 주'} ${mdOf(start)}~${mdOf(addDaysOf(start, 4))}이다`, p.week === `${weekend ? '다음 주' : '이번 주'} ${mdOf(start)}~${mdOf(addDaysOf(start, 4))}`, p.week);
  t.check(`${label}: ◀ ▶ 이동 버튼과 이번 주 돌아가기 버튼이 있다(주말에도 숨기지 않는다), 기본 주에서는 돌아가기가 비활성이다`, p.prevBtn && p.nextBtn && p.thisBtn && p.thisDisabled, JSON.stringify({ prev: p.prevBtn, next: p.nextBtn, this: p.thisBtn, off: p.thisDisabled }));
  const bad = [];
  if (p.head.length !== 5) bad.push(`요일 머리글 ${p.head.length}개`);
  p.head.forEach((h, i) => {
    if (h.dow !== DOW_NAMES[i] || h.md !== mdOf(addDaysOf(start, i))) bad.push(`머리글 ${i}: ${h.dow} ${h.md}`);
    if (h.cls.trim() !== mark(i)) bad.push(`머리글 ${i} 강조 '${h.cls}' (기대 ${mark(i)})`);
  });
  t.check(`${label}: 요일 머리글이 월~금과 날짜(${mdOf(start)}~)이고 오늘 열 강조가 맞다`, bad.length === 0, bad.slice(0, 3).join('; '));
  const maxPeriod = Math.max(...FAKE_PERIODS_PER_DAY);
  const badCells = [];
  if (p.rows.length !== maxPeriod) badCells.push(`교시 줄 ${p.rows.length}개`);
  p.rows.forEach((r, ri) => {
    if (r.period !== String(ri + 1)) badCells.push(`교시 머리글 ${ri}: ${r.period}`);
    if (r.cells.length !== 5) badCells.push(`교시 ${ri + 1} 칸 ${r.cells.length}개`);
    r.cells.forEach((c, i) => {
      const want = ri < FAKE_PERIODS_PER_DAY[i] ? fakeSubject(1, 1, i, ri + 1) : '';
      if (c.text !== want) badCells.push(`${DOW_NAMES[i]}${ri + 1}교시 '${c.text}' (기대 '${want}')`);
      if (c.cls.split(/\s+/)[0] !== mark(i)) badCells.push(`${DOW_NAMES[i]}${ri + 1}교시 강조 '${c.cls}' (기대 ${mark(i)})`); // 뒤에 글자 크기 단계(m·s)가 붙을 수 있다
    });
  });
  t.check(`${label}: 칸마다 이 학급의 가짜 과목이 맞고(월~목 5교시, 금 4교시는 빈 칸) 교시 머리글이 1~${maxPeriod}이다`, badCells.length === 0, badCells.slice(0, 3).join('; '));
  expectToday(t, p, todayYmd, label);
  t.check(`${label}: 시간표 아래에 출처·갱신 안내가 있다`, /NEIS 시간표/.test(p.ttNote) && /실제와 다를 수 있음/.test(p.ttNote), p.ttNote);
}

// 지금 카드와 오늘 하루 카드(가로 strip, 세로 timeline). 종 시간이 없으면 시계로 지금을 가르지 않고 "오늘 N교시"를 보인다.
// 평일: 오늘 수업 수·첫 과목, 하루 카드는 교시마다 과목(보통 카드, 강조 없음). 주말: 수업 없음, 오늘 학사일정(가짜 체험학습)이 지금 카드에 오고 하루 카드에는 안내 글.
function expectToday(t, p, todayYmd, label) {
  const dow = dowMon0(todayYmd);
  const subjects = dow < 5 ? Array.from({ length: FAKE_PERIODS_PER_DAY[dow] }, (_, i) => fakeSubject(1, 1, dow, i + 1)) : [];
  if (!p.now) { t.check(`${label}: 지금 카드가 보인다`, false); return; }
  if (subjects.length > 0) {
    t.check(`${label}: 종 시간이 없으면 지금 카드가 '오늘 ${subjects.length}교시'와 첫 과목을 보인다`, p.now.lab === '오늘 수업' && p.now.sub === `오늘 ${subjects.length}교시` && p.now.rem === `1교시 ${subjects[0]}부터` && !p.now.barVisible, JSON.stringify(p.now));
  } else {
    t.check(`${label}: 수업이 없는 날 지금 카드가 오늘 학사일정(가짜 체험학습)을 보인다`, p.now.lab === '오늘 일정' && p.now.sub === '가짜 체험학습' && !p.now.barVisible, JSON.stringify(p.now));
  }
  const bad = [];
  for (const [name, list] of [['가로 카드', p.strip], ['세로 타임라인', p.tl]]) {
    if (subjects.length === 0) { if (list.length !== 1 || list[0].cls !== 'empty' || !/수업 정보가 없습니다/.test(list[0].text)) bad.push(`${name}: 안내 글 아님 ${JSON.stringify(list).slice(0, 80)}`); continue; }
    if (list.length !== subjects.length) bad.push(`${name} ${list.length}개 (기대 ${subjects.length})`);
    list.forEach((c, i) => {
      if (c.n !== `${i + 1}교시` || c.s !== subjects[i]) bad.push(`${name} ${i + 1}: '${c.n}' '${c.s}' (기대 ${subjects[i]})`);
      if (c.cls.split(/\s+/).some((k) => ['now', 'past', 'next'].includes(k))) bad.push(`${name} ${i + 1}: 종 시간이 없는데 강조 '${c.cls}'`);
    });
  }
  t.check(`${label}: 오늘 하루 카드(가로·세로)가 교시마다 가짜 과목을 보인다${subjects.length === 0 ? '(수업이 없으면 안내 글)' : ''}`, bad.length === 0, bad.slice(0, 3).join('; '));
}

// ---- 시나리오 13: 연결 코드 파일 가져오기 (이슈 #81) ----
// 시스템 파일 선택창(DocumentsUI)에서 에뮬레이터의 Download 폴더에 넣은 가짜 코드 파일을 골라 확인 단계, 입력칸 채우기, 취소·실패 안내까지 본다.
// 가짜 서버가 https가 아니라 실제 저장·연결까지는 가지 않는다(저장 경로는 JVM 시험). 연결 테스트가 입력칸의 코드를 읽는지만 '서버에 닿지 않습니다' 안내로 본다.
// 폰은 우리 앱이 아닌 시스템 창을 덤프하게 되므로 건너뛴다(사람이 보드에서 확인: needs-device-test).
const IMPORT_FILES = {
  ok: 'chilpari-code.txt',
  two: 'chilpari-two.txt',
  none: 'chilpari-none.txt',
  big: 'chilpari-big.txt',
};
const IMPORT_REMOTE_DIR = '/sdcard/Download';
const FILE_CODE = `https://script.example.test/macros/s/FAKEFILE/exec#${FAKE_TOKEN}`; // 가짜 주소: https라 연결 설정 화면이 받는 모양이다
const FILE_CODE_2 = `https://script.example.test/macros/s/FAKEOTHER/exec#${'cd'.repeat(32)}`;

async function expectNoFileTokenAnywhere(ctx, ui, t, label) {
  const parts = [FAKE_TOKEN, FAKE_TOKEN.slice(0, 24), 'FAKEFILE/exec#'];
  const has = (text) => parts.some((p) => String(text).includes(p));
  const deviceLog = ctx.adb.run(['logcat', '-d', '-v', 'threadtime']).stdout.split('\n').filter((l) => !/^\S+\s+\S+\s+\d+\s+\d+\s+\w\s+adbd\s*:/.test(l)).join('\n');
  t.check(`${label}: 토큰이 기기 전체 logcat에 없다(adbd 줄 제외)`, !has(deviceLog));
  // 코드 입력칸(EditText)은 가린 입력이지만 이 에뮬레이터의 접근성 덤프에는 글자가 나온다. 붙여넣기 경로와 같은 입력칸이라 같은 수준이므로 제외하고, 그 밖의 화면 글자만 본다.
  const leaking = ui.dump().filter((n) => n.cls !== 'android.widget.EditText' && has(`${n.text}\n${n.desc}`));
  t.check(`${label}: 토큰이 입력칸 밖 화면 글자에 없다`, leaking.length === 0, leaking.map((n) => `${n.cls}(${n.text.length}자)`).join(', '));
}

// 설정 화면의 '파일에서 가져오기'를 누르고 파일 선택창에서 이름이 name인 파일을 키보드로 골라 설정 화면으로 돌아온다.
async function pickCodeFile(ctx, ui, t, name, label) {
  const front = await ui.waitFor((n) => !!findText(n, '파일에서 가져오기'), 20000);
  if (!front) { t.check(`${label}: 설정 화면에 '파일에서 가져오기' 버튼이 있다`, false); return false; }
  const btn = findText(front, '파일에서 가져오기');
  ui.tap(btn);
  const picker = await ctx.until(async () => /documentsui/.test(ui.focusPkg()), 15000, 500);
  t.check(`${label}: 시스템 파일 선택창이 열린다`, !!picker, ui.focusPkg().replace(/.*Window\{\S+ \S+ /, '').slice(0, 80));
  if (!picker) return false;
  // 목록에 파일이 없으면 왼쪽 메뉴의 Downloads로 간다
  let nodes = await ui.waitFor((n) => n.length > 5, 10000) ?? [];
  if (!findText(nodes, name)) {
    const roots = findDesc(nodes, 'Show roots');
    if (roots) { ui.tap(roots); await sleep(1500); nodes = ui.dump(); }
    const downloads = nodes.find((n) => n.text === 'Downloads' && n.id === 'android:id/title');
    if (downloads) { ui.tap(downloads); await sleep(2000); }
    nodes = await ui.waitFor((n) => !!findText(n, name), 10000) ?? [];
  }
  const title = findText(nodes, name);
  t.check(`${label}: 선택창 목록에 ${name}가 보인다`, !!title);
  if (!title) return false;
  let picked = false;
  // 선택창은 목록 보기일 때도, 격자(2열) 보기일 때도 있다(기기에 남은 보기 설정과 처음 열린 위치에 따라 다르다).
  // Android 13 선택창의 격자에서는 왼쪽·오른쪽 방향키가 열을 건너가지 않아 오른쪽 열의 파일에 방향키로는 닿지 않는다.
  // Tab은 화면의 초점 가능한 것을 차례로 모두 돌므로, 초점이 파일 항목에 닿을 때까지 Tab을 누르고 닿으면 엔터로 고른다.
  for (let i = 0; i < 40 && !picked; i++) {
    ctx.adb.sh('input', 'keyevent', 'KEYCODE_TAB');
    await sleep(400);
    const cur = ui.dump();
    if (focusedOn(cur, findText(cur, name))) {
      ctx.adb.sh('input', 'keyevent', 'KEYCODE_ENTER');
      picked = true;
    }
  }
  t.check(`${label}: 키보드 초점이 파일 항목에 닿아 골랐다`, picked);
  const back = await ctx.until(async () => ctx.appInFront(), 15000, 500);
  t.check(`${label}: 고른 뒤 설정 화면으로 돌아온다`, !!back);
  return picked && !!back;
}

const importNotice = async (ui, ms = 10000) => {
  const nodes = await ui.waitFor((n) => n.some((x) => /^(파일에서 연결 코드를|파일에 연결 코드가|파일이 너무|파일을 읽지|연결 코드를 입력칸)/.test(x.text)), ms);
  return nodes ? nodes.find((x) => /^(파일에서 연결 코드를|파일에 연결 코드가|파일이 너무|파일을 읽지|연결 코드를 입력칸)/.test(x.text)).text : null;
};

export const SCENARIO_13 = {
  id: 13,
  name: '연결 코드 파일 가져오기: 시스템 파일 선택창, 확인 단계(토큰 없음), 입력칸 채우기·취소, 코드 없음·둘·너무 큼 안내',
  async run(ctx, t) {
    if (ctx.kind === 'phone') return t.skip('폰은 시스템 파일 선택창을 덤프하게 되어 제외한다(사람이 보드에서 확인: needs-device-test)');
    const ui = createUi({ adb: ctx.adb, sleep, until });
    const local = mkdtempSync(join(tmpdir(), 'chilpari-81-'));
    const remote = (n) => `${IMPORT_REMOTE_DIR}/${n}`;
    const rotationBefore = { auto: ctx.adb.shout('settings', 'get', 'system', 'accelerometer_rotation'), user: ctx.adb.shout('settings', 'get', 'system', 'user_rotation') };
    try {
      writeFileSync(join(local, IMPORT_FILES.ok), `\uFEFF연결 코드 안내\r\n${FILE_CODE}\r\n칠판에서만 쓰세요.\r\n`);
      writeFileSync(join(local, IMPORT_FILES.two), `${FILE_CODE}\n${FILE_CODE_2}\n`);
      writeFileSync(join(local, IMPORT_FILES.none), '이 파일에는 연결 코드가 없습니다.\n');
      writeFileSync(join(local, IMPORT_FILES.big), `${FILE_CODE}\n${'x'.repeat(9000)}\n`);
      // 에뮬레이터를 막 켠 뒤 이 시나리오가 처음이면 공유 저장소가 아직 붙지 않아 push가 실패할 수 있다. Download 폴더가 보일 때까지 기다린다.
      await until(() => ctx.adb.sh('ls', IMPORT_REMOTE_DIR).code === 0, 60000, 1000);
      for (const f of Object.values(IMPORT_FILES)) {
        let r = ctx.adb.run(['push', join(local, f), remote(f)]);
        for (let i = 0; i < 5 && r.code !== 0; i++) { await sleep(2000); r = ctx.adb.run(['push', join(local, f), remote(f)]); }
        t.check(`가짜 코드 파일 ${f}를 기기 Download 폴더에 넣었다`, r.code === 0, `${r.stderr}${r.stdout}`.trim().slice(0, 120));
      }
      // 연결 설정 화면: 저장된 코드가 없으면 첫 실행이 QR 연결 화면을 열고, 그 화면의 '연결 코드로 연결'(예비)이 설정 화면을 연다
      await ctx.setup({ connect: false });
      ctx.adb.sh('am', 'start', '-n', `${PKG}/.MainActivity`);
      const pairing = await ui.waitFor((n) => !!findText(n, '연결 코드로 연결'), 25000);
      t.check("첫 화면(QR 연결)에 '연결 코드로 연결' 단추가 있다", !!pairing);
      if (pairing) ui.tap(findText(pairing, '연결 코드로 연결'));
      const first = await ui.waitFor((n) => !!findText(n, '파일에서 가져오기'), 25000);
      t.check("연결 설정 화면에 '파일에서 가져오기' 버튼이 있다", !!first);
      const btn = first && findText(first, '파일에서 가져오기');
      t.check('버튼 높이가 72dp 이상이다', !!btn && (btn.bounds[3] - btn.bounds[1]) >= Math.round(72 * (ctx.adb.shout('wm', 'density').match(/(\d+)\s*$/)?.[1] ?? 160) / 160) - 2, btn ? `${btn.bounds[3] - btn.bounds[1]}px` : '');

      // (a) 정상 파일: 확인 단계(서버 앞부분만), 입력칸은 아직 비어 있다
      if (await pickCodeFile(ctx, ui, t, IMPORT_FILES.ok, '(a)')) {
        const shown = await ui.waitFor((n) => !!findText(n, '이 서버에 연결할까요?'), 10000);
        t.check('(a) 확인 창 \'이 서버에 연결할까요?\'가 뜬다', !!shown);
        const server = shown && findTextStarting(shown, 'script.example.test/');
        t.check('(a) 서버 주소 앞부분(도메인·경로 앞쪽)만 보인다', !!server && !server.text.includes('#') && !server.text.includes('https://'), server ? server.text : '');
        t.check('(a) 확인 창에 토큰이 없다', !!shown && !shown.some((n) => n.text.includes(FAKE_TOKEN.slice(0, 8)) || n.desc.includes(FAKE_TOKEN.slice(0, 8))));
        t.check('(a) 확인 전에는 입력칸이 비어 있다(안내 글이 그대로)', !!shown && !!findText(shown, '관리자에게 받은 코드를 붙여넣으세요'));
        const minPx = Math.round(72 * (ctx.adb.shout('wm', 'density').match(/(\d+)\s*$/)?.[1] ?? 160) / 160) - 2; // 72dp를 이 기기의 화소로(위 버튼 높이 확인과 같은 계산)
        const heights = ['예, 가져오기', '취소'].map((tx) => Math.max(0, ...(shown || []).filter((n) => n.text === tx).map((n) => n.bounds[3] - n.bounds[1])));
        t.check('(a) 예·취소 단추가 큰 터치 영역이다(72dp 이상)', !!shown && heights.every((h) => h >= minPx), `${heights.join('·')}px, 기준 ${minPx}px`);
        t.check('(a) 서버에 아무 요청도 가지 않았다', (await ctx.pollCount()) === 0 && (await ctx.reports()).length === 0);
        await expectNoFileTokenAnywhere(ctx, ui, t, '(a) 확인 단계');

        // 방향을 바꿨다 돌아와도 확인 창이 그대로다(configChanges: 화면을 다시 만들지 않아 상태가 남는다). 가로에서는 창이 접힌 곳에 있을 수 있어 세로로 돌아와 확인한다.
        ctx.adb.sh('settings', 'put', 'system', 'accelerometer_rotation', '0');
        ctx.adb.sh('settings', 'put', 'system', 'user_rotation', '1');
        await sleep(2500);
        t.check('(a) 가로로 돌려도 설정 화면이 앞에 있다', ctx.appInFront());
        ctx.adb.sh('settings', 'put', 'system', 'user_rotation', '0');
        await sleep(2500);
        const rotated = await ui.waitFor((n) => !!findText(n, '이 서버에 연결할까요?'), 8000);
        t.check('(a) 화면을 돌렸다 돌아와도 확인 창이 남아 있다(화면을 다시 만들지 않았다)', !!rotated);

        // (b) 취소: 아무것도 채우거나 저장하지 않는다
        const cur = await ui.waitFor((n) => !!findText(n, '이 서버에 연결할까요?'), 8000);
        const cancels = (cur ?? []).filter((n) => n.text === '취소');
        const cancel = cancels.sort((a, b) => a.bounds[1] - b.bounds[1])[0]; // 확인 창의 취소가 아래쪽 줄의 취소보다 위
        t.check('(b) 확인 창의 취소 버튼이 있다', !!cancel);
        if (cancel) ui.tap(cancel);
        const gone = await ui.waitFor((n) => !findText(n, '이 서버에 연결할까요?'), 8000);
        t.check('(b) 취소하면 확인 창이 사라진다', !!gone);
        t.check('(b) 취소하면 입력칸이 비어 있고 저장된 코드도 없다', !!gone && !!findText(gone, '관리자에게 받은 코드를 붙여넣으세요') && !!findText(gone, '저장된 연결 코드가 없습니다.'));
      }

      // (c) 같은 파일을 다시 고르고 확인: 입력칸이 채워지고(저장 아님) 안내가 나온다
      if (await pickCodeFile(ctx, ui, t, IMPORT_FILES.ok, '(c)')) {
        const shown = await ui.waitFor((n) => !!findText(n, '이 서버에 연결할까요?'), 10000);
        const yes = shown && findText(shown, '예, 가져오기');
        t.check('(c) 확인 창의 예 버튼이 있다', !!yes);
        if (yes) ui.tap(yes);
        const notice = await importNotice(ui);
        t.check('(c) 확인하면 입력칸에 넣었다는 안내가 나온다', /입력칸에 넣었습니다/.test(notice ?? ''), notice ?? '');
        const after = ui.dump();
        // 안내 글로 화면이 내려가 작은 화면(Pixel 4 등)에서는 맨 위의 '저장된 연결 코드' 줄이 화면 밖이라 덤프에 없다.
        // 화면을 올려 보면 코드가 든 입력칸이 화면 밖이 되어 uiautomator가 그 글자를 logcat에 남기므로 올리지 않고, 저장 파일이 없는지를 본다(debug 빌드 run-as).
        const savedFile = ctx.adb.sh('run-as', PKG, 'sh', '-c', 'test -e files/settings/connection.bin && echo saved || echo none').stdout.trim();
        const storedLine = after.find((n) => n.text.startsWith('저장된 연결 코드'));
        t.check('(c) 확인 창이 닫히고 저장된 코드는 아직 없다(저장은 연결 테스트 뒤)', !findText(after, '이 서버에 연결할까요?') && savedFile === 'none' && (!storedLine || storedLine.text === '저장된 연결 코드가 없습니다.'), `저장 파일 ${savedFile || '(읽지 못함)'}, 화면 줄 ${storedLine ? storedLine.text : '(화면 밖)'}`);
        t.check("(c) 입력칸의 안내 글(힌트)이 사라졌다 = 칸이 채워졌다", !findText(after, '관리자에게 받은 코드를 붙여넣으세요'));
        // 학년·반을 넣고 연결 테스트: 입력칸 코드로 서버에 가려 한다(가짜 주소라 닿지 않는다는 안내가 나와야 한다. '코드를 입력하세요'면 안 채워진 것)
        const edits = after.filter((n) => n.cls === 'android.widget.EditText');
        t.check('(c) 입력칸 세 개(코드, 학년, 반)가 있다', edits.length === 3, String(edits.length));
        if (edits.length === 3) {
          ui.tap(edits[1]); await sleep(500); ctx.adb.sh('input', 'text', '1');
          ui.tap(edits[2]); await sleep(500); ctx.adb.sh('input', 'text', '1');
          ctx.adb.sh('input', 'keyevent', 'KEYCODE_BACK'); // 화면 키보드 닫기
          await sleep(800);
          const test = await ui.waitFor((n) => !!findText(n, '연결 테스트'), 8000);
          if (test) ui.tap(findText(test, '연결 테스트'));
          const result = await ui.waitFor((n) => n.some((x) => /^(서버에 닿지 않습니다|연결 코드가 맞지 않습니다|연결 코드 모양이|연결 코드를 입력하세요|연결되었습니다|연결하지 못했습니다|서버에 문제가)/.test(x.text)), 30000);
          const line = result && result.find((x) => /^(서버에 닿지 않습니다|연결 코드가 맞지 않습니다|연결 코드 모양이|연결 코드를 입력하세요|연결되었습니다|연결하지 못했습니다|서버에 문제가)/.test(x.text)).text;
          t.check('(c) 연결 테스트가 입력칸의 코드로 서버에 가려 했다(코드 없음·모양 오류 안내가 아님)', !!line && /서버에 닿지 않습니다|연결하지 못했습니다|연결 코드가 맞지 않습니다|서버에 문제가/.test(line), line ?? '30초 안에 결과 안내 없음');
        }
        await expectNoFileTokenAnywhere(ctx, ui, t, '(c) 채운 뒤');
        t.check('(c) 가져오기와 테스트로 가짜 보드 서버에는 요청이 가지 않았다(코드의 주소는 다른 가짜 주소)', (await ctx.pollCount()) === 0);
      }

      // (d) 코드가 없는 파일, 코드가 둘인 파일, 너무 큰 파일: 안내만 나오고 확인 창이 뜨지 않는다
      for (const [key, pattern, what] of [['none', /코드를 찾지 못했습니다/, '코드 없음'], ['two', /둘 이상/, '코드 둘'], ['big', /너무 큽니다/, '너무 큼']]) {
        if (await pickCodeFile(ctx, ui, t, IMPORT_FILES[key], `(d) ${what}`)) {
          const notice = await importNotice(ui);
          t.check(`(d) ${what}: 안내가 나온다`, pattern.test(notice ?? ''), notice ?? '');
          t.check(`(d) ${what}: 확인 창이 뜨지 않는다`, !findText(ui.dump(), '이 서버에 연결할까요?'));
        }
      }
      await expectNoFileTokenAnywhere(ctx, ui, t, '(d) 실패 파일들');
      t.check('(d) 시나리오 내내 앱이 죽지 않았다', !ctx.logcat().includes('FATAL EXCEPTION') && !!ctx.pidOf());
      t.note('실제 칠판의 파일 선택창 모양과 USB 저장장치는 보드에서 사람이 확인한다(needs-device-test). 저장 경로(Keystore 암호화)는 JVM 시험이 보증한다.');
    } finally {
      for (const f of Object.values(IMPORT_FILES)) ctx.adb.sh('rm', '-f', remote(f));
      ctx.adb.sh('settings', 'put', 'system', 'user_rotation', rotationBefore.user && rotationBefore.user !== 'null' ? rotationBefore.user : '0');
      ctx.adb.sh('settings', 'put', 'system', 'accelerometer_rotation', rotationBefore.auto && rotationBefore.auto !== 'null' ? rotationBefore.auto : '1');
      ui.cleanup();
      rmSync(local, { recursive: true, force: true });
    }
  },
};

// 시나리오 14 (칠판 QR 연결, docs/spec-board-pairing.md 13장 3단계): 첫 화면 학교 고르기 → 학년·반 → QR → 관리 경로로 승인(교사 폰 대신) → 연결됨 → 대기 화면.
// 이어서 토큰이 틀어진 칠판(bad_token)은 학교 고르기 없이 바로 QR로 가는지 본다. 화면 캡처는 CHILPARI_SCENARIO_SHOTS 폴더가 있으면 남긴다(커밋하지 않는다).
const shot = async (ctx, name) => {
  const dir = process.env.CHILPARI_SCENARIO_SHOTS;
  if (!dir) return;
  try { await ctx.screenshot(join(dir, `${ctx.api}-${name}.png`), (f, buf) => writeFileSync(f, buf)); } catch (e) { /* 캡처 실패는 결과를 바꾸지 않는다 */ }
};
const spaced = (check) => check.split('').join(' ');

export const SCENARIO_14 = {
  id: 14,
  name: '칠판 QR 연결: 학교 고르기 → 학년·반 단추 → QR·확인 숫자 → 승인 → 연결됨 → 호출 표시, bad_token이면 바로 QR',
  async run(ctx, t) {
    if (ctx.kind === 'phone') return t.skip('폰에서는 화면 덤프·글자 입력을 하지 않는다(에뮬레이터 전용, 실제 칠판 QR 찍기는 needs-device-test)');
    const ui = createUi({ adb: ctx.adb, sleep, until });
    try {
      await ctx.setup({ connect: false });
      const host = ctx.code().replace(/^http:\/\//, '').replace(/\/exec#.*$/, '');
      const dirOut = ctx.adb.sh('am', 'broadcast', '-n', `${PKG}/.debug.DebugDirectoryReceiver`, '-a', 'kr.chilpari.board.debug.SET_DIRECTORY', '--es', 'url', `http://${host}/directory`).stdout;
      t.check('가짜 학교 목록 주소를 debug 입구로 넣었다', /data="Saved"/.test(dirOut), dirOut.trim().slice(-40));
      const cls = (await ctx.admin('GET', '/admin/state')).classes[0]; // 가명 명단의 첫 반(1학년 1반)
      ctx.adb.sh('am', 'start', '-n', `${PKG}/.MainActivity`);

      // (a) 학교 고르기
      const school = await ui.waitFor((n) => !!findText(n, '칠판을 학교에 연결합니다'), 25000);
      t.check("연결 안 된 앱의 첫 화면이 '칠판을 학교에 연결합니다'(학교 고르기)다", !!school);
      t.check("예비 길 '연결 코드로 연결' 단추가 있다", !!school && !!findText(school, '연결 코드로 연결'));
      const input = school && school.find((n) => n.cls === 'android.widget.EditText');
      if (input) { ui.tap(input); await sleep(600); ctx.adb.sh('input', 'text', 'fake'); }
      const listed = await ui.waitFor((n) => !!findText(n, '샘플중학교') && !!findText(n, 'OO교육청 · 중학교'), 15000);
      t.check('검색하면 가짜 목록의 학교가 이름과 교육청·학교급으로 보인다', !!listed);
      ctx.adb.sh('input', 'keyevent', 'KEYCODE_BACK'); // 화면 키보드 닫기
      await sleep(600);
      await shot(ctx, '1-school');
      const row = ui.dump().find((x) => x.text === '샘플중학교');
      if (row) ui.tap(row);

      // (b) 학년·반 큰 단추(학교 서버 pairClasses)
      const grades = await ui.waitFor((n) => !!findText(n, `${cls.grade}학년`) && n.some((x) => x.text.startsWith('샘플중학교 · 이 칠판은')), 15000);
      t.check('학년·반 화면: 제목과 학교 서버 학급 목록의 학년 단추', !!grades);
      t.check('학년 단추는 학급 목록에 있는 학년만(가명 명단 1~3학년, 4학년 없음)', !!grades && !findText(grades, '4학년'));
      await shot(ctx, '2-grade');
      if (grades) ui.tap(findText(grades, `${cls.grade}학년`));
      const classes = await ui.waitFor((n) => !!findText(n, `${cls.class}반`), 10000);
      t.check('학년을 누르면 그 학년의 반 단추가 나온다', !!classes);
      const btn = classes && findText(classes, `${cls.class}반`);
      t.check('반 단추는 가로 160dp 이상이다', !!btn && (btn.bounds[2] - btn.bounds[0]) >= Math.round(160 * (ctx.adb.shout('wm', 'density').match(/(\d+)\s*$/)?.[1] ?? 160) / 160) - 2, btn ? `${btn.bounds[2] - btn.bounds[0]}px` : '');
      await shot(ctx, '3-class');
      if (btn) ui.tap(btn);

      // (c) QR과 확인 숫자. 요청은 관리 경로로 본다(r·확인 숫자·학년·반, S·h 없음)
      const qr = await ui.waitFor((n) => !!findText(n, '확인 숫자') && n.some((x) => /^남은 시간 \d+:\d\d$/.test(x.text)), 20000);
      t.check('QR 화면: 확인 숫자와 남은 시간이 보인다', !!qr);
      const pairs = (await ctx.admin('GET', '/admin/pairs')).pairs.filter((p) => p.state === 'waiting');
      t.check('학교 서버에 대기 요청이 하나 만들어졌고 고른 학년·반이 실렸다', pairs.length === 1 && pairs[0].grade === cls.grade && pairs[0].class === cls.class, JSON.stringify(pairs.map((p) => [p.grade, p.class])));
      const req = pairs[0];
      t.check('화면의 확인 숫자가 서버의 확인 숫자와 같다', !!qr && !!req && !!findText(qr, spaced(req.check)), req ? spaced(req.check) : '');
      t.check(`제목이 '샘플중학교 ${cls.grade}학년 ${cls.class}반 · 선생님 폰의 교사용 웹에서 승인하세요'다`, !!qr && !!findText(qr, `샘플중학교 ${cls.grade}학년 ${cls.class}반 · 선생님 폰의 교사용 웹에서 승인하세요`));
      t.check('QR 그림의 접근성 설명에 승인 주소·요청번호가 없다', !!qr && !qr.some((x) => (req && (x.text.includes(req.r) || x.desc.includes(req.r)))));
      await shot(ctx, '4-qr');
      const claimed = await until(async () => (await ctx.admin('GET', '/admin/pairs')).counts.claim >= 2, 10000, 500);
      t.check('칠판이 3초 간격으로 승인을 묻는다(pairClaim)', !!claimed);

      // (d) 승인(교사 폰 대신 관리 경로) → 연결됨 → 대기 화면
      const approved = await ctx.admin('POST', '/admin/approve', { r: req?.r });
      t.check('관리 경로로 승인했다', approved.ok === true);
      const done = await ui.waitFor((n) => !!findText(n, '연결됐습니다') && !!findText(n, `${cls.grade}학년 ${cls.class}반`), 12000);
      t.check(`연결됨 화면: '연결됐습니다'와 크게 '${cls.grade}학년 ${cls.class}반'`, !!done);
      await shot(ctx, '5-connected');
      const polled = await until(async () => (await ctx.pollCount()) > 0, 30000, 500);
      t.check('받은 토큰으로 서비스가 폴링을 시작한다', !!polled);
      // 빠진 권한이 있으면(에뮬레이터에 따라 배터리 최적화 제외 등) 연결 뒤 권한 화면을 거쳐 온다(#202). [나중에]로 넘긴다.
      const next = await until(() => /MainActivity|PermissionSetupActivity/.test(ctx.focusLine()), 15000, 500);
      if (next) await dismissPermissionScreen(ctx, t, '연결 뒤');
      const board = await until(() => /MainActivity/.test(ctx.focusLine()), 8000, 500);
      t.check('3초 뒤 대기 화면(MainActivity)으로 돌아간다(빠진 권한이 있으면 권한 화면을 거쳐)', !!board, ctx.focusLine().replace(/^.*\{/, '{').slice(0, 120));
      const call = await ctx.seed(2, 'pair', { grade: cls.grade, class: cls.class });
      await expectFullDisplay(ctx, t, call, '연결 뒤 호출');
      await shot(ctx, '6-board');

      // (e) bad_token: 토큰이 틀어진 칠판은 학교 고르기 없이 바로 QR(저장된 학년·반)
      // debug 입구로 코드를 다시 저장하면 학교 이름은 지워져 제목 앞이 '이 학교'가 된다(실제 bad_token에서는 저장된 학교 이름). 그래서 학년·반 뒤만 본다.
      const wrong = ctx.adb.sh('am', 'broadcast', '-n', `${PKG}/.debug.DebugConnectionReceiver`, '-a', 'kr.chilpari.board.debug.SET_CONNECTION', '--es', 'code', ctx.code('a'.repeat(64)), '--ei', 'grade', String(cls.grade), '--ei', 'class', String(cls.class)).stdout;
      t.check('(e) 틀린 토큰의 코드를 저장했다', /data="Saved"/.test(wrong));
      const repair = await ui.waitFor((n) => !!findText(n, '확인 숫자') && n.some((x) => x.text.endsWith(`${cls.grade}학년 ${cls.class}반 · 선생님 폰의 교사용 웹에서 승인하세요`)) && !!findText(n, '연결이 끊어졌습니다. 선생님 폰으로 다시 승인하면 이어집니다.'), 45000);
      t.check('(e) bad_token이면 학교 고르기 없이 저장된 학년·반으로 바로 QR 화면이 뜬다', !!repair, repair ? '' : `앞: ${ctx.focusLine().replace(/.*Window\{\S+ \S+ /, '').slice(0, 60)}, 글자: ${ui.dump().map((x) => x.text).filter(Boolean).join(' | ').slice(0, 200)}`);
      await shot(ctx, '7-repair');
      const again = await ctx.admin('POST', '/admin/approve', {});
      t.check('(e) 다시 승인했다', again.ok === true);
      const back = await ui.waitFor((n) => !!findText(n, '연결됐습니다'), 12000);
      t.check('(e) 다시 연결됨', !!back);
      const pollsBefore = await ctx.pollCount();
      const resumed = await until(async () => (await ctx.pollCount()) > pollsBefore + 1, 30000, 500);
      t.check('(e) 새 토큰으로 폴링이 이어진다', !!resumed);
      await expectNoTokenAnywhere(ctx, t, 'QR 연결');
      t.check('시나리오 내내 앱이 죽지 않았다', !ctx.logcat().includes('FATAL EXCEPTION') && !!ctx.pidOf());
      t.note('실제 칠판에서 폰 카메라로 QR 찍기(1m·2m·3m)와 교사 폰 승인 화면은 사람이 확인한다(needs-device-test).');
    } finally {
      ctx.adb.sh('am', 'broadcast', '-n', `${PKG}/.debug.DebugDirectoryReceiver`, '-a', 'kr.chilpari.board.debug.SET_DIRECTORY', '--es', 'url', '');
      ui.cleanup();
    }
  },
};

// 시나리오 15 (이슈 #123): 앱 화면이 뒤에 있고 서비스만 돌 때 프로세스가 죽었는데 시스템의 서비스 재시작이 없는 경우.
// 실제로는 API 31+에서 재시작 예약이 'Stopping service due to app idle'로 취소될 때 생긴다(간헐이라 일부러 만들기 어렵다).
// 같은 끝 상태(프로세스 없음, 재시작 예약 없음, 앱 화면도 다시 안 뜸)를 만들려고, debug 빌드에서만 adb에 열린 서비스를
// `am stopservice`로 먼저 내리고(재시작 예약이 생기지 않는다) 프로세스를 죽인다. 오버레이 권한은 끈다(이 권한이 있으면
// 백그라운드 서비스 시작이 따로 허락돼 감시 알람의 예외를 시험하지 못한다).
// 감시 알람(ServiceWatchdog, 1분)이 서비스를 다시 띄우는지, 되살아난 뒤 새 호출을 받는지 본다.
const WATCHDOG_WAIT_MS = 150000; // 감시 주기 60초 + 에뮬레이터 여유
const SCENARIO_15 = {
  id: 15,
  name: '앱이 뒤에 있을 때 프로세스가 죽고 시스템 재시작이 없어도 감시 알람이 서비스를 되살림',
  async run(ctx, t) {
    await ctx.setup({ overlay: 'deny' });
    ctx.foreignAppFront();
    await sleep(2500);
    t.check('다른 앱이 앞에 있다(우리 앱 화면은 뒤)', !ctx.appInFront());
    t.check('죽이기 전 서비스가 포그라운드다', ctx.serviceForeground());
    ctx.adb.sh('am', 'stopservice', '-n', `${PKG}/.BoardService`);
    const stopped = await until(() => !ctx.serviceRunning(), 10000, 300);
    t.check('서비스를 밖에서 내렸다(재시작 예약 없음)', !!stopped);
    const pid0 = ctx.pidOf();
    ctx.adb.sh('am', 'broadcast', '-n', `${PKG}/.debug.DebugKillReceiver`, '-a', 'kr.chilpari.board.debug.KILL_PROCESS');
    const gone = await until(() => ctx.pidOf() !== pid0, 15000, 200);
    t.check('앱 프로세스를 죽였다(debug 입구로 종료)', !!gone);
    const t0 = Date.now();
    const back = await until(() => ctx.serviceForeground(), WATCHDOG_WAIT_MS, 1000);
    t.check('감시 알람이 서비스를 되살려 포그라운드가 된다', !!back, back ? `${Math.round((Date.now() - t0) / 1000)}초 뒤` : `${WATCHDOG_WAIT_MS / 1000}초 안에 되살아나지 않음`);
    t.check('되살린 길이 감시 알람이다(로그 watchdog started service)', ctx.logLines(/watchdog started service/).length >= 1);
    t.check('우리 앱 화면은 여전히 뒤에 있다(화면 되살림이 아니다)', !ctx.appInFront());
    if (!back) return;
    const pc = await ctx.pollCount();
    t.check('되살아난 뒤 폴링이 이어진다', !!(await until(async () => (await ctx.pollCount()) > pc + 1, 30000, 500)));
    const b = await ctx.seed(3, 'after-watchdog');
    b.expect = 'received_only'; // 오버레이 권한이 없고 다른 앱이 앞이라 화면에는 못 띄운다(시나리오 2(b)와 같다)
    t.check('되살아난 뒤 새 호출을 받는다(RECEIVED 보고)', !!(await ctx.waitStage(b, 'RECEIVED', DISPLAY_WAIT_MS)));
    await ctx.watchVisible(b, 3000);
    await t.judge();
  },
};

// 시나리오 16 (데이터 이전 ② 다른 계정으로 옮기기, docs/design-handover.md 5-1·5-2): 옛 서버가 moved를 주면
// 칠판(앱)이 새 서버에 토큰을 보내지 않고 boardKnow로 확인한 뒤 주소를 바꾸고, 1분 안에 새 서버의 호출을 띄운다.
// 두 가짜 서버는 같은 가짜 토큰을 가진다(새 계정이 옛 칠팔이를 가져온 상태). 새 서버의 순번 바닥은 옛 서버의 마지막 순번이다.
const MOVE_WAIT_MS = 60000;
const SCENARIO_16 = {
  id: 16,
  name: '데이터 이전: 옛 서버가 옮겨졌다고 알리면 1분 안에 새 서버의 호출을 띄움(boardKnow 확인)',
  async run(ctx, t) {
    await ctx.setup();
    const a = await ctx.seed(2, 'before-move');
    await expectFullDisplay(ctx, t, a, '옮기기 전(옛 서버)');
    ctx.tapCenter();
    await ctx.untilHidden(a, 8000, { wasVisible: true });

    const b = await ctx.newServer();
    await b.admin('POST', '/admin/handover', { selfUrl: b.deviceUrl, seqFloor: 1 });
    // (a) 모양이 틀린 새 주소(같은 토큰이 없는 곳)는 따라가지 않는다: 토큰이 다른 서버라고 가정해 같은 서버 B를 쓰되 boardKnow가 맞지 않게 selfUrl을 다르게 둔다
    await b.admin('POST', '/admin/handover', { selfUrl: 'http://10.0.2.2:1/exec' });
    await ctx.admin('POST', '/admin/handover', { movedTo: b.deviceUrl });
    const wrong = await until(() => ctx.logLines(/moved know failed/).length > 0, 20000, 500);
    t.check('(a) 새 서버가 확인(boardKnow)에 맞게 답하지 못하면 옮기지 않는다', !!wrong && ctx.logLines(/moved followed/).length === 0);
    t.check('(a) 그동안 새 서버에 폴링이 없다', (await b.pollCount()) === 0);

    // (b) 맞게 답하면 1분 안에 옮긴다(실패 뒤 1분 쉼이 있어 이 구간은 최대 2분)
    await b.admin('POST', '/admin/handover', { selfUrl: b.deviceUrl });
    const t0 = Date.now();
    const moved = await until(async () => (await b.pollCount()) > 0, MOVE_WAIT_MS + 30000, 500);
    t.check('(b) 칠판이 새 서버로 폴링을 옮긴다', !!moved, moved ? `${Math.round((Date.now() - t0) / 1000)}초 뒤` : '90초 안에 옮기지 않음');
    t.check('(b) 앱 로그에 확인 뒤 옮김(moved followed)이 남는다', ctx.logLines(/moved followed/).length === 1);
    if (!moved) return;
    const t1 = Date.now();
    const c = await b.seed(4, 'after-move');
    t.check('(b) 새 서버의 첫 호출 순번은 옛 마지막 순번 다음이다', c.seq === 2, `seq ${c.seq}`);
    const received = await b.waitStage(c, 'RECEIVED', MOVE_WAIT_MS);
    const displayed = await b.waitStage(c, 'DISPLAYED', MOVE_WAIT_MS);
    t.check('(b) 새 서버에 RECEIVED·DISPLAYED 보고', !!received && !!displayed);
    const seen = await until(async () => (await ctx.observe(c)).visible, 10000, 400);
    t.check('(b) 새 서버의 호출(가명)이 화면에 보인다', !!seen, `${Math.round((Date.now() - t1) / 1000)}초`);
    t.check('(b) 서비스는 계속 포그라운드다', ctx.serviceForeground());
    const oldPolls = await ctx.pollCount();
    await sleep(8000);
    t.check('(b) 옛 서버에는 더 폴링하지 않는다', (await ctx.pollCount()) === oldPolls);
    const parts = [FAKE_TOKEN, FAKE_TOKEN.slice(0, 24)];
    t.check('(b) 토큰이 앱 로그·서버 로그에 없다', !parts.some((p) => ctx.logcat().includes(p) || ctx.serverLog.join('\n').includes(p)));
  },
};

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
    name: '다른 앱이 앞에 있을 때 (오버레이 권한 있음/없음, 앱 화면이 앞이면 권한과 상관없이 앱 화면)',
    async run(ctx, t) {
      // (a) 권한 있음, 다른 앱이 앞에: 오버레이로 띄운다. 다만 앞의 앱이 다른 앱의 오버레이를 숨기면(에뮬레이터의 설정 앱,
      // mForceHideNonSystemOverlayWindow) 창은 붙어 있어도 화면에 없다. 그때는 RECEIVED까지만 남아야 한다(#245, 절대 규칙 8).
      // 화면에 정말 있는지는 WebView 글자 점검이 아니라 창 관리자 상태와 화면 캡처 픽셀로 본다(screen-truth.mjs).
      await ctx.setup({ overlay: 'allow' });
      ctx.foreignAppFront();
      await sleep(2500);
      t.check('다른 앱이 앞에 있다(우리 앱이 아니다)', !ctx.appInFront(), ctx.kind === 'phone' ? '(폰: 홈 화면)' : ctx.focusLine().replace(/.*Window\{\S+ \S+ /, '').slice(0, 60));
      // 대기 중 오버레이 창은 1x1이지만 그 안의 페이지는 화면 폭으로 배치돼 있어야 한다(1px 폭으로 배치되면 키운 뒤 확대돼 보였다)
      const idle = await ctx.until(async () => { const p = await ctx.probe(SIZE_PROBE); return fillsScreen(ctx, p) ? p : null; }, 10000, 700);
      t.check('권한 있음: 대기 중(1x1 창)에도 페이지는 화면 폭으로 배치돼 있다', !!idle, sizeText(idle ?? (await ctx.probe(SIZE_PROBE))));
      const before = ctx.rawScreen();
      const a = await ctx.seed(2, 'allow');
      t.check('권한 있음: RECEIVED 보고', !!(await ctx.waitStage(a, 'RECEIVED', DISPLAY_WAIT_MS)));
      const grown = await ctx.until(() => { const w = ctx.overlayWindow(); return w.full ? w : null; }, 8000, 400);
      const win = grown ?? ctx.overlayWindow();
      await sleep(1000); // 확인(그려짐 + 창 초점, 최대 2초)이 끝날 시간
      const after = ctx.rawScreen();
      const changed = changedFraction(before, after);
      const changedText = changed === null ? '캡처 비교 없음' : `화면 ${Math.round(changed * 100)}% 바뀜`;
      await shot(ctx, '2a-overlay-call');
      t.check('권한 있음: 호출로 오버레이 창이 전체 크기가 됐다', win.found && win.full, JSON.stringify(win));
      if (win.forceHidden || !win.onScreen) {
        // 시스템이 오버레이를 숨겼다: 표시 시도를 보고하면 거짓 도달이다
        a.expect = 'received_only';
        t.check('숨겨진 오버레이: 화면 캡처에도 호출이 없다', changed === null || changed < CALL_COVERS_FRACTION, changedText);
        const shown = await ctx.waitStage(a, 'DISPLAYED', 4000);
        t.check('숨겨진 오버레이: DISPLAYED가 없다(초점이 오지 않아 확인이 거짓)', !shown);
        t.check('숨겨진 오버레이: 앱이 초점을 못 받아 확인을 거짓으로 끝냈다(host confirm_no_focus)', ctx.logLines(/host confirm_no_focus/).length >= 1);
        // 숨겨진 창은 터치를 받지 못하므로 누르지 않는다(누르면 앞의 설정 앱이 받는다). 다음 구간의 setup이 앱을 지운다
      } else {
        await expectFullDisplay(ctx, t, a, '권한 있음');
        t.check('권한 있음: 창 관리자 기준 오버레이가 화면에 있다', win.onScreen, JSON.stringify(win));
        t.check('권한 있음: 화면 캡처에서 호출 화면이 화면을 덮었다', changed === null || changed >= CALL_COVERS_FRACTION, changedText);
        // 1x1 창에서 기다리다 전체 크기로 키운 오버레이가 확대되지 않고 화면 폭에 맞게 그려진다(2026-12-30 A13 칠판 확대 화면)
        const big = await ctx.probe(SIZE_PROBE);
        t.check('권한 있음: 오버레이의 호출 화면이 확대되지 않고 화면 폭에 맞는다', fillsScreen(ctx, big), `${sizeText(big)}, 화면 ${ctx.screen.w}x${ctx.screen.h}`);
        a.closedAtMs = Date.now();
        ctx.tapCenter();
      }
      await sleep(1500);
      await t.judge('권한 있음 구간');
      // (a2) 에뮬레이터: 홈 화면이 앞이면(오버레이를 숨기지 않음) 같은 오버레이가 보이고 표시 시도를 보고한다. 폰은 (a)가 이미 홈 화면이다.
      if (ctx.kind !== 'phone') {
        await ctx.setup({ overlay: 'allow' });
        ctx.adb.sh('input', 'keyevent', 'KEYCODE_HOME');
        await sleep(2500);
        const homeBefore = ctx.rawScreen();
        const h = await ctx.seed(1, 'allow-home'); // 가짜 명단은 반마다 1~4번
        await expectFullDisplay(ctx, t, h, '권한 있음·홈 화면');
        const hw = ctx.overlayWindow();
        const hc = changedFraction(homeBefore, ctx.rawScreen());
        t.check('권한 있음·홈 화면: 창 관리자 기준 오버레이가 화면에 있다', hw.found && hw.onScreen && !hw.forceHidden, JSON.stringify(hw));
        t.check('권한 있음·홈 화면: 화면 캡처에서 호출 화면이 화면을 덮었다', hc === null || hc >= CALL_COVERS_FRACTION, hc === null ? '캡처 비교 없음' : `화면 ${Math.round(hc * 100)}% 바뀜`);
        await shot(ctx, '2a-home-overlay-call');
        h.closedAtMs = Date.now();
        ctx.tapCenter();
        await sleep(1500);
        await t.judge('권한 있음·홈 화면 구간');
      }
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
      await dismissPermissionScreen(ctx, t, '앱 화면');
      t.check('우리 앱 화면(MainActivity)이 앞에 있다', /MainActivity/.test(ctx.focusLine()), ctx.focusLine().replace(/.*Window\{\S+ \S+ /, '').slice(0, 60));
      const c = await ctx.seed(4, 'activity');
      await expectFullDisplay(ctx, t, c, '권한 없음·앱 화면');
      await t.judge('앱 화면 구간');
      // (d) 진단: 첫 실행이 아니라 앱 화면이 한 번 뒤로 갔다 다시 앞으로 왔을 때(재개)는 앱 화면 방식이 동작하는가
      await ctx.setup({ overlay: 'deny' });
      ctx.adb.sh('am', 'start', '-f', '0x04000000', '-n', `${PKG}/.MainActivity`); // CLEAR_TOP: 연결 전에 떠 있던 설정 화면을 걷고 보드 화면을 앞에 둔다
      await sleep(2500);
      await dismissPermissionScreen(ctx, t, '(재개) 앱 화면');
      ctx.adb.sh('input', 'keyevent', 'KEYCODE_HOME');
      await sleep(1500);
      ctx.adb.sh('am', 'start', '-n', `${PKG}/.MainActivity`); // 일부러 CLEAR_TOP 없이: 멈춰 있던 화면을 다시 앞으로(resume)
      await sleep(3000);
      t.check('(재개) 우리 앱 화면(MainActivity)이 다시 앞에 있다', /MainActivity/.test(ctx.focusLine()), ctx.focusLine().replace(/.*Window\{\S+ \S+ /, '').slice(0, 60));
      const d = await ctx.seed(1, 'activity-resumed');
      await expectFullDisplay(ctx, t, d, '권한 없음·앱 화면(홈에 갔다 돌아온 뒤)');
      await t.judge('앱 화면(재개) 구간');
      await frontWithOverlay(ctx, t);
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
      t.check('WebView 렌더러를 종료시켰다(Page.crash)', crashed.ok, crashed.detail);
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
      const sp = await ctx.probeStandby();
      t.check('급식 칸: 중식 태그와 칼로리가 보인다', !!sp && sp.mealTag === '중식' && sp.mealKcal === '651 kcal', sp ? `${sp.mealTag} ${sp.mealKcal}` : '화면 점검 실패');
      t.check('급식 칸: 알레르기 번호가 메뉴 옆에 보인다(가짜국 5.6, 가짜반찬 1.2.13)', !!sp && sp.mealItems.some((d) => d.name === '가짜국' && d.nums === '5.6') && sp.mealItems.some((d) => d.name === '가짜반찬' && d.nums === '1.2.13'), sp ? JSON.stringify(sp.mealItems) : '');
      t.check('학사일정 칸(가짜): 오늘 일정이 먼저 오고 D-5 일정이 뒤따른다', !!sp && sp.events.length === 2 && sp.events[0].d === '오늘' && sp.events[0].today && sp.events[0].title === '가짜 체험학습' && sp.events[1].d === 'D-5' && sp.events[1].title === '가짜 방학식' && !sp.events[1].today, sp ? JSON.stringify(sp.events) : '');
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
      const idleSp = await ctx.probeStandby();
      t.check('(b) 급식·일정 칸에는 목록 대신 안내 글(급식 정보가 없습니다 / 예정된 학사일정이 없습니다)이 보인다', !!idleSp && !idleSp.mealVisible && !idleSp.evVisible && /급식 정보가 없습니다/.test(idleSp.mealMsg) && /학사일정이 없습니다/.test(idleSp.evMsg), idleSp ? `${idleSp.mealMsg} / ${idleSp.evMsg}` : '');
      t.check('(b) 급식·일정 글자가 화면 어디에도 없다', !!idle && !/가짜밥|가짜 체험학습|가짜 방학식/.test(idle.bodyText));
      const b = await ctx.seed(3, 'no-info');
      await expectFullDisplay(ctx, t, b, '급식이 없을 때 호출 B');
      await expectNoTokenAnywhere(ctx, t, '급식이 없는 구간');
      await t.judge('급식 없음 구간');
    },
  },
  {
    id: 12,
    name: '앱 모드 한 화면: 주간 시간표·급식·일정과 공지(번호 방식)가 대기 화면에 같이 뜬다 (호출이 우선, 주말은 다음 주)',
    async run(ctx, t) {
      // (a) 설정 있음: 대기 화면에 시계·주간 표·급식·일정이 한 화면에 같이 뜬다. 서버가 말하는 오늘 기준으로 표를 맞춰 본다(시계는 바꾸지 않는다).
      await ctx.setup({ neis: { configured: true } });
      const serverToday = kstYmdOf((await ctx.admin('GET', '/admin/state')).now);
      const first = await waitStandbyAll(ctx);
      t.check('(a) 대기 화면에 시계·주간 시간표·급식·일정 구획이 같이 보인다', !!first && first.clockVisible, first ? '' : '45초 안에 시간표와 급식·일정이 함께 보이지 않음');
      if (!first) return;
      expectGrid(t, first, serverToday, '(a)');
      t.check('(a) 급식·일정(가짜)이 시간표와 같은 화면에 있다', first.mealVisible && first.mealItems.some((d) => d.name === '가짜밥') && first.events.some((e) => e.d === '오늘' && e.title === '가짜 체험학습') && first.events.some((e) => e.d === 'D-5' && e.title === '가짜 방학식'), first.infoText.replace(/\s+/g, ' ').slice(0, 60));
      const fetchState = await ctx.admin('GET', '/admin/state');
      t.check('(a) 서버가 학교급을 조회하고(schoolInfo) 중학교 시간표 주소로 시간표를 받았다', fetchState.neisFetch.schoolInfo === 1 && fetchState.neisFetch.timetable >= 1, JSON.stringify(fetchState.neisFetch));
      t.check('(a) 공지가 없으면 공지 목록은 숨고 "등록된 공지가 없습니다" 안내가 보인다', !first.noticesVisible && first.notices.length === 0 && first.noticesEmptyVisible);

      // (b) 공지 번호 방식: 바뀌지 않으면 boardInfo를 다시 부르지 않고, 바뀌면 곧바로(수 초 안에) 다시 받는다
      const info0 = await ctx.infoCount();
      await sleep(9000); // 폴링 3번 이상
      t.check('(b) 공지가 안 바뀌면 9초 동안 boardInfo를 다시 부르지 않는다(번호 방식)', (await ctx.infoCount()) === info0, `${(await ctx.infoCount()) - info0}번 더 불렀다`);
      const other = await ctx.admin('POST', '/admin/notice', { action: 'add', text: '가짜 다른반 안내', grade: 2, class: 3 });
      t.check('(b) 다른 학급(2학년 3반) 대상 공지를 올렸다', other.ok === true);
      const refetch = await ctx.until(async () => (await ctx.infoCount()) > info0, 10000, 400);
      t.check('(b) 공지 번호가 바뀌면 10초 안에 화면이 boardInfo를 다시 부른다', !!refetch);
      await sleep(1500);
      const afterOther = await ctx.probeStandby();
      t.check('(b) 다른 학급 대상 공지는 화면 어디에도 안 보인다', !!afterOther && !afterOther.noticesVisible && !afterOther.bodyText.includes('가짜 다른반 안내'));
      t.check('(b) 공지가 없는 동안 시간표·급식·일정은 그대로 보인다', !!afterOther && afterOther.timetableVisible && afterOther.infoVisible);

      const t0 = Date.now();
      await ctx.admin('POST', '/admin/notice', { action: 'add', text: '가짜 우리반 알림', grade: 1, class: 1 });
      const both = await ctx.admin('POST', '/admin/notice', { action: 'add', text: '가짜 전교 알림' });
      const shown = await ctx.until(async () => { const p = await ctx.probeStandby(); return p && p.noticesVisible && p.notices.some((n) => n.includes('가짜 우리반 알림')) && p.notices.some((n) => n.includes('가짜 전교 알림')) ? p : null; }, 10000, 500);
      t.check('(b) 우리 학급 공지와 학교 공통 공지가 10초 안에 공지 구획에 나타난다', !!shown, shown ? `${Date.now() - t0}ms` : '10초 안에 나타나지 않음');
      const serverMd = mdOf(kstYmdOf((await ctx.admin('GET', '/admin/state')).now));
      t.check('(b) 공지마다 올린 날짜 chip(M/D, 서버 오늘)이 붙고 안내 글은 사라진다', !!shown && shown.noticeDates.length === shown.notices.length && shown.noticeDates.every((d) => d === serverMd) && !shown.noticesEmptyVisible, shown ? JSON.stringify(shown.noticeDates) : '');
      t.check('(b) 공지가 나타나도 다른 학급 공지는 안 보이고 시간표·급식·일정은 같이 보인다', !!shown && !shown.bodyText.includes('가짜 다른반 안내') && shown.timetableVisible && shown.infoVisible);
      const ownId = (both.notices ?? []).find((n) => n.text === '가짜 우리반 알림')?.id;
      const t1 = Date.now();
      const removed = ownId ? await ctx.admin('POST', '/admin/notice', { action: 'remove', id: ownId }) : { ok: false };
      t.check('(b) 우리 학급 공지를 지웠다', removed.ok === true);
      const gone = await ctx.until(async () => { const p = await ctx.probeStandby(); return p && p.noticesVisible && !p.notices.some((n) => n.includes('우리반')) && p.notices.some((n) => n.includes('전교')) ? p : null; }, 10000, 500);
      t.check('(b) 지운 공지는 10초 안에 사라지고 남은 학교 공통 공지는 그대로다', !!gone, gone ? `${Date.now() - t1}ms` : '10초 안에 바뀌지 않음');

      // (c) 호출이 오면 호출 화면이 우선한다(대기 화면의 시간표·급식·공지는 통째로 가려진다). 호출 중에 올린 공지는 닫힌 뒤 보인다.
      const a = await ctx.seed(2, 'one-screen');
      await expectFullDisplay(ctx, t, a, '한 화면이 떠 있는 중 호출 A');
      const during = await ctx.probeStandby();
      t.check('(c) 호출 화면이 우선한다(대기 화면의 시간표·급식·공지가 안 보인다)', !!during && !during.standbyVisible && !during.timetableVisible && !during.infoVisible && !during.noticesVisible);
      await ctx.admin('POST', '/admin/notice', { action: 'add', text: '가짜 호출중 공지', grade: 1, class: 1 });
      const closing = await ctx.untilHidden(a, AUTO_CLOSE_MS + 15000);
      t.check(`(c) 호출 A가 자동으로 닫힌다(${CONFIG.AUTO_CLOSE_SEC}초)`, closing.closed);
      a.closedAtMs = closing.lastVisible ?? Date.now();
      const back = await ctx.until(async () => { const p = await ctx.probeStandby(); return p && p.standbyVisible && p.timetableVisible && p.infoVisible && p.notices.some((n) => n.includes('가짜 호출중 공지')) && p.notices.some((n) => n.includes('가짜 전교 알림')) ? p : null; }, 15000, 600);
      t.check('(c) 호출이 닫히면 대기 화면이 돌아오고 호출 중에 올린 공지도 보인다', !!back);
      if (back) expectGrid(t, back, serverToday, '(c) 복귀 뒤');
      await sleep(4000);
      await expectNoTokenAnywhere(ctx, t, '한 화면 구간', { extra: [FAKE_NEIS_KEY], noun: '토큰·가짜 NEIS 키가' });
      await t.judge('한 화면 구간');

      // (d) 서버가 말하는 오늘이 다른 종류의 날(평일이면 토요일, 주말이면 수요일)일 때. 가짜 서버 시계만 옮기고(기기 시계는 그대로) 주말은 다음 주가 기본인지 본다.
      const weekendNow = dowMon0(serverToday) >= 5;
      const injected = weekendNow ? '2026-12-16T03:00:00Z' : '2026-12-19T03:00:00Z';
      await ctx.setup({ neis: { configured: true }, serverNow: injected });
      const injectedYmd = kstYmdOf(injected);
      t.check(`(d) 가짜 서버가 말하는 오늘을 ${weekendNow ? '평일(수요일)' : '토요일'}로 옮겼다`, kstYmdOf((await ctx.admin('GET', '/admin/state')).now) === injectedYmd);
      const other2 = await waitStandbyAll(ctx);
      t.check(`(d) ${weekendNow ? '평일' : '주말'}에도 대기 화면에 시간표와 급식·일정이 같이 보인다`, !!other2);
      if (other2) expectGrid(t, other2, injectedYmd, '(d)');
      await expectNoTokenAnywhere(ctx, t, '서버 날짜를 옮긴 구간', { extra: [FAKE_NEIS_KEY], noun: '토큰·가짜 NEIS 키가' });

      // (e) ◀ ▶로 주를 넘긴다 (이슈 #138 여러 주 이동). 평일 기본 주 기준으로 +1, +2, -1이 맞는 날짜인지 머리글로 본다. 버튼은 화면의 click()으로 누른다(터치는 아니다).
      await ctx.setup({ neis: { configured: true } });
      const today2 = kstYmdOf((await ctx.admin('GET', '/admin/state')).now);
      const dow2 = dowMon0(today2);
      const base = addDaysOf(today2, dow2 >= 5 ? 7 - dow2 : -dow2); // 기본 주 월요일
      const press = (id) => ctx.probe(`(() => { document.getElementById('${id}').click(); return JSON.stringify({ ok: true }); })()`);
      const weekHead = async (monday) => ctx.until(async () => { const p = await ctx.probeStandby(); return p && p.timetableVisible && !p.tableDim && p.head.length === 5 && p.head[0].md === mdOf(monday) ? p : null; }, 20000, 500);
      const e0 = await waitStandbyAll(ctx);
      t.check('(e) 기본 주 화면에서 시작한다', !!e0);
      await press('tt-next');
      const e1 = await weekHead(addDaysOf(base, 7));
      t.check('(e) ▶ 한 번: 다음 주 머리글(날짜)로 바뀌고 이번 주 돌아가기 버튼이 켜진다', !!e1 && !e1.thisDisabled, e1 ? e1.week : '20초 안에 바뀌지 않음');
      await press('tt-next');
      const e2 = await weekHead(addDaysOf(base, 14));
      t.check('(e) ▶ 두 번: 2주 뒤 머리글이다 (이름 없이 날짜만)', !!e2 && !/주 /.test(e2.week), e2 ? e2.week : '20초 안에 바뀌지 않음');
      await press('tt-prev'); await press('tt-prev'); await press('tt-prev');
      const e3 = await weekHead(addDaysOf(base, -7));
      t.check(`(e) ◀ 세 번: ${dow2 >= 5 ? '이번 주(주말의 기본 주 앞)' : '지난 주'} 머리글이다`, !!e3 && (dow2 >= 5 ? /^이번 주/ : /^지난 주/).test(e3.week), e3 ? e3.week : '20초 안에 바뀌지 않음');
      await press('tt-this');
      const e4 = await weekHead(base);
      t.check('(e) 이번 주 버튼으로 기본 주로 돌아오고 버튼이 다시 비활성이다', !!e4 && e4.thisDisabled, e4 ? e4.week : '20초 안에 돌아오지 않음');

      // (f) 종 시간(bells)이 있으면 지금 카드가 '지금 · N교시'와 종료까지 남은 분을 보이고, 하루 카드의 지금·지난·다음 칸이 바뀐다.
      // 화면은 기기 시계로 지금 교시를 가르므로, 가짜 종 시간(5교시 45분 간격)을 기기의 지금 시각에 맞춰 만든다. 서버가 말하는 오늘은 평일(수요일)로 옮긴다(주말은 수업이 없어 지금 카드가 안 선다).
      const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const [dh, dm] = ctx.adb.shout('date', '+%H:%M').trim().split(':').map(Number);
      const devMin = dh * 60 + dm;
      const inDay = devMin >= 50 && devMin < 1260; // 밤·새벽이면 종 시간을 낮으로 두고 '등교 전'·'수업 끝'을 본다
      const start0 = inDay ? devMin - 50 : 9 * 60;
      const periods = Array.from({ length: 5 }, (_, i) => ({ start: hm(start0 + i * 45), end: hm(start0 + i * 45 + 40) }));
      await ctx.setup({ neis: { configured: true }, serverNow: '2026-12-16T03:00:00Z', bells: { periods } });
            const wedSubj = (i) => fakeSubject(1, 1, 2, i + 1);
      const f = await ctx.until(async () => { const p = await ctx.probeStandby(); return p && p.timetableVisible && p.now && /교시|등교 전|수업 끝/.test(p.now.lab + p.now.sub) && p.now.barVisible ? p : null; }, 45000, 700);
      t.check('(f) 종 시간이 있으면 지금 카드에 진행 막대가 선다', !!f, f ? '' : '45초 안에 지금 카드가 바뀌지 않음');
      if (f) {
        if (inDay) {
          t.check(`(f) 지금 카드: '지금 · 2교시', 2교시 과목, 종료까지 N분 남음`, f.now.lab === '지금 · 2교시' && f.now.sub === wedSubj(1) && /^종료까지 \d+분 남음$/.test(f.now.rem) && f.now.tone.includes('accent'), JSON.stringify(f.now));
          const marks = ['past', 'now', 'next', '', ''];
          const bad = [];
          for (const [name, list] of [['가로 카드', f.strip], ['세로 타임라인', f.tl]]) {
            if (list.length !== 5) { bad.push(`${name} ${list.length}개`); continue; }
            list.forEach((c, i) => {
              const cls = c.cls.split(/\s+/).filter((k) => k !== 'p' && k !== 'tr').join(' ');
              if (cls !== marks[i]) bad.push(`${name} ${i + 1}교시 '${cls}' (기대 '${marks[i]}')`);
              if (c.s !== wedSubj(i) || c.t === '') bad.push(`${name} ${i + 1}교시 과목 '${c.s}' 시각 '${c.t}'`);
            });
          }
          t.check('(f) 하루 카드: 1교시는 지난(past), 2교시는 지금(now), 3교시는 다음(next)이고 모든 칸에 시각이 붙는다', bad.length === 0 && f.stripCls === 'bell', bad.slice(0, 3).join('; ') + ` strip='${f.stripCls}'`);
          const curCells = f.rows.map((r, ri) => ({ ri, c: r.cells[2] })).filter((x) => /\bcur\b/.test(x.c.cls));
          t.check('(f) 시간표 표에서 오늘(수) 열의 2교시 칸만 지금(cur)으로 칠해진다', curCells.length === 1 && curCells[0].ri === 1, JSON.stringify(curCells.map((x) => x.ri)));
        } else {
          const early = devMin < 9 * 60;
          t.check(`(f) 지금 카드: ${early ? '등교 전' : '오늘 수업 끝'}(기기 시각 ${hm(devMin)}이 낮 밖이라 이 쪽을 본다)`, early ? f.now.lab === '등교 전' : f.now.lab === '오늘 수업 끝', JSON.stringify(f.now));
        }
      }
      // 종 시간을 지우면(저장값 삭제) 다시 '오늘 N교시' 모양이다. boardInfo가 다시 불리는 주기(공지 번호 변화)를 이용해 곧바로 받게 한다.
      await ctx.admin('POST', '/admin/bells', { clear: true });
      await ctx.admin('POST', '/admin/notice', { action: 'add', text: '가짜 갱신용 공지' });
      const g = await ctx.until(async () => { const p = await ctx.probeStandby(); return p && p.now && p.now.lab === '오늘 수업' && !p.now.barVisible ? p : null; }, 15000, 500);
      t.check('(f) 종 시간을 지우면 지금 카드가 다시 \'오늘 5교시\' 모양으로 돌아온다', !!g && g.now.sub === '오늘 5교시', g ? JSON.stringify(g.now) : '15초 안에 돌아오지 않음');
      await expectNoTokenAnywhere(ctx, t, '종 시간 구간', { extra: [FAKE_NEIS_KEY], noun: '토큰·가짜 NEIS 키가' });
    },
  },
  SCENARIO_13,
  SCENARIO_14,
  SCENARIO_15,
  SCENARIO_16,
];
