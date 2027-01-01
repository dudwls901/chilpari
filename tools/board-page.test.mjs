// 웹 보드 화면(server/BoardPage.html)과 doGet 길 안내를 시험한다.
// HTML의 스크립트를 가짜 화면 요소와 가짜 google.script.run으로 돌려, 화면이 하는 일을 확인한다.
// 실제 브라우저·보드에서 어떻게 보이는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setup, screenScripts } from './fake-apps-script.mjs';
import { EVENT_MAX } from '../core/board-view.js';

const PAGE = readFileSync(new URL('../server/BoardPage.html', import.meta.url), 'utf8');
const U1 = '3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b';
const U2 = '11111111-2222-4333-8444-555555555555';
const TOKEN = U1.replaceAll('-', '') + U2.replaceAll('-', ''); // 시험용 값(UUID 두 개를 이은 것)
const CODE = `https://script.google.com/macros/s/EXAMPLE/exec#${TOKEN}`;

// ---------- doGet ----------
test('doGet: 기본은 서버 상태 글자', () => {
  const t = setup();
  assert.equal(t.run('doGet()').text, 'chilpari server: ok');
  assert.equal(t.run('doGet({ parameter: {} })').text, 'chilpari server: ok');
  assert.equal(t.run("doGet({ parameter: { page: '모름' } })").text, 'chilpari server: ok');
});

test('doGet: ?page=board는 보드 화면을 내려 주고 core 묶음이 들어간다', () => {
  const t = setup();
  const out = t.run("doGet({ parameter: { page: 'board' } })");
  assert.equal(out.title, '칠팔이 보드');
  assert.equal(out.meta.viewport, 'width=device-width, initial-scale=1');
  assert.ok(out.content.includes('const boardUi_ ='));
  assert.ok(!out.content.includes('<?'), '풀리지 않은 템플릿 표시가 없다');
  assert.ok(!out.content.includes('include_'));
});

// ---------- 정적 검사: 보드 화면이 하면 안 되는 일 ----------
// PAGE는 파일 그대로(core 묶음 자리에 템플릿 표시만 있다), EXPANDED는 서버가 내려 주는 모양(core 묶음이 들어감)
const EXPANDED = setup().run("doGet({ parameter: { page: 'board' } })").content;
const scripts = screenScripts(EXPANDED);
const PAGE_SCRIPT = scripts.at(-1);

test('외부 주소·외부 자원·네트워크 API를 쓰지 않는다 (절대 규칙 2)', () => {
  assert.ok(!/https?:\/\//i.test(PAGE), '주소가 없다');
  for (const bad of ['<script src', '<link', '<img', '<iframe', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'eval(', 'new Function', 'innerHTML', 'document.write', 'import(']) {
    assert.ok(!PAGE.includes(bad), `${bad} 없음`);
  }
});

test('서버와의 통신은 boardPoll, boardReport, boardInfo와 QR 연결의 pairStart, pairClaim뿐이다', () => {
  const names = new Set([...PAGE_SCRIPT.matchAll(/google\.script\.run[\s\S]*?\.(boardPoll|boardReport|boardInfo|pairStart|pairClaim|pairInfo|pairDecide|sendCall|listClasses|listStudents|getCallStatuses|listNotices|saveNotices)\(/g)].map((m) => m[1]));
  assert.deepEqual([...names].sort(), ['boardInfo', 'boardPoll', 'boardReport', 'pairClaim', 'pairStart']);
});

test('연결 코드·토큰을 콘솔·주소·화면 글자에 남기지 않는다', () => {
  assert.ok(!/console\./.test(PAGE));
  // 예외는 데이터 이전 ②의 조각 넘겨받기 둘뿐: 맨 위 주소의 조각 읽기(google.script.url.getLocation)와 그 조각 지우기(google.script.history.replace)
  const rest = PAGE.replace(/google\.script\.url\.getLocation\(/g, '').replace(/google\.script\.history\.replace\(null, \{ page: 'board' \}, ''\)/g, '');
  assert.equal((PAGE.match(/google\.script\.url\.getLocation\(/g) || []).length, 1);
  assert.ok(!/location\.|history\./.test(rest));
  for (const line of PAGE_SCRIPT.split('\n')) {
    if (/textContent|innerText|\.title\s*=/.test(line)) assert.ok(!/token/i.test(line), `화면 글자에 토큰: ${line.trim()}`);
  }
  assert.ok(/id="code" type="password"/.test(PAGE), '입력은 가려서 받는다');
});

test('인라인 스크립트의 문법이 맞다', () => {
  for (const s of scripts) assert.doesNotThrow(() => new vm.Script(s));
});

// ---------- 가짜 화면 ----------
function makeDom() {
  const els = {};
  for (const m of PAGE.matchAll(/<(\w+)([^>]*?)\sid="([^"]+)"([^>]*)>/g)) {
    const attrs = `${m[2]} ${m[4]}`;
    els[m[3]] = {
      tag: m[1],
      hidden: /(^|\s)hidden(\s|$)/.test(attrs),
      disabled: /(^|\s)disabled(\s|$)/.test(attrs),
      value: (attrs.match(/value="([^"]*)"/) || [])[1] ?? '',
      _text: '',
      get textContent() { return this._text; },
      set textContent(v) { this._text = v; if (v === '') this.children = []; },
      children: [],
      appendChild(c) { this.children.push(c); },
      className: '',
      style: {},
      listeners: {},
      addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
      fire(type, evt = {}) { (this.listeners[type] ?? []).forEach((fn) => fn(evt)); },
    };
  }
  els.grade.value = '1';
  return els;
}

const CLOCK0 = Date.parse('2026-12-10T09:00:00.000Z');

const KO_LOCAL = { name: 'ko-local', lang: 'ko-KR', localService: true };
const KO_NET = { name: 'ko-net', lang: 'ko-KR', localService: false };
const EN_LOCAL = { name: 'en-local', lang: 'en-US', localService: true };

function openPage({ stored = null, storageFails = false, shown = null, theme = null, clock = { now: CLOCK0 }, voices = [EN_LOCAL, KO_NET, KO_LOCAL], bridge = null, pageScript = PAGE_SCRIPT, blur = true, webCrypto = globalThis.crypto, hash = null, storageInit = {} } = {}) {
  const els = makeDom();
  // QR 캔버스 가짜: 그린 사각형을 기록한다
  const qrOps = [];
  els['pair-qr'].getContext = () => ({ fillStyle: '', fillRect(x, y, w, h) { qrOps.push([this.fillStyle, x, y, w, h]); } });
  const storage = {};
  const root = { dataset: { lay: 'a', mode: 'dark' }, className: '' }; // <html>: 테마는 data-lay·data-mode, blur를 못 쓰면 noblur 글자
  if (stored) storage['chilpari.board'] = stored;
  if (theme) storage['chilpari.board.theme'] = theme;
  if (shown) storage['chilpari.board.shown'] = shown;
  Object.assign(storage, storageInit);
  const pending = []; // boardPoll: { args, ok(result), fail() }
  const infos = []; // boardInfo: { args, ok(result), fail() }
  const reports = []; // boardReport: { args, ok(result), fail() }
  const pairs = []; // pairStart·pairClaim: { name, args, ok(result), fail() }
  // 시험이 시계를 직접 움직일 수 있게 Date를 바꿔 끼운다
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(clock.now); }
    static now() { return clock.now; }
  }
  const timers = [];
  // 소리·음성 가짜: 알림음은 만든 소리를 기록하고 끝나는 것은 시험이 직접 알린다. 음성은 읽은 글을 기록한다.
  const audio = { oscillators: [], resumed: 0 };
  class FakeAudioContext {
    constructor() { this.currentTime = 0; this.destination = {}; }
    resume() { audio.resumed++; }
    createGain() { return { gain: { setValueAtTime() {} }, connect() {} }; }
    createOscillator() {
      const o = { frequency: { setValueAtTime() {} }, connect() {}, started: false, start() { o.started = true; }, stop() {}, onended: null };
      audio.oscillators.push(o);
      return o;
    }
  }
  const speech = { spoken: [], cancelled: 0, voices, synth: null };
  class FakeUtterance { constructor(text) { this.text = text; this.lang = ''; this.voice = null; this.onend = null; this.onerror = null; } }
  speech.synth = {
    getVoices: () => speech.voices,
    speak: (u) => speech.spoken.push(u),
    cancel: () => { speech.cancelled++; },
    onvoiceschanged: null,
  };
  const runAccess = { count: 0 };
  const runObj = {
    withSuccessHandler(okFn) {
      return {
        withFailureHandler(failFn) {
          return {
            boardPoll: (...args) => pending.push({ args, ok: okFn, fail: failFn }),
            boardInfo: (...args) => infos.push({ args, ok: okFn, fail: failFn }),
            pairStart: (...args) => pairs.push({ name: 'pairStart', args, ok: okFn, fail: failFn }),
            pairClaim: (...args) => pairs.push({ name: 'pairClaim', args, ok: okFn, fail: failFn }),
            // 보고를 보내는 순간 화면이 어떤 모습이었는지도 남긴다 (그린 뒤에 보고하는지 확인용)
            boardReport: (...args) => reports.push({ args, ok: okFn, fail: failFn, screen: { callHidden: els.call.hidden, title: els['call-title'].textContent } }),
          };
        },
      };
    },
  };
  const sandbox = {
    AudioContext: FakeAudioContext,
    speechSynthesis: speech.synth,
    SpeechSynthesisUtterance: FakeUtterance,
    CSS: { supports: () => blur },
    document: { documentElement: root, getElementById: (id) => els[id], createElement: (tag) => ({ tag, className: '', style: {}, _text: '', get textContent() { return this._text; }, set textContent(v) { this._text = v; if (v === '') this.children = []; }, children: [], appendChild(c) { this.children.push(c); }, listeners: {}, addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }, fire(type, evt = {}) { (this.listeners[type] ?? []).forEach((fn) => fn(evt)); } }) },
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => { if (storageFails) throw new Error('quota'); storage[k] = v; },
    },
    window: bridge ? { ChilpariBoardBridge: bridge.api(els) } : {}, // 브라우저에는 window가 있다. 앱 모드 표지는 다리 객체뿐이다
    google: { script: { get run() { runAccess.count++; return runObj; } } }, // 건드린 횟수를 센다 (앱 모드에서는 0이어야 한다)
    setTimeout: (fn, ms) => { timers.push({ fn, ms, kind: 'timeout' }); return timers.length; },
    clearTimeout: () => {},
    setInterval: (fn, ms) => { timers.push({ fn, ms, kind: 'interval' }); return timers.length; },
    Date: FakeDate,
    Uint8Array,
  };
  if (webCrypto) sandbox.crypto = webCrypto;
  const history = [];
  if (hash !== null) { // 구글 웹앱의 맨 위 주소 조각(데이터 이전 ②의 넘겨받기)
    sandbox.google.script.url = { getLocation: (cb) => cb({ hash, parameter: { page: 'board' } }) };
    sandbox.google.script.history = { replace: (...args) => history.push(args) };
  }
  vm.createContext(sandbox);
  vm.runInContext(scripts[0], sandbox);
  vm.runInContext(pageScript, sandbox);
  return { els, root, storage, pending, infos, reports, pairs, qrOps, timers, sandbox, clock, audio, speech, runAccess, bridge, history };
}
const saved = (grade = 2, klass = 5) => JSON.stringify({ v: 1, token: TOKEN, grade, class: klass });

test('저장된 설정이 없으면 연결 설정(B1)이 먼저 보이고 저장 버튼은 꺼져 있다', () => {
  const p = openPage();
  assert.equal(p.els.settings.hidden, false);
  assert.equal(p.els.standby.hidden, true);
  assert.equal(p.els['save-btn'].disabled, true);
  assert.equal(p.els['saved-hint'].hidden, true);
  assert.equal(p.els['cancel-btn'].hidden, true);
  assert.equal(p.pending.length, 0, '설정 전에는 서버를 부르지 않는다');
});

test('저장된 설정이 있으면 곧바로 대기 화면(B2)이고 반 이름이 보인다', () => {
  const p = openPage({ stored: saved(2, 5) });
  assert.equal(p.els.standby.hidden, false);
  assert.equal(p.els.settings.hidden, true);
  assert.equal(p.els['class-name'].textContent, '2학년 5반');
  assert.match(p.els.clock.textContent, /^\d\d:\d\d$/);
  assert.equal(p.pending.length, 1);
  assert.deepEqual(p.pending[0].args, [TOKEN, 2, 5, 0]);
});

test('저장된 설정이 깨져 있으면 B1로 간다', () => {
  assert.equal(openPage({ stored: '{깨짐' }).els.settings.hidden, false);
  assert.equal(openPage({ stored: JSON.stringify({ v: 1, token: 'x', grade: 1, class: 1 }) }).els.settings.hidden, false);
});

test('연결 테스트 → 통과해야 저장 가능 → 저장하면 코드 입력칸이 비고 대기 화면으로', () => {
  const p = openPage();
  p.els.code.value = CODE; p.els.grade.value = '1'; p.els.klass.value = '3';
  p.els['test-btn'].fire('click');
  assert.deepEqual(p.pending[0].args, [TOKEN, 1, 3, 0]);
  assert.equal(p.els['save-btn'].disabled, true, '결과가 오기 전엔 저장할 수 없다');
  p.pending[0].ok({ ok: true, calls: [], cursor: 0 });
  assert.equal(p.els.message.textContent, '연결되었습니다.');
  assert.equal(p.els['save-btn'].disabled, false);
  p.els['save-btn'].fire('click');
  assert.equal(p.els.code.value, '', '입력칸에서 코드가 지워진다');
  assert.equal(p.els.standby.hidden, false);
  assert.deepEqual(JSON.parse(p.storage['chilpari.board']), { v: 1, token: TOKEN, grade: 1, class: 3 });
  assert.ok(!p.storage['chilpari.board'].includes('script.google.com'));
});

test('연결 테스트 실패: 코드가 틀리면 안내하고 저장할 수 없다', () => {
  const p = openPage();
  p.els.code.value = CODE;
  p.els['test-btn'].fire('click');
  p.pending[0].ok({ ok: false, error: 'bad_token' });
  assert.match(p.els.message.textContent, /연결 코드가 맞지 않습니다/);
  assert.equal(p.els.message.className, 'bad');
  assert.equal(p.els['save-btn'].disabled, true);
  p.els['save-btn'].fire('click');
  assert.equal(p.els.settings.hidden, false, '저장되지 않는다');
  assert.equal(p.storage['chilpari.board'], undefined);
});

test('연결 테스트: 서버에 닿지 않으면 안내한다', () => {
  const p = openPage();
  p.els.code.value = CODE;
  p.els['test-btn'].fire('click');
  p.pending[0].fail();
  assert.match(p.els.message.textContent, /서버에 닿지 않았습니다/);
  assert.equal(p.els['test-btn'].disabled, false, '다시 눌러 볼 수 있다');
});

for (const [name, code, grade, klass, expected] of [
  ['엉터리 코드', '엉터리', '1', '1', /연결 코드 모양이 맞지 않습니다/],
  ['코드 없음', '', '1', '1', /연결 코드 모양이 맞지 않습니다/],
  ['반이 0', CODE, '1', '0', /반을 확인하세요/],
  ['반이 비어 있음', CODE, '1', '', /반을 확인하세요/],
]) {
  test(`연결 테스트: ${name} → 서버를 부르지 않고 안내`, () => {
    const p = openPage();
    p.els.code.value = code; p.els.grade.value = grade; p.els.klass.value = klass;
    p.els['test-btn'].fire('click');
    assert.equal(p.pending.length, 0);
    assert.match(p.els.message.textContent, expected);
  });
}

test('테스트를 통과한 뒤 입력을 바꾸면 다시 테스트해야 한다', () => {
  const p = openPage();
  p.els.code.value = CODE;
  p.els['test-btn'].fire('click');
  p.pending[0].ok({ ok: true, calls: [], cursor: 0 });
  assert.equal(p.els['save-btn'].disabled, false);
  p.els.klass.value = '7'; p.els.klass.fire('input');
  assert.equal(p.els['save-btn'].disabled, true);
  p.els['save-btn'].fire('click');
  assert.equal(p.els.settings.hidden, false);
});

test('저장 소가 막혀 있어도 대기 화면으로 가고, 매번 입력해야 한다고 알린다', () => {
  const p = openPage({ storageFails: true });
  p.els.code.value = CODE;
  p.els['test-btn'].fire('click');
  p.pending[0].ok({ ok: true, calls: [], cursor: 0 });
  p.els['save-btn'].fire('click');
  assert.equal(p.els.standby.hidden, false);
  assert.match(p.els.note.textContent, /저장하지 못합니다/);
  assert.equal(p.storage['chilpari.board'], undefined);
});

test('폴링은 직렬이다: 응답이 오기 전에는 다음 폴링을 하지 않고, 응답 뒤에 예약한다', () => {
  const p = openPage({ stored: saved() });
  assert.equal(p.pending.length, 1);
  const before = p.timers.filter((t) => t.kind === 'timeout').length;
  p.pending[0].ok({ ok: true, calls: [], cursor: 7 });
  const t = p.timers.filter((x) => x.kind === 'timeout');
  assert.equal(t.length, before + 1);
  assert.ok(t.at(-1).ms >= 0 && t.at(-1).ms <= 3000);
  assert.equal(p.pending.length, 1, '예약된 시간이 되기 전엔 부르지 않는다');
  t.at(-1).fn();
  assert.equal(p.pending.length, 2);
  assert.deepEqual(p.pending[1].args, [TOKEN, 2, 5, 7], '받은 커서를 쓴다');
});

test('대기 화면: 성공하면 연결됨과 마지막 확인 시각, 실패가 쌓이면 끊김과 안내', () => {
  const p = openPage({ stored: saved() });
  p.pending[0].ok({ ok: true, calls: [], cursor: 0 });
  assert.match(p.els.status.textContent, /^● 연결됨  \(마지막 확인 \d\d:\d\d:\d\d\)$/);
  const next = () => p.timers.filter((t) => t.kind === 'timeout').at(-1).fn();
  next(); p.pending.at(-1).fail();
  assert.match(p.els.note.textContent, /서버에 닿지 않습니다/);
  next(); p.pending.at(-1).fail();
  assert.match(p.els.status.textContent, /^○ 끊김/);
  assert.equal(p.els.status.className, 'bad');
  next(); p.pending.at(-1).ok({ ok: true, calls: [], cursor: 0 });
  assert.match(p.els.status.textContent, /^● 연결됨/);
  assert.equal(p.els.note.textContent, '');
});

test('대기 화면: 서버가 연결 코드를 거부하면 이유를 알린다', () => {
  const p = openPage({ stored: saved() });
  p.pending[0].ok({ ok: false, error: 'bad_token' });
  assert.match(p.els.note.textContent, /연결 코드가 맞지 않습니다/);
  assert.match(p.els.status.textContent, /^○ 끊김/);
});

test('⚙️: 설정 화면으로 가고 폴링이 멈추며, 저장된 코드는 가려서만 보인다', () => {
  const p = openPage({ stored: saved(2, 5) });
  p.els.gear.fire('click');
  assert.equal(p.els.settings.hidden, false);
  assert.equal(p.els['saved-hint'].hidden, false);
  assert.equal(p.els.masked.textContent, '●●●●●●●●');
  assert.equal(p.els.code.value, '');
  assert.equal(p.els.grade.value, '2');
  assert.equal(p.els.klass.value, '5');
  assert.equal(p.els['cancel-btn'].hidden, false);
  const n = p.pending.length;
  p.pending[0].ok({ ok: true, calls: [], cursor: 0 }); // 늦게 온 응답
  p.timers.filter((t) => t.kind === 'timeout').forEach((t) => t.fn());
  assert.equal(p.pending.length, n, '설정 화면에서는 폴링하지 않는다');
});

test('⚙️ 뒤 코드를 비워 둔 채 반만 바꿔 테스트하면 저장된 토큰을 쓴다', () => {
  const p = openPage({ stored: saved(2, 5) });
  p.els.gear.fire('click');
  p.els.klass.value = '6';
  p.els['test-btn'].fire('click');
  assert.deepEqual(p.pending.at(-1).args, [TOKEN, 2, 6, 0]);
  p.pending.at(-1).ok({ ok: true, calls: [], cursor: 0 });
  p.els['save-btn'].fire('click');
  assert.equal(JSON.parse(p.storage['chilpari.board']).class, 6);
  assert.equal(JSON.parse(p.storage['chilpari.board']).token, TOKEN);
});

test('⚙️ 뒤 취소하면 이전 설정으로 대기 화면에 돌아간다', () => {
  const p = openPage({ stored: saved(2, 5) });
  p.els.gear.fire('click');
  p.els['cancel-btn'].fire('click');
  assert.equal(p.els.standby.hidden, false);
  assert.equal(p.els['class-name'].textContent, '2학년 5반');
});

test('화면 글자 어디에도 토큰이 나오지 않는다', () => {
  const p = openPage({ stored: saved() });
  p.pending[0].ok({ ok: false, error: 'bad_token' });
  p.els.gear.fire('click');
  for (const [id, el] of Object.entries(p.els)) {
    assert.ok(!String(el.textContent).includes(TOKEN) && !String(el.value).includes(TOKEN), id);
  }
});

// ---------- B3 호출 화면 ----------
const iso = (ms) => new Date(ms).toISOString();
const callOf = (seq, patch = {}) => ({ id: String(seq).padStart(32, 'a'), seq, type: 'STUDENT', number: 3, name: '별하율', message: '준비물', place: '과학실', expiresAt: iso(CLOCK0 + 600000), ...patch });
// 가장 최근의 폴링에 응답한다
const answer = (p, calls, extra = {}) => p.pending.at(-1).ok({ ok: true, calls, cursor: Math.max(0, ...calls.map((c) => c.seq)), serverTime: iso(p.clock.now), ...extra });
const nextPoll = (p) => p.timers.filter((t) => t.kind === 'timeout').at(-1).fn();
const stepTimer = (p) => p.timers.filter((t) => t.kind === 'interval').at(-1).fn(); // 마지막으로 등록된 반복 = step
const wait = (p, ms) => { p.clock.now += ms; stepTimer(p); };

test('호출을 받으면 수신을 보고하고, 화면에 띄운 뒤 표시 시도를 보고한다 (순서대로)', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1)]);
  assert.equal(p.els.call.hidden, false);
  assert.equal(p.els.standby.hidden, true);
  assert.equal(p.els['call-title'].textContent, '3번 별하율');
  assert.equal(p.els['call-place'].textContent, '장소: 과학실');
  assert.equal(p.els['call-message'].textContent, '준비물');
  assert.deepEqual(p.reports.map((r) => r.args.slice(1)), [[callOf(1).id, 'RECEIVED', ''], [callOf(1).id, 'DISPLAYED', 'UNKNOWN']]);
  assert.ok(p.reports.every((r) => r.args[0] === TOKEN));
});

test('반 전체 호출은 반 이름을 크게 보여 준다', () => {
  const p = openPage({ stored: saved(2, 4) });
  answer(p, [callOf(1, { type: 'CLASS', number: null, name: '', message: '', place: '' })]);
  assert.equal(p.els['call-title'].textContent, '2학년 4반');
  assert.equal(p.els['call-place'].textContent, '');
  assert.equal(p.els['call-message'].textContent, '');
});

test('만료된 호출은 띄우지도 보고하지도 않는다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1, { expiresAt: iso(CLOCK0 - 1000) })]);
  assert.equal(p.els.call.hidden, true);
  assert.equal(p.reports.length, 0);
});

test('서버 시계 기준으로 만료를 판단한다 (기기 시계가 틀려도)', () => {
  // 기기 시계는 09:00, 서버는 10:00. 호출은 09:30에 만료 → 서버 기준으로 이미 만료
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1, { expiresAt: iso(CLOCK0 + 30 * 60000) })], { serverTime: iso(CLOCK0 + 3600000) });
  assert.equal(p.els.call.hidden, true);
  assert.equal(p.reports.length, 0);
  // 기기 시계가 서버보다 1시간 빠른 경우: 기기 기준으로는 만료됐지만 서버 기준으로는 유효
  const q = openPage({ stored: saved(1, 1), clock: { now: CLOCK0 + 3600000 } });
  answer(q, [callOf(1, { expiresAt: iso(CLOCK0 + 600000) })], { serverTime: iso(CLOCK0) });
  assert.equal(q.els.call.hidden, false);
});

test('화면을 터치하면 호출 화면만 닫히고 서버에는 아무것도 보내지 않는다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1)]);
  const before = p.reports.length;
  p.els.call.fire('click');
  assert.equal(p.els.call.hidden, true);
  assert.equal(p.els.standby.hidden, false);
  assert.equal(p.reports.length, before);
});

test('자동 닫힘: 20초 뒤 화면만 닫히고 서버에는 보고하지 않는다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1)]);
  const before = p.reports.length;
  wait(p, 19000);
  assert.equal(p.els.call.hidden, false);
  wait(p, 1000);
  assert.equal(p.els.call.hidden, true);
  assert.equal(p.reports.length, before);
});

test('남은 시간 막대가 줄어든다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1)]);
  assert.equal(p.els['call-bar-fill'].style.width, '100%');
  wait(p, 10000);
  assert.equal(p.els['call-bar-fill'].style.width, '50%');
});

test('호출 여러 건: 하나씩 순서대로, 대기 건수가 보인다. 표시 시도는 띄울 때마다 보고한다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(2, { name: '숲서윤', number: 2 }), callOf(1)]);
  assert.equal(p.els['call-title'].textContent, '3번 별하율');
  assert.equal(p.els['call-waiting'].textContent, '다음 호출 1건 대기 중');
  assert.equal(p.reports.filter((r) => r.args[2] === 'DISPLAYED').length, 1, '아직 첫 호출만 띄웠다');
  wait(p, 20000);
  assert.equal(p.els['call-title'].textContent, '2번 숲서윤');
  assert.equal(p.els['call-waiting'].textContent, '');
  assert.deepEqual(p.reports.filter((r) => r.args[2] === 'DISPLAYED').map((r) => r.args[1]), [callOf(1).id, callOf(2).id]);
  wait(p, 20000);
  assert.equal(p.els.call.hidden, true);
});

test('같은 호출을 다시 받아도 한 번만 띄우고 한 번만 보고한다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1)]);
  nextPoll(p);
  answer(p, [callOf(1)]);
  assert.equal(p.reports.filter((r) => r.args[2] === 'RECEIVED').length, 1);
  assert.equal(p.reports.filter((r) => r.args[2] === 'DISPLAYED').length, 1);
});

test('띄운 순번을 저장하고, 다시 열면 그 순번부터 이어 받는다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1), callOf(2)]);
  assert.deepEqual(JSON.parse(p.storage['chilpari.board.shown']), { v: 1, grade: 1, class: 1, seq: 1 }, '띄운 것까지만');
  const q = openPage({ stored: saved(1, 1), shown: p.storage['chilpari.board.shown'] });
  assert.deepEqual(q.pending[0].args, [TOKEN, 1, 1, 1], '기억한 순번이 커서');
  answer(q, [callOf(1), callOf(2)]);
  assert.equal(q.els['call-title'].textContent, '3번 별하율');
  assert.deepEqual(q.reports.map((r) => r.args[1]).filter((v, i, a) => a.indexOf(v) === i), [callOf(2).id], '이미 띄운 1번은 다시 보고하지 않는다');
});

test('다른 반으로 바꾸면 이전 반의 순번은 쓰지 않는다', () => {
  const shown = JSON.stringify({ v: 1, grade: 1, class: 1, seq: 9 });
  const p = openPage({ stored: saved(2, 2), shown });
  assert.deepEqual(p.pending[0].args, [TOKEN, 2, 2, 0]);
});

test('보고 통신이 실패하면 다시 시도하고, 서버가 거부하면 포기한다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1)]);
  assert.equal(p.reports.length, 2);
  p.reports[0].fail();
  const retry = p.timers.filter((t) => t.kind === 'timeout').at(-1);
  assert.equal(retry.ms, 2000);
  retry.fn();
  assert.equal(p.reports.length, 3);
  assert.deepEqual(p.reports[2].args.slice(1), p.reports[0].args.slice(1), '같은 보고를 다시 보낸다');
  const timersBefore = p.timers.length;
  p.reports[1].ok({ ok: false, error: 'expired' });
  assert.equal(p.timers.length, timersBefore, '만료 거부는 다시 보내지 않는다');
});

test('보고 재시도는 3번까지', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1)]);
  for (let i = 0; i < 5; i++) {
    const last = p.reports.filter((r) => r.args[2] === 'RECEIVED').at(-1);
    last.fail();
    const t = p.timers.filter((x) => x.kind === 'timeout').at(-1);
    if (t.ms >= 2000 && t.ms <= 4000 && p.reports.filter((r) => r.args[2] === 'RECEIVED').length < 3) t.fn();
  }
  assert.equal(p.reports.filter((r) => r.args[2] === 'RECEIVED').length, 3);
});

test('⚙️로 설정에 들어가면 호출 화면이 사라지고 큐가 비워진다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1), callOf(2)]);
  p.els.gear.fire('click');
  assert.equal(p.els.call.hidden, true);
  assert.equal(p.els.settings.hidden, false);
  wait(p, 25000);
  assert.equal(p.els.call.hidden, true, '설정 화면에서는 다음 호출을 띄우지 않는다');
});

test('안내: 연결 코드 모양이 틀리면 모양이 맞지 않는다고 말한다', () => {
  const p = openPage();
  p.els.code.value = '엉터리';
  p.els['test-btn'].fire('click');
  assert.match(p.els.message.textContent, /모양이 맞지 않습니다/);
  assert.equal(p.pending.length, 0);
});

test('호출 화면 글자에 토큰이 나오지 않는다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1)]);
  for (const [id, el] of Object.entries(p.els)) assert.ok(!String(el.textContent).includes(TOKEN), id);
});

test('표시 시도 보고는 호출을 화면에 그린 뒤에만 보낸다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1)]);
  const displayed = p.reports.find((r) => r.args[2] === 'DISPLAYED');
  assert.deepEqual(displayed.screen, { callHidden: false, title: '3번 별하율' });
});

// ---- 순번이 뒤로 간 경우: 호출 시트가 비워졌다 (실제 시험에서 보드가 조용해진 일) ----
test('서버의 마지막 순번이 기억한 순번보다 작으면 기억을 버리고 처음부터 받아 새 호출을 띄운다', () => {
  const p = openPage({ stored: saved(1, 1), shown: JSON.stringify({ v: 1, grade: 1, class: 1, seq: 17 }) });
  assert.equal(p.pending[0].args[3], 17, '처음에는 기억한 순번부터 요청한다');
  answer(p, [], { cursor: 17, lastSeq: 9 }); // 시트는 9번까지만 있다
  assert.equal(JSON.parse(p.storage['chilpari.board.shown']).seq, 0, '기억한 순번을 지운다');
  nextPoll(p);
  assert.equal(p.pending.at(-1).args[3], 0, '다음 요청은 처음부터');
  answer(p, [callOf(8)], { lastSeq: 9 });
  assert.equal(p.els.call.hidden, false, '순번 8 호출이 뜬다');
});

test('서버 순번이 기억한 순번 이상이면 기억을 지우지 않는다', () => {
  const p = openPage({ stored: saved(1, 1), shown: JSON.stringify({ v: 1, grade: 1, class: 1, seq: 5 }) });
  answer(p, [], { cursor: 5, lastSeq: 5 });
  assert.equal(JSON.parse(p.storage['chilpari.board.shown']).seq, 5);
  nextPoll(p);
  assert.equal(p.pending.at(-1).args[3], 5);
});

test('서버가 lastSeq를 주지 않으면(null) 기억을 지우지 않는다', () => {
  const p = openPage({ stored: saved(1, 1), shown: JSON.stringify({ v: 1, grade: 1, class: 1, seq: 5 }) });
  answer(p, [], { cursor: 5, lastSeq: null });
  assert.equal(JSON.parse(p.storage['chilpari.board.shown']).seq, 5);
});

// ---- 소리와 음성 (#23) ----
const startSound = (p) => p.els['sound-btn'].fire('click');
const finishBeep = (p) => p.audio.oscillators.filter((o) => o.started && o.onended).at(-1).onended();
const speakingNow = (p) => p.speech.spoken.filter((u) => u.onend);

test('[시작하기]를 누르기 전에는 호출이 떠도 소리가 나지 않는다', () => {
  const p = openPage({ stored: saved(1, 2) });
  assert.equal(p.els['sound-btn'].hidden, false);
  answer(p, [callOf(1)]);
  assert.equal(p.els.call.hidden, false);
  assert.equal(p.audio.oscillators.length, 0);
  assert.equal(p.speech.spoken.length, 0);
});

test('[시작하기]를 누르면 버튼이 사라지고 확인용 알림음이 난다', () => {
  const p = openPage({ stored: saved(1, 2) });
  startSound(p);
  assert.equal(p.els['sound-btn'].hidden, true);
  assert.equal(p.audio.resumed, 1);
  assert.equal(p.audio.oscillators.length, 1);
  assert.equal(p.els['sound-note'].textContent, '');
});

