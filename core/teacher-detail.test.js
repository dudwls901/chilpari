import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from './config.js';
import { CHIP, makeCard, formatClock, STATUS_NETWORK_TEXT, STATUS_FAIL_TEXT, SEND_NETWORK_TEXT } from './teacher-view.js';
import {
  boardSeenText, guidanceFor, detailView, buildRecallRequest, describeRecallError, recallConfirmText, describeBanner, BANNER,
} from './teacher-detail.js';

const LIMITS = { MESSAGE_MAX_LEN: 40, PLACE_MAX_LEN: 20 };
const T0 = Date.parse('2026-03-02T01:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const at = (sec) => iso(T0 + sec * 1000);
const hexId = (n) => 'ab'.repeat(14) + String(n).padStart(4, '0');
const student = { type: 'STUDENT', grade: 1, class: 2, number: 12, name: '가명열둘' };
const base = (target = student) => makeCard(target, { id: hexId(1), createdAt: at(0), expiresAt: at(600) }, T0);
// 서버 시계 = 기기 시계(offset 0)인 카드를 만든다
const card = (over = {}, target = student) => ({ ...base(target), ...over });
const nowAt = (sec) => T0 + sec * 1000;

// ---------- 안내 문구: 칩마다 ----------
const FORBIDDEN_CLAIM = /전달|도달|읽음|읽었|확인했|열람|봤습니다|확인됐|확인되었/;

test('안내 문구: 모든 칩에 있고, 학생이 봤다고 말하는 곳은 없다', () => {
  for (const kind of Object.values(CHIP)) {
    const text = guidanceFor(kind);
    assert.notEqual(text, '', kind);
    assert.ok(!FORBIDDEN_CLAIM.test(text), `${kind}: ${text}`);
  }
  assert.equal(guidanceFor('모르는칩'), '');
});

// [칩, 들어가야 할 말, 들어가면 안 되는 말]
const GUIDE_TABLE = [
  [CHIP.ACCEPTED, [/기다리/], [/다시 호출/, /띄웠/]],
  [CHIP.RECEIVED, [/기다리/, /교실에 전화/, /아직 없습니다/], [/띄웠습니다/, /다시 호출/]],
  [CHIP.DISPLAY_ATTEMPTED, [/보드에 띄웠습니다/, /학생이 봤는지는 알 수 없습니다/, /교실에 전화/], [/다시 호출\]/]],
  [CHIP.NO_RESPONSE, [/\[다시 호출\]/, /교실에 전화/, /두 번 보일 수 있습니다/], [/띄웠/]],
  [CHIP.EXPIRED, [/\[다시 호출\]/, /교실에 전화/], [/띄웠습니다/]],
];
for (const [kind, must, mustNot] of GUIDE_TABLE) {
  test(`안내 문구 내용: ${kind}`, () => {
    const text = guidanceFor(kind);
    for (const re of must) assert.match(text, re);
    for (const re of mustNot) assert.doesNotMatch(text, re);
  });
}

test('표시 시도 안내는 "보드가 띄웠다"와 "학생이 봤는지는 알 수 없다"를 함께 말한다 (절대 규칙 8)', () => {
  const text = guidanceFor(CHIP.DISPLAY_ATTEMPTED);
  assert.ok(text.indexOf('보드에 띄웠습니다') >= 0 && text.indexOf('학생이 봤는지는 알 수 없습니다') > text.indexOf('보드에 띄웠습니다'));
});

// ---------- 보드 마지막 신호 ----------
// [초, 신호가 있었나, 기대]
for (const [sec, seen, want] of [
  [0, true, '0초 전 보드 신호'],
  [7, true, '7초 전 보드 신호'],
  [59, true, '59초 전 보드 신호'],
  [60, true, '1분 전 보드 신호'],
  [185, true, '3분 전 보드 신호'],
  [null, false, '이 반 보드의 신호가 아직 없습니다(꺼져 있거나 연결되지 않았을 수 있습니다)'],
  [null, true, null],
]) {
  test(`보드 신호 문구: ${sec} / 신호 있음 ${seen}`, () => {
    assert.equal(boardSeenText(sec, seen), want);
  });
}

