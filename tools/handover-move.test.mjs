// 데이터 이전 ② 다른 계정으로 옮기기(server/HandoverMove.js)를 가짜 Apps Script 두 개로 끝에서 끝까지 시험한다 (docs/design-handover.md 4장, 5-2, 10장 4·5단계).
// 옛 서버와 새 서버는 서로의 doPost·doGet을 UrlFetchApp으로 부른다(가짜 네트워크). 칠판 앱이 하는 일(boardKnow HMAC, 새 주소로 폴링)은 Node가 흉내 낸다.
// 진짜 구글 계정 둘 사이에서 되는지는 사람이 확인한다(needs-device-test). 학교·학생은 가상(샘플중학교, 가명).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { fakeSheet, plain, setup, TEST_TEACHER_KEY } from './fake-apps-script.mjs';
import { openDialog } from './handover-dialog.mjs';

const fakeUrl = (c) => 'https://script.google.com/macros/s/' + c.repeat(40) + '/exec';
const OLD_URL = fakeUrl('O');
const NEW_URL = fakeUrl('N');
const DIR_URL = fakeUrl('D');
const SECRET = 'c'.repeat(64);
const BOARD_TOKEN = 'a'.repeat(64);
const BOARD_HASH = createHash('sha256').update(BOARD_TOKEN).digest('hex');
const HEAD_S = ['학년', '반', '번호', '이름', '표시여부'];
const NOW = '2026-12-30T03:00:00.000Z';
const ROSTER = [['1', '1', '1', '가명하나', ''], ['1', '1', '2', '가명둘', ''], ['1', '2', '1', '가명셋', '']];
const hmacHex = (key, msg) => createHmac('sha256', Buffer.from(key, 'utf8')).update(msg, 'utf8').digest('hex');
const setDirectoryUrl = (v) => (src) => src.replace(/^const DIRECTORY_URL = '[^']*';/m, `const DIRECTORY_URL = '${v}';`);
const callHeader = () => plain(setup().run('schema_.CALL_COLUMNS'));
const callRow = (seq) => { const r = Array(16).fill(''); r[0] = seq; r[1] = 'x'.repeat(32); r[2] = NOW; r[3] = NOW; return r; };

const OLD_PROPS = () => ({
  TEACHER_KEY: TEST_TEACHER_KEY,
  BOARD_TOKEN,
  BOARD_TOKEN_HASH: BOARD_HASH,
  PAIR_LOG: JSON.stringify([{ at: '2026-12-29T10:00+09:00', grade: 1, class: 1, check: '1234', result: 'approved' }]),
  DIRECTORY_CODE: '1234567',
  DIRECTORY_NAME: '샘플중학교',
  DIRECTORY_SECRET: SECRET,
  NOTICES: '[{"id":"n0123456789","text":"가짜 공지"}]',
  NOTICE_REV: 'abc',
  WEB_APP_URL: OLD_URL,
});

const getText = (t, url) => t.run(`doGet(${JSON.stringify({ parameter: Object.fromEntries(new URL(url).searchParams) })})`).text;
const postTo = (t, payload) => t.run('(e) => doPost(e)')({ postData: { contents: payload, length: Buffer.byteLength(payload) } }).getContent();