test('호출이 뜨면 알림음 뒤에 기기의 한국어 음성으로 문장을 ALERT_REPEAT(2)번 읽는다', () => {
  const p = openPage({ stored: saved(1, 2) });
  startSound(p);
  const before = p.audio.oscillators.length;
  const spokenBefore = p.speech.spoken.length; // 시작할 때 넣는 빈 문장(소리 잠금 해제)
  answer(p, [callOf(1, { place: '과학실' })]);
  assert.equal(p.audio.oscillators.length, before + 1, '알림음');
  assert.equal(p.speech.spoken.length, spokenBefore, '알림음이 끝나기 전에는 읽지 않는다');
  finishBeep(p);
  const first = p.speech.spoken.at(-1);
  assert.equal(first.text, '별하율 학생, 과학실로 오세요. 준비물');
  assert.equal(first.lang, 'ko-KR');
  assert.equal(first.voice.name, 'ko-local', '네트워크 음성이 아니라 기기 음성');
  first.onend();
  const second = p.speech.spoken.at(-1);
  assert.notEqual(second, first);
  assert.equal(second.text, first.text);
  second.onend();
  assert.equal(p.speech.spoken.length, spokenBefore + 2, '두 번만 읽는다');
});

test('교사가 입력한 메시지를 그대로 읽는다(2026-12-30 사용자 결정)', () => {
  const p = openPage({ stored: saved(1, 2) });
  startSound(p);
  answer(p, [callOf(1, { type: 'CLASS', number: null, name: '', message: '실험복 입고 오세요', place: '' })]);
  finishBeep(p);
  assert.equal(p.speech.spoken.at(-1).text, '1학년 2반. 실험복 입고 오세요');
});

test('음성이 나오는 동안에는 자동 닫힘 시간이 지나도 닫지 않고, 끝나면 닫는다', () => {
  const p = openPage({ stored: saved(1, 2) });
  startSound(p);
  answer(p, [callOf(1)]);
  finishBeep(p);
  wait(p, 21000);
  assert.equal(p.els.call.hidden, false, '읽는 중에는 닫지 않는다');
  p.speech.spoken.at(-1).onend();
  p.speech.spoken.at(-1).onend();
  wait(p, 500);
  assert.equal(p.els.call.hidden, true);
});

test('음성이 끝났다는 알림이 오지 않아도 30초 뒤에는 닫는다', () => {
  const p = openPage({ stored: saved(1, 2) });
  startSound(p);
  answer(p, [callOf(1)]);
  finishBeep(p);
  wait(p, 29000);
  assert.equal(p.els.call.hidden, false);
  wait(p, 2000);
  assert.equal(p.els.call.hidden, true);
});

test('음성 오류가 나면 읽기를 멈추고 자동 닫힘이 다시 동작한다', () => {
  const p = openPage({ stored: saved(1, 2) });
  startSound(p);
  answer(p, [callOf(1)]);
  finishBeep(p);
  p.speech.spoken.at(-1).onerror();
  wait(p, 21000);
  assert.equal(p.els.call.hidden, true);
});

test('터치하면 읽던 음성을 멈추고 닫는다 (서버 보고는 늘지 않는다)', () => {
  const p = openPage({ stored: saved(1, 2) });
  startSound(p);
  answer(p, [callOf(1)]);
  finishBeep(p);
  const cancelled = p.speech.cancelled;
  const reports = p.reports.length;
  p.els.call.fire('click');
  assert.equal(p.speech.cancelled, cancelled + 1);
  assert.equal(p.els.call.hidden, true);
  assert.equal(p.reports.length, reports);
  const spoken = p.speech.spoken.length;
  p.speech.spoken.at(-1).onend(); // 멈춘 뒤 늦게 온 끝 알림은 무시한다
  assert.equal(p.speech.spoken.length, spoken);
});

test('설정 화면으로 가면 음성을 멈춘다', () => {
  const p = openPage({ stored: saved(1, 2) });
  startSound(p);
  answer(p, [callOf(1)]);
  finishBeep(p);
  const cancelled = p.speech.cancelled;
  p.els.gear.fire('click');
  assert.ok(p.speech.cancelled > cancelled);
});

test('한국어 기기 음성이 없으면 알림음만 내고 안내한다 (네트워크 한국어 음성은 쓰지 않는다)', () => {
  const p = openPage({ stored: saved(1, 2), voices: [EN_LOCAL, KO_NET] });
  startSound(p);
  assert.match(p.els['sound-note'].textContent, /한국어 음성이 없어 이름을 읽지 못합니다 · 진단에서 확인/);
  assert.equal(p.els['sound-note'].className, 'warn');
  const spoken = p.speech.spoken.length;
  answer(p, [callOf(1)]);
  finishBeep(p);
  assert.equal(p.speech.spoken.length, spoken, '아무것도 읽지 않는다');
  wait(p, 21000);
  assert.equal(p.els.call.hidden, true, '음성이 없으니 자동 닫힘이 막히지 않는다');
});

test('웹 모드: 한국어 음성이 없으면 진단에 고치는 순서(안드로이드 + 윈도우 PC), 있으면 숨긴다', () => {
  const p = openPage({ stored: saved(1, 2), voices: [EN_LOCAL, KO_NET] });
  startSound(p);
  p.els['diag-btn'].fire('click');
  assert.equal(p.els['diag-voice'].hidden, false);
  assert.match(p.els['diag-voice'].textContent, /Speech Services by Google/);
  assert.match(p.els['diag-voice'].textContent, /윈도우 PC면/);
  assert.match(p.els['diag-voice'].textContent, /바깥 음성 서비스로 보내지 않습니다/);
  const q = openPage({ stored: saved(1, 2), voices: [KO_LOCAL] });
  startSound(q);
  q.els['diag-btn'].fire('click');
  assert.equal(q.els['diag-voice'].hidden, true);
  assert.equal(q.els['sound-note'].textContent, '');
});

test('음성 목록이 늦게 채워지면 그때 한국어 음성을 잡고 안내를 지운다', () => {
  const p = openPage({ stored: saved(1, 2), voices: [] });
  startSound(p);
  assert.match(p.els['sound-note'].textContent, /한국어 음성이 없어/);
  p.speech.voices = [KO_LOCAL];
  p.speech.synth.onvoiceschanged();
  assert.equal(p.els['sound-note'].textContent, '');
  answer(p, [callOf(1)]);
  finishBeep(p);
  assert.equal(p.speech.spoken.at(-1).voice.name, 'ko-local');
});

test('소리 기능이 없는 브라우저에서도 호출 화면은 정상으로 동작한다', () => {
  const p = openPage({ stored: saved(1, 2) });
  p.sandbox.AudioContext = undefined;
  p.sandbox.speechSynthesis = undefined;
  startSound(p);
  answer(p, [callOf(1)]);
  assert.equal(p.els.call.hidden, false);
  wait(p, 21000);
  assert.equal(p.els.call.hidden, true);
});

test('다음 호출이 뜨면 앞 호출의 음성은 멈추고 새 호출을 읽는다', () => {
  const p = openPage({ stored: saved(1, 2) });
  startSound(p);
  answer(p, [callOf(1, { name: '가가' })]);
  finishBeep(p);
  p.els.call.fire('click');
  answer(p, [callOf(2, { name: '나나' })]);
  finishBeep(p);
  assert.match(p.speech.spoken.at(-1).text, /^나나 학생/);
});

test('소리 코드는 외부로 문장을 보내지 않는다 (기기 안 음성만)', () => {
  assert.ok(PAGE.includes('speechSynthesis'));
  assert.ok(!/SpeechRecognition|MediaRecorder|getUserMedia|new Audio\(|\.mp3|\.wav/.test(PAGE), '녹음·외부 음원 없음');
});

test('띄운 적이 없어도 읽은 위치(cursor)가 서버 순번보다 크면 처음부터 다시 받는다 (실제 시험에서 보드가 조용해진 일)', () => {
  const p = openPage({ stored: saved(1, 1) }); // 기억한 순번은 0
  answer(p, [], { cursor: 17, lastSeq: 17 });   // 시트에 17번까지 있었고 보드는 17까지 읽었다
  nextPoll(p);
  assert.equal(p.pending.at(-1).args[3], 17);
  answer(p, [], { cursor: 17, lastSeq: 3 });    // 시트를 비운 뒤 새 호출은 3번부터 다시 시작했다
  nextPoll(p);
  assert.equal(p.pending.at(-1).args[3], 0, '읽은 위치를 버리고 처음부터');
  answer(p, [callOf(3)], { lastSeq: 3 });
  assert.equal(p.els.call.hidden, false, '새 3번 호출이 뜬다');
});

// ---- B4 진단 (#24) ----
const openDiag = (p) => p.els['diag-btn'].fire('click');
const flush = () => new Promise((r) => setImmediate(r));

test('[진단] 버튼으로 진단 화면을 열고 [닫기]로 대기 화면으로 돌아온다', () => {
  const p = openPage({ stored: saved(2, 5) });
  assert.equal(p.els.standby.hidden, false);
  openDiag(p);
  assert.equal(p.els.diag.hidden, false);
  assert.equal(p.els.standby.hidden, true);
  assert.match(p.els['diag-report'].value, /반: 2학년 5반/);
  p.els['diag-close-btn'].fire('click');
  assert.equal(p.els.diag.hidden, true);
  assert.equal(p.els.standby.hidden, false);
});

test('진단 화면: 폴링 성공·실패와 응답 시간, 마지막 수신 호출ID가 기록된다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, []);
  p.clock.now += 3000; nextPoll(p);
  p.pending.at(-1).ok({ ok: false, error: 'bad_token' });
  p.clock.now += 3000; nextPoll(p);
  p.pending.at(-1).fail();
  p.clock.now += 3000; nextPoll(p);
  answer(p, [callOf(1)]);
  openDiag(p);
  const r = p.els['diag-report'].value;
  assert.match(r, /폴링 횟수: 성공 2번, 실패 2번/);
  assert.match(r, /마지막 수신 호출ID: aaaaaaaa\n/, '호출ID의 앞 8자 (시험 호출ID는 a로 채운 값)');
  assert.match(r, /마지막 실패: .*, network/);
});

test('진단 리포트에는 연결 코드·토큰·학생 이름·메시지·장소가 들어가지 않는다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1, { name: '봄지아', message: '비밀 준비물', place: '비밀 교실' })]);
  openDiag(p);
  const r = p.els['diag-report'].value;
  for (const secret of [TOKEN, '봄지아', '비밀 준비물', '비밀 교실', 'script.google.com']) assert.ok(!r.includes(secret), `리포트에 ${secret}`);
});

test('[소리 테스트]: 소리가 꺼져 있으면 켜고 알림음을 낸다', () => {
  const p = openPage({ stored: saved(1, 1) });
  openDiag(p);
  assert.match(p.els['diag-report'].value, /소리: 꺼짐/);
  p.els['diag-sound-btn'].fire('click');
  assert.equal(p.els['sound-btn'].hidden, true, '[시작하기]와 같은 효과');
  assert.ok(p.audio.oscillators.length >= 1);
  assert.match(p.els['diag-msg'].textContent, /알림음을 냈습니다/);
  assert.match(p.els['diag-report'].value, /소리: 켜짐/);
  const before = p.audio.oscillators.length;
  p.els['diag-sound-btn'].fire('click');
  assert.equal(p.audio.oscillators.length, before + 1, '다시 누르면 또 낸다');
});

test('[음성 테스트]: 기기 한국어 음성으로 가명 문장을 읽는다', () => {
  const p = openPage({ stored: saved(1, 1) });
  openDiag(p);
  const before = p.speech.spoken.length;
  p.els['diag-voice-btn'].fire('click');
  const u = p.speech.spoken.at(-1);
  assert.ok(p.speech.spoken.length > before);
  assert.equal(u.voice.name, 'ko-local');
  assert.match(u.text, /가명 학생/);
  assert.match(p.els['diag-msg'].textContent, /읽는 중/);
  assert.match(p.els['diag-report'].value, /한국어 기기 음성: 있음 \(ko-KR\)/);
});

test('[음성 테스트]: 한국어 기기 음성이 없으면 읽지 않고 알려 준다', () => {
  const p = openPage({ stored: saved(1, 1), voices: [EN_LOCAL, KO_NET] });
  openDiag(p);
  p.els['diag-voice-btn'].fire('click');
  assert.deepEqual(p.speech.spoken.filter((u) => u.text !== ''), [], '네트워크 음성으로도 읽지 않는다 (소리 잠금 해제용 빈 문장은 제외)');
  assert.match(p.els['diag-msg'].textContent, /한국어 기기 음성이 없어/);
  assert.match(p.els['diag-report'].value, /한국어 기기 음성: 없음/);
});

test('[진단 리포트 복사]: 클립보드에 리포트를 쓴다', async () => {
  const p = openPage({ stored: saved(1, 1) });
  const copied = [];
  p.sandbox.navigator = { clipboard: { writeText: (t) => { copied.push(t); return Promise.resolve(); } } };
  openDiag(p);
  p.els['diag-copy-btn'].fire('click');
  await flush();
  assert.equal(copied.length, 1);
  assert.equal(copied[0], p.els['diag-report'].value);
  assert.equal(p.els['diag-msg'].textContent, '복사했습니다.');
});

test('[진단 리포트 복사]: 클립보드가 막혀 있으면 직접 복사하라고 안내한다', async () => {
  const p = openPage({ stored: saved(1, 1) });
  p.els['diag-report'].select = () => {};
  p.sandbox.navigator = { clipboard: { writeText: () => Promise.reject(new Error('denied')) } };
  openDiag(p);
  p.els['diag-copy-btn'].fire('click');
  await flush();
  assert.match(p.els['diag-msg'].textContent, /직접 선택해 복사/);
});

test('진단 화면이 열려 있어도 새 호출은 호출 화면으로 뜬다', () => {
  const p = openPage({ stored: saved(1, 1) });
  openDiag(p);
  answer(p, [callOf(1)]);
  assert.equal(p.els.call.hidden, false);
  assert.equal(p.els.diag.hidden, true);
});

test('진단 화면은 서버로 아무것도 보내지 않는다 (boardPoll·boardReport만 쓴다)', () => {
  const p = openPage({ stored: saved(1, 1) });
  const polls = p.pending.length, reports = p.reports.length;
  openDiag(p);
  for (const id of ['diag-sound-btn', 'diag-voice-btn', 'diag-copy-btn', 'diag-close-btn']) p.els[id].fire('click');
  assert.equal(p.pending.length, polls);
  assert.equal(p.reports.length, reports);
});

// =====================================================================
// 앱 모드 (이슈 #85, docs/spec-poc2.md 3-3): window.ChilpariBoardBridge가 있으면 앱 안이다.
// 가짜 다리는 tools/fixtures/bridge-samples.json의 모양대로 문자열(JSON)을 주고받는다.
// 위의 시험은 다리가 없는 웹 모드의 시험이다(그대로 통과해야 한다).
// =====================================================================
const FIX = JSON.parse(readFileSync(new URL('./fixtures/bridge-samples.json', import.meta.url), 'utf8'));
const DOC_FUNCS = Object.keys(FIX.functions['화면이_부른다']);
const APP_SETTINGS = JSON.stringify({ grade: 1, class: 1 });

function makeBridge({ settings = APP_SETTINGS, appInfo = null, infoToken = null } = {}) {
  const b = {
    calls: [], // { name, args, screen }
    queue: [],
    settings,
    appInfo,
    infoToken,
    push(...events) { b.queue.push(...events); },
    names() { return b.calls.map((c) => c.name); },
    of(name) { return b.calls.filter((c) => c.name === name); },
    api(els) {
      const api = {};
      // 문서에 없는 함수는 만들지 않는다: 화면이 부르면 함수가 아니라서 시험이 잡는다
      for (const name of DOC_FUNCS) {
        api[name] = (...args) => {
          b.calls.push({ name, args, screen: { callHidden: els.call.hidden, title: els['call-title'].textContent } });
          if (name === 'getSettings') return b.settings;
          if (name === 'getAppInfo') return b.appInfo;
          if (name === 'getInfoToken') return b.infoToken;
          if (name === 'takeEvents') { const out = JSON.stringify(b.queue); b.queue = []; return out; }
          return undefined;
        };
      }
      return api;
    },
  };
  return b;
}
const openApp = (opts = {}, pageOpts = {}) => openPage({ ...pageOpts, bridge: makeBridge(opts) });
// 앱 모드에서 등록되는 반복: tickClock(1000), step(250), pullEvents(250)
const intervals = (p) => p.timers.filter((t) => t.kind === 'interval');
const named = (p, name) => intervals(p).find((t) => t.fn.name === name).fn;
const pull = (p) => named(p, 'pullEvents')();
const appStep = (p) => named(p, 'step')();
const appWait = (p, ms) => { p.clock.now += ms; appStep(p); };
const ev = (name, patch = {}) => ({ ...structuredClone(FIX.events[name]), ...patch });
const maxSeq = (calls) => Math.max(0, ...calls.map((c) => c.seq));
const pollEv = (calls, patch = {}) => ({ ...ev('pollNoCalls'), calls, cursor: maxSeq(calls), lastSeq: maxSeq(calls), ...patch });
const deliver = (p, ...events) => { p.bridge.push(...events); pull(p); };
const speechEv = (callId, state) => ({ type: 'speech', callId, state });

test('앱 모드: 다리 예시 파일은 3-3의 함수 13개와 사건을 담고 토큰·주소가 없다', () => {
  assert.deepEqual([...DOC_FUNCS].sort(), ['getAppInfo', 'getInfoToken', 'getSettings', 'openSettings', 'pageReady', 'reportShown', 'resetCursor', 'saveExamSnapshot', 'saveShownSeq', 'setCallVisible', 'speak', 'stopSpeech', 'takeEvents']);
  const text = readFileSync(new URL('./fixtures/bridge-samples.json', import.meta.url), 'utf8');
  assert.ok(!/https?:\/\//.test(text) && !/[0-9a-f]{64}/.test(text), '주소·토큰 모양 없음');
  assert.ok(PAGE_SCRIPT.includes('ChilpariBoardBridge'));
});

test('머리줄 학급 표: 학년·반은 늘 보이고, 학교 이름은 앱이 실어 줄 때만 앞에 붙는다 (웹 보드는 학교 이름이 없다)', () => {
  const web = openPage({ stored: saved() });
  assert.equal(web.els['class-name'].textContent, '2학년 5반');
  assert.equal(web.els['school-name'].hidden, true);
  const old = openApp({ settings: FIX.settings.configured });
  assert.equal(old.els['school-name'].hidden, true, '학교 이름을 싣지 않는 앱');
  assert.equal(old.els['school-name'].textContent, '');
  const named = openApp({ settings: JSON.stringify({ grade: 2, class: 5, schoolName: ' 샘플중학교 ' }) });
  assert.equal(named.els['class-name'].textContent, '2학년 5반');
  assert.equal(named.els['school-name'].hidden, false);
  assert.equal(named.els['school-name'].textContent, '샘플중학교');
  for (const bad of [42, '', '   ', null]) {
    const p = openApp({ settings: JSON.stringify({ grade: 2, class: 5, schoolName: bad }) });
    assert.equal(p.els['school-name'].hidden, true, String(bad));
  }
});

test('앱 모드: 시작하면 학년·반을 받아 대기 화면을 띄우고 pageReady(순번)을 한 번 부른다. B1 폼·localStorage·폴링은 쓰지 않는다', () => {
  const p = openApp({ settings: FIX.settings.configuredWithShownSeq });
  assert.equal(p.els.standby.hidden, false);
  assert.equal(p.els.settings.hidden, true);
  assert.equal(p.els['class-name'].textContent, '2학년 5반');
  assert.deepEqual(p.bridge.of('pageReady').map((c) => c.args), [[7]]);
  assert.equal(p.bridge.of('getSettings').length, 1);
  assert.equal(p.runAccess.count, 0);
  assert.equal(p.pending.length, 0, '자기 폴링 없음');
  assert.deepEqual(p.storage, {}, 'localStorage를 쓰지 않는다');
  assert.equal(p.timers.filter((t) => t.kind === 'timeout').length, 0, '폴링 예약 없음');
  assert.equal(p.els['sound-btn'].hidden, true, '[시작하기] 없음');
});

test('앱 모드: 순번이 없으면 pageReady(0)', () => {
  const p = openApp({ settings: FIX.settings.configured });
  assert.deepEqual(p.bridge.of('pageReady').map((c) => c.args), [[0]]);
});

test('앱 모드: 연결 설정이 없으면(null) 안내와 설정 열기 버튼만 보이고, 설정이 끝나면 시작한다', () => {
  const p = openApp({ settings: FIX.settings.notConfigured });
  assert.equal(p.els['app-setup'].hidden, false);
  assert.equal(p.els.settings.hidden, true, 'B1 입력 폼은 쓰지 않는다');
  assert.equal(p.els.standby.hidden, true);
  assert.equal(p.bridge.of('pageReady').length, 0);
  p.els['app-setup-btn'].fire('click');
  assert.equal(p.bridge.of('openSettings').length, 1);
  pull(p);
  assert.equal(p.els['app-setup'].hidden, false, '아직 설정 전');
  assert.equal(p.bridge.of('takeEvents').length, 0, '설정 전에는 사건을 당기지 않는다');
  p.bridge.settings = FIX.settings.configured;
  pull(p);
  assert.equal(p.els['app-setup'].hidden, true);
  assert.equal(p.els.standby.hidden, false);
  assert.deepEqual(p.bridge.of('pageReady').map((c) => c.args), [[0]]);
  assert.equal(p.runAccess.count, 0);
});

test('앱 모드: 읽을 수 없는 설정(깨진 글, 학년 0, 글자 숫자)은 설정 전으로 본다', () => {
  for (const bad of ['{깨짐', '{"grade":0,"class":1}', '{"grade":"1","class":1}', '[]', '']) {
    assert.equal(openApp({ settings: bad }).els['app-setup'].hidden, false, bad);
  }
});

test('앱 모드: poll 사건으로 호출이 뜨고, 그린 뒤에 reportShown이 한 번 불린다. 화면은 RECEIVED를 보고하지 않는다', () => {
  const p = openApp();
  deliver(p, ev('pollOk'));
  assert.equal(p.els.call.hidden, false);
  assert.equal(p.els['call-title'].textContent, '3번 별하율');
  const shown = p.bridge.of('reportShown');
  assert.equal(shown.length, 1);
  assert.deepEqual(shown[0].args, ['00000000000000000000000000000001']);
  assert.equal(shown[0].screen.callHidden, false, '그린 뒤에 부른다');
  assert.equal(shown[0].screen.title, '3번 별하율');
  assert.equal(p.runAccess.count, 0, 'google.script.run을 건드리지 않는다');
  assert.equal(p.reports.length, 0);
  assert.equal(p.pending.length, 0);
  deliver(p, ev('pollOk')); // 같은 호출을 다시 받아도 한 번뿐
  assert.equal(p.bridge.of('reportShown').length, 1);
});

test('앱 모드: setCallVisible(true)가 reportShown보다 먼저, 닫히면 false. 바뀔 때만 부른다', () => {
  const p = openApp();
  deliver(p, ev('pollOk'));
  assert.deepEqual(p.bridge.names().filter((n) => n === 'setCallVisible' || n === 'reportShown'), ['setCallVisible', 'reportShown']);
  assert.deepEqual(p.bridge.of('setCallVisible').map((c) => c.args), [[true]]);
  appWait(p, 31000); // 끝 알림이 없어도 30초 보호 뒤에는 닫힌다
  assert.equal(p.els.call.hidden, true);
  assert.deepEqual(p.bridge.of('setCallVisible').map((c) => c.args), [[true], [false]]);
});

test('앱 모드: 호출이 연달아 뜰 때 setCallVisible(true)를 되풀이하지 않는다', () => {
  const p = openApp();
  deliver(p, pollEv([callOf(1), callOf(2, { name: '새솔이' })]));
  p.els.call.fire('click');
  assert.equal(p.els['call-title'].textContent, '3번 새솔이');
  assert.equal(p.bridge.of('reportShown').length, 2);
  assert.deepEqual(p.bridge.of('setCallVisible').map((c) => c.args), [[true]]);
});

test('앱 모드: 만료된 호출은 뜨지 않고 reportShown도 speak도 없다', () => {
  const p = openApp();
  deliver(p, pollEv([callOf(1, { expiresAt: iso(CLOCK0 - 1000) })]));
  assert.equal(p.els.call.hidden, true);
  for (const n of ['reportShown', 'speak', 'setCallVisible']) assert.equal(p.bridge.of(n).length, 0, n);
});

test('앱 모드: 서버 시계 기준으로 만료를 판단한다 (기기 시계가 틀려도)', () => {
  const p = openApp();
  p.clock.now = CLOCK0 + 3600000; // 기기 시계가 서버보다 1시간 빠르다: 기기 기준이면 만료
  deliver(p, pollEv([callOf(1)], { finishedAt: p.clock.now, startedAt: p.clock.now - 500, serverTime: iso(CLOCK0) }));
  assert.equal(p.els.call.hidden, false);
});

test('앱 모드: 터치 닫힘·자동 닫힘 뒤 다리로 보고되는 것이 없다 (절대 규칙 8)', () => {
  const p = openApp();
  deliver(p, pollEv([callOf(1), callOf(2, { name: '새솔이' })]));
  p.bridge.calls.length = 0;
  p.els.call.fire('click'); // 1번을 닫으면 대기 중이던 2번이 뜬다
  assert.deepEqual(p.bridge.names(), ['stopSpeech', 'saveShownSeq', 'reportShown', 'speak'], '닫힘 자체는 stopSpeech뿐, 나머지는 다음 호출을 띄운 것');
  p.bridge.calls.length = 0;
  appWait(p, 40000);
  assert.equal(p.els.call.hidden, true);
  assert.deepEqual(p.bridge.names(), ['setCallVisible'], '자동 닫힘은 화면 상태 알림 하나뿐');
  assert.equal(p.runAccess.count, 0);
});

test('앱 모드: 소리는 서비스가 낸다. speak는 호출당 한 번(문장은 한 번 만든 것, ALERT_REPEAT), 화면은 알림음·음성을 쓰지 않는다', () => {
  const p = openApp();
  deliver(p, pollEv([callOf(1, { place: '과학실' })]));
  deliver(p, pollEv([callOf(1, { place: '과학실' })])); // 같은 호출 다시
  const speak = p.bridge.of('speak');
  assert.equal(speak.length, 1);
  assert.deepEqual(speak[0].args, [callOf(1).id, '별하율 학생, 과학실로 오세요. 준비물', 2]);
  deliver(p, pollEv([callOf(2, { name: '새솔이' })]));
  p.els.call.fire('click');
  assert.equal(p.bridge.of('speak').length, 2, '호출 한 건에 한 번');
  assert.equal(p.bridge.of('speak')[1].args[1], '새솔이 학생, 과학실로 오세요. 준비물');
  assert.equal(p.audio.oscillators.length, 0);
  assert.equal(p.audio.resumed, 0);
  assert.equal(p.speech.spoken.length, 0);
  assert.equal(p.speech.cancelled, 0);
  assert.equal(p.els['sound-btn'].hidden, true);
});

test('앱 모드: 터치로 닫으면 stopSpeech가 불리고 화면의 speechSynthesis는 쓰지 않는다', () => {
  const p = openApp();
  deliver(p, pollEv([callOf(1)]));
  assert.equal(p.bridge.of('stopSpeech').length, 0);
  p.els.call.fire('click');
  assert.equal(p.bridge.of('stopSpeech').length, 1);
  assert.equal(p.speech.cancelled, 0);
  assert.equal(p.els.call.hidden, true);
});

test('앱 모드: 읽는 중(speech start)에는 자동 닫힘을 미루고, done이면 닫는다', () => {
  const p = openApp();
  deliver(p, pollEv([callOf(1)]), speechEv(callOf(1).id, 'start'));
  appWait(p, 21000);
  assert.equal(p.els.call.hidden, false, '읽는 중에는 닫지 않는다');
  deliver(p, speechEv(callOf(1).id, 'done'));
  appWait(p, 300);
  assert.equal(p.els.call.hidden, true);
});

test('앱 모드: 음성 오류·한국어 음성 없음 사건이 오면 자동 닫힘이 다시 동작한다', () => {
  for (const state of ['error', 'novoice']) {
    const p = openApp();
    deliver(p, pollEv([callOf(1)]), speechEv(callOf(1).id, 'start'));
    deliver(p, speechEv(callOf(1).id, state));
    appWait(p, 21000);
    assert.equal(p.els.call.hidden, true, state);
  }
});

test('앱 모드: 끝 알림이 오지 않아도 30초 뒤에는 자동 닫힘을 막지 않는다', () => {
  const p = openApp();
  deliver(p, pollEv([callOf(1)]), speechEv(callOf(1).id, 'start'));
  appWait(p, 29000);
  assert.equal(p.els.call.hidden, false);
  appWait(p, 2000);
  assert.equal(p.els.call.hidden, true);
});

test('앱 모드: 이전 호출의 늦은 speech 사건은 지금 읽는 호출에 영향을 주지 않는다', () => {
  const p = openApp();
  deliver(p, pollEv([callOf(1), callOf(2, { name: '새솔이' })]), speechEv(callOf(1).id, 'start'));
  p.els.call.fire('click'); // 2번 호출이 뜬다
  deliver(p, speechEv(callOf(2).id, 'start'), speechEv(callOf(1).id, 'done'));
  appWait(p, 21000);
  assert.equal(p.els.call.hidden, false, '2번 호출은 아직 읽는 중');
});

test('앱 모드: 한국어 음성이 없다는(novoice) 사건은 B4 리포트에 안내로 나온다', () => {
  const p = openApp();
  deliver(p, pollEv([callOf(1)]), speechEv(callOf(1).id, 'novoice'));
  p.els['diag-btn'].fire('click');
  assert.match(p.els['diag-report'].value, /한국어 기기 음성: 없음 \(알림음만 낸다\)/);
  assert.match(p.els['diag-report'].value, /소리: 켜짐/);
  assert.equal(p.els['diag-voice'].hidden, false, '진단에 한국어 음성 넣는 순서');
  assert.match(p.els['diag-voice'].textContent, /텍스트 음성 변환\(TTS\).*\n.*Speech Services by Google[\s\S]*음성 데이터 설치 → 한국어/);
  assert.equal(p.els['sound-note'].textContent, '이 칠판에는 한국어 음성이 없어 이름을 읽지 못합니다 · 진단에서 확인');
});

test('앱 모드: 호출이 오기 전에도 앱이 알려 준 음성 상태(novoice)면 대기 화면 바닥 줄에 늘 알리고, ok가 되면 지운다', () => {
  const p = openApp({ appInfo: { voiceState: 'novoice' } });
  assert.equal(p.els['sound-note'].textContent, '이 칠판에는 한국어 음성이 없어 이름을 읽지 못합니다 · 진단에서 확인');
  assert.equal(p.els['sound-note'].className, 'warn');
  p.els['diag-btn'].fire('click');
  assert.equal(p.els['diag-voice'].hidden, false);
  assert.ok(!p.els['diag-voice'].textContent.includes('윈도우'), '앱은 안드로이드 순서만');
  p.bridge.appInfo = { voiceState: 'ok' };
  const check = p.timers.find((t) => t.kind === 'interval' && t.fn.name === 'refreshAppVoice');
  assert.ok(check, '앱 음성 상태를 되풀이해 읽는다');
  check.fn();
  assert.equal(p.els['sound-note'].textContent, '');
  p.els['diag-btn'].fire('click');
  assert.equal(p.els['diag-voice'].hidden, true);
});

test('앱 모드: 음성 상태를 모르면(옛 앱·엔진 준비 중) 아무것도 알리지 않는다', () => {
  for (const appInfo of [null, {}, { voiceState: null }, { voiceState: 'weird' }]) {
    const p = openApp({ appInfo });
    assert.equal(p.els['sound-note'].textContent, '', JSON.stringify(appInfo));
    p.els['diag-btn'].fire('click');
    assert.equal(p.els['diag-voice'].hidden, true, JSON.stringify(appInfo));
  }
});

test('앱 모드: seqWentBack이면 resetCursor와 saveShownSeq(0)을 부르고, 새 호출을 처음부터 받아 띄운다', () => {
  const p = openApp({ settings: FIX.settings.configuredWithShownSeq });
  deliver(p, pollEv([callOf(8)])); // 기억한 순번 7 뒤의 호출
  assert.equal(p.els.call.hidden, false);
  assert.deepEqual(p.bridge.of('saveShownSeq').map((c) => c.args), [[8]]);
  p.els.call.fire('click');
  p.bridge.calls.length = 0;
  deliver(p, pollEv([callOf(1)])); // 서버 순번이 되돌아갔다
  assert.equal(p.bridge.of('resetCursor').length, 1);
  assert.deepEqual(p.bridge.of('saveShownSeq').map((c) => c.args), [[0], [1]], '0으로 비운 뒤 새 호출을 띄우며 1을 저장');
  assert.equal(p.els.call.hidden, false);
  assert.equal(p.els['call-title'].textContent, '3번 별하율');
});

test('앱 모드: 서버 순번이 앞서 있으면 resetCursor를 부르지 않는다', () => {
  const p = openApp({ settings: FIX.settings.configuredWithShownSeq });
  deliver(p, pollEv([], { cursor: 7, lastSeq: 7 }));
  assert.equal(p.bridge.of('resetCursor').length, 0);
});

test('앱 모드: 지난번에 띄운 순번 이하의 호출은 다시 띄우지 않는다 (재시작)', () => {
  const p = openApp({ settings: FIX.settings.configuredWithShownSeq });
  deliver(p, pollEv([callOf(7), callOf(8)]));
  assert.deepEqual(p.bridge.of('reportShown').map((c) => c.args), [[callOf(8).id]]);
});

test('앱 모드: 띄운 순번은 localStorage가 아니라 saveShownSeq로 저장한다', () => {
  const p = openApp();
  deliver(p, pollEv([callOf(5)]));
  assert.deepEqual(p.bridge.of('saveShownSeq').map((c) => c.args), [[5]]);
  assert.deepEqual(p.storage, {});
});

test('앱 모드: poll 사건 처리는 웹과 같다 (진단 기록, 연결됨, 실패·거부 안내)', () => {
  const p = openApp();
  deliver(p, ev('pollNoCalls', { startedAt: CLOCK0 - 900 }));
  assert.match(p.els.status.textContent, /^● 연결됨/);
  p.els['diag-btn'].fire('click');
  assert.match(p.els['diag-report'].value, /폴링 횟수: 성공 1번, 실패 0번/);
  assert.match(p.els['diag-report'].value, /응답 0\.9초/);
  p.els['diag-close-btn'].fire('click');
  deliver(p, ev('pollRejected'));
  assert.match(p.els.note.textContent, /연결 코드가 맞지 않습니다/);
  deliver(p, ev('pollNetworkFail'));
  assert.match(p.els.note.textContent, /서버에 닿지 않습니다/);
  assert.match(p.els.status.textContent, /^○ 끊김/);
  deliver(p, ev('pollNoCalls'));
  assert.match(p.els.status.textContent, /^● 연결됨/);
  assert.equal(p.els.note.textContent, '');
  assert.equal(p.runAccess.count, 0);
});

test('앱 모드: 알 수 없는 사건·깨진 항목은 무시한다', () => {
  const p = openApp();
  deliver(p, { type: '모름' }, null, 5, 'x');
  assert.equal(p.els.standby.hidden, false);
  assert.equal(p.bridge.of('takeEvents').length, 1);
});

test('앱 모드: 사건은 약 250ms 주기로 당긴다', () => {
  const p = openApp();
  assert.equal(intervals(p).find((t) => t.fn.name === 'pullEvents').ms, 250);
  pull(p); pull(p);
  assert.equal(p.bridge.of('takeEvents').length, 2);
});

test('앱 모드: ⚙️는 네이티브 연결 설정을 연다 (화면의 B1을 쓰지 않는다)', () => {
  const p = openApp();
  p.els.gear.fire('click');
  assert.equal(p.bridge.of('openSettings').length, 1);
  assert.equal(p.els.settings.hidden, true);
  assert.equal(p.els.standby.hidden, false);
});

test('앱 모드: B4는 getAppInfo의 값을 더 보이고, 값이 없는 항목은 숨긴다. 진단 리포트에는 더하지 않는다', () => {
  const p = openApp({ appInfo: FIX.appInfo.full });
  p.els['diag-btn'].fire('click');
  assert.equal(p.els['diag-app'].hidden, false);
  assert.equal(p.els['diag-app'].textContent, ['앱 버전: 0.1.0', 'Android: 13', '다른 앱 위에 표시 권한: 있음', '알림 권한: 없음', '소리: ok', '음성: ok'].join('\n'));
  assert.ok(!p.els['diag-report'].value.includes('0.1.0'));
  assert.equal(p.els['diag-sound-btn'].hidden, false, '앱 모드의 소리 테스트는 네이티브가 낸다');
  assert.equal(p.els['diag-voice-btn'].hidden, false);
  const tick = () => p.timers.find((t) => t.ms === 1000).fn();
  p.bridge.appInfo = FIX.appInfo.partial; tick();
  assert.equal(p.els['diag-app'].textContent, '앱 버전: 0.1.0');
  p.bridge.appInfo = FIX.appInfo.empty; tick();
  assert.equal(p.els['diag-app'].hidden, true);
  p.bridge.appInfo = null; tick();
  assert.equal(p.els['diag-app'].hidden, true);
});

test('앱 모드: 앱에 새 버전이 있으면 연결 설정 단추에 새 버전 표시가 붙고, 없어지면 떨어진다(창은 띄우지 않는다)', () => {
  const p = openApp({ appInfo: FIX.appInfo.updateAvailable });
  const gear = p.els.gear;
  assert.equal(gear.className, 'has-update');
  assert.equal(gear.children.length, 1);
  assert.equal(gear.children[0].className, 'upd');
  assert.equal(gear.children[0].textContent, '새 버전');
  assert.equal(gear.textContent, '연결 설정', '단추 이름은 그대로');
  assert.equal(p.els.settings.hidden, true, '설정 창을 스스로 열지 않는다');
  const refresh = named(p, 'refreshUpdateBadge');
  assert.equal(intervals(p).find((t) => t.fn === refresh).ms, 10 * 60 * 1000);
  p.bridge.appInfo = FIX.appInfo.updateNone; refresh();
  assert.equal(gear.className, '');
  assert.equal(gear.children.length, 0);
  p.bridge.appInfo = FIX.appInfo.updateAvailable; refresh();
  assert.equal(gear.children.length, 1);
  refresh(); // 같은 상태면 다시 붙이지 않는다
  assert.equal(gear.children.length, 1);
  // 옛 앱(값 없음)·읽지 못함·참이 아닌 값은 표시하지 않는다
  for (const v of [FIX.appInfo.partial, FIX.appInfo.empty, null, '{', JSON.stringify({ appUpdate: 'true' }), JSON.stringify({ appUpdate: 1 })]) {
    const q = openApp({ appInfo: v });
    assert.equal(q.els.gear.className, '', String(v));
    assert.equal(q.els.gear.children.length, 0, String(v));
  }
  gear.fire('click');
  assert.equal(p.bridge.of('openSettings').length, 1, '누르면 앱의 연결 설정 화면(업데이트 카드가 맨 위)');
});

test('웹 모드: 새 버전 표시를 부르지 않는다', () => {
  const p = openPage({ stored: saved(1, 1) });
  assert.equal(p.els.gear.className, '');
  assert.ok(!intervals(p).some((t) => t.fn.name === 'refreshUpdateBadge'));
});

const TEST_SPEECH_ID = 'ffffffffffffffffffffffffffffffff';

test('앱 모드 B4: 앱 값(API 레벨·배터리·표시 방식 포함)과 권한 안내 한 줄, 설정 화면 버튼', () => {
  const p = openApp({ appInfo: FIX.appInfo.native });
  p.els['diag-btn'].fire('click');
  assert.equal(p.els['diag-app'].textContent, [
    '앱 버전: 0.1.0', 'Android: 13', 'API 레벨: 33', '다른 앱 위에 표시 권한: 없음', '배터리 최적화 제외: 없음',
    '알림 권한: 있음', '음성: novoice', '표시 방식: activity'].join('\n'));
  assert.equal(p.els['diag-guide'].hidden, false);
  const guide = p.els['diag-guide'].textContent.split('\n');
  assert.equal(guide.length, 2, '없는 권한(오버레이·배터리)만 한 줄씩');
  assert.match(guide[0], /다른 앱 위에 표시/);
  assert.match(guide[1], /배터리 최적화/);
  assert.equal(p.els['diag-settings-btn'].hidden, false);
  assert.equal(p.bridge.of('openSettings').length, 0);
  p.els['diag-settings-btn'].fire('click');
  assert.equal(p.bridge.of('openSettings').length, 1, '별도 권한 함수 없이 같은 openSettings()');
  assert.ok(p.bridge.names().every((n) => DOC_FUNCS.includes(n)));
});

test('앱 모드 B4: 권한이 모두 있으면 안내와 설정 버튼이 없다. 값이 사라지면 다시 숨는다', () => {
  const p = openApp({ appInfo: FIX.appInfo.nativeAllGranted });
  p.els['diag-btn'].fire('click');
  assert.equal(p.els['diag-guide'].hidden, true);
  assert.equal(p.els['diag-settings-btn'].hidden, true);
  const tick = () => p.timers.find((t) => t.ms === 1000).fn();
  p.bridge.appInfo = FIX.appInfo.native; tick();
  assert.equal(p.els['diag-settings-btn'].hidden, false, '권한이 거둬진 것이 다음 갱신에 보인다');
  p.bridge.appInfo = FIX.appInfo.nativeAllGranted; tick();
  assert.equal(p.els['diag-settings-btn'].hidden, true, '설정에서 허용하고 돌아오면 사라진다');
  p.bridge.appInfo = FIX.appInfo.native; tick();
  p.bridge.appInfo = null; tick();
  assert.equal(p.els['diag-settings-btn'].hidden, true);
  assert.equal(p.els['diag-guide'].hidden, true);
});

test('앱 모드 B4: 음량을 "음량: 미디어 n/max · 알림 n/max" 한 줄로 보이고, 미디어가 0이면 올리라는 안내가 맨 위에 뜬다', () => {
  const p = openApp({ appInfo: FIX.appInfo.volume });
  p.els['diag-btn'].fire('click');
  assert.equal(p.els['diag-app'].textContent, ['앱 버전: 0.1.0', '음성: ok', '음량: 미디어 7/15 · 알림 0/7'].join('\n'));
  assert.equal(p.els['diag-guide'].hidden, true, '알림 음량 0은 호출 소리와 상관없다(소리는 미디어로 난다)');
  const tick = () => p.timers.find((t) => t.ms === 1000).fn();
  p.bridge.appInfo = FIX.appInfo.volumeMuted; tick();
  assert.equal(p.els['diag-app'].textContent, ['앱 버전: 0.1.0', '음성: ok', '음량: 미디어 0/15 · 알림 5/7'].join('\n'));
  assert.equal(p.els['diag-guide'].hidden, false);
  assert.match(p.els['diag-guide'].textContent, /미디어 음량이 0/);
  assert.equal(p.els['diag-settings-btn'].hidden, true, '음량은 권한이 아니라 설정 화면 버튼을 띄우지 않는다');
  // 권한 안내와 함께면 음량 안내가 먼저
  p.bridge.appInfo = JSON.stringify({ ...JSON.parse(FIX.appInfo.native), mediaVolume: '0/15' }); tick();
  const guide = p.els['diag-guide'].textContent.split('\n');
  assert.equal(guide.length, 3);
  assert.match(guide[0], /미디어 음량이 0/);
  assert.equal(p.els['diag-settings-btn'].hidden, false);
  // 모양이 다른 값은 보이지 않고 안내도 없다
  p.bridge.appInfo = JSON.stringify({ mediaVolume: '0', notificationVolume: '가명/7' }); tick();
  assert.equal(p.els['diag-app'].hidden, true);
  assert.equal(p.els['diag-guide'].hidden, true);
});

test('앱 모드 B4: 권한 값이 불리언이 아니거나 없으면 안내를 만들지 않는다', () => {
  const p = openApp({ appInfo: JSON.stringify({ overlayPermission: 'false', batteryOptimizationExempt: 0, notificationPermission: null }) });
  p.els['diag-btn'].fire('click');
  assert.equal(p.els['diag-guide'].hidden, true);
  assert.equal(p.els['diag-settings-btn'].hidden, true);
});

test('앱 모드 B4: [소리 테스트]는 네이티브 speak만 부르고 화면은 소리를 내지 않는다 (이중 소리 없음)', () => {
  const p = openApp({ appInfo: FIX.appInfo.nativeAllGranted });
  p.els['diag-btn'].fire('click');
  p.els['diag-sound-btn'].fire('click');
  const calls = p.bridge.of('speak');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args[0], TEST_SPEECH_ID);
  assert.equal(calls[0].args[2], 1);
  assert.match(calls[0].args[1], /소리 테스트/);
  assert.equal(p.audio.oscillators.length, 0, '화면의 알림음 없음');
  assert.deepEqual(p.speech.spoken, [], '화면의 음성 없음');
  assert.match(p.els['diag-msg'].textContent, /알림음을 냈습니다/);
});

