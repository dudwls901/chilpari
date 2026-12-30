// core/handover-bundle.js 시험 (데이터 이전 묶음, docs/design-handover.md 2-1·10장 2단계). 표 기반. 이름은 가명만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBundle, validateBundle, summarizeBundle, planRestore, parseSeqFloor, isBundleKey, isReplacedKey, overwriteConfirmText,
  needsBackupReminder, lastBackupLabel, BUNDLE_FORMAT, BUNDLE_VERSION, BUNDLE_MAX_BYTES, MAX_STUDENTS, PROP_KEYS,
} from './handover-bundle.js';

const NOW = '2026-12-30T03:00:00.000Z';
const NOW_MS = Date.parse(NOW);
const KEY = ['testTeacherKey_', '0123456789', 'abcdefghijklmnopqr'].join(''); // 가짜 열쇠(43자)
const TOKEN = 'a'.repeat(64);
const HASH = 'b'.repeat(64);
const SECRET = 'c'.repeat(64);
const link = (untilIso) => JSON.stringify({ id: 'l0123456789', url: 'https://example.org/a', title: '자료', createdAt: '2026-12-30T01:00:00.000Z', until: untilIso, untilText: '3교시 뒤' });
const SCHED = 'SCHED_' + '0123456789abcdef'.repeat(2); // 예약 호출 키(호출ID 32자)

// 옛 서버의 Script Properties 모양(가짜 값)
const OLD_PROPS = {
  TEACHER_KEY: KEY,
  BOARD_TOKEN: TOKEN,
  BOARD_TOKEN_HASH: HASH,
  PAIR_LOG: JSON.stringify([{ at: '2026-12-29T10:00+09:00', grade: 1, class: 2, check: '1234', result: 'approved' }, { at: '2026-12-29T10:01+09:00', grade: 1, class: 3, check: '4567', result: 'rejected' }]),
  DIRECTORY_CODE: '1234567',
  DIRECTORY_NAME: '샘플중학교',
  DIRECTORY_SECRET: SECRET,
  NEIS_SCHOOL_CODE: '1234567',
  NEIS_OFFICE_CODE: 'Z99',
  NEIS_SCHOOL_KIND: '중학교',
  BELL_SCHEDULE: '{"v":1}',
  NOTICES: '[{"id":"n0123456789"}]',
  NOTICE_REV: 'abc',
  SCREEN_UPDATE: 'off',
  SEAT_1_2: '{"v":2}',
  CLASS_LINK_1_2: link('2026-12-30T05:00:00.000Z'), // 아직 안 끝남
  CLASS_LINK_1_3: link('2026-12-30T02:00:00.000Z'), // 끝남
  // 옮기지 않는 값
  WEB_APP_URL: 'https://script.google.com/macros/s/OLD/exec',
  TEACHER_LINK_SHOWN: '1',
  RELEASE_LATEST: '0.2.3',
  RELEASE_CHECKED_AT: '1',
  NEIS_LAST_GOOD: '{}',
  NEIS_LG_TT_1234567_1_2_20261228: '{}',
  DIR_NONCE: 'x|1',
  LAST_BACKUP_AT: '1',
  UNKNOWN_FUTURE_KEY: 'x',
};
const ROWS = [['1', '2', '1', '가명하나', ''], [1, 2, 2, '가명둘', 'N'], ['', '', '', '', ''], ['1', '3', '1', '가명셋', '']];
const make = (o = {}) => buildBundle({ kind: 'backup', props: OLD_PROPS, studentRows: ROWS, lastSeq: 41, now: NOW, serverVersion: '0.2.3', ...o });

