// 공개 학교 목록 서비스의 순수 로직 표 시험. 학교 이름은 모두 가상(샘플중학교 등), 주소는 모양만 맞춘 가짜 값이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as d from './directory.js';

const url = (c) => 'https://script.google.com/macros/s/' + c.repeat(40) + '/exec';
const U1 = url('A');
const U2 = url('B');
const U3 = url('C');
const H = (c) => c.repeat(64); // 해시 모양 가짜 값
const NOW = '2026-12-22T09:00:00+09:00';
const OLD = '2026-12-01T09:00:00+09:00';
const SCHOOL = { name: '샘플중학교', region: 'OO교육청', kind: '중학교' };
const entry = (code, u, state, secretHash = H('1'), name = '샘플중학교') => ({ code, name, region: 'OO교육청', kind: '중학교', url: u, state, registeredAt: OLD, checkedAt: OLD, secretHash });
const ctx = { school: SCHOOL, now: NOW, newSecretHash: H('9') };

test('rowToEntry / entryToRow: 시트 한 줄을 오가고, 모양이 틀린 줄은 null', () => {
  const e = entry('0123456', U1, 'public');
  const row = d.entryToRow(e);
  assert.equal(row.length, d.COLUMNS.length);
  assert.equal(row[0], "'0123456", '코드 앞자리 0이 숫자로 바뀌지 않게 작은따옴표');
  assert.equal(row[5], '공개');
  // 시트는 작은따옴표를 빼고 돌려준다
  const back = d.rowToEntry(row.map((v) => (typeof v === 'string' && v.startsWith("'") ? v.slice(1) : v)));
  assert.deepEqual(back, e);
  assert.equal(d.rowToEntry(['12', '샘플중학교', '', '', U1, '공개']), null);
  assert.equal(d.rowToEntry(['1234567', '샘플중학교', '', '', U1, '대기']), null);
  assert.equal(d.rowToEntry('x'), null);
});

test('validateRegister 표', () => {
  const ok = { code: '1234567', url: U1, nonce: 'a'.repeat(32) };
  const rows = [
    [ok, 'ok'],
    [{ ...ok, secret: 'b'.repeat(64) }, 'ok'],
    [{ ...ok, secret: null }, 'ok'],
    [{ ...ok, secret: 'short' }, 'bad_request'],
    [{ ...ok, code: '123' }, 'bad_request'],
    [{ ...ok, nonce: 'x' }, 'bad_request'],
    [{ ...ok, url: 'https://example.com/exec' }, 'bad_url'],
    [{ ...ok, url: U1.replace('/exec', '/dev') }, 'bad_url'],
    [null, 'bad_request'],
    [[], 'bad_request'],
  ];
  for (const [body, want] of rows) {
    const r = d.validateRegister(body);
    assert.equal(r.ok ? 'ok' : r.error, want, JSON.stringify(body));
  }
  assert.equal(d.validateRegister({ ...ok, secret: 'b'.repeat(64) }).req.secret, 'b'.repeat(64));
  assert.equal(d.validateRegister(ok).req.secret, null);
});

test('validateUnregister · validateNeisSearch', () => {
  assert.ok(d.validateUnregister({ code: '1234567', secret: 'b'.repeat(64) }).ok);
  assert.equal(d.validateUnregister({ code: '1234567' }).error, 'bad_request');
  assert.equal(d.validateNeisSearch({ q: ' 샘플 ' }).q, '샘플');
  assert.equal(d.validateNeisSearch({ q: '샘' }).error, 'bad_request');
  assert.equal(d.validateNeisSearch(null).error, 'bad_request');
});