test('앱 모드 B4: [음성 테스트]는 가명 문장을 네이티브 speak로 한 번 읽게 한다', () => {
  const p = openApp({ appInfo: FIX.appInfo.nativeAllGranted });
  p.els['diag-btn'].fire('click');
  p.els['diag-voice-btn'].fire('click');
  const calls = p.bridge.of('speak');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args[0], TEST_SPEECH_ID);
  assert.match(calls[0].args[1], /가명 학생/);
  assert.equal(calls[0].args[2], 1);
  assert.equal(p.audio.oscillators.length, 0);
  assert.deepEqual(p.speech.spoken, []);
  assert.match(p.els['diag-msg'].textContent, /읽는 중/);
});

test('앱 모드 B4: 테스트를 읽는 중에 닫으면 멈추고, 읽지 않았으면 stopSpeech를 부르지 않는다', () => {
  const p = openApp({ appInfo: FIX.appInfo.nativeAllGranted });
  p.els['diag-btn'].fire('click');
  p.els['diag-close-btn'].fire('click');
  assert.equal(p.bridge.of('stopSpeech').length, 0, '진짜 호출의 소리를 건드리지 않는다');
  p.els['diag-btn'].fire('click');
  p.els['diag-voice-btn'].fire('click');
  p.els['diag-close-btn'].fire('click');
  assert.equal(p.bridge.of('stopSpeech').length, 1);
});

test('앱 모드 B4: 테스트 소리가 끝난 뒤 진짜 호출은 평소처럼 읽는다', () => {
  const p = openApp({ appInfo: FIX.appInfo.nativeAllGranted });
  p.els['diag-btn'].fire('click');
  p.els['diag-sound-btn'].fire('click');
  deliver(p, speechEv(TEST_SPEECH_ID, 'done'));
  p.els['diag-close-btn'].fire('click');
  deliver(p, pollEv([callOf(1)]));
  const calls = p.bridge.of('speak');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].args[0], callOf(1).id);
});

test('앱 모드: getAppInfo의 허용되지 않은 항목·모양이 다른 값은 보이지 않는다 (토큰·이름 등)', () => {
  const p = openApp({ appInfo: JSON.stringify({ appVersion: '<b>x</b>', androidVersion: '13', studentName: '별하율', token: TOKEN, soundState: 'ok'.repeat(30) }) });
  p.els['diag-btn'].fire('click');
  assert.equal(p.els['diag-app'].textContent, 'Android: 13');
});

test('앱 모드: 토큰이 화면 글자에도 다리 호출 인자에도 없다 (다리가 실수로 토큰을 줘도 쓰지 않는다)', () => {
  const p = openApp({ settings: JSON.stringify({ grade: 1, class: 1, token: TOKEN, code: CODE }), appInfo: JSON.stringify({ appVersion: '1', token: TOKEN }) });
  deliver(p, pollEv([callOf(1)]), ev('pollRejected'));
  p.els.gear.fire('click');
  p.els['diag-btn'].fire('click');
  p.els.call.fire('click');
  for (const [id, el] of Object.entries(p.els)) {
    assert.ok(!String(el.textContent).includes(TOKEN) && !String(el.value).includes(TOKEN), id);
  }
  assert.ok(p.bridge.calls.length > 5);
  const args = JSON.stringify(p.bridge.calls.map((c) => c.args));
  assert.ok(!args.includes(TOKEN.slice(0, 16)) && !args.includes('script.google.com'), '다리 호출 인자에 토큰·주소 없음');
  assert.equal(p.runAccess.count, 0);
});

test('앱 모드: 문서에 있는 다리 함수만 부르고, 소스에도 문서 밖 다리 호출이 없다', () => {
  const p = openApp({ appInfo: FIX.appInfo.full });
  deliver(p, pollEv([callOf(1)]), speechEv(callOf(1).id, 'start'));
  p.els.gear.fire('click');
  p.els['diag-btn'].fire('click');
  p.els.call.fire('click');
  assert.ok(p.bridge.names().every((n) => DOC_FUNCS.includes(n)));
  const used = new Set([...PAGE_SCRIPT.matchAll(/bridgeCall\('([A-Za-z]+)'/g)].map((m) => m[1]));
  assert.ok([...used].every((n) => DOC_FUNCS.includes(n)), [...used].join());
  const listed = PAGE_SCRIPT.match(/var BRIDGE_FUNCS = \[([^\]]*)\]/)[1].match(/'(\w+)'/g).map((x) => x.slice(1, -1));
  assert.deepEqual([...listed].sort(), [...DOC_FUNCS].sort());
  assert.ok(!/\bbridge\.[A-Za-z]/.test(PAGE_SCRIPT), '다리는 bridgeCall 한 곳으로만 부른다');
});

test('앱 모드: 다리 함수가 예외를 던져도 화면은 계속 돈다', () => {
  const bridge = makeBridge();
  const makeApi = bridge.api;
  bridge.api = (els) => { const a = makeApi(els); a.speak = () => { throw new Error('boom'); }; return a; };
  const p = openPage({ bridge });
  deliver(p, pollEv([callOf(1)]));
  assert.equal(p.els.call.hidden, false);
});

test('웹 모드: window는 있어도 다리가 없으면 지금과 똑같이 폴링하고 보고한다', () => {
  const p = openPage({ stored: saved(1, 1) });
  assert.ok(p.sandbox.window && !('ChilpariBoardBridge' in p.sandbox.window));
  assert.equal(p.pending.length, 1);
  answer(p, [callOf(1)]);
  assert.deepEqual(p.reports.map((r) => r.args[2]), ['RECEIVED', 'DISPLAYED']);
  assert.equal(p.els['app-setup'].hidden, true);
  assert.equal(p.els['sound-btn'].hidden, false);
  assert.equal(p.els['diag-sound-btn'].hidden, false);
  assert.equal(p.els['diag-app'].hidden, true);
});

// ---------- 급식·학사일정 (이슈 #92) ----------
const INFO_OK = {
  ok: true, configured: true,
  info: {
    ymd: '20261210',
    meals: { status: 'ok', items: [{ type: '중식', kcal: 640, dishes: [{ name: '쌀밥', allergens: [] }, { name: '된장국', allergens: [5, 6] }] }] },
    events: { status: 'ok', today: ['가명 행사'], upcoming: [{ title: '가명 소풍', dday: 5 }, { title: '가명 방학식', dday: 12 }] }, // D-12는 D-7 밖이라 보이지 않는다
  },
};
// 급식·학사일정 칸의 현재 모습 (칸은 항상 보이고, 내용이 없으면 안내 글이 나온다)
const mealState = (p) => ({ shown: p.els['meal-list'].hidden === false, tag: p.els['meal-tag'].hidden ? '' : p.els['meal-tag'].textContent, kcal: p.els['meal-kcal'].textContent, dishes: p.els['meal-list'].children.map((li) => [li.textContent, li.children[0] ? li.children[0].textContent : '']), msg: p.els['meal-msg'].hidden ? '' : p.els['meal-msg'].textContent });
const evState = (p) => ({ shown: p.els['ev-list'].hidden === false, items: p.els['ev-list'].children.map((r) => [r.children[0].textContent, r.children[1].textContent, r.children[2].textContent, r.className]), msg: p.els['ev-msg'].hidden ? '' : p.els['ev-msg'].textContent });
const MEAL_NONE = '급식 정보가 없습니다';
const EV_NONE = '예정된 학사일정이 없습니다';
// 급식·일정이 둘 다 비어 있고 안내 글만 보이는 상태
const infoEmpty = (p, mealMsg = MEAL_NONE) => { assert.deepEqual(mealState(p), { shown: false, tag: '', kcal: '', dishes: [], msg: mealMsg }); assert.deepEqual(evState(p), { shown: false, items: [], msg: EV_NONE }); };
const INFO_OK_MEAL = { shown: true, tag: '중식', kcal: '640 kcal', dishes: [['쌀밥', ''], ['된장국', '5.6']], msg: '' };
const INFO_OK_EV = [['오늘', '가명 행사', '', 'ei today'], ['D-5', '가명 소풍', '12/15 화', 'ei']];

test('대기 화면이 열리면 토큰으로 boardInfo를 부르고, 받은 급식·일정을 보인다', () => {
  const p = openPage({ stored: saved(2, 5) });
  assert.equal(p.infos.length, 1);
  assert.deepEqual(p.infos[0].args, [TOKEN, 2, 5, 0]);
  infoEmpty(p); // 받기 전에는 안내 글만 보인다
  p.infos[0].ok(INFO_OK);
  assert.deepEqual(mealState(p), INFO_OK_MEAL);
  assert.deepEqual(evState(p), { shown: true, items: INFO_OK_EV, msg: '' });
});

test('boardInfo가 실패하거나 설정이 없거나 오류 응답이면 급식·일정은 안내 글만 보이고 호출 폴링은 그대로다', () => {
  for (const reply of [{ ok: true, configured: false }, { ok: false, error: 'server_error' }, null, { ok: true, configured: true, info: { meals: { status: 'error', items: [] }, events: { status: 'error', today: [], upcoming: [] } } }, { ok: true, configured: true, info: 'x' }]) {
    const p = openPage({ stored: saved() });
    p.infos[0].ok(reply);
    infoEmpty(p);
    assert.equal(p.els.note.textContent, '', '학생에게 오류를 보이지 않는다');
    assert.equal(p.pending.length, 1);
  }
  const p = openPage({ stored: saved() });
  p.infos[0].fail();
  infoEmpty(p);
  assert.equal(p.els.note.textContent, '');
});

test('급식 정보가 없는 날(데이터 없음)은 안내 한 줄만 보이고 설정·오류로 못 받은 때와 문구가 다르다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok({ ok: true, configured: true, info: { meals: { status: 'empty', items: [] }, events: { status: 'error', today: [], upcoming: [] } } });
  infoEmpty(p, '오늘 급식 정보가 없습니다');
  assert.notEqual(MEAL_NONE, '오늘 급식 정보가 없습니다');
});

test('급식 글자는 글자로만 넣는다 (태그가 와도 화면 구조가 되지 않는다)', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok({ ok: true, configured: true, info: { meals: { status: 'ok', items: [{ type: '중식', kcal: null, dishes: [{ name: '<b>x</b>', allergens: [] }] }] }, events: { status: 'error', today: [], upcoming: [] } } });
  assert.deepEqual(mealState(p), { shown: true, tag: '중식', kcal: '', dishes: [['<b>x</b>', '']], msg: '' });
});

// ---------- 앱 모드의 급식·학사일정 (이슈 #131): 토큰은 다리의 getInfoToken으로만 받는다 ----------
const APP_TOKEN = 'cd'.repeat(32);
const everyText = (p) => Object.values(p.els).flatMap((e) => [e.textContent, e.value, e.innerHTML].filter((v) => typeof v === 'string')).join('\n');

test('앱 모드: 대기 화면이 열리면 getInfoToken으로 받은 토큰으로 boardInfo를 부르고 급식·일정을 보인다', () => {
  const p = openApp({ infoToken: APP_TOKEN });
  assert.equal(p.bridge.of('getInfoToken').length, 1);
  assert.equal(p.infos.length, 1);
  assert.deepEqual(p.infos[0].args, [APP_TOKEN, 1, 1, 0]);
  infoEmpty(p);
  p.infos[0].ok(INFO_OK);
  assert.deepEqual(mealState(p), INFO_OK_MEAL);
  assert.deepEqual(evState(p).items, INFO_OK_EV);
  assert.equal(p.pending.length, 0, '앱 모드는 호출 폴링을 하지 않는다');
  assert.equal(p.reports.length, 0);
});

test('앱 모드: 토큰이 없거나 모양이 틀리면 boardInfo를 부르지 않고 숨긴다', () => {
  for (const bad of [null, undefined, '', 'x', APP_TOKEN.slice(1), APP_TOKEN.toUpperCase(), APP_TOKEN + '0', { token: APP_TOKEN }, 12]) {
    const p = openApp({ infoToken: bad });
    assert.equal(p.infos.length, 0, String(bad));
    assert.equal(p.runAccess.count, 0, '서버를 건드리지 않는다');
    infoEmpty(p);
    assert.equal(p.els['app-setup'].hidden, true, '호출 화면 흐름은 그대로');
  }
});

test('앱 모드: 급식 실패(오류·설정 없음·토큰 거부·통신 실패)는 조용히 숨기고 호출은 정상으로 뜬다', () => {
  for (const reply of [{ ok: true, configured: false }, { ok: false, error: 'bad_token' }, null, { ok: true, configured: true, info: 'x' }]) {
    const p = openApp({ infoToken: APP_TOKEN });
    p.infos[0].ok(reply);
    infoEmpty(p);
    assert.equal(p.els.note.textContent, '', '학생에게 오류를 보이지 않는다');
    deliver(p, ev('pollOk'));
    assert.equal(p.els.call.hidden, false);
    assert.equal(p.bridge.of('reportShown').length, 1);
  }
  const p = openApp({ infoToken: APP_TOKEN });
  p.infos[0].fail();
  infoEmpty(p);
  assert.equal(p.els.note.textContent, '');
});

test('앱 모드: 급식을 받은 뒤 호출이 뜨면 대기 화면(급식 포함)이 가려진다', () => {
  const p = openApp({ infoToken: APP_TOKEN });
  p.infos[0].ok(INFO_OK);
  assert.equal(p.els.standby.hidden, false);
  deliver(p, ev('pollOk'));
  assert.equal(p.els.standby.hidden, true);
  assert.equal(p.els.call.hidden, false);
});

test('앱 모드: 30분마다 토큰을 다시 받아 boardInfo를 부르고, 바뀐 토큰을 쓰며, 지워졌으면 숨긴다', () => {
  const p = openApp({ infoToken: APP_TOKEN });
  p.infos[0].ok(INFO_OK);
  const tick = () => p.timers.find((t) => t.kind === 'interval' && t.ms === 1000).fn();
  p.clock.now += 29 * 60 * 1000; tick();
  assert.equal(p.infos.length, 1);
  assert.equal(p.bridge.of('getInfoToken').length, 1, '주기 전에는 다리도 부르지 않는다');
  const changed = '12'.repeat(32);
  p.bridge.infoToken = changed;
  p.clock.now += 2 * 60 * 1000; tick();
  assert.equal(p.infos.length, 2);
  assert.deepEqual(p.infos[1].args, [changed, 1, 1, 0], '바뀐 토큰을 쓴다');
  p.infos[1].ok(INFO_OK);
  assert.equal(mealState(p).shown, true);
  p.bridge.infoToken = null; // 연결 코드가 지워졌다
  p.clock.now += 31 * 60 * 1000; tick();
  assert.equal(p.infos.length, 2, '토큰이 없으면 부르지 않는다');
  infoEmpty(p); // 지난 급식을 지운다
});

test('앱 모드: 토큰이 화면 어디에도 남지 않는다 (글자·저장소·진단 보고서·다른 다리 호출·타이머)', () => {
  const p = openApp({ infoToken: APP_TOKEN, appInfo: FIX.appInfo.full });
  p.infos[0].ok(INFO_OK);
  deliver(p, pollEv([callOf(1)]), speechEv(callOf(1).id, 'start'));
  p.els.call.fire('click');
  p.els.gear.fire('click');
  p.els['diag-btn'].fire('click');
  assert.ok(!everyText(p).includes(APP_TOKEN), '화면 글자·입력칸');
  assert.ok(!JSON.stringify(p.storage).includes(APP_TOKEN), 'localStorage');
  assert.ok(!p.els['diag-report'].value.includes(APP_TOKEN), '복사 보고서');
  const others = p.bridge.calls.filter((c) => c.name !== 'getInfoToken');
  assert.ok(!JSON.stringify(others).includes(APP_TOKEN), '다른 다리 호출 인자');
  assert.ok(!PAGE_SCRIPT.includes('console.'), '콘솔 로그를 쓰지 않는다');
  // 토큰은 boardInfo의 인자로만 서버에 간다 (boardPoll·boardReport로는 가지 않는다)
  assert.equal(p.pending.length, 0);
  assert.equal(p.reports.length, 0);
});

test('앱 모드: getInfoToken이 예외를 던져도 화면은 계속 돈다', () => {
  const bridge = makeBridge({ infoToken: APP_TOKEN });
  const makeApi = bridge.api;
  bridge.api = (els) => { const a = makeApi(els); a.getInfoToken = () => { throw new Error('boom'); }; return a; };
  const p = openPage({ bridge });
  assert.equal(p.infos.length, 0);
  deliver(p, ev('pollOk'));
  assert.equal(p.els.call.hidden, false);
});

test('웹 모드: getInfoToken을 부르지 않고 저장된 토큰으로 boardInfo를 부른다 (이전과 같다)', () => {
  const p = openPage({ stored: saved(2, 5) });
  assert.deepEqual(p.infos.map((i) => i.args), [[TOKEN, 2, 5, 0]]);
  assert.ok(!('ChilpariBoardBridge' in p.sandbox.window));
});

test('급식·일정은 30분마다 다시 받는다 (타이머를 더 만들지 않고 시계가 확인한다)', () => {
  const p = openPage({ stored: saved() });
  assert.equal(p.infos.length, 1);
  p.clock.now += 29 * 60 * 1000;
  p.timers.find((t) => t.kind === 'interval' && t.ms === 1000).fn();
  assert.equal(p.infos.length, 1);
  p.clock.now += 2 * 60 * 1000;
  p.timers.find((t) => t.kind === 'interval' && t.ms === 1000).fn();
  assert.equal(p.infos.length, 2);
});

// ---------- 주간 시간표 (이슈 #93, #138) ----------
// 서버 날짜(info.ymd) 2026-12-10(목). 이번 주는 12/7~12/11, 다음 주는 12/14~12/18.
const withTimetable = (timetable, ymd = '20261210') => ({ ok: true, configured: true, info: { ...INFO_OK.info, ymd, timetable } });
const day = (ymd, ...periods) => ({ ymd, periods: periods.map(([period, subject]) => ({ period, subject })) });
const TT_OK = { status: 'ok', weekStartYmd: '20261207', weekOffset: 0, updatedYmd: '20261210', updatedHm: '10:05', days: [
  day('20261207', [1, '가명국어']), day('20261208', [1, '가명영어']), day('20261209', [1, '가명과학'], [3, '가명미술']), day('20261210', [1, '가명수학'], [2, '가명체육']), day('20261211'),
] };
const TT_NEXT = { status: 'ok', weekStartYmd: '20261214', weekOffset: 1, updatedYmd: '20261210', updatedHm: '10:06', days: [
  day('20261214', [1, '다음음악']), day('20261215'), day('20261216', [2, '다음미술']), day('20261217'), day('20261218', [1, '다음체육']),
] };
const diagReportOf = (p) => { openDiag(p); return p.els['diag-report'].value; };
const ttGrid = (p) => { const t = p.els['tt-table'].children[0]; return t ? t.children.map((tr) => tr.children.map((c) => ({ text: c.tag === 'td' && / s( |$)/.test(c.className) ? c.children.map((k) => k.textContent).join('') : c.textContent, cls: c.className.split(' ')[0], full: c.className, kids: c.tag === 'td' ? [] : c.children.map((k) => k.textContent) }))) : null; };
const ttCells = (p) => ttGrid(p).slice(1).map((row) => row.slice(1).map((c) => c.text));
const ttMarks = (p) => ttGrid(p)[0].slice(1).map((c) => c.cls);
const tickNow = (p) => p.timers.find((t) => t.kind === 'interval' && t.ms === 1000).fn();
const nextReply = (tt) => ({ ok: true, configured: true, info: { ...INFO_OK.info, timetable: tt } });

test('시간표: 한 화면에 시계·지금 카드·하루 카드·시간표·급식·일정·공지·바닥 줄이 모두 대기 화면 안에 있다', () => {
  const ids = ['id="top"', 'id="now"', 'id="strip"', 'id="tl"', 'id="timetable"', 'id="meal"', 'id="ev"', 'id="notice-card"', 'id="bottom"'];
  const order = ids.map((x) => PAGE.indexOf(x));
  assert.ok(order.every((i) => i > 0) && order.every((v, i) => i === 0 || v > order[i - 1]), '시계 → 지금 → 하루 카드 → 시간표 → 급식 → 일정 → 공지 → 바닥 줄 순서');
  const standby = PAGE.match(/<main id="standby" hidden>([\s\S]*?)<\/main>/)[1];
  for (const id of ids.concat(['id="canvas"', 'id="notices"', 'id="diag-btn"', 'id="theme-btn"', 'id="gear"'])) assert.ok(standby.includes(id), `${id}는 대기 화면 안`);
  assert.ok(PAGE.indexOf('id="standby"') < PAGE.indexOf('id="bottom"') && PAGE.indexOf('id="bottom"') < PAGE.indexOf('id="diag"'));
  const p = openPage({ stored: saved() });
  assert.equal(p.els.timetable.hidden, false, '시간표 카드는 늘 보인다 (내용이 없으면 안내 글)');
  assert.equal(p.els['tt-msg'].textContent, '시간표를 불러오는 중입니다.', '받기 전');
  assert.equal(p.els.notices.hidden, true);
  assert.equal(p.els['notices-empty'].hidden, false, '공지가 없으면 안내 글');
});

const cssOf = () => PAGE.slice(PAGE.indexOf('<style>'), PAGE.indexOf('</style>'));
const ruleOf = (css, sel) => { const m = css.match(new RegExp(`(?:^|\\n)\\s*${sel.replace(/[#.\[\]="()]/g, '\\$&')} \\{([^}]*)\\}`)); return m ? m[1] : ''; };

