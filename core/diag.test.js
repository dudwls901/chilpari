import { test } from 'node:test';
import assert from 'node:assert/strict';
import { infoDiagText, createDiag, recordPoll, recordCall, responseStats, buildReport, serverApiLine, screenLine, MAX_SAMPLES } from './diag.js';

const AT = new Date(2026, 11, 14, 10, 50, 12).getTime(); // 기기 시간대의 10:50:12
const ENV = { now: AT, grade: 1, klass: 2, connected: true, failures: 0, soundOn: true, hasSynth: true, voiceLang: 'ko-KR' };
const U1 = '3f2b8c1e-9a4d-4e6f-8b7a-0c1d2e3f4a5b';
const U2 = '11111111-2222-4333-8444-555555555555';
const TOKEN = U1.replaceAll('-', '') + U2.replaceAll('-', ''); // 시험용 값

test('폴링 성공과 실패를 기록한다', () => {
  let d = createDiag();
  d = recordPoll(d, { ok: true, at: AT - 3000, ms: 1800 });
  d = recordPoll(d, { ok: false, at: AT - 1000, ms: 500, error: 'bad_token' });
  assert.equal(d.okCount, 1);
  assert.equal(d.failCount, 1);
  assert.deepEqual(d.lastOk, { at: AT - 3000, ms: 1800 });
  assert.deepEqual(d.lastFail, { at: AT - 1000, error: 'bad_token' });
  assert.deepEqual(d.samples, [1800, 500]);
});

test('원본은 바꾸지 않는다', () => {
  const d = createDiag();
  recordPoll(d, { ok: true, at: AT, ms: 1000 });
  recordCall(d, 'a'.repeat(32));
  assert.deepEqual(d, createDiag());
});

test('응답 시간은 최근 20번만 기억한다', () => {
  let d = createDiag();
  for (let i = 1; i <= 25; i++) d = recordPoll(d, { ok: true, at: AT, ms: i * 100 });
  assert.equal(d.samples.length, MAX_SAMPLES);
  assert.equal(d.samples[0], 600);
  assert.equal(d.okCount, 25);
});

test('응답 시간 통계', () => {
  let d = createDiag();
  assert.deepEqual(responseStats(d), { count: 0, avg: null, max: null });
  d = recordPoll(d, { ok: true, at: AT, ms: 1000 });
  d = recordPoll(d, { ok: true, at: AT, ms: 3000 });
  assert.deepEqual(responseStats(d), { count: 2, avg: 2000, max: 3000 });
});

test('시간이 이상한 값이면 응답 시간 기록에서 뺀다', () => {
  let d = createDiag();
  for (const ms of [NaN, -5, undefined, 'x', Infinity]) d = recordPoll(d, { ok: true, at: AT, ms });
  assert.deepEqual(d.samples, []);
  assert.equal(d.okCount, 5);
});

test('오류는 소문자 코드만 남기고 그 밖의 글은 unknown으로 바꾼다', () => {
  const codes = [['bad_token', 'bad_token'], ['network', 'network'], ['서버 오류: 별하율', 'unknown'], ['Error: x', 'unknown'], [undefined, 'unknown'], [`token ${TOKEN}`, 'unknown']];
  for (const [input, expected] of codes) assert.equal(recordPoll(createDiag(), { ok: false, at: AT, ms: 1, error: input }).lastFail.error, expected);
});

test('수신 호출ID는 앞 8자만 남긴다', () => {
  assert.equal(recordCall(createDiag(), '0123456789abcdef0123456789abcdef').lastCallId, '01234567');
  assert.equal(recordCall(createDiag(), '').lastCallId, null);
  assert.equal(recordCall(createDiag(), 5).lastCallId, null);
});

test('리포트: 정상 상태', () => {
  let d = createDiag();
  d = recordPoll(d, { ok: true, at: AT - 3000, ms: 1800 });
  d = recordPoll(d, { ok: true, at: AT, ms: 2200 });
  d = recordCall(d, 'abcdef0123456789abcdef0123456789');
  assert.equal(buildReport(d, ENV), [
    '칠팔이 웹 보드 진단 리포트',
    '시각: 10:50:12',
    '반: 1학년 2반',
    '연결: 연결됨 (연속 실패 0번)',
    '마지막 성공: 10:50:12, 응답 2.2초',
    '마지막 실패: 없음',
    '응답 시간(최근 2번): 평균 2.0초, 최대 2.2초',
    '폴링 횟수: 성공 2번, 실패 0번',
    '마지막 수신 호출ID: abcdef01',
    '소리: 켜짐',
    '음성 엔진: 있음',
    '한국어 기기 음성: 있음 (ko-KR)',
    '급식·일정: 아직 확인 전',
  ].join('\n'));
});

