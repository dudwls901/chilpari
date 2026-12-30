// 앱 업데이트 끝까지 시험 (2026-12-30 현장 뒤, 에뮬레이터 전용): 새 판 확인 → 바닥 줄 `새 버전` 표시 → 연결 설정 맨 위 카드 →
// [새 버전 설치] → 시스템 설치 화면 [업데이트] → 칠판 화면이 다시 켜짐 → `새 버전으로 업데이트했습니다` 문구 → 표시가 사라짐.
//
// 보통 tools/android/update-e2e.sh가 두 debug APK(옛 판·새 판, 같은 debug 서명)를 만들고 이 스크립트를 부른다.
//   node tools/android/update-e2e.mjs --serial emulator-5554 --old <옛 판 APK> --new <새 판 APK> --port <가짜 최신판 포트> --new-code 5 --new-name 0.2.3
// 옛 판 APK는 `-PchilpariReleaseBaseUrl=http://127.0.0.1:<포트>/`로 만든 것이어야 한다(가짜 최신판 폴더를 본다).
// 가짜 보드 서버와 가짜 최신판 폴더는 이 Mac의 루프백에서만 돈다. 학교 정보·토큰·실제 공개 Release에는 닿지 않는다.
// 종료 코드: 0 통과, 1 확인 실패, 2 사용법·환경 오류.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { argv, exit } from 'node:process';
import { createAdb } from './scenarios/adb.mjs';
import { createContext, PKG, sleep, until } from './scenarios/context.mjs';
import { createUi, findText, findTextStarting } from './scenarios/ui.mjs';

function parse(args) {
  const o = {};
  for (let i = 0; i < args.length; i++) {
    const k = args[i];
    if (['--serial', '--old', '--new', '--port', '--new-code', '--new-name'].includes(k)) o[k.slice(2)] = args[++i];
    else throw new Error(`알 수 없는 인자: ${k}`);
  }
  for (const k of ['serial', 'old', 'new', 'port', 'new-code', 'new-name']) if (!o[k]) throw new Error(`--${k}가 필요하다`);
  return o;
}

let o;
try {
  o = parse(argv.slice(2));
} catch (e) {
  console.error(String(e.message));
  exit(2);
}

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

const newApk = readFileSync(o.new);
const info = { format: 1, versionCode: Number(o['new-code']), versionName: o['new-name'], sha256: createHash('sha256').update(newApk).digest('hex'), apk: 'chilpari-board.apk' };
const served = [];
const release = createServer((req, res) => {
  served.push(req.url);
  if (req.method === 'GET' && req.url === '/chilpari-board.json') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(info)); return; }
  if (req.method === 'GET' && req.url === '/chilpari-board.apk') { res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': newApk.length }); res.end(newApk); return; }
  res.writeHead(404); res.end();
});
await new Promise((r) => release.listen(Number(o.port), '127.0.0.1', r));