test('레이아웃: 1920x1080 캔버스에 3배치가 모두 바닥 줄(foot) 행을 갖고, 그리드 칸이 겹치거나 빠지지 않는다', () => {
  const css = cssOf();
  assert.match(ruleOf(css, '.canvas'), /width: 1920px;[^}]*height: 1080px/);
  assert.match(ruleOf(css, '#standby, #call'), /position: fixed; top: 0; right: 0; bottom: 0; left: 0/); // inset은 Chromium 87부터라 쓰지 않는다(2026-12-31, tools/client-compat.mjs)
  const AREAS = { a: ['clk', 'strip', 'now', 'week', 'notice', 'meal', 'ev', 'foot'], b: ['clk', 'tl', 'week', 'now', 'meal', 'ev', 'notice', 'foot'], c: ['clk', 'now', 'strip', 'week', 'meal', 'ev', 'notice', 'foot'] };
  for (const [lay, want] of Object.entries(AREAS)) {
    const rule = css.match(new RegExp(`html\\[data-lay="${lay}"\\] #canvas \\{([^}]*)\\}`))[1];
    const rows = rule.match(/grid-template-areas: ([^;]*);/)[1].match(/"[^"]*"/g).map((r) => r.slice(1, -1).trim().split(/\s+/));
    const cols = rule.match(/grid-template-columns: ([^;]*);/)[1].trim().split(/\s+/).length;
    const rowSizes = rule.match(/grid-template-rows: ([^;]*);/)[1].trim().split(/\s+/);
    assert.equal(rows.length, rowSizes.length, `${lay}: 행 수와 영역 줄 수가 같다`);
    assert.ok(rows.every((r) => r.length === cols), `${lay}: 모든 줄이 ${cols}칸`);
    assert.deepEqual([...new Set(rows.flat())].sort(), [...want].sort(), `${lay}: 영역 이름`);
    assert.deepEqual(rows.at(-1), Array(cols).fill('foot'), `${lay}: 맨 아래 줄이 바닥 줄`);
    // 고정 높이 합 + 간격 + 위아래 여백이 1080을 넘지 않는다 (1fr은 남는 칸)
    const fixed = rowSizes.filter((x) => /px$/.test(x)).reduce((a, x) => a + parseInt(x, 10), 0);
    assert.ok(fixed + 14 * (rowSizes.length - 1) + 24 + 14 < 1080 - 200, `${lay}: 고정 높이 ${fixed}`);
    assert.ok(rowSizes.includes('1fr'), `${lay}: 늘어나는 행이 하나 있다`);
  }
  for (const [id, area] of [['#top', 'clk'], ['#now', 'now'], ['#strip', 'strip'], ['#tl', 'tl'], ['#timetable', 'week'], ['#meal', 'meal'], ['#ev', 'ev'], ['#notice-card', 'notice'], ['#bottom', 'foot']]) assert.ok([...css.matchAll(new RegExp(`(?:^|[\\n}])\\s*${id} \\{([^}]*)\\}`, 'g'))].some((m) => new RegExp(`grid-area: ${area};`).test(m[1])), `${id}는 ${area} 영역`);
  assert.match(css, /html\[data-lay="a"\] #tl \{ display: none; \}/);
  assert.match(css, /html\[data-lay="b"\] #strip \{ display: none; \}/);
  assert.match(css, /html\[data-lay="c"\] #tl \{ display: none; \}/);
});

test('레이아웃: 터치 단추는 64px 이상이고, 글꼴은 시스템 글꼴뿐(외부 글꼴·이미지 없음)이며, 글자가 크다', () => {
  const css = cssOf();
  assert.match(ruleOf(css, '#bottom button'), /min-height: 64px/, '진단·화면 설정·연결 설정');
  assert.match(css, /#tt-head button \{[^}]*min-height: 64px/, '◀ ▶ 이번 주');
  assert.match(ruleOf(css, '#theme .opt'), /min-height: 96px/, '화면 설정 단추');
  assert.match(ruleOf(css, '#theme-close-btn'), /min-height: 72px/);
  assert.ok(!/@font-face|url\(|@import/.test(css), '외부 글꼴·이미지·가져오기 없음');
  assert.match(css, /--font: -apple-system[^;]*system-ui, sans-serif;/);
  assert.match(css, /html\[data-lay="a"\] #clock \{ font-size: 172px; \}/, '맨 위 오늘 하루 막대가 들어갈 자리만큼 줄였다 (2026-12-31)');
  assert.match(ruleOf(css, '#call-title'), /font-size: 280px/);
  for (const sel of ['#meal-list li', '#notices li', '.p .s']) assert.ok(/font-size: (\d+)px/.test(ruleOf(css, sel)) && Number(ruleOf(css, sel).match(/font-size: (\d+)px/)[1]) >= 22, `${sel} 글자 22px 이상`);
});

// 배치마다 #canvas 규칙의 변수(px)와 그리드 행 높이를 읽어, 시간표·학사일정 카드에 들어갈 높이를 더해 본다 (2026-12-30 현장 확인: 7교시 표 아래가 잘리고 학사일정이 2개만 보였다)
const layoutOf = (css, lay) => {
  const rule = css.match(new RegExp(`html\\[data-lay="${lay}"\\] #canvas \\{([^}]*)\\}`))[1];
  const v = Object.fromEntries([...rule.matchAll(/--([\w-]+): (\d+)px;/g)].map((m) => [m[1], Number(m[2])]));
  const areas = rule.match(/grid-template-areas: ([^;]*);/)[1].match(/"[^"]*"/g).map((r) => r.slice(1, -1).trim().split(/\s+/));
  const sizes = rule.match(/grid-template-rows: ([^;]*);/)[1].trim().split(/\s+/);
  const base = ruleOf(css, '#canvas');
  const gap = Number(base.match(/gap: (\d+)px/)[1]);
  const [pt0, , pb] = base.match(/padding: (\d+)px (\d+)px (\d+)px/).slice(1).map(Number);
  // 맨 위 오늘 하루 막대가 보이면 위 여백이 커진다 (2026-12-31): 늘 더 좁은 쪽으로 센다
  const pt = Math.max(pt0, Number(ruleOf(css, '#canvas.withbar').match(/padding-top: (\d+)px/)[1]));
  const fixed = sizes.filter((x) => x !== '1fr').reduce((a, x) => a + parseInt(x, 10), 0);
  const fr = 1080 - pt - pb - gap * (sizes.length - 1) - fixed;
  const rowPx = sizes.map((x) => (x === '1fr' ? fr : parseInt(x, 10)));
  const areaHeight = (name) => { const rows = areas.map((r, i) => (r.includes(name) ? i : -1)).filter((i) => i >= 0); return rows.reduce((a, i) => a + rowPx[i], 0) + gap * (rows.length - 1); };
  return { v, areaHeight };
};

test('레이아웃: 시간표는 7교시·8교시·12교시까지, 학사일정은 5줄이 카드 안에 다 들어간다 (3배치)', () => {
  const css = cssOf();
  assert.match(ruleOf(css, '.g'), /border: 1px solid/);
  const CARD_BORDER = 2; // 유리 카드 위아래 테두리 1px씩 (box-sizing: border-box)
  assert.match(ruleOf(css, '#timetable'), /padding: var\(--tt-pt\) 26px var\(--tt-pb\)/);
  assert.match(ruleOf(css, '#tt-head'), /height: var\(--tt-head\)/);
  assert.match(ruleOf(css, '#tt-table th'), /height: var\(--tt-th\)/);
  assert.match(ruleOf(css, '#tt-table td, #tt-table th.period'), /font-size: var\(--fs\); line-height: var\(--lh\)/, '교시 줄 높이는 px 변수 (기기 글꼴의 줄 높이에 흔들리지 않게)');
  assert.match(ruleOf(css, '#tt-table'), /--fs: var\(--tt-fs7\); --lh: var\(--tt-lh7\)/);
  assert.match(ruleOf(css, '#tt-table.r8'), /--fs: var\(--tt-fs8\); --lh: var\(--tt-lh8\)/);
  assert.match(ruleOf(css, '#tt-table.r9'), /--fs: var\(--tt-fs12\); --lh: var\(--tt-lh12\)/);
  assert.match(ruleOf(css, '#tt-table td.s span'), /-webkit-line-clamp: 2/, '긴 과목은 두 줄까지');
  assert.match(ruleOf(css, '#ev'), /padding: var\(--ev-pt\) var\(--ev-px\) var\(--ev-pb\)/);
  assert.match(ruleOf(css, '#ev .hd'), /height: var\(--ev-hd\); margin: 0/);
  assert.match(ruleOf(css, '.ei'), /height: var\(--ev-row\)/);
  assert.match(ruleOf(css, '#ev-list'), /gap: var\(--ev-gap\)/);
  assert.ok(!/\.ei:nth-child/.test(css), '학사일정 줄을 CSS로 숨기지 않는다 (개수는 eventItems가 정한다)');
  for (const lay of ['a', 'b', 'c']) {
    const { v, areaHeight } = layoutOf(css, lay);
    for (const k of ['tt-pt', 'tt-pb', 'tt-head', 'tt-th', 'tt-lh7', 'tt-fs7', 'tt-lh8', 'tt-fs8', 'tt-lh12', 'tt-fs12', 'ev-pt', 'ev-pb', 'ev-px', 'ev-hd', 'ev-row', 'ev-gap', 'ev-fs']) assert.ok(Number.isInteger(v[k]), `${lay}: --${k}`);
    const week = areaHeight('week');
    for (const [rows, lh, fs] of [[7, v['tt-lh7'], v['tt-fs7']], [8, v['tt-lh8'], v['tt-fs8']], [12, v['tt-lh12'], v['tt-fs12']]]) {
      const need = CARD_BORDER + v['tt-pt'] + v['tt-head'] + v['tt-th'] + rows * (lh + 1) + v['tt-pb']; // 줄마다 윗선 1px
      assert.ok(need <= week, `${lay}: ${rows}교시 표 ${need}px <= 카드 ${week}px`);
      assert.ok(fs <= lh, `${lay}: ${rows}교시 글자 ${fs}px가 줄 ${lh}px 안`);
    }
    assert.ok(v['tt-fs7'] >= 26, `${lay}: 7교시까지는 글자 26px 이상`);
    const ev = areaHeight('ev');
    const needEv = CARD_BORDER + v['ev-pt'] + v['ev-hd'] + EVENT_MAX * v['ev-row'] + (EVENT_MAX - 1) * v['ev-gap'] + v['ev-pb'];
    assert.ok(needEv <= ev, `${lay}: 학사일정 ${EVENT_MAX}줄 ${needEv}px <= 카드 ${ev}px`);
    assert.ok(v['ev-fs'] >= 24 && v['ev-fs'] * 1.2 <= v['ev-row'], `${lay}: 학사일정 글자 ${v['ev-fs']}px`);
    assert.ok(v['tt-head'] >= (lay === 'c' ? 56 : 64), `${lay}: 주 이동 단추 높이`);
  }
});

test('레이아웃: 캔버스를 창 크기에 맞춰 줄이고 늘리며 16:9가 아니면 가운데 레터박스로 둔다', () => {
  const p = openPage({ stored: saved() });
  const fit = (w, h) => { p.sandbox.window.innerWidth = w; p.sandbox.window.innerHeight = h; vm.runInContext('fitCanvases()', p.sandbox); return ['canvas', 'call-canvas'].map((id) => [p.els[id].style.transform, p.els[id].style.left, p.els[id].style.top]); };
  // [너비, 높이, 배율, 왼쪽, 위쪽]
  const rows = [[1920, 1080, 1, 0, 0], [3840, 2160, 2, 0, 0], [1280, 720, 1280 / 1920, 0, 0], [1600, 1200, 1600 / 1920, 0, 150], [1920, 1200, 1, 0, 60], [2560, 1080, 1, 320, 0], [960, 1080, 0.5, 0, 270]];
  for (const [w, h, scale, left, top] of rows) {
    const [a, b] = fit(w, h);
    assert.deepEqual(a, [`scale(${scale})`, `${left}px`, `${top}px`], `${w}x${h}`);
    assert.deepEqual(b, a, '호출 화면도 같은 방식');
  }
  const before = fit(1920, 1080);
  p.sandbox.window.innerWidth = 0; p.sandbox.window.innerHeight = 0;
  vm.runInContext('fitCanvases()', p.sandbox);
  assert.deepEqual(['canvas', 'call-canvas'].map((id) => [p.els[id].style.transform, p.els[id].style.left, p.els[id].style.top]), before, '창 크기를 모르면 그대로 둔다');
});

test('시간표: 요일×교시 표로 보이고 오늘 열은 강조, 지난 요일은 흐리게, 앞으로는 보통', () => {
  const p = openPage({ stored: saved(2, 5) });
  p.infos[0].ok(withTimetable(TT_OK));
  assert.equal(p.els.timetable.hidden, false);
  assert.equal(p.els['tt-week'].textContent, '이번 주 12/7~12/11');
  assert.deepEqual(ttGrid(p)[0].slice(1).map((c) => c.kids), [['월', '12/7'], ['화', '12/8'], ['수', '12/9'], ['목', '12/10'], ['금', '12/11']]);
  assert.deepEqual(ttCells(p), [['가명국어', '가명영어', '가명과학', '가명수학', ''], ['', '', '', '가명체육', ''], ['', '', '가명미술', '', '']]);
  assert.deepEqual(ttGrid(p).slice(1).map((row) => row[0].text), ['1', '2', '3'], '교시');
  assert.deepEqual(ttMarks(p), ['past', 'past', 'past', 'today', 'future']);
  assert.deepEqual(ttGrid(p)[2].slice(1).map((c) => c.cls), ['past', 'past', 'past', 'today', 'future'], '칸도 같은 표시');
  assert.equal(p.els['tt-note'].textContent, 'NEIS 시간표 · 갱신 10:05 · 실제와 다를 수 있음');
  assert.equal(p.els['tt-msg'].hidden, true);
  assert.deepEqual(mealState(p), INFO_OK_MEAL, '급식 구획에는 시간표 줄이 없다');
  assert.deepEqual(evState(p).items, INFO_OK_EV, '일정 구획에도 없다');
});

test('시간표: 오늘은 서버 날짜 기준이다 (기기 시계가 달라도 같다). 서버 날짜가 그 주 밖(주말)이면 강조도 흐림도 없다', () => {
  const p = openPage({ stored: saved(), clock: { now: Date.parse('2026-12-14T03:00:00.000Z') } }); // 기기는 월요일
  p.infos[0].ok(withTimetable(TT_OK));
  assert.deepEqual(ttMarks(p), ['past', 'past', 'past', 'today', 'future'], '서버가 알려 준 목요일');
  for (const ymd of ['20261212', '20261213']) {
    const w = openPage({ stored: saved() });
    w.infos[0].ok(withTimetable(TT_OK, ymd));
    assert.deepEqual(ttMarks(w), ['plain', 'plain', 'plain', 'plain', 'plain'], ymd);
  }
  const none = openPage({ stored: saved() });
  none.infos[0].ok({ ok: true, configured: true, info: { meals: INFO_OK.info.meals, events: INFO_OK.info.events, timetable: TT_OK } });
  assert.equal(none.els['tt-table'].children.length, 0, '서버 날짜가 없으면 오늘을 몰라 시간표를 그리지 않는다');
  assert.equal(none.els['tt-msg'].textContent, '시간표 정보가 없습니다.');
  assert.equal(none.els['tt-prev'].hidden, true);
});

test('시간표: 토·일은 기본 주가 다음 주이고, 주말에도 ◀ ▶ 버튼이 있다 (경계 표, #138)', () => {
  const weekTt = { ...TT_NEXT, weekOffset: 0 }; // 서버가 주말에 돌려주는 모양: 다음 주 월~금, weekOffset 0
  for (const [ymd, weekend, label, thisLabel] of [['20261211', false, '이번 주 12/7~12/11', '이번 주'], ['20261212', true, '다음 주 12/14~12/18', '다음 주'], ['20261213', true, '다음 주 12/14~12/18', '다음 주'], ['20261214', false, '이번 주 12/14~12/18', '이번 주']]) {
    const p = openPage({ stored: saved() });
    p.infos[0].ok(withTimetable(ymd === '20261211' ? TT_OK : weekTt, ymd));
    assert.equal(p.els['tt-week'].textContent, label, ymd);
    for (const id of ['tt-prev', 'tt-next', 'tt-this']) assert.equal(p.els[id].hidden, false, `${ymd}/${id}: 주말에도 버튼을 숨기지 않는다`);
    assert.equal(p.els['tt-prev'].disabled, false, ymd);
    assert.equal(p.els['tt-next'].disabled, false, ymd);
    assert.equal(p.els['tt-this'].disabled, true, '기본 주에서는 돌아가기 버튼이 비활성');
    assert.equal(p.els['tt-this'].textContent, thisLabel, ymd);
    assert.ok(ttGrid(p), ymd);
    if (weekend) assert.deepEqual(ttMarks(p), ['plain', 'plain', 'plain', 'plain', 'plain'], '주말에는 오늘 강조 없음');
  }
  // 주말에 ▶는 기본 주(다음 주)의 다음 주 = 서버 weekOffset 1, ◀는 방금 끝난 이번 주(-1)
  const w = openPage({ stored: saved() });
  w.infos[0].ok(withTimetable({ ...TT_NEXT, weekOffset: 0 }, '20261212'));
  w.els['tt-next'].fire('click');
  assert.deepEqual(w.infos[1].args, [TOKEN, 2, 5, 1]);
  assert.equal(w.els['tt-week'].textContent, '12/21~12/25');
  w.els['tt-prev'].fire('click'); w.els['tt-prev'].fire('click');
  assert.equal(w.els['tt-week'].textContent, '이번 주 12/7~12/11', '주말의 ◀ 한 번 = 이번 주(오늘이 든 주)');
  // 주말 밤 → 월요일 0시: 새 정보를 받아도 버튼은 그대로이고 이름만 바뀐다
  const roll = openPage({ stored: saved() });
  roll.infos[0].ok(withTimetable({ ...TT_NEXT, weekOffset: 0 }, '20261213'));
  roll.clock.now += 31 * 60 * 1000;
  tickNow(roll);
  roll.infos[1].ok(withTimetable({ ...TT_NEXT, weekOffset: 0 }, '20261214'));
  assert.equal(roll.els['tt-this'].textContent, '이번 주');
  assert.equal(roll.els['tt-next'].hidden, false);
});

test('시간표: 급식·일정이 없어도 시간표만 보인다. 이번 주 시간표를 쓸 수 없으면(오류·미지원·학급 모름·설정 없음) 표와 버튼을 빼고 안내 글만 보인다', () => {
  const only = openPage({ stored: saved() });
  only.infos[0].ok({ ok: true, configured: true, info: { ymd: '20261210', meals: { status: 'error', items: [] }, events: { status: 'error', today: [], upcoming: [] }, timetable: TT_OK } });
  assert.equal(only.els['tt-msg'].hidden, true);
  assert.equal(only.els['tt-table'].children.length, 1);
  infoEmpty(only);
  // [상태, 안내 글]
  for (const [status, msg] of [['error', '시간표를 불러오지 못했습니다.'], ['unsupported', '시간표 정보가 없습니다.'], ['none', '시간표 정보가 없습니다.']]) {
    const p = openPage({ stored: saved() });
    p.infos[0].ok(withTimetable({ status, days: [], code: 'ERROR-336' }));
    assert.equal(p.els.timetable.hidden, false, '카드는 남고 안내 글만 보인다');
    assert.equal(p.els['tt-table'].children.length, 0, status);
    assert.equal(p.els['tt-msg'].hidden, false, status);
    assert.equal(p.els['tt-msg'].textContent, msg, status);
    for (const id of ['tt-prev', 'tt-this', 'tt-next']) assert.equal(p.els[id].hidden, true, `${status}/${id}`);
    assert.deepEqual(mealState(p), INFO_OK_MEAL, status);
    assert.deepEqual(evState(p).items, INFO_OK_EV, status);
    assert.ok(!everyText(p).includes('NEIS 시간표'), status);
  }
  const off = openPage({ stored: saved() });
  off.infos[0].ok(withTimetable(TT_OK));
  off.infos[0].ok({ ok: true, configured: false });
  assert.equal(off.els['tt-table'].children.length, 0, '설정이 사라지면 표를 지운다');
  assert.equal(off.els['tt-msg'].textContent, '시간표 정보가 없습니다.');
  assert.equal(off.els['tt-prev'].hidden, true);
});

test('시간표: 이번 주 내용이 없으면(방학·휴업) 안내 글과 버튼을 보여 다음 주로 넘길 수 있다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(withTimetable({ status: 'empty', days: [], weekStartYmd: '20261207', weekOffset: 0 }));
  assert.equal(p.els.timetable.hidden, false);
  assert.equal(p.els['tt-table'].children.length, 0);
  assert.equal(p.els['tt-msg'].hidden, false);
  assert.match(p.els['tt-msg'].textContent, /시간표가 없습니다/);
  assert.equal(p.els['tt-note'].textContent, '');
  p.els['tt-next'].fire('click');
  p.infos[1].ok(nextReply(TT_NEXT));
  assert.deepEqual(ttCells(p)[0][0], '다음음악');
});

test('시간표: 과목 글자는 글자로만 넣는다 (태그가 와도 화면 구조가 되지 않는다)', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(withTimetable({ ...TT_OK, days: [day('20261207', [1, '<img src=x onerror=1>']), ...TT_OK.days.slice(1)] }));
  assert.equal(ttCells(p)[0][0], 'img src=x onerror=1', '꺾쇠는 지우고 글자로만 넣는다');
  assert.ok(!PAGE.includes('innerHTML'));
});

test('시간표: boardInfo에는 설정의 학년·반과 이동 값 0이 간다 (웹 모드와 앱 모드)', () => {
  assert.deepEqual(openPage({ stored: saved(3, 11) }).infos[0].args, [TOKEN, 3, 11, 0]);
  const app = openApp({ settings: JSON.stringify({ grade: 2, class: 7 }), infoToken: APP_TOKEN });
  assert.deepEqual(app.infos[0].args, [APP_TOKEN, 2, 7, 0]);
});

test('시간표: ▶를 누를 때만 서버를 부르고, 받으면 그 주 표(강조 없음)와 주 표시가 나온다. 받는 동안은 이전 표를 흐리게 남긴다', () => {
  const p = openPage({ stored: saved(2, 5) });
  p.infos[0].ok(withTimetable(TT_OK));
  assert.equal(p.els['tt-this'].disabled, true);
  assert.equal(p.infos.length, 1, '받아 둔 것은 기본 주뿐');
  p.els['tt-next'].fire('click');
  assert.equal(p.infos.length, 2);
  assert.deepEqual(p.infos[1].args, [TOKEN, 2, 5, 1]);
  assert.equal(p.els['tt-week'].textContent, '다음 주 12/14~12/18');
  assert.equal(p.els['tt-this'].disabled, false);
  assert.equal(p.els['tt-table'].className, 'loading', '받는 동안 이전 표를 흐리게 유지한다 (깜빡임 없음)');
  assert.ok(ttGrid(p), '표가 사라지지 않는다');
  assert.equal(p.els['tt-msg'].hidden, true);
  p.infos[1].ok(nextReply(TT_NEXT));
  assert.deepEqual(ttCells(p), [['다음음악', '', '', '', '다음체육'], ['', '', '다음미술', '', '']]);
  assert.deepEqual(ttMarks(p), ['plain', 'plain', 'plain', 'plain', 'plain'], '오늘이 없는 주는 강조 없음');
  assert.equal(p.els['tt-table'].className, '');
  assert.equal(p.els['tt-note'].textContent, 'NEIS 시간표 · 갱신 10:06 · 실제와 다를 수 있음');
  // 기본 주로 돌아가기는 서버를 부르지 않는다
  p.els['tt-this'].fire('click');
  assert.equal(p.infos.length, 2);
  assert.equal(p.els['tt-week'].textContent, '이번 주 12/7~12/11');
  assert.deepEqual(ttMarks(p), ['past', 'past', 'past', 'today', 'future']);
  assert.equal(p.els['tt-this'].disabled, true);
  // 받아 둔 주로 다시 가면 서버를 부르지 않고 바로 보인다
  p.els['tt-next'].fire('click');
  assert.equal(p.infos.length, 2);
  assert.equal(ttCells(p)[0][0], '다음음악');
});

test('시간표: ◀ ▶로 지난 주·먼 주까지 넘기고, 이동 값(음수 포함)이 그대로 서버에 간다. 라벨은 이번 주/다음 주/지난 주/날짜만', () => {
  const p = openPage({ stored: saved(2, 5) });
  p.infos[0].ok(withTimetable(TT_OK));
  const labels = [];
  const go = (id, ok) => { p.els[id].fire('click'); labels.push(p.els['tt-week'].textContent); if (ok !== undefined) p.infos.at(-1).ok(nextReply(ok)); };
  go('tt-prev', { ...TT_NEXT, weekStartYmd: '20261130', weekOffset: -1, days: [day('20261130', [1, '지난음악'])] });
  assert.deepEqual(p.infos.at(-1).args, [TOKEN, 2, 5, -1]);
  assert.equal(ttCells(p)[0][0], '지난음악');
  go('tt-prev', { ...TT_NEXT, weekStartYmd: '20261123', weekOffset: -2, days: [day('20261123', [1, '그전음악'])] });
  assert.deepEqual(p.infos.at(-1).args, [TOKEN, 2, 5, -2]);
  go('tt-next'); go('tt-next'); go('tt-next'); // -1(받아 둠), 0(기본 주), 1
  assert.equal(p.infos.at(-1).args[3], 1);
  p.infos.at(-1).ok(nextReply(TT_NEXT));
  go('tt-next', { ...TT_NEXT, weekStartYmd: '20261221', weekOffset: 2, days: [day('20261221', [1, '겨울음악'])] });
  assert.deepEqual(labels, ['지난 주 11/30~12/4', '11/23~11/27', '지난 주 11/30~12/4', '이번 주 12/7~12/11', '다음 주 12/14~12/18', '12/21~12/25']);
  assert.equal(ttCells(p)[0][0], '겨울음악');
});

test('시간표: ±26주 끝에서는 그쪽 버튼이 비활성이고 더 넘어가지 않는다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(withTimetable(TT_OK));
  const answered = new Set([p.infos[0]]);
  for (let i = 0; i < 40; i++) {
    p.els['tt-prev'].fire('click');
    const last = p.infos.at(-1);
    if (!answered.has(last)) { answered.add(last); last.ok(nextReply(TT_NEXT)); }
  }
  assert.equal(p.els['tt-prev'].disabled, true);
  assert.equal(p.els['tt-next'].disabled, false);
  assert.equal(Math.min(...p.infos.map((i) => i.args[3])), -26, '요청한 이동 값은 -26을 넘지 않는다');
  assert.equal(p.els['tt-week'].textContent, '6/8~6/12', '12/7에서 26주 전');
  p.els['tt-prev'].fire('click');
  assert.equal(p.els['tt-week'].textContent, '6/8~6/12', '더 넘어가지 않는다');
});

test('시간표: 넘기는 중 연타는 요청 하나로 합치고, 끝난 뒤 지금 보는 주만 한 번 더 받는다. 기본 주 응답은 진단·급식에 영향이 없다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(withTimetable(TT_OK));
  const before = diagReportOf(p);
  p.els['diag-close-btn'].fire('click');
  p.els['tt-next'].fire('click'); p.els['tt-next'].fire('click'); p.els['tt-next'].fire('click');
  assert.equal(p.infos.length, 2, '연타해도 하나');
  assert.deepEqual(p.infos[1].args, [TOKEN, 2, 5, 1]);
  assert.equal(p.els['tt-week'].textContent, '12/28~1/1', '화면은 눌린 만큼 넘어가 있다');
  p.infos[1].ok(nextReply(TT_NEXT)); // 1주 응답이 오면 지금 보는 3주 뒤만 받는다 (2주는 건너뜀)
  assert.equal(p.infos.length, 3);
  assert.equal(p.infos[2].args[3], 3);
  assert.equal(diagReportOf(p), before, '진단 보고서는 기본 주 상태 그대로');
  p.els['diag-close-btn'].fire('click');
  p.infos[2].ok(nextReply({ status: 'error', days: [], code: 'ERROR-336' }));
  assert.equal(p.els['tt-msg'].textContent, '시간표를 불러오지 못했습니다.');
  assert.deepEqual(mealState(p), INFO_OK_MEAL);
  assert.deepEqual(evState(p).items, INFO_OK_EV);
  assert.equal(p.infos.length, 3);
});

test('시간표: 스와이프(좌→우 지난 주, 우→좌 다음 주). 가로 이동이 작거나 세로가 크면 무시한다 (표)', () => {
  const touch = (x, y) => ({ touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }] });
  const end = (x, y) => ({ touches: [], changedTouches: [{ clientX: x, clientY: y }] });
  // [시작, 끝, 기대 이동(0=무시)]
  const rows = [[[400, 300], [520, 310], -1], [[520, 300], [400, 310], 1], [[400, 300], [481, 300], -1], [[400, 300], [479, 300], 0], [[400, 300], [320, 300], 1], [[400, 300], [321, 300], 0],
    [[400, 300], [520, 480], 0], [[400, 300], [520, 360], -1], [[400, 300], [520, 361], 0], [[400, 300], [400, 100], 0], [[400, 300], [405, 302], 0]];
  for (const [from, to, want] of rows) {
    const p = openPage({ stored: saved() });
    p.infos[0].ok(withTimetable(TT_OK));
    p.els.timetable.fire('touchstart', touch(...from));
    p.els.timetable.fire('touchend', end(...to));
    const expected = want === 0 ? '이번 주 12/7~12/11' : null;
    if (want === 0) { assert.equal(p.els['tt-week'].textContent, expected, JSON.stringify([from, to])); assert.equal(p.infos.length, 1); }
    else { assert.deepEqual(p.infos.at(-1).args, [TOKEN, 2, 5, want], JSON.stringify([from, to])); }
  }
  // 두 손가락, 시작 없이 끝, 취소된 터치는 무시
  const q = openPage({ stored: saved() });
  q.infos[0].ok(withTimetable(TT_OK));
  q.els.timetable.fire('touchstart', { touches: [{ clientX: 100, clientY: 100 }, { clientX: 300, clientY: 100 }], changedTouches: [] });
  q.els.timetable.fire('touchend', end(400, 100));
  q.els.timetable.fire('touchend', end(400, 100));
  q.els.timetable.fire('touchstart', touch(400, 100));
  q.els.timetable.fire('touchcancel', {});
  q.els.timetable.fire('touchend', end(600, 100));
  assert.equal(q.infos.length, 1);
  assert.equal(q.els['tt-week'].textContent, '이번 주 12/7~12/11');
});

test('시간표: 기본 주가 아닌 주를 보다가 60초가 지나면 기본 주로 돌아온다 (타이머를 더 만들지 않고 시계가 확인한다). 버튼·스와이프 조작마다 60초를 새로 센다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(withTimetable(TT_OK));
  const timersBefore = p.timers.length;
  p.els['tt-next'].fire('click');
  p.infos[1].ok(nextReply(TT_NEXT));
  assert.equal(p.timers.length, timersBefore, '타이머를 더 만들지 않는다');
  p.clock.now += 59 * 1000; tickNow(p);
  assert.equal(p.els['tt-week'].textContent, '다음 주 12/14~12/18');
  p.els['tt-prev'].fire('click'); p.els['tt-prev'].fire('click'); // 조작: 시간 새로 시작 (지난 주)
  p.infos[2].ok(nextReply({ ...TT_NEXT, weekStartYmd: '20261130', weekOffset: -1 }));
  p.clock.now += 59 * 1000; tickNow(p);
  assert.equal(p.els['tt-week'].textContent, '지난 주 11/30~12/4', '누른 뒤 59초');
  p.els.timetable.fire('touchstart', { touches: [{ clientX: 100, clientY: 100 }], changedTouches: [] });
  p.els.timetable.fire('touchend', { touches: [], changedTouches: [{ clientX: 300, clientY: 100 }] }); // 스와이프도 조작
  assert.equal(p.els['tt-week'].textContent, '11/23~11/27');
  p.clock.now += 59 * 1000; tickNow(p);
  assert.equal(p.els['tt-week'].textContent, '11/23~11/27', '스와이프 뒤 59초');
  p.clock.now += 2 * 1000; tickNow(p);
  assert.equal(p.els['tt-week'].textContent, '이번 주 12/7~12/11');
  assert.deepEqual(ttMarks(p), ['past', 'past', 'past', 'today', 'future']);
  assert.equal(p.els['tt-this'].disabled, true);
  const n = p.infos.length;
  tickNow(p);
  assert.equal(p.infos.length, n, '돌아올 때 서버를 부르지 않는다');
});

