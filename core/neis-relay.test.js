import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relayRequestBody, validateRelayRequest, relayCacheId, relayRateKeys, relayReply, readRelayReply, RELAY_LIMITS, RELAY_MAX_WEEKS } from './neis-relay.js';

const TODAY = '20261210'; // 목요일, 그 주 월요일 20261207
const W = '20261207';
const DAYS = [{ ymd: '20261207', periods: [{ period: 1, subject: '가명국어' }, { period: 2, subject: '가명수학' }] }];

test('relayRequestBody: 학교 코드·학년·반·주 네 칸만, 하나라도 틀리면 null (표)', () => {
  assert.deepEqual(relayRequestBody('7654321', 2, 3, W), { action: 'timetable', code: '7654321', grade: 2, klass: 3, week: W });
  for (const args of [
    ['765432', 2, 3, W], ['7654321', 0, 3, W], ['7654321', 7, 3, W], ['7654321', 2, 100, W], ['7654321', '2', 3, W],
    ['7654321', 2, 3, '20261208'], ['7654321', 2, 3, 'x'], [null, 2, 3, W],
  ]) assert.equal(relayRequestBody(...args), null, JSON.stringify(args));
});

test('validateRelayRequest 표: 모양과 주 범위', () => {
  const ok = { action: 'timetable', code: '7654321', grade: 2, klass: 3, week: W };
  assert.deepEqual(validateRelayRequest(ok, TODAY), { ok: true, req: { code: '7654321', grade: 2, klass: 3, week: W } });
  assert.deepEqual(validateRelayRequest({ ...ok, token: 'x', name: '별하율' }, TODAY).req, { code: '7654321', grade: 2, klass: 3, week: W }, '다른 칸은 버린다');
  const far = (weeks) => { const d = new Date(Date.UTC(2026, 11, 7 + 7 * weeks)); return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`; };
  assert.equal(validateRelayRequest({ ...ok, week: far(RELAY_MAX_WEEKS) }, TODAY).ok, true);
  assert.equal(validateRelayRequest({ ...ok, week: far(-RELAY_MAX_WEEKS) }, TODAY).ok, true);
  for (const bad of [
    null, [], 'x', { ...ok, action: 'register' }, { ...ok, code: '123' }, { ...ok, grade: 1.5 }, { ...ok, klass: '3' },
    { ...ok, week: '20261208' }, { ...ok, week: far(RELAY_MAX_WEEKS + 1) }, { ...ok, week: far(-RELAY_MAX_WEEKS - 1) },
  ]) assert.deepEqual(validateRelayRequest(bad, TODAY), { ok: false, error: 'bad_request' }, JSON.stringify(bad));
  assert.equal(validateRelayRequest(ok, 'bad').ok, false, '오늘을 모르면 받지 않는다');
});

test('relayCacheId · relayRateKeys', () => {
  assert.equal(relayCacheId({ code: '7654321', grade: 2, klass: 3, week: W }), '7654321_2_3_20261207');
  assert.deepEqual(relayRateKeys('7654321', '2026121009'), [
    { key: 'TTR_2026121009_7654321', limit: RELAY_LIMITS.perCodeHour },
    { key: 'TTR_2026121009', limit: RELAY_LIMITS.allHour },
  ]);
});

test('relayReply 표: 시간표 칸과 결과 종류만', () => {
  for (const [week, want] of [
    [{ status: 'ok', weekStartYmd: W, days: DAYS }, { ok: true, status: 'ok', weekStartYmd: W, days: DAYS }],
    [{ status: 'ok', weekStartYmd: W, days: [] }, { ok: true, status: 'empty', weekStartYmd: W }],
    [{ status: 'empty' }, { ok: true, status: 'empty', weekStartYmd: W }],
    [{ status: 'unsupported' }, { ok: true, status: 'unsupported' }],
    [{ status: 'error', code: 'ERROR-336' }, { ok: true, status: 'error', code: 'ERROR-336' }],
    [{ status: 'error', code: '키가 든 주소 https://open.neis.go.kr/?KEY=abc' }, { ok: true, status: 'error' }],
    [null, { ok: true, status: 'error' }],
  ]) assert.deepEqual(relayReply(week, W), want, JSON.stringify(week));
});

test('readRelayReply 표: 학교 서버가 받는 모양', () => {
  for (const [res, want] of [
    [{ ok: true, status: 'ok', weekStartYmd: W, days: DAYS }, { status: 'ok', days: DAYS }],
    [{ ok: true, status: 'ok', weekStartYmd: '20261214', days: DAYS }, { status: 'error' }],
    [{ ok: true, status: 'ok', weekStartYmd: W, days: [{ ymd: '20261214', periods: [{ period: 1, subject: '다른 주' }] }] }, { status: 'empty' }],
    [{ ok: true, status: 'ok', weekStartYmd: W, days: [{ ymd: W, periods: [{ period: 99, subject: 'x' }] }] }, { status: 'empty' }],
    [{ ok: true, status: 'empty', weekStartYmd: W }, { status: 'empty' }],
    [{ ok: true, status: 'unsupported' }, { status: 'unsupported' }],
    [{ ok: true, status: 'error', code: 'ERROR-336' }, { status: 'error', code: 'ERROR-336' }],
    [{ ok: true, status: 'error', code: '<b>x' }, { status: 'error' }],
    [{ ok: false, error: 'not_registered' }, { status: 'no_relay' }],
    [{ ok: false, error: 'busy' }, { status: 'error' }],
    [{ ok: false, error: 'bad_request' }, { status: 'error' }],
    [{ ok: true, status: 'weird' }, { status: 'error' }],
    [null, { status: 'error' }], ['x', { status: 'error' }], [[], { status: 'error' }],
  ]) assert.deepEqual(readRelayReply(res, W), want, JSON.stringify(res));
});

test('왕복: relayReply → readRelayReply가 같은 시간표를 준다', () => {
  assert.deepEqual(readRelayReply(relayReply({ status: 'ok', days: DAYS }, W), W), { status: 'ok', days: DAYS });
});
