import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as d from './directory-link.js';

// 가짜 웹앱 주소(모양만 맞춤). 실제 배포 주소는 쓰지 않는다.
const URL_A = 'https://script.google.com/macros/s/' + 'X'.repeat(40) + '/exec';
const URL_WS = 'https://script.google.com/a/macros/example.org/s/' + 'Y'.repeat(40) + '/exec';
const UUID_A = '11111111-2222-4333-8444-555555555555';
const UUID_B = '66666666-7777-4888-9999-aaaaaaaaaaaa';

test('isWebAppUrl: 배포 주소(/exec)만 받는다', () => {
  const rows = [
    [URL_A, true],
    [URL_WS, true],
    [URL_A.replace('/exec', '/dev'), false],
    [URL_A + '?page=teacher', false],
    ['http://script.google.com/macros/s/' + 'X'.repeat(40) + '/exec', false],
    ['https://example.com/macros/s/' + 'X'.repeat(40) + '/exec', false],
    ['https://script.google.com/macros/s/short/exec', false],
    ['', false],
    [null, false],
  ];
  for (const [v, want] of rows) assert.equal(d.isWebAppUrl(v), want, String(v));
});

test('확인값·등록 비밀 만들기와 모양', () => {
  const n = d.makeNonce(UUID_A);
  assert.equal(n, '11111111222243338444555555555555');
  assert.ok(d.isNonce(n));
  const s = d.makeSecret(UUID_A, UUID_B);
  assert.equal(s.length, 64);
  assert.ok(d.isSecret(s));
  assert.throws(() => d.makeSecret(UUID_A, UUID_A));
  assert.throws(() => d.makeNonce('abc'));
});

test('listcheckUrl: 서버 주소와 확인값이 맞을 때만', () => {
  const n = d.makeNonce(UUID_A);
  assert.equal(d.listcheckUrl(URL_A, n), `${URL_A}?page=listcheck&n=${n}`);
  assert.equal(d.listcheckUrl(URL_A, 'zz'), null);
  assert.equal(d.listcheckUrl('https://example.com/', n), null);
});

test('listcheckReply / isListcheckOk 표', () => {
  const n = d.makeNonce(UUID_A);
  const other = d.makeNonce(UUID_B);
  const rows = [
    [n, n, 'chilpari-listcheck:' + n],
    [n, null, 'chilpari-listcheck:no'],
    [n, other, 'chilpari-listcheck:no'],
    ['', n, 'chilpari-listcheck:no'],
    [undefined, undefined, 'chilpari-listcheck:no'],
  ];
  for (const [param, stored, want] of rows) assert.equal(d.listcheckReply(param, stored), want);
  assert.ok(d.isListcheckOk('chilpari-listcheck:' + n + '\n', n));
  assert.ok(!d.isListcheckOk('chilpari-listcheck:no', n));
  assert.ok(!d.isListcheckOk('chilpari-listcheck:' + n, 'no'));
  assert.ok(!d.isListcheckOk('<html>chilpari-listcheck:' + n, n));
});

test('normalizeSearchQuery: 2~20자, 공백 정리', () => {
  const rows = [
    ['샘플', '샘플'],
    ['  샘플   중 ', '샘플 중'],
    ['샘', null],
    ['', null],
    ['가'.repeat(20), '가'.repeat(20)],
    ['가'.repeat(21), null],
    ['<샘플>', '샘플'],
    [123, null],
  ];
  for (const [q, want] of rows) assert.equal(d.normalizeSearchQuery(q), want, String(q));
});

test('directoryNotice: 등록 결과·오류 문구 표', () => {
  const label = '샘플중학교(OO교육청)';
  const rows = [
    ['register', { ok: true, state: 'public' }, '등록했습니다'],
    ['register', { ok: true, state: 'updated' }, '주소를 바꿨습니다'],
    ['register', { ok: true, state: 'pending' }, '아직 공개되지 않았습니다 (보류)'],
    ['register', { ok: true, state: '???' }, '알 수 없는 응답입니다'],
    ['register', { ok: false, error: 'check_failed' }, '등록하지 못했습니다'],
    ['register', { ok: false, error: 'url_taken' }, '등록하지 못했습니다'],
    ['register', { ok: false, error: 'busy' }, '잠시 뒤 다시 시도해 주세요'],
    ['register', null, '목록 서비스에 닿지 못했습니다'],
    ['register', { ok: false, error: 'toString' }, '알 수 없는 응답입니다'],
    ['unregister', { ok: true }, '목록에서 내렸습니다'],
    ['unregister', { ok: false, error: 'bad_secret' }, '해제하지 못했습니다'],
    ['unregister', { ok: false, error: 'not_found' }, '목록에 없습니다'],
    ['neisSearch', { ok: false, error: 'neis_error' }, '학교 정보를 가져오지 못했습니다'],
  ];
  for (const [kind, res, title] of rows) assert.equal(d.directoryNotice(kind, res, label).title, title, `${kind} ${JSON.stringify(res)}`);
  assert.match(d.directoryNotice('register', { ok: true, state: 'public' }, label).message, /샘플중학교\(OO교육청\)/);
  const pending = d.directoryNotice('register', { ok: true, state: 'pending' }, label).message;
  assert.match(pending, /^샘플중학교\(OO교육청\)는 이미 다른 서버 주소로/);
  assert.match(pending, /예전 서버로 연결됩니다\(이 서버가 아님\)/, '지금 칠판이 어디로 가는지');
  assert.match(pending, /학교 등록 해제 → 이 시트에서 칠팔이 > 학교 등록을 다시/, '스스로 푸는 길');
  assert.match(pending, /운영자/, '예전 시트가 없을 때');
  assert.match(d.directoryNotice('register', { ok: true, state: 'pending' }).message, /^이 학교는/);
  assert.match(d.directoryNotice('unregister', { ok: true }).message, /보류돼 있었다면 그 시트에서 칠팔이 > 학교 등록을 다시/);
  assert.match(d.PENDING_DETAIL, /보류/);
  assert.match(d.PENDING_OPEN_NOTICE.message, /처음 설정/);
});

test('registerConfirmText: 설계 문구(3-3)', () => {
  assert.equal(
    d.registerConfirmText({ name: '샘플중학교', region: 'OO교육청' }),
    '샘플중학교(OO교육청)를 공개 학교 목록에 올릴까요? 학교 이름과 이 서버 주소만 올라갑니다. 학생 정보와 연결 코드는 올라가지 않습니다.'
  );
  assert.equal(d.schoolLabel(null), '이 학교');
});

test('readCandidates: 모양이 맞는 후보만, 최대 10곳', () => {
  const ok = { code: '1234567', name: '샘플중학교', region: 'OO교육청', kind: '중학교', address: '가상시' };
  assert.deepEqual(d.readCandidates({ ok: true, schools: [ok, { code: '12', name: 'x' }, { code: '7654321', name: '' }] }), [ok]);
  assert.equal(d.readCandidates({ ok: true, schools: Array(15).fill(ok) }).length, 10);
  assert.deepEqual(d.readCandidates({ ok: false }), []);
  assert.deepEqual(d.readCandidates(null), []);
});