// 옛 서버와 새 서버 한 쌍. net.down이 참이면 서로 닿지 않는다
function servers({ newSheets, newProps } = {}) {
  const net = { down: false, oldPosts: [] };
  const posts = [];
  let oldT = null;
  let newT = null;
  oldT = setup({
    sheets: [fakeSheet('학생', { header: HEAD_S, data: ROSTER }), fakeSheet('호출', { header: callHeader(), data: [callRow(56), callRow(57)] })],
    props: OLD_PROPS(),
    serverUrl: OLD_URL,
    teacherKey: null,
    fetchHandler: (url) => {
      if (net.down) throw new Error('네트워크 없음 (시험용)');
      if (url.startsWith(OLD_URL + '?')) return { code: 200, body: getText(oldT, url) };
      if (url.startsWith(NEW_URL + '?')) return { code: 200, body: getText(newT, url) };
      return { code: 404, body: 'Not Found' };
    },
  });
  newT = setup({
    sheets: newSheets ?? [fakeSheet('시트1')],
    props: newProps ?? {},
    serverUrl: NEW_URL,
    teacherKey: null,
    patch: { 'Directory.js': setDirectoryUrl(DIR_URL) },
    fetchHandler: (url, options) => {
      if (net.down) throw new Error('네트워크 없음 (시험용)');
      if (url.startsWith(NEW_URL + '?')) return { code: 200, body: getText(newT, url) };
      if (url === OLD_URL && options?.method === 'post') {
        net.oldPosts.push(JSON.parse(options.payload));
        return { code: 200, body: postTo(oldT, options.payload) };
      }
      if (url === DIR_URL) {
        const body = JSON.parse(options.payload);
        posts.push(body);
        return { code: 200, body: { ok: true, state: 'public', school: { code: body.code, name: '샘플중학교', region: 'OO교육청', kind: '중학교' } } };
      }
      return { code: 404, body: 'Not Found' };
    },
  });
  for (const t of [oldT, newT]) {
    t.run(`nowIso_ = () => '${NOW}'`);
    t.ho = (req) => plain(t.sandbox.handoverRun(req));
    t.post = (obj) => JSON.parse(postTo(t, JSON.stringify(obj)));
  }
  newT.run('ensureSetup_()');
  newT.posts = posts;
  return { oldT, newT, net };
}

const poll = (t, token, cursor) => t.post({ action: 'boardPoll', token, grade: 1, class: 1, cursor });