test('시간표: 기본 주 새로고침(30분)은 기본 주만 부르고, 기본 주가 넘어가면 받아 둔 다른 주를 버린다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(withTimetable(TT_OK));
  p.els['tt-next'].fire('click');
  p.infos[1].ok(nextReply(TT_NEXT));
  p.els['tt-this'].fire('click');
  p.clock.now += 31 * 60 * 1000; tickNow(p);
  assert.equal(p.infos.length, 3);
  assert.deepEqual(p.infos[2].args, [TOKEN, 2, 5, 0], '새로고침은 기본 주');
  p.infos[2].ok(withTimetable(TT_OK));
  p.els['tt-next'].fire('click'); // 받아 둔 주지만 30분이 지나 낡았으니 다시 받는다 (그동안은 보인다)
  assert.equal(ttCells(p)[0][0], '다음음악');
  assert.equal(p.infos.length, 4);
  p.infos[3].ok(nextReply(TT_NEXT));
  p.els['tt-this'].fire('click');
  // 새 주로 넘어간 응답: 기본 주의 시작이 바뀌면 이전에 받은 다른 주는 버린다
  p.clock.now += 31 * 60 * 1000; tickNow(p);
  p.infos[4].ok(withTimetable({ ...TT_NEXT, weekOffset: 0 }, '20261214'));
  assert.equal(p.els['tt-week'].textContent, '이번 주 12/14~12/18');
  assert.deepEqual(ttMarks(p), ['today', 'future', 'future', 'future', 'future']);
  p.els['tt-next'].fire('click');
  assert.equal(p.infos.at(-1).args[3], 1, '낡은 주는 다시 받는다');
  assert.equal(p.els['tt-table'].className, 'loading');
});

test('시간표: 다음 주를 못 받으면(통신 실패·응답 이상) 안내 글을 보이고 버튼은 그대로, 다시 눌러 재시도한다', () => {
  for (const how of ['fail', 'notok', 'noconfig']) {
    const p = openPage({ stored: saved() });
    p.infos[0].ok(withTimetable(TT_OK));
    p.els['tt-next'].fire('click');
    if (how === 'fail') p.infos[1].fail();
    else if (how === 'notok') p.infos[1].ok({ ok: false, error: 'bad_token' });
    else p.infos[1].ok({ ok: true, configured: false });
    assert.equal(p.els.timetable.hidden, false, how);
    assert.match(p.els['tt-msg'].textContent, /불러오지 못했습니다/, how);
    assert.equal(p.els['tt-week'].textContent, '다음 주 12/14~12/18', how);
    assert.equal(p.els['tt-prev'].disabled, false, '실패해도 화살표는 계속 동작한다');
    assert.equal(p.els['tt-next'].disabled, false, how);
    assert.equal(p.els['tt-note'].textContent, '', how);
    p.els['tt-this'].fire('click'); // 다른 주로 갔다가 다시 오면 다시 받아 본다
    p.els['tt-next'].fire('click');
    assert.equal(p.infos.length, 3, how);
    assert.deepEqual(p.infos[2].args.slice(3), [1], how);
    p.infos[2].ok(nextReply(TT_NEXT));
    assert.equal(ttCells(p)[0][0], '다음음악', how);
  }
});

test('시간표: 다음 주 시간표가 아직 없으면(내용 없음) 안내 글만 보인다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(withTimetable(TT_OK));
  p.els['tt-next'].fire('click');
  p.infos[1].ok(nextReply({ status: 'empty', days: [], weekStartYmd: '20261214', weekOffset: 1 }));
  assert.equal(p.els['tt-table'].children.length, 0);
  assert.match(p.els['tt-msg'].textContent, /이 주의 시간표가 없습니다/);
  assert.equal(p.els['tt-week'].textContent, '다음 주 12/14~12/18');
});

test('시간표: 앱 모드에서도 같은 화면이다 (토큰은 다리에서 받고, 호출이 뜨면 대기 화면째 가려진다)', () => {
  const p = openApp({ settings: JSON.stringify({ grade: 2, class: 7 }), infoToken: APP_TOKEN });
  p.infos[0].ok(withTimetable(TT_OK));
  assert.deepEqual(ttMarks(p), ['past', 'past', 'past', 'today', 'future']);
  p.els['tt-next'].fire('click');
  assert.deepEqual(p.infos[1].args, [APP_TOKEN, 2, 7, 1]);
  assert.equal(p.bridge.of('getInfoToken').length, 2, '누를 때마다 다리에서 새로 받는다');
  p.infos[1].ok(nextReply(TT_NEXT));
  assert.equal(p.els['tt-week'].textContent, '다음 주 12/14~12/18');
  assert.ok(!everyText(p).includes(APP_TOKEN));
  deliver(p, ev('pollOk'));
  assert.equal(p.els.standby.hidden, true);
  assert.equal(p.els.call.hidden, false);
  assert.equal(p.pending.length, 0, '앱 모드는 호출 폴링을 하지 않는다');
});

test('시간표: 앱 모드에서 토큰이 지워졌으면 다음 주를 부르지 않고 안내 글을 보인다', () => {
  const p = openApp({ infoToken: APP_TOKEN });
  p.infos[0].ok(withTimetable(TT_OK));
  p.bridge.infoToken = null;
  p.els['tt-next'].fire('click');
  assert.equal(p.infos.length, 1);
  assert.match(p.els['tt-msg'].textContent, /불러오지 못했습니다/);
});

test('시간표: 호출이 뜨면 대기 화면째 가려지고, 호출 폴링은 시간표와 상관없이 돈다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(withTimetable(TT_OK));
  p.els['tt-next'].fire('click');
  assert.equal(p.pending.length, 1);
  p.pending[0].ok({ ok: true, calls: [callOf(1)], cursor: 1 });
  assert.equal(p.els.standby.hidden, true);
  assert.equal(p.els.call.hidden, false);
});

test('시간표: 진단 화면에 상태 한 줄이 나온다 (표시 중/설정 없음/학교급 미지원/오류 코드/내용 없음/확인 못 함)', () => {
  const cases = [
    [withTimetable(TT_OK), '표시 중'],
    [withTimetable({ status: 'none', periods: [] }), '설정 없음 (학년·반 확인 불가)'],
    [withTimetable({ status: 'unsupported', periods: [] }), '학교급 미지원'],
    [withTimetable({ status: 'error', periods: [], code: 'ERROR-336' }), '오류 (ERROR-336)'],
    [withTimetable({ status: 'empty', periods: [] }), '내용 없음 (이번 주 데이터 없음)'],
    [{ ok: true, configured: false }, '확인 못 함 (NEIS 설정이 없거나 아직 받지 못함)'],
  ];
  for (const [reply, want] of cases) {
    const p = openPage({ stored: saved() });
    p.infos[0].ok(reply);
    assert.ok(diagReportOf(p).split('\n').includes(`시간표: ${want}`), want);
  }
  const before = openPage({ stored: saved() });
  assert.ok(diagReportOf(before).split('\n').includes('시간표: 확인 못 함 (NEIS 설정이 없거나 아직 받지 못함)'), '받기 전');
});

test('시간표: 진단 보고서에는 시간표 내용(과목)이 들어가지 않는다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(withTimetable(TT_OK));
  assert.ok(!diagReportOf(p).includes('가명국어'));
});

// ---------- 진단 화면의 '급식·일정' 줄 (이슈 #92) ----------
const infoDiagLine = (p) => {
  p.els['diag-btn'].fire('click');
  return p.els['diag-report'].value.split('\n').find((l) => l.startsWith('급식·일정: '));
};

test('진단 화면: 급식·일정 줄이 boardInfo 결과의 종류마다 정해진 문구로 나온다 (표)', () => {
  const rows = [
    ['받기 전', null, '급식·일정: 아직 확인 전'],
    ['표시 중', INFO_OK, '급식·일정: 표시 중'],
    ['서버에 설정 없음', { ok: true, configured: false }, '급식·일정: 서버에 학교 설정 없음 (시트 메뉴 `처음 설정`의 학교 등록)'],
    ['서버 오류 응답', { ok: false, error: 'bad_token' }, '급식·일정: 서버가 오류 응답 (bad_token)'],
    ['빈 응답', 'undefined', '급식·일정: 서버가 오류 응답 (unknown)'],
    ['받았으나 내용 없음', { ok: true, configured: true, info: { meals: { status: 'error', items: [] }, events: { status: 'empty', today: [], upcoming: [] } } }, '급식·일정: 받았으나 오늘 표시할 내용 없음 (급식 오류, 일정 자료 없음)'],
  ];
  for (const [name, reply, want] of rows) {
    const p = openPage({ stored: saved() });
    if (reply === 'undefined') p.infos[0].ok(undefined);
    else if (reply !== null) p.infos[0].ok(reply);
    assert.equal(infoDiagLine(p), want, name);
  }
});

test('진단 화면: boardInfo 통신이 실패하면 요청 실패(통신)로 나온다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].fail();
  assert.equal(infoDiagLine(p), '급식·일정: 요청 실패 (통신)');
});

test('진단 화면: 복사 보고서에도 같은 줄이 있고 토큰은 없다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok({ ok: false, error: 'bad_token' });
  const copied = [];
  p.sandbox.navigator = { clipboard: { writeText: (t) => { copied.push(t); return Promise.resolve(); } } };
  infoDiagLine(p);
  p.els['diag-copy-btn'].fire('click');
  assert.ok(copied[0].includes('급식·일정: 서버가 오류 응답 (bad_token)'));
  assert.ok(!copied[0].includes(TOKEN));
});

test('앱 모드 진단 화면: 토큰이 없으면 토큰 없음, 받으면 같은 종류 줄이 나온다', () => {
  const none = openApp({ infoToken: null });
  assert.equal(infoDiagLine(none), '급식·일정: 토큰 없음 (연결 코드를 확인)');
  const p = openApp({ infoToken: APP_TOKEN });
  p.infos[0].ok({ ok: true, configured: false });
  const line = infoDiagLine(p);
  assert.match(line, /서버에 학교 설정 없음/);
  assert.ok(!p.els['diag-report'].value.includes(APP_TOKEN));
  const failed = openApp({ infoToken: APP_TOKEN });
  failed.infos[0].fail();
  assert.equal(infoDiagLine(failed), '급식·일정: 요청 실패 (통신)');
});

test('진단 줄을 더해도 boardInfo가 실패한 호출 폴링과 화면은 그대로다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].fail();
  assert.equal(p.pending.length, 1);
  assert.equal(p.els.note.textContent, '');
});

// ---------- 공지 (이슈 #139): boardInfo 응답의 notices를 대기 화면 공지 구획에 글자로만 그린다 ----------
const noticeTexts = (p) => p.els.notices.children.map((c) => c.children.at(-1).textContent); // 항목 = [날짜 칸(있으면), 글 칸]
const NOTICE_REPLY = { ok: true, configured: false, notices: [{ text: '가명 공지 하나' }, { text: '가명 공지 둘' }] };

test('공지: 받기 전에는 목록이 숨고 안내 글이 보이며, 받으면 글자로 보인다 (NEIS 설정이 없어도)', () => {
  const p = openPage({ stored: saved(2, 5) });
  assert.equal(p.els.notices.hidden, true);
  assert.equal(p.els['notices-empty'].hidden, false);
  p.infos[0].ok(NOTICE_REPLY);
  assert.equal(p.els.notices.hidden, false);
  assert.equal(p.els['notices-empty'].hidden, true);
  assert.deepEqual(noticeTexts(p), ['가명 공지 하나', '가명 공지 둘']);
  infoEmpty(p); // 급식·일정 칸은 따로 안내 글만 보인다
});

test('공지: 급식·일정과 함께 와도 둘 다 보인다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok({ ...INFO_OK, notices: [{ text: '가명 공지' }] });
  assert.equal(mealState(p).shown, true);
  assert.deepEqual(noticeTexts(p), ['가명 공지']);
});

test('공지: 글자로만 그린다 (꺾쇠 글자가 그대로 보이고 innerHTML을 쓰지 않는다)', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok({ ok: true, configured: false, notices: [{ text: '<img src=x onerror=alert(1)>' }] });
  assert.deepEqual(noticeTexts(p), ['<img src=x onerror=alert(1)>']);
  assert.equal(p.els.notices.innerHTML, undefined);
  assert.equal(p.els.notices.children[0].innerHTML, undefined);
  assert.ok(!/innerHTML|insertAdjacentHTML/.test(PAGE_SCRIPT));
});

test('공지: 없거나 모양이 틀리면 구획이 숨고 호출 폴링에는 영향이 없다 (표 기반)', () => {
  const table = [
    ['notices 없음', { ok: true, configured: false }],
    ['빈 목록', { ok: true, configured: false, notices: [] }],
    ['배열이 아님', { ok: true, configured: false, notices: 'x' }],
    ['글자가 아닌 항목', { ok: true, configured: false, notices: [{ text: 5 }, null, {}, { text: '' }] }],
    ['오류 응답', { ok: false, error: 'server_error', notices: [{ text: '가명' }] }],
    ['null', null],
  ];
  for (const [name, reply] of table) {
    const p = openPage({ stored: saved() });
    p.infos[0].ok(reply);
    assert.equal(p.els.notices.hidden, true, name);
    assert.equal(p.els.notices.children.length, 0, name);
    assert.equal(p.pending.length, 1, `${name}: 폴링은 그대로`);
  }
});

test('공지: 많이 와도 3개까지만 그린다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok({ ok: true, configured: false, notices: ['a', 'b', 'c', 'd', 'e'].map((text) => ({ text })) });
  assert.deepEqual(noticeTexts(p), ['a', 'b', 'c']);
});

test('공지: 다시 받으면 새 내용으로 바뀌고, 공지가 사라지면 구획이 숨는다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(NOTICE_REPLY);
  p.clock.now += 31 * 60 * 1000;
  vm.runInContext('tickClock()', p.sandbox);
  assert.equal(p.infos.length, 2);
  p.infos[1].ok({ ok: true, configured: false, notices: [{ text: '새 공지' }] });
  assert.deepEqual(noticeTexts(p), ['새 공지']);
  p.clock.now += 31 * 60 * 1000;
  vm.runInContext('tickClock()', p.sandbox);
  p.infos[2].ok({ ok: true, configured: false });
  assert.equal(p.els.notices.hidden, true);
  assert.equal(p.els.notices.children.length, 0);
});

test('공지: 통신이 실패하면 지금 보이는 공지는 그대로 둔다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(NOTICE_REPLY);
  p.clock.now += 31 * 60 * 1000;
  vm.runInContext('tickClock()', p.sandbox);
  p.infos[1].fail();
  assert.deepEqual(noticeTexts(p), ['가명 공지 하나', '가명 공지 둘']);
});

test('공지: 공지 구획은 대기 화면 안에 있어서 호출 화면이 뜨면 함께 가려진다', () => {
  assert.match(PAGE, /<main id="standby" hidden>[\s\S]*<section id="notice-card" class="g">[\s\S]*<ul id="notices" hidden><\/ul>[\s\S]*<\/main>/);
  const standby = PAGE.match(/<main id="standby" hidden>([\s\S]*?)<\/main>/)[1];
  assert.ok(standby.includes('id="notices"') && standby.includes('id="notices-empty"'));
});

test('공지: 앱 모드에서도 같다 (토큰이 없으면 숨긴다)', () => {
  const p = openApp({ infoToken: APP_TOKEN });
  p.infos[0].ok(NOTICE_REPLY);
  assert.deepEqual(noticeTexts(p), ['가명 공지 하나', '가명 공지 둘']);
  assert.equal(p.pending.length, 0, '앱 모드는 호출 폴링을 하지 않는다');
  const q = openApp({ infoToken: null });
  assert.equal(q.els.notices.hidden, true);
  assert.equal(q.infos.length, 0);
});

// ---------- 공지 번호 (이슈 #139): 폴링 응답의 noticeRev가 달라질 때만 boardInfo를 곧바로 한 번 부른다 ----------
const REV_CALL = { id: '00000000000000000000000000000001', seq: 1, type: 'STUDENT', number: 3, name: '별하율', message: '', place: '', expiresAt: '2026-12-10T09:10:00.000Z' };
// 웹 모드: 폴링 응답을 한 번 받고 다음 폴링을 부른다
function webPoll(p, reply) {
  p.pending.at(-1).ok({ ok: true, calls: [], cursor: 0, lastSeq: 0, serverTime: '2026-12-10T09:00:00.000Z', ...reply });
  p.timers.filter((t) => t.kind === 'timeout').at(-1).fn();
}

test('공지 번호(웹): 처음 받은 번호는 boardInfo를 한 번 더 부르고(받는 중이면 합친다), 같은 번호는 아무것도 하지 않는다', () => {
  const p = openPage({ stored: saved(2, 5) });
  assert.equal(p.infos.length, 1, '시작할 때 한 번');
  webPoll(p, { noticeRev: 'aa11' });
  assert.equal(p.infos.length, 1, '아직 받는 중이라 합쳐진다');
  p.infos[0].ok(NOTICE_REPLY);
  assert.equal(p.infos.length, 2, '끝난 뒤 번호를 본 것이 있어 한 번만 더 받는다');
  assert.deepEqual(p.infos[1].args, [TOKEN, 2, 5, 0]);
  p.infos[1].ok({ ok: true, configured: false, notices: [{ text: '새 공지' }] });
  assert.deepEqual(noticeTexts(p), ['새 공지']);
  webPoll(p, { noticeRev: 'aa11' });
  webPoll(p, { noticeRev: 'aa11' });
  assert.equal(p.infos.length, 2, '같은 번호는 아무것도 하지 않는다');
});

test('공지 번호(웹): 번호가 달라지면 곧바로 boardInfo를 부르고 새 공지를 보인다 (30분을 기다리지 않는다)', () => {
  const p = openPage({ stored: saved(2, 5) });
  p.infos[0].ok(NOTICE_REPLY);
  webPoll(p, { noticeRev: 'aa11' });
  p.infos[1].ok(NOTICE_REPLY);
  assert.equal(p.infos.length, 2);
  webPoll(p, { noticeRev: 'bb22' });
  assert.equal(p.infos.length, 3);
  assert.deepEqual(p.infos[2].args, [TOKEN, 2, 5, 0]);
  p.infos[2].ok({ ok: true, configured: false, notices: [{ text: '고친 공지' }] });
  assert.deepEqual(noticeTexts(p), ['고친 공지']);
  webPoll(p, { noticeRev: 'aa11' }); // 번호는 올라가기만 하는 것이 아니라 "달라졌는지"만 본다
  assert.equal(p.infos.length, 4);
});

test('공지 번호(웹): 받는 동안 번호가 여러 번 바뀌어도 끝난 뒤 한 번만 더 받는다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(INFO_OK);
  webPoll(p, { noticeRev: 'aa11' });
  p.infos[1].ok(INFO_OK);
  webPoll(p, { noticeRev: 'bb22' });
  assert.equal(p.infos.length, 3);
  webPoll(p, { noticeRev: 'cc33' });
  webPoll(p, { noticeRev: 'dd44' });
  assert.equal(p.infos.length, 3, '받는 중에는 더 부르지 않는다');
  p.infos[2].ok(INFO_OK);
  assert.equal(p.infos.length, 4, '끝난 뒤 한 번');
  p.infos[3].ok(INFO_OK);
  assert.equal(p.infos.length, 4);
});

test('공지 번호(웹): 받기에 실패해도 합친 요청은 한 번 다시 시도하고 지금 보이는 공지는 그대로다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(NOTICE_REPLY);
  webPoll(p, { noticeRev: 'aa11' });
  p.infos[1].ok(NOTICE_REPLY);
  webPoll(p, { noticeRev: 'bb22' });
  webPoll(p, { noticeRev: 'cc33' });
  p.infos[2].fail();
  assert.equal(p.infos.length, 4);
  p.infos[3].fail();
  assert.equal(p.infos.length, 4, '실패가 이어져도 되풀이하지 않는다');
  assert.deepEqual(noticeTexts(p), ['가명 공지 하나', '가명 공지 둘']);
});

test('공지 번호(웹): 이상한 값(없음·긴 값·이상한 글자·숫자·null)은 무시하고 호출 처리는 그대로다 (표 기반)', () => {
  for (const bad of [undefined, null, '', 'x'.repeat(33), 'a b', '<b>', '가나', 5, true, {}, ['aa11']]) {
    const p = openPage({ stored: saved() });
    p.infos[0].ok(INFO_OK);
    p.pending[0].ok({ ok: true, calls: [REV_CALL], cursor: 1, lastSeq: 1, serverTime: '2026-12-10T09:00:00.000Z', noticeRev: bad });
    assert.equal(p.infos.length, 1, `값 ${JSON.stringify(bad)}은 무시`);
    assert.equal(p.els.call.hidden, false, '호출은 그대로 뜬다');
    assert.equal(p.els['call-title'].textContent.includes('별하율'), true);
  }
});

test('공지 번호(웹): 번호가 있어도 호출 처리·커서가 같다 (번호가 있을 때와 없을 때를 견줘 본다)', () => {
  const run = (rev) => {
    const p = openPage({ stored: saved() });
    p.infos[0].ok(INFO_OK);
    p.pending[0].ok({ ok: true, calls: [REV_CALL], cursor: 1, lastSeq: 1, serverTime: '2026-12-10T09:00:00.000Z', ...(rev ? { noticeRev: rev } : {}) });
    p.timers.filter((t) => t.kind === 'timeout').at(-1).fn();
    return { next: p.pending.at(-1).args.slice(1), hidden: p.els.call.hidden, title: p.els['call-title'].textContent, reports: p.reports.map((r) => r.args) };
  };
  assert.deepEqual(run('aa11'), run(null));
});

test('공지 번호(웹): 호출 화면이 떠 있는 동안에도 받지만 표시는 대기 화면 규칙을 따른다 (대기 화면이 가려져 있다)', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(INFO_OK);
  p.pending[0].ok({ ok: true, calls: [REV_CALL], cursor: 1, lastSeq: 1, serverTime: '2026-12-10T09:00:00.000Z', noticeRev: 'aa11' });
  assert.equal(p.els.call.hidden, false);
  assert.equal(p.infos.length, 2, '호출 화면이어도 갱신은 한다');
  p.infos[1].ok(NOTICE_REPLY);
  assert.deepEqual(noticeTexts(p), ['가명 공지 하나', '가명 공지 둘']);
  assert.equal(p.els.call.hidden, false, '호출 화면은 그대로');
});

test('공지 번호(웹): 급식·시간표 30분 새로고침은 그대로이고, 번호 때문에 간격이 바뀌지 않는다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(INFO_OK);
  webPoll(p, { noticeRev: 'aa11' });
  p.infos[1].ok(INFO_OK); // 번호로 받은 시각이 기준이 된다
  p.clock.now += 29 * 60 * 1000;
  vm.runInContext('tickClock()', p.sandbox);
  assert.equal(p.infos.length, 2);
  p.clock.now += 2 * 60 * 1000;
  vm.runInContext('tickClock()', p.sandbox);
  assert.equal(p.infos.length, 3, '30분이 지나면 기존 규칙대로 새로 받는다');
});

test('공지 번호(웹): 설정 화면을 거쳐 새로 시작하면 번호를 처음부터 본다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(INFO_OK);
  webPoll(p, { noticeRev: 'aa11' });
  p.infos[1].ok(INFO_OK);
  p.els.gear.fire('click');
  p.els['cancel-btn'].fire('click');
  const n = p.infos.length;
  assert.ok(n >= 3, '대기 화면으로 돌아오면 boardInfo를 다시 받는다');
  p.infos.slice(2).forEach((i) => i.ok(INFO_OK));
  webPoll(p, { noticeRev: 'aa11' });
  assert.ok(p.infos.length > n, '같은 번호라도 새로 시작한 뒤 처음 받은 값은 한 번 새로 받는다');
});

test('공지 번호(웹): 폴링 실패·오류 응답에서는 번호를 보지 않는다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok(INFO_OK);
  p.pending[0].ok({ ok: false, error: 'server_error', noticeRev: 'aa11' });
  assert.equal(p.infos.length, 1);
});

test('공지 번호(웹): 화면 코드는 번호를 boardInfo 인자나 화면 글자·저장소에 쓰지 않는다', () => {
  assert.ok(!/localStorage\.setItem\([^)]*noticeRev/.test(PAGE_SCRIPT));
  assert.ok(!/textContent\s*=[^;]*noticeRev/.test(PAGE_SCRIPT));
  const p = openPage({ stored: saved() });
  webPoll(p, { noticeRev: 'aa11' });
  assert.ok(!JSON.stringify(p.storage).includes('aa11'));
  assert.ok(!Object.values(p.els).some((e) => typeof e.textContent === 'string' && e.textContent.includes('aa11')));
});

// 앱 모드: 폴러(Kotlin)가 poll 사건에 noticeRev를 실어 준다 (tools/fixtures/bridge-samples.json의 pollNoticeRev)
test('공지 번호(앱): 예시 사건에는 번호가 있고 호출 내용·토큰은 없다', () => {
  const e = FIX.events.pollNoticeRev;
  assert.equal(typeof e.noticeRev, 'string');
  assert.match(e.noticeRev, /^[0-9A-Za-z]{1,32}$/);
  assert.equal(JSON.stringify(e).includes('token'), false);
  assert.equal(FIX.events.pollOk.noticeRev, undefined, '번호가 없는 사건 모양도 그대로다');
});

test('공지 번호(앱): 번호가 달라질 때만 boardInfo를 부른다 (다리·폴링은 그대로, google.script.run은 boardInfo만)', () => {
  const p = openApp({ infoToken: APP_TOKEN });
  assert.equal(p.infos.length, 1);
  p.infos[0].ok(NOTICE_REPLY);
  deliver(p, ev('pollNoticeRev'));
  assert.equal(p.infos.length, 2, '처음 받은 번호');
  assert.deepEqual(p.infos[1].args, [APP_TOKEN, 1, 1, 0]);
  p.infos[1].ok({ ok: true, configured: false, notices: [{ text: '새 공지' }] });
  assert.deepEqual(noticeTexts(p), ['새 공지']);
  deliver(p, ev('pollNoticeRev'), ev('pollNoticeRev'));
  assert.equal(p.infos.length, 2, '같은 번호');
  deliver(p, ev('pollNoticeRev', { noticeRev: 'zz99' }));
  assert.equal(p.infos.length, 3, '달라진 번호');
  assert.equal(p.pending.length, 0, '앱 모드는 호출 폴링을 하지 않는다');
  assert.equal(p.reports.length, 0);
});

test('공지 번호(앱): 번호 없는 사건·이상한 번호·실패 사건은 무시하고 호출은 그대로 뜬다', () => {
  const p = openApp({ infoToken: APP_TOKEN });
  p.infos[0].ok(NOTICE_REPLY);
  deliver(p, ev('pollOk'));
  assert.equal(p.els.call.hidden, false, '번호가 없어도 호출은 뜬다');
  for (const bad of ['a b', 'x'.repeat(33), 5, null, '<i>']) deliver(p, ev('pollNoCalls', { noticeRev: bad }));
  deliver(p, ev('pollRejected', { noticeRev: 'aa11' }), ev('pollNetworkFail'));
  assert.equal(p.infos.length, 1);
});

test('공지 번호(앱): 토큰이 없으면(연결 코드 없음) 번호가 와도 boardInfo를 부르지 않고 공지를 숨긴다', () => {
  const p = openApp({ infoToken: null });
  deliver(p, ev('pollNoticeRev'));
  assert.equal(p.infos.length, 0);
  assert.equal(p.els.notices.hidden, true);
});

test('공지 번호(앱): 다리 이벤트와 화면에는 토큰도 공지 글자도 없다', () => {
  const p = openApp({ infoToken: APP_TOKEN });
  p.infos[0].ok(NOTICE_REPLY);
  deliver(p, ev('pollNoticeRev'));
  assert.ok(!JSON.stringify(FIX.events.pollNoticeRev).includes('공지'));
  assert.ok(!JSON.stringify(p.bridge.calls).includes(APP_TOKEN.slice(0, 16)) || p.bridge.of('getInfoToken').length > 0);
  assert.ok(!JSON.stringify(p.bridge.calls.filter((c) => c.name !== 'getInfoToken')).includes(APP_TOKEN));
});

test('공지: 올린 날짜가 있으면 날짜 칸을 함께 그리고, 모양이 틀린 날짜는 그리지 않는다', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok({ ok: true, configured: false, notices: [{ text: '첫째', date: '12/17' }, { text: '둘째', date: '<b>x</b>' }, { text: '셋째' }] });
  const items = p.els.notices.children;
  assert.deepEqual(items.map((n) => n.children.map((c) => c.textContent)), [['12/17', '첫째'], ['둘째'], ['셋째']]);
  assert.equal(items[0].children[0].className, 'notice-date');
  assert.equal(items[0].children[1].className, 'notice-text');
  assert.deepEqual(noticeTexts(p), ['첫째', '둘째', '셋째']);
});

// ---------- 화면 모양(테마): 배치 3종 x 밝기 ----------
const THEME_KEY = 'chilpari.board.theme';
const storedTheme = (lay, mode) => JSON.stringify({ v: 1, lay, mode });
const localAt = (h, m = 0, day = 10) => new Date(2026, 11, day, h, m, 0).getTime(); // 기기 시간대 기준 2026-12-10(목)
const pageWithPreview = (parameter) => setup().run(`doGet({ parameter: ${JSON.stringify({ page: 'board', ...parameter })} })`).content;
const scriptOf = (html) => screenScripts(html).at(-1);

test('테마: 저장값이 없으면 히어로(a)·다크로 시작하고, 저장하지 않는다', () => {
  const p = openPage({ stored: saved() });
  assert.deepEqual({ ...p.root.dataset }, { lay: 'a', mode: 'dark' });
  assert.equal(THEME_KEY in p.storage, false, '보기만 해서는 저장하지 않는다');
});

// [이름, 저장값, 기대 lay, 기대 mode]
const THEME_STORED = [
  ['b·라이트', storedTheme('b', 'light'), 'b', 'light'],
  ['c·다크', storedTheme('c', 'dark'), 'c', 'dark'],
  ['깨진 글자', '{lay', 'a', 'dark'],
  ['모르는 배치', storedTheme('z', 'light'), 'a', 'light'],
  ['모르는 밝기', storedTheme('b', 'night'), 'b', 'dark'],
];
for (const [name, theme, lay, mode] of THEME_STORED) {
  test(`테마: 저장값 ${name}`, () => {
    const p = openPage({ stored: saved(), theme });
    assert.deepEqual({ ...p.root.dataset }, { lay, mode });
  });
}

test('테마: 자동 밝기는 07~18시 라이트, 그 밖은 다크이고 시계가 시각이 지나면 바꾼다', () => {
  for (const [h, mode] of [[6, 'dark'], [7, 'light'], [12, 'light'], [17, 'light'], [18, 'dark'], [23, 'dark']]) {
    const p = openPage({ stored: saved(), theme: storedTheme('a', 'auto'), clock: { now: localAt(h, 30) } });
    assert.equal(p.root.dataset.mode, mode, `${h}시`);
  }
  const p = openPage({ stored: saved(), theme: storedTheme('b', 'auto'), clock: { now: localAt(17, 59, 10) } });
  assert.equal(p.root.dataset.mode, 'light');
  p.clock.now = localAt(18, 0, 10);
  tickNow(p);
  assert.equal(p.root.dataset.mode, 'dark', '18시가 되면 다크');
  assert.equal(p.root.dataset.lay, 'b');
  p.clock.now = localAt(7, 0, 11);
  tickNow(p);
  assert.equal(p.root.dataset.mode, 'light', '다음 날 07시에 라이트');
  assert.equal(p.storage[THEME_KEY], storedTheme('b', 'auto'), '시각이 바뀌어도 저장값은 그대로(자동)');
});

test('테마: 주소의 미리보기(?lay=&mode=)는 저장값보다 우선하고 저장하지 않는다', () => {
  const html = pageWithPreview({ lay: 'c', mode: 'light' });
  const p = openPage({ stored: saved(), theme: storedTheme('b', 'dark'), pageScript: scriptOf(html) });
  assert.deepEqual({ ...p.root.dataset }, { lay: 'c', mode: 'light' });
  assert.equal(p.storage[THEME_KEY], storedTheme('b', 'dark'), '저장값은 그대로');
  // 한쪽만 주면 나머지는 저장값
  const q = openPage({ stored: saved(), theme: storedTheme('b', 'light'), pageScript: scriptOf(pageWithPreview({ mode: 'dark' })) });
  assert.deepEqual({ ...q.root.dataset }, { lay: 'b', mode: 'dark' });
  // 미리보기가 켜진 채로 화면 설정에서 고르면 저장은 하되 화면은 그대로이고 알려 준다
  q.els['theme-btn'].fire('click');
  assert.match(q.els['theme-msg'].textContent, /미리보기/);
  q.els['theme-mode-light'].fire('click');
  assert.equal(JSON.parse(q.storage[THEME_KEY]).mode, 'light');
  assert.deepEqual({ ...q.root.dataset }, { lay: 'b', mode: 'dark' }, '미리보기가 가린다');
  assert.match(q.els['theme-msg'].textContent, /미리보기/);
});

test('테마: 허용되지 않은 미리보기 값은 서버가 걸러 화면 코드에 들어가지 않는다 (표)', () => {
  const evil = [{ lay: "'};alert(1)//" }, { lay: '<script>', mode: '</script>' }, { lay: 'd', mode: 'night' }, { lay: ['a'], mode: { x: 1 } }, { lay: 'A', mode: 'LIGHT' }];
  for (const parameter of evil) {
    const html = pageWithPreview(parameter);
    assert.match(scriptOf(html), /var PREVIEW = \{ lay: '', mode: '' \};/, JSON.stringify(parameter));
    assert.ok(!html.includes('alert(1)'), JSON.stringify(parameter));
  }
  assert.match(scriptOf(pageWithPreview({ lay: 'b', mode: 'auto' })), /var PREVIEW = \{ lay: 'b', mode: 'auto' \};/);
  assert.match(scriptOf(pageWithPreview({})), /var PREVIEW = \{ lay: '', mode: '' \};/);
});

