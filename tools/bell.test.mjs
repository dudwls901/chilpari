// 종 시간 설정(server/Bell.js, server/BellPage.html)과 boardInfo의 bells 칸을 가짜 Apps Script로 시험한다.
// 진짜 시트 메뉴·구글 대화상자·실제 보드에서 도는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { plain, setup } from './fake-apps-script.mjs';

const TOKEN = 'a1'.repeat(32);
const HASH = createHash('sha256').update(TOKEN).digest('hex');
const KEY = 'k'.repeat(10) + '0123456789abcdef'; // 시험용 값 (실제 키가 아니다)
const NOW = '2026-12-10T01:00:00.000Z';
const PARAMS = { firstStart: '09:00', classMin: '40', breakMin: '10', count: '6', lunchAfter: '4', lunchMin: '60' };
const PERIODS = [['09:00', '09:40'], ['09:50', '10:30'], ['10:40', '11:20'], ['11:30', '12:10'], ['13:10', '13:50'], ['14:00', '14:40']].map(([start, end]) => ({ start, end }));
const LUNCH = { start: '12:10', end: '13:10' };
const GOOD_REQ = () => ({ params: { ...PARAMS }, periods: PERIODS.map((p) => ({ ...p })), lunch: { ...LUNCH } });

function open(opts = {}) {
  const t = setup({ props: { BOARD_TOKEN_HASH: HASH, ...(opts.props ?? {}) }, ...opts, props: { BOARD_TOKEN_HASH: HASH, ...(opts.props ?? {}) } });
  t.sandbox.__now = NOW;
  t.run('nowIso_ = () => __now');
  t.save = (req) => plain(t.run('(r) => bellSave(r)')(req));
  t.clear = () => plain(t.run('() => bellClear()')());
  t.info = (token = TOKEN, ...rest) => plain(t.run('(...a) => boardInfo(...a)')(token, ...rest));
  return t;
}

// ---------- 메뉴 ----------
test('메뉴: 편집자가 열면 창이 뜬다 (제목·크기, 풀리지 않은 템플릿 표시 없음, 저장값 없음)', () => {
  const t = open();
  t.run('menuBellSchedule()');
  assert.equal(t.dialogs.length, 1);
  assert.equal(t.dialogs[0].title, '교시 시간 설정');
  assert.deepEqual([t.dialogs[0].output.width, t.dialogs[0].output.height], [700, 600]);
  const html = t.dialogs[0].output.content;
  assert.ok(!html.includes('<?'));
  assert.ok(html.includes('const bell_ ='), '화면용 core 묶음에 bell이 들어간다');
  assert.match(html, /<textarea id="initial" hidden><\/textarea>/);
  assert.ok(html.includes('&quot;firstStart&quot;:&quot;09:00&quot;'), '기본값이 들어간다');
  assert.equal(t.alerts.length, 0);
});

test('메뉴: 저장값이 있으면 창에 들어간다(이스케이프됨)', () => {
  const t = open();
  t.save(GOOD_REQ());
  t.run('menuBellSchedule()');
  const html = t.dialogs[0].output.content;
  const m = /<textarea id="initial" hidden>([^<]*)<\/textarea>/.exec(html);
  const back = JSON.parse(m[1].replaceAll('&quot;', '"'));
  assert.equal(back.periods.length, 6);
  assert.equal(back.params.lunchAfter, 4);
  assert.deepEqual(back.lunch, LUNCH);
});

test('메뉴: 저장값이 깨졌으면 없는 것으로 열린다', () => {
  const t = open({ props: { BELL_SCHEDULE: '{깨짐' } });
  t.run('menuBellSchedule()');
  assert.equal(t.dialogs.length, 1);
  assert.match(t.dialogs[0].output.content, /<textarea id="initial" hidden><\/textarea>/);
});

test('메뉴: 편집자가 아니면 열지 않고 이유를 알린다', () => {
  const t = open({ email: 'stranger@example.com' });
  t.run('menuBellSchedule()');
  assert.equal(t.dialogs.length, 0);
  assert.match(t.alerts.at(-1).msg, /편집자만/);
});