test('buildBundle: 넣는 키와 빼는 키 (표)', () => {
  const b = make();
  const table = [
    ['교사용 열쇠', 'TEACHER_KEY', true],
    ['칠판 토큰 평문', 'BOARD_TOKEN', true],
    ['칠판 토큰 해시', 'BOARD_TOKEN_HASH', true],
    ['연결 기록', 'PAIR_LOG', true],
    ['학교 등록 코드', 'DIRECTORY_CODE', true],
    ['학교 등록 비밀', 'DIRECTORY_SECRET', true],
    ['NEIS 학교', 'NEIS_SCHOOL_CODE', true],
    ['종 시간', 'BELL_SCHEDULE', true],
    ['공지', 'NOTICES', true],
    ['공지 번호', 'NOTICE_REV', true],
    ['화면 자동 업데이트 끔', 'SCREEN_UPDATE', true],
    ['자리표', 'SEAT_1_2', true],
    ['안 끝난 수업 링크', 'CLASS_LINK_1_2', true],
    ['끝난 수업 링크', 'CLASS_LINK_1_3', false],
    ['웹앱 주소(새 서버 것)', 'WEB_APP_URL', false],
    ['교사용 링크 보임 표시', 'TEACHER_LINK_SHOWN', false],
    ['최신 릴리스', 'RELEASE_LATEST', false],
    ['NEIS 캐시', 'NEIS_LAST_GOOD', false],
    ['시간표 캐시', 'NEIS_LG_TT_1234567_1_2_20261228', false],
    ['목록 확인값', 'DIR_NONCE', false],
    ['마지막 백업', 'LAST_BACKUP_AT', false],
    ['모르는 키', 'UNKNOWN_FUTURE_KEY', false],
  ];
  for (const [name, key, want] of table) assert.equal(key in b.props, want, name);
});

test('buildBundle: 학생 줄은 글자 5칸, 빈 줄은 뺀다. 호출 기록은 없고 마지막 순번만', () => {
  const b = make();
  assert.equal(b.format, BUNDLE_FORMAT);
  assert.equal(b.v, BUNDLE_VERSION);
  assert.equal(b.kind, 'backup');
  assert.equal(b.school, '샘플중학교');
  assert.equal(b.lastSeq, 41);
  assert.deepEqual(b.students, [['1', '2', '1', '가명하나', ''], ['1', '2', '2', '가명둘', 'N'], ['1', '3', '1', '가명셋', '']]);
  assert.equal('calls' in b, false);
  assert.throws(() => make({ kind: 'other' }));
  assert.equal(make({ lastSeq: -1 }).lastSeq, 0);
  assert.equal(make({ lastSeq: 'x' }).lastSeq, 0);
});

test('isBundleKey: 예약 호출은 옮기기에만, 키 이름 모양 (표)', () => {
  const table = [
    ['SEAT_1_2', 'backup', true],
    ['SEAT_0_2', 'backup', false],
    ['SEAT_1_2_3', 'backup', false],
    ['CLASS_LINK_3_10', 'backup', true],
    ['CLASS_LINK_x_1', 'backup', false],
    [SCHED, 'backup', false],
    [SCHED, 'handover', true],
    ['SCHED_short', 'handover', false],
    ['TEACHER_KEY', 'handover', true],
    ['WEB_APP_URL', 'handover', false],
    [123, 'backup', false],
  ];
  for (const [k, kind, want] of table) assert.equal(isBundleKey(k, kind), want, String(k) + ' ' + kind);
});

test('buildBundle: 예약 호출은 옮기기에만 넣고 백업에는 넣지 않는다', () => {
  const props = { ...OLD_PROPS, [SCHED]: '{}' };
  const backup = buildBundle({ kind: 'backup', props, studentRows: [], lastSeq: 0, now: NOW });
  assert.equal(SCHED in backup.props, false);
  const handover = buildBundle({ kind: 'handover', props, studentRows: [], lastSeq: 0, now: NOW });
  assert.equal(handover.props[SCHED], '{}');
  assert.equal(validateBundle(handover).ok, true);
});

test('validateBundle: 만든 묶음은 글자로도 객체로도 통과한다', () => {
  const b = make();
  for (const input of [b, JSON.stringify(b)]) {
    const r = validateBundle(input);
    assert.equal(r.ok, true);
    assert.deepEqual(r.bundle, b);
  }
});

