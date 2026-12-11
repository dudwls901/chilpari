// core/의 순수 로직을 Apps Script가 읽을 수 있는 한 파일(server/core_generated.js)로 만든다.
// 사용:
//   node tools/sync-core.mjs          server/core_generated.js를 다시 만든다
//   node tools/sync-core.mjs --check  파일이 core/와 같은지만 검사한다 (CI에서 실행, 다르면 실패)
//
// 왜 그냥 복사하지 않나:
// - Apps Script에는 ES 모듈(import/export)이 없다.
// - Apps Script는 전역 함수를 화면(google.script.run)에서 부를 수 있게 한다. core의 함수를 전역에 두면
//   내부 함수까지 공개되어 "화면에서 부를 수 있는 서버 함수는 6개" 결정이 깨진다.
//   그래서 파일마다 즉시 실행 함수로 감싸 `파일이름_` 상수 하나만 전역에 둔다(상수는 화면에서 부를 수 없다).
//   예: core/state.js → `state_.applyReport(...)`, core/call.js → `call_.validateCallRequest(...)`
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CORE_DIR = join(ROOT, 'core');
export const OUT_FILE = join(ROOT, 'server', 'core_generated.js');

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
    } else if ((m = line.match(/^export (const|let|function|class) ([A-Za-z_$][\w$]*)/))) {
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

export function readCoreFiles(dir = CORE_DIR) {
  return readdirSync(dir)
    .filter((n) => n.endsWith('.js') && !n.endsWith('.test.js'))
    .sort()
    .map((n) => ({ base: n.replace(/\.js$/, ''), source: readFileSync(join(dir, n), 'utf8') }));
}

function main() {
  const bundle = buildBundle(readCoreFiles());
  if (process.argv.includes('--check')) {
    const current = existsSync(OUT_FILE) ? readFileSync(OUT_FILE, 'utf8') : null;
    if (current === bundle) {
      console.log('core 복사본 일치');
      return;
    }
    console.error('server/core_generated.js가 core/와 다릅니다. `npm run sync:core`로 다시 만들어 커밋하세요.');
    process.exit(1);
  }
  writeFileSync(OUT_FILE, bundle);
  console.log(`생성: server/core_generated.js (${bundle.split('\n').length}줄)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
