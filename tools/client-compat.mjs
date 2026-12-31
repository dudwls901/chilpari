// 칠판 화면 코드가 오래된 WebView(Chromium)에서도 돌아가는지 정적으로 살피는 도구 (2026-12-31 현장 결함).
// 2학년 칠판(Android 11, 맞춤 런처)에서 앱 화면이 남색 빈 화면으로 멈췄다. 화면용 core(server/core_client.html)에
// `??`·`?.`(Chromium 80부터)가 들어 있어 그보다 오래된 WebView는 그 <script> 전체를 SyntaxError로 버리고,
// 이어서 보드 화면 JS도 `diag_ is not defined`로 멈춰 아무 구획도 보이지 않았다(Chromium 74로 재현, PR 본문).
//
// 이 도구가 하는 일
// - 칠판이 실제로 실행하는 글(server/BoardPage.html의 스타일·스크립트, server/core_client.html, server/screen_loader.html)에서
//   CLIENT_FLOOR_CHROMIUM보다 새 Chromium이 있어야 하는 문법·내장 함수·CSS를 찾는다.
// - 외부 패키지 없이 작은 토큰 나누기(문자열·템플릿·주석·정규식 글자를 건너뜀)로 본다. 완전한 파서는 아니다.
//   찾는 것은 표(JS_RULES·CSS_RULES)에 적힌 것뿐이고, 표에 없는 새 기능은 오래된 Chromium으로 직접 띄워 보는 것이 최종 확인이다.
//
// 사용: node tools/client-compat.mjs            찾은 것을 출력하고, 있으면 종료 코드 1
//       import { scanJs, scanCss, scanBoardFiles } 해서 시험에서 쓴다 (tools/client-compat.test.mjs)
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// 칠판 화면이 지원하는 가장 오래된 Chromium(WebView) 주 버전. Android 10 출시 WebView가 74다.
// Android 11 출시 WebView는 83이지만, 업데이트를 받지 못하는 맞춤 보드는 더 오래된 것을 넣기도 한다.
export const CLIENT_FLOOR_CHROMIUM = 74;

// JS: [이름, 필요한 Chromium, 찾기]. 찾기는 토큰 목록과 위치를 받아 맞으면 true.
// 토큰: { t: 'id'|'num'|'punc'|'str'|'tpl'|'re', v: 글자, line }
const memberCall = (name) => (toks, i) => toks[i].t === 'id' && toks[i].v === name && prev(toks, i, '.') && next(toks, i, '(');
const globalRef = (name) => (toks, i) => toks[i].t === 'id' && toks[i].v === name && !prev(toks, i, '.');
const staticCall = (obj, name) => (toks, i) => toks[i].t === 'id' && toks[i].v === name && prev(toks, i, '.') && toks[i - 2] && toks[i - 2].t === 'id' && toks[i - 2].v === obj;