test('validateBundle: 거절 (표)', () => {
  const b = make();
  const with_ = (patch) => ({ ...b, ...patch });
  const table = [
    ['JSON 아님', '{', 'not_bundle'],
    ['배열', [], 'not_bundle'],
    ['형식 이름 다름', with_({ format: 'other' }), 'not_bundle'],
    ['버전 없음', with_({ v: undefined }), 'unsupported'],
    ['버전 0', with_({ v: 0 }), 'unsupported'],
    ['더 새 버전', with_({ v: BUNDLE_VERSION + 1 }), 'newer'],
    ['kind 틀림', with_({ kind: 'x' }), 'shape'],
    ['시각 틀림', with_({ at: '어제' }), 'shape'],
    ['순번 음수', with_({ lastSeq: -1 }), 'shape'],
    ['학생 칸 4개', with_({ students: [['1', '2', '3', '가명']] }), 'shape'],
    ['학생 칸 숫자', with_({ students: [[1, '2', '3', '가명', '']] }), 'shape'],
    ['학생 이름 너무 김', with_({ students: [['1', '2', '3', '가'.repeat(41), '']] }), 'shape'],
    ['학생 너무 많음', with_({ students: Array.from({ length: MAX_STUDENTS + 1 }, () => ['1', '1', '1', '가명', '']) }), 'shape'],
    ['모르는 속성', with_({ props: { ...b.props, WEB_APP_URL: 'x' } }), 'shape'],
    ['속성 값 숫자', with_({ props: { ...b.props, NOTICES: 1 } }), 'shape'],
    ['열쇠 모양 틀림', with_({ props: { ...b.props, TEACHER_KEY: 'short' } }), 'shape'],
    ['토큰 모양 틀림', with_({ props: { ...b.props, BOARD_TOKEN: 'z'.repeat(64) } }), 'shape'],
    ['학교 코드 틀림', with_({ props: { ...b.props, DIRECTORY_CODE: '12' } }), 'shape'],
    ['백업에 예약 호출', with_({ props: { ...b.props, [SCHED]: '{}' } }), 'shape'],
    ['속성 값 너무 큼', with_({ props: { ...b.props, NOTICES: 'x'.repeat(9300) } }), 'shape'],
  ];
  for (const [name, input, error] of table) {
    const r = validateBundle(input);
    assert.equal(r.ok, false, name);
    assert.equal(r.error, error, name);
  }
});

test('validateBundle: 크기 상한', () => {
  const big = JSON.stringify({ ...make(), pad: 'x'.repeat(BUNDLE_MAX_BYTES) });
  assert.equal(validateBundle(big).error, 'too_big');
  assert.equal(validateBundle(JSON.parse(big)).error, 'too_big');
});

test('summarizeBundle: 숫자만 (학생 이름 없음)', () => {
  const s = summarizeBundle(make());
  assert.deepEqual(s, { school: '샘플중학교', at: NOW, students: 3, classes: 2, boards: 1, seats: 1, links: 1, notices: 1, bells: true, teacherKey: true, boardToken: true, registered: true });
  assert.equal(JSON.stringify(s).includes('가명'), false);
});

test('planRestore: 빈 새 서버 → 확인 없이 그대로 쓰고, 순번 바닥과 공지 번호를 정한다', () => {
  const b = make();
  const plan = planRestore(b, { props: { WEB_APP_URL: 'https://script.google.com/macros/s/NEW/exec', TEACHER_LINK_SHOWN: '1' }, students: 0 }, NOW_MS);
  assert.equal(plan.needsConfirm, false);
  assert.deepEqual(plan.studentRows, b.students);
  assert.equal(plan.seqFloor, 41);
  assert.deepEqual(plan.deleteProps, []); // 새 서버 자신의 값(WEB_APP_URL 등)은 지우지 않는다
  for (const k of Object.keys(b.props)) if (k !== 'NOTICE_REV') assert.equal(plan.setProps[k], b.props[k], k);
  assert.ok(parseInt(plan.setProps.NOTICE_REV, 36) > parseInt('abc', 36));
  assert.equal(plan.setProps.NOTICE_REV, NOW_MS.toString(36)); // 지금 시각이 더 크다
});