// ---------- 저장·초기화 ----------
test('저장: 표를 Script Properties 한 키에 JSON으로 두고 입력 칸 값도 함께 둔다', () => {
  const t = open();
  assert.deepEqual(t.save(GOOD_REQ()), { ok: true, periods: 6 });
  const o = JSON.parse(t.props.BELL_SCHEDULE);
  assert.equal(o.v, 1);
  assert.equal(o.periods.length, 6);
  assert.deepEqual(o.lunch, LUNCH);
  assert.deepEqual(o.params, { firstStart: '09:00', classMin: 40, breakMin: 10, count: 6, lunchAfter: 4, lunchMin: 60 });
  assert.equal(Object.keys(t.props).filter((k) => /BELL/.test(k)).length, 1);
});

test('저장: 직접 고친 표(쉬는 시간이 다른 경우)가 그대로 저장된다 (H:MM은 HH:MM으로 정리)', () => {
  const t = open();
  const req = GOOD_REQ();
  req.periods[1] = { start: '9:55', end: '10:35' };
  assert.equal(t.save(req).ok, true);
  assert.deepEqual(JSON.parse(t.props.BELL_SCHEDULE).periods[1], { start: '09:55', end: '10:35' });
});

test('저장: 점심 없음(null)', () => {
  const t = open();
  const req = GOOD_REQ();
  req.lunch = null;
  req.params.lunchMin = '0';
  assert.equal(t.save(req).ok, true);
  assert.equal(JSON.parse(t.props.BELL_SCHEDULE).lunch, null);
});

// [이름, 요청을 고치는 함수, 오류 칸]
const BAD_REQS = [
  ['끝이 시작보다 빠름', (r) => { r.periods[2].end = '10:00'; }, 'p3.end'],
  ['교시가 겹침', (r) => { r.periods[1].start = '09:30'; }, 'p2.start'],
  ['시각 형식', (r) => { r.periods[0].start = '9시'; }, 'p1.start'],
  ['하루를 넘음', (r) => { r.periods[5].end = '24:30'; }, 'p6.end'],
  ['점심이 교시 안에 있음', (r) => { r.lunch = { start: '11:00', end: '11:40' }; }, 'lunch.start'],
  ['교시가 4개', (r) => { r.periods = r.periods.slice(0, 4); r.lunch = null; }, 'periods'],
];
for (const [name, fn, field] of BAD_REQS) {
  test(`저장: 서버가 다시 검사해 거부한다 (${name})`, () => {
    const t = open({ props: { BELL_SCHEDULE: '이전값' } });
    const req = GOOD_REQ();
    fn(req);
    const res = t.save(req);
    assert.equal(res.ok, false);
    assert.equal(res.error, 'invalid');
    assert.ok(res.errors.some((e) => e.field === field), JSON.stringify(res.errors));
    assert.equal(t.props.BELL_SCHEDULE, '이전값', '틀린 값은 아무것도 바꾸지 않는다');
  });
}
test('저장: 요청 모양이 틀리면 bad_request/invalid', () => {
  const t = open();
  for (const bad of [null, undefined, 5, 'x', []]) assert.deepEqual(t.save(bad), { ok: false, error: 'bad_request' });
  assert.equal(t.save({}).error, 'invalid');
  assert.equal(t.props.BELL_SCHEDULE, undefined);
});
test('저장: 입력 칸 값이 깨져도 표가 맞으면 저장은 된다 (입력 칸만 빠진다)', () => {
  const t = open();
  const req = GOOD_REQ();
  req.params = { firstStart: 'x' };
  assert.equal(t.save(req).ok, true);
  assert.equal(JSON.parse(t.props.BELL_SCHEDULE).params, undefined);
});
test('저장·초기화: 편집자가 아니면 forbidden이고 아무것도 바뀌지 않는다', () => {
  const t = open({ email: 'stranger@example.com', props: { BELL_SCHEDULE: '이전값' } });
  assert.deepEqual(t.save(GOOD_REQ()), { ok: false, error: 'forbidden' });
  assert.deepEqual(t.clear(), { ok: false, error: 'forbidden' });
  assert.equal(t.props.BELL_SCHEDULE, '이전값');
});
test('초기화: 저장값을 지우고, 없어도 ok', () => {
  const t = open();
  t.save(GOOD_REQ());
  assert.deepEqual(t.clear(), { ok: true });
  assert.equal(t.props.BELL_SCHEDULE, undefined);
  assert.deepEqual(t.clear(), { ok: true });
});
test('저장 중 예외는 server_error 고정 문구이고 예외 문구를 내보내지 않는다', () => {
  const t = open();
  t.sandbox.PropertiesService = { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => { throw new Error('비밀 문구 SECRET'); } }) };
  const res = t.save(GOOD_REQ());
  assert.deepEqual(res, { ok: false, error: 'server_error' });
  assert.ok(!t.events.some((e) => e.includes('SECRET')));
});

