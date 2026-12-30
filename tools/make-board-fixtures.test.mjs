// 계약 픽스처 생성기(tools/make-board-fixtures.mjs) 시험 (이슈 #54): 결정성, 디스크와 일치, 가명만 포함, core/ 시험의 대표 사례가 빠짐없이 들어 있음.
// 디스크와 다르면 `npm run make:fixtures`로 다시 만든다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildFixtures, FIXTURE_FILES, CONTRACT_DIR, FAKE_TOKEN, FAKE_URL, pseudonymNames } from './make-board-fixtures.mjs';

const built = buildFixtures();
const byFile = Object.fromEntries(built.map((f) => [f.file, JSON.parse(f.text)]));

test('생성은 결정적이다: 두 번 만들어도 글자가 같다', () => {
  const again = buildFixtures();
  assert.equal(built.length, 8);
  built.forEach((f, i) => assert.equal(f.text, again[i].text, `${f.file} 두 번 만든 결과가 같다`));
});

test('디스크의 파일과 같다 (다르면 npm run make:fixtures)', () => {
  for (const f of built) assert.equal(readFileSync(join(CONTRACT_DIR, f.file), 'utf8'), f.text, `${f.file}이 디스크와 같다`);
});

test('contract/ 폴더에는 픽스처 7종만 있다', () => {
  assert.deepEqual(readdirSync(CONTRACT_DIR).sort(), FIXTURE_FILES.map(([f]) => f).sort());
});


// JSON 안의 모든 글자 값을 모은다
function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => strings(v, out));
  return out;
}

test('가명만 들어 있다: 호출의 이름은 core/pseudonym.js 명단에서만 온다', () => {
  const allowed = new Set(pseudonymNames());
  assert.ok(allowed.size >= 3, '가명 목록이 비어 있지 않다');
  let seen = 0;
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') {
      if (typeof v.name === 'string' && 'seq' in v) { seen++; assert.ok(allowed.has(v.name), `${v.name}은 가명 목록에 없다`); }
      Object.values(v).forEach(walk);
    }
  };
  Object.values(byFile).forEach(walk);
  assert.ok(seen > 10, '이름이 든 호출이 실제로 있다');
});

test('가명만 들어 있다: 주소·토큰은 시험용 가짜 값뿐이다', () => {
  const text = built.map((f) => f.text).join('\n');
  // board-know.json(데이터 이전 ②)의 새 주소는 EXAMPLE 자리표시 주소와 example 도메인뿐이다
  const KNOW_URLS = ['https://script.google.com/macros/s/EXAMPLE-NEW/exec', 'http://script.google.com/macros/s/EXAMPLE-NEW/exec', 'https://script.google.com/macros/s/EXAMPLE-NEW/dev', 'https://script.google.com/a/macros/school.example/s/EXAMPLE-ORG/exec', 'https://example.com/macros/s/EXAMPLE-NEW/exec'];
  for (const url of text.match(/https?:\/\/[A-Za-z0-9.\/:_-]*/g) ?? []) {
    assert.ok(FAKE_URL.startsWith(url) || ['https://a', 'http://example.invalid/x'].includes(url) || KNOW_URLS.includes(url), `알 수 없는 주소: ${url}`);
  }
  // 64자 16진수: 가짜 토큰과, board-know.json의 두 번째 가짜 토큰('f' 64개)·HMAC 결과(p·q, 토큰이 아니다)뿐이다
  const know = byFile['board-know.json'];
  const hmacs = new Set(know.vectors.flatMap((v) => [v.p, v.q]));
  const tokens = new Set((text.match(/[0-9a-f]{64}/g) ?? []).filter((x) => !hmacs.has(x)));
  assert.deepEqual([...tokens].sort(), [FAKE_TOKEN, 'f'.repeat(64)].sort(), '64자 16진수는 가짜 토큰 둘뿐이다');
  assert.ok(!/macros\/s\/(?!EXAMPLE)/.test(text), '진짜 배포 주소가 없다');
});