// 등록 규칙 표 (8-3)
const CASES = [
  {
    name: '처음 등록 → 공개, 새 줄, 비밀 발급',
    entries: [],
    req: { code: '1234567', url: U1, secretHash: null },
    want: { state: 'public', index: null, issueSecret: true, entryState: 'public', url: U1, hash: H('9') },
  },
  {
    name: '같은 코드에 다른 주소 공개 + 비밀 맞음 → 주소 바꿈(updated)',
    entries: [entry('1234567', U1, 'public', H('1'))],
    req: { code: '1234567', url: U2, secretHash: H('1') },
    want: { state: 'updated', index: 0, issueSecret: false, entryState: 'public', url: U2, hash: H('1') },
  },
  {
    name: '같은 주소 + 비밀 맞음 → 공개 그대로(확인 시각만)',
    entries: [entry('1234567', U1, 'public', H('1'))],
    req: { code: '1234567', url: U1, secretHash: H('1') },
    want: { state: 'public', index: 0, issueSecret: false, entryState: 'public', url: U1, hash: H('1') },
  },
  {
    name: '같은 주소 + 비밀 없음(잃어버림) → 같은 배포의 주인이므로 비밀 다시 발급',
    entries: [entry('1234567', U1, 'public', H('1'))],
    req: { code: '1234567', url: U1, secretHash: null },
    want: { state: 'public', index: 0, issueSecret: true, entryState: 'public', url: U1, hash: H('9') },
  },
  {
    name: '같은 코드에 다른 주소 공개 + 비밀 없음 → 보류 새 줄 (중복 학교)',
    entries: [entry('1234567', U1, 'public', H('1'))],
    req: { code: '1234567', url: U2, secretHash: null },
    want: { state: 'pending', index: null, issueSecret: true, entryState: 'pending', url: U2, hash: H('9') },
  },
  {
    name: '같은 코드에 다른 주소 공개 + 비밀 틀림 → 보류',
    entries: [entry('1234567', U1, 'public', H('1'))],
    req: { code: '1234567', url: U2, secretHash: H('2') },
    want: { state: 'pending', index: null, issueSecret: true, entryState: 'pending', url: U2, hash: H('9') },
  },
  {
    name: '같은 주소의 보류가 이미 있음 → 그 줄을 다시 씀',
    entries: [entry('1234567', U1, 'public', H('1')), entry('1234567', U2, 'pending', H('3'))],
    req: { code: '1234567', url: U2, secretHash: null },
    want: { state: 'pending', index: 1, issueSecret: true, entryState: 'pending', url: U2, hash: H('9') },
  },
  {
    name: '해제된 줄만 있음 → 그 줄을 공개로 다시 씀',
    entries: [entry('1234567', U1, 'removed', H('1'))],
    req: { code: '1234567', url: U2, secretHash: null },
    want: { state: 'public', index: 0, issueSecret: true, entryState: 'public', url: U2, hash: H('9') },
  },
  {
    name: '공개 없이 같은 주소 보류만 있음 → 그 줄을 공개로',
    entries: [entry('1234567', U2, 'pending', H('3'))],
    req: { code: '1234567', url: U2, secretHash: null },
    want: { state: 'public', index: 0, issueSecret: true, entryState: 'public', url: U2, hash: H('9') },
  },
  {
    name: '다른 학교 코드에 같은 주소가 공개 → url_taken',
    entries: [entry('7654321', U1, 'public')],
    req: { code: '1234567', url: U1, secretHash: null },
    want: { error: 'url_taken' },
  },
  {
    name: '다른 학교 코드의 해제된 줄에 같은 주소 → 괜찮음',
    entries: [entry('7654321', U1, 'removed')],
    req: { code: '1234567', url: U1, secretHash: null },
    want: { state: 'public', index: null, issueSecret: true, entryState: 'public', url: U1, hash: H('9') },
  },
  {
    name: '보류가 상한(3)만큼 쌓임 → busy',
    entries: [entry('1234567', U1, 'public'), entry('1234567', url('D'), 'pending'), entry('1234567', url('E'), 'pending'), entry('1234567', url('F'), 'pending')],
    req: { code: '1234567', url: U3, secretHash: null },
    want: { error: 'busy' },
  },
  {
    name: '모양이 틀린 줄(null)은 건너뛴다',
    entries: [null, entry('1234567', U1, 'public', H('1'))],
    req: { code: '1234567', url: U1, secretHash: H('1') },
    want: { state: 'public', index: 1, issueSecret: false, entryState: 'public', url: U1, hash: H('1') },
  },
];

