import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLog, windows, stats, toMarkdown, GAP_MS } from './parse-log.mjs';

const hb = (t, frame, seq) => `12-14 10:00:00.000  100  200 I SpikeHB : t=${t} frame=${frame} seq=${seq} js=1 raf=60`;
const mk = (t, name) => `12-14 10:00:00.000  100  200 I SpikeMark: t=${t} name=${name}`;

test('박동·표지·그려짐 콜백 줄을 읽는다', () => {
  const p = parseLog([hb(1000, 'top', 1), mk(900, 'begin:a'), 'noise', 'x I SpikeVS : tag=grow id=3 latency=45 t=2000'].join('\n'));
  assert.equal(p.beats.length, 1);
  assert.deepEqual(p.beats[0], { t: 1000, frame: 'top', seq: 1, raf: 60 });
  assert.equal(p.marks[0].name, 'begin:a');
  assert.equal(p.vs[0].latency, 45);
});

test('begin/end 표지 쌍만 구간이 된다', () => {
  const w = windows([
    { t: 0, name: 'begin:a' },
    { t: 5000, name: 'end:a' },
    { t: 6000, name: 'begin:b' },
    { t: 7000, name: 'something' },
  ]);
  assert.deepEqual(w, [{ name: 'a', start: 0, end: 5000 }]);
});

test('규칙적인 박동은 중앙값 1000, 끊긴 구간 0', () => {
  const beats = [];
  for (let t = 1000; t <= 10000; t += 1000) beats.push({ t, frame: 'top' });
  const s = stats(beats, 'top', 0, 10000);
  assert.equal(s.count, 10);
  assert.equal(s.median, 1000);
  assert.equal(s.max, 1000);
  assert.equal(s.gaps, 0);
});

test('중간에 끊기면 끊긴 구간으로 센다', () => {
  const ts = [1000, 2000, 3000, 9000, 10000];
  const s = stats(ts.map((t) => ({ t, frame: 'top' })), 'top', 0, 10000);
  assert.equal(s.max, 6000);
  assert.equal(s.gaps, 1);
  assert.equal(s.gapMs, 6000);
  assert.ok(6000 > GAP_MS);
});

test('박동이 하나도 없으면 구간 전체가 끊긴 구간', () => {
  const s = stats([], 'top', 0, 300000);
  assert.equal(s.count, 0);
  assert.equal(s.median, null);
  assert.equal(s.gapMs, 300000);
});

test('끝에서 멈춘 것도 잡는다(마지막 박동~구간 끝)', () => {
  const s = stats([{ t: 1000, frame: 'top' }, { t: 2000, frame: 'top' }], 'top', 0, 20000);
  assert.equal(s.max, 18000);
  assert.equal(s.gaps, 1);
});

test('표에 조건과 프레임이 나온다', () => {
  const text = [mk(0, 'begin:c1'), hb(1000, 'top', 1), hb(1000, 'sandbox', 1), mk(2000, 'end:c1')].join('\n');
  const md = toMarkdown(parseLog(text));
  assert.match(md, /\| c1 \| sandbox \|/);
  assert.match(md, /\| c1 \| top \|/);
});
