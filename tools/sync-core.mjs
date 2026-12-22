// core/의 순수 로직을 Apps Script가 읽을 수 있는 한 파일(server/core_generated.js)로 만든다.
// 사용:
//   node tools/sync-core.mjs          server/core_generated.js를 다시 만든다
//   node tools/sync-core.mjs --check  파일이 core/와 같은지만 검사한다 (CI에서 실행, 다르면 실패)
//
// 왜 그냥 복사하지 않나:
// - Apps Script에는 ES 모듈(import/export)이 없다.
// - Apps Script는 전역 함수를 화면(google.script.run)에서 부를 수 있게 한다. core의 함수를 전역에 두면
//   내부 함수까지 공개되어 "화면에서 부를 수 있는 서버 함수는 9개" 결정이 깨진다.
//   그래서 파일마다 즉시 실행 함수로 감싸 `파일이름_` 상수 하나만 전역에 둔다(상수는 화면에서 부를 수 없다).
//   예: core/state.js → `state_.applyReport(...)`, core/call.js → `call_.validateCallRequest(...)`
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CORE_DIR = join(ROOT, 'core');
export const OUT_FILE = join(ROOT, 'server', 'core_generated.js');
export const CLIENT_OUT_FILE = join(ROOT, 'server', 'core_client.html');
// 브라우저(웹 보드·교사용 웹 화면·명단 등록 창)에서도 쓰는 core 파일. 이 파일들(과 이들이 불러오는 파일)만 화면용 묶음에 들어간다.
export const CLIENT_MODULES = ['board-ui', 'board-queue', 'tts-text', 'neis', 'diag', 'config', 'teacher-ui', 'teacher-view', 'teacher-detail', 'roster-file', 'notice', 'board-theme', 'board-view', 'bell', 'teacher-key', 'pairing'];

const HEADER = `// 자동 생성 파일입니다. 직접 고치지 마세요.
// 원본은 core/ 이고, \`npm run sync:core\`로 다시 만듭니다. (tools/sync-core.mjs)
// 파일마다 \`이름_\` 상수 하나만 전역에 둡니다. 함수가 아니라서 화면에서 부를 수 없습니다.
`;

// 'roster-parse' → 'rosterParse_'
export function moduleVar(base) {
  if (!/^[a-z][a-z0-9-]*$/.test(base)) throw new Error(`core/${base}.js: 파일 이름은 소문자·숫자·하이픈만 쓸 수 있습니다`);
  return base.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase()) + '_';
}

// 한 파일을 변환한다. { base, deps, code }
export function convertModule(base, source) {
  const exported = [];
  const deps = [];
  const out = [];
  for (const line of source.split('\n')) {
    let m;
    if ((m = line.match(/^import \{([^}]*)\} from '\.\/([a-z0-9-]+)\.js';?\s*$/))) {
      deps.push(m[2]);
      out.push(`const {${m[1]}} = ${moduleVar(m[2])};`);
    } else if (/^import\b/.test(line)) {
      throw new Error(`core/${base}.js: 지원하지 않는 import입니다 (형식: import { a, b } from './이름.js';): ${line}`);
    } else if ((m = line.match(/^export (?:async )?(const|let|function|class) ([A-Za-z_$][\w$]*)/))) {
      if (m[1] === 'let') throw new Error(`core/${base}.js: export let은 쓰지 않습니다 (${m[2]})`);
      exported.push(m[2]);
      out.push(line.replace(/^export /, ''));
    } else if (/^export\b/.test(line)) {
      throw new Error(`core/${base}.js: 지원하지 않는 export입니다 (export const/function/class만 가능): ${line}`);
    } else {
      out.push(line);
    }
  }
  const v = moduleVar(base);
  const body = out.join('\n').replace(/\s+$/, '');
  const code = `const ${v} = (() => {\n${body}\n\nreturn { ${exported.join(', ')} };\n})();\n`;
  return { base, deps, code };
}

// files: [{ base, source }] → 의존하는 파일이 앞에 오도록 정렬해 한 문자열로
export function buildBundle(files) {
  const mods = files.map((f) => convertModule(f.base, f.source));
  const byName = new Map(mods.map((m) => [m.base, m]));
  const ordered = [];
  const state = new Map(); // 1: 방문 중, 2: 끝
  const visit = (m, path) => {
    if (state.get(m.base) === 2) return;
    if (state.get(m.base) === 1) throw new Error(`core 파일끼리 서로를 불러옵니다: ${[...path, m.base].join(' → ')}`);
    state.set(m.base, 1);
    for (const d of m.deps) {
      const dep = byName.get(d);
      if (!dep) throw new Error(`core/${m.base}.js가 없는 파일 core/${d}.js를 불러옵니다`);
      visit(dep, [...path, m.base]);
    }
    state.set(m.base, 2);
    ordered.push(m);
  };
  [...mods].sort((a, b) => a.base.localeCompare(b.base)).forEach((m) => visit(m, []));
  return HEADER + '\n' + ordered.map((m) => m.code).join('\n');
}

// 화면용 묶음: 서버 묶음과 같은 방식으로 만들되 CLIENT_MODULES와 그 의존 파일만, <script> 안에 넣는다.
// HTML 안에 들어가므로 '</script'나 '<?'가 있으면 안 된다.
export function buildClientBundle(files, modules = CLIENT_MODULES) {
  const byBase = new Map(files.map((f) => [f.base, f]));
  const need = new Set();
  const add = (base) => {
    if (need.has(base)) return;
    const f = byBase.get(base);
    if (!f) throw new Error(`화면용 묶음에 넣을 core/${base}.js가 없습니다`);
    need.add(base);
    for (const m of f.source.matchAll(/^import \{[^}]*\} from '\.\/([a-z0-9-]+)\.js';?\s*$/gm)) add(m[1]);
  };
  modules.forEach(add);
  const js = buildBundle(files.filter((f) => need.has(f.base)));
  if (/<\/script|<\?/i.test(js)) throw new Error("화면용 묶음에 '</script' 또는 '<?'가 들어 있습니다 (HTML을 깨뜨립니다)");
  return `<script>\n${js}</script>\n`;
}

export function readCoreFiles(dir = CORE_DIR) {
  return readdirSync(dir)
    .filter((n) => n.endsWith('.js') && !n.endsWith('.test.js'))
    .sort()
    .map((n) => ({ base: n.replace(/\.js$/, ''), source: readFileSync(join(dir, n), 'utf8') }));
}

function main() {
  const files = readCoreFiles();
  const outputs = [
    [OUT_FILE, buildBundle(files), 'server/core_generated.js'],
    [CLIENT_OUT_FILE, buildClientBundle(files), 'server/core_client.html'],
  ];
  if (process.argv.includes('--check')) {
    const stale = outputs.filter(([file, text]) => (existsSync(file) ? readFileSync(file, 'utf8') : null) !== text);
    if (stale.length === 0) {
      console.log('core 복사본 일치');
      return;
    }
    console.error(`${stale.map((s) => s[2]).join(', ')}가 core/와 다릅니다. \`npm run sync:core\`로 다시 만들어 커밋하세요.`);
    process.exit(1);
  }
  for (const [file, text, label] of outputs) {
    writeFileSync(file, text);
    console.log(`생성: ${label} (${text.split('\n').length}줄)`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
