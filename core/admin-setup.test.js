import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STEP_IDS, setupSteps, setupExtras, nextStep, needsSetupNotice, needsPendingNotice, SETUP_NOTICE, WEBAPP_DEPLOY_STEPS } from './admin-setup.js';

// 시험용 사실. 학교 이름은 가명이다.
const ALL_DONE = { sheets: 'ok', trigger: true, webapp: 'ok', classes: 3, students: 75, directoryReady: true, registered: true, schoolName: '샘플중학교', neisSchool: true, teacherKey: true, linkShown: true };

test('체크리스트 항목은 관리자 흐름 순서이고 모두 끝나면 다음 할 일이 없다', () => {
  const steps = setupSteps(ALL_DONE);
  assert.deepEqual(steps.map((s) => s.id), [...STEP_IDS]);
  assert.deepEqual(STEP_IDS, ['sheets', 'webapp', 'roster', 'school', 'link']);
  assert.ok(steps.every((s) => s.done));
  assert.equal(nextStep(steps), null);
  assert.match(steps[2].detail, /3개 학급, 75명/);
  assert.match(steps[3].detail, /샘플중학교 등록됨 · 급식·학사일정 나옴/);
});

test('다음 할 일은 끝나지 않은 첫 항목 하나다 (표)', () => {
  const rows = [
    ['아무것도 없음', {}, 'sheets'],
    ['시트는 있지만 정리 작업이 없음', { ...ALL_DONE, trigger: false }, 'sheets'],
    ['머리글이 다른 시트', { ...ALL_DONE, sheets: 'mismatch', mismatchSheets: ['학생'] }, 'sheets'],
    ['웹앱 모름', { ...ALL_DONE, webapp: 'none' }, 'webapp'],
    ['웹앱 옛 코드', { ...ALL_DONE, webapp: 'old' }, 'webapp'],
    ['명단 없음', { ...ALL_DONE, students: 0, classes: 0 }, 'roster'],
    ['학교 등록 안 함', { ...ALL_DONE, registered: false }, 'school'],
    ['링크를 아직 보여 주지 않음', { ...ALL_DONE, linkShown: false }, 'link'],
    ['열쇠 없음', { ...ALL_DONE, teacherKey: false }, 'link'],
    ['명단과 학교가 둘 다 없으면 앞의 것', { ...ALL_DONE, students: 0, registered: false }, 'roster'],
  ];
  for (const [name, facts, want] of rows) assert.equal(nextStep(setupSteps(facts)), want, name);
});

test('항목 설명: 상태마다 고정 문구 (표)', () => {
  const detail = (facts, id) => setupSteps(facts).find((s) => s.id === id).detail;
  assert.match(detail({ ...ALL_DONE, sheets: 'mismatch', mismatchSheets: ['학생'] }, 'sheets'), /'학생' 탭의 머리글이 칠팔이와 다릅니다/);
  assert.match(detail({ ...ALL_DONE, sheets: 'missing' }, 'sheets'), /아직 없습니다/);
  assert.match(detail({ ...ALL_DONE, trigger: false }, 'sheets'), /정리 작업.*켜지 못했습니다/);
  assert.match(detail({ ...ALL_DONE, webapp: 'unreachable' }, 'webapp'), /열리지 않습니다/);
  assert.match(detail({ ...ALL_DONE, webapp: '이상한 값' }, 'webapp'), /아직 배포하지 않았거나/);
  assert.match(detail({ ...ALL_DONE, registered: false, directoryReady: false }, 'school'), /준비 중/);
  assert.match(detail({ ...ALL_DONE, neisSchool: false }, 'school'), /^샘플중학교 등록됨$/);
  assert.match(detail({ ...ALL_DONE, schoolName: '' }, 'school'), /^학교 등록됨/);
  assert.match(detail({ ...ALL_DONE, students: -1 }, 'roster'), /아직 없습니다/);
});

test('선택 항목은 체크리스트 완료와 상관없다', () => {
  const extras = setupExtras({});
  assert.deepEqual(extras.map((x) => x.id), ['bells', 'neisKey']);
  assert.ok(extras.every((x) => !x.done));
  assert.match(extras[1].detail, /보통 필요 없습니다. 급식·학사일정·주간 시간표가 키 없이 나옵니다/);
  assert.match(extras[1].title, /보통 필요 없음/);
  assert.ok(setupExtras({ bells: true, neisKey: true }).every((x) => x.done));
  assert.equal(nextStep(setupSteps(ALL_DONE)), null, '선택 항목이 없어도 끝');
});

test('시트를 열 때 알림: 시트·학교 등록·교사용 열쇠 중 하나라도 없으면 띄운다 (표)', () => {
  const rows = [
    [{ sheets: 'ok', registered: true, teacherKey: true }, false],
    [{ sheets: 'missing', registered: true, teacherKey: true }, true],
    [{ sheets: 'ok', registered: false, teacherKey: true }, true],
    [{ sheets: 'ok', registered: true, teacherKey: false }, true],
    [{}, true],
    [null, true],
  ];
  for (const [facts, want] of rows) assert.equal(needsSetupNotice(facts), want, JSON.stringify(facts));
  assert.match(SETUP_NOTICE.message, /칠팔이 > 처음 설정/);
  assert.match(SETUP_NOTICE.message, /칠팔이 > 도움말/, '그림 안내를 찾는 메뉴도 알려 준다');
});

test('웹앱 배포 절차: 실행 나, 액세스 모든 사용자, /exec 주소', () => {
  const text = WEBAPP_DEPLOY_STEPS.join('\n');
  assert.match(text, /실행: 나/);
  assert.match(text, /모든 사용자/);
  assert.match(text, /\/exec/);
  assert.match(text, /하나만/);
});

test('사실에 키·주소 같은 값이 섞여 와도 설명에 나오지 않는다 (학교 이름만 쓴다)', () => {
  const steps = setupSteps({ ...ALL_DONE, url: 'https://script.google.com/macros/s/EXAMPLE/exec', key: 'secret-key-value' });
  const text = JSON.stringify(steps);
  assert.ok(!text.includes('EXAMPLE') && !text.includes('secret-key-value'));
});

test('학교 등록 보류: 끝나지 않은 항목으로 남고 푸는 길을 보인다, 시트를 열 때 따로 알린다 (표)', () => {
  const school = (facts) => setupSteps(facts).find((x) => x.id === 'school');
  const pending = { ...ALL_DONE, directoryPending: true };
  assert.equal(school(pending).done, false);
  assert.match(school(pending).detail, /보류 중.*칠판이 이 서버를 찾지 못합니다.*학교 등록 해제/);
  assert.equal(nextStep(setupSteps(pending)), 'school');
  assert.equal(school({ ...ALL_DONE, directoryPending: false }).done, true);
  assert.equal(school({ ...ALL_DONE, registered: false, directoryPending: true }).done, false);
  assert.doesNotMatch(school({ ...ALL_DONE, registered: false, directoryPending: true }).detail, /보류/, '등록 기록이 없으면 보류도 아니다');
  const rows = [
    [{ registered: true, directoryPending: true }, true],
    [{ registered: true, directoryPending: false }, false],
    [{ registered: true }, false],
    [{ registered: false, directoryPending: true }, false],
    [null, false],
  ];
  for (const [facts, want] of rows) assert.equal(needsPendingNotice(facts), want, JSON.stringify(facts));
});
