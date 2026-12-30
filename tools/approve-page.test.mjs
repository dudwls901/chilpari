// 칠판 연결 승인 화면(server/ApprovePage.html, ?page=approve)을 가짜 화면 요소와 가짜 google.script.run으로 시험한다.
// 실제 폰(아이폰 사파리·안드로이드 크롬)에서 열쇠 기억·화면 모양은 사람이 확인한다 (needs-device-test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';

const PAGE = readFileSync(new URL('../server/ApprovePage.html', import.meta.url), 'utf8');
const TK = TEST_TEACHER_KEY;
const R = 'Ab3dEf7hIj9kLm1n';
const KEY_STORE = 'chilpari.teacherKey';
const TEACHER_STORE = 'chilpari.teacher';
const T0 = Date.parse('2026-12-21T00:12:30.000Z');
const INFO = { ok: true, schoolName: '샘플중학교', grade: 1, class: 3, check: '0427', expiresInSec: 541 };

const scriptsFor = new Map();
function scripts(r) {
  if (!scriptsFor.has(r)) {
    const html = setup().run('(e) => doGet(e)')({ parameter: r === null ? { page: 'approve' } : { page: 'approve', r } }).content;
    scriptsFor.set(r, [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]));
  }
  return scriptsFor.get(r);
}

