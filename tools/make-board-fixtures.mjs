// Kotlin 쪽 통신·보고 로직(안드로이드 서비스)이 core/와 어긋나지 않게, core/를 실행해 입력과 기대 출력을 JSON으로 뽑는다 (이슈 #54, docs/spec-poc2.md 3-6).
// 사용:
//   node tools/make-board-fixtures.mjs          android/app/src/test/resources/contract/*.json을 쓴다 (npm run make:fixtures)
//   node tools/make-board-fixtures.mjs --check  디스크의 파일이 이 스크립트의 결과와 같은지만 검사한다 (npm test에서도 시험한다)
//
// 결정적이다: 시각은 고정한 상수, 무작위는 seed로 정한다. 기대 출력은 손으로 쓰지 않고 core/ 함수를 불러 얻는다.
// 이름은 core/pseudonym.js가 만든 가명 목록에서만 읽는다. 연결 코드·토큰은 시험용 가짜 값이다(저장소에는 진짜 주소·토큰을 두지 않는다).
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { generateRoster } from '../core/pseudonym.js';
import { makeToken, makeConnectionCode, parseConnectionCode, maskConnectionCode } from '../core/token.js';
import { validatePollArgs } from '../core/poll.js';
import { validNoticeRev } from '../core/notice.js';
import { nextPollDelayMs } from '../core/board-ui.js';
import { createQueue, receive, clockOffsetMs, reportPolicy } from '../core/board-queue.js';
import { createHmac } from 'node:crypto';
import { knowMessage, answerKnow, movedPollResponse } from '../core/handover-move.js';
import { isWebAppUrl } from '../core/directory-link.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CONTRACT_DIR = join(ROOT, 'android', 'app', 'src', 'test', 'resources', 'contract');

// ---------- 고정 입력 ----------
export const T0_ISO = '2026-12-10T09:00:00.000Z'; // 모든 시각의 기준 (고정)
const T0 = Date.parse(T0_ISO);
const iso = (ms) => new Date(ms).toISOString();

// 시험용 가짜 토큰: 가짜 UUID 두 개를 이은 것. 서버 주소도 자리표시다.
const FAKE_UUID_A = ['3f2b8c1e', '9a4d', '4e6f', '8b7a', '0c1d2e3f4a5b'].join('-');
const FAKE_UUID_B = ['11111111', '2222', '4333', '8444', '555555555555'].join('-');
export const FAKE_TOKEN = makeToken(FAKE_UUID_A, FAKE_UUID_B);
export const FAKE_URL = ['https:/', 'script.google.com', 'macros', 's', 'EXAMPLE', 'exec'].join('/');

// 가명 이름: core/pseudonym.js가 만든 1학년 2반 명단에서만 가져온다.
export const PSEUDONYM_OPTIONS = { classCount: 6, perClass: 4, seed: 782 };
export function pseudonymNames() {
  return generateRoster(PSEUDONYM_OPTIONS).filter((r) => r.grade === 1 && r.class === 2).map((r) => r.name);
}

const NAMES = pseudonymNames();
const call = (seq, patch = {}) => ({ id: `call-${seq}`, seq, type: 'STUDENT', number: seq, name: NAMES[(seq - 1) % NAMES.length], expiresAt: iso(T0 + 600000), ...patch });

const fixture = (source, description, body) => ({ source, description, ...body });

// ---------- connection-code ----------
function connectionCode() {
  const code = makeConnectionCode(FAKE_URL, FAKE_TOKEN);
  const parse = [
    ['맞는 코드', code],
    ['앞뒤 공백 허용', `  ${code}\n`],
    ['빈 값', ''],
    ['#이 없음', FAKE_URL],
    ['토큰이 짧음', `${FAKE_URL}#abc`],
    ['토큰이 64자 16진수가 아님', `${FAKE_URL}#${'g'.repeat(64)}`],
    ['http 주소', `http://example.invalid/x#${FAKE_TOKEN}`],
    ['주소 안에 공백', `https://a b/x#${FAKE_TOKEN}`],
  ].map(([title, input]) => ({ title, input, expected: parseConnectionCode(input) }));
  const mask = [
    ['맞는 코드는 토큰 앞 4자만 보인다', code],
    ['틀린 코드', 'not-a-code'],
    ['빈 값', ''],
  ].map(([title, input]) => ({ title, input, expected: maskConnectionCode(input) }));
  return fixture('core/token.js', '연결 코드 읽기(parse)와 가린 표시(mask). 토큰은 시험용 가짜 값', { parse, mask });
}

