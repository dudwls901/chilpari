// 시험용 가짜 Apps Script 환경. server/*.js를 구글 없이 Node에서 돌려 보기 위한 것이다.
// 진짜 Apps Script에서 도는지는 사람이 확인한다 (needs-device-test).
// 시트에 쓴 값은 cells에 쌓이고, 호출 기록은 log에 남는다.
import vm from 'node:vm';
import { createHash, createHmac } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const SERVER_DIR = new URL('../server/', import.meta.url);

// vm 안에서 만든 배열은 이 파일의 배열과 종류가 달라서, 값만 비교할 때 쓴다
function htmlOutput(content) {
  const out = { content, title: '', meta: {}, favicon: '', width: null, height: null, getContent: () => out.content, setTitle(t) { out.title = t; return out; }, setFaviconUrl(u) { out.favicon = u; return out; }, addMetaTag(k, v) { out.meta[k] = v; return out; }, setWidth(w) { out.width = w; return out; }, setHeight(h) { out.height = h; return out; } };
  return out;
}

export const plain = (v) => JSON.parse(JSON.stringify(v));

// 시험용 교사용 링크 열쇠 (가짜 값, 43자 URL 안전 문자). 교사 함수를 부르는 시험은 props에 TEACHER_KEY로 넣고 첫 인자로 보낸다.
// 비밀 검사(gitleaks)가 '열쇠처럼 보이는 글자'로 잡지 않게 조각을 이어 만든다 (진짜 값이 아니다)
export const TEST_TEACHER_KEY = ['testTeacherKey_', '0123456789', 'abcdefghijklmnopqr'].join('');

export function fakeSheet(name, { header = null, rows = 1000, hasContent = false, data = null, failWrite = false, stripQuote = false } = {}) {
  const cells = [];
  if (header) cells[0] = [...header];
  if (data) data.forEach((r, i) => { cells[i + 1] = [...r]; });
  if (hasContent && !header && !data) cells[0] = ['내용'];
  const log = { formats: [], values: [], bold: [], frozen: null, cleared: [], inserted: [] };
  const filled = (v) => v !== '' && v !== null && v !== undefined;
  let maxRows = rows;
  const lastRow = () => { for (let i = cells.length - 1; i >= 0; i--) if (cells[i] && cells[i].some(filled)) return i + 1; return 0; };
  const lastCol = () => cells.reduce((m, r) => { if (!r) return m; let k = r.length; while (k > 0 && !filled(r[k - 1])) k--; return Math.max(m, k); }, 0);
  return {
    log,
    cells,
    getName: () => name,
    getMaxRows: () => maxRows,
    getLastRow: lastRow,
    getLastColumn: lastCol,
    insertRowsAfter: (pos, n) => { log.inserted.push({ pos, n }); maxRows += n; },
    setFrozenRows: (n) => { log.frozen = n; },
    getRange: (r, c, nr, nc) => ({
      // stripQuote: 진짜 시트처럼 맨 앞 작은따옴표를 저장값에서 뺀 값을 읽는다 (#10 실제 시트 확인)
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => {
        const v = cells[r - 1 + i]?.[c - 1 + j] ?? '';
        return stripQuote && typeof v === 'string' && v.startsWith("'") ? v.slice(1) : v;
      })),
      getValue: () => cells[r - 1]?.[c - 1] ?? '',
      setValues(v) {
        if (failWrite) throw new Error('시트에 쓸 수 없습니다 (시험용 오류)');
        // 진짜 시트처럼: 범위의 크기와 값의 크기가 다르면 오류
        if (v.length !== nr || v.some((row) => row.length !== nc)) throw new Error(`범위(${nr}x${nc})와 값(${v.length}x${v[0]?.length})의 크기가 다릅니다`);
        log.values.push({ r, c, v: plain(v) });
        v.forEach((row, i) => row.forEach((val, j) => { (cells[r - 1 + i] ??= [])[c - 1 + j] = val; }));
        return this;
      },
      clearContent() {
        log.cleared.push({ r, c, nr, nc });
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (cells[r - 1 + i]) cells[r - 1 + i][c - 1 + j] = '';
        return this;
      },
      setNumberFormat(f) { log.formats.push({ r, c, nr, nc, f }); return this; },
      setFontWeight(w) { log.bold.push(w); return this; },
    }),
  };
}