test('정적 검사: 외부 주소·네트워크 API·위험한 DOM API 없음, 서버 함수는 pairInfo·pairDecide뿐', () => {
  assert.ok(!/https?:\/\//i.test(PAGE));
  for (const bad of ['<script src', '<link', '<img', '<iframe', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'eval(', 'new Function', 'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'console.', 'location.', 'history.']) {
    assert.ok(!PAGE.includes(bad), bad);
  }
  const page = scripts(R).at(-1);
  const called = new Set([...page.matchAll(/\.(\w+)\((?:key|teacherKey)/g)].map((m) => m[1]));
  assert.deepEqual([...called].sort(), ['pairDecide', 'pairInfo']);
  for (const other of ['sendCall', 'listClasses', 'listStudents', 'boardPoll', 'pairStart', 'pairClaim', 'saveNotices', 'google.script.host']) assert.ok(!page.includes(other), other);
  for (const s of scripts(R)) assert.doesNotThrow(() => new vm.Script(s));
});

class FakeEl {
  constructor(tag, attrs = '') {
    this.tag = tag;
    this.hidden = /(^|\s)hidden(\s|$)/.test(attrs);
    this.disabled = false;
    this.className = (attrs.match(/class="([^"]*)"/) || [])[1] ?? '';
    this.textContent = '';
    this.attrs = {};
    this.listeners = {};
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  fire(type) { (this.listeners[type] ?? []).forEach((fn) => fn({})); }
}

function open({ r = R, storage = {}, storageFails = false } = {}) {
  const els = {};
  for (const m of PAGE.matchAll(/<(\w+)([^>]*?)\sid="([^"]+)"([^>]*)>/g)) els[m[3]] = new FakeEl(m[1], `${m[2]} ${m[4]}`);
  const store = { ...storage };
  const clock = { now: T0 };
  const timers = [];
  const calls = [];
  class FakeDate extends Date {
    constructor(...a) { if (a.length === 0) super(clock.now); else super(...a); }
    static now() { return clock.now; }
  }
  const sandbox = {
    Date: FakeDate,
    setTimeout: (fn, ms) => { timers.push({ fn, due: clock.now + ms }); return timers.length; },
    clearTimeout: () => { timers.length = 0; },
    document: { getElementById: (id) => els[id] },
    localStorage: {
      getItem: (k) => { if (storageFails) throw new Error('blocked'); return k in store ? store[k] : null; },
      setItem: (k, v) => { if (storageFails) throw new Error('blocked'); store[k] = v; },
      removeItem: (k) => { if (storageFails) throw new Error('blocked'); delete store[k]; },
    },
    google: {
      script: {
        run: {
          withSuccessHandler(ok) {
            return {
              withFailureHandler(fail) {
                const rec = (name) => (...args) => calls.push({ name, args, ok, fail });
                return { pairInfo: rec('pairInfo'), pairDecide: rec('pairDecide') };
              },
            };
          },
        },
      },
    },
  };
  vm.createContext(sandbox);
  const [core, page] = [scripts(r)[0], scripts(r).at(-1)];
  vm.runInContext(core, sandbox);
  vm.runInContext(page, sandbox);
  const visible = () => ['loading-box', 'ask-box', 'result-box', 'notice-box'].filter((id) => !els[id].hidden);
  const tick = () => { const t = timers.shift(); clock.now = Math.max(clock.now, t.due); t.fn(); };
  return { els, store, calls, visible, clock, tick, timers };
}

const withKey = (extra = {}) => ({ [KEY_STORE]: TK, ...extra });

test('요청번호가 없거나 모양이 틀리면 끝난 요청 안내만, 서버를 부르지 않는다', () => {
  for (const r of [null, 'short']) {
    const p = open({ r, storage: withKey() });
    assert.deepEqual(p.visible(), ['notice-box']);
    assert.match(p.els['notice-text'].textContent, /이 연결 요청은 끝났습니다/);
    assert.equal(p.calls.length, 0);
  }
});

test('열쇠 없음(카메라가 다른 브라우저로 열었을 때, 2026-12-24): 서버를 부르지 않고 "교사용 웹에서 승인하세요" 안내만, 아무것도 저장하지 않는다', () => {
  const p = open({ storage: { [KEY_STORE]: 'not-a-key' } });
  assert.equal(p.calls.length, 0);
  assert.deepEqual(p.visible(), ['notice-box']);
  assert.equal(p.els['notice-title'].textContent, '교사용 웹에서 승인하세요');
  assert.match(p.els['notice-text'].textContent, /교사용 링크.*맨 위에 이 칠판의 연결 요청/);
  assert.match(p.els['notice-sub'].textContent, /칠판 QR 찍기/);
  assert.deepEqual(Object.keys(p.store), [KEY_STORE]);
  assert.equal(p.els['retry-btn'].hidden, true);
});

test('저장소를 못 써도 열쇠 없음 안내는 보인다', () => {
  const p = open({ storageFails: true });
  assert.deepEqual(p.visible(), ['notice-box']);
  assert.match(p.els['notice-text'].textContent, /교사용 링크/);
});

test('열쇠 있음: pairInfo(열쇠, R) → 학교·학년·반 제목, 큰 확인 숫자, 대조 안내, 남은 시간', () => {
  const p = open({ storage: withKey() });
  assert.deepEqual(p.visible(), ['loading-box']);
  assert.equal(p.calls.length, 1);
  assert.deepEqual(p.calls[0].args, [TK, R]);
  p.calls[0].ok(INFO);
  assert.deepEqual(p.visible(), ['ask-box']);
  assert.equal(p.els.title.textContent, '샘플중학교 1학년 3반 칠판 연결 요청');
  assert.equal(p.els.check.textContent, '0 4 2 7');
  assert.equal(p.els['check-hint'].textContent, '칠판 화면의 숫자와 같은지 확인하세요');
  assert.equal(p.els.remain.textContent, '10분 안에 승인하세요');
  assert.match(p.els.warn.textContent, /메시지로 받은 링크는 승인하지 마세요/);
});

test('남은 시간이 다 되면 끝난 요청 안내로 바뀐다', () => {
  const p = open({ storage: withKey() });
  p.calls[0].ok({ ...INFO, expiresInSec: 20 });
  assert.equal(p.els.remain.textContent, '1분 안에 승인하세요');
  p.tick();
  assert.deepEqual(p.visible(), ['ask-box']);
  p.tick();
  assert.deepEqual(p.visible(), ['notice-box']);
  assert.match(p.els['notice-text'].textContent, /끝났습니다/);
});

test('승인(열쇠가 있는 브라우저의 지름길): pairDecide(열쇠, R, approve, 기억된 교사 이름), 두 번 눌러도 한 번', () => {
  const p = open({ storage: withKey({ [TEACHER_STORE]: JSON.stringify({ v: 1, name: '가명교사' }) }) });
  p.calls[0].ok(INFO);
  p.els['approve-btn'].fire('click');
  p.els['approve-btn'].fire('click');
  p.els['reject-btn'].fire('click');
  const decides = p.calls.filter((c) => c.name === 'pairDecide');
  assert.equal(decides.length, 1);
  assert.deepEqual(decides[0].args, [TK, R, 'approve', '가명교사']);
  assert.equal(p.els['approve-btn'].disabled, true);
  decides[0].ok({ ok: true, decision: 'approve', grade: 1, class: 3 });
  assert.deepEqual(p.visible(), ['result-box']);
  assert.equal(p.els['result-text'].textContent, "1학년 3반 칠판 연결을 승인했습니다. 칠판에 '연결됨'이 뜨는지 확인하세요.");
  assert.equal(p.els['result-box'].className, 'ok');
});

test('거절: 이름이 없으면 빈 글자, 거절 안내', () => {
  const p = open({ storage: withKey() });
  p.calls[0].ok(INFO);
  p.els['reject-btn'].fire('click');
  const d = p.calls.at(-1);
  assert.deepEqual(d.args, [TK, R, 'reject', '']);
  d.ok({ ok: true, decision: 'reject', grade: 1, class: 3 });
  assert.equal(p.els['result-text'].textContent, "거절했습니다. 칠판에는 '연결이 거절됐습니다'가 뜹니다.");
  assert.equal(p.els['result-box'].className, 'no');
});

test('열쇠 틀림(pairInfo·pairDecide 모두): 기억한 열쇠를 지우고 새 링크 안내, 교사 이름은 그대로', () => {
  const name = JSON.stringify({ v: 1, name: '가명교사' });
  const a = open({ storage: withKey({ [TEACHER_STORE]: name }) });
  a.calls[0].ok({ ok: false, error: 'bad_key' });
  assert.equal(a.store[KEY_STORE], undefined);
  assert.equal(a.store[TEACHER_STORE], name);
  assert.match(a.els['notice-text'].textContent, /교사용 링크가 바뀌었습니다/);

  const b = open({ storage: withKey() });
  b.calls[0].ok(INFO);
  b.els['approve-btn'].fire('click');
  b.calls.at(-1).ok({ ok: false, error: 'bad_key' });
  assert.equal(b.store[KEY_STORE], undefined);
  assert.deepEqual(b.visible(), ['notice-box']);
});

test('not_found(만료·이미 처리됨)는 끝난 요청 안내', () => {
  const a = open({ storage: withKey() });
  a.calls[0].ok({ ok: false, error: 'not_found' });
  assert.match(a.els['notice-text'].textContent, /이 연결 요청은 끝났습니다/);
  const b = open({ storage: withKey() });
  b.calls[0].ok(INFO);
  b.els['approve-btn'].fire('click');
  b.calls.at(-1).ok({ ok: false, error: 'not_found' });
  assert.match(b.els['notice-text'].textContent, /끝났습니다/);
});

test('서버에 닿지 못하면: 정보는 [다시 시도], 결정은 단추를 다시 살리고 오류 한 줄', () => {
  const a = open({ storage: withKey() });
  a.calls[0].fail(new Error('network'));
  assert.deepEqual(a.visible(), ['notice-box']);
  assert.equal(a.els['retry-btn'].hidden, false);
  a.els['retry-btn'].fire('click');
  assert.equal(a.calls.length, 2);
  assert.equal(a.calls[1].name, 'pairInfo');
  a.calls[1].ok(INFO);
  a.els['approve-btn'].fire('click');
  a.calls.at(-1).fail(new Error('network'));
  assert.deepEqual(a.visible(), ['ask-box']);
  assert.equal(a.els['approve-btn'].disabled, false);
  assert.equal(a.els.msg.className, 'bad');
  a.els['approve-btn'].fire('click');
  a.calls.at(-1).ok({ ok: false, error: 'busy' });
  assert.equal(a.els['approve-btn'].disabled, false, 'busy도 다시 누를 수 있다');
});

test('학교 이름이 비어 있으면 학년·반만으로 제목', () => {
  const p = open({ storage: withKey() });
  p.calls[0].ok({ ...INFO, schoolName: '' });
  assert.equal(p.els.title.textContent, '1학년 3반 칠판 연결 요청');
});

test('옮김(데이터 이전 ②): moved면 새 주소의 교사용 웹에서 승인하라는 안내만, 열쇠는 그대로', () => {
  for (const step of ['pairInfo', 'pairDecide']) {
    const p = open({ storage: withKey() });
    if (step === 'pairDecide') {
      p.calls.at(-1).ok({ ok: true, schoolName: '샘플중학교', grade: 1, class: 2, check: '1234', expiresInSec: 300 });
      p.els['approve-btn'].fire('click');
    }
    p.calls.at(-1).ok({ ok: false, error: 'moved', movedTo: 'https://script.google.com/macros/s/' + 'N'.repeat(40) + '/exec' });
    assert.deepEqual(p.visible(), ['notice-box'], step);
    assert.match(p.els['notice-text'].textContent, /새 주소로 옮겨졌습니다/);
    assert.equal(p.els['retry-btn'].hidden, true);
    assert.equal(p.store[KEY_STORE], TK);
  }
});
