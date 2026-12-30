// core/handover.js 시험 (데이터 이전 ① 담당자 바꾸기, docs/design-handover.md 3장·10장 1단계). 표 기반.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  judgeSituation, needsOwnerNotice, ownerFinishView, probePending, parseProbe, probeAnswer, runAsDigestInput, isRunAsHash,
  RUN_AS_PROBE_SEC, OWNER_NOTICE, OWNER_MANUAL_STEPS,
} from './handover.js';

const A = 'a'.repeat(64); // 옛 담당자 해시(가짜)
const B = 'b'.repeat(64); // 새 담당자 해시(가짜)
const N = '0123456789abcdef0123456789abcdef';
const NOW = Date.parse('2026-12-30T03:00:00.000Z');

test('judgeSituation: 주인 바뀜 / 옮김 상태 / 보통 / 모름 (표)', () => {
  const table = [
    // [이름, facts, 결과]
    ['새 주인이 열었고 웹앱은 옛 주인으로 돈다', { ownerKnown: true, isOwner: true, myHash: B, runAsHash: A }, 'owner_changed'],
    ['새 주인이 옮기기를 마쳤다', { ownerKnown: true, isOwner: true, myHash: B, runAsHash: B }, 'normal'],
    ['처음부터 한 사람', { ownerKnown: true, isOwner: true, myHash: A, runAsHash: A }, 'normal'],
    ['옛 주인이 편집자로 남아 열었다(웹앱은 아직 옛 주인)', { ownerKnown: true, isOwner: false, myHash: A, runAsHash: A }, 'normal'],
    ['다른 편집자가 열었다(주인 아님)', { ownerKnown: true, isOwner: false, myHash: 'c'.repeat(64), runAsHash: A }, 'normal'],
    ['공유 드라이브(주인 없음)의 편집자, 웹앱은 다른 계정', { ownerKnown: false, isOwner: false, myHash: B, runAsHash: A }, 'owner_changed'],
    ['공유 드라이브, 웹앱이 이 사람', { ownerKnown: false, isOwner: false, myHash: B, runAsHash: B }, 'normal'],
    ['웹앱 실행 계정을 모른다', { ownerKnown: true, isOwner: true, myHash: B, runAsHash: null }, 'unknown'],
    ['이 사람의 이메일을 모른다', { ownerKnown: true, isOwner: true, myHash: null, runAsHash: A }, 'unknown'],
    ['해시 모양이 틀림', { ownerKnown: true, isOwner: true, myHash: 'B', runAsHash: A }, 'unknown'],
    ['옮김 상태가 먼저', { moved: true, ownerKnown: true, isOwner: true, myHash: B, runAsHash: A }, 'moved'],
    ['옮김 상태(계정 모름)', { moved: true }, 'moved'],
    ['빈 값', null, 'unknown'],
  ];
  for (const [name, facts, want] of table) assert.equal(judgeSituation(facts), want, name);
});

test('needsOwnerNotice: 시트 주인에게만, 주인이 바뀐 때만 (표)', () => {
  const table = [
    [{ ownerKnown: true, isOwner: true, myHash: B, runAsHash: A }, true],
    [{ ownerKnown: true, isOwner: true, myHash: B, runAsHash: B }, false],
    [{ ownerKnown: true, isOwner: false, myHash: B, runAsHash: A }, false],
    [{ ownerKnown: false, isOwner: false, myHash: B, runAsHash: A }, false], // 공유 드라이브는 창에서만
    [{ ownerKnown: true, isOwner: true, myHash: B, runAsHash: null }, false], // 실행 계정을 아직 모름
    [{ ownerKnown: true, isOwner: true, myHash: null, runAsHash: A }, false], // 단순 트리거에서 이메일을 주지 않음
    [{ moved: true, ownerKnown: true, isOwner: true, myHash: B, runAsHash: A }, false],
  ];
  for (const [facts, want] of table) assert.equal(needsOwnerNotice(facts), want, JSON.stringify(facts));
  assert.match(OWNER_NOTICE.title, /담당자가 바뀌었습니다/);
  assert.match(OWNER_NOTICE.message, /데이터 이전 > \[마무리하기\]/);
});

test('ownerFinishView: 트리거와 웹앱 둘 다 새 계정이어야 끝 (표)', () => {
  const table = [
    [{ trigger: true, runAs: 'mine', webapp: true }, true, [true, true], /모두 선생님 계정으로 옮겨졌습니다/],
    [{ trigger: true, runAs: 'other', webapp: true }, false, [true, false], /^$/],
    [{ trigger: false, runAs: 'mine', webapp: true }, false, [false, true], /^$/],
    [{ trigger: true, runAs: 'unknown', webapp: false }, false, [true, false], /^$/],
    [{}, false, [false, false], /^$/],
  ];
  for (const [facts, done, oks, msg] of table) {
    const v = ownerFinishView(facts);
    assert.equal(v.done, done, JSON.stringify(facts));
    assert.deepEqual(v.lines.map((l) => l.ok), oks, JSON.stringify(facts));
    assert.match(v.message, msg);
  }
  assert.match(ownerFinishView({ trigger: true, runAs: 'other', webapp: true }).lines[1].text, /옮기기 페이지 열기/);
  assert.match(ownerFinishView({ trigger: true, runAs: 'unknown', webapp: false }).lines[1].text, /웹앱 주소를 확인하지 못했습니다/);
  assert.ok(OWNER_MANUAL_STEPS.some((s) => s.includes('새 버전')));
});

test('runAsDigestInput: 스크립트 ID와 소문자 이메일, 이메일이 없으면 null', () => {
  assert.equal(runAsDigestInput('SID123', ' Teacher@Example.ORG '), 'chilpari-runas|SID123|teacher@example.org');
  for (const bad of [['SID123', ''], ['SID123', null], ['SID123', 'noat'], ['', 'a@b.c'], [null, 'a@b.c']]) assert.equal(runAsDigestInput(...bad), null, JSON.stringify(bad));
  assert.equal(isRunAsHash(A), true);
  assert.equal(isRunAsHash('A'.repeat(64)), false);
});

test('확인값: 메뉴가 적고 → 웹앱이 같은 확인값에만 한 번 답하고 → 기한이 지나면 읽지 않는다 (표)', () => {
  const pending = probePending(N, NOW);
  assert.equal(pending, N + '|' + (NOW + RUN_AS_PROBE_SEC * 1000));
  assert.deepEqual(parseProbe(pending, NOW), { nonce: N, exp: NOW + 300000, hash: null });
  const answered = probeAnswer(pending, N, A, NOW + 1000);
  assert.equal(answered, pending + '|' + A);
  assert.deepEqual(parseProbe(answered, NOW + 2000), { nonce: N, exp: NOW + 300000, hash: A });
  const table = [
    ['기다리는 값 없음', null, N, A, NOW],
    ['다른 확인값', pending, 'f'.repeat(32), A, NOW],
    ['확인값 모양 틀림', pending, N + 'x', A, NOW],
    ['기한 지남', pending, N, A, NOW + 300001],
    ['이미 답함(덮어쓰지 않음)', answered, N, B, NOW],
    ['해시 모양 틀림', pending, N, 'nope', NOW],
    ['저장값 모양 틀림', 'x|y', N, A, NOW],
  ];
  for (const [name, raw, n, hash, now] of table) assert.equal(probeAnswer(raw, n, hash, now), null, name);
  assert.equal(parseProbe(answered, NOW + 300001), null, '기한이 지나면 답도 읽지 않는다');
  assert.equal(probePending('short', NOW), null);
});