export const JS_RULES = [
  ['옵셔널 체이닝 ?.', 80, (toks, i) => toks[i].t === 'punc' && toks[i].v === '?.'],
  ['널 병합 ??', 80, (toks, i) => toks[i].t === 'punc' && toks[i].v === '??'],
  ['논리 할당 ??= ||= &&=', 85, (toks, i) => toks[i].t === 'punc' && (toks[i].v === '??=' || toks[i].v === '||=' || toks[i].v === '&&=')],
  ['숫자 구분자 1_000', 75, (toks, i) => toks[i].t === 'num' && toks[i].v.includes('_')],
  // 비공개 필드는 74, 비공개 메서드·#x in obj는 84. 하나로 묶어 84로 본다
  ['비공개 클래스 멤버 #x', 84, (toks, i) => toks[i].t === 'punc' && toks[i].v === '#'],
  ['클래스 static 블록', 94, (toks, i) => toks[i].t === 'id' && toks[i].v === 'static' && next(toks, i, '{')],
  ['정규식 d·v 플래그', 90, (toks, i) => toks[i].t === 're' && /\/[a-z]*[dv][a-z]*$/.test(toks[i].v)],
  ['String/Array replaceAll', 85, memberCall('replaceAll')],
  ['Array/String at()', 92, memberCall('at')],
  ['findLast / findLastIndex', 97, (toks, i) => memberCall('findLast')(toks, i) || memberCall('findLastIndex')(toks, i)],
  ['toSorted / toReversed / toSpliced', 110, (toks, i) => ['toSorted', 'toReversed', 'toSpliced'].some((n) => memberCall(n)(toks, i))],
  ['Object.hasOwn', 93, staticCall('Object', 'hasOwn')],
  ['Object.groupBy', 117, staticCall('Object', 'groupBy')],
  ['Promise.any', 85, staticCall('Promise', 'any')],
  ['Promise.allSettled', 76, staticCall('Promise', 'allSettled')],
  ['AbortSignal.timeout', 103, staticCall('AbortSignal', 'timeout')],
  ['structuredClone', 98, globalRef('structuredClone')],
  ['WeakRef', 84, globalRef('WeakRef')],
  ['FinalizationRegistry', 84, globalRef('FinalizationRegistry')],
  ['AggregateError', 85, globalRef('AggregateError')],
  ['Intl.Segmenter', 87, staticCall('Intl', 'Segmenter')],
];