// ---------- boardInfo의 bells ----------
const NEIS_ON = { NEIS_API_KEY: KEY, NEIS_OFFICE_CODE: 'X99', NEIS_SCHOOL_CODE: '7654321' };
const BOARD_BELLS = { periods: PERIODS, lunch: LUNCH };

test('boardInfo: NEIS 설정이 없어도 bells가 온다 (configured: false)', () => {
  const t = open();
  t.save(GOOD_REQ());
  const r = t.info();
  assert.equal(r.ok, true);
  assert.equal(r.configured, false);
  assert.deepEqual(r.bells, BOARD_BELLS);
  assert.equal(t.fetched.length, 0, 'NEIS를 부르지 않는다');
});

test('boardInfo: 저장값이 없으면 bells 칸이 없다 (null도 아니다)', () => {
  const t = open();
  const r = t.info();
  assert.deepEqual(r, { ok: true, configured: false, apiVersion: 1 });
  assert.ok(!('bells' in r));
});

test('boardInfo: 점심이 없는 저장값은 lunch 칸이 없다 (화면 호출이 null을 떨어뜨리므로)', () => {
  const t = open();
  const req = GOOD_REQ();
  req.lunch = null;
  t.save(req);
  const r = t.info();
  assert.deepEqual(Object.keys(r.bells), ['periods']);
});

test('boardInfo: 초기화하면 다음 호출부터 bells가 없다', () => {
  const t = open();
  t.save(GOOD_REQ());
  assert.ok(t.info().bells);
  t.clear();
  assert.ok(!('bells' in t.info()));
});

test('boardInfo: 저장을 고치면 NEIS 캐시와 상관없이 바로 다음 호출에 반영된다', () => {
  const t = open({ props: NEIS_ON, fetchHandler: () => ({ code: 200, body: { RESULT: { CODE: 'INFO-200', MESSAGE: '없음' } } }) });
  t.save(GOOD_REQ());
  const first = t.info(TOKEN, 1, 1, 0);
  assert.equal(first.configured, true);
  assert.equal(first.bells.periods[0].start, '09:00');
  const req = GOOD_REQ();
  req.periods[0] = { start: '08:50', end: '09:30' };
  t.save(req);
  assert.equal(t.info(TOKEN, 1, 1, 0).bells.periods[0].start, '08:50');
});

test('boardInfo: NEIS가 설정돼 있고 실패해도 bells는 온다', () => {
  const t = open({ props: NEIS_ON, fetchHandler: () => { throw new Error('실패'); } });
  t.save(GOOD_REQ());
  const r = t.info(TOKEN, 1, 1, 0);
  assert.equal(r.ok, true);
  assert.deepEqual(r.bells, BOARD_BELLS);
});

test('boardInfo: 저장값이 깨져 있으면 bells 없이 나머지는 그대로 온다', () => {
  for (const bad of ['{깨짐', '[]', '{"v":9}', JSON.stringify({ v: 1, periods: [{ start: '10:00', end: '09:00' }] })]) {
    const t = open({ props: { BELL_SCHEDULE: bad } });
    const r = t.info();
    assert.deepEqual(r, { ok: true, configured: false, apiVersion: 1 }, bad);
  }
});

test('boardInfo: 속성 읽기가 던져도 boardInfo 전체는 실패하지 않는다', () => {
  const t = open();
  t.run('bell_.boardBells = () => { throw new Error("x"); }');
  assert.deepEqual(t.info(), { ok: true, configured: false, apiVersion: 1 });
});

test('boardInfo: 토큰이 틀리면 bells도 주지 않는다', () => {
  const t = open();
  t.save(GOOD_REQ());
  assert.deepEqual(t.info('0'.repeat(64)), { ok: false, error: 'bad_token' });
});

// ---------- 창 화면 ----------
const PAGE = readFileSync(new URL('../server/BellPage.html', import.meta.url), 'utf8');
const pageCode = (html) => html.replace(/<!--[\s\S]*?-->/g, '');
test('창은 서버를 bellSave·bellClear로만 부르고 밖으로 아무것도 보내지 않는다', () => {
  const html = pageCode(PAGE);
  const calls = [...html.matchAll(/\.(bell\w+)\(/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(calls)].sort(), ['bellClear', 'bellSave']);
  for (const banned of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'new Image', '<img', '<iframe', 'src=', 'http://', 'https://', 'innerHTML', 'eval(']) {
    assert.ok(!html.includes(banned), `${banned}가 있으면 안 된다`);
  }
});