test('리포트: 아무 기록도 없고 소리·음성이 없을 때', () => {
  const r = buildReport(createDiag(), { ...ENV, connected: false, failures: 3, soundOn: false, hasSynth: false, voiceLang: null, grade: null, klass: null });
  assert.match(r, /반: 설정 없음/);
  assert.match(r, /연결: 끊김 \(연속 실패 3번\)/);
  assert.match(r, /마지막 성공: 없음/);
  assert.match(r, /응답 시간\(최근 0번\): 기록 없음/);
  assert.match(r, /마지막 수신 호출ID: 없음/);
  assert.match(r, /소리: 꺼짐/);
  assert.match(r, /음성 엔진: 없음/);
  assert.match(r, /한국어 기기 음성: 없음 \(알림음만 낸다\)/);
});

test('리포트에는 연결 코드·토큰·학생 이름·메시지·장소가 들어가지 않는다 (허용 목록만 읽는다)', () => {
  let d = createDiag();
  d = recordPoll(d, { ok: false, at: AT, ms: 10, error: `오류 ${TOKEN} 별하율` });
  d = recordCall(d, 'abcdef0123456789abcdef0123456789');
  // 기록·환경에 엉뚱한 필드가 섞여 들어와도 리포트에 나오지 않는다
  const dirty = { ...d, token: TOKEN, name: '별하율', message: '준비물', place: '과학실', calls: [{ name: '봄지아' }] };
  const env = { ...ENV, token: TOKEN, code: `https://script.google.com/macros/s/EXAMPLE/exec#${TOKEN}`, name: '별하율', voiceLang: 'ko-KR', voiceName: '별하율 음성' };
  const r = buildReport(dirty, env);
  for (const secret of [TOKEN, U1, 'script.google.com', '별하율', '봄지아', '준비물', '과학실', 'exec#']) assert.ok(!r.includes(secret), `리포트에 ${secret}이(가) 있다`);
  assert.ok(!/[0-9a-f]{32}/.test(r), '32자 이상의 16진수가 없다');
});

test('음성 언어 코드가 이상하면 물음표로 바꾼다 (이름이 든 값이 새지 않게)', () => {
  assert.match(buildReport(createDiag(), { ...ENV, voiceLang: '별하율 음성' }), /있음 \(\?\)/);
});

test('리포트: 시간표 상태 한 줄 (env.timetable이 있을 때만)', () => {
  assert.ok(!buildReport(createDiag(), ENV).includes('시간표'), '값을 안 주면 줄이 없다');
  for (const [t, want] of [
    [{ status: 'ok', code: null }, '표시 중'],
    [{ status: 'ok', code: null, source: 'operator' }, '표시 중 (개발자 공용 키로 가져옴)'],
    [{ status: 'ok', code: null, source: 'school' }, '표시 중 (학교 인증키로 가져옴)'],
    [{ status: 'ok', code: null, source: '별하율' }, '표시 중'],
    [{ status: 'empty', code: null, source: 'operator' }, '내용 없음 (이번 주 데이터 없음) (개발자 공용 키로 가져옴)'],
    [{ status: 'none', code: null }, '설정 없음 (학년·반 확인 불가)'],
    [{ status: 'unsupported', code: null }, '학교급 미지원'],
    [{ status: 'no_key', code: null }, '학교 등록 필요 (시트 메뉴 `처음 설정`의 학교 등록. 인증키는 보통 필요 없음)'],
    [{ status: 'empty', code: null }, '내용 없음 (이번 주 데이터 없음)'],
    [{ status: 'error', code: 'ERROR-336' }, '오류 (ERROR-336)'],
    [{ status: 'error', code: null }, '오류'],
    [{ status: 'error', code: '별하율 ERROR' }, '오류'],
    [null, '확인 못 함 (NEIS 설정이 없거나 아직 받지 못함)'],
    [{ status: 'weird' }, '확인 못 함 (NEIS 설정이 없거나 아직 받지 못함)'],
  ]) {
    const r = buildReport(createDiag(), { ...ENV, timetable: t });
    assert.ok(r.split('\n').includes(`시간표: ${want}`), `${JSON.stringify(t)} -> ${want}`);
  }
});