// ---------- poll-args ----------
// 입력에 없는 키는 undefined로 넘긴다.
function pollArgs() {
  const cases = [
    ['정상', { grade: 1, class: 2, cursor: 5 }],
    ['글자로 온 숫자', { grade: '1', class: '2', cursor: '5' }],
    ['커서 없음은 0', { grade: 1, class: 2 }],
    ['커서 null은 0', { grade: 1, class: 2, cursor: null }],
    ['커서 빈 글은 0', { grade: 1, class: 2, cursor: '' }],
    ['학년 0', { grade: 0, class: 2, cursor: 0 }],
    ['반이 글자', { grade: 1, class: '가', cursor: 0 }],
    ['학년 없음', { class: 2, cursor: 0 }],
    ['커서가 음수', { grade: 1, class: 2, cursor: -1 }],
    ['커서가 소수', { grade: 1, class: 2, cursor: 1.5 }],
    ['커서가 글자', { grade: 1, class: 2, cursor: 'abc' }],
  ].map(([title, input]) => ({ title, input, expected: validatePollArgs(input.grade, input.class, input.cursor) }));
  return fixture('core/poll.js', '보드 폴링 인자 검사(validatePollArgs). 입력에 없는 키는 undefined', { cases });
}

// ---------- backoff ----------
function backoff() {
  const cases = [
    ['빠른 응답은 나머지만 기다린다', { startedAt: 0, finishedAt: 1000, intervalSec: 3, failures: 0 }],
    ['느린 응답은 곧바로(0)', { startedAt: 0, finishedAt: 3057, intervalSec: 3, failures: 0 }],
    ['응답이 간격과 같으면 0', { startedAt: 0, finishedAt: 3000, intervalSec: 3, failures: 0 }],
    ['실패 1번: 3초', { startedAt: 0, finishedAt: 100, intervalSec: 3, failures: 1 }],
    ['실패 2번: 6초', { startedAt: 0, finishedAt: 100, intervalSec: 3, failures: 2 }],
    ['실패 3번: 12초', { startedAt: 0, finishedAt: 100, intervalSec: 3, failures: 3 }],
    ['실패 4번: 24초', { startedAt: 0, finishedAt: 100, intervalSec: 3, failures: 4 }],
    ['실패가 아주 많아도 24초에서 멈춘다', { startedAt: 0, finishedAt: 100, intervalSec: 3, failures: 50 }],
    ['간격이 길면 30초에서 멈춘다', { startedAt: 0, finishedAt: 0, intervalSec: 20, failures: 3 }],
  ].map(([title, input]) => ({ title, input, expectedMs: nextPollDelayMs(input) }));
  return fixture('core/board-ui.js', '다음 폴링까지 기다릴 시간(nextPollDelayMs): 성공 간격과 연속 실패 3·6·12·24초', { cases });
}

// ---------- time-offset ----------
function timeOffset() {
  const offsets = [
    ['서버가 5초 빠르다', iso(T0 + 5000), T0],
    ['서버가 2초 느리다', iso(T0 - 2000), T0],
    ['같다', iso(T0), T0],
    ['이상한 값이면 0', 'not-a-time', T0],
    ['없으면 0', null, T0],
  ].map(([title, serverTime, deviceNowMs]) => ({ title, input: { serverTime, deviceNowMs }, expectedOffsetMs: clockOffsetMs(serverTime ?? undefined, deviceNowMs) }));
  // 기기 시계가 틀려도(앞서거나 뒤처져도) 서버 시각 기준의 만료 판단이 같다: 판단에는 "기기 시각 + 차이"를 쓴다.
  const serverNow = T0 + 60000;
  const skews = [['기기 시계가 정확하다', 0], ['기기 시계가 10분 느리다', -600000], ['기기 시계가 10분 빠르다', 600000]];
  const expiries = [['만료 1ms 전', serverNow + 1], ['만료 정각', serverNow], ['만료 1ms 뒤', serverNow - 1]];
  const judgement = [];
  for (const [skewName, skew] of skews) {
    for (const [expName, expiresAtMs] of expiries) {
      const deviceNowMs = serverNow + skew;
      const offset = clockOffsetMs(iso(serverNow), deviceNowMs);
      const c = call(1, { expiresAt: iso(expiresAtMs) });
      const received = receive(createQueue(), [c], deviceNowMs + offset).received;
      judgement.push({ title: `${skewName}, ${expName}`, input: { serverTime: iso(serverNow), deviceNowMs, expiresAt: c.expiresAt }, expectedOffsetMs: offset, expectedReceive: received.length === 1 });
    }
  }
  return fixture('core/board-queue.js', '서버 시계와 기기 시계의 차이(clockOffsetMs)와, 그 차이를 더한 시각으로 하는 만료 판단', { offsets, judgement });
}

