import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, validateConfig } from './config.js';

test('기본 설정은 규칙에 맞는다', () => {
  assert.deepEqual(validateConfig(CONFIG), []);
});

test('기본값이 명세와 같다', () => {
  assert.equal(CONFIG.AUTO_CLOSE_SEC, 20);
  assert.equal(CONFIG.CALL_TTL_SEC, 600);
  assert.equal(CONFIG.POLL_INTERVAL_SEC, 3);
  assert.equal(CONFIG.NO_RESPONSE_SEC, 20);
  assert.equal(CONFIG.MESSAGE_MAX_LEN, 40);
  assert.equal(CONFIG.PLACE_MAX_LEN, 20);
  assert.equal(CONFIG.RATE_LIMIT_PER_MIN, null);
  assert.equal(CONFIG.TTS_INCLUDE_MESSAGE, false);
});

test('설정 객체는 바꿀 수 없다', () => {
  assert.ok(Object.isFrozen(CONFIG));
});

// [이름, 바꾼 값, 오류 메시지에 들어 있어야 할 말]
const BAD = [
  ['자동 닫힘 4초(최소 5초 미만)', { AUTO_CLOSE_SEC: 4 }, 'AUTO_CLOSE_SEC'],
  ['자동 닫힘이 정수가 아님', { AUTO_CLOSE_SEC: 20.5 }, 'AUTO_CLOSE_SEC'],
  ['만료 0초', { CALL_TTL_SEC: 0 }, 'CALL_TTL_SEC'],
  ['폴링 간격 음수', { POLL_INTERVAL_SEC: -3 }, 'POLL_INTERVAL_SEC'],
  ['응답 없음 판정이 문자열', { NO_RESPONSE_SEC: '20' }, 'NO_RESPONSE_SEC'],
  ['메시지 상한 0', { MESSAGE_MAX_LEN: 0 }, 'MESSAGE_MAX_LEN'],
  ['장소 상한 0', { PLACE_MAX_LEN: 0 }, 'PLACE_MAX_LEN'],
  ['한도 0', { RATE_LIMIT_PER_MIN: 0 }, 'RATE_LIMIT_PER_MIN'],
  ['한도가 문자열', { RATE_LIMIT_PER_MIN: '60' }, 'RATE_LIMIT_PER_MIN'],
  ['음성에 메시지 포함 값이 불리언이 아님', { TTS_INCLUDE_MESSAGE: 'no' }, 'TTS_INCLUDE_MESSAGE'],
  ['학교명이 비어 있음', { SCHOOL_NAME: '  ' }, 'SCHOOL_NAME'],
];

for (const [name, patch, expected] of BAD) {
  test(`잘못된 설정을 잡는다: ${name}`, () => {
    const errors = validateConfig({ ...CONFIG, ...patch });
    assert.ok(errors.some((e) => e.includes(expected)), errors.join(' | '));
  });
}

test('자동 닫힘 최소값(5초)은 허용한다', () => {
  assert.deepEqual(validateConfig({ ...CONFIG, AUTO_CLOSE_SEC: 5 }), []);
});

test('한도를 정수로 정하면 허용한다', () => {
  assert.deepEqual(validateConfig({ ...CONFIG, RATE_LIMIT_PER_MIN: 60 }), []);
});