test('급식·일정 줄: 상태 종류마다 정해진 문구만 나온다 (표)', () => {
  const rows = [
    [undefined, '아직 확인 전'],
    [null, '아직 확인 전'],
    [{ kind: 'weird' }, '아직 확인 전'],
    [{ kind: 'shown' }, '표시 중'],
    [{ kind: 'not_configured' }, '서버에 학교 설정 없음 (시트 메뉴 `처음 설정`의 학교 등록)'],
    [{ kind: 'server_error', code: 'bad_token' }, '서버가 오류 응답 (bad_token)'],
    [{ kind: 'server_error', code: `x ${TOKEN}` }, '서버가 오류 응답 (unknown)'],
    [{ kind: 'server_error' }, '서버가 오류 응답 (unknown)'],
    [{ kind: 'network' }, '요청 실패 (통신)'],
    [{ kind: 'no_token' }, '토큰 없음 (연결 코드를 확인)'],
    [{ kind: 'empty', meals: 'empty', events: 'error' }, '받았으나 오늘 표시할 내용 없음 (급식 자료 없음, 일정 오류)'],
    [{ kind: 'empty', meals: TOKEN, events: undefined }, '받았으나 오늘 표시할 내용 없음 (급식 ?, 일정 ?)'],
  ];
  for (const [state, want] of rows) assert.equal(infoDiagText(state), want, JSON.stringify(state));
});

test('리포트: 급식·일정 줄이 마지막에 붙고 토큰은 들어가지 않는다', () => {
  const r = buildReport(createDiag(), { ...ENV, info: { kind: 'server_error', code: 'bad_token', token: TOKEN } });
  assert.equal(r.split('\n').at(-1), '급식·일정: 서버가 오류 응답 (bad_token)');
  assert.ok(!r.includes(TOKEN));
});

// 학교 서버 API 버전 줄 (docs/design-auto-update.md 6장): 진단 화면에만 보인다
for (const [name, api, need, want] of [
  ['아직 모름', null, 1, '학교 서버 버전: 확인 전'],
  ['같은 버전', 1, 1, '학교 서버 버전: API 1'],
  ['서버가 더 새', 2, 1, '학교 서버 버전: API 2'],
  ['서버가 낮음', 0, 1, '학교 서버 버전: API 0 (이 화면은 1 이상 필요). 학교 서버 업데이트가 필요합니다. 학교 관리자에게 알려 주세요'],
  ['모양이 틀림', '2', 1, '학교 서버 버전: 확인 전'],
  ['음수', -1, 1, '학교 서버 버전: 확인 전'],
]) {
  test(`serverApiLine: ${name}`, () => assert.equal(serverApiLine(api, need), want));
}

test('buildReport: serverApi를 주면 맨 끝에 서버 버전 줄, 주지 않으면 없다', () => {
  assert.ok(!buildReport(createDiag(), ENV).includes('학교 서버 버전'));
  assert.equal(buildReport(createDiag(), { ...ENV, serverApi: 1 }).split('\n').at(-1), '학교 서버 버전: API 1');
});

test('screenLine: 껍데기가 고른 화면 코드를 고정 문구로 보인다', () => {
  const table = [
    [undefined, '화면 코드: 확인 전'],
    [null, '화면 코드: 확인 전'],
    [{ source: 'remote', reason: '', version: '0.2.0' }, '화면 코드: 공개 페이지 0.2.0'],
    [{ source: 'builtin', reason: 'timeout', version: '0.1.0' }, '화면 코드: 학교 서버 내장본 0.1.0 (시간 초과)'],
    [{ source: 'builtin', reason: 'off', version: '0.1.0' }, '화면 코드: 학교 서버 내장본 0.1.0 (관리자가 자동 업데이트를 끔)'],
    [{ source: 'builtin', reason: '<b>x</b>', version: '<i>' }, '화면 코드: 학교 서버 내장본 ? (확인 실패)'],
    [{ source: 'builtin', reason: 'toString', version: '0.1.0' }, '화면 코드: 학교 서버 내장본 0.1.0 (확인 실패)'],
    [{ source: 'x' }, '화면 코드: 확인 전'],
  ];
  for (const [screen, want] of table) assert.equal(screenLine(screen), want, JSON.stringify(screen));
  assert.equal(buildReport(createDiag(), { ...ENV, screen: null }).split('\n').at(-1), '화면 코드: 확인 전');
});