// 창 화면 코드를 가짜 문서에서 돌려 입력→표→오류→저장을 확인한다
function mount(initial = '') {
  const t = open();
  t.run('menuBellSchedule()');
  let html = t.dialogs[0].output.content;
  if (initial) html = html.replace('<textarea id="initial" hidden></textarea>', `<textarea id="initial" hidden>${initial.replaceAll('"', '&quot;')}</textarea>`);
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const els = new Map();
  const make = (id = '') => {
    const e = { id, value: '', textContent: '', className: '', hidden: false, children: [], listeners: {}, attrs: {}, disabled: false,
      classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, toggle(c, on) { on ? this._s.add(c) : this._s.delete(c); }, contains(c) { return this._s.has(c); } },
      addEventListener(n, f) { (this.listeners[n] ??= []).push(f); }, setAttribute(k, v) { this.attrs[k] = v; },
      appendChild(c) { this.children.push(c); return c; } };
    Object.defineProperty(e, 'textContent', { get() { return this._t ?? ''; }, set(v) { this._t = v; if (v === '') this.children = []; } });
    return e;
  };
  const byId = (id) => { if (!els.has(id)) els.set(id, make(id)); return els.get(id); };
  // initial/defaults 칸은 서버가 끼운 글을 읽는다
  const textareaVal = (id) => { const m = new RegExp(`<textarea id="${id}" hidden>([^<]*)</textarea>`).exec(html); return m ? m[1].replaceAll('&quot;', '"').replaceAll('&#39;', "'") : ''; };
  byId('initial').value = textareaVal('initial');
  byId('defaults').value = textareaVal('defaults');
  const doc = {
    getElementById: byId,
    createElement: () => make(),
    querySelectorAll: (sel) => (sel === 'td.msg' ? [...els.values()].filter((e) => /^m-/.test(e.id)) : []),
  };
  const sent = [];
  const run = { withSuccessHandler(f) { this._ok = f; return this; }, withFailureHandler(f) { this._fail = f; return this; },
    bellSave(req) { sent.push(['save', plain(req)]); this._ok(t.save(req)); }, bellClear() { sent.push(['clear']); this._ok(t.clear()); } };
  const closed = [];
  const sandbox = { document: doc, google: { script: { run, host: { close: () => closed.push(1) } } }, JSON, String, Number, Object, Array, Math, isNaN, console };
  vm.createContext(sandbox);
  vm.runInContext(script[0], sandbox); // core 묶음
  vm.runInContext(script[1], sandbox); // 창 화면
  // 표의 칸은 화면 코드가 만든 input들이다: id가 없으니 aria-label(칸 이름)로 찾는다
  const cells = () => {
    const out = {};
    const walk = (e) => { if (e.attrs && e.attrs['aria-label']) out[e.attrs['aria-label']] = e; (e.children ?? []).forEach(walk); };
    walk(byId('rows'));
    return out;
  };
  const fire = (el, ev = 'input') => (el.listeners[ev] ?? []).forEach((f) => f({}));
  const type = (el, v) => { el.value = v; fire(el); };
  const rowMsgs = () => Object.fromEntries([...els.values()].filter((e) => /^m-/.test(e.id)).map((e) => [e.id, e.textContent]));
  return { t, byId, cells, fire, type, sent, closed, rowMsgs, sandbox };
}

test('창: 처음 열면 기본값이 들어가고 표가 바로 계산돼 있다', () => {
  const w = mount();
  assert.equal(w.byId('firstStart').value, '09:00');
  assert.equal(w.byId('lunchAfter').value, '4');
  const c = w.cells();
  assert.equal(c['p1.start'].value, '09:00');
  assert.equal(c['p6.end'].value, '14:40');
  assert.equal(c['lunch.start'].value, '12:10');
  assert.equal(c['lunch.end'].value, '13:10');
  assert.match(w.byId('state').textContent, /저장된 종 시간이 없습니다/);
});

test('창: 입력 칸을 바꾸면 표가 다시 계산된다', () => {
  const w = mount();
  w.type(w.byId('firstStart'), '08:40');
  w.type(w.byId('count'), '7');
  w.type(w.byId('lunchAfter'), '3');
  const c = w.cells();
  assert.equal(c['p1.start'].value, '08:40');
  assert.ok(c['p7.end'], '7교시까지');
  assert.ok(!c['p8.end']);
  assert.equal(c['lunch.start'].value, '11:00');
});