// ---------- expiry ----------
// 폴링 응답의 호출을 받는 규칙(receive): 만료된 호출·이미 본 호출·깨진 호출은 수신 보고 대상이 아니다.
function expiry() {
  const run = (lastShownSeq, batches) => {
    let state = createQueue(lastShownSeq);
    return batches.map((b) => {
      const r = receive(state, b.calls, b.nowMs);
      state = r.state;
      return r.received;
    });
  };
  const defs = [
    ['여러 호출은 받은 순서대로 보고한다', 0, [{ nowMs: T0, calls: [call(2), call(1), call(3)] }]],
    ['같은 호출이 또 와도 한 번만 보고한다', 0, [{ nowMs: T0, calls: [call(1)] }, { nowMs: T0 + 3000, calls: [call(1), call(2)] }]],
    ['지난번에 띄운 순번 이하는 보고하지 않는다', 5, [{ nowMs: T0, calls: [call(4), call(5), call(6)] }]],
    ['만료된 호출은 보고하지 않지만 본 것으로는 친다', 0, [{ nowMs: T0, calls: [call(1, { expiresAt: iso(T0 - 1) }), call(2)] }, { nowMs: T0 + 1000, calls: [call(1)] }]],
    ['만료 정각은 아직 만료가 아니다', 0, [{ nowMs: T0, calls: [call(1, { expiresAt: iso(T0) })] }]],
    ['만료 1ms 뒤는 보고하지 않는다', 0, [{ nowMs: T0 + 1, calls: [call(1, { expiresAt: iso(T0) })] }]],
    ['만료 시각이 이상한 호출은 보고하지 않는다', 0, [{ nowMs: T0, calls: [call(1, { expiresAt: 'not-a-time' }), call(2)] }]],
    ['id가 없는 호출은 건너뛴다', 0, [{ nowMs: T0, calls: [{ seq: 1, expiresAt: iso(T0 + 1000) }, call(2)] }]],
    ['순번이 글자인 호출은 건너뛴다', 0, [{ nowMs: T0, calls: [{ id: 'call-x', seq: '1', expiresAt: iso(T0 + 1000) }, call(2)] }]],
    ['null 호출은 건너뛴다', 0, [{ nowMs: T0, calls: [null, call(2)] }]],
  ];
  const cases = defs.map(([title, lastShownSeq, batches]) => ({ title, input: { lastShownSeq, batches }, expectedReceived: run(lastShownSeq, batches) }));
  return fixture('core/board-queue.js', '폴링 응답의 호출을 받는 규칙(receive): batches를 차례로 받으며 배치마다 수신 보고할 호출 ID', { cases });
}

// ---------- report-policy ----------
function reportPolicyFixture() {
  const cases = [
    ['성공', { ok: true, status: 'BOARD_RECEIVED' }, 1],
    ['통신 실패(null)', null, 1],
    ['통신 실패, 2번째 시도', null, 2],
    ['통신 실패, 마지막 시도', null, 3],
    ['서버가 바쁨', { ok: false, error: 'busy' }, 2],
    ['서버가 바쁨, 마지막 시도', { ok: false, error: 'busy' }, 3],
    ['서버 오류', { ok: false, error: 'server_error' }, 1],
    ['서버 오류, 마지막 시도', { ok: false, error: 'server_error' }, 3],
    ['만료는 다시 보내도 같다', { ok: false, error: 'expired' }, 1],
    ['없는 호출', { ok: false, error: 'not_found' }, 1],
    ['연결 코드가 틀림', { ok: false, error: 'bad_token' }, 1],
    ['잘못된 요청', { ok: false, error: 'bad_request' }, 1],
    ['모르는 응답', { ok: false }, 1],
    ['성공이면 시도 횟수와 무관', { ok: true }, 3],
  ].map(([title, result, tries]) => ({ title, input: { result, tries }, expected: reportPolicy(result, tries) }));
  return fixture('core/board-queue.js', '보고 결과에 따른 다음 행동(reportPolicy, 최대 3번): done | retry | drop', { maxTries: 3, cases });
}

// ---------- notice-rev ----------
// 폴링 응답의 공지 번호(noticeRev) 검사: 영숫자 1~32자만 받고, 그 밖의 값(모양·길이·형)은 무시한다.
function noticeRev() {
  const cases = [
    ['짧은 값', 'a'],
    ['시각 36진수', 'mj8k3z1q'],
    ['대문자·숫자', 'AZaz09'],
    ['32자 정각', 'a'.repeat(32)],
    ['33자는 무시', 'a'.repeat(33)],
    ['빈 글은 무시', ''],
    ['공백이 있으면 무시', 'a b'],
    ['하이픈이 있으면 무시', 'a-b'],
    ['한글이 있으면 무시', '가나'],
    ['따옴표가 있으면 무시', "a'b"],
    ['줄바꿈이 붙으면 무시', 'a\n'],
    ['숫자 형은 무시', 5],
    ['null은 무시', null],
  ].map(([title, input]) => ({ title, input, expectedValid: validNoticeRev(input) }));
  return fixture('core/notice.js', '공지 번호 검사(validNoticeRev): 영숫자 1~32자만 받는다. 번호는 공지 글자가 아니다', { cases });
}