test('끝에서 끝: 이전 코드 → peek → take → done → 옛 서버 옮김 → 칠판 폴링 moved → boardKnow → 새 서버로 폴링 → 새 서버의 첫 호출', () => {
  const { oldT, newT, net } = servers();
  // 옛 담당자: 이전 코드
  const made = oldT.ho({ action: 'moveCode' });
  assert.equal(made.ok, true, JSON.stringify(made));
  assert.match(made.code, new RegExp('^' + OLD_URL.replace(/[/.]/g, '\\$&') + '#mv=[A-Za-z0-9_-]{32}$'));
  assert.equal(made.move.code.state, 'wait');
  const secret = made.code.split('#mv=')[1];
  assert.ok(!oldT.props.HANDOVER_CODE.includes(secret), '옛 서버에는 해시만');
  assert.equal(oldT.ho({ action: 'state' }).state.move.code.state, 'wait');

  // 새 담당자: 미리보기 (이름·명단 없이 숫자만)
  const peek = newT.ho({ action: 'movePeek', code: made.code });
  assert.equal(peek.ok, true, JSON.stringify(peek));
  assert.deepEqual(peek.preview, { school: '샘플중학교', students: 3, classes: 2, boards: 1, version: plain(oldT.run('version_.SERVER_VERSION')) });
  assert.equal(peek.confirmText, '');
  assert.ok(!JSON.stringify(peek).includes('가명'));
  assert.equal(oldT.props.MOVED_TO, undefined, 'peek만으로는 바뀌지 않는다');

  // 가져오기
  const take = newT.ho({ action: 'moveTake', code: made.code });
  assert.equal(take.ok, true, JSON.stringify(take));
  assert.equal(take.done, true, take.doneError);
  assert.equal(take.summary.students, 3);
  for (const k of ['TEACHER_KEY', 'BOARD_TOKEN', 'BOARD_TOKEN_HASH', 'DIRECTORY_SECRET', 'PAIR_LOG']) assert.equal(newT.props[k], OLD_PROPS()[k], k);
  assert.equal(newT.props.SEQ_FLOOR, '57');
  assert.equal(newT.props.WEB_APP_URL, NEW_URL);
  assert.equal(newT.props.DIR_NONCE, undefined, '확인값은 쓰고 지운다');
  // 서버 사이에 오간 것: 옛 서버 주소로만, 비밀은 본문에만(주소에 없음)
  assert.deepEqual(net.oldPosts.map((b) => b.step), ['peek', 'take', 'done']);
  assert.ok(newT.fetched.every((u) => !u.includes(secret)), '비밀은 주소에 싣지 않는다');
  // 옛 서버: 옮김 상태
  assert.deepEqual(JSON.parse(oldT.props.MOVED_TO).to, NEW_URL);
  assert.equal(JSON.parse(oldT.props.HANDOVER_CODE).state, 'done');
  const view = oldT.ho({ action: 'state' }).state.move;
  assert.equal(view.code.state, 'done');
  assert.equal(view.moved.to, NEW_URL);
  assert.equal(view.moved.canCancel, true);

  // 학교 목록: 같은 학교 코드·등록 비밀로 새 주소만
  const rr = newT.ho({ action: 'reregister' });
  assert.equal(rr.ok, true, JSON.stringify(rr));
  assert.equal(newT.posts.at(-1).url, NEW_URL);
  assert.deepEqual(Object.keys(newT.posts.at(-1)).sort(), ['action', 'code', 'nonce', 'secret', 'url']);

  // 칠판: 옛 서버 폴링 → moved (토큰이 맞을 때만)
  const moved = poll(oldT, BOARD_TOKEN, 57);
  assert.equal(moved.ok, true);
  assert.deepEqual(moved.calls, []);
  assert.equal(moved.moved, NEW_URL);
  assert.equal(moved.cursor, 57);
  assert.deepEqual(poll(oldT, 'f'.repeat(64), 57), { ok: false, error: 'bad_token' });

  // 칠판: 새 서버에 토큰을 보내지 않고 확인 (boardKnow)
  const n = '0123456789abcdef0123456789abcdef';
  const know = newT.post({ action: 'boardKnow', n, p: hmacHex(BOARD_TOKEN, `chilpari-know|board|${NEW_URL}|${n}`) });
  assert.deepEqual(know, { ok: true, q: hmacHex(BOARD_TOKEN, `chilpari-know|server|${NEW_URL}|${n}`) });
  assert.deepEqual(newT.post({ action: 'boardKnow', n, p: hmacHex('d'.repeat(64), `chilpari-know|board|${NEW_URL}|${n}`) }), { ok: false, error: 'bad_proof' });
  assert.deepEqual(oldT.post({ action: 'boardKnow', n, p: hmacHex(BOARD_TOKEN, `chilpari-know|board|${NEW_URL}|${n}`) }), { ok: false, error: 'bad_proof' }, '옛 서버는 새 주소로 만든 p에 답하지 않는다');

  // 칠판이 새 주소로 옮겼다: 같은 커서로 폴링, 순번 바닥이 같아 처음부터 다시 받지 않는다
  const first = poll(newT, BOARD_TOKEN, 57);
  assert.equal(first.ok, true);
  assert.equal(first.lastSeq, 57);
  assert.equal(first.moved, undefined);
  // 새 서버의 첫 호출(같은 교사용 열쇠)
  const sent = plain(newT.run(`sendCall('${TEST_TEACHER_KEY}', { sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1, message: '', place: '' })`));
  assert.equal(sent.ok, true, JSON.stringify(sent));
  const got = poll(newT, BOARD_TOKEN, 57);
  assert.equal(got.calls.length, 1);
  assert.equal(got.calls[0].seq, 58);

  // 이전 코드는 한 번만
  assert.equal(newT.ho({ action: 'movePeek', code: made.code }).error, 'move_used');
  assert.ok(!oldT.events.some((e) => String(e).includes('가명') || String(e).includes(secret)), '로그에 명단·비밀이 없다');
});