for (const c of CASES) {
  test(`planRegister: ${c.name}`, () => {
    const r = d.planRegister(c.entries, c.req, ctx);
    if (c.want.error) {
      assert.deepEqual(r, { ok: false, error: c.want.error });
      return;
    }
    assert.equal(r.ok, true);
    assert.equal(r.state, c.want.state);
    assert.equal(r.index, c.want.index);
    assert.equal(r.issueSecret, c.want.issueSecret);
    assert.equal(r.entry.state, c.want.entryState);
    assert.equal(r.entry.url, c.want.url);
    assert.equal(r.entry.secretHash, c.want.hash);
    assert.equal(r.entry.code, c.req.code);
    assert.equal(r.entry.checkedAt, NOW);
    assert.equal(r.entry.name, '샘플중학교', '이름은 NEIS 공식 정보로');
  });
}

test('planRegister: 이름·교육청은 학교가 보낸 값이 아니라 ctx.school(NEIS)로 쓴다', () => {
  const r = d.planRegister([entry('1234567', U1, 'public', H('1'), '옛이름')], { code: '1234567', url: U1, secretHash: H('1') }, ctx);
  assert.equal(r.entry.name, '샘플중학교');
  assert.equal(r.entry.registeredAt, OLD, '처음 등록 시각은 그대로');
});

test('planUnregister 표', () => {
  const entries = [entry('1234567', U1, 'public', H('1')), entry('1234567', U2, 'pending', H('2')), entry('7654321', U3, 'removed', H('3'))];
  assert.deepEqual(d.planUnregister(entries, '1234567', H('1'), NOW), { ok: true, index: 0, entry: { ...entries[0], state: 'removed', checkedAt: NOW } });
  assert.equal(d.planUnregister(entries, '1234567', H('2'), NOW).index, 1, '보류 줄도 내릴 수 있다');
  assert.deepEqual(d.planUnregister(entries, '1234567', H('4'), NOW), { ok: false, error: 'bad_secret' });
  assert.deepEqual(d.planUnregister(entries, '1234567', null, NOW), { ok: false, error: 'bad_secret' });
  assert.deepEqual(d.planUnregister(entries, '7654321', H('3'), NOW), { ok: false, error: 'not_found' }, '해제된 줄은 없는 것');
  assert.deepEqual(d.planUnregister(entries, '1111111', H('1'), NOW), { ok: false, error: 'not_found' });
});

test('planApprove: 보류를 공개로, 같은 코드의 옛 공개는 해제로', () => {
  const entries = [entry('1234567', U1, 'public'), entry('1234567', U2, 'pending'), entry('7654321', U3, 'public')];
  const r = d.planApprove(entries, 1, NOW);
  assert.equal(r.ok, true);
  assert.deepEqual(r.changes.map((c) => [c.index, c.entry.state]), [[1, 'public'], [0, 'removed']]);
  assert.equal(d.planApprove(entries, 0, NOW).error, 'not_pending');
  assert.equal(d.planApprove(entries, 9, NOW).error, 'not_found');
  const taken = [entry('7654321', U2, 'public'), entry('1234567', U2, 'pending')];
  assert.equal(d.planApprove(taken, 1, NOW).error, 'url_taken');
});

test('pendingList: 보류 줄과 같은 코드의 공개 주소', () => {
  const entries = [entry('1234567', U1, 'public'), entry('1234567', U2, 'pending')];
  assert.deepEqual(d.pendingList(entries), [{ row: 3, code: '1234567', name: '샘플중학교', region: 'OO교육청', url: U2, other: U1 }]);
});

test('빈도 제한: 같은 코드 하루 5번, 전체 하루 200번, NEIS 하루 500번', () => {
  const keys = d.rateKeys('write', '1234567', '20261222');
  assert.deepEqual(keys, [{ key: 'RATE_W_20261222_1234567', limit: 5 }, { key: 'RATE_W_20261222', limit: 200 }]);
  const rows = [
    [{}, true],
    [{ RATE_W_20261222_1234567: '4', RATE_W_20261222: '10' }, true],
    [{ RATE_W_20261222_1234567: '5' }, false],
    [{ RATE_W_20261222_1234567: '0', RATE_W_20261222: '200' }, false],
    [{ RATE_W_20261222_1234567: 'abc' }, true],
  ];
  for (const [counts, want] of rows) assert.equal(d.rateAllowed(keys, counts), want, JSON.stringify(counts));
  assert.deepEqual(d.rateKeys('neis', null, '20261222'), [{ key: 'RATE_N_20261222', limit: 500 }]);
  assert.throws(() => d.rateKeys('x', null, '20261222'));
});