// answers: { prompts: [{ button: 'OK'|'CANCEL', text }], alerts: ['YES'|'NO'] } 를 앞에서부터 하나씩 쓴다
export function setup({ email = 'admin@example.com', editors = ['admin@example.com'], owner = null, runAs = null, sheets = [], answers = {}, uuids = [], lockTimeout = false, cacheFails = false, cacheInit = {}, props = {}, initialTriggers = [], triggerFails = false, fetchHandler = null, webApps = null, serverUrl = 'https://script.google.com/macros/s/EXAMPLE/exec', teacherKey = TEST_TEACHER_KEY, dir = SERVER_DIR, patch = {} } = {}) {
  // 교사용 링크 열쇠: 기본은 열쇠가 있는 서버(TEST_TEACHER_KEY). 이행 중인 서버(열쇠 없음)를 시험할 때만 teacherKey: null
  if (teacherKey !== null && !('TEACHER_KEY' in props)) props.TEACHER_KEY = teacherKey;
  const alerts = [];
  const prompts = [];
  const menus = [];
  const dialogs = [];
  const toasts = [];
  const list = [...sheets];
  const promptAnswers = [...(answers.prompts ?? [])];
  const alertAnswers = [...(answers.alerts ?? [])];
  // 계정: active는 지금 시트·메뉴를 쓰는 사람, runAs는 웹앱이 실행되는 계정("나로 실행"의 나, 마지막으로 배포한 사람).
  // 웹앱(?page=…)으로 들어온 요청을 돌리는 동안만 실행 계정(getEffectiveUser)이 runAs가 된다. 시험이 session.runAs·session.active·session.owner를 바꿔 담당자 바꾸기를 흉내 낸다
  const session = { active: email, runAs: runAs ?? owner ?? email, effective: null, owner };
  const ss = {
    getSheetByName: (n) => list.find((s) => s.getName() === n) ?? null,
    getSheets: () => [...list],
    insertSheet: (n) => { const s = fakeSheet(n); list.push(s); return s; },
    deleteSheet: (s) => { list.splice(list.indexOf(s), 1); },
    getEditors: () => editors.map((e) => ({ getEmail: () => e })),
    getOwner: () => (session.owner ? { getEmail: () => session.owner } : null),
    toast: (msg, title, sec) => { toasts.push({ msg, title, sec }); }, // 시트 오른쪽 아래 알림 (단순 트리거 onOpen에서도 쓸 수 있다)
  };
  const ui = {
    Button: { OK: 'OK', CANCEL: 'CANCEL', YES: 'YES', NO: 'NO' },
    ButtonSet: { OK: 'OK', OK_CANCEL: 'OK_CANCEL', YES_NO: 'YES_NO' },
    createMenu(title) {
      const m = { title, items: [] };
      menus.push(m);
      return { addItem(l, f) { m.items.push([l, f]); return this; }, addSeparator() { m.items.push(['---']); return this; }, addToUi() {} };
    },
    alert(title, msg, buttons) {
      alerts.push({ title, msg, buttons });
      return buttons === 'YES_NO' ? (alertAnswers.shift() ?? 'YES') : 'OK';
    },
    showModalDialog(output, title) { dialogs.push({ output, title }); },
    prompt(title, msg) {
      prompts.push({ title, msg });
      const a = promptAnswers.shift() ?? { button: 'OK', text: '' };
      return { getSelectedButton: () => a.button, getResponseText: () => a.text };
    },
  };
  // 잠금과 캐시, UUID: 일어난 일은 events에 순서대로 남는다
  const events = [];
  const fetched = [];
  // 웹앱 주소 점검(?page=listcheck): webApps = { 주소: 'live' | 'old' | 'down' | 응답 코드(404 등) }.
  // 주지 않으면 fetchHandler가 없을 때만 serverUrl이 이 코드로 답한다(= 최신 코드로 배포됨). fetchHandler가 있으면 그쪽이 답한다.
  const noNetwork = () => { throw new Error('네트워크 없음 (시험용)'); };
  const apps = webApps ?? (fetchHandler || !serverUrl ? {} : { [serverUrl]: 'live' });
  const asWebApp = (fn) => {
    const before = session.effective;
    session.effective = session.runAs;
    try { return fn(); } finally { session.effective = before; }
  };
  const webAppAnswer = (url) => {
    const q = String(url).indexOf('?page=listcheck&');
    if (q < 0) return null;
    const state = apps[String(url).slice(0, q)];
    if (state === undefined) return webApps ? { code: 404, body: 'Not Found' } : null;
    if (state === 'live') return { code: 200, body: asWebApp(() => vm.runInContext(`doGet(${JSON.stringify({ parameter: Object.fromEntries(new URL(url).searchParams) })})`, sandbox).text) };
    if (state === 'old') return { code: 200, body: '<!DOCTYPE html><html>옛 화면</html>' };
    if (state === 'down') throw new Error('네트워크 없음 (시험용)');
    return { code: state, body: 'Not Found' };
  };
  const fetchOptions = [];
  const cache = { ...cacheInit };
  const triggers = [...initialTriggers];
  const uuidQueue = [...uuids];
  let uuidCount = 0;
  const sandbox = {
    SpreadsheetApp: { getUi: () => ui, getActiveSpreadsheet: () => ss, flush: () => events.push('flush') },
    Session: { getActiveUser: () => ({ getEmail: () => session.active }), getEffectiveUser: () => ({ getEmail: () => session.effective ?? session.active }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      computeDigest: (alg, value) => [...createHash('sha256').update(Array.isArray(value) ? Buffer.from(value.map((b) => b & 255)) : value).digest()].map((b) => (b > 127 ? b - 256 : b)), // 구글처럼 부호 있는 바이트. 글자나 바이트 배열(부호 있는 값)을 받는다
      // HMAC-SHA256(키 글자, 값 글자): 구글처럼 부호 있는 바이트 (칠판의 새 서버 확인 boardKnow, server/HandoverMove.js)
      computeHmacSha256Signature: (value, key) => [...createHmac('sha256', Buffer.from(String(key), 'utf8')).update(String(value), 'utf8').digest()].map((b) => (b > 127 ? b - 256 : b)),
      sleep: () => {},
      getUuid: () => uuidQueue.shift() ?? `00000000-0000-4000-8000-${String(++uuidCount).padStart(12, '0')}` },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; }, getKeys: () => Object.keys(props) }) },
    // 외부 요청: fetchHandler(url, options)이 { code, body } 를 주거나 던진다. 요청한 주소는 fetched에, 옵션은 fetchOptions에 쌓인다 (기본은 던진다 = 네트워크 없음)
    UrlFetchApp: {
      fetch: (url, options) => {
        fetched.push(url);
        fetchOptions.push(options ?? null);
        const r = webAppAnswer(url) ?? (fetchHandler ?? noNetwork)(url, options);
        const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        // getContent: 구글처럼 부호 있는 바이트 배열(UTF-8)
        return { getResponseCode: () => r.code, getContentText: () => text, getContent: () => [...Buffer.from(text, 'utf8')].map((b) => (b > 127 ? b - 256 : b)) };
      },
    },
    // 트리거: triggers에 만든 것이 쌓인다. 시험이 미리 넣어 둘 수 있다 ({ handler, type, hours })
    ScriptApp: {
      getService: () => ({ getUrl: () => serverUrl }),
      getScriptId: () => 'TEST_SCRIPT_ID_0123456789', // 시험용 가짜 값
      getProjectTriggers: () => triggers.map((t) => ({ getHandlerFunction: () => t.handler, getEventType: () => t.type, _t: t })),
      deleteTrigger: (h) => { const i = triggers.indexOf(h._t); if (i >= 0) triggers.splice(i, 1); },
      newTrigger: (handler) => {
        const t = { handler, type: 'CLOCK', hours: null };
        const builder = {
          timeBased: () => builder,
          everyHours: (n) => { t.hours = n; return builder; },
          create: () => { if (triggerFails) throw new Error('트리거를 만들 수 없습니다 (시험용)'); triggers.push(t); return { getHandlerFunction: () => t.handler }; },
        };
        return builder;
      },
    },
    LockService: {
      getScriptLock: () => ({
        waitLock() { if (lockTimeout) throw new Error('잠금을 얻지 못했습니다 (시험용)'); events.push('lock'); },
        releaseLock() { events.push('unlock'); },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        put(k, v) { if (cacheFails) throw new Error('캐시 오류 (시험용)'); cache[k] = v; },
        get(k) { if (cacheFails) throw new Error('캐시 오류 (시험용)'); return cache[k] ?? null; },
        remove(k) { delete cache[k]; },
        getAll(keys) { if (cacheFails) throw new Error('캐시 오류 (시험용)'); const out = {}; for (const k of keys) if (k in cache) out[k] = cache[k]; return out; },
        putAll(values) { if (cacheFails) throw new Error('캐시 오류 (시험용)'); Object.assign(cache, values); },
        removeAll(keys) { for (const k of keys) delete cache[k]; },
      }),
    },
    console: { error: (m) => events.push('error: ' + m) },
    ContentService: {
      MimeType: { JSON: 'JSON', TEXT: 'TEXT' },
      createTextOutput: (text) => { const out = { text, mime: 'TEXT', getContent: () => text, setMimeType(m) { out.mime = m; return out; } }; return out; },
    },
    // HtmlService: .html 파일을 읽고 <?!= include_('이름') ?>·<?!= includeBuiltin_('이름') ?>만 풀어 준다 (실제 템플릿 기능 중 쓰는 것만)
    HtmlService: {
      createHtmlOutputFromFile: (name) => htmlOutput(readFileSync(new URL(`${name}.html`, SERVER_DIR), 'utf8')),
      // 템플릿: tpl.이름 = 값 으로 정한 것을 <?= 이름 ?>에 HTML 이스케이프해서 끼운다 (진짜 Apps Script의 자동 이스케이프와 같은 모양)
      createTemplateFromFile: (name) => {
        const tpl = {
          evaluate: () => htmlOutput(readFileSync(new URL(`${name}.html`, SERVER_DIR), 'utf8')
            .replace(/<\?!= (include_|includeBuiltin_)\('([^']+)'\) \?>/g, (_, fn, inc) => vm.runInContext(`${fn}('${inc}')`, sandbox))
            .replace(/<\?= (\w+) \?>/g, (_, key) => String(tpl[key] ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]))),
        };
        return tpl;
      },
    },
  };
  vm.createContext(sandbox);
  // Apps Script처럼 server/(또는 dir) 안의 .js를 모두 불러온다 (core_generated.js가 먼저 오도록 정렬)
  const files = readdirSync(dir).filter((f) => f.endsWith('.js')).sort((a, b) => (a === 'core_generated.js' ? -1 : b === 'core_generated.js' ? 1 : a.localeCompare(b)));
  // patch: { 파일이름: (원문) => 고친 글 } 시험에서 상수(예: DIRECTORY_URL)를 바꿔 불러올 때만 쓴다
  for (const f of files) vm.runInContext((patch[f] ?? ((x) => x))(readFileSync(new URL(f, dir), 'utf8')), sandbox, { filename: f });
  return { sandbox, ss, list, alerts, prompts, menus, dialogs, toasts, events, cache, props, triggers, fetched, fetchOptions, session, asWebApp, run: (code) => vm.runInContext(code, sandbox) };
}

// 보드·교사용 화면(doGet이 내려 준 HTML)에서 내장본 스크립트를 꺼낸다: [화면용 core, 서버가 끼워 주는 값 + 화면 JS].
// 진짜 브라우저에서는 껍데기(server/screen_loader.html)가 내장본을 고르면 이 순서로 실행한다(시험은 껍데기 없이 바로 돌린다).
export function screenScripts(html) {
  const get = (re, what) => {
    const m = html.match(re);
    if (!m) throw new Error(`화면 HTML에 ${what}이 없다`);
    return m[1];
  };
  const params = get(/<script>(\s*\/\/ 서버가 끼워 주는 값[\s\S]*?)<\/script>/, '서버가 끼워 주는 값');
  const core = get(/<script type="text\/x-chilpari-builtin" data-part="core">([\s\S]*?)<\/script>/, '내장본 core');
  const page = get(/<script type="text\/x-chilpari-builtin" data-part="page">([\s\S]*?)<\/script>/, '내장본 화면 JS');
  return [core, params + '\n' + page];
}