test('옮김 상태의 옛 서버 응답 (표): 교사 함수·승인·연결 요청·학교 등록·시트 알림', () => {
  const { oldT, newT } = servers();
  const code = oldT.ho({ action: 'moveCode' }).code;
  assert.equal(newT.ho({ action: 'moveTake', code }).ok, true);
  const K = TEST_TEACHER_KEY;
  const moved = { ok: false, error: 'moved', movedTo: NEW_URL };
  const table = [
    ['listClasses', `listClasses('${K}')`, moved],
    ['listStudents', `listStudents('${K}', 1, 1)`, moved],
    ['sendCall', `sendCall('${K}', { sender: '가명교사', grade: 1, class: 1, type: 'STUDENT', number: 1 })`, moved],
    ['getCallStatuses', `getCallStatuses('${K}', [])`, moved],
    ['listNotices', `listNotices('${K}')`, moved],
    ['saveNotices', `saveNotices('${K}', {})`, moved],
    ['pairInfo', `pairInfo('${K}')`, moved],
    ['pairDecide', `pairDecide('${K}', 'R', 'approve')`, moved],
    ['열쇠가 틀리면 새 주소를 알리지 않는다', `listClasses('${'z'.repeat(43)}')`, { ok: false, error: 'bad_key' }],
    ['승인도 열쇠가 틀리면 bad_key', `pairInfo('${'z'.repeat(43)}')`, { ok: false, error: 'bad_key' }],
    ['연결 요청', `pairStart('${'e'.repeat(64)}', 1, 1)`, { ok: false, error: 'moved' }],
  ];
  for (const [name, code2, want] of table) assert.deepEqual(plain(oldT.run(code2)), want, name);
  // 학교 등록은 막고 목록에 아무것도 보내지 않는다
  const before = oldT.fetched.length;
  oldT.run('menuDirectoryRegister()');
  assert.equal(oldT.alerts.at(-1).title, '새 계정으로 옮겨진 칠팔이입니다');
  assert.equal(oldT.fetched.length, before);
  // 시트를 열면 옮김 알림이 맨 먼저
  oldT.run('onOpen()');
  assert.equal(oldT.toasts.at(-1).title, '새 계정으로 옮겨진 칠팔이');
  // 새 코드는 낼 수 없다(먼저 옮기기 취소)
  assert.deepEqual(oldT.ho({ action: 'moveCode' }), { ok: false, error: 'moved' });
  // 옮기기 취소(7일 안): 옛 서버가 다시 보통으로
  const cancel = oldT.ho({ action: 'moveCancel' });
  assert.equal(cancel.ok, true);
  assert.equal(cancel.move.moved, null);
  assert.equal(plain(oldT.run(`listClasses('${K}')`)).ok, true);
  assert.equal(poll(oldT, BOARD_TOKEN, 57).moved, undefined);
});

test('옮기기 취소는 7일 안만', () => {
  const { oldT, newT } = servers();
  const code = oldT.ho({ action: 'moveCode' }).code;
  newT.ho({ action: 'moveTake', code });
  oldT.run(`Date.now = () => ${Date.now() + 8 * 86400000}`);
  assert.deepEqual(oldT.ho({ action: 'moveCancel' }), { ok: false, error: 'too_late' });
  assert.ok(oldT.props.MOVED_TO);
});