// ---------- 상세 보기 ----------
const clock = (sec) => formatClock(T0 + sec * 1000);
const stageMap = (v) => Object.fromEntries(v.stages.map((s) => [s.key, s.text]));

// [이름, 카드, 지금(초), 기대 칩, 기대 단계 줄]
const DETAIL_TABLE = [
  ['접수', card(), 5, CHIP.ACCEPTED, { sent: `보냄 ${clock(0)}`, received: '보드 수신 아직 없음', displayed: '표시 시도 아직 없음', expires: `만료 예정 ${clock(600)}` }],
  ['보드 수신(시각 있음)', card({ status: 'BOARD_RECEIVED', receivedAt: at(2) }), 5, CHIP.RECEIVED, { sent: `보냄 ${clock(0)}`, received: `보드 수신 ${clock(2)}`, displayed: '표시 시도 아직 없음', expires: `만료 예정 ${clock(600)}` }],
  ['표시 시도(웹 보드)', card({ status: 'DISPLAY_ATTEMPTED', receivedAt: at(2), displayedAt: at(3), displayState: 'UNKNOWN', serverFinal: true }), 5, CHIP.DISPLAY_ATTEMPTED,
    { sent: `보냄 ${clock(0)}`, received: `보드 수신 ${clock(2)}`, displayed: `표시 시도 ${clock(3)} · 화면 상태는 알 수 없음` }],
  ['표시 시도(기기 화면)', card({ status: 'DISPLAY_ATTEMPTED', receivedAt: at(2), displayedAt: at(3), displayState: 'ANDROID' }), 5, CHIP.DISPLAY_ATTEMPTED,
    { sent: `보냄 ${clock(0)}`, received: `보드 수신 ${clock(2)}`, displayed: `표시 시도 ${clock(3)} · 기기 화면` }],
  ['표시 시도(외부 화면)', card({ status: 'DISPLAY_ATTEMPTED', receivedAt: at(2), displayedAt: at(3), displayState: 'EXTERNAL' }), 5, CHIP.DISPLAY_ATTEMPTED,
    { sent: `보냄 ${clock(0)}`, received: `보드 수신 ${clock(2)}`, displayed: `표시 시도 ${clock(3)} · 외부 화면` }],
  ['표시 시도, 예전 저장 모양(시각 없음)', card({ status: 'DISPLAY_ATTEMPTED' }), 5, CHIP.DISPLAY_ATTEMPTED,
    { sent: `보냄 ${clock(0)}`, received: '보드 수신 (시각을 알 수 없음)', displayed: '표시 시도 (시각을 알 수 없음)' }],
  ['응답 없음', card(), 30, CHIP.NO_RESPONSE, { sent: `보냄 ${clock(0)}`, received: '보드 수신 아직 없음', displayed: '표시 시도 아직 없음', expires: `만료 예정 ${clock(600)}` }],
  ['만료(받지 못함)', card({ status: 'EXPIRED' }), 700, CHIP.EXPIRED, { sent: `보냄 ${clock(0)}`, received: '보드 수신 아직 없음', displayed: '표시 시도 아직 없음', expires: `만료 예정 ${clock(600)}` }],
  ['만료(받은 뒤)', card({ status: 'EXPIRED', receivedAt: at(2) }), 700, CHIP.EXPIRED, { sent: `보냄 ${clock(0)}`, received: `보드 수신 ${clock(2)}`, displayed: '표시 시도 아직 없음', expires: `만료 예정 ${clock(600)}` }],
  ['시계로 어림한 만료', card({ status: 'BOARD_RECEIVED', receivedAt: at(2) }), 601, CHIP.EXPIRED, { sent: `보냄 ${clock(0)}`, received: `보드 수신 ${clock(2)}`, displayed: '표시 시도 아직 없음', expires: `만료 예정 ${clock(600)}` }],
];
for (const [name, c, sec, kind, want] of DETAIL_TABLE) {
  test(`상세 보기: ${name}`, () => {
    const v = detailView(c, nowAt(sec), CONFIG);
    assert.equal(v.kind, kind);
    assert.deepEqual(stageMap(v), want);
    assert.equal(v.guidance, guidanceFor(kind));
  });
}