const INDEX = d.buildIndex([
  entry('1000001', url('A'), 'public', H('1'), '샘플중학교'),
  { ...entry('1000002', url('B'), 'public', H('1'), '샘플중학교'), region: 'XX교육청' },
  entry('1000003', url('C'), 'public', H('1'), '새샘플고등학교'),
  entry('1000004', url('D'), 'pending', H('1'), '샘플초등학교'),
  entry('1000005', url('E'), 'removed', H('1'), '샘플여자중학교'),
  entry('1000006', 'https://example.com/x', 'public', H('1'), '샘플가짜학교'),
  entry('1000007', url('F'), 'public', H('1'), '가나다중학교'),
]);

test('buildIndex: 공개·주소 모양이 맞는 것만, 이름 순', () => {
  assert.deepEqual(INDEX.map((t) => t[0]), ['1000007', '1000003', '1000001', '1000002']);
  assert.deepEqual(INDEX[2], ['1000001', '샘플중학교', 'OO교육청', '중학교', url('A')]);
});

test('searchIndex 표', () => {
  const rows = [
    ['샘플', ['1000001', '1000002', '1000003']], // 이름이 검색어로 시작하는 것 먼저, 같은 이름은 교육청 순
    ['샘플 중', ['1000001', '1000002']], // 띄어쓰기 무시
    ['중학교', ['1000001', '1000002', '1000007']], // 짧은 이름 먼저
    ['고등', ['1000003']],
    ['초등', []], // 보류는 안 나온다
    ['여자중', []], // 해제는 안 나온다
    ['없는학교', []],
  ];
  for (const [q, want] of rows) {
    const r = d.searchIndex(INDEX, q);
    assert.equal(r.ok, true);
    assert.deepEqual(r.schools.map((s) => s.code), want, q);
    assert.equal(r.more, false);
  }
  assert.deepEqual(d.searchIndex(INDEX, '샘'), { ok: false, error: 'bad_request' });
  assert.deepEqual(d.searchIndex(INDEX, undefined), { ok: false, error: 'bad_request' });
  assert.deepEqual(d.searchIndex(INDEX, '샘플중').schools[0], { code: '1000001', name: '샘플중학교', region: 'OO교육청', kind: '중학교', url: url('A') });
});

test('searchIndex: 20개 상한과 more', () => {
  const many = Array.from({ length: 25 }, (_, i) => ['10000' + String(i).padStart(2, '0'), `샘플${i}중학교`, 'OO교육청', '중학교', url('A')]);
  const r = d.searchIndex(many, '샘플');
  assert.equal(r.schools.length, 20);
  assert.equal(r.more, true);
});

test('utf8Bytes', () => {
  assert.equal(d.utf8Bytes('abc'), 3);
  assert.equal(d.utf8Bytes('가'), 3);
  assert.equal(d.utf8Bytes('é'), 2);
  assert.equal(d.utf8Bytes('😀'), 4);
});

test('splitIndex / joinIndex: 조각 크기 이하로 나누고 다시 합치면 같다', () => {
  const big = Array.from({ length: 1000 }, (_, i) => [String(1000000 + i), `샘플${i}중학교`, 'OO교육청', '중학교', url('A')]);
  const parts = d.splitIndex(big, 5000);
  assert.ok(parts.length > 10);
  for (const p of parts) assert.ok(d.utf8Bytes(p) <= 5000);
  assert.deepEqual(d.joinIndex(parts), big);
  assert.deepEqual(d.splitIndex([]), ['[]']);
  assert.deepEqual(d.joinIndex(['[]']), []);
  assert.equal(d.joinIndex([parts[0], null]), null, '조각이 하나라도 없으면 다시 만든다');
  assert.equal(d.joinIndex(['{']), null);
  assert.equal(d.joinIndex([]), null);
});