test('테마: [화면 설정]은 [진단] 옆에서 열리고, 고르면 바로 입혀지고 저장되며 [완료]로 대기 화면에 돌아온다', () => {
  assert.match(PAGE, /id="diag-btn"[^>]*>진단<\/button>\s*<button id="theme-btn"[^>]*>화면 설정<\/button>/, '진단 바로 옆');
  const p = openPage({ stored: saved() });
  p.els['theme-btn'].fire('click');
  assert.equal(p.els.theme.hidden, false);
  assert.equal(p.els.standby.hidden, true);
  assert.equal(p.els['theme-lay-a'].className, 'opt on');
  assert.equal(p.els['theme-mode-dark'].className, 'opt on');
  p.els['theme-lay-b'].fire('click');
  assert.equal(p.root.dataset.lay, 'b');
  assert.equal(p.els['theme-lay-b'].className, 'opt on');
  assert.equal(p.els['theme-lay-a'].className, 'opt');
  assert.equal(p.storage[THEME_KEY], storedTheme('b', 'dark'));
  p.els['theme-mode-light'].fire('click');
  assert.deepEqual({ ...p.root.dataset }, { lay: 'b', mode: 'light' });
  p.els['theme-mode-auto'].fire('click');
  assert.equal(p.storage[THEME_KEY], storedTheme('b', 'auto'));
  const hourNow = new Date(p.clock.now).getHours(); // 화면은 하니스의 가짜 시계를 보므로 기대값도 같은 시계로 계산한다(실제 시계·시간대와 무관하게 통과)
  assert.equal(p.root.dataset.mode, hourNow >= 7 && hourNow < 18 ? 'light' : 'dark', '지금(기본 시계) 시각에 따라');
  p.els['theme-lay-c'].fire('click');
  assert.equal(p.storage[THEME_KEY], storedTheme('c', 'auto'));
  assert.equal(p.els['theme-msg'].textContent, '');
  p.els['theme-close-btn'].fire('click');
  assert.equal(p.els.theme.hidden, true);
  assert.equal(p.els.standby.hidden, false);
  // 다시 열면(새 페이지) 저장값으로 시작한다
  const q = openPage({ stored: saved(), theme: p.storage[THEME_KEY] });
  assert.equal(q.root.dataset.lay, 'c');
  q.els['theme-btn'].fire('click');
  assert.equal(q.els['theme-lay-c'].className, 'opt on');
  assert.equal(q.els['theme-mode-auto'].className, 'opt on');
});

test('테마: 저장소를 못 써도(시크릿 모드·앱 저장소 없음) 화면은 바뀌고 저장하지 못한다고 알린다', () => {
  const p = openPage({ stored: saved(), storageFails: true });
  p.els['theme-btn'].fire('click');
  p.els['theme-lay-c'].fire('click');
  assert.equal(p.root.dataset.lay, 'c', '이번에는 바뀐다');
  assert.match(p.els['theme-msg'].textContent, /저장하지 못합니다/);
  assert.equal(p.els['theme-lay-c'].className, 'opt on');
  p.els['theme-mode-light'].fire('click');
  assert.equal(p.root.dataset.mode, 'light');
  assert.equal(THEME_KEY in p.storage, false);
  // 읽기에서 예외가 나도 기본값으로 시작한다
  const q = openPage({ stored: saved() });
  assert.equal(q.root.dataset.lay, 'a');
});

test('테마: 앱 모드에서도 화면 설정이 열리고 바뀐다 (다리 함수는 늘지 않는다)', () => {
  const p = openApp({}, { theme: storedTheme('b', 'dark') });
  assert.equal(p.root.dataset.lay, 'b');
  p.els['theme-btn'].fire('click');
  assert.equal(p.els.theme.hidden, false);
  p.els['theme-lay-c'].fire('click');
  p.els['theme-mode-light'].fire('click');
  assert.deepEqual({ ...p.root.dataset }, { lay: 'c', mode: 'light' });
  assert.equal(p.storage[THEME_KEY], storedTheme('c', 'light'));
  p.els['theme-close-btn'].fire('click');
  assert.equal(p.els.standby.hidden, false);
  assert.ok(p.bridge.names().every((n) => DOC_FUNCS.includes(n)), '문서에 없는 다리 함수를 부르지 않는다');
  assert.equal(p.runAccess.count, 0);
});

test('테마: 저장값에는 배치·밝기뿐이고 토큰·학급은 없다. 연결 설정 저장값은 건드리지 않는다', () => {
  const p = openPage({ stored: saved(2, 5) });
  p.els['theme-lay-b'].fire('click');
  assert.ok(!p.storage[THEME_KEY].includes(TOKEN));
  assert.deepEqual(Object.keys(JSON.parse(p.storage[THEME_KEY])).sort(), ['lay', 'mode', 'v']);
  assert.equal(p.storage['chilpari.board'], saved(2, 5));
});

test('테마: 화면 설정 중에 호출이 오면 호출 화면이 뜬다', () => {
  const p = openPage({ stored: saved() });
  p.els['theme-btn'].fire('click');
  answer(p, [callOf(1)]);
  assert.equal(p.els.call.hidden, false);
  assert.equal(p.els.theme.hidden, true);
  assert.deepEqual(p.reports.map((r) => r.args[2]), ['RECEIVED', 'DISPLAYED']);
});

test('테마: blur를 못 쓰는 기기는 단색 카드(noblur)로 바꾼다', () => {
  assert.equal(openPage({ stored: saved(), blur: true }).root.className.includes('noblur'), false);
  assert.equal(openPage({ stored: saved(), blur: false }).root.className.includes('noblur'), true);
  const css = cssOf();
  assert.match(css, /html\.noblur \.g[^{]*\{[^}]*backdrop-filter: none; background: var\(--gs\)/);
  for (const m of ['dark', 'light']) assert.match(css, new RegExp(`html\\[data-mode="${m}"\\] \\{[^}]*--gs:`));
  for (const l of ['a', 'b', 'c']) assert.match(css, new RegExp(`html\\[data-lay="${l}"\\]\\[data-mode="light"\\] \\{[^}]*--gs:`), `${l} 라이트의 단색 카드`);
});

test('테마: 3배치 x 2밝기의 포인트 색 하나·라이트는 테마 색을 연하게 깐 바탕이다 (CSS 변수 표)', () => {
  const css = cssOf();
  // [배치, 다크 포인트, 라이트 바탕]
  for (const [lay, acc, base] of [['a', '#FF7A45', '#FAF3EE'], ['b', '#3FD283', '#F0F6F2'], ['c', '#A184FF', '#F3F0FA']]) {
    assert.match(css, new RegExp(`html\\[data-lay="${lay}"\\]\\[data-mode="dark"\\]\\s*\\{ --acc: ${acc};`));
    assert.match(css, new RegExp(`html\\[data-lay="${lay}"\\]\\[data-mode="light"\\] \\{ --base: ${base};`));
  }
  assert.ok(!/--base: #fff\b|--base: #FFFFFF/i.test(css), '라이트 바탕이 흰색이 아니다');
});

// ---------- 지금 카드·오늘 하루 카드 (종 시간이 없을 때: 시계로 "지금"을 가르지 않는다) ----------
const TT7 = { status: 'ok', weekStartYmd: '20261207', weekOffset: 0, updatedYmd: '20261210', updatedHm: '10:05', days: [
  day('20261207', [1, '월국어']), day('20261208'), day('20261209'),
  day('20261210', [1, '과학'], [2, '영어'], [3, '수학'], [4, '국어'], [5, '음악'], [6, '사회'], [7, '도덕']),
  day('20261211', [1, '체육']),
] };
const nowOf = (p) => ({ tone: p.els.now.className, lab: p.els['now-lab'].textContent, sub: p.els['now-sub'].textContent, rem: p.els['now-rem'].textContent, bar: p.els['now-bar'].hidden === false });
const stripOf = (p) => p.els.strip.children.map((c) => ({ cls: c.className, kids: c.children.map((k) => k.textContent) }));
const tlOf = (p) => p.els.tl.children.map((c) => ({ cls: c.className, kids: c.children.map((k) => k.textContent) }));

test('지금 카드(종 시간 없음): 오늘 수업이 있으면 "오늘 N교시"와 첫 과목, 하루 카드는 과목만 보이고 모두 보통 카드다', () => {
  const p = openPage({ stored: saved(), clock: { now: localAt(10, 37) } });
  p.infos[0].ok(withTimetable(TT7));
  assert.deepEqual(nowOf(p), { tone: 'g accent', lab: '오늘 수업', sub: '오늘 7교시', rem: '1교시 과학부터', bar: false });
  assert.equal(p.els['now-sub'].className, 'sub m');
  const strip = stripOf(p);
  assert.equal(strip.length, 7);
  assert.deepEqual(strip.map((c) => c.cls), Array(7).fill('p'), '지금·지난·다음 강조 없음');
  assert.deepEqual(strip.map((c) => c.kids.slice(0, 2)), [['1교시', '과학'], ['2교시', '영어'], ['3교시', '수학'], ['4교시', '국어'], ['5교시', '음악'], ['6교시', '사회'], ['7교시', '도덕']]);
  assert.ok(strip.every((c) => c.kids[2] === ''), '시간 없음');
  assert.equal(p.els.strip.className, '');
  assert.deepEqual(tlOf(p).map((c) => c.cls), Array(7).fill('tr'));
  assert.deepEqual(tlOf(p).map((c) => c.kids), [['1교시', '과학', ''], ['2교시', '영어', ''], ['3교시', '수학', ''], ['4교시', '국어', ''], ['5교시', '음악', ''], ['6교시', '사회', ''], ['7교시', '도덕', '']]);
  assert.ok(!stripOf(p).some((c) => /now|next|past|lunch/.test(c.cls)));
  assert.ok(![...p.els['tt-table'].children[0].children.flatMap((tr) => tr.children)].some((c) => / cur/.test(c.className)), '시간표에 지금 칸 없음');
  // 시계가 흘러도(점심·퇴근 시각) 같다
  for (const h of [8, 12, 15, 20]) { p.clock.now = localAt(h, 5); tickNow(p); assert.deepEqual(nowOf(p), { tone: 'g accent', lab: '오늘 수업', sub: '오늘 7교시', rem: '1교시 과학부터', bar: false }, `${h}시`); }
});

test('지금 카드(종 시간 없음): 5교시·8교시 날도 교시 수에 맞춘다 (시간표 표는 5·8·9교시에 맞춰 줄이는 표시 r8·r9)', () => {
  for (const [n, rows] of [[5, ''], [6, ''], [7, ''], [8, 'r8'], [9, 'r9']]) {
    const periods = Array.from({ length: n }, (_, i) => [i + 1, `가명${i + 1}`]);
    const p = openPage({ stored: saved(), clock: { now: localAt(10, 37) } });
    p.infos[0].ok(withTimetable({ ...TT7, days: [...TT7.days.slice(0, 3), day('20261210', ...periods), TT7.days[4]] }));
    assert.equal(nowOf(p).sub, `오늘 ${n}교시`, `${n}교시`);
    assert.equal(nowOf(p).rem, '1교시 가명1부터');
    assert.equal(stripOf(p).length, n);
    assert.equal(tlOf(p).length, n);
    assert.equal(p.els['tt-table'].className, rows, `${n}교시 표 크기 단계`);
  }
});

test('지금 카드(종 시간 없음): 오늘 수업이 없으면 오늘 일정 이름, 그것도 없으면 날짜. 토·일에는 오늘 열 강조가 없다', () => {
  const sat = (events) => { const p = openPage({ stored: saved(), clock: { now: localAt(12, 0, 12) } }); p.infos[0].ok({ ok: true, configured: true, info: { ymd: '20261212', meals: INFO_OK.info.meals, events, timetable: { ...TT_NEXT, weekOffset: 0 } } }); return p; };
  const withEvent = sat({ status: 'ok', today: ['가명 행사'], upcoming: [] });
  assert.deepEqual(nowOf(withEvent), { tone: 'g neutral', lab: '오늘 일정', sub: '가명 행사', rem: '12월 12일 토요일', bar: false });
  const plain = sat({ status: 'error', today: [], upcoming: [] });
  assert.deepEqual(nowOf(plain), { tone: 'g neutral', lab: '오늘', sub: '12월 12일', rem: '토요일', bar: false });
  assert.deepEqual(ttMarks(plain), ['plain', 'plain', 'plain', 'plain', 'plain']);
  assert.equal(plain.els.strip.children.length, 1);
  assert.equal(plain.els.strip.children[0].textContent, '오늘은 수업 정보가 없습니다');
  assert.equal(plain.els.tl.children[0].textContent, '오늘은 수업 정보가 없습니다');
  // 시간표가 아직 없을 때(받기 전)도 같은 안내
  const early = openPage({ stored: saved(), clock: { now: localAt(12, 0, 12) } });
  assert.equal(nowOf(early).lab, '오늘');
  assert.equal(early.els.strip.children[0].textContent, '오늘은 수업 정보가 없습니다');
});

test('지금 카드: 연결이 끊기면 빨간 카드, 다시 연결되면 돌아온다. 첫 응답을 기다리는 동안은 끊김으로 보지 않는다', () => {
  const p = openPage({ stored: saved(), clock: { now: localAt(10, 37) } });
  p.infos[0].ok(withTimetable(TT7));
  assert.equal(nowOf(p).tone, 'g accent', '막 켠 직후(첫 응답 전)는 정상 모양');
  p.pending.at(-1).fail(); nextPoll(p);
  assert.equal(nowOf(p).tone, 'g accent', '한 번 실패');
  p.pending.at(-1).fail();
  assert.deepEqual(nowOf(p), { tone: 'g bad', lab: '연결 확인 중', sub: '연결이 끊겼습니다', rem: '와이파이를 확인해 주세요', bar: false });
  assert.match(p.els.status.textContent, /^○ 끊김/, '바닥 줄 문구도 바뀐다');
  assert.equal(p.els.status.className, 'bad');
  nextPoll(p);
  answer(p, []);
  assert.equal(nowOf(p).tone, 'g accent');
  assert.match(p.els.status.textContent, /^● 연결됨/);
  // 마지막 성공이 오래되면(응답이 15초 넘게 없음) 끊김
  p.clock.now += 20000; tickNow(p);
  assert.equal(nowOf(p).tone, 'g bad');
  assert.equal(stripOf(p).length, 7, '끊겨도 하루 카드는 남는다');
});

// ---------- 종 시간이 꽂히면(다음 작업) 시안처럼 동작한다 ----------
const BELLS_IN = { periods: [['09:00', '09:45'], ['09:55', '10:40'], ['10:50', '11:35'], ['11:45', '12:30'], ['13:30', '14:15'], ['14:25', '15:10'], ['15:20', '16:05']].map(([start, end]) => ({ start, end })), lunch: { start: '12:30', end: '13:30' } };
const withBells = (hm, bells = BELLS_IN) => {
  const [h, m] = hm.split(':').map(Number);
  const p = openPage({ stored: saved(), clock: { now: localAt(h, m) } });
  p.infos[0].ok(withTimetable(TT7));
  p.sandbox.window.chilpariSetBells(bells);
  return p;
};

test('종 시간이 있으면: 수업 중에는 "지금 · N교시", 남은 시간, 지금·다음·지난 카드와 시간표의 지금 칸', () => {
  const p = withBells('10:37');
  assert.deepEqual(nowOf(p), { tone: 'g accent', lab: '지금 · 2교시', sub: '영어', rem: '종료까지 3분 남음', bar: true });
  assert.equal(p.els['now-bar-fill'].style.width, '93%');
  assert.deepEqual(stripOf(p).map((c) => c.cls), ['p past', 'p now', 'p next', 'p', 'p lunch', 'p', 'p', 'p']);
  assert.deepEqual(stripOf(p)[1].kids, ['2교시', '영어', '09:55–10:40'.slice(0, 5)], '시간(시작)');
  assert.equal(p.els.strip.className, 'bell');
  assert.deepEqual(tlOf(p).map((c) => c.cls), ['tr past', 'tr now', 'tr next', 'tr', 'tr lunch', 'tr', 'tr', 'tr']);
  assert.deepEqual(tlOf(p)[1].kids, ['2교시', '영어', '09:55–10:40']);
  assert.deepEqual(tlOf(p)[4].kids, ['점심', '급식', '12:30–13:30']);
  const cur = p.els['tt-table'].children[0].children.slice(1).flatMap((tr, r) => tr.children.slice(1).map((td, d) => [r, d, td.className])).filter(([, , c]) => / cur/.test(c));
  assert.deepEqual(cur, [[1, 3, 'today m cur']].map(([r, d]) => [r, d, cur[0] && cur[0][2]]), '목요일 2교시 칸만');
  assert.equal(cur.length, 1);
  assert.equal(p.els['tt-table'].children[0].children[2].children[4].textContent, '영어');
});

// [시각, lab, sub, rem]
const BELL_ROWS = [['08:30', '등교 전', '1교시 과학', '시작까지 30분'], ['10:44', '쉬는 시간', '수학', '6분 뒤 3교시 시작'], ['12:40', '점심시간', '급식', '50분 뒤 5교시 음악'], ['17:20', '오늘 수업 끝', '수고했어요', '7교시 수업을 마쳤어요']];
for (const [hm, lab, sub, rem] of BELL_ROWS) {
  test(`종 시간이 있으면: ${hm}`, () => {
    const p = withBells(hm);
    assert.deepEqual([nowOf(p).lab, nowOf(p).sub, nowOf(p).rem, nowOf(p).tone], [lab, sub, rem, 'g neutral']);
  });
}

test('종 시간이 있으면: 점심시간에 점심 카드가 켜지고, 분이 바뀌면 다시 그린다', () => {
  const p = withBells('12:40');
  assert.ok(stripOf(p).some((c) => c.cls === 'p lunch on'));
  assert.ok(tlOf(p).some((c) => c.cls === 'tr lunch on'));
  p.clock.now = localAt(13, 31); tickNow(p);
  assert.equal(nowOf(p).lab, '지금 · 5교시');
  assert.ok(!stripOf(p).some((c) => /on$/.test(c.cls) && /lunch/.test(c.cls)));
});

test('종 시간이 잘못되거나 지워지면 없는 것으로 보고 "오늘 N교시"로 돌아간다. 수업이 없는 날은 종 시간이 있어도 날짜', () => {
  const p = withBells('10:37');
  for (const bad of [null, undefined, {}, { periods: [] }, { periods: [{ start: '10:00', end: '09:00' }] }, 'x']) {
    p.sandbox.window.chilpariSetBells(BELLS_IN);
    assert.equal(nowOf(p).lab, '지금 · 2교시');
    p.sandbox.window.chilpariSetBells(bad);
    assert.equal(nowOf(p).sub, '오늘 7교시', JSON.stringify(bad));
    assert.deepEqual(stripOf(p).map((c) => c.cls), Array(7).fill('p'));
  }
  const weekend = openPage({ stored: saved(), clock: { now: localAt(10, 37, 12) } });
  weekend.infos[0].ok(withTimetable({ ...TT_NEXT, weekOffset: 0 }, '20261212'));
  weekend.sandbox.window.chilpariSetBells(BELLS_IN);
  assert.equal(nowOf(weekend).lab, '오늘 일정', '수업이 없으면 종 시간이 있어도 시계로 지금을 가르지 않는다');
  assert.deepEqual(ttMarks(weekend), ['plain', 'plain', 'plain', 'plain', 'plain']);
});

test('종 시간을 꽂는 길은 window.chilpariSetBells 한 곳이고, 화면 코드는 boardInfo 응답 말고 다리로 종 시간을 받지 않는다', () => {
  assert.equal(typeof openPage({ stored: saved() }).sandbox.window.chilpariSetBells, 'function');
  assert.equal(PAGE_SCRIPT.match(/window\.chilpariSetBells =/g).length, 1);
  assert.ok(!/google\.script\.run[^;]*[Bb]ell/.test(PAGE_SCRIPT) && !/bridgeCall\('[a-zA-Z]*[Bb]ell/.test(PAGE_SCRIPT));
});

// ---------- 종 시간 공급 (boardInfo 응답의 bells) ----------
const BELL_ROWS_SERVER = { periods: BELLS_IN.periods, lunch: BELLS_IN.lunch };
const infoAt = (hm, day) => { const [h, m] = hm.split(':').map(Number); return openPage({ stored: saved(), clock: { now: localAt(h, m, day) } }); };

test('종 시간 공급: boardInfo 응답의 bells가 오면 "지금 · N교시"로 바뀐다 (NEIS 설정이 있는 응답)', () => {
  const p = infoAt('10:37');
  p.infos[0].ok({ ...withTimetable(TT7), bells: BELL_ROWS_SERVER });
  assert.equal(nowOf(p).lab, '지금 · 2교시');
});

test('종 시간 공급: NEIS 설정이 없는 응답(configured: false)의 bells도 받는다 (시간표가 늦게 와도 지금이 나온다)', () => {
  const p = infoAt('10:37');
  p.infos[0].ok({ ok: true, configured: false, bells: BELL_ROWS_SERVER });
  assert.deepEqual([nowOf(p).lab, nowOf(p).sub], ['지금 · 2교시', '2교시'], '시간표가 없어도 평일에는 종 시간으로 지금이 나온다(과목 없음)');
  const n = p.infos.length;
  p.clock.now += 31 * 60000; tickNow(p);
  p.infos.at(-1).ok({ ...withTimetable(TT7), bells: BELL_ROWS_SERVER });
  assert.match(nowOf(p).lab, /^지금 · \d교시$/);
  assert.ok(p.infos.length > n);
});

test('종 시간 공급: 30분 뒤 새로 받을 때 bells가 바뀌었으면 따라 바뀌고, 없으면(삭제) "오늘 N교시"로 돌아간다', () => {
  const p = infoAt('10:37');
  p.infos[0].ok({ ...withTimetable(TT7), bells: BELL_ROWS_SERVER });
  assert.equal(nowOf(p).lab, '지금 · 2교시');
  const n = p.infos.length;
  p.clock.now += 31 * 60000; tickNow(p); // 11:08, 30분이 지나 다시 받는다
  assert.equal(p.infos.length, n + 1);
  assert.deepEqual([nowOf(p).lab, nowOf(p).rem], ['지금 · 3교시', '종료까지 27분 남음'], '옛 종 시간으로 계속 센다');
  const edited = { periods: BELL_ROWS_SERVER.periods.map((x) => ({ ...x })), lunch: BELL_ROWS_SERVER.lunch };
  edited.periods[2] = { start: '10:50', end: '11:20' };
  p.infos.at(-1).ok({ ...withTimetable(TT7), bells: edited });
  assert.deepEqual([nowOf(p).lab, nowOf(p).rem], ['지금 · 3교시', '종료까지 12분 남음'], '고친 종 시간이 반영된다');
  p.clock.now += 31 * 60000; tickNow(p);
  p.infos.at(-1).ok(withTimetable(TT7)); // bells 칸 없음 = 삭제
  assert.equal(nowOf(p).sub, '오늘 7교시');
  assert.deepEqual(stripOf(p).map((c) => c.cls), Array(7).fill('p'));
});

test('종 시간 공급: 요청이 실패하면(통신 오류) 지금 종 시간을 그대로 둔다', () => {
  const p = infoAt('10:37');
  p.infos[0].ok({ ...withTimetable(TT7), bells: BELL_ROWS_SERVER });
  p.clock.now += 31 * 60000; tickNow(p);
  p.infos.at(-1).fail();
  assert.match(nowOf(p).lab, /^지금 · \d교시$/);
});

test('종 시간 공급: 모양이 틀린 bells는 없는 것으로 본다', () => {
  for (const bad of [{ periods: [] }, { periods: [{ start: '10:00', end: '09:00' }] }, 'x', 5, [], { periods: 'x' }]) {
    const p = infoAt('10:37');
    p.infos[0].ok({ ...withTimetable(TT7), bells: bad });
    assert.equal(nowOf(p).sub, '오늘 7교시', JSON.stringify(bad));
  }
});

test('종 시간 공급: 주말에는 종 시간이 와도 지금 없이 오늘 열 강조가 없다', () => {
  const p = infoAt('10:37', 12);
  p.infos[0].ok({ ...withTimetable({ ...TT_NEXT, weekOffset: 0 }, '20261212'), bells: BELL_ROWS_SERVER });
  assert.equal(nowOf(p).lab, '오늘 일정');
  assert.deepEqual(ttMarks(p), ['plain', 'plain', 'plain', 'plain', 'plain']);
});

// ---------- 시간표 없이 종 시간만 (NEIS 인증키가 없는 학교, 이슈 #187 뒤) ----------
const NO_KEY = (ymd = '20261210') => withTimetable({ status: 'no_key', days: [] }, ymd);

test('시간표 없이 종 시간만: 평일 수업 중이면 "지금 · N교시"·진행 막대·지금/다음/지난 카드와 점심 줄 (과목은 —)', () => {
  const p = infoAt('10:37');
  p.infos[0].ok({ ...NO_KEY(), bells: BELL_ROWS_SERVER });
  assert.deepEqual(nowOf(p), { tone: 'g accent', lab: '지금 · 2교시', sub: '2교시', rem: '종료까지 3분 남음', bar: true });
  assert.equal(p.els['now-bar-fill'].style.width, '93%');
  assert.equal(p.els.strip.className, 'bell');
  assert.deepEqual(stripOf(p).map((c) => c.cls), ['p past', 'p now', 'p next', 'p', 'p lunch', 'p', 'p', 'p']);
  assert.deepEqual(stripOf(p)[1].kids, ['2교시', '—', '09:55'], '과목 칸은 중립 표시');
  assert.deepEqual(tlOf(p).map((c) => c.cls), ['tr past', 'tr now', 'tr next', 'tr', 'tr lunch', 'tr', 'tr', 'tr']);
  assert.deepEqual(tlOf(p)[1].kids, ['2교시', '—', '09:55–10:40']);
});

// [시각, lab, sub, rem]
const BELL_ONLY_ROWS = [['08:30', '등교 전', '1교시', '시작까지 30분'], ['10:44', '쉬는 시간', '3교시', '6분 뒤 3교시 시작'], ['12:40', '점심시간', '급식', '50분 뒤 5교시'], ['17:20', '오늘 수업 끝', '수고했어요', '12월 10일 목요일']];
for (const [hm, lab, sub, rem] of BELL_ONLY_ROWS) {
  test(`시간표 없이 종 시간만: ${hm}`, () => {
    const p = infoAt(hm);
    p.infos[0].ok({ ...NO_KEY(), bells: BELL_ROWS_SERVER });
    assert.deepEqual([nowOf(p).lab, nowOf(p).sub, nowOf(p).rem, nowOf(p).tone, nowOf(p).bar], [lab, sub, rem, 'g neutral', true]);
  });
}

test('시간표 없이 종 시간만: 주말(서버 날짜)에는 지금을 만들지 않는다', () => {
  const p = infoAt('10:37', 12);
  p.infos[0].ok({ ...NO_KEY('20261212'), bells: BELL_ROWS_SERVER });
  assert.equal(nowOf(p).bar, false);
  assert.ok(!/교시/.test(nowOf(p).lab));
  assert.equal(p.els.strip.children[0].textContent, '오늘은 수업 정보가 없습니다');
});

test('시간표 없이 종 시간만: NEIS에 그 주 시간표가 비어 있으면(empty, 방학일 수 있음) 종 시간으로 채우지 않는다', () => {
  const p = infoAt('10:37');
  p.infos[0].ok({ ...withTimetable({ status: 'empty', days: [] }), bells: BELL_ROWS_SERVER });
  assert.equal(nowOf(p).bar, false);
  assert.equal(p.els.strip.children[0].textContent, '오늘은 수업 정보가 없습니다');
});

test('시간표 없이 종 시간만: 시간표가 오면 시간표의 과목·교시 수로 바뀐다', () => {
  const p = infoAt('10:37');
  p.infos[0].ok({ ...NO_KEY(), bells: BELL_ROWS_SERVER });
  assert.equal(nowOf(p).sub, '2교시');
  p.clock.now += 31 * 60000; tickNow(p);
  p.infos.at(-1).ok({ ...withTimetable(TT7), bells: BELL_ROWS_SERVER });
  assert.deepEqual([nowOf(p).lab, nowOf(p).sub], ['지금 · 3교시', '수학']);
});

// ---------- 호출 화면(B3)의 모양 ----------
test('호출 화면: 이름 크기 단계와 등장 모션(.pop)이 붙고, 장소·메시지·대기 건수가 같은 카드에 보인다', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1, { number: 3, name: '별하율', place: '과학실', message: '준비물' })]);
  assert.equal(p.els['call-title'].textContent, '3번 별하율');
  assert.equal(p.els['call-title'].className, 'm');
  assert.equal(p.els['call-place'].textContent, '장소: 과학실');
  assert.equal(p.els['call-message'].textContent, '준비물');
  assert.equal(p.els['call-card'].className, 'g pop');
  assert.equal(p.els['call-bar-fill'].style.width, '100%');
  // [제목 글자, 크기]
  for (const [call, want] of [[callOf(2, { number: null, name: '별', place: '', message: '' }), 'xl'], [callOf(3, { type: 'CLASS', number: null, name: '' }), 'm']]) {
    const q = openPage({ stored: saved(2, 5) });
    answer(q, [call]);
    assert.equal(q.els['call-title'].className, want, q.els['call-title'].textContent);
  }
});

test('호출 화면: 터치하면 닫히고 자동 닫힘·보고 규칙은 그대로다 (모양을 바꿔도 보고가 늘지 않는다)', () => {
  const p = openPage({ stored: saved(1, 1) });
  answer(p, [callOf(1)]);
  assert.deepEqual(p.reports.map((r) => r.args[2]), ['RECEIVED', 'DISPLAYED']);
  p.els.call.fire('click');
  assert.equal(p.els.call.hidden, true);
  assert.equal(p.els.standby.hidden, false);
  assert.equal(p.reports.length, 2);
  // 호출 카드 모션은 0.5초 이하이고 모션 줄이기 설정에서는 꺼진다
  const css = cssOf();
  const pop = css.match(/#call-card\.pop \{ animation: pop ([\d.]+)s/);
  assert.ok(pop && Number(pop[1]) <= 0.5, '등장 모션 0.5초 이하');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^@]*#call-card\.pop \{ animation: none; \}/);
});

test('화면 글자: 서버가 준 학사일정·급식·공지·시간표 글자는 모두 글자로만 넣는다 (태그가 와도 구조가 되지 않는다)', () => {
  const p = openPage({ stored: saved() });
  p.infos[0].ok({ ok: true, configured: true, notices: [{ text: '<b>공지</b>', date: '12/10' }], info: { ymd: '20261210', meals: { status: 'ok', items: [{ type: '<i>중식</i>', kcal: 1, dishes: [{ name: '<img src=x>', allergens: [] }] }] }, events: { status: 'ok', today: ['<u>행사</u>'], upcoming: [{ title: '<s>다음</s>', dday: 2 }] }, timetable: TT_OK } });
  assert.equal(p.els['meal-tag'].textContent, '<i>중식</i>');
  assert.equal(p.els['meal-list'].children[0].textContent, '<img src=x>');
  assert.equal(evState(p).items[0][1], '<u>행사</u>');
  assert.equal(evState(p).items[1][1], '<s>다음</s>');
  assert.equal(p.els.notices.children[0].children.at(-1).textContent, '<b>공지</b>');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(PAGE_SCRIPT));
});

test('급식·학사일정: 급식은 중식 우선·칼로리·알레르기 번호, 일정은 오늘이 강조되고 D-n과 날짜가 붙는다', () => {
  const p = openPage({ stored: saved() });
  const dishes = Array.from({ length: 8 }, (_, i) => ({ name: `가명반찬${i}`, allergens: i === 1 ? [5, 6, 16] : [] }));
  p.infos[0].ok({ ok: true, configured: true, info: { ymd: '20261210', meals: { status: 'ok', items: [{ type: '석식', kcal: 100, dishes: [{ name: '밥', allergens: [] }] }, { type: '중식', kcal: 702, dishes }] }, events: { status: 'ok', today: [], upcoming: [{ title: '가명 행사', dday: 1 }] } } });
  const m = mealState(p);
  assert.equal(m.tag, '중식');
  assert.equal(m.kcal, '702 kcal');
  assert.deepEqual(m.dishes[1], ['가명반찬1', '5.6.16']);
  assert.equal(p.els['meal-list'].className, 'n7', '반찬이 7~8개면 글자를 줄인다');
  assert.deepEqual(evState(p).items, [['D-1', '가명 행사', '12/11 금', 'ei']]);
  p.infos[0].ok(INFO_OK);
  assert.equal(p.els['meal-list'].className, '');
});