test('상세 보기: 낮은 상태의 카드에 높은 단계의 시각이 남아 있어도 보이지 않는다 (거짓 도달 금지)', () => {
  for (const status of ['ACCEPTED', 'BOARD_RECEIVED', 'EXPIRED']) {
    const v = detailView(card({ status, receivedAt: status === 'ACCEPTED' ? at(2) : '', displayedAt: at(3), displayState: 'UNKNOWN' }), nowAt(5), CONFIG);
    assert.equal(stageMap(v).displayed, '표시 시도 아직 없음', status);
    assert.ok(!JSON.stringify(v).includes(clock(3)), status);
  }
  assert.equal(stageMap(detailView(card({ status: 'ACCEPTED', receivedAt: at(2) }), nowAt(5), CONFIG)).received, '보드 수신 아직 없음');
});

test('상세 보기: 표시 시도에는 만료 예정 줄이 없고 다시 호출도 없다', () => {
  const v = detailView(card({ status: 'DISPLAY_ATTEMPTED', receivedAt: at(2), displayedAt: at(3), displayState: 'UNKNOWN' }), nowAt(9999), CONFIG);
  assert.equal(v.stages.some((s) => s.key === 'expires'), false);
  assert.equal(v.canRecall, false);
  assert.equal(v.boardSeen, null, '확정된 호출은 더 묻지 않아 보드 신호 값이 오래된다');
});

test('상세 보기: 보드 마지막 신호는 서버가 확정하지 않은 호출에서만 "N초 전 보드 신호"로 보인다', () => {
  const v = detailView(card({ boardSeen: at(20) }), nowAt(27), CONFIG);
  assert.equal(v.boardSeen, '7초 전 보드 신호');
  assert.equal(detailView(card(), nowAt(27), CONFIG).boardSeen, '이 반 보드의 신호가 아직 없습니다(꺼져 있거나 연결되지 않았을 수 있습니다)');
  assert.equal(detailView(card({ status: 'EXPIRED', boardSeen: at(20) }), nowAt(700), CONFIG).boardSeen, null, '서버가 만료로 확정한 호출은 보이지 않는다');
});

test('상세 보기: 학생 이름·번호·메시지·장소는 단계 줄과 안내에 없다', () => {
  const v = detailView(card({ message: '비밀메시지', place: '비밀장소' }), nowAt(30), CONFIG);
  const text = JSON.stringify(v);
  for (const w of ['가명열둘', '비밀메시지', '비밀장소', '12번']) assert.ok(!text.includes(w), w);
});

// ---------- 다시 호출 ----------
// [칩, 카드, 지금(초), 다시 호출 가능]
const RECALL_TABLE = [
  ['접수', card(), 5, false],
  ['보드 수신', card({ status: 'BOARD_RECEIVED', receivedAt: at(2) }), 5, false],
  ['표시 시도', card({ status: 'DISPLAY_ATTEMPTED', receivedAt: at(2), displayedAt: at(3), displayState: 'UNKNOWN' }), 5, false],
  ['표시 시도(만료 시각 뒤에도)', card({ status: 'DISPLAY_ATTEMPTED', receivedAt: at(2), displayedAt: at(3), displayState: 'UNKNOWN' }), 9999, false],
  ['응답 없음', card(), 30, true],
  ['접수, 한도 정각은 아직 접수', card(), 20, false],
  ['만료', card({ status: 'EXPIRED' }), 5, true],
  ['시계로 어림한 만료', card({ status: 'BOARD_RECEIVED' }), 601, true],
];
for (const [name, c, sec, can] of RECALL_TABLE) {
  test(`다시 호출 가능 여부: ${name} → ${can}`, () => {
    const r = buildRecallRequest(c, { message: '교무실로', place: '과학실' }, '가명교사', LIMITS, nowAt(sec), CONFIG);
    assert.equal(r.ok, can);
    if (!can) assert.equal(r.error, 'not_recallable');
    assert.equal(detailView(c, nowAt(sec), CONFIG).canRecall, can);
  });
}