test('이전 코드 수명 (서버): 30분 지나면 expired, 다시 내면 이전 코드는 bad_code, 틀린 코드 21번이면 코드를 버린다', () => {
  const { oldT, newT } = servers();
  const first = oldT.ho({ action: 'moveCode' }).code;
  const second = oldT.ho({ action: 'moveCode' }).code;
  assert.notEqual(first, second);
  assert.equal(newT.ho({ action: 'movePeek', code: first }).error, 'move_bad_code');
  assert.equal(newT.ho({ action: 'movePeek', code: second }).ok, true);
  oldT.run(`Date.now = () => ${Date.now() + 31 * 60000}`);
  assert.equal(newT.ho({ action: 'movePeek', code: second }).error, 'move_expired');
  assert.equal(oldT.ho({ action: 'state' }).state.move.code.state, 'expired');

  const { oldT: o2, newT: n2 } = servers();
  const good = o2.ho({ action: 'moveCode' }).code;
  const wrong = good.slice(0, -1) + (good.endsWith('A') ? 'B' : 'A');
  for (let i = 0; i < 20; i++) assert.equal(n2.ho({ action: 'movePeek', code: wrong }).error, 'move_bad_code');
  assert.ok(o2.props.HANDOVER_CODE, '20번까지는 코드를 둔다');
  n2.ho({ action: 'movePeek', code: wrong });
  assert.equal(o2.props.HANDOVER_CODE, undefined, '21번째에 코드를 버린다');
  assert.equal(n2.ho({ action: 'movePeek', code: good }).error, 'move_bad_code');
});

test('가져오기 실패 (표): 이미 쓰던 새 시트는 take 전에 묻고, 자기 코드·닿지 않음·옛 버전·웹앱 미배포는 아무것도 바꾸지 않는다', () => {
  // 덮어쓰기 확인: take 전에 묻는다(코드는 그대로 wait)
  const used = servers({ newSheets: [fakeSheet('학생', { header: HEAD_S, data: [['3', '3', '1', '가명넷', '']] }), fakeSheet('호출', { header: callHeader() })], newProps: { TEACHER_KEY: TEST_TEACHER_KEY.replace('t', 'T') } });
  const code = used.oldT.ho({ action: 'moveCode' }).code;
  const peek = used.newT.ho({ action: 'movePeek', code });
  assert.match(peek.confirmText, /학생 명단 1명/);
  const ask = used.newT.ho({ action: 'moveTake', code });
  assert.equal(ask.error, 'confirm_overwrite');
  assert.equal(JSON.parse(used.oldT.props.HANDOVER_CODE).state, 'wait', '묻기만 하고 가져가지 않았다');
  assert.equal(used.newT.ho({ action: 'moveTake', code, confirm: true }).ok, true);

  // 자기 코드
  const self = servers();
  const own = self.oldT.ho({ action: 'moveCode' }).code;
  assert.equal(plain(self.oldT.sandbox.handoverRun({ action: 'movePeek', code: own })).error, 'move_same_server');

  // 닿지 않음
  const down = servers();
  const c3 = down.oldT.ho({ action: 'moveCode' }).code;
  down.net.down = true;
  const r3 = down.newT.ho({ action: 'movePeek', code: c3 });
  assert.equal(r3.error, 'move_unreachable');
  assert.match(r3.message, /닿지 못했습니다/);

  // 모양이 틀린 코드
  assert.equal(servers().newT.ho({ action: 'movePeek', code: 'https://example.com/#mv=x' }).error, 'move_bad_code');

  // 옛 버전(옮기기를 모르는 doPost는 bad_request)
  const old = servers();
  const c4 = old.oldT.ho({ action: 'moveCode' }).code;
  old.oldT.run("handoverPost_ = () => ({ ok: false, error: 'bad_request' })");
  assert.equal(old.newT.ho({ action: 'movePeek', code: c4 }).error, 'move_old_server');
});

test('done을 놓치면: 새 시트에는 들어왔고 옛 서버는 옮김 상태가 아니다. moveDone으로 다시 알리면 옮김 상태', () => {
  const { oldT, newT } = servers();
  const code = oldT.ho({ action: 'moveCode' }).code;
  oldT.run('handoverListcheck_ = () => false'); // 옛 서버가 새 주소를 확인하지 못했다
  const take = newT.ho({ action: 'moveTake', code });
  assert.equal(take.ok, true);
  assert.equal(take.done, false);
  assert.ok(take.doneError);
  assert.equal(oldT.props.MOVED_TO, undefined);
  assert.equal(oldT.ho({ action: 'state' }).state.move.code.state, 'taken');
  oldT.run(`handoverListcheck_ = (url, n) => directoryLink_.isListcheckOk(String(UrlFetchApp.fetch(directoryLink_.listcheckUrl(url, n)).getContentText()), n)`);
  assert.deepEqual(newT.ho({ action: 'moveDone', code }), { ok: true, done: true });
  assert.equal(JSON.parse(oldT.props.MOVED_TO).to, NEW_URL);
});

