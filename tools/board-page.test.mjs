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

test('서버와의 통신은 boardPoll 하나뿐이다', () => {
  const names = new Set([...PAGE_SCRIPT.matchAll(/google\.script\.run[\s\S]*?\.(boardPoll|boardReport|sendCall|listClasses|listStudents|getCallStatuses)\(/g)].map((m) => m[1]));
  assert.deepEqual([...names], ['boardPoll']);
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
      listeners: {},
      addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); },
      fire(type) { (this.listeners[type] ?? []).forEach((fn) => fn({})); },
    };
  }
  els.grade.value = '1';
  return els;
}

function openPage({ stored = null, storageFails = false } = {}) {
  const els = makeDom();
  const storage = {};
  if (stored) storage['chilpari.board'] = stored;
  const pending = []; // { args, ok(result), fail() }
  const timers = [];
  const sandbox = {
    document: { getElementById: (id) => els[id] },
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => { if (storageFails) throw new Error('quota'); storage[k] = v; },
    },
    google: {
      script: {
        run: {
          withSuccessHandler(okFn) {
            return { withFailureHandler(failFn) { return { boardPoll: (...args) => pending.push({ args, ok: okFn, fail: failFn }) }; } };
          },
        },
      },
    },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, kind: 'timeout' }); return timers.length; },
    clearTimeout: () => {},
    setInterval: (fn, ms) => { timers.push({ fn, ms, kind: 'interval' }); return timers.length; },
    Date,
  };
  vm.createContext(sandbox);
  vm.runInContext(scripts[0], sandbox);
  vm.runInContext(PAGE_SCRIPT, sandbox);
  return { els, storage, pending, timers, sandbox };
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
  ['엉터리 코드', '엉터리', '1', '1', /연결 코드를 확인하세요/],
  ['코드 없음', '', '1', '1', /연결 코드를 확인하세요/],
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