// ---------- board-know ----------
// 데이터 이전 ②(docs/design-handover.md 5-2): 칠판이 옮겨 갈 새 서버가 같은 토큰을 가졌는지 토큰을 보내지 않고 서로 확인한다.
// p = HMAC-SHA256(열쇠 = 토큰 16진수 글자의 UTF-8, 'chilpari-know|board|<새 주소>|<n>'), q는 'server'. 서버의 답(answerKnow)도 같이 뽑는다.
// 새 주소 모양: 구글 웹앱 배포 주소만(기관 계정의 /a/macros/<도메인>/ 포함). 앱은 이 모양이 아니면 따라가지 않는다
function boardKnow() {
  const hmacHex = (key, msg) => createHmac('sha256', Buffer.from(key, 'utf8')).update(msg, 'utf8').digest('hex');
  const NEW_URL = ['https:/', 'script.google.com', 'macros', 's', 'EXAMPLE-NEW', 'exec'].join('/');
  const ORG_URL = ['https:/', 'script.google.com', 'a', 'macros', 'school.example', 's', 'EXAMPLE-ORG', 'exec'].join('/');
  const OTHER_TOKEN = 'f'.repeat(64);
  const vectors = [
    ['기본', FAKE_TOKEN, NEW_URL, '0123456789abcdef0123456789abcdef'],
    ['기관 계정 주소', FAKE_TOKEN, ORG_URL, 'ffffffffffffffffffffffffffffffff'],
    ['다른 토큰', OTHER_TOKEN, NEW_URL, '00000000000000000000000000000000'],
  ].map(([title, token, url, n]) => {
    const boardMessage = knowMessage('board', url, n);
    const serverMessage = knowMessage('server', url, n);
    const p = hmacHex(token, boardMessage);
    const answer = answerKnow({ n, p, token, urls: [url], hmacHex });
    return { title, token, url, n, boardMessage, p, serverMessage, q: hmacHex(token, serverMessage), answer };
  });
  // 서버 토큰이 다르면 bad_proof
  const wrong = answerKnow({ n: vectors[0].n, p: vectors[0].p, token: OTHER_TOKEN, urls: [NEW_URL], hmacHex });
  const urls = [
    ['보통 계정', NEW_URL],
    ['기관 계정', ORG_URL],
    ['http는 아니다', NEW_URL.replace('https:', 'http:')],
    ['다른 사이트', 'https://example.com/macros/s/EXAMPLE-NEW/exec'],
    ['시험 주소(/dev)', NEW_URL.replace(/exec$/, 'dev')],
    ['물음표가 붙으면 아니다', NEW_URL + '?page=board'],
    ['빈 글', ''],
  ].map(([title, url]) => ({ title, url, expectedValid: isWebAppUrl(url) }));
  return fixture('core/handover-move.js', 'boardKnow 서로 확인(HMAC-SHA256)과 옮김 폴링 응답·새 주소 모양. 토큰은 시험용 가짜 값', {
    vectors,
    wrongToken: wrong,
    movedPoll: movedPollResponse(NEW_URL, 57),
    urls,
  });
}

// [파일 이름, 만드는 함수]
export const FIXTURE_FILES = [
  ['connection-code.json', connectionCode],
  ['poll-args.json', pollArgs],
  ['backoff.json', backoff],
  ['time-offset.json', timeOffset],
  ['expiry.json', expiry],
  ['report-policy.json', reportPolicyFixture],
  ['notice-rev.json', noticeRev],
  ['board-know.json', boardKnow],
];

export function buildFixtures() {
  return FIXTURE_FILES.map(([file, make]) => ({ file, text: JSON.stringify(make(), null, 2) + '\n' }));
}

function main() {
  const fixtures = buildFixtures();
  if (process.argv.includes('--check')) {
    const stale = fixtures.filter((f) => {
      const p = join(CONTRACT_DIR, f.file);
      return !existsSync(p) || readFileSync(p, 'utf8') !== f.text;
    });
    if (stale.length === 0) { console.log('계약 픽스처 일치'); return; }
    console.error(`${stale.map((s) => s.file).join(', ')}가 tools/make-board-fixtures.mjs의 결과와 다릅니다. \`npm run make:fixtures\`로 다시 만들어 커밋하세요.`);
    process.exit(1);
  }
  mkdirSync(CONTRACT_DIR, { recursive: true });
  for (const f of fixtures) {
    writeFileSync(join(CONTRACT_DIR, f.file), f.text);
    console.log(`생성: android/app/src/test/resources/contract/${f.file}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