test('가명만 들어 있다: 사람 이름처럼 보이는 글자는 가명뿐이다', () => {
  const allowed = new Set(pseudonymNames());
  // 3글자 한글로만 된 값은 모두 가명 목록에 있어야 한다 (case 제목은 띄어쓰기·쉼표가 있어 해당하지 않는다)
  const threeSyllables = strings(Object.fromEntries(Object.entries(byFile).map(([k, v]) => [k, stripTitles(v)]))).filter((s) => /^[가-힣]{3}$/.test(s));
  for (const s of threeSyllables) assert.ok(allowed.has(s), `${s}는 가명 목록에 없다`);
});

// title과 description은 설명글이라 이름 검사에서 뺀다
function stripTitles(v) {
  if (Array.isArray(v)) return v.map(stripTitles);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'title' && k !== 'description').map(([k, x]) => [k, stripTitles(x)]));
  return v;
}

const titles = (cases) => cases.map((c) => c.title);

test('모든 픽스처에 출처와 설명이 있고 case 제목이 겹치지 않는다', () => {
  for (const [file, fx] of Object.entries(byFile)) {
    assert.match(fx.source, /^core\/[a-z-]+\.js$/, file);
    assert.ok(fx.description.length > 5, file);
    for (const key of ['cases', 'parse', 'mask', 'offsets', 'judgement']) {
      if (fx[key]) assert.equal(new Set(titles(fx[key])).size, fx[key].length, `${file}.${key} 제목이 겹친다`);
    }
  }
});

// 대표 사례: core/ 시험이 다루는 것. 하나라도 빠지면 Kotlin이 놓칠 규칙이 생긴다.
test('커버리지: connection-code', () => {
  const fx = byFile['connection-code.json'];
  const results = fx.parse.map((c) => c.expected);
  assert.ok(results.some((r) => r.ok === true && r.serverUrl === FAKE_URL && r.token === FAKE_TOKEN), '맞는 코드');
  assert.ok(fx.parse.filter((c) => c.expected.ok === false && c.expected.error === 'bad_code').length >= 6, '틀린 코드(#없음·토큰 짧음·형식·http·공백 …)');
  assert.ok(fx.parse.some((c) => c.input.startsWith(' ') && c.expected.ok), '앞뒤 공백 허용');
  assert.ok(fx.mask.some((c) => c.expected.includes('•') && c.expected.includes(FAKE_TOKEN.slice(0, 4)) && !c.expected.includes(FAKE_TOKEN.slice(4))), '가린 표시는 토큰 앞 4자만');
  assert.ok(fx.mask.some((c) => c.expected === '(올바르지 않은 코드)'), '틀린 코드의 가린 표시');
});

test('커버리지: poll-args', () => {
  const cases = byFile['poll-args.json'].cases;
  assert.ok(cases.length >= 10);
  assert.ok(cases.some((c) => c.expected.ok && typeof c.input.grade === 'string'), '글자로 온 숫자');
  assert.ok(cases.some((c) => c.expected.ok && !('cursor' in c.input) && c.expected.cursor === 0), '커서 없음');
  assert.ok(cases.some((c) => c.expected.ok && c.input.cursor === null), '커서 null');
  assert.ok(cases.filter((c) => !c.expected.ok).every((c) => c.expected.error === 'bad_request'));
  assert.ok(cases.filter((c) => !c.expected.ok).length >= 6, '거절 사례');
});

test('커버리지: backoff는 성공·실패 1~4번·상한(24초·30초)을 모두 포함한다', () => {
  const cases = byFile['backoff.json'].cases;
  const ms = (f, extra = {}) => cases.filter((c) => c.input.failures === f && (extra.intervalSec ?? 3) === c.input.intervalSec).map((c) => c.expectedMs);
  assert.deepEqual(ms(1), [3000]);
  assert.deepEqual(ms(2), [6000]);
  assert.deepEqual(ms(3), [12000]);
  assert.deepEqual(ms(4), [24000]);
  assert.deepEqual(ms(50), [24000]);
  assert.deepEqual(ms(3, { intervalSec: 20 }), [30000]);
  const success = cases.filter((c) => c.input.failures === 0).map((c) => c.expectedMs).sort((a, b) => a - b);
  assert.deepEqual(success, [0, 0, 2000]);
});

