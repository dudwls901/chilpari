// 앱의 오프라인 시험 화면(android/app/src/main/assets/offline-exam.html)을 만든다 (시험 화면 2판, docs/design-board-pages.md 7-5).
// 학교가 시험 중 인터넷·Wi-Fi를 끄면 칠판 앱이 학교 서버 화면을 열지 못한다. 그때 앱은 마지막으로 받은 시험 화면 스냅숏을
// 이 페이지에 끼워 띄운다(네트워크 없음, 다리 없음). 모양은 칠판 화면과 같아야 하므로 손으로 쓰지 않고 칠판 화면에서 뽑는다:
// - 스타일: server/BoardPage.html의 `/* @offline-css */` ~ `/* @offline-css-end */` 사이들
// - 화면 틀: `<!-- @exam-html` ~ `<!-- @exam-html-end -->` 사이
// - 그리기 글: `// @exam-js` ~ `// @exam-js-end` 사이 (mountNode, paintExam, tickExam)
// - core: exam-screen과 그 의존 파일, board-theme (tools/sync-core.mjs의 묶음 방식)
// 스냅숏은 앱이 `/*@SNAPSHOT@*/null` 자리를 JS 문자열 글자로 바꿔 넣는다(host/OfflineExamPage.kt). 외부 주소·자원은 없다(CSP default-src 'none').
//
// 사용: node tools/build-offline-exam.mjs          파일을 다시 만든다
//       node tools/build-offline-exam.mjs --check  파일이 지금 칠판 화면·core와 같은지 검사한다 (npm test가 부른다)
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildClientBundle } from './sync-core.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const OUT_FILE = join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'offline-exam.html');
export const SNAPSHOT_MARK = '/*@SNAPSHOT@*/null';
const MODULES = ['exam-screen', 'board-theme'];

function between(text, start, end) {
  const out = [];
  let i = 0;
  for (;;) {
    const a = text.indexOf(start, i);
    if (a < 0) break;
    const b = text.indexOf(end, a + start.length);
    if (b < 0) throw new Error(`${start} 다음에 ${end}가 없습니다`);
    out.push(text.slice(a + start.length, b));
    i = b + end.length;
  }
  if (out.length === 0) throw new Error(`${start} 표시를 찾지 못했습니다 (server/BoardPage.html)`);
  return out;
}

export function buildOfflineExam(boardHtml, coreFiles) {
  const css = between(boardHtml, '/* @offline-css */', '/* @offline-css-end */').join('\n');
  const html = between(boardHtml, '<!-- @exam-html', '<!-- @exam-html-end -->')[0].replace(/^[^>]*-->/, '');
  const js = between(boardHtml, '// @exam-js', '// @exam-js-end')[0].replace(/^[^\n]*\n/, '');
  const core = buildClientBundle(coreFiles, MODULES);
  return `<!DOCTYPE html>
<html lang="ko" data-lay="a" data-mode="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>칠팔이 시험 화면 (오프라인)</title>
<!-- 자동 생성 파일입니다. 직접 고치지 마세요. 원본은 server/BoardPage.html과 core/이고 node tools/build-offline-exam.mjs로 다시 만듭니다. -->
<style>
${css}
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; overflow: hidden; }
  body { background: var(--base); color: var(--ink); font-family: var(--font); -webkit-font-smoothing: antialiased; }
  [hidden] { display: none !important; }
  h2 { margin: 0; }
  #standby { position: fixed; top: 0; right: 0; bottom: 0; left: 0; overflow: hidden; }
  .canvas { position: absolute; left: 0; top: 0; width: 1920px; height: 1080px; transform-origin: 0 0; overflow: hidden; }
  .pcanvas { background: radial-gradient(1100px 800px at 6% -6%, rgba(var(--acc-rgb),.30) 0, transparent 62%), radial-gradient(1000px 760px at 100% 104%, var(--glow2) 0, transparent 62%), var(--base); }
  html[data-mode="light"] .pcanvas { background: radial-gradient(1100px 800px at 6% -6%, rgba(var(--acc-rgb),.08) 0, transparent 62%), radial-gradient(1000px 760px at 100% 104%, var(--glow2) 0, transparent 62%), var(--base); }
  #none { position: fixed; top: 0; right: 0; bottom: 0; left: 0; display: flex; align-items: center; justify-content: center; padding: 40px; text-align: center; font-size: 30px; font-weight: 700; color: var(--ink2); }
</style>
</head>
<body>
<main id="standby">
  <div id="exam-canvas" class="canvas pcanvas">${html}</div>
</main>
<main id="none" hidden>오늘 시험 화면 자료가 없습니다. 네트워크가 돌아오면 칠판 화면이 다시 열립니다.</main>
${core}<script>
(function () {
  // 앱(host/OfflineExamPage.kt)이 아래 표시를 스냅숏 JSON의 JS 문자열 글자로 바꾼다. 없으면 null
  var SNAPSHOT = ${SNAPSHOT_MARK};
  var examSavedAt = 0;
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function clearEl(e) { e.textContent = ''; }
${js}
  function fit() {
    var w = window.innerWidth, h = window.innerHeight;
    if (!(w > 0) || !(h > 0)) return;
    var s = Math.min(w / 1920, h / 1080);
    var c = $('exam-canvas');
    c.style.transform = 'translate(' + Math.round((w - 1920 * s) / 2) + 'px,' + Math.round((h - 1080 * s) / 2) + 'px) scale(' + s + ')';
  }
  var lastKey = '';
  function render() {
    var now = new Date();
    var ymd = examScreen_.localYmd(now);
    var snap = examScreen_.parseSnapshot(SNAPSHOT, null, null, ymd);
    var m = snap ? examScreen_.examScreen(snap.exam, snap.att, snap.grade, snap['class'], ymd, examScreen_.localMinutes(now)) : null;
    $('standby').hidden = !m;
    $('none').hidden = !!m;
    if (!m) return;
    examSavedAt = snap.savedAt;
    var eff = boardTheme_.effectiveTheme(snap.theme, null, now.getHours());
    document.documentElement.setAttribute('data-lay', eff.lay);
    document.documentElement.setAttribute('data-mode', eff.mode);
    paintExam(m);
    tickExam(now, true);
  }
  function tick() {
    var now = new Date();
    var key = examScreen_.clockText(now);
    if (key !== lastKey) { lastKey = key; render(); } else if (!$('standby').hidden) tickExam(now, true);
  }
  window.addEventListener('resize', fit);
  fit();
  render();
  setInterval(tick, 1000);
})();
</script>
</body>
</html>
`;
}

function coreFiles() {
  const dir = join(ROOT, 'core');
  return readdirSync(dir).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js')).map((f) => ({ base: f.slice(0, -3), source: readFileSync(join(dir, f), 'utf8') }));
}

export function buildFromRepo() {
  return buildOfflineExam(readFileSync(join(ROOT, 'server', 'BoardPage.html'), 'utf8'), coreFiles());
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = buildFromRepo();
  if (process.argv.includes('--check')) {
    let now = '';
    try { now = readFileSync(OUT_FILE, 'utf8'); } catch (e) { now = ''; }
    if (now !== out) { console.error('offline-exam.html이 칠판 화면·core와 다릅니다. node tools/build-offline-exam.mjs로 다시 만드세요.'); process.exit(1); }
    console.log('offline-exam.html: 최신');
  } else {
    mkdirSync(dirname(OUT_FILE), { recursive: true });
    writeFileSync(OUT_FILE, out);
    console.log('생성: ' + OUT_FILE);
  }
}
