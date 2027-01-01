// 앱의 오프라인 시험 화면(android/app/src/main/assets/offline-exam.html) 시험 (docs/design-board-pages.md 7-5)
// 파일이 칠판 화면·core에서 다시 만든 것과 같은지, 바깥 자원이 없는지, 스냅숏을 끼우면 칠판과 같은 모양으로 그리는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { buildFromRepo, OUT_FILE, SNAPSHOT_MARK } from './build-offline-exam.mjs';
import { makeSnapshot } from '../core/exam-screen.js';

const FILE = readFileSync(OUT_FILE, 'utf8');

test('오프라인 시험 화면: 저장소의 파일이 지금 칠판 화면·core로 만든 것과 같다 (node tools/build-offline-exam.mjs)', () => {
  assert.equal(FILE, buildFromRepo());
});

test('오프라인 시험 화면: 바깥 자원·통신이 없고, CSP가 모두 막는다. 스냅숏 자리는 한 곳', () => {
  for (const bad of ['<script src', '<link', '<img', '<iframe', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'eval(', 'new Function', 'innerHTML', 'document.write', 'ChilpariBoardBridge']) {
    assert.ok(!FILE.includes(bad), bad);
  }
  assert.match(FILE, /Content-Security-Policy" content="default-src 'none'/);
  assert.equal(FILE.split(SNAPSHOT_MARK).length, 2);
});

// --- 아주 작은 DOM으로 페이지 글을 돌린다 ---
function fakeDom(html) {
  const byId = new Map();
  const attrs = {};
  const mk = (tag) => {
    const e = { tagName: tag, children: [], className: '', hidden: false, style: {}, _text: '',
      appendChild(c) { this.children.push(c); return c; },
      get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); },
      set textContent(v) { this._text = String(v); this.children = []; } };
    return e;
  };
  for (const m of html.matchAll(/<[a-z0-9]+ id="([a-z-]+)"([^>]*)>/g)) {
    const e = mk('x');
    e.hidden = /\shidden/.test(m[2]);
    byId.set(m[1], e);
  }
  const document = {
    getElementById: (id) => byId.get(id) || null,
    createElement: mk,
    documentElement: { setAttribute: (k, v) => { attrs[k] = v; } },
  };
  return { document, byId, attrs };
}

function runPage(snapshotText, nowIso) {
  const page = snapshotText === null ? FILE : FILE.replace(SNAPSHOT_MARK, JSON.stringify(snapshotText).replace(/</g, '\\u003c'));
  const body = page.slice(page.indexOf('<body>'));
  const dom = fakeDom(body);
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const RealDate = Date;
  const fixed = new RealDate(nowIso).getTime();
  class FakeDate extends RealDate { constructor(...a) { super(...(a.length ? a : [fixed])); } static now() { return fixed; } }
  const timers = [];
  const ctx = vm.createContext({ document: dom.document, window: { innerWidth: 1920, innerHeight: 1080, addEventListener() {} }, Date: FakeDate, setInterval: (f) => timers.push(f), Math, JSON, Object, Array, String, Number, Error });
  for (const s of scripts) vm.runInContext(s, ctx);
  return { ...dom, tick: () => timers.forEach((f) => f()) };
}

const it = (period, subject, start, end) => ({ period, subject, start, end });
const EXAM = { grade: 2, title: '2학기 기말고사', rangeText: '12월 31일(목)~1월 4일(월)', rules: ['예비마킹 금지'], footer: '끝나면 귀가',
  days: [{ ymd: '20261231', items: [it(1, '국어', '09:00', '09:50'), it(2, '과학', '10:10', '11:00')] }, { ymd: '20270104', items: [it(1, '사회', '09:00', '09:50')] }] };
const ATT = { grade: 2, class: 5, ymd: '20261231', enrolled: 28, missing: [13], absent: [{ number: 3, name: '별하늘', reason: '질병' }] };
const SAVED = new Date('2026-12-31T08:40:00').getTime();
const snap = (o = {}) => makeSnapshot({ grade: 2, klass: 5, todayYmd: '20261231', exam: EXAM, att: ATT, theme: { lay: 'b', mode: 'light' }, savedAt: SAVED, ...o });