test('다시 호출 요청: 같은 대상·같은 메시지·장소로 새 요청을 만든다 (학생 이름은 싣지 않는다)', () => {
  const r = buildRecallRequest(card(), { message: '  교무실로   오세요 ', place: '과학실' }, '가명교사', LIMITS, nowAt(30), CONFIG);
  assert.deepEqual(r, { ok: true, req: { sender: '가명교사', grade: 1, class: 2, type: 'STUDENT', number: 12, message: '교무실로 오세요', place: '과학실' } });
});

test('다시 호출 요청: 반 전체 호출은 번호 없이 CLASS로', () => {
  const c = card({}, { type: 'CLASS', grade: 3, class: 1 });
  const r = buildRecallRequest(c, { message: '모이세요', place: '' }, '가명교사', LIMITS, nowAt(30), CONFIG);
  assert.deepEqual(r, { ok: true, req: { sender: '가명교사', grade: 3, class: 1, type: 'CLASS', message: '모이세요', place: '' } });
});

test('다시 호출 요청: 기억한 내용이 없으면 빈 메시지·장소로 보낸다. 길이 검사는 그대로 한다', () => {
  for (const content of [null, undefined, 'x', 5]) {
    const r = buildRecallRequest(card(), content, '가명교사', LIMITS, nowAt(30), CONFIG);
    assert.equal(r.ok, true);
    assert.equal(r.req.message, '');
    assert.equal(r.req.place, '');
  }
  assert.equal(buildRecallRequest(card(), { message: '가'.repeat(41), place: '' }, '가명교사', LIMITS, nowAt(30), CONFIG).error, 'message_too_long');
  assert.equal(buildRecallRequest(null, null, '가명교사', LIMITS, nowAt(30), CONFIG).error, 'not_recallable');
});

test('다시 호출 안내 문구', () => {
  assert.match(describeRecallError('not_recallable'), /다시 호출할 수 없습니다/);
  assert.equal(describeRecallError('x'), '호출 내용을 확인하세요.');
  assert.match(recallConfirmText('1학년 2반 12번 가명열둘', { message: '교무실로', place: '' }), /^1학년 2반 12번 가명열둘에 다시 호출할까요\? 메시지: 교무실로 \/ 장소: \(없음\)$/);
  assert.match(recallConfirmText('1학년 2반 전체', null), /남아 있지 않아 비워서/);
});

// ---------- 오류 배너 ----------
const L = LIMITS;
test('배너: 오류가 없으면 비어 있다', () => {
  assert.deepEqual(describeBanner({ poll: null, send: null }, L), []);
  assert.deepEqual(describeBanner(undefined, L), []);
  assert.deepEqual(describeBanner({}, L), []);
});

test('배너: 상태 조회 실패는 "상태를 알 수 없음"이고 호출이 안 보내졌다고 말하지 않는다', () => {
  const [n] = describeBanner({ poll: 'network', send: null }, L);
  assert.equal(n.tone, BANNER.STATUS_UNKNOWN);
  assert.equal(n.title, '호출 상태를 알 수 없음');
  assert.equal(n.text, STATUS_NETWORK_TEXT);
  const [s] = describeBanner({ poll: 'server', send: null }, L);
  assert.equal(s.text, STATUS_FAIL_TEXT);
  for (const x of [n, s]) assert.doesNotMatch(x.title + x.text, /보내지지 않|보내지 못/);
});