test('doPost handover: 모양이 틀리면 bad_request, 다른 주소로 done하면 bad_to (확인값을 본 뒤에만 옮김 상태)', () => {
  const { oldT, newT } = servers();
  const secret = oldT.ho({ action: 'moveCode' }).code.split('#mv=')[1];
  assert.deepEqual(oldT.post({ action: 'handover', step: 'peek', s: 'short' }), { ok: false, error: 'bad_request' });
  assert.deepEqual(oldT.post({ action: 'handover', step: 'jump', s: secret }), { ok: false, error: 'bad_request' });
  assert.deepEqual(oldT.post({ action: 'handover', step: 'take', s: secret, to: 'https://example.com/exec' }), { ok: false, error: 'bad_to' });
  assert.equal(oldT.post({ action: 'handover', step: 'take', s: secret, to: NEW_URL }).ok, true);
  const other = fakeUrl('X');
  assert.deepEqual(oldT.post({ action: 'handover', step: 'done', s: secret, to: other, n: 'f'.repeat(32) }), { ok: false, error: 'bad_to' });
  // 새 서버가 확인값을 들고 있지 않으면(다른 사람이 done을 보냄) 옮김 상태가 되지 않는다
  assert.deepEqual(oldT.post({ action: 'handover', step: 'done', s: secret, to: NEW_URL, n: 'f'.repeat(32) }), { ok: false, error: 'not_confirmed' });
  assert.equal(oldT.props.MOVED_TO, undefined);
  newT.run(`directoryNonceWrite_('${'f'.repeat(32)}')`);
  assert.deepEqual(oldT.post({ action: 'handover', step: 'done', s: secret, to: NEW_URL, n: 'f'.repeat(32) }), { ok: true });
  assert.ok(oldT.props.MOVED_TO);
});

test('boardKnow: 토큰 평문이 없는 서버는 not_ready, 10분에 60번 넘으면 busy, 토큰은 응답에 없다', () => {
  const { oldT } = servers();
  const n = 'a'.repeat(32);
  const p = hmacHex(BOARD_TOKEN, `chilpari-know|board|${OLD_URL}|${n}`);
  const ok = oldT.post({ action: 'boardKnow', n, p });
  assert.equal(ok.ok, true);
  assert.ok(!JSON.stringify(ok).includes(BOARD_TOKEN));
  for (let i = 0; i < 59; i++) oldT.post({ action: 'boardKnow', n, p });
  assert.deepEqual(oldT.post({ action: 'boardKnow', n, p }), { ok: false, error: 'busy' });
  delete oldT.cache.BOARD_KNOW;
  delete oldT.props.BOARD_TOKEN;
  assert.deepEqual(oldT.post({ action: 'boardKnow', n, p }), { ok: false, error: 'not_ready' });
});