test('오프라인 시험 화면: 오늘 스냅숏이면 시간표·시계·지킬 것·응시 현황과 오프라인 표시를 그린다', () => {
  const p = runPage(snap(), '2026-12-31T09:20:00');
  const t = (id) => p.byId.get(id).textContent;
  assert.equal(p.byId.get('standby').hidden, false);
  assert.equal(p.byId.get('none').hidden, true);
  assert.equal(t('exam-title'), '2학기 기말고사');
  assert.equal(t('exam-clock'), '09:20');
  assert.equal(t('exam-head-main'), '1교시 국어');
  assert.match(t('exam-tt'), /국어/);
  assert.match(t('exam-tt'), /과학/);
  assert.match(t('exam-rules'), /예비마킹 금지/);
  assert.equal(t('exam-footer'), '끝나면 귀가');
  assert.match(t('exam-class'), /2학년 5반/);
  assert.match(t('exam-class'), /20503/);
  assert.match(t('exam-class'), /별하늘/);
  assert.equal(p.byId.get('exam-off').hidden, false);
  assert.equal(t('exam-off'), '오프라인 · 08:40에 받은 내용');
  assert.deepEqual(p.attrs, { 'data-lay': 'b', 'data-mode': 'light' });
});

test('오프라인 시험 화면: 스냅숏이 없거나, 시험이 끝났거나, 깨졌으면 시험 화면 대신 안내만', () => {
  for (const [name, s, at] of [['없음', null, '2026-12-31T09:20:00'], ['시험 끝남', snap(), '2027-01-05T09:00:00'], ['깨짐', '{"v":1,', '2026-12-31T09:20:00']]) {
    const p = runPage(s, at);
    assert.equal(p.byId.get('standby').hidden, true, name);
    assert.equal(p.byId.get('none').hidden, false, name);
  }
});

test('오프라인 시험 화면: 어제 받은 스냅숏이면 시간표는 보이고 응시 현황(그날 것)은 비운다', () => {
  const p = runPage(snap(), '2027-01-04T08:30:00');
  assert.equal(p.byId.get('standby').hidden, false);
  assert.match(p.byId.get('exam-tt').textContent, /사회/);
  assert.match(p.byId.get('exam-class').textContent, /아직 넣지 않았습니다/);
  assert.ok(!p.byId.get('exam-class').textContent.includes('별하늘'));
});

test('오프라인 시험 화면: 이름에 <가 있어도 스냅숏 글자가 페이지를 깨지 않는다', () => {
  const s = snap({ att: { ...ATT, absent: [{ number: 3, name: '별</script>', reason: '<b>' }] } });
  const p = runPage(s, '2026-12-31T09:20:00');
  assert.equal(p.byId.get('standby').hidden, false);
  assert.match(p.byId.get('exam-class').textContent, /20503별/);
});

test('오프라인 시험 화면: 학교 전체 안내(common)가 먼저, 이 학년 것이 뒤에 보인다 (2027-01-01 결정)', () => {
  const p = runPage(snap({ exam: { ...EXAM, common: { rules: ['휴대폰은 아침에 제출'], footer: '시험 기간에는 급식이 없습니다' } } }), '2026-12-31T09:20:00');
  const rules = p.byId.get('exam-rules').textContent;
  assert.ok(rules.indexOf('학교 전체') < rules.indexOf('휴대폰은 아침에 제출'));
  assert.ok(rules.indexOf('휴대폰은 아침에 제출') < rules.indexOf('2학년'));
  assert.ok(rules.indexOf('2학년') < rules.indexOf('예비마킹 금지'));
  const foot = p.byId.get('exam-footer').textContent;
  assert.ok(foot.indexOf('급식이 없습니다') >= 0 && foot.indexOf('급식이 없습니다') < foot.indexOf('끝나면 귀가'));
});