// CSS: [이름, 필요한 Chromium, 정규식(주석을 뺀 CSS 글에 건다)]
export const CSS_RULES = [
  ['inset 속성', 87, /(^|[;{\s])inset\s*:/],
  ['inset-inline / inset-block', 87, /(^|[;{\s])inset-(inline|block)\s*:/],
  ['margin·padding-inline/block 줄임', 87, /(^|[;{\s])(margin|padding)-(inline|block)\s*:/],
  ['aspect-ratio', 88, /(^|[;{\s])aspect-ratio\s*:/],
  [':is() / :where()', 88, /:(is|where)\(/],
  [':has()', 105, /:has\(/],
  [':focus-visible', 86, /:focus-visible/],
  ['CSS min() / max() / clamp()', 79, /:[^;{}]*\b(min|max|clamp)\(/],
  ['dvh / svh / lvh 단위', 108, /\d(dvh|svh|lvh|dvw|svw|lvw)\b/],
  ['@container', 105, /@container\b/],
  ['@layer', 99, /@layer\b/],
  ['color-mix()', 111, /color-mix\(/],
  ['accent-color', 93, /(^|[;{\s])accent-color\s*:/],
  ['text-wrap', 114, /(^|[;{\s])text-wrap\s*:/],
  ['translate·scale·rotate 속성', 104, /(^|[;{\s])(translate|scale|rotate)\s*:/],
  ['overflow: clip', 90, /overflow(-[xy])?\s*:\s*clip/],
  ['content-visibility', 85, /content-visibility\s*:/],
  ['CSS 중첩 &', 112, /&\s*[.:#[>~+\w]/],
];

// flex 상자의 gap(Chromium 84부터): 규칙 안에 display:flex|inline-flex와 gap이 함께 있는 것만 찾는다.
// 다른 규칙에서 display를 정하는 경우는 놓칠 수 있다. 칠판 화면(BoardPage)은 gap을 못 쓰는 WebView에서 gap 값만큼 margin을 붙이는
// 대체(startFlexGapFallback)를 가지므로, 그 표시가 있는 파일에서는 flex gap을 문제로 보지 않는다.
export const FLEX_GAP_CHROMIUM = 84;
export const FLEX_GAP_FALLBACK_MARK = 'function startFlexGapFallback(';

function prev(toks, i, v) {
  return i > 0 && toks[i - 1].t === 'punc' && toks[i - 1].v === v;
}
function next(toks, i, v) {
  return i + 1 < toks.length && toks[i + 1].t === 'punc' && toks[i + 1].v === v;
}

const ID_START = /[A-Za-z_$\u0080-\uffff]/;
const ID_PART = /[A-Za-z0-9_$\u0080-\uffff]/;
const PUNCS = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '??=', '||=', '&&=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**'];
// 이 낱말 뒤의 '/'는 나눗셈이 아니라 정규식의 시작이다
const KEYWORDS_BEFORE_EXPR = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

// JS 글 → 토큰 목록. 문자열·템플릿·정규식 글자는 한 토큰으로 묶어 그 안을 보지 않는다(템플릿의 ${} 안은 본다).
export function tokenize(src) {
  const toks = [];
  let i = 0;
  let line = 1;
  const braceStack = []; // 템플릿 ${ 안에서 연 { 개수. 닫는 }가 템플릿으로 돌아갈 때를 안다
  const push = (t, v) => toks.push({ t, v, line });
  const regexAllowed = () => {
    const p = toks[toks.length - 1];
    if (!p) return true;
    if (p.t === 'num' || p.t === 'str' || p.t === 'tpl' || p.t === 're') return false;
    if (p.t === 'id') return KEYWORDS_BEFORE_EXPR.has(p.v);
    return !(p.v === ')' || p.v === ']' || p.v === '}');
  };
  const readTemplate = () => {
    // i는 ` 또는 } 다음 글자. 템플릿 끝(`) 또는 ${ 까지 읽는다
    const start = i;
    while (i < src.length) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '\n') line++;
      if (c === '`') { i++; push('tpl', src.slice(start, i)); return; }
      if (c === '$' && src[i + 1] === '{') { i += 2; push('tpl', src.slice(start, i)); braceStack.push(0); return; }
      i++;
    }
    push('tpl', src.slice(start));
  };
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === '\u00a0' || c === '\ufeff') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? src.length : end + 2;
      for (let k = i; k < stop; k++) if (src[k] === '\n') line++;
      i = stop;
      continue;
    }
    if (c === '"' || c === "'") {
      const start = i++;
      while (i < src.length && src[i] !== c && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1;
      i++;
      push('str', src.slice(start, i));
      continue;
    }
    if (c === '`') { i++; readTemplate(); continue; }
    if (c === '{') { if (braceStack.length) braceStack[braceStack.length - 1]++; push('punc', '{'); i++; continue; }
    if (c === '}') {
      if (braceStack.length && braceStack[braceStack.length - 1] === 0) { braceStack.pop(); i++; readTemplate(); continue; }
      if (braceStack.length) braceStack[braceStack.length - 1]--;
      push('punc', '}');
      i++;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      const m = /^(?:0[xX][0-9a-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|(?:[0-9][0-9_]*)?\.?[0-9_]*(?:[eE][+-]?[0-9_]+)?)n?/.exec(src.slice(i));
      const v = m && m[0].length ? m[0] : c;
      push('num', v);
      i += v.length;
      continue;
    }
    if (ID_START.test(c)) {
      const start = i;
      while (i < src.length && ID_PART.test(src[i])) i++;
      push('id', src.slice(start, i));
      continue;
    }
    if (c === '/' && regexAllowed()) {
      const start = i++;
      let inClass = false;
      while (i < src.length && src[i] !== '\n') {
        const d = src[i];
        if (d === '\\') { i += 2; continue; }
        if (d === '[') inClass = true;
        else if (d === ']') inClass = false;
        else if (d === '/' && !inClass) break;
        i++;
      }
      i++;
      while (i < src.length && /[a-z]/.test(src[i])) i++;
      push('re', src.slice(start, i));
      continue;
    }
    // ?. 다음이 숫자면 삼항 연산자와 소수(a ?.5 : 1)다
    if (c === '?' && src[i + 1] === '.' && /[0-9]/.test(src[i + 2] || '')) { push('punc', '?'); i++; continue; }
    const p = PUNCS.find((x) => src.startsWith(x, i));
    if (p) { push('punc', p); i += p.length; continue; }
    push('punc', c);
    i++;
  }
  return toks;
}

// JS 글에서 floor보다 새 Chromium이 필요한 것 → [{ feature, chromium, line }]
export function scanJs(src, floor = CLIENT_FLOOR_CHROMIUM) {
  const toks = tokenize(src);
  const found = [];
  for (let i = 0; i < toks.length; i++) {
    for (const [feature, chromium, test] of JS_RULES) {
      if (chromium > floor && test(toks, i)) found.push({ feature, chromium, line: toks[i].line });
    }
  }
  return found;
}

// CSS 글에서 floor보다 새 Chromium이 필요한 것 → [{ feature, chromium, line }]
export function scanCss(css, floor = CLIENT_FLOOR_CHROMIUM, { flexGapCovered = false } = {}) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  const found = [];
  const lines = clean.split('\n');
  lines.forEach((text, idx) => {
    for (const [feature, chromium, re] of CSS_RULES) {
      if (chromium > floor && re.test(text)) found.push({ feature, chromium, line: idx + 1 });
    }
  });
  if (FLEX_GAP_CHROMIUM > floor && !flexGapCovered) {
    // 규칙 단위({ ... })로 본다. 줄 번호는 규칙이 시작하는 줄
    const re = /\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(clean)) !== null) {
      const body = m[1];
      if (/(^|[;\s])display\s*:\s*(inline-)?flex\b/.test(body) && /(^|[;\s])(row-|column-)?gap\s*:/.test(body)) {
        found.push({ feature: 'flex 상자의 gap', chromium: FLEX_GAP_CHROMIUM, line: clean.slice(0, m.index).split('\n').length });
      }
    }
  }
  return found;
}

// HTML(Apps Script 템플릿) → { scripts: [{ text, line }], styles: [{ text, line }] }. <? ?>는 같은 길이의 빈 글로 바꾼다
export function extractParts(html) {
  const plain = html.replace(/<\?[\s\S]*?\?>/g, (m) => m.replace(/[^\n]/g, ' '));
  const take = (re) => {
    const out = [];
    let m;
    while ((m = re.exec(plain)) !== null) out.push({ text: m[2], line: plain.slice(0, m.index).split('\n').length - 1 });
    return out;
  };
  return { scripts: take(/<script(\b[^>]*)>([\s\S]*?)<\/script>/g), styles: take(/<style(\b[^>]*)>([\s\S]*?)<\/style>/g) };
}

// 칠판이 실행하는 파일
export const BOARD_FILES = ['server/BoardPage.html', 'server/core_client.html', 'server/screen_loader.html', 'android/app/src/main/assets/offline-exam.html'];

// 칠판이 실행하는 파일 전체를 살핀다 → [{ file, line, feature, chromium }]
export function scanBoardFiles({ root = ROOT, files = BOARD_FILES, floor = CLIENT_FLOOR_CHROMIUM, read = (p) => readFileSync(p, 'utf8') } = {}) {
  const out = [];
  for (const file of files) {
    const text = read(join(root, file));
    const { scripts, styles } = extractParts(text);
    const flexGapCovered = text.includes(FLEX_GAP_FALLBACK_MARK);
    for (const s of scripts) for (const f of scanJs(s.text, floor)) out.push({ file, line: s.line + f.line, feature: f.feature, chromium: f.chromium });
    for (const s of styles) for (const f of scanCss(s.text, floor, { flexGapCovered })) out.push({ file, line: s.line + f.line, feature: f.feature, chromium: f.chromium });
  }
  return out;
}

function main() {
  const found = scanBoardFiles();
  for (const f of found) console.log(`${f.file}:${f.line}  ${f.feature} (Chromium ${f.chromium}+)`);
  if (found.length > 0) {
    console.error(`칠판 화면 코드에 Chromium ${CLIENT_FLOOR_CHROMIUM}에서 돌지 않는 것이 ${found.length}개 있습니다`);
    process.exit(1);
  }
  console.log(`칠판 화면 코드: Chromium ${CLIENT_FLOOR_CHROMIUM} 이상에서 쓸 수 없는 것을 찾지 못했습니다`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
