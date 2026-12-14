// 웹 보드 화면(server/BoardPage.html)과 doGet 길 안내를 시험한다.
// HTML의 스크립트를 가짜 화면 요소와 가짜 google.script.run으로 돌려, 화면이 하는 일을 확인한다.
// 실제 브라우저·보드에서 어떻게 보이는지는 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setup } from './fake-apps-script.mjs';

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
const scripts = [...EXPANDED.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const PAGE_SCRIPT = scripts.at(-1);

test('외부 주소·외부 자원·네트워크 API를 쓰지 않는다 (절대 규칙 2)', () => {
  assert.ok(!/https?:\/\//i.test(PAGE), '주소가 없다');
  for (const bad of ['<script src', '<link', '<img', '<iframe', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'eval(', 'new Function', 'innerHTML', 'document.write', 'import(']) {
    assert.ok(!PAGE.includes(bad), `${bad} 없음`);
  }
});

test('서버와의 통신은 boardPoll과 boardReport뿐이다', () => {
  const names = new Set([...PAGE_SCRIPT.matchAll(/google\.script\.run[\s\S]*?\.(boardPoll|boardReport|sendCall|listClasses|listStudents|getCallStatuses)\(/g)].map((m) => m[1]));
  assert.deepEqual([...names].sort(), ['boardPoll', 'boardReport']);
});

test('연결 코드·토큰을 콘솔·주소·화면 글자에 남기지 않는다', () => {
  assert.ok(!/console\./.test(PAGE));
  assert.ok(!/location\.|history\./.test(PAGE));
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
      textContent: '',
      className: '',
      style: {},
      listeners: {},
      addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
      fire(type) { (this.listeners[type] ?? []).forEach((fn) => fn({})); },
    };
  }
  els.grade.value = '1';
  return els;
}

const CLOCK0 = Date.parse('2026-12-10T09:00:00.000Z');

const KO_LOCAL = { name: 'ko-local', lang: 'ko-KR', localService: true };
const KO_NET = { name: 'ko-net', lang: 'ko-KR', localService: false };
const EN_LOCAL = { name: 'en-local', lang: 'en-US', localService: true };

function openPage({ stored = null, storageFails = false, shown = null, clock = { now: CLOCK0 }, voices = [EN_LOCAL, KO_NET, KO_LOCAL] } = {}) {
  const els = makeDom();
  const storage = {};
  if (stored) storage['chilpari.board'] = stored;
  if (shown) storage['chilpari.board.shown'] = shown;
  const pending = []; // boardPoll: { args, ok(result), fail() }
  const reports = []; // boardReport: { args, ok(result), fail() }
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
  const sandbox = {
    AudioContext: FakeAudioContext,
    speechSynthesis: speech.synth,
    SpeechSynthesisUtterance: FakeUtterance,
    document: { getElementById: (id) => els[id] },
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => { if (storageFails) throw new Error('quota'); storage[k] = v; },
    },
    google: {
      script: {
        run: {
          withSuccessHandler(okFn) {
            return {
              withFailureHandler(failFn) {
                return {
                  boardPoll: (...args) => pending.push({ args, ok: okFn, fail: failFn }),
                  // 보고를 보내는 순간 화면이 어떤 모습이었는지도 남긴다 (그린 뒤에 보고하는지 확인용)
                  boardReport: (...args) => reports.push({ args, ok: okFn, fail: failFn, screen: { callHidden: els.call.hidden, title: els['call-title'].textContent } }),
                };
              },
            };
          },
        },
      },
    },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, kind: 'timeout' }); return timers.length; },
    clearTimeout: () => {},
    setInterval: (fn, ms) => { timers.push({ fn, ms, kind: 'interval' }); return timers.length; },
    Date: FakeDate,
  };
  vm.createContext(sandbox);
  vm.runInContext(scripts[0], sandbox);
  vm.runInContext(PAGE_SCRIPT, sandbox);
  return { els, storage, pending, reports, timers, sandbox, clock, audio, speech };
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
  assert.equal(first.text, '별하율 학생, 과학실로 오세요.');
  assert.equal(first.lang, 'ko-KR');
  assert.equal(first.voice.name, 'ko-local', '네트워크 음성이 아니라 기기 음성');
  first.onend();
  const second = p.speech.spoken.at(-1);
  assert.notEqual(second, first);
  assert.equal(second.text, first.text);
  second.onend();
  assert.equal(p.speech.spoken.length, spokenBefore + 2, '두 번만 읽는다');
});

test('메시지는 기본 설정에서 읽지 않는다', () => {
  const p = openPage({ stored: saved(1, 2) });
  startSound(p);
  answer(p, [callOf(1, { message: '비밀스러운 준비물', place: '' })]);
  finishBeep(p);
  assert.equal(p.speech.spoken.at(-1).text, '별하율 학생.');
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
  assert.match(p.els['sound-note'].textContent, /한국어 음성이 없어 알림음만/);
  const spoken = p.speech.spoken.length;
  answer(p, [callOf(1)]);
  finishBeep(p);
  assert.equal(p.speech.spoken.length, spoken, '아무것도 읽지 않는다');
  wait(p, 21000);
  assert.equal(p.els.call.hidden, true, '음성이 없으니 자동 닫힘이 막히지 않는다');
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
