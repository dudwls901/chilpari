// 설정 상수. 설정 탭은 두지 않고 코드 상수로 둔다(docs/spec-poc1.md 3장).
// 값은 이 한 곳에서만 정한다. 학교별로 다르게 쓰려면 이 파일을 복사본에서 고치지 말고 여기서 바꾼다.

export const CONFIG = Object.freeze({
  SCHOOL_NAME: '샘플학교', // 저장소에는 가명 값만 둔다
  AUTO_CLOSE_SEC: 20, // 보드의 호출 화면이 자동으로 닫히는 시간 (최소 MIN_AUTO_CLOSE_SEC)
  MIN_AUTO_CLOSE_SEC: 5,
  CALL_TTL_SEC: 600, // 호출 만료까지 10분
  BODY_RETENTION_SEC: 30 * 24 * 3600, // 호출 본문(보낸사람, 이름, 메시지, 장소)을 남겨 두는 시간: 30일 고정 (2026-12-27 사용자 결정, 정리 작업이 지운다)
  POLL_INTERVAL_SEC: 3,
  NO_RESPONSE_SEC: 20, // 접수 후 보드 수신이 없으면 "응답 없음"으로 보는 시간
  ALERT_REPEAT: 2, // 알림음 뒤 음성 반복 횟수
  TTS_INCLUDE_MESSAGE: false, // 음성에 메시지 본문을 넣을지
  RATE_LIMIT_PER_MIN: 30, // 학교 전체 분당 호출 한도(2026-12-24 사용자 결정, 부하 실측 #79 뒤 장난 호출 방지용). null이면 검사하지 않음
  SENDER_MAX_LEN: 20,
  MESSAGE_MAX_LEN: 40,
  PLACE_MAX_LEN: 20,
});

// 설정이 규칙에 맞는지 검사한다. 문제가 없으면 빈 배열, 있으면 사람이 읽을 수 있는 메시지 목록.
export function validateConfig(config) {
  const errors = [];
  const positiveInt = (key) => {
    if (!Number.isInteger(config[key]) || config[key] <= 0) errors.push(`${key}는 1 이상의 정수여야 합니다`);
  };
  for (const key of [
    'MIN_AUTO_CLOSE_SEC',
    'CALL_TTL_SEC',
    'BODY_RETENTION_SEC',
    'POLL_INTERVAL_SEC',
    'NO_RESPONSE_SEC',
    'ALERT_REPEAT',
    'SENDER_MAX_LEN',
    'MESSAGE_MAX_LEN',
    'PLACE_MAX_LEN',
  ]) {
    positiveInt(key);
  }
  if (!Number.isInteger(config.AUTO_CLOSE_SEC) || config.AUTO_CLOSE_SEC < config.MIN_AUTO_CLOSE_SEC) {
    errors.push(`AUTO_CLOSE_SEC는 ${config.MIN_AUTO_CLOSE_SEC}초 이상의 정수여야 합니다`);
  }
  if (config.RATE_LIMIT_PER_MIN !== null && (!Number.isInteger(config.RATE_LIMIT_PER_MIN) || config.RATE_LIMIT_PER_MIN <= 0)) {
    errors.push('RATE_LIMIT_PER_MIN은 null(검사 안 함) 또는 1 이상의 정수여야 합니다');
  }
  if (typeof config.TTS_INCLUDE_MESSAGE !== 'boolean') errors.push('TTS_INCLUDE_MESSAGE는 true/false여야 합니다');
  if (typeof config.SCHOOL_NAME !== 'string' || config.SCHOOL_NAME.trim() === '') errors.push('SCHOOL_NAME이 비어 있습니다');
  return errors;
}