test('doPost action은 7개: 나머지는 bad_request', () => {
  const { oldT } = servers();
  const src = plain(oldT.run('handlePost_.toString()'));
  const actions = [...src.matchAll(/body\.action === '(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(actions, ['boardPoll', 'boardReport', 'pairClasses', 'pairStart', 'pairClaim', 'handover', 'boardKnow']);
  for (const action of ['sendCall', 'moveTake', 'handoverRun', 'pairDecide']) assert.deepEqual(oldT.post({ action }), { ok: false, error: 'bad_request' }, action);
});

// ---------- 창 (HandoverPage.html, 가짜 DOM + 진짜 서버 함수) ----------
test('창: 옛 담당자 [이전 코드 만들기] → 새 시트 `쓰던 칠팔이 가져오기` > [이전 코드] → 미리보기 → [가져오기] → 옛 창에 옮긴 상태', async () => {
  const { oldT, newT } = servers();
  oldT.run('menuHandover()');
  const a = openDialog(oldT, oldT.dialogs.at(-1).output.content);
  await a.settle();
  assert.equal(a.els['v-home'].hidden, false);
  assert.equal(a.els['moved-banner'].hidden, true);
  a.els['go-move'].fire('click');
  assert.equal(a.els['v-move'].hidden, false);
  a.els['move-code-btn'].fire('click');
  await a.settle(() => a.els['move-code'].value !== '');
  const code = a.els['move-code'].value;
  assert.match(code, /#mv=[A-Za-z0-9_-]{32}$/);
  assert.equal(a.els['move-code-box'].hidden, false);
  assert.match(a.els['move-status'].textContent, /기다리는 중/);

  newT.sandbox.setupRun({ action: 'handover' });
  const b = openDialog(newT, newT.dialogs.at(-1).output.content);
  await b.settle();
  assert.equal(b.els['v-restore'].hidden, false);
  assert.equal(b.els['r-code'].hidden, true, '처음에는 고르기만');
  b.els['pick-code'].fire('click');
  assert.equal(b.els['r-code'].hidden, false);
  assert.equal(b.els['limits'].hidden, true, '백업 파일 안내는 이전 코드에 보이지 않는다');
  b.els['code-input'].value = '  ' + code + '\n';
  b.els['code-btn'].fire('click');
  await b.settle(() => !b.els['r-preview'].hidden);
  assert.equal(b.els['pv-title'].textContent, '샘플중학교 칠팔이를 찾았습니다.');
  assert.equal(b.els['pv-confirm'].hidden, true);
  b.els['import-btn'].fire('click');
  await b.settle(() => !b.els['r-done'].hidden && b.els['done-dir'].textContent !== '');
  assert.equal(b.els['done-move'].hidden, false, b.els.message.textContent);
  assert.equal(b.els['done-retry'].hidden, true);
  assert.match(b.els['done-dir'].textContent, /학교 목록의 이 학교 주소/);
  assert.equal(JSON.parse(oldT.props.MOVED_TO).to, NEW_URL);
  b.els['link-btn'].fire('click');
  await b.settle(() => b.els.link.value !== '');
  assert.equal(b.els.link.value, NEW_URL + '?page=teacher&k=' + TEST_TEACHER_KEY, '같은 열쇠, 새 주소');

  // 옛 담당자가 창을 다시 열면 옮긴 상태
  oldT.run('menuHandover()');
  const c = openDialog(oldT, oldT.dialogs.at(-1).output.content);
  await c.settle();
  assert.equal(c.els['moved-banner'].hidden, false);
  c.els['go-moved'].fire('click');
  assert.equal(c.els['move-moved'].hidden, false);
  assert.equal(c.els['moved-to'].textContent, NEW_URL);
  assert.equal(c.els['moved-cancel-box'].hidden, false);
});

test('창: 틀린 이전 코드는 이 창에 알리고 미리보기를 열지 않는다', async () => {
  const { newT } = servers();
  newT.sandbox.setupRun({ action: 'handover' });
  const b = openDialog(newT, newT.dialogs.at(-1).output.content);
  await b.settle();
  b.els['pick-code'].fire('click');
  b.els['code-input'].value = 'https://example.com/#mv=nope';
  b.els['code-btn'].fire('click');
  await b.settle(() => b.els.message.textContent !== '' && !/찾는 중/.test(b.els.message.textContent));
  assert.match(b.els.message.textContent, /이전 코드가 맞지 않습니다/);
  assert.equal(b.els['r-preview'].hidden, true);
});
