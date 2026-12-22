// 가짜 칠판 QR 연결과 가짜 공개 학교 목록(tools/fake-pairing.mjs)을 가짜 보드 서버에 붙여 시험한다 (docs/spec-board-pairing.md 5-2, 8-2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createFakeBoardServer, FAKE_TOKEN } from './fake-board-server.mjs';
import { createFakePairing, PAIR_BAD_SECRET_LIMIT, PAIR_START_LIMIT } from './fake-pairing.mjs';

const S = 'ab'.repeat(32); // 시험용 가짜 S
const H = createHash('sha256').update(Buffer.from(S, 'hex')).digest('hex'); // 원본 32바이트의 해시(5-2a)

async function withServer(fn) {
  const lines = [];
  const fake = createFakeBoardServer({ log: (l) => lines.push(l) });
  const port = await fake.listen(0);
  const base = `http://127.0.0.1:${port}`;
  const exec = async (body) => (await fetch(base + '/exec', { method: 'POST', body: JSON.stringify(body) })).json();
  const admin = async (path, body) => (await fetch(base + '/admin' + path, { method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body) })).json();
  try { await fn({ exec, admin, base, port, lines }); } finally { await fake.close(); }
}

test('QR 연결: 학급 목록 → 요청 → 대기 → 관리 경로 승인 → 토큰 수령, 그 토큰으로 boardPoll이 된다', () => withServer(async ({ exec, admin, port, lines }) => {
  const cls = await exec({ action: 'pairClasses' });
  assert.equal(cls.ok, true);
  assert.ok(cls.classes.length > 0);
  for (const c of cls.classes) assert.deepEqual(Object.keys(c).sort(), ['class', 'grade']); // 번호 쌍만(이름·인원 없음)
  const start = await exec({ action: 'pairStart', h: H, grade: 1, class: 3 });
  assert.equal(start.ok, true);
  assert.match(start.r, /^[A-Za-z0-9]{16}$/);
  assert.match(start.check, /^\d{4}$/);
  assert.equal(start.approveUrl, `http://127.0.0.1:${port}/exec?page=approve&r=${start.r}`);
  assert.equal((await exec({ action: 'pairClaim', r: start.r, s: createHash('sha256').update(S).digest('hex') })).error, 'bad_secret'); // 16진수 글자의 해시가 아니다
  assert.equal((await exec({ action: 'pairClaim', r: start.r, s: S.toUpperCase() })).state, 'waiting'); // 대문자도 받는다
  assert.equal(start.expiresInSec, 600);
  assert.deepEqual(await exec({ action: 'pairClaim', r: start.r, s: S }), { ok: true, state: 'waiting' });
  const pairs = await admin('/pairs');
  assert.deepEqual(pairs.pairs.map((p) => [p.r, p.check, p.grade, p.class, p.state]), [[start.r, start.check, 1, 3, 'waiting']]);
  assert.ok(!JSON.stringify(pairs).includes(H) && !JSON.stringify(pairs).includes(S));
  assert.equal((await admin('/approve', {})).ok, true);
  const got = await exec({ action: 'pairClaim', r: start.r, s: S });
  assert.deepEqual(got, { ok: true, state: 'approved', token: FAKE_TOKEN, grade: 1, class: 3 });
  assert.equal((await exec({ action: 'boardPoll', token: got.token, grade: 1, class: 1, cursor: 0 })).ok, true);
  assert.ok(lines.every((l) => !l.includes(FAKE_TOKEN) && !l.includes(S) && !l.includes(H)), '로그에 토큰·S·h가 없다');
}));

test('QR 연결: 거절, S 틀림 5번이면 삭제, 없는 요청', () => withServer(async ({ exec, admin }) => {
  const a = await exec({ action: 'pairStart', h: H, grade: 2, class: 1 });
  assert.deepEqual(await admin('/approve', { r: a.r, decision: 'reject' }), { ok: true, decision: 'reject', grade: 2, class: 1, check: a.check });
  assert.deepEqual(await exec({ action: 'pairClaim', r: a.r, s: S }), { ok: true, state: 'rejected' });
  assert.equal((await admin('/approve', { r: a.r })).error, 'not_found'); // 결정은 한 번
  const b = await exec({ action: 'pairStart', h: H, grade: 2, class: 1 });
  assert.equal((await exec({ action: 'pairClaim', r: 'short', s: S })).error, 'not_found'); // R 모양이 틀리면 not_found
  for (let i = 0; i < PAIR_BAD_SECRET_LIMIT; i++) assert.equal((await exec({ action: 'pairClaim', r: b.r, s: 'cd'.repeat(32) })).error, 'bad_secret');
  assert.equal((await exec({ action: 'pairClaim', r: b.r, s: S })).error, 'not_found');
  assert.equal((await exec({ action: 'pairClaim', r: 'nope', s: S })).error, 'not_found');
}));

