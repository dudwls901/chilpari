import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { buildBundle, buildClientBundle, buildDirectoryBundle, convertModule, moduleVar, readCoreFiles, OUT_FILE, CLIENT_OUT_FILE, CLIENT_MODULES, DIRECTORY_CORE_DIR, DIRECTORY_OUT_FILE } from './sync-core.mjs';

// ---- 변환 규칙 ----

test('moduleVar: 파일 이름을 밑줄로 끝나는 상수 이름으로', () => {
  assert.equal(moduleVar('state'), 'state_');
  assert.equal(moduleVar('roster-parse'), 'rosterParse_');
});

test('moduleVar: 허용하지 않는 파일 이름', () => {
  for (const bad of ['State', 'roster_parse', '1abc', 'a b', '']) {
    assert.throws(() => moduleVar(bad), /파일 이름/, bad);
  }
});

test('convertModule: export를 떼고 즉시 실행 함수로 감싼다', () => {
  const { code } = convertModule('demo', "export const A = 1;\nexport function f() { return A; }\nfunction hidden() {}\n");
  assert.match(code, /^const demo_ = \(\(\) => \{/);
  assert.match(code, /return \{ A, f \};/);
  assert.doesNotMatch(code, /^export /m);
  assert.match(code, /^function hidden\(\)/m, '내보내지 않은 함수는 안쪽에 그대로 남는다');
});

test('convertModule: export async function도 내보낸다 (파일 올리기의 비동기 읽기)', () => {
  const { code } = convertModule('demo', 'export async function load() { return 1; }\n');
  assert.match(code, /^async function load\(\)/m);
  assert.match(code, /return \{ load \};/);
  assert.doesNotMatch(code, /^export /m);
});

test('convertModule: 다른 core 파일의 import를 구조 분해로 바꾼다', () => {
  const { code, deps } = convertModule('b', "import { x, y } from './a.js';\nexport const z = x + y;\n");
  assert.deepEqual(deps, ['a']);
  assert.match(code, /const \{ x, y \} = a_;/);
});

// [이름, 입력, 오류 메시지에 들어 있어야 할 말]
const BAD_SOURCES = [
  ['export default', 'export default 1;\n', 'export'],
  ['export { }', 'const a = 1;\nexport { a };\n', 'export'],
  ['export let', 'export let a = 1;\n', 'export let'],
  ['import 기본 형식이 아님', "import a from './a.js';\n", 'import'],
  ['외부 모듈 import', "import { x } from 'node:fs';\n", 'import'],
];
for (const [name, source, expected] of BAD_SOURCES) {
  test(`convertModule: 지원하지 않는 문법을 막는다 (${name})`, () => {
    assert.throws(() => convertModule('demo', source), (e) => e.message.includes(expected));
  });
}

test('buildBundle: 의존하는 파일이 앞에 온다', () => {
  const out = buildBundle([
    { base: 'a', source: "import { b1 } from './z.js';\nexport const a1 = b1;\n" },
    { base: 'z', source: 'export const b1 = 1;\n' },
  ]);
  assert.ok(out.indexOf('const z_ =') < out.indexOf('const a_ ='));
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(out + '\nthis.result = a_.a1;', sandbox);
  assert.equal(sandbox.result, 1);
});

test('buildBundle: 순환 import를 막는다', () => {
  assert.throws(
    () => buildBundle([
      { base: 'a', source: "import { y } from './b.js';\nexport const x = y;\n" },
      { base: 'b', source: "import { x } from './a.js';\nexport const y = x;\n" },
    ]),
    /서로를 불러옵니다/,
  );
});

test('buildBundle: 없는 파일 import를 막는다', () => {
  assert.throws(() => buildBundle([{ base: 'a', source: "import { x } from './nope.js';\nexport const y = x;\n" }]), /없는 파일/);
});

// ---- 실제 core/와 생성 파일 ----

const bundle = buildBundle(readCoreFiles());

test('server/core_generated.js가 core/와 같다 (다르면 npm run sync:core)', () => {
  assert.equal(readFileSync(OUT_FILE, 'utf8'), bundle);
});

test('번들은 Apps Script 전역에 함수를 남기지 않는다 (화면에서 부를 수 있는 함수는 9개뿐)', () => {
  // 전역 함수 선언은 전역 객체의 속성이 되고, const는 되지 않는다. 그 차이로 확인한다.
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(bundle, sandbox);
  assert.deepEqual(Object.keys(sandbox), [], '전역에 생긴 이름이 없어야 한다');
});

test('번들은 파일마다 밑줄로 끝나는 객체 상수 하나만 전역에 둔다', () => {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(bundle, sandbox);
  for (const { base } of readCoreFiles()) {
    const name = moduleVar(base);
    assert.equal(vm.runInContext(`typeof ${name}`, sandbox), 'object', name);
  }
  // 이전 파일들의 내부 이름이 전역에 새지 않는다
  for (const leaked of ['toMs', 'clean', 'toInt', 'length', 'CONFIG', 'STATUS']) {
    assert.equal(vm.runInContext(`typeof ${leaked}`, sandbox), 'undefined', leaked);
  }
});

test('번들이 실제로 동작한다 (Apps Script에서 쓸 형태 그대로)', () => {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(bundle, sandbox);
  const run = (code) => vm.runInContext(code, sandbox);
  assert.deepEqual(JSON.parse(run('JSON.stringify(config_.validateConfig(config_.CONFIG))')), []);
  const status = run(`state_.applyReport(
    { status: 'ACCEPTED', expiresAt: '2026-12-10T09:10:00.000Z', receivedAt: '', displayedAt: '', displayState: '' },
    'RECEIVED', '2026-12-10T09:05:00.000Z').call.status`);
  assert.equal(status, 'BOARD_RECEIVED');
  const err = run(`call_.validateCallRequest({}, { hasClass: () => true, findStudent: () => null }, config_.CONFIG).error`);
  assert.equal(err, 'bad_sender');
});

// ---- 화면용 묶음 (server/core_client.html) ----

test('buildClientBundle: 요청한 파일과 그 의존 파일만 <script> 안에 넣는다', () => {
  const files = [
    { base: 'a', source: 'export const A = 1;\n' },
    { base: 'b', source: "import { A } from './a.js';\nexport const B = A + 1;\n" },
    { base: 'c', source: 'export const C = 3;\n' },
  ];
  const html = buildClientBundle(files, ['b']);
  assert.match(html, /^<script>\n/);
  assert.match(html, /<\/script>\n$/);
  assert.match(html, /const a_ = /);
  assert.match(html, /const b_ = /);
  assert.doesNotMatch(html, /const c_ = /, '요청하지 않은 파일은 넣지 않는다');
});

test('buildClientBundle: 없는 파일, HTML을 깨뜨리는 글자는 오류', () => {
  assert.throws(() => buildClientBundle([], ['nope']), /없습니다/);
  assert.throws(() => buildClientBundle([{ base: 'x', source: "export const X = '</script>';\n" }], ['x']), /<\/script/);
  assert.throws(() => buildClientBundle([{ base: 'x', source: "export const X = '<?';\n" }], ['x']), /<\?/);
});

test('server/core_client.html이 core/와 같다 (다르면 npm run sync:core)', () => {
  assert.equal(readFileSync(CLIENT_OUT_FILE, 'utf8'), buildClientBundle(readCoreFiles()));
});

test('화면용 묶음은 브라우저에서 읽히고 board-ui의 함수를 `boardUi_`로 쓸 수 있다', () => {
  const js = buildClientBundle(readCoreFiles()).replace(/^<script>\n/, '').replace(/<\/script>\n$/, '');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(js + '\n;globalThis.out = boardUi_.className(1, 2);', sandbox);
  assert.equal(sandbox.out, '1학년 2반');
  assert.deepEqual(CLIENT_MODULES, ['board-ui', 'board-queue', 'tts-text', 'neis', 'diag', 'config', 'teacher-ui', 'teacher-view', 'teacher-detail', 'roster-file', 'notice', 'board-theme', 'board-view', 'bell', 'teacher-key', 'pairing', 'version', 'qr', 'board-pairing', 'class-link', 'seat-layout', 'schedule', 'shortcut', 'handover-bundle', 'backup-crypto', 'handover-move', 'board-pages', 'day-bar', 'year-events', 'bubble-physics', 'exam-timetable', 'multi-login', 'exam-attendance', 'exam-screen']);
});

test('화면용 묶음에는 서버 전용 파일(호출 기록, 시트 쓰기 도우미 등)이 없다', () => {
  const html = readFileSync(CLIENT_OUT_FILE, 'utf8');
  for (const server of ['callRecord_', 'pseudonym_', 'rosterIndex_', 'classList_', 'schema_', 'permission_', 'poll_', 'report_']) {
    assert.ok(!html.includes(`const ${server} =`), server);
  }
});

// ---- 운영자 공개 학교 목록 서비스 묶음 (directory/) ----

test('convertModule: directory/core에서 core/를 부르는 import도 바꾼다', () => {
  const { code, deps } = convertModule('dir', "import { x } from '../../core/token.js';\nexport const y = x;\n");
  assert.deepEqual(deps, ['token']);
  assert.match(code, /const \{ x \} = token_;/);
});

test('buildDirectoryBundle: directory/core 파일과 그 파일이 부르는 core/ 파일만 넣는다', () => {
  const dirFiles = [{ base: 'svc', source: "import { a } from '../../core/one.js';\nexport const s = a;\n" }];
  const coreFiles = [
    { base: 'one', source: "import { b } from './two.js';\nexport const a = b;\n" },
    { base: 'two', source: 'export const b = 2;\n' },
    { base: 'three', source: 'export const c = 3;\n' },
  ];
  const js = buildDirectoryBundle(dirFiles, coreFiles);
  assert.match(js, /const one_ =/);
  assert.match(js, /const two_ =/);
  assert.doesNotMatch(js, /const three_ =/);
  assert.equal(vm.runInNewContext(js + '\nsvc_.s'), 2);
  assert.throws(() => buildDirectoryBundle([{ base: 'one', source: '' }], coreFiles), /이름이 겹칩니다/);
  assert.throws(() => buildDirectoryBundle([{ base: 'x', source: "import { z } from '../../core/nope.js';\n" }], coreFiles), /없는 파일/);
});

test('directory/core_generated.js가 directory/core·core/와 같다 (다르면 npm run sync:core)', () => {
  assert.equal(readFileSync(DIRECTORY_OUT_FILE, 'utf8'), buildDirectoryBundle(readCoreFiles(DIRECTORY_CORE_DIR), readCoreFiles()));
});

test('목록 서비스 묶음에는 학생·호출을 다루는 파일이 없다', () => {
  const js = readFileSync(DIRECTORY_OUT_FILE, 'utf8');
  for (const name of ['callRecord_', 'rosterParse_', 'poll_', 'report_', 'schema_']) assert.doesNotMatch(js, new RegExp(`^const ${name} =`, 'm'), name);
  assert.match(js, /^const directory_ =/m);
});

test('껍데기 묶음(screen_loader): screen-update.js만 넣고, 다른 core를 불러오거나 화면용 묶음에 들어가면 막는다', async () => {
  const { buildLoaderBundle, readCoreFiles } = await import('./sync-core.mjs');
  const files = readCoreFiles();
  const out = buildLoaderBundle(files);
  assert.ok(out.startsWith('<script>\n') && out.endsWith('</script>\n'));
  assert.equal((out.match(/^const [a-zA-Z]+_ = \(\(\) => \{$/gm) || []).length, 1, '전역 이름은 screenUpdate_ 하나');
  assert.ok(out.includes('const screenUpdate_ = (() => {'));
  const withImport = files.map((f) => (f.base === 'screen-update' ? { ...f, source: "import { CONFIG } from './config.js';\n" + f.source } : f));
  assert.throws(() => buildLoaderBundle(withImport), /불러오지 않습니다/);
  assert.throws(() => buildLoaderBundle(files, ['board-ui', 'screen-update']), /화면용 묶음/);
});