test('커버리지: time-offset은 서버 빠름·느림·이상한 값, 기기 시계 틀림 3종 × 만료 경계 3종', () => {
  const fx = byFile['time-offset.json'];
  const offs = fx.offsets.map((c) => c.expectedOffsetMs);
  assert.ok(offs.some((v) => v > 0) && offs.some((v) => v < 0) && offs.filter((v) => v === 0).length >= 3);
  assert.equal(fx.judgement.length, 9);
  // 기기 시계가 얼마나 틀렸든 같은 경계에서 같은 판단이 나온다
  const byBoundary = Object.groupBy(fx.judgement, (c) => c.title.split(', ')[1]);
  for (const [boundary, group] of Object.entries(byBoundary)) assert.equal(new Set(group.map((c) => c.expectedReceive)).size, 1, `${boundary}: 시계가 틀려도 판단이 같다`);
  assert.deepEqual(byBoundary['만료 1ms 전'].map((c) => c.expectedReceive), [true, true, true]);
  assert.deepEqual(byBoundary['만료 정각'].map((c) => c.expectedReceive), [true, true, true]);
  assert.deepEqual(byBoundary['만료 1ms 뒤'].map((c) => c.expectedReceive), [false, false, false]);
});

test('커버리지: expiry는 core/board-queue.js 받기 시험의 대표 사례를 담는다', () => {
  const cases = byFile['expiry.json'].cases;
  assert.ok(cases.length >= 10);
  const got = (title) => cases.find((c) => c.title === title)?.expectedReceived;
  assert.deepEqual(got('여러 호출은 받은 순서대로 보고한다'), [['call-2', 'call-1', 'call-3']]);
  assert.deepEqual(got('같은 호출이 또 와도 한 번만 보고한다'), [['call-1'], ['call-2']]);
  assert.deepEqual(got('지난번에 띄운 순번 이하는 보고하지 않는다'), [['call-6']]);
  assert.deepEqual(got('만료된 호출은 보고하지 않지만 본 것으로는 친다'), [['call-2'], []]);
  assert.deepEqual(got('만료 정각은 아직 만료가 아니다'), [['call-1']]);
  assert.deepEqual(got('만료 1ms 뒤는 보고하지 않는다'), [[]]);
  assert.deepEqual(got('만료 시각이 이상한 호출은 보고하지 않는다'), [['call-2']]);
  assert.deepEqual(got('id가 없는 호출은 건너뛴다'), [['call-2']]);
  assert.deepEqual(got('순번이 글자인 호출은 건너뛴다'), [['call-2']]);
  assert.deepEqual(got('null 호출은 건너뛴다'), [['call-2']]);
});

test('커버리지: report-policy는 done·retry·drop 모두, 모든 오류 이름과 시도 한도를 포함한다', () => {
  const fx = byFile['report-policy.json'];
  assert.equal(fx.maxTries, 3);
  const kinds = new Set(fx.cases.map((c) => c.expected));
  assert.deepEqual([...kinds].sort(), ['done', 'drop', 'retry']);
  const errors = new Set(fx.cases.map((c) => c.input.result?.error).filter(Boolean));
  for (const e of ['busy', 'server_error', 'expired', 'not_found', 'bad_token', 'bad_request']) assert.ok(errors.has(e), e);
  assert.ok(fx.cases.some((c) => c.input.result === null && c.expected === 'retry'));
  assert.ok(fx.cases.some((c) => c.input.result === null && c.input.tries === 3 && c.expected === 'drop'));
  assert.ok(fx.cases.some((c) => c.input.result?.error === 'busy' && c.input.tries === 3 && c.expected === 'drop'));
  assert.ok(fx.cases.some((c) => c.input.result?.ok === true && c.input.tries === 3 && c.expected === 'done'));
});