test('QR 연결: 입력 검사와 모드(not_ready, 이전 서버, 학급 목록 비움·오류, 자동 승인)', () => withServer(async ({ exec, admin }) => {
  assert.equal((await exec({ action: 'pairStart', h: 'x', grade: 1, class: 1 })).error, 'bad_request');
  assert.equal((await exec({ action: 'pairStart', h: H, grade: 7, class: 1 })).error, 'bad_class');
  assert.equal((await exec({ action: 'pairStart', h: H, grade: 1, class: 0 })).error, 'bad_class');
  await admin('/pair-mode', { notReady: true });
  assert.equal((await exec({ action: 'pairStart', h: H, grade: 1, class: 1 })).error, 'not_ready');
  await admin('/pair-mode', { notReady: false, unsupported: true });
  assert.equal((await exec({ action: 'pairClasses' })).error, 'bad_request');
  await admin('/pair-mode', { unsupported: false, classes: 'empty' });
  assert.deepEqual(await exec({ action: 'pairClasses' }), { ok: true, classes: [] });
  await admin('/pair-mode', { classes: 'error' });
  assert.equal((await exec({ action: 'pairClasses' })).error, 'server_error');
  assert.equal((await admin('/pair-mode', { classes: 'x' })).ok, false);
  const nr = await exec({ action: 'pairStart', h: H, grade: 1, class: 1 });
  await admin('/pair-mode', { claimBusy: 1, claimNotReady: true });
  assert.equal((await exec({ action: 'pairClaim', r: nr.r, s: S })).error, 'busy');
  await admin('/approve', { r: nr.r });
  assert.equal((await exec({ action: 'pairClaim', r: nr.r, s: S })).error, 'not_ready');
  await admin('/pair-mode', { claimNotReady: false });
  await admin('/pair-mode', { autoApprove: true });
  const a = await exec({ action: 'pairStart', h: H, grade: 1, class: 2 });
  assert.equal((await exec({ action: 'pairClaim', r: a.r, s: S })).state, 'approved');
  await admin('/reset', {});
  assert.equal((await admin('/pairs')).mode.autoApprove, false);
}));

test('가짜 공개 학교 목록: 이름 포함 검색, 2자 미만 거부, 비움·오류 모드', () => withServer(async ({ base, admin, port }) => {
  const get = async (q) => { const r = await fetch(`${base}/directory?q=${encodeURIComponent(q)}`); return { status: r.status, body: await r.json() }; };
  const r = await get('샘플');
  assert.equal(r.body.ok, true);
  assert.deepEqual(r.body.schools.map((s) => [s.name, s.region]), [['샘플중학교', 'OO교육청'], ['샘플고등학교', 'OO교육청'], ['샘플중학교', 'XX교육청']]);
  assert.equal(r.body.schools[0].url, `http://127.0.0.1:${port}/exec`);
  assert.deepEqual(Object.keys(r.body.schools[0]).sort(), ['code', 'kind', 'name', 'region', 'url']);
  assert.equal((await get('샘')).body.ok, false);
  assert.equal((await get('fake')).body.schools.length, 4);
  assert.equal(r.body.more, false);
  assert.deepEqual(await (await fetch(`${base}/directory`)).json(), { ok: true, service: 'chilpari-directory' });
  await admin('/pair-mode', { directoryLimit: 2 });
  const cut = await get('샘플');
  assert.equal(cut.body.schools.length, 2);
  assert.equal(cut.body.more, true);
  await admin('/pair-mode', { directoryLimit: 20 }); // 가짜만: 코드 앞부분(adb가 한글을 못 친다)
  await admin('/pair-mode', { directory: 'empty' });
  assert.deepEqual((await get('샘플')).body, { ok: true, schools: [], more: false });
  await admin('/pair-mode', { directory: 'error' });
  assert.equal((await get('샘플')).status, 500);
}));

test('가짜 QR 연결: 10분에 30건 상한(busy)과 만료', () => {
  let now = 0;
  const p = createFakePairing({ token: FAKE_TOKEN, nowMs: () => now, classes: () => [] });
  for (let i = 0; i < PAIR_START_LIMIT; i++) assert.equal(p.handle('pairStart', { h: H, grade: 1, class: 1 }, 'h').ok, true);
  assert.equal(p.handle('pairStart', { h: H, grade: 1, class: 1 }, 'h').error, 'busy');
  now += 600001;
  const a = p.handle('pairStart', { h: H, grade: 1, class: 1 }, 'h');
  assert.equal(a.ok, true);
  now += 600000;
  assert.equal(p.handle('pairClaim', { r: a.r, s: S }, 'h').error, 'not_found');
});
