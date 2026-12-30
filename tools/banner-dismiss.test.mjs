// 앱이 보드 화면 바깥 페이지에서 돌리는 구글 안내 줄 닫기 스크립트(android BannerDismiss.kt, docs/spec-poc2.md 3-2a)를
// 가짜 DOM 여러 모양에서 돌려 본다. 스크립트 글은 tools/fixtures/banner-dismiss.js이고 JVM 시험이 Kotlin 쪽과 같은지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SCRIPT = readFileSync(new URL('./fixtures/banner-dismiss.js', import.meta.url), 'utf8').trim();

function el({ classes = [], click = true } = {}) {
  const e = {
    clicks: 0,
    events: [],
    classList: {
      set: new Set(classes),
      contains(c) { return this.set.has(c); },
      add(c) { this.set.add(c); },
    },
    dispatchEvent(ev) { this.events.push(ev.type); return true; },
  };
  if (click) e.click = () => { e.clicks += 1; };
  return e;
}

// 선택자 글 → 요소. 목록에 없는 선택자는 null(구조가 바뀐 경우).
function doc({ byId = {}, bySelector = {}, throws = false } = {}) {
  return {
    getElementById(id) { if (throws) throw new Error('x'); return byId[id] || null; },
    querySelector(s) { if (throws) throw new Error('x'); return bySelector[s] || null; },
  };
}

function run(document) {
  const ctx = { MouseEvent: class { constructor(type) { this.type = type; } } };
  if (document) ctx.document = document;
  return vm.runInNewContext(SCRIPT, ctx);
}

test('2026-12-30에 본 구조: 첫 선택자로 닫기 단추를 누른다(누르면 구글 스크립트가 접는다)', () => {
  const close = el();
  const bar = el({ classes: ['warning-bar', 'warning-banner-bar'] });
  close.click = () => { close.clicks += 1; bar.classList.add('warning-banner-bar-hidden'); };
  const d = doc({ byId: { warning: bar }, bySelector: { '#warning .warning-banner-close-icon': close } });
  assert.equal(run(d), 'clicked:0');
  assert.equal(close.clicks, 1);
  assert.equal(run(d), 'hidden', '이미 접혔으면 다시 누르지 않는다');
  assert.equal(close.clicks, 1);
});

test('구조가 조금 바뀌어도 다음 선택자로 찾는다', () => {
  const close = el();
  assert.equal(run(doc({ bySelector: { '.warning-banner-bar [role="button"]': close } })), 'clicked:3');
  assert.equal(close.clicks, 1);
  const c2 = el();
  assert.equal(run(doc({ byId: { warning: el() }, bySelector: { '#warning [role="button"][aria-label]': c2 } })), 'clicked:2');
});

test('click 함수가 없으면 클릭 사건을 보낸다', () => {
  const close = el({ click: false });
  assert.equal(run(doc({ bySelector: { '#warning .warning-banner-close-icon': close } })), 'clicked:0');
  assert.deepEqual(close.events, ['click']);
});

test('아직 채워지지 않았거나 없으면 missing, 오류가 나도 밖으로 던지지 않는다', () => {
  assert.equal(run(doc({ byId: { warning: el({ classes: ['warning-bar'] }) } })), 'missing');
  assert.equal(run(doc()), 'missing');
  assert.equal(run(doc({ throws: true })), 'error');
  assert.equal(run(null), 'error', 'document가 없어도 예외 없이 error');
});

test('스크립트는 누르기만 한다(스타일·요소를 바꾸지 않는다)', () => {
  for (const bad of ['.style', 'remove(', 'innerHTML', 'display', 'visibility', 'setAttribute', 'classList.add']) {
    assert.ok(!SCRIPT.includes(bad), bad);
  }
});