test('시계: 가운데 콜론은 글자는 그대로 HH:MM이고 색 칸만 나눈다 (DOM이 있는 브라우저에서)', () => {
  const p = openPage({ stored: saved(), clock: { now: localAt(9, 5) } });
  assert.equal(p.els.clock.textContent, '09:05');
  // 브라우저처럼 글자 칸을 쪼갤 수 있는 가짜 칸
  const log = [];
  const piece = (t) => ({ t, splitText(n) { log.push(['split', t, n]); return piece(t.slice(n)); } });
  p.els.clock.firstChild = piece('09:05');
  p.els.clock.insertBefore = () => log.push(['insert']);
  p.clock.now = localAt(9, 6);
  tickNow(p);
  assert.equal(p.els.clock.textContent, '09:06');
  assert.deepEqual(log.map((x) => x[0]), ['split', 'split', 'insert']);
});

test('모양 코드는 연결 설정·진단 화면의 흐름과 서버 통신을 바꾸지 않는다 (통신은 boardPoll·boardReport·boardInfo뿐)', () => {
  const p = openPage({ stored: saved() });
  p.els['theme-btn'].fire('click');
  p.els['theme-lay-b'].fire('click');
  p.els['theme-close-btn'].fire('click');
  p.els.gear.fire('click');
  assert.equal(p.els.settings.hidden, false);
  assert.equal(p.pending.length, 1, '화면 설정은 호출 폴링에 영향이 없다');
  assert.equal(p.reports.length, 0);
  p.els['cancel-btn'].fire('click');
  p.els['diag-btn'].fire('click');
  assert.equal(p.els.diag.hidden, false);
});

// ---------- 버전 확인 0단계: 학교 서버 API 버전은 진단 화면에만 (docs/design-auto-update.md 6장) ----------
const serverApiDiagLine = (p) => {
  p.els['diag-btn'].fire('click');
  return p.els['diag-report'].value.split('\n').find((l) => l.startsWith('학교 서버 버전: '));
};
const UPDATE_TEXT = '학교 서버 업데이트가 필요합니다. 학교 관리자에게 알려 주세요';

test('진단 화면: 학교 서버 버전 줄이 폴링·boardInfo 성공 응답의 apiVersion을 따른다 (표)', () => {
  const rows = [
    ['받기 전', null, null, '학교 서버 버전: 확인 전'],
    ['폴링 API 1', { ok: true, calls: [], cursor: 0, apiVersion: 1 }, null, '학교 서버 버전: API 1'],
    ['폴링 API 2 (더 새 서버)', { ok: true, calls: [], cursor: 0, apiVersion: 2 }, null, '학교 서버 버전: API 2'],
    ['폴링에 apiVersion 없음 (0단계 이전 서버)', { ok: true, calls: [], cursor: 0 }, null, `학교 서버 버전: API 0 (이 화면은 1 이상 필요). ${UPDATE_TEXT}`],
    ['폴링 실패 응답은 판단하지 않는다', { ok: false, error: 'bad_token' }, null, '학교 서버 버전: 확인 전'],
    ['boardInfo로도 안다 (앱 모드의 폴링 사건에는 이 칸이 없다)', null, { ok: true, configured: false, apiVersion: 1 }, '학교 서버 버전: API 1'],
    ['boardInfo에 apiVersion 없음', null, { ok: true, configured: false }, `학교 서버 버전: API 0 (이 화면은 1 이상 필요). ${UPDATE_TEXT}`],
  ];
  for (const [name, poll, info, want] of rows) {
    const p = openPage({ stored: saved() });
    if (poll !== null) p.pending[0].ok(poll);
    if (info !== null) p.infos[0].ok(info);
    assert.equal(serverApiDiagLine(p), want, name);
  }
});

test('앱 모드: boardInfo로 안 학교 서버 버전을 apiVersion 없는 폴링 사건이 0으로 덮지 않는다 (2026-12-24 칠판의 거짓 "API 0")', () => {
  const p = openApp({ infoToken: APP_TOKEN });
  p.infos[0].ok({ ok: true, configured: false, apiVersion: 1 });
  deliver(p, ev('pollNoCalls'), ev('pollNoticeRev'));
  assert.equal(serverApiDiagLine(p), '학교 서버 버전: API 1');
  // 새 앱은 사건에 서버의 apiVersion을 싣는다: 그것도 따른다
  const q = openApp({ infoToken: APP_TOKEN });
  deliver(q, ev('pollApiVersion'));
  assert.equal(serverApiDiagLine(q), '학교 서버 버전: API 1');
  deliver(q, ev('pollApiVersion', { apiVersion: 0 }));
  assert.equal(serverApiDiagLine(q), `학교 서버 버전: API 0 (이 화면은 1 이상 필요). ${UPDATE_TEXT}`, '서버가 정말 0이라고 하면 안내');
  // 칸 없는 사건만 받았으면 아직 모른다
  const r = openApp({ infoToken: APP_TOKEN });
  deliver(r, ev('pollNoCalls'));
  assert.equal(serverApiDiagLine(r), '학교 서버 버전: 확인 전');
  // 거부 사건은 판단하지 않는다
  deliver(r, ev('pollRejected'));
  assert.equal(serverApiDiagLine(r), '학교 서버 버전: 확인 전');
});

test('학교 서버 업데이트 안내는 학생 앞 화면에 띄우지 않는다 (진단 리포트에만 있다)', () => {
  const p = openPage({ stored: saved() });
  p.pending[0].ok({ ok: true, calls: [], cursor: 0 });
  p.infos[0].ok({ ok: true, configured: false });
  for (const [id, el] of Object.entries(p.els)) {
    if (id === 'diag-report') continue;
    assert.ok(!String(el.textContent ?? '').includes('업데이트'), `${id}에 업데이트 안내가 없다`);
  }
  assert.ok(serverApiDiagLine(p).includes(UPDATE_TEXT));
});

// ---------- 칠판 QR 연결 (docs/spec-board-pairing.md 11장, 13장 5단계) ----------
const PAIR_R = 'AbCdEfGh12345678';
const PAIR_LINK = `https://script.google.com/macros/s/EXAMPLE/exec?page=approve&r=${PAIR_R}`;
const hexToBuf = (hex) => Buffer.from(hex, 'hex');
const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');
// crypto.subtle은 비동기(작업 스레드)라 pairStart가 불릴 때까지 기다린다. 시험을 한꺼번에 돌려 바쁠 때를 생각해 시간으로 기다린다(최대 5초)
async function waitPairs(p, n) {
  const until = Date.now() + 5000;
  while (p.pairs.length < n && Date.now() < until) await new Promise((r) => setTimeout(r, 2));
  assert.equal(p.pairs.length, n, `서버 호출 ${n}번`);
}
// 아직 안 돌린 타임아웃 중 ms가 같은 것을 돌린다 (clearTimeout은 가짜라 흐름이 세대 번호로 늦은 것을 버린다)
function runTimeouts(p, ms) {
  for (const t of p.timers.filter((x) => x.kind === 'timeout' && x.ms === ms && !x.ran)) { t.ran = true; t.fn(); }
}
const pairButtons = (p) => p.els['pair-grid'].children;
const clickPair = (p, text) => {
  const b = pairButtons(p).find((x) => x.textContent === text);
  assert.ok(b, `단추 ${text}`);
  b.fire('click');
};

test('QR 연결: 저장된 설정이 없으면 QR 연결(학년 숫자 단추)이 먼저, 연결 코드는 예비 단추', () => {
  const p = openPage();
  assert.equal(p.els.settings.hidden, false);
  assert.equal(p.els['pair-panel'].hidden, false);
  assert.equal(p.els['code-panel'].hidden, true);
  assert.deepEqual(pairButtons(p).map((b) => b.textContent), ['1학년', '2학년', '3학년', '4학년', '5학년', '6학년']);
  assert.equal(p.els['pair-sub'].textContent, '이 칠판은 몇 학년인가요?');
  assert.equal(p.els['pair-code-btn'].hidden, false);
  assert.equal(p.els['pair-cancel-btn'].hidden, true, '돌아갈 대기 화면이 없다');
  assert.equal(p.pairs.length, 0, '고르기 전에는 서버를 부르지 않는다');
  p.els['pair-code-btn'].fire('click');
  assert.equal(p.els['code-panel'].hidden, false);
  assert.equal(p.els['pair-panel'].hidden, true);
  p.els['code-qr-btn'].fire('click');
  assert.equal(p.els['pair-panel'].hidden, false);
});

test('QR 연결: 학년 → 반 → QR·확인 숫자 → 승인되면 연결 코드와 같은 저장소·모양으로 저장하고 대기 화면', async () => {
  const p = openPage();
  clickPair(p, '2학년');
  assert.equal(p.els['pair-sub'].textContent, '2학년 · 몇 반인가요?');
  assert.equal(pairButtons(p).length, 20);
  assert.equal(p.els['pair-back-btn'].hidden, false);
  clickPair(p, '5반');
  assert.equal(p.els['pair-msg'].textContent, '연결 요청을 만드는 중…');
  await waitPairs(p, 1);
  const start = p.pairs[0];
  assert.equal(start.name, 'pairStart');
  assert.match(start.args[0], /^[0-9a-f]{64}$/);
  assert.deepEqual(start.args.slice(1), [2, 5]);
  start.ok({ ok: true, r: PAIR_R, check: '0427', approveUrl: PAIR_LINK, expiresInSec: 600 });
  assert.equal(p.els['pair-qr-box'].hidden, false);
  assert.equal(p.els['pair-check'].textContent, '0 4 2 7');
  assert.equal(p.els['pair-remaining'].textContent, '남은 시간 10:00');
  assert.equal(p.els['pair-sub'].textContent, '2학년 5반 · 선생님 폰의 교사용 웹에서 승인하세요');
  assert.deepEqual(p.qrOps[0].slice(0, 3), ['#ffffff', 0, 0], 'QR을 흰 바탕에 그렸다');
  assert.ok(p.qrOps.length > 100);
  assert.equal(p.els['pair-qr'].width, p.els['pair-qr'].height);
  runTimeouts(p, 3000);
  const claim = p.pairs[1];
  assert.equal(claim.name, 'pairClaim');
  assert.equal(claim.args[0], PAIR_R);
  assert.equal(sha256Hex(hexToBuf(claim.args[1])), start.args[0], 'h = SHA-256(S 원본 바이트) (설계 5-2a)');
  claim.ok({ ok: true, state: 'approved', token: TOKEN, grade: 2, class: 5 });
  assert.equal(p.els['pair-msg'].textContent, '연결됐습니다 · 2학년 5반');
  assert.equal(p.els['pair-qr-box'].hidden, true);
  assert.equal(p.storage['chilpari.board'], JSON.stringify({ v: 1, token: TOKEN, grade: 2, class: 5 }), '연결 코드 경로(saveForm)와 같은 글자');
  for (const v of Object.values(p.storage)) assert.ok(!v.includes(claim.args[1]), 'S는 저장하지 않는다');
  for (const el of Object.values(p.els)) assert.ok(!String(el.textContent ?? '').includes(TOKEN), '화면 글자에 토큰이 없다');
  runTimeouts(p, 3000);
  assert.equal(p.els.standby.hidden, false);
  assert.equal(p.els['class-name'].textContent, '2학년 5반');
  assert.deepEqual(p.pending.at(-1).args, [TOKEN, 2, 5, 0], '받은 토큰으로 폴링한다');
  const n = p.pairs.length;
  runTimeouts(p, 3000);
  assert.equal(p.pairs.length, n, '연결 뒤에는 묻지 않는다');
});

test('QR 연결: 거절되면 안내와 [다시 요청], 다시 누르면 새 S로 pairStart', async () => {
  const p = openPage();
  clickPair(p, '1학년');
  clickPair(p, '3반');
  await waitPairs(p, 1);
  p.pairs[0].ok({ ok: true, r: PAIR_R, check: '1234', approveUrl: PAIR_LINK, expiresInSec: 600 });
  runTimeouts(p, 3000);
  p.pairs[1].ok({ ok: true, state: 'rejected' });
  assert.equal(p.els['pair-msg'].textContent, '연결이 거절됐습니다.');
  assert.equal(p.els['pair-msg'].className, 'bad');
  assert.equal(p.els['pair-retry-btn'].hidden, false);
  assert.equal(p.els['pair-retry-btn'].textContent, '다시 요청');
  assert.equal(p.els['pair-qr-box'].hidden, true);
  p.els['pair-retry-btn'].fire('click');
  await waitPairs(p, 3);
  assert.equal(p.pairs[2].name, 'pairStart');
  assert.notEqual(p.pairs[2].args[0], p.pairs[0].args[0], '새 h');
  assert.equal(p.storage['chilpari.board'], undefined);
});

test('QR 연결: 서버 준비 전(not_ready)·이전 서버·서버에 닿지 않음 → 이유와 연결 코드 단추', async () => {
  for (const [answer, want] of [
    [{ ok: false, error: 'not_ready' }, /학교 등록/],
    [{ ok: false, error: 'bad_request' }, /QR 연결을 아직 지원하지 않습니다/],
    ['fail', /학교 서버에 닿지 못했습니다/],
  ]) {
    const p = openPage();
    clickPair(p, '1학년');
    clickPair(p, '1반');
    await waitPairs(p, 1);
    if (answer === 'fail') p.pairs[0].fail(new Error('x')); else p.pairs[0].ok(answer);
    assert.match(p.els['pair-msg'].textContent, want);
    assert.equal(p.els['pair-code-btn'].hidden, false);
    assert.equal(p.els['pair-retry-btn'].hidden, false);
  }
});

test('QR 연결: crypto.subtle이 없는 브라우저는 서버를 부르지 않고 연결 코드로 안내', async () => {
  const p = openPage({ webCrypto: null });
  clickPair(p, '1학년');
  clickPair(p, '1반');
  await new Promise((r) => setImmediate(r));
  assert.equal(p.pairs.length, 0);
  assert.match(p.els['pair-msg'].textContent, /연결 코드로 연결하세요/);
  assert.equal(p.els['pair-retry-btn'].hidden, true);
});

test('QR 연결: 기다리는 중 [연결 코드로 연결]을 누르면 묻기를 멈춘다', async () => {
  const p = openPage();
  clickPair(p, '1학년');
  clickPair(p, '1반');
  await waitPairs(p, 1);
  p.pairs[0].ok({ ok: true, r: PAIR_R, check: '1234', approveUrl: PAIR_LINK, expiresInSec: 600 });
  p.els['pair-code-btn'].fire('click');
  assert.equal(p.els['code-panel'].hidden, false);
  runTimeouts(p, 3000);
  runTimeouts(p, 1000);
  assert.equal(p.pairs.length, 1, 'pairClaim을 부르지 않는다');
});

test('QR 연결: 연결된 보드의 [연결 설정]은 연결 코드 화면, [QR로 연결] → [취소]면 대기 화면으로', () => {
  const p = openPage({ stored: saved(2, 5) });
  p.els.gear.fire('click');
  assert.equal(p.els['code-panel'].hidden, false);
  assert.equal(p.els['pair-panel'].hidden, true);
  p.els['code-qr-btn'].fire('click');
  assert.equal(p.els['pair-panel'].hidden, false);
  assert.equal(p.els['pair-cancel-btn'].hidden, false);
  p.els['pair-cancel-btn'].fire('click');
  assert.equal(p.els.standby.hidden, false);
  assert.equal(p.els['class-name'].textContent, '2학년 5반');
});