test('buildSchoolByCodeUrl / parseNeisSchools', () => {
  const u = d.buildSchoolByCodeUrl('k'.repeat(20), '1234567');
  assert.match(u, /^https:\/\/open\.neis\.go\.kr\/hub\/schoolInfo\?/);
  assert.match(u, /SD_SCHUL_CODE=1234567/);
  assert.equal(d.buildSchoolByCodeUrl('k', '12'), null);
  const json = { schoolInfo: [{ head: [{ list_total_count: 1 }, { RESULT: { CODE: 'INFO-000' } }] }, { row: [{ ATPT_OFCDC_SC_CODE: 'Z99', ATPT_OFCDC_SC_NM: 'OO교육청', SD_SCHUL_CODE: '1234567', SCHUL_NM: '샘플중학교', SCHUL_KND_SC_NM: '중학교', ORG_RDNMA: '가상시 나구 다로 1' }] }] };
  assert.deepEqual(d.parseNeisSchools(json), { status: 'ok', schools: [{ code: '1234567', name: '샘플중학교', region: 'OO교육청', kind: '중학교', address: '가상시 나구 다로' }] });
  assert.equal(d.parseNeisSchools({ RESULT: { CODE: 'INFO-200' } }).status, 'empty');
  assert.equal(d.parseNeisSchools({ RESULT: { CODE: 'ERROR-290' } }).status, 'bad_key');
});

test('kstIso / kstYmd / staleRateKeys', () => {
  const ms = Date.UTC(2026, 11, 21, 15, 5, 3); // 한국 12월 22일 0시 5분
  assert.equal(d.kstIso(ms), '2026-12-22T00:05:03+09:00');
  assert.equal(d.kstYmd(ms), '20261222');
  assert.deepEqual(d.staleRateKeys(['RATE_W_20261221_1234567', 'RATE_W_20261222', 'RATE_N_20261220', 'NEIS_API_KEY'], '20261222'), ['RATE_W_20261221_1234567', 'RATE_N_20261220']);
});

// ---------- 주간 시간표 중계 (2026-12-31 결정) ----------
test('kstYmdh / timetableRateKeys: 한국 시간 한 시간 단위', () => {
  const ms = Date.UTC(2026, 11, 21, 15, 5, 3); // 한국 12월 22일 0시 5분
  assert.equal(d.kstYmdh(ms), '2026122200');
  assert.deepEqual(d.timetableRateKeys('1234567', ms).map((k) => k.key), ['TTR_2026122200_1234567', 'TTR_2026122200']);
});

test('publicSchool: 공개 항목(검색 줄)에 있는 코드만, 학교급은 목록 값', () => {
  const index = d.buildIndex([entry('1234567', U1, 'public'), entry('7654321', U2, 'pending'), entry('1111111', U3, 'removed')]);
  assert.deepEqual(d.publicSchool(index, '1234567'), { code: '1234567', kind: '중학교' });
  for (const code of ['7654321', '1111111', '0000000']) assert.equal(d.publicSchool(index, code), null, code);
  assert.equal(d.publicSchool(null, '1234567'), null);
});

test('officeFromSchoolInfo: 그 학교 코드의 교육청 코드만', () => {
  const info = (rows) => ({ schoolInfo: [{ head: [{ list_total_count: rows.length }, { RESULT: { CODE: 'INFO-000' } }] }, { row: rows }] });
  const row = (code, office) => ({ ATPT_OFCDC_SC_CODE: office, ATPT_OFCDC_SC_NM: 'OO교육청', SD_SCHUL_CODE: code, SCHUL_NM: '샘플중학교', SCHUL_KND_SC_NM: '중학교' });
  assert.equal(d.officeFromSchoolInfo(info([row('7654321', 'Y11'), row('1234567', 'Z99')]), '1234567'), 'Z99');
  assert.equal(d.officeFromSchoolInfo(info([row('7654321', 'Y11')]), '1234567'), null);
  assert.equal(d.officeFromSchoolInfo(null, '1234567'), null);
});