test('planRestore: 이미 쓰던 새 서버 → 덮어쓰기 확인, 옮기는 이름공간의 남은 키와 캐시는 지운다 (표)', () => {
  const b = make();
  const current = {
    students: 12,
    props: {
      TEACHER_KEY: KEY.replace('t', 'T'),
      BOARD_TOKEN_HASH: 'd'.repeat(64),
      DIRECTORY_CODE: '7654321',
      SEAT_9_9: '{}',
      CLASS_LINK_3_9: '{}',
      NEIS_LAST_GOOD: '{}',
      NEIS_LG_TT_7654321_1_1_20261228: '{}',
      NOTICE_REV: 'zzzzzzzzz', // 새 서버 쪽이 더 큰 번호
      SEQ_FLOOR: '500',
      WEB_APP_URL: 'https://script.google.com/macros/s/NEW/exec',
      LAST_BACKUP_AT: '1',
    },
  };
  const plan = planRestore(b, current, NOW_MS);
  assert.equal(plan.needsConfirm, true);
  assert.deepEqual(plan.overwrites, ['학생 명단 12명', '교사용 링크 열쇠', '칠판 토큰', '학교 등록', '설정(공지·자리·종 시간 등) 2개']);
  assert.match(overwriteConfirmText(plan), /^가져오면 지금 이 시트의 명단과 설정을 덮어씁니다: 학생 명단 12명/);
  const table = [
    ['다른 반 자리표', 'SEAT_9_9', true],
    ['다른 반 수업 링크', 'CLASS_LINK_3_9', true],
    ['NEIS 캐시', 'NEIS_LAST_GOOD', true],
    ['시간표 캐시', 'NEIS_LG_TT_7654321_1_1_20261228', true],
    ['교사용 열쇠(새 값으로 덮어씀)', 'TEACHER_KEY', false],
    ['웹앱 주소', 'WEB_APP_URL', false],
    ['마지막 백업', 'LAST_BACKUP_AT', false],
    ['순번 바닥', 'SEQ_FLOOR', false],
  ];
  for (const [name, key, del] of table) assert.equal(plan.deleteProps.includes(key), del, name);
  assert.equal(plan.setProps.TEACHER_KEY, KEY);
  assert.equal(plan.seqFloor, 500); // 바닥은 줄지 않는다
  assert.equal(plan.setProps.NOTICE_REV, (parseInt('zzzzzzzzz', 36) + 1).toString(36));
});

test('isReplacedKey: 새 서버 자신의 값은 건드리지 않는다 (표)', () => {
  const table = [['TEACHER_KEY', true], ['SEAT_1_1', true], ['NEIS_LG_TT_x', true], ['WEB_APP_URL', false], ['RELEASE_LATEST', false], ['SEQ_FLOOR', false], ['LAST_BACKUP_AT', false], ['BACKUP_REMIND_AT', false], ['DIR_NONCE', false]];
  for (const [k, want] of table) assert.equal(isReplacedKey(k), want, k);
  assert.ok(PROP_KEYS.every((k) => isReplacedKey(k)));
});

test('parseSeqFloor (표)', () => {
  const table = [[null, 0], ['', 0], ['12', 12], ['-1', 0], ['1.5', 0], ['abc', 0], ['9'.repeat(16), 0], ['0', 0]];
  for (const [raw, want] of table) assert.equal(parseSeqFloor(raw), want, String(raw));
});

test('needsBackupReminder: 180일·한 달에 한 번·명단이 있을 때만 (표)', () => {
  const day = 86400000;
  const ms = (d) => String(NOW_MS - d * day);
  const table = [
    ['명단 없음', { lastBackupAt: null, remindedAt: null, students: 0 }, false],
    ['한 번도 안 받음', { lastBackupAt: null, remindedAt: null, students: 5 }, true],
    ['179일 전', { lastBackupAt: ms(179), remindedAt: null, students: 5 }, false],
    ['180일 전', { lastBackupAt: ms(180), remindedAt: null, students: 5 }, true],
    ['오래됐지만 10일 전에 알림', { lastBackupAt: ms(400), remindedAt: ms(10), students: 5 }, false],
    ['오래됐고 30일 전에 알림', { lastBackupAt: ms(400), remindedAt: ms(30), students: 5 }, true],
    ['값이 깨짐', { lastBackupAt: 'x', remindedAt: 'y', students: 5 }, true],
  ];
  for (const [name, o, want] of table) assert.equal(needsBackupReminder({ ...o, nowMs: NOW_MS }), want, name);
});

test('lastBackupLabel', () => {
  assert.equal(lastBackupLabel(null, NOW_MS), '아직 백업 파일을 받은 적이 없습니다.');
  assert.equal(lastBackupLabel(String(NOW_MS), NOW_MS), '마지막 백업: 2026-12-30 (오늘)');
  assert.equal(lastBackupLabel(String(NOW_MS - 3 * 86400000), NOW_MS), '마지막 백업: 2026-12-27 (3일 전)');
});