// [이름, send 상태, 기대 tone]
const SEND_TABLE = [
  ['네트워크 실패', { network: true }, BANNER.SEND_UNKNOWN],
  ...['bad_request', 'bad_sender', 'bad_class', 'bad_type', 'bad_student', 'too_long', 'rate_limited', 'not_ready', 'busy'].map((code) => [code, { result: { ok: false, error: code } }, BANNER.NOT_SENT]),
  ['server_error: 저장했는데 응답만 잃었을 수 있다', { result: { ok: false, error: 'server_error' } }, BANNER.SEND_UNKNOWN],
  ['bad_response', { result: { ok: false, error: 'bad_response' } }, BANNER.SEND_UNKNOWN],
  ['모르는 코드', { result: { ok: false, error: 'brand_new_code' } }, BANNER.SEND_UNKNOWN],
  ['응답 없음(undefined)', { result: undefined }, BANNER.SEND_UNKNOWN],
  ['글자 응답', { result: 'boom' }, BANNER.SEND_UNKNOWN],
];
for (const [name, send, tone] of SEND_TABLE) {
  test(`배너 보내기 실패: ${name} → ${tone}`, () => {
    const items = describeBanner({ poll: null, send }, L);
    assert.equal(items.length, 1);
    assert.equal(items[0].tone, tone);
    assert.ok(items[0].text.length > 0);
    if (tone === BANNER.NOT_SENT) assert.equal(items[0].title, '호출이 보내지지 않음');
    else assert.equal(items[0].title, '호출이 보내졌는지 알 수 없음');
  });
}

test('배너: 보내기 실패와 상태 조회 실패는 함께 보이고 서로를 지우지 않는다 (보내기 실패가 위)', () => {
  const items = describeBanner({ poll: 'network', send: { result: { ok: false, error: 'busy' } } }, L);
  assert.deepEqual(items.map((i) => i.tone), [BANNER.NOT_SENT, BANNER.STATUS_UNKNOWN]);
  assert.deepEqual(describeBanner({ poll: null, send: { result: { ok: false, error: 'busy' } } }, L).map((i) => i.tone), [BANNER.NOT_SENT]);
});

test('배너 문구에는 서버가 준 글자가 들어가지 않는다', () => {
  const leaks = ['Exception at line 3', '스택 TypeError', 'secret-token'];
  for (const raw of leaks) {
    const sends = [{ result: { ok: false, error: raw, message: raw, detail: raw } }, { result: { ok: false, error: 'server_error', message: raw } }, { result: raw }];
    for (const send of sends) {
      const items = describeBanner({ poll: 'server', send }, L);
      for (const i of items) {
        assert.ok(!i.text.includes(raw) && !i.title.includes(raw), `${raw}: ${i.text}`);
        assert.ok(!/Exception|TypeError|token/.test(i.text), i.text);
      }
    }
  }
  assert.equal(describeBanner({ poll: null, send: { network: true } }, L)[0].text, SEND_NETWORK_TEXT);
});

test('예약 카드 상세: 보낼 예정 시각만 말하고, 수신·표시를 말하지 않고, 다시 호출이 없다', () => {
  const at = '2026-03-02T02:00:00.000Z';
  const card = { id: 'ab'.repeat(16), type: 'CLASS', grade: 1, class: 2, number: null, name: '', createdAt: at, expiresAt: '2026-03-02T02:10:00.000Z', offsetMs: 0, status: 'SCHEDULED', receivedAt: '', displayedAt: '', displayState: '', boardSeen: null, serverFinal: false, misses: 0 };
  const d = detailView(card, Date.parse('2026-03-02T01:00:00.000Z'), CONFIG);
  assert.equal(d.kind, CHIP.SCHEDULED);
  assert.equal(d.canRecall, false);
  assert.deepEqual(d.stages.map((s) => s.key), ['scheduled']);
  assert.match(d.stages[0].text, /아직 보내지 않음/);
  assert.ok(!FORBIDDEN_CLAIM.test(d.guidance));
  const canceled = detailView({ ...card, status: 'CANCELED', serverFinal: true }, Date.parse('2026-03-02T01:00:00.000Z'), CONFIG);
  assert.equal(canceled.kind, CHIP.CANCELED);
  assert.deepEqual(canceled.stages.map((s) => s.key), ['canceled']);
  assert.equal(canceled.canRecall, false);
});