const adb = createAdb({ kind: 'emulator', serial: o.serial });
const ui = createUi({ adb, sleep, until });
const ctx = await createContext({ adb, apk: o.old, log: (l) => console.log(l) });
const versionCode = () => Number((adb.shout('dumpsys', 'package', PKG).match(/versionCode=(\d+)/) ?? [])[1] ?? 0);
const resumed = () => /kr\.chilpari\.board\/\.MainActivity/.test(adb.sh('dumpsys', 'activity', 'activities').stdout.split('\n').filter((l) => /mResumedActivity|topResumedActivity/.test(l)).join(' '));
let code = 0;
try {
  adb.run(['uninstall', PKG]); // 다른 서명의 판이 남아 있으면 덮어 설치가 안 된다
  adb.run(['reverse', `tcp:${o.port}`, `tcp:${o.port}`]);
  await ctx.setup({});
  check('옛 판이 설치되고 가짜 보드 서버에 연결됐다', versionCode() > 0 && versionCode() < info.versionCode, `versionCode=${versionCode()}`);
  adb.sh('appops', 'set', PKG, 'REQUEST_INSTALL_PACKAGES', 'allow');
  // 권한 세 가지가 모두 있어야 연결 설정 단추가 권한 화면이 아니라 연결 설정 화면을 연다(배터리 최적화 제외는 에뮬레이터에서만 이렇게 준다)
  adb.sh('dumpsys', 'deviceidle', 'whitelist', `+${PKG}`);

  // 1. 앱을 다시 켜면 하루 한 번 조용한 확인이 가짜 최신판을 보고 바닥 줄에 `새 버전`을 붙인다
  adb.sh('am', 'force-stop', PKG);
  adb.run(['logcat', '-c']);
  adb.sh('am', 'start', '-n', `${PKG}/.MainActivity`);
  const GEAR = `(() => { const g = document.getElementById('gear'); return JSON.stringify(g ? { cls: g.className, text: g.innerText } : null); })()`;
  const gearState = async () => { try { return await ctx.probe(GEAR); } catch (e) { return null; } };
  const badge = await until(async () => { const g = await gearState(); return g && g.cls === 'has-update' ? g : null; }, 60000, 1500);
  check('조용한 확인 뒤 바닥 줄 연결 설정 단추에 `새 버전` 표시', !!badge, badge ? JSON.stringify(badge) : JSON.stringify(await gearState()));
  check('조용한 확인이 가짜 최신판 정보를 받았다(GET만)', served.includes('/chilpari-board.json'));
  const standbyNodes = ui.dump();
  check('대기 중에 창·대화상자를 띄우지 않았다(설정 화면이 저절로 열리지 않음)', standbyNodes.length > 0 && !findText(standbyNodes, '새 버전 설치'));

  // 2. 연결 설정 단추(화면 안 단추를 누른 것과 같다) → 앱 업데이트 카드가 맨 위
  try { await ctx.probe(`(() => { document.getElementById('gear').click(); return 'null'; })()`); } catch (e) { /* 아래 확인이 잡는다 */ }
  const settings = await ui.waitFor((n) => !!findText(n, '새 버전 설치'), 20000);
  check('연결 설정 화면에 [새 버전 설치]', !!settings);
  const top = settings && findText(settings, '앱 업데이트');
  const code1 = settings && findText(settings, '연결 코드');
  check('앱 업데이트 카드가 연결 카드보다 위', !!top && (!code1 || top.bounds[1] < code1.bounds[1]), top ? `y=${top.bounds[1]}${code1 ? ` < ${code1.bounds[1]}` : ''}` : '');
  check('새 버전 이름이 보인다', !!settings && !!findText(settings, `새 버전 ${info.versionName} 있음`));

  // 3. 설치: 받기 → 시스템 설치 화면 → [업데이트]/[설치]
  if (settings) ui.tap(findText(settings, '새 버전 설치'));
  const LABELS = ['Update', 'UPDATE', 'Install', 'INSTALL', '업데이트', '설치'];
  const dialog = await ui.waitFor((n) => n.some((x) => LABELS.includes(x.text)), 60000);
  check('시스템 설치 화면이 떴다', !!dialog);
  // 설치 화면의 단추는 뜬 직후 잠깐 눌리지 않는다(가로채기 방지). 조금 기다렸다 누르고, 그대로면 다시 덤프해 한 번 더 누른다.
  let upgraded = null;
  let nodes = dialog;
  for (let i = 0; nodes && i < 6 && !upgraded; i++) {
    await sleep(1500);
    // Google Play 이미지의 에뮬레이터는 설치 화면 뒤에 Play 프로텍트 검사 창이 끼어든다(칠판에서 뜨는 것은 docs/android-release.md):
    // [More details]를 펴고 글 끝의 'Install without scanning' 링크(글 상자의 마지막 줄 가운데)를 누른다.
    const protect = nodes.find((x) => /Install without scanning|검사하지 않고 설치/.test(x.text));
    if (protect) {
      const [l, , r, b] = protect.bounds;
      adb.sh('input', 'tap', String(Math.round((l + r) / 2)), String(b - 30)); // 링크는 글 상자 마지막 줄 가운데
      upgraded = await until(() => versionCode() === info.versionCode, 10000, 1000);
      if (!upgraded) nodes = ui.dump();
      continue;
    }
    const btn = nodes.find((x) => LABELS.includes(x.text)) ?? nodes.find((x) => x.text === 'More details' || x.text === '세부정보 더보기');
    if (process.env.CHILPARI_E2E_DEBUG) console.log('  설치 화면 글자:', nodes.map((x) => x.text).filter(Boolean).join(' / '), '| 누름:', btn ? `${btn.text} ${btn.bounds}` : '-');
    if (btn) ui.tap(btn);
    upgraded = await until(() => versionCode() === info.versionCode, 10000, 1000);
    if (!upgraded) nodes = ui.dump();
  }
  check('새 판으로 바뀌었다', !!upgraded, `versionCode=${versionCode()}`);
  check('APK를 받았다', served.includes('/chilpari-board.apk'));

  // 4. 칠판 화면이 다시 켜지고 확인 문구가 뜬다
  const relaunched = await until(() => resumed(), 30000, 1000);
  check('업데이트 뒤 칠판 화면(MainActivity)이 다시 앞에 왔다', !!relaunched);
  const notice = await ui.waitFor((n) => !!findText(n, `새 버전으로 업데이트했습니다 (${info.versionName})`), 15000);
  check(`확인 문구 '새 버전으로 업데이트했습니다 (${info.versionName})'`, !!notice);
  const log = adb.run(['logcat', '-d', '-s', 'ChilpariUpdate:I']).stdout;
  check('수신기: 이 앱이 설치했고 다시 띄웠다', /package replaced self=true configured=true announce=true relaunch=true/.test(log), log.split('\n').filter((l) => /ChilpariUpdate/.test(l)).slice(-3).join(' | '));
  const gone = await until(() => { const n = ui.dump(); return n.length && !findText(n, `새 버전으로 업데이트했습니다 (${info.versionName})`) ? n : null; }, 15000, 1000);
  check('문구는 몇 초 뒤 사라진다', !!gone);
  const after = await until(async () => { const g = await gearState(); return g ? g : null; }, 30000, 1500);
  check('업데이트 뒤에는 `새 버전` 표시가 없다', !!after && after.cls === '', after ? JSON.stringify(after) : '');

  // 5. 다시 켜도 문구는 한 번만
  adb.sh('am', 'force-stop', PKG);
  adb.sh('am', 'start', '-n', `${PKG}/.MainActivity`);
  await sleep(6000);
  const again = ui.dump();
  check('다시 켜면 문구가 다시 뜨지 않는다', again.length > 0 && !findText(again, `새 버전으로 업데이트했습니다 (${info.versionName})`));
} catch (e) {
  check(`실행 오류: ${e.message}`, false);
} finally {
  adb.run(['reverse', '--remove', `tcp:${o.port}`]);
  adb.sh('dumpsys', 'deviceidle', 'whitelist', `-${PKG}`);
  ui.cleanup();
  await ctx.cleanup();
  adb.run(['uninstall', PKG]); // 새 판(판 번호를 올린 시험 APK)이 남으면 다른 시나리오의 보통 APK가 덮어 설치되지 않는다
  release.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n결과: ${results.length - failed}/${results.length} 통과`);
code = failed ? 1 : 0;
exit(code);