test('창: 입력 칸이 틀리면 그 칸 아래에 한국어 오류가 나오고 저장은 보내지 않는다', () => {
  const w = mount();
  w.type(w.byId('classMin'), '4a');
  assert.match(w.byId("e-classMin").textContent, /10~120분/);
  assert.ok(w.byId('classMin').classList.contains('bad'));
  w.fire(w.byId('save'), 'click');
  assert.equal(w.sent.length, 0);
  assert.match(w.byId('message').textContent, /입력 칸/);
  w.type(w.byId('classMin'), '40');
  assert.equal(w.byId('e-classMin').textContent, '');
});

test('창: 표를 직접 고쳐 겹치게 하면 그 줄 옆에 오류가 나오고, 고치면 사라진다', () => {
  const w = mount();
  w.type(w.cells()['p3.start'], '10:20');
  assert.match(w.rowMsgs()['m-p3'], /2교시가 끝나는 10:30 이후/);
  assert.ok(w.cells()['p3.start'].classList.contains('bad'));
  w.fire(w.byId('save'), 'click');
  assert.equal(w.sent.length, 0);
  w.type(w.cells()['p3.start'], '10:40');
  assert.equal(w.rowMsgs()['m-p3'], '');
});

test('창: 점심이 교시와 겹치면 점심 줄 옆에 오류가 나온다', () => {
  const w = mount();
  w.type(w.cells()['lunch.start'], '11:50');
  assert.match(w.rowMsgs()['m-lunch'], /4교시와 겹쳐요/);
});

test('창: 저장하면 직접 고친 표 값이 서버로 가고 저장했다는 안내가 나온다', () => {
  const w = mount();
  w.type(w.cells()['p2.start'], '9:55');
  w.type(w.cells()['p2.end'], '10:35');
  w.fire(w.byId('save'), 'click');
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0][1].periods[1].start, '09:55');
  assert.equal(w.sent[0][1].params.count, '6');
  assert.match(w.byId('state').textContent, /저장했습니다/);
  assert.equal(JSON.parse(w.t.props.BELL_SCHEDULE).periods[1].start, '09:55');
});

test('창: 저장된 값으로 열면 입력 칸·직접 고친 표가 그대로 보인다', () => {
  const first = mount();
  first.type(first.cells()['p5.start'], '13:20');
  first.type(first.cells()['p5.end'], '14:00');
  first.type(first.cells()['p6.start'], '14:10');
  first.type(first.cells()['p6.end'], '14:50');
  first.fire(first.byId('save'), 'click');
  const stored = JSON.parse(first.t.props.BELL_SCHEDULE);
  const again = mount(JSON.stringify({ params: stored.params, periods: stored.periods, lunch: stored.lunch }));
  assert.equal(again.byId('classMin').value, '40');
  assert.equal(again.cells()['p5.start'].value, '13:20');
  assert.equal(again.cells()['p6.end'].value, '14:50');
  assert.match(again.byId('state').textContent, /불러왔습니다/);
});

test('창: 입력 칸 값이 없는 저장값은 점심이 있던 자리(그 앞 교시 뒤)에 점심 줄을 둔다', () => {
  const w = mount(JSON.stringify({ params: null, periods: PERIODS, lunch: LUNCH }));
  assert.equal(w.cells()['lunch.start'].value, '12:10');
});

test('창: 초기화는 두 번 눌러야 지운다', () => {
  const w = mount();
  w.fire(w.byId('save'), 'click');
  assert.ok(w.t.props.BELL_SCHEDULE);
  w.fire(w.byId('clear'), 'click');
  assert.equal(w.sent.filter((s) => s[0] === 'clear').length, 0);
  assert.ok(w.t.props.BELL_SCHEDULE, '한 번으로는 지우지 않는다');
  w.fire(w.byId('clear'), 'click');
  assert.equal(w.t.props.BELL_SCHEDULE, undefined);
  assert.match(w.byId('state').textContent, /저장된 종 시간이 없습니다/);
});

test('창: 서버 오류(forbidden 등)는 한국어 문장으로 보인다', () => {
  const w = mount();
  w.t.save = () => ({ ok: false, error: 'forbidden' });
  w.fire(w.byId('save'), 'click');
  assert.match(w.byId('message').textContent, /편집자만/);
});

test('창: 닫기는 창만 닫는다', () => {
  const w = mount();
  w.fire(w.byId('close'), 'click');
  assert.equal(w.closed.length, 1);
});
