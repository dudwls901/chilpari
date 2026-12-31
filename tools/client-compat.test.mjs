// 칠판 화면 코드가 오래된 WebView(Chromium 74)에서도 도는지 (2026-12-31 현장 결함: Android 11 칠판의 남색 빈 화면).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanBoardFiles, scanJs, scanCss, tokenize, extractParts, CLIENT_FLOOR_CHROMIUM, BOARD_FILES } from './client-compat.mjs';

const features = (list) => list.map((f) => f.feature);

test('칠판이 실행하는 파일(BoardPage·core_client·screen_loader)에 Chromium 74에서 안 되는 것이 없다', () => {
  assert.equal(CLIENT_FLOOR_CHROMIUM, 74);
  assert.deepEqual(BOARD_FILES, ['server/BoardPage.html', 'server/core_client.html', 'server/screen_loader.html', 'android/app/src/main/assets/offline-exam.html']);
  const found = scanBoardFiles();
  assert.deepEqual(found.map((f) => `${f.file}:${f.line} ${f.feature} (Chromium ${f.chromium}+)`), []);
});

test('JS 표: 찾아야 하는 것', () => {
  const cases = [
    ['const a = b?.c;', '옵셔널 체이닝 ?.'],
    ['f(a?.[0]);', '옵셔널 체이닝 ?.'],
    ['const a = b ?? c;', '널 병합 ??'],
    ['a ??= 1;', '논리 할당 ??= ||= &&='],
    ['a ||= 1;', '논리 할당 ??= ||= &&='],
    ['const n = 1_000;', '숫자 구분자 1_000'],
    ['class A { #x = 1; }', '비공개 클래스 멤버 #x'],
    ['s.replaceAll("a", "b");', 'String/Array replaceAll'],
    ['xs.at(-1);', 'Array/String at()'],
    ['Object.hasOwn(o, k);', 'Object.hasOwn'],
    ['structuredClone(o);', 'structuredClone'],
    ['Promise.allSettled([]);', 'Promise.allSettled'],
    ['xs.findLast((x) => x);', 'findLast / findLastIndex'],
    ['const r = /a/d;', '정규식 d·v 플래그'],
    ['const t = `${a ?? b}`;', '널 병합 ??'],
    ['const t = `x${`y${a?.b}`}z`;', '옵셔널 체이닝 ?.'],
  ];
  for (const [src, feature] of cases) assert.deepEqual(features(scanJs(src)), [feature], src);
});

test('JS 표: 문자열·주석·정규식·삼항·속성 이름은 찾지 않는다', () => {
  const clean = [
    "const s = 'a ?? b?.c';",
    'const s = "Object.hasOwn(x)";',
    '// a ?? b, x?.y\nconst a = 1;',
    '/* xs.at(-1) */ const a = 1;',
    'const re = /\\?\\?|a?.b/g;',
    'const t = `a ?? b ${1} ?.`;',
    'const v = ok ?.5 : 1;',
    'const v = ok ? a : b;',
    'if (l.at === "x") f(o.at);',
    'const x = a / b / c; const y = (a) / 2;',
    'return /x?.y/.test(s);',
    'Object.prototype.hasOwnProperty.call(o, k);',
    'const n = 1000; const h = 0x1F;',
  ];
  for (const src of clean) assert.deepEqual(scanJs(src), [], src);
});

test('토큰: 줄 번호를 센다(템플릿·주석 안의 줄바꿈 포함)', () => {
  const found = scanJs('const a = `\n\n`;\n/*\n*/\nconst b = c ?? d;');
  assert.deepEqual(found, [{ feature: '널 병합 ??', chromium: 80, line: 6 }]);
  assert.ok(tokenize('a\n?? b').some((t) => t.v === '??' && t.line === 2));
});

test('CSS 표', () => {
  assert.deepEqual(features(scanCss('#a { position: fixed; inset: 0; }')), ['inset 속성']);
  assert.deepEqual(scanCss('.g { box-shadow: 0 1px 2px red, inset 0 1px 0 white; }'), []);
  assert.deepEqual(features(scanCss('.f { width: min(640px, 100%); }')), ['CSS min() / max() / clamp()']);
  assert.deepEqual(features(scanCss('.a:is(.b) { color: red; }')), [':is() / :where()']);
  assert.deepEqual(features(scanCss('.a { height: 100dvh; }')), ['dvh / svh / lvh 단위']);
  assert.deepEqual(features(scanCss('.a { aspect-ratio: 16 / 9; }')), ['aspect-ratio']);
  assert.deepEqual(scanCss('/* inset: 0; :has(x) */ .a { color: red; }'), []);
  assert.deepEqual(scanCss('#g { display: grid; gap: 14px; }'), []);
  assert.deepEqual(features(scanCss('.row { display: flex; gap: 12px; }')), ['flex 상자의 gap']);
  assert.deepEqual(scanCss('.row { display: flex; gap: 12px; }', 74, { flexGapCovered: true }), []);
});

test('HTML에서 스크립트·스타일을 꺼내고 Apps Script 템플릿(<? ?>)은 지운다', () => {
  const html = '<style>\n.a { inset: 0; }\n</style>\n<script>\nvar x = \'<?= y ?? z ?>\';\n</script>\n<script type="text/x-chilpari-builtin" data-part="page">\nvar q = a ?? b;\n</script>';
  const parts = extractParts(html);
  assert.equal(parts.styles.length, 1);
  assert.equal(parts.scripts.length, 2);
  assert.deepEqual(scanJs(parts.scripts[0].text), []);
  assert.equal(parts.scripts[1].line + scanJs(parts.scripts[1].text)[0].line, 8);
});

test('칠판 화면은 flex gap 대체를 가지고, 덮인 상자를 펼치는 inset 대신 top/right/bottom/left를 쓴다', async () => {
  const { readFileSync } = await import('node:fs');
  const page = readFileSync(new URL('../server/BoardPage.html', import.meta.url), 'utf8');
  assert.match(page, /function startFlexGapFallback\(/);
  assert.match(page, /#standby, #call \{ position: fixed; top: 0; right: 0; bottom: 0; left: 0;/);
});