test('QR 연결: 앱 모드에서는 쓰지 않는다(연결은 앱의 네이티브 화면)', () => {
  assert.ok(/function openPairing\(\) \{\n    if \(appMode\) \{ bridgeCall\('openSettings'\); return; \}/.test(PAGE_SCRIPT));
});

// ---------- 수업 링크 (2026-12-24 결정, docs/design-class-link.md): 단추가 생기고, 눌러서 큰 QR 카드를 켜고 끈다 ----------
const LINK = { id: 'l0123456789', url: 'https://example.org/AbC12', display: 'example.org/AbC12', typeable: true, title: '모둠 활동지', untilText: '2교시 뒤 쉬는 시간 끝(10:50)까지', remainSec: 120 };
function linkPage() {
  const p = openPage({ stored: saved(2, 5) });
  p.linkOps = [];
  p.els['link-qr'].getContext = () => ({ fillStyle: '', fillRect(x, y, w, h) { p.linkOps.push([this.fillStyle, x, y, w, h]); } });
  p.tick = () => p.timers.find((t) => t.kind === 'interval' && t.ms === 1000).fn();
  return p;
}

test('수업 링크: 평소에는 단추도 카드도 없다', () => {
  const p = linkPage();
  assert.equal(p.els['link-btn'].hidden, true);
  assert.equal(p.els['link-layer'].hidden, true);
  p.infos[0].ok({ ok: true, configured: false });
  assert.equal(p.els['link-btn'].hidden, true);
  assert.equal(p.els['link-layer'].hidden, true);
});

test('수업 링크: 링크가 오면 단추만 생기고(카드는 저절로 뜨지 않는다), 누르면 큰 QR과 주소가 켜지고 카드를 누르면 꺼진다', () => {
  const p = linkPage();
  p.infos[0].ok({ ok: true, configured: false, classLink: LINK });
  assert.equal(p.els['link-btn'].hidden, false);
  assert.equal(p.els['link-btn'].textContent, '공유 링크 보기');
  assert.equal(p.els['link-layer'].hidden, true, '교사가 넣기만 해도 화면을 덮지 않는다');
  assert.equal(p.linkOps.length, 0);
  p.els['link-btn'].fire('click');
  assert.equal(p.els['link-layer'].hidden, false);
  assert.equal(p.els['link-title'].textContent, '모둠 활동지');
  assert.equal(p.els['link-address'].textContent, 'example.org/AbC12');
  assert.match(p.els['link-hint'].textContent, /QR/);
  assert.equal(p.els['link-until'].textContent, '2교시 뒤 쉬는 시간 끝(10:50)까지');
  assert.equal(p.linkOps[0][0], '#ffffff', 'QR은 흰 바탕부터 그린다');
  assert.ok(p.els['link-qr'].width >= 600 && p.els['link-qr'].width <= 880, '크게 그린다');
  p.els['link-layer'].fire('click');
  assert.equal(p.els['link-layer'].hidden, true);
  assert.equal(p.els['link-btn'].hidden, false, '단추는 남는다');
  p.els['link-btn'].fire('click');
  assert.equal(p.els['link-layer'].hidden, false, '다시 켤 수 있다');
  assert.equal(p.reports.length, 0, '서버에 아무것도 보고하지 않는다');
  assert.equal(p.speech.spoken.length, 0, '소리·음성 없음');
});

test('수업 링크: 남은 초가 지나면 이 기기에서 단추·카드가 사라진다', () => {
  const p = linkPage();
  p.infos[0].ok({ ok: true, configured: false, classLink: LINK });
  p.els['link-btn'].fire('click');
  p.clock.now += 119000; p.tick();
  assert.equal(p.els['link-layer'].hidden, false);
  p.clock.now += 1000; p.tick();
  assert.equal(p.els['link-layer'].hidden, true);
  assert.equal(p.els['link-btn'].hidden, true);
});

test('수업 링크: 교사가 지우면(다음 boardInfo에 없음) 사라지고, 바꾸면 켠 채로 새 주소', () => {
  const p = linkPage();
  p.infos[0].ok({ ok: true, configured: false, classLink: LINK });
  p.els['link-btn'].fire('click');
  vm.runInContext('loadInfo(infoRun)', p.sandbox);
  p.infos.at(-1).ok({ ok: true, configured: false, classLink: { ...LINK, id: 'l9999999999', url: 'https://example.org/new', display: 'example.org/new' } });
  assert.equal(p.els['link-layer'].hidden, false);
  assert.equal(p.els['link-address'].textContent, 'example.org/new');
  vm.runInContext('loadInfo(infoRun)', p.sandbox);
  p.infos.at(-1).fail();
  assert.equal(p.els['link-layer'].hidden, false, '받지 못하면 그대로 둔다');
  vm.runInContext('loadInfo(infoRun)', p.sandbox);
  p.infos.at(-1).ok({ ok: true, configured: false });
  assert.equal(p.els['link-layer'].hidden, true);
  assert.equal(p.els['link-btn'].hidden, true);
});

test('수업 링크: 호출이 오면 호출 화면이 덮고, 호출이 닫히면 켠 카드로 돌아온다', () => {
  const p = linkPage();
  p.infos[0].ok({ ok: true, configured: false, classLink: { ...LINK, remainSec: 3600 } });
  p.els['link-btn'].fire('click');
  answer(p, [callOf(1)]);
  assert.equal(p.els.call.hidden, false);
  assert.equal(p.els.standby.hidden, true, '카드는 대기 화면 안에 있어 함께 가려진다');
  assert.deepEqual(p.reports.map((r) => r.args[2]), ['RECEIVED', 'DISPLAYED'], '호출 보고는 평소 그대로');
  p.els.call.fire('click');
  assert.equal(p.els.call.hidden, true);
  assert.equal(p.els.standby.hidden, false);
  assert.equal(p.els['link-layer'].hidden, false);
});

test('수업 링크: 이상한 값은 무시한다 (표)', () => {
  const table = [
    ['위험한 주소', { ...LINK, url: 'javascript:alert(1)' }],
    ['id 모양', { ...LINK, id: 'x' }],
    ['남은 초 없음', { ...LINK, remainSec: 0 }],
    ['글자', 'x'],
  ];
  for (const [name, v] of table) {
    const p = linkPage();
    p.infos[0].ok({ ok: true, configured: false, classLink: v });
    assert.equal(p.els['link-btn'].hidden, true, name);
  }
});

test('수업 링크: 링크를 여는 요소·글자 HTML이 없다 (칠판은 링크로 넘어가지 않는다)', () => {
  // 예외는 하나: 옮겨진 옛 주소(데이터 이전 ②)의 [새 주소로 열기]. 옮김 화면 안에만 있고 주소는 core/handover-move.js가 만든다
  assert.deepEqual(PAGE.match(/<a[\s>][^>]*/g), ['<a id="moved-open" class="button" target="_top" rel="noopener noreferrer" referrerpolicy="no-referrer" href="#"']);
  assert.ok(PAGE.indexOf('<a id="moved-open"') > PAGE.indexOf('<main id="moved"') && PAGE.indexOf('<a id="moved-open"') < PAGE.indexOf('<main id="app-setup"'));
  assert.deepEqual(PAGE_SCRIPT.match(/.*\.href\s*=.*/g).map((l) => l.trim()), ["if (href) $('moved-open').href = href;"]);
  assert.ok(!/window\.open|location\s*=/.test(PAGE_SCRIPT));
  const section = PAGE.slice(PAGE.indexOf('<main id="standby"'), PAGE.indexOf('<main id="theme"'));
  for (const id of ['link-btn', 'link-layer', 'link-qr', 'link-close-btn']) assert.ok(section.includes(`id="${id}"`), `${id}는 대기 화면 안`);
});

// ---------- 문의·소식 (2026-12-30 결정): 학생이 보는 대기 화면에는 없고, 진단 화면에만 QR과 주소 글자 ----------
const CONTACT = setup().run('SCREEN_PAGE_URL') + 'contact/'; // 주소는 SCREEN_PAGE_URL에서 만든다(절대 규칙 4)
function contactPage(contactLine) {
  const pageScript = contactLine === undefined ? PAGE_SCRIPT : PAGE_SCRIPT.replace(/^  var CONTACT_URL = .*$/m, contactLine);
  const p = openPage({ stored: saved(2, 5), pageScript });
  p.contactOps = [];
  p.els['diag-contact-qr'].getContext = () => ({ fillStyle: '', fillRect(x, y, w, h) { p.contactOps.push([this.fillStyle, x, y, w, h]); } });
  return p;
}

test('문의·소식: 서버가 SCREEN_PAGE_URL에서 만든 주소를 끼우고, 화면 파일에는 주소가 없다', () => {
  assert.ok(EXPANDED.includes(`var CONTACT_URL = '${CONTACT}';`), 'doGet이 문의·소식 주소를 끼운다');
  assert.ok(PAGE.includes("var CONTACT_URL = '<?= contactPage ?>';"));
});

test('문의·소식: 대기 화면에는 없고 진단 화면 안에만 있다', () => {
  const standby = PAGE.slice(PAGE.indexOf('<main id="standby"'), PAGE.indexOf('<main id="theme"'));
  assert.ok(!standby.includes('contact'), '대기 화면에 문의·소식이 없다');
  const diagSection = PAGE.slice(PAGE.indexOf('<main id="diag"'), PAGE.indexOf('</main>', PAGE.indexOf('<main id="diag"')));
  for (const id of ['diag-contact', 'diag-contact-qr', 'diag-contact-url']) assert.ok(diagSection.includes(`id="${id}"`), `${id}는 진단 화면 안`);
  const p = contactPage();
  assert.equal(p.els['diag-contact'].hidden, true, '진단을 열기 전에는 숨어 있다');
});

test('문의·소식: 진단을 열면 QR과 주소 글자가 보인다(옛 서버·https가 아닌 값이면 숨긴다)', () => {
  const rows = [
    // [경우, 끼운 줄, 보이나]
    ['지금 서버', undefined, true],
    ['옛 서버(값 없음)', '', false],
    ['빈 값', "  var CONTACT_URL = '';", false],
    ['https가 아닌 값', "  var CONTACT_URL = 'javascript:alert(1)';", false],
  ];
  for (const [label, line, shown] of rows) {
    const p = contactPage(line);
    openDiag(p);
    assert.equal(p.els['diag-contact'].hidden, !shown, label);
    if (!shown) { assert.equal(p.contactOps.length, 0, `${label}: QR을 그리지 않는다`); continue; }
    assert.equal(p.els['diag-contact-url'].textContent, CONTACT.replace(/^https:\/\//, ''), label);
    assert.ok(p.contactOps.length > 0 && p.els['diag-contact-qr'].width > 0, `${label}: QR을 그린다`);
    const qr = vm.runInContext(`qr_.encodeText(${JSON.stringify(CONTACT)}, 'M')`, p.sandbox);
    assert.equal(p.contactOps.length, 1 + qr.modules.flat().filter(Boolean).length, `${label}: 그 주소의 QR`);
    // 다시 열어도 같은 주소면 다시 그리지 않는다
    const n = p.contactOps.length;
    p.els['diag-close-btn'].fire('click');
    openDiag(p);
    assert.equal(p.contactOps.length, n, `${label}: 다시 그리지 않는다`);
  }
});

// ---------- 데이터 이전 ② 다른 계정으로 옮기기 (docs/design-handover.md 4-3, 5-4) ----------
const NEW_SERVER = 'https://script.google.com/macros/s/' + 'N'.repeat(40) + '/exec';
test('옮김: 옛 서버가 moved로 답하면 폴링을 멈추고 [새 주소로 열기]만 보인다(토큰·학년·반은 조각으로만)', () => {
  const p = openPage({ stored: saved(2, 5) });
  assert.equal(p.els.standby.hidden, false);
  const before = p.pending.length;
  answer(p, [], { cursor: 7, lastSeq: 7, moved: NEW_SERVER });
  assert.equal(p.els.moved.hidden, false);
  assert.equal(p.els.standby.hidden, true);
  assert.equal(p.els['moved-title'].textContent, '이 칠판의 칠팔이 주소가 바뀌었습니다');
  assert.equal(p.els['moved-open'].href, NEW_SERVER + '?page=board#t=' + TOKEN + '&g=2&c=5');
  assert.ok(!p.els['moved-title'].textContent.includes(TOKEN) && !p.els['moved-note'].textContent.includes(TOKEN));
  for (const t of p.timers.filter((x) => x.kind === 'timeout')) t.fn();
  assert.equal(p.pending.length, before, '더 폴링하지 않는다');
});

test('옮김: moved가 웹앱 주소 모양이 아니면 무시하고 보통 폴링을 이어 간다', () => {
  const p = openPage({ stored: saved(2, 5) });
  answer(p, [], { moved: 'https://example.com/evil' });
  assert.equal(p.els.moved.hidden, true);
  assert.equal(p.els.standby.hidden, false);
});

test('옮김: 새 주소가 조각(#t=…&g=…&c=…)으로 열리면 저장하고 조각을 지운 뒤 대기 화면, 조각이 틀리면 연결 화면', () => {
  const p = openPage({ hash: 't=' + TOKEN + '&g=3&c=4' });
  assert.deepEqual(JSON.parse(p.storage['chilpari.board']), { v: 1, token: TOKEN, grade: 3, class: 4 });
  assert.equal(JSON.stringify(p.history), JSON.stringify([[null, { page: 'board' }, '']]));
  assert.equal(p.els.standby.hidden, false);
  assert.equal(JSON.stringify(p.pending.at(-1).args.slice(0, 3)), JSON.stringify([TOKEN, 3, 4]));

  const bad = openPage({ hash: 't=short&g=3&c=4' });
  assert.equal(bad.storage['chilpari.board'], undefined);
  assert.equal(bad.history.length, 0);
  assert.equal(bad.els.standby.hidden, true);

  const none = openPage({ stored: saved(1, 1), hash: '' });
  assert.deepEqual(JSON.parse(none.storage['chilpari.board']).grade, 1, '조각이 없으면 저장한 그대로');
});

// =====================================================================
// 쪽 넘기기 (2026-12-31 결정, docs/design-board-pages.md): [시험 시간표] ← [대기] → [D-day 방울], 맨 위 오늘 하루 막대
// 시험 시간표는 boardInfo의 exam, D-day 방울은 boardInfo의 yearEvents. 서버 함수는 그대로(boardInfo 하나).
// =====================================================================
const EXAM_IN = { grade: 2, title: '기말고사', days: [{ ymd: '20261210', items: [{ period: 1, subject: '국어', start: '09:00', end: '09:45' }, { period: 2, subject: '수학', start: '10:00', end: '10:45' }] }, { ymd: '20261211', items: [{ period: 1, subject: '영어', start: '09:00', end: '09:45' }] }] };
const YEAR_IN = [{ ymd: '20261215', end: '20261215', title: '가명 소풍' }, { ymd: '20261228', end: '20270105', title: '가명 겨울방학' }, { ymd: '20270302', end: '20270302', title: '가명 입학식' }];
// 아래 쪽 넘기기 시험은 오늘(12/10)이 시험 날이 아닌 시간표로 본다(시험 날 시험 시간 앞뒤에는 시험 화면이 집이라서). 시험 날은 2판 시험에서 따로 본다
const EXAM_LATER = { ...EXAM_IN, days: [{ ...EXAM_IN.days[0], ymd: '20261214' }, { ...EXAM_IN.days[1], ymd: '20261215' }] };
const pagesInfo = (extra = {}) => ({ ...withTimetable(TT7), exam: EXAM_LATER, yearEvents: YEAR_IN, ...extra });
const pageState = (p) => ({
  exam: !p.els['page-exam'].hidden, dday: !p.els['page-dday'].hidden,
  offset: p.els.pages.style.transform,
  dots: p.els['dots-main'].children.map((b) => b.children[1].textContent + (b.className === 'on' ? '*' : '')),
});
const pointer = (p, type, x, y, target = {}) => p.els.standby.fire(type, { pointerId: 1, clientX: x, clientY: y, target });

test('쪽: 시험 시간표·학사일정이 없으면 대기 화면 하나 (점·손잡이 없음)', () => {
  const p = infoAt('10:37');
  p.infos[0].ok(withTimetable(TT7));
  assert.deepEqual(pageState(p), { exam: false, dday: false, offset: 'translate3d(0px,0,0)', dots: [] });
  assert.equal(p.els['hand-main-l'].hidden, true);
  assert.equal(p.els['hand-main-r'].hidden, true);
});

test('쪽: exam·yearEvents가 오면 [시험] ← [대기] → [D-day], 대기 화면이 가운데이고 손잡이로 넘긴다', () => {
  const p = infoAt('10:37');
  p.infos[0].ok(pagesInfo());
  assert.deepEqual(pageState(p), { exam: true, dday: true, offset: 'translate3d(-1920px,0,0)', dots: ['시험', '대기*', 'D-day'] });
  assert.deepEqual([p.els['hand-main-l'].hidden, p.els['hand-main-l-t'].textContent, p.els['hand-main-r'].hidden, p.els['hand-main-r-t'].textContent], [false, '시험', false, 'D-day']);
  assert.equal(p.els['page-exam'].style.left, '0%');
  assert.equal(p.els['page-dday'].style.left, '200%');
  p.els['hand-main-r'].fire('click');
  assert.equal(pageState(p).offset, 'translate3d(-3840px,0,0)');
  assert.equal(p.els.pages.className, 'anim');
  p.els['hand-dday-l'].fire('click');
  p.els['hand-main-l'].fire('click');
  assert.deepEqual(pageState(p).dots, ['시험*', '대기', 'D-day']);
  assert.equal(pageState(p).offset, 'translate3d(0px,0,0)');
  p.els['dots-exam'].children[2].fire('click');
  assert.deepEqual(pageState(p).dots, ['시험', '대기', 'D-day*'], '아래 점으로 바로');
});

test('쪽: 화면을 가로로 끌면 따라오고 놓으면 넘어간다. 세로·짧은 끌기·시간표 카드 위 끌기는 넘기지 않는다', () => {
  const p = infoAt('10:37');
  p.infos[0].ok(pagesInfo());
  pointer(p, 'pointerdown', 1000, 500);
  pointer(p, 'pointermove', 800, 505);
  assert.equal(pageState(p).offset, 'translate3d(-2120px,0,0)', '손가락을 따라온다');
  p.clock.now += 400;
  pointer(p, 'pointerup', 500, 505);
  assert.deepEqual(pageState(p).dots, ['시험', '대기', 'D-day*']);
  // 끝 쪽에서 더 끌면 고무줄(1/3)만 따라오고 제자리
  pointer(p, 'pointerdown', 1000, 500);
  pointer(p, 'pointermove', 700, 500);
  assert.equal(pageState(p).offset, 'translate3d(-3940px,0,0)');
  p.clock.now += 400;
  pointer(p, 'pointerup', 400, 500);
  assert.equal(pageState(p).offset, 'translate3d(-3840px,0,0)');
  // 세로 끌기
  pointer(p, 'pointerdown', 1000, 200);
  pointer(p, 'pointermove', 1010, 600);
  p.clock.now += 400;
  pointer(p, 'pointerup', 400, 700);
  assert.deepEqual(pageState(p).dots, ['시험', '대기', 'D-day*']);
  // 짧게 천천히
  pointer(p, 'pointerdown', 1000, 500);
  pointer(p, 'pointermove', 1100, 500);
  p.clock.now += 2000;
  pointer(p, 'pointerup', 1100, 500);
  assert.deepEqual(pageState(p).dots, ['시험', '대기', 'D-day*']);
  // 시간표·단추·방울 위에서 시작하면 쪽 넘기기가 아니다
  const inside = { closest: (sel) => (sel.includes('#timetable') ? {} : null) };
  pointer(p, 'pointerdown', 1000, 500, inside);
  pointer(p, 'pointermove', 1600, 500, inside);
  p.clock.now += 300;
  pointer(p, 'pointerup', 1700, 500, inside);
  assert.deepEqual(pageState(p).dots, ['시험', '대기', 'D-day*']);
  // 빠르게 튕기기는 짧아도 넘긴다
  pointer(p, 'pointerdown', 1000, 500);
  pointer(p, 'pointermove', 1100, 500);
  p.clock.now += 100;
  pointer(p, 'pointerup', 1100, 500);
  assert.deepEqual(pageState(p).dots, ['시험', '대기*', 'D-day']);
});

test('쪽: 옆 쪽에서 2분 동안 만지지 않으면 대기 화면으로. 만지면 다시 센다', () => {
  const p = infoAt('10:37');
  p.infos[0].ok(pagesInfo());
  p.els['hand-main-r'].fire('click');
  p.clock.now += 100000; tickNow(p);
  pointer(p, 'pointerdown', 10, 10); pointer(p, 'pointerup', 10, 10);
  p.clock.now += 100000; tickNow(p);
  assert.deepEqual(pageState(p).dots, ['시험', '대기', 'D-day*'], '만진 뒤로 2분이 안 됐다');
  p.clock.now += 21000; tickNow(p);
  assert.deepEqual(pageState(p).dots, ['시험', '대기*', 'D-day']);
});

test('쪽: 호출이 오면 어느 쪽에 있든 호출 화면이 덮고, 호출이 닫히면 대기 화면이다', () => {
  const p = openPage({ stored: saved(2, 5), clock: { now: localAt(10, 37) } });
  p.infos[0].ok(pagesInfo());
  p.els['hand-main-l'].fire('click');
  assert.deepEqual(pageState(p).dots, ['시험*', '대기', 'D-day']);
  answer(p, [callOf(1, { expiresAt: iso(p.clock.now + 600000) })]);
  assert.equal(p.els.call.hidden, false);
  assert.equal(p.els.standby.hidden, true);
  assert.deepEqual(pageState(p).dots, ['시험', '대기*', 'D-day']);
  p.els.call.fire('click');
  assert.equal(p.els.standby.hidden, false);
  assert.equal(pageState(p).offset, 'translate3d(-1920px,0,0)');
});

test('쪽: 시험 시간표가 지나거나 사라지면 시험 쪽이 빠진다(그 쪽에 있었으면 대기 화면으로)', () => {
  const p = infoAt('10:20');
  p.infos[0].ok(pagesInfo());
  p.els['hand-main-l'].fire('click');
  p.clock.now += 31 * 60000; tickNow(p);
  p.infos.at(-1).ok(pagesInfo({ exam: undefined }));
  assert.deepEqual(pageState(p), { exam: false, dday: true, offset: 'translate3d(0px,0,0)', dots: ['대기*', 'D-day'] });
});

test('쪽: D-day 방울은 가까운 학사일정부터, 14일 안은 주황(soon). 톡 누르면 크게(이 보드 localStorage), 다시 누르면 작게', () => {
  const p = infoAt('10:37');
  p.infos[0].ok(pagesInfo());
  const bubbles = p.els.bubbles.children;
  assert.deepEqual(bubbles.map((b) => [b.className, b.children.map((c) => c.textContent)]), [
    ['bubble soon', ['D-5', '가명 소풍', '12월 15일']],
    ['bubble', ['D-18', '가명 겨울방학', '12월 28일~1월 5일']],
    ['bubble', ['D-82', '가명 입학식', '3월 2일']],
  ]);
  const b = bubbles[0];
  const ev = (x, y) => ({ pointerId: 7, clientX: x, clientY: y });
  b.fire('pointerdown', ev(300, 300)); b.fire('pointerup', ev(302, 301));
  assert.deepEqual(JSON.parse(p.storage['chilpari.board.bubbles']), { v: 1, big: ['20261215|가명 소풍'] });
  b.fire('pointerdown', ev(300, 300)); b.fire('pointerup', ev(300, 300));
  assert.deepEqual(JSON.parse(p.storage['chilpari.board.bubbles']), { v: 1, big: [] });
  // 끌기는 크기를 바꾸지 않는다
  b.fire('pointerdown', ev(300, 300)); b.fire('pointermove', ev(500, 420)); b.fire('pointerup', ev(520, 430));
  assert.deepEqual(JSON.parse(p.storage['chilpari.board.bubbles']), { v: 1, big: [] });
});

test('쪽: 지난 학사일정만 있으면 D-day 쪽이 없다. 깨진 exam·yearEvents는 없는 것으로 본다', () => {
  const p = infoAt('10:37');
  p.infos[0].ok(pagesInfo({ exam: { grade: 2, days: 'x' }, yearEvents: [{ ymd: '20261201', end: '20261201', title: '지난 행사' }, null, 'x'] }));
  assert.deepEqual(pageState(p), { exam: false, dday: false, offset: 'translate3d(0px,0,0)', dots: [] });
  const q = infoAt('10:37');
  q.infos[0].ok(pagesInfo({ exam: 'x', yearEvents: 'x' }));
  assert.equal(pageState(q).dots.length, 0);
});

test('쪽: 앱 모드에서도 같다 (boardInfo 응답으로 쪽이 생기고, 서버 함수·다리 함수는 늘지 않는다)', () => {
  const p = openApp({ infoToken: APP_TOKEN }, { clock: { now: localAt(10, 37) } });
  p.infos[0].ok({ ...pagesInfo(), ok: true });
  assert.deepEqual(pageState(p).dots, ['시험', '대기*', 'D-day']);
  p.els['hand-main-r'].fire('click');
  assert.deepEqual(pageState(p).dots, ['시험', '대기', 'D-day*']);
  assert.deepEqual(p.storage, {}, '보기만 해서는 localStorage를 쓰지 않는다');
  assert.ok(!/google\.script\.run[\s\S]{0,400}\.(listNotices|saveNotices|sendCall)\(/.test(PAGE_SCRIPT), '교사용 함수는 부르지 않는다');
});

test('맨 위 오늘 하루 막대: 종 시간이 있을 때만, 시작 전 0%·수업 중 비율·끝난 뒤 하교', () => {
  const at = (hm) => { const p = withBells(hm); return p; };
  const before = at('08:30');
  assert.equal(before.els.daybar.hidden, false);
  assert.equal(before.els.canvas.className, 'canvas withbar');
  assert.deepEqual([before.els['db-pct'].textContent, before.els['db-start'].textContent, before.els['db-end'].textContent, before.els['db-rem'].textContent], ['0%', '09:00', '16:05', '시작까지 30분']);
  const mid = at('12:32');
  assert.equal(mid.els['db-pct'].textContent, '49%', '09:00~16:05의 212분째');
  assert.match(mid.els['db-rem'].textContent, /^하교까지 3시간 33분$/);
  const kinds = mid.els['db-track'].children.map((i) => i.className);
  assert.deepEqual(kinds, ['class', 'break', 'class', 'break', 'class', 'break', 'class', 'lunch', 'class', 'break', 'class', 'break', 'class']);
  const after = at('17:00');
  assert.deepEqual([after.els['db-pct'].textContent, after.els['db-rem'].textContent], ['100%', '오늘 수업 끝 · 하교']);
  const none = infoAt('10:37');
  none.infos[0].ok(withTimetable(TT7));
  assert.equal(none.els.daybar.hidden, true, '종 시간이 없으면 없다');
  assert.equal(none.els.canvas.className, 'canvas');
});

// =====================================================================
// 시험 화면 2판 (2026-12-31 현장 요구, docs/design-board-pages.md 7장)
// 왼쪽 시간표 · 가운데 시계·지킬 것·아래 안내 · 오른쪽 이 반 응시 현황(boardInfo의 examAttendance).
// 시험 날 시험 시간 앞뒤에는 시험 화면이 집. 네트워크가 끊겨도 기기 시계로 돌고, 마지막 값은 스냅숏(웹 localStorage, 앱 다리)으로.
// =====================================================================
const EXAM_V2 = { ...EXAM_IN, rules: ['예비마킹 금지', '전자기기 소지 시 0점 처리'], footer: '시험 종료 후 담임 선생님 지시에 따라 청소·점심 후 귀가' };
const ATT_25 = { grade: 2, class: 5, ymd: '20261210', enrolled: 28, missing: [13], absent: [{ number: 7, name: '별하늘', reason: '질병' }, { number: 21, name: '숲바다', reason: '' }] };
const examInfo = (extra = {}) => ({ ...withTimetable(TT7), exam: EXAM_V2, examAttendance: ATT_25, ...extra });
const textOf = (n) => (n.textContent || '') + (n.children || []).map(textOf).join('|');
const examRows = (p) => p.els['exam-tt'].children[0].children[1].children.map((r) => r.className);

test('시험 화면 2판: 시험 날 시험 시간이면 시험 화면이 집이고, 왼쪽 시간표·가운데 지킬 것·오른쪽 응시 현황을 그린다', () => {
  const p = infoAt('09:10');
  p.infos[0].ok(examInfo());
  assert.deepEqual(pageState(p).dots, ['시험*', '대기'], '켜면 곧바로 시험 화면');
  assert.equal(pageState(p).offset, 'translate3d(0px,0,0)');
  assert.equal(p.els['exam-title'].textContent, '기말고사');
  assert.deepEqual(examRows(p), ['xr now', 'xr']);
  assert.match(textOf(p.els['exam-tt']), /오늘 시험\|12월 10일 \(목\)/);
  assert.match(textOf(p.els['exam-tt']), /1교시\|국어\|09:00\|~09:45/);
  assert.equal(p.els['exam-head'].className, 'g accent');
  assert.equal(p.els['exam-head-main'].textContent, '1교시 국어');
  assert.deepEqual(p.els['exam-rules'].children.map((r) => [r.className, r.textContent]), [['xrule', '예비마킹 금지'], ['xrule', '전자기기 소지 시 0점 처리']]);
  assert.equal(p.els['exam-footer'].hidden, false);
  assert.deepEqual(p.els['exam-footer'].children.map((f) => f.textContent), ['시험 종료 후 담임 선생님 지시에 따라 청소·점심 후 귀가']);
  const cls = textOf(p.els['exam-class']);
  assert.match(cls, /2학년 5반/);
  assert.match(cls, /재적\|28\|응시\|26\|결시\|2/);
  assert.match(cls, /결번\|13번/);
  assert.match(cls, /20507\|별하늘\|질병/);
  assert.match(cls, /20521\|숲바다\|-/);
  tickNow(p);
  assert.equal(p.els['exam-clock'].textContent, '09:10');
  assert.equal(p.els['exam-date'].textContent, '12월 10일 목요일');
  assert.equal(p.els['exam-off'].hidden, true, '연결돼 있으면 오프라인 표시가 없다');
  // 시간이 흐르면 네트워크 없이도 지금·다음이 바뀐다
  p.clock.now += 40 * 60000; tickNow(p);
  assert.deepEqual(examRows(p), ['xr past', 'xr next']);
});

test('시험 화면 2판: 시험 시간 밖이면 대기 화면이 집, 시험 시간에 들어서면 2분 동안 만지지 않았을 때 시험 화면으로', () => {
  const p = infoAt('06:30');
  p.infos[0].ok(examInfo());
  assert.deepEqual(pageState(p).dots, ['시험', '대기*']);
  p.clock.now += 31 * 60000; tickNow(p); // 07:01: 첫 시험 2시간 전
  assert.deepEqual(pageState(p).dots, ['시험*', '대기']);
  // 호출이 닫히면 집(시험 화면)으로
  answer(p, [callOf(1, { expiresAt: iso(p.clock.now + 600000) })]);
  p.els.call.fire('click');
  assert.deepEqual(pageState(p).dots, ['시험*', '대기']);
  // 응시 현황이 없으면 안내만
  const q = infoAt('09:10');
  q.infos[0].ok(examInfo({ examAttendance: undefined }));
  assert.match(textOf(q.els['exam-class']), /아직 넣지 않았습니다\|담임 선생님이 이 칠판에서 넣습니다/);
});

test('시험 화면 2판: 연결이 끊겨도 시험 화면은 그대로 두고 작은 오프라인 표시만', () => {
  const p = infoAt('09:10');
  p.infos[0].ok(examInfo());
  p.pending[0].ok({ ok: true, calls: [], cursor: 0 });
  const next = () => p.timers.filter((t) => t.kind === 'timeout').at(-1).fn();
  for (let i = 0; i < 6; i++) { p.clock.now += 5000; next(); p.pending.at(-1).fail(); }
  tickNow(p);
  assert.equal(p.els.standby.hidden, false);
  assert.deepEqual(pageState(p).dots, ['시험*', '대기']);
  assert.equal(p.els['exam-off'].hidden, false);
  assert.match(p.els['exam-off'].textContent, /^오프라인 · 09:10에 받은 내용$/);
  assert.equal(examRows(p).length, 2, '시간표가 그대로다');
  assert.match(textOf(p.els['exam-class']), /별하늘/);
});

const openPageWith = (storageInit, now) => openPage({ stored: storageInit['chilpari.board'] || saved(), storageInit, clock: { now } });

test('시험 화면 2판(웹): 받은 값을 이 칠판 localStorage에 두고, 다시 켰을 때 받지 못해도 그 값으로 그린다', () => {
  const p = infoAt('09:10');
  p.infos[0].ok(examInfo());
  const snap = JSON.parse(p.storage['chilpari.board.exam']);
  assert.deepEqual([snap.v, snap.grade, snap.class, snap.ymd, snap.att.absent.length, snap.exam.rules.length], [1, 2, 5, '20261210', 2, 2]);
  assert.ok(!/[0-9a-f]{64}/.test(p.storage['chilpari.board.exam']), '토큰은 없다');
  // 다시 켬: boardInfo가 실패해도 시험 화면
  const reopened = openPageWith({ 'chilpari.board.exam': p.storage['chilpari.board.exam'] }, localAt(9, 50));
  assert.deepEqual(pageState(reopened).dots, ['시험*', '대기'], '받기 전부터 시험 화면');
  reopened.infos[0].fail();
  tickNow(reopened);
  assert.deepEqual(examRows(reopened), ['xr past', 'xr next']);
  assert.equal(reopened.els['exam-off'].hidden, false);
  assert.equal(reopened.els['exam-off'].textContent, '오프라인 · 09:10에 받은 내용');
  // 받으면 오프라인 표시가 걷힌다
  const fresh = openPageWith({ 'chilpari.board.exam': p.storage['chilpari.board.exam'] }, localAt(9, 50));
  fresh.infos[0].ok(examInfo());
  fresh.pending[0].ok({ ok: true, calls: [], cursor: 0 });
  tickNow(fresh);
  assert.equal(fresh.els['exam-off'].hidden, true);
  // 시험이 지워지면 스냅숏도 지운다
  fresh.infos[0].ok(withTimetable(TT7));
  assert.ok(!fresh.storage['chilpari.board.exam']);
  // 다른 반 스냅숏·다음 날은 쓰지 않는다
  const other = openPageWith({ 'chilpari.board': saved(2, 6), 'chilpari.board.exam': p.storage['chilpari.board.exam'] }, localAt(9, 50));
  assert.equal(other.els['page-exam'].hidden, true);
  const later = openPageWith({ 'chilpari.board.exam': p.storage['chilpari.board.exam'] }, localAt(9, 50, 12));
  assert.equal(later.els['page-exam'].hidden, true, '12/12에는 시험이 끝났다');
});

test('시험 화면 2판(앱): 스냅숏은 다리 saveExamSnapshot으로만 건네고 localStorage에는 쓰지 않는다. 시험이 없어지면 빈 글자', () => {
  const p = openApp({ infoToken: APP_TOKEN, settings: JSON.stringify({ grade: 2, class: 5 }) }, { clock: { now: localAt(9, 10) } });
  p.infos[0].ok({ ...examInfo(), ok: true });
  const saves = p.bridge.of('saveExamSnapshot');
  assert.equal(saves.length, 1);
  const snap = JSON.parse(saves[0].args[0]);
  assert.deepEqual([snap.grade, snap.class, snap.att.absent[0].name], [2, 5, '별하늘']);
  assert.deepEqual(p.storage, {});
  assert.deepEqual(pageState(p).dots, ['시험*', '대기']);
  p.infos[0].ok({ ...withTimetable(TT7), ok: true });
  assert.deepEqual(p.bridge.of('saveExamSnapshot').at(-1).args, ['']);
});

// =====================================================================
// 학교 전체·학년별 시험 안내, 칠판에서 응시 현황 넣기 (2027-01-01 사용자 결정, docs/design-board-pages.md 7-2)
// =====================================================================
test('시험 안내: 학교 전체 것이 먼저(이름표), 이 학년 것이 뒤. 아래 안내도 두 줄', () => {
  const p = infoAt('09:10');
  p.infos[0].ok(examInfo({ exam: { ...EXAM_V2, common: { rules: ['휴대폰은 아침에 제출'], footer: '시험 기간에는 급식이 없습니다' } } }));
  assert.deepEqual(p.els['exam-rules'].children.map((r) => [r.className, r.textContent]), [
    ['xrule-lab', '학교 전체'], ['xrule', '휴대폰은 아침에 제출'], ['xrule-lab', '2학년'], ['xrule', '예비마킹 금지'], ['xrule', '전자기기 소지 시 0점 처리'],
  ]);
  assert.deepEqual(p.els['exam-footer'].children.map((f) => f.textContent), ['시험 기간에는 급식이 없습니다', '시험 종료 후 담임 선생님 지시에 따라 청소·점심 후 귀가']);
  // 줄이 많으면 글자·시계를 줄인다
  const many = infoAt('09:10');
  many.infos[0].ok(examInfo({ exam: { ...EXAM_V2, rules: ['가', '나', '다', '라', '마'], common: { rules: ['바', '사', '아'], footer: '' } } }));
  assert.equal(many.els['exam-rules'].className, 'many lots');
  assert.equal(many.els['exam-mid'].className, 'dense');
});

const ROSTER_25 = [{ number: 1, name: '별하늘' }, { number: 2, name: '숲바다' }, { number: 4, name: '봄여름' }, { number: 7, name: '달빛나' }];
const attCells = (p) => p.els['att-grid'].children.map((c) => [c.className, c.children.map((k) => k.textContent).join(' '), !!c.disabled]);
const attRows = (p) => p.els['att-rows'].children;
const chipOf = (row, label) => row.children[1].children.find((c) => c.children[0].textContent === label);
const openEditor = (p, roster = ROSTER_25, extra = {}) => {
  p.els['att-open-btn'].fire('click');
  p.infos.at(-1).ok({ ok: true, examRoster: { grade: 2, class: 5, ymd: '20261210', students: roster }, apiVersion: 1, ...extra });
};

test('응시 현황 넣기 단추: 오늘이 이 학년 시험 날일 때만, 넣은 것이 있으면 `고치기`', () => {
  const p = infoAt('09:10');
  p.infos[0].ok(examInfo({ examAttendance: undefined }));
  assert.equal(p.els['att-open-btn'].hidden, false);
  assert.equal(p.els['att-open-btn'].textContent, '응시 현황 넣기');
  assert.equal(p.els['att-open-btn'].disabled, false);
  const q = infoAt('09:10');
  q.infos[0].ok(examInfo({ examAttendance: { ...ATT_25, ymd: '20261210' } }));
  assert.equal(q.els['att-open-btn'].textContent, '응시 현황 고치기');
  // 시험 날이 아니면(다음 시험 날을 보여 주는 날) 없다
  const r = infoAt('09:10', 9);
  r.infos[0].ok(examInfo({ ...withTimetable(TT7, '20261209'), examAttendance: undefined }));
  assert.equal(r.els['page-exam'].hidden, false);
  assert.equal(r.els['att-open-btn'].hidden, true);
  // 시험이 없으면 없다
  const none = infoAt('09:10');
  none.infos[0].ok(withTimetable(TT7));
  assert.equal(none.els['att-open-btn'].hidden, true);
});

test('응시 현황 넣기: 이 칠판 학년·반 명단만 묻고, 명단 칸을 눌러 결시를 고르고 사유 단추·재적 −+ 뒤 저장한다. 이름은 보내지 않는다', () => {
  const p = infoAt('08:10');
  p.infos[0].ok(examInfo({ examAttendance: undefined }));
  const before = p.infos.length;
  p.els['att-open-btn'].fire('click');
  assert.equal(p.els['att-layer'].hidden, false);
  assert.match(p.els['att-msg'].textContent, /명단을 받는 중/);
  assert.equal(p.infos.length, before + 1);
  assert.deepEqual(JSON.parse(JSON.stringify(p.infos.at(-1).args)), [TOKEN, 2, 5, { examRoster: true }], '이 칠판 학년·반, 토큰으로');
  p.infos.at(-1).ok({ ok: true, examRoster: { grade: 2, class: 5, ymd: '20261210', students: ROSTER_25 }, apiVersion: 1 });
  assert.equal(p.els['att-body'].hidden, false);
  assert.equal(p.els['att-title'].textContent, '2학년 5반 응시 현황');
  assert.equal(p.els['att-sub'].textContent, '12월 10일(목) 시험');
  assert.deepEqual(attCells(p).map((c) => c[1]), ['1번 별하늘', '2번 숲바다', '3번 결번', '4번 봄여름', '5번 결번', '6번 결번', '7번 달빛나']);
  assert.deepEqual([p.els['att-enrolled'].textContent, p.els['att-present'].textContent, p.els['att-absent'].textContent, p.els['att-miss-t'].textContent], ['4', '4', '0', '3번, 5번, 6번']);
  assert.equal(attCells(p)[2][2], true, '결번 칸은 누를 수 없다');
  assert.match(attRows(p)[0].textContent, /결시생이 없으면/);
  // 7번, 2번을 누른다
  p.els['att-grid'].children[6].fire('click');
  p.els['att-grid'].children[1].fire('click');
  assert.deepEqual(attCells(p).filter((c) => c[0].includes(' on')).map((c) => c[1]), ['2번 숲바다', '7번 달빛나']);
  assert.deepEqual([p.els['att-present'].textContent, p.els['att-absent'].textContent], ['2', '2']);
  assert.deepEqual(attRows(p).map((r) => r.children[0].children.map((k) => k.textContent)), [['20502', '숲바다'], ['20507', '달빛나']]);
  chipOf(attRows(p)[0], '질병').fire('click');
  chipOf(attRows(p)[1], '인정').fire('click');
  assert.equal(chipOf(attRows(p)[0], '질병').className, 'att-chip on');
  // 직접 쓰기: 칸이 열리고, 쓴 글이 사유가 된다
  chipOf(attRows(p)[1], '직접 쓰기').fire('click');
  const input = attRows(p)[1].children[2];
  assert.equal(input.className, 'att-free');
  assert.equal(input.maxLength, 20);
  input.value = '체험학습';
  input.fire('input');
  // 재적 − +
  p.els['att-minus'].fire('click');
  p.els['att-plus'].fire('click');
  p.els['att-plus'].fire('click');
  assert.equal(p.els['att-enrolled'].textContent, '5');
  p.els['att-save-btn'].fire('click');
  assert.equal(p.els['att-save-btn'].disabled, true);
  const args = JSON.parse(JSON.stringify(p.infos.at(-1).args));
  assert.deepEqual(args, [TOKEN, 2, 5, { examAttend: { enrolled: 5, missing: [3, 5, 6], absent: [{ number: 2, reason: '질병' }, { number: 7, reason: '체험학습' }] } }]);
  assert.ok(!/숲바다|달빛나/.test(JSON.stringify(args)), '이름은 보내지 않는다(서버가 명단에서 붙인다)');
  const savedAt = localAt(8, 12);
  p.infos.at(-1).ok({ ok: true, examAttendSaved: true, examAttendance: { grade: 2, class: 5, ymd: '20261210', enrolled: 5, missing: [3, 5, 6], absent: [{ number: 2, name: '숲바다', reason: '질병' }, { number: 7, name: '달빛나', reason: '체험학습' }], savedAt }, apiVersion: 1 });
  assert.equal(p.els['att-layer'].hidden, true, '저장하면 닫는다');
  assert.deepEqual(p.els['att-grid'].children, [], '명단을 화면에서 걷는다');
  const cls = textOf(p.els['exam-class']);
  assert.match(cls, /응시 현황 · 08:12 넣음/);
  assert.match(cls, /재적\|5\|응시\|3\|결시\|2/);
  assert.match(cls, /20507\|달빛나\|체험학습/);
  assert.equal(p.els['att-open-btn'].textContent, '응시 현황 고치기');
  assert.equal(JSON.parse(p.storage['chilpari.board.exam']).att.absent.length, 2, '스냅숏에도 들어가 인터넷을 끈 뒤에도 보인다');
});

test('응시 현황 넣기: 넣어 둔 값으로 시작하고, 다른 반 값은 쓰지 않는다. 학년·반이 다른 칠판은 그 반을 묻는다', () => {
  const p = infoAt('08:10');
  p.infos[0].ok(examInfo({ examAttendance: undefined }));
  openEditor(p, ROSTER_25, { examAttendance: { grade: 2, class: 5, ymd: '20261210', enrolled: 4, missing: [3, 5, 6], absent: [{ number: 4, name: '봄여름', reason: '인정' }] } });
  assert.deepEqual(attCells(p).filter((c) => c[0].includes(' on')).map((c) => c[1]), ['4번 봄여름']);
  assert.equal(chipOf(attRows(p)[0], '인정').className, 'att-chip on');
  const q = infoAt('08:10');
  q.infos[0].ok(examInfo({ examAttendance: undefined }));
  openEditor(q, ROSTER_25, { examAttendance: { grade: 2, class: 6, ymd: '20261210', enrolled: 4, missing: [], absent: [{ number: 4, name: '봄여름', reason: '인정' }] } });
  assert.deepEqual(attCells(q).filter((c) => c[0].includes(' on')), [], '다른 반 값은 쓰지 않는다');
  const other = openPage({ stored: saved(2, 6), clock: { now: localAt(8, 10) } });
  other.infos[0].ok(examInfo({ examAttendance: undefined }));
  other.els['att-open-btn'].fire('click');
  assert.deepEqual(JSON.parse(JSON.stringify(other.infos.at(-1).args)), [TOKEN, 2, 6, { examRoster: true }]);
});

test('응시 현황 넣기: 안 될 때 고정 문구 (표) — 옛 서버, 시험 날 아님, 명단 없음, 연결 끊김, 저장 실패', () => {
  const table = [
    ['옛 서버(명단 없음 응답)', (p) => { p.els['att-open-btn'].fire('click'); p.infos.at(-1).ok(examInfo()); }, /학교 서버 업데이트/],
    ['시험 날 아님', (p) => { p.els['att-open-btn'].fire('click'); p.infos.at(-1).ok({ ok: false, error: 'att_no_exam' }); }, /시험 날이 아닙니다/],
    ['명단 없음', (p) => { p.els['att-open-btn'].fire('click'); p.infos.at(-1).ok({ ok: false, error: 'no_roster' }); }, /명단이 학교 서버에 없습니다/],
    ['토큰', (p) => { p.els['att-open-btn'].fire('click'); p.infos.at(-1).ok({ ok: false, error: 'bad_token' }); }, /연결이 끊겼습니다/],
    ['연결 끊김', (p) => { p.els['att-open-btn'].fire('click'); p.infos.at(-1).fail(); }, /닿지 못했습니다/],
    ['옛 서버(저장)', (p) => { openEditor(p); p.els['att-save-btn'].fire('click'); p.infos.at(-1).ok(examInfo()); }, /학교 서버 업데이트/],
    ['저장 중 명단 바뀜', (p) => { openEditor(p); p.els['att-save-btn'].fire('click'); p.infos.at(-1).ok({ ok: false, error: 'bad_student' }); }, /명단이 바뀌었습니다/],
    ['저장 중 끊김', (p) => { openEditor(p); p.els['att-save-btn'].fire('click'); p.infos.at(-1).fail(); }, /닿지 못했습니다/],
  ];
  for (const [name, act, msg] of table) {
    const p = infoAt('08:10');
    p.infos[0].ok(examInfo({ examAttendance: undefined }));
    act(p);
    assert.equal(p.els['att-layer'].hidden, false, name);
    assert.match(p.els['att-msg'].textContent, msg, name);
    assert.equal(p.els['att-msg'].className, 'bad', name);
    assert.equal(p.els['exam-class'].children.length > 0, true);
    assert.match(textOf(p.els['exam-class']), /아직 넣지 않았습니다/, '저장하지 못하면 칠판 칸은 그대로');
  }
});

test('응시 현황 넣기: 닫기·3분 동안 만지지 않으면 닫고 명단을 걷는다. 닫은 뒤 늦게 온 답은 버린다', () => {
  const p = infoAt('08:10');
  p.infos[0].ok(examInfo({ examAttendance: undefined }));
  openEditor(p);
  p.clock.now += 170000; tickNow(p);
  assert.equal(p.els['att-layer'].hidden, false);
  p.els['att-layer'].fire('pointerdown');
  p.clock.now += 170000; tickNow(p);
  assert.equal(p.els['att-layer'].hidden, false, '만지면 다시 센다');
  p.clock.now += 11000; tickNow(p);
  assert.equal(p.els['att-layer'].hidden, true);
  assert.deepEqual(p.els['att-grid'].children, []);
  // 닫기 뒤 늦은 답
  p.els['att-open-btn'].fire('click');
  const late = p.infos.at(-1);
  p.els['att-close-btn'].fire('click');
  late.ok({ ok: true, examRoster: { grade: 2, class: 5, ymd: '20261210', students: ROSTER_25 } });
  assert.equal(p.els['att-layer'].hidden, true);
  assert.deepEqual(p.els['att-grid'].children, []);
});

test('응시 현황 넣기(앱): 앱이 건넨 토큰으로 묻고, 저장하면 스냅숏을 다리로 건넨다', () => {
  const p = openApp({ infoToken: APP_TOKEN, settings: JSON.stringify({ grade: 2, class: 5 }) }, { clock: { now: localAt(8, 10) } });
  p.infos[0].ok({ ...examInfo({ examAttendance: undefined }), ok: true });
  p.els['att-open-btn'].fire('click');
  assert.deepEqual(JSON.parse(JSON.stringify(p.infos.at(-1).args)), [APP_TOKEN, 2, 5, { examRoster: true }]);
  p.infos.at(-1).ok({ ok: true, examRoster: { grade: 2, class: 5, ymd: '20261210', students: ROSTER_25 } });
  p.els['att-grid'].children[0].fire('click');
  p.els['att-save-btn'].fire('click');
  p.infos.at(-1).ok({ ok: true, examAttendSaved: true, examAttendance: { grade: 2, class: 5, ymd: '20261210', enrolled: 4, missing: [3, 5, 6], absent: [{ number: 1, name: '별하늘', reason: '' }], savedAt: localAt(8, 11) } });
  const snap = JSON.parse(p.bridge.of('saveExamSnapshot').at(-1).args[0]);
  assert.deepEqual(snap.att.absent.map((a) => a.name), ['별하늘']);
  assert.deepEqual(p.storage, {}, '앱은 localStorage에 쓰지 않는다');
});

test('응시 현황 넣기: 연결이 끊기면 단추를 흐리게 한다(눌러도 닿지 않는다)', () => {
  const p = infoAt('08:10');
  p.infos[0].ok(examInfo({ examAttendance: undefined }));
  p.pending[0].ok({ ok: true, calls: [], cursor: 0 });
  const next = () => p.timers.filter((t) => t.kind === 'timeout').at(-1).fn();
  for (let i = 0; i < 6; i++) { p.clock.now += 5000; next(); p.pending.at(-1).fail(); }
  p.clock.now += 60000; tickNow(p);
  assert.equal(p.els['att-open-btn'].hidden, false);
  assert.equal(p.els['att-open-btn'].disabled, true);
});
