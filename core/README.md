# core — 환경에 상관없는 순수 로직

호출 상태 전이, 요청 검증, 설정 상수, 명단 파서 같은 순수 함수. 시트·캐시·시계·브라우저에 의존하지 않고, 필요한 것은 인자로 받는다. Node의 `node:test`로 테스트한다.

| 파일 | 내용 | 명세 |
|---|---|---|
| `config.js` | 설정 상수와 검증 | spec-poc1.md 3장 |
| `state.js` | 호출 상태 전이(`applyReport`), 시간을 반영한 상태(`resolveStatus`) | 4장 |
| `call.js` | 호출 요청 검증(`validateCallRequest`) | 5-1 |

- 시각은 ISO 8601 문자열로 주고받고, 현재 시각(`now`)은 항상 인자로 받는다.
- 파일은 ES 모듈(`export`)이다. Apps Script로 옮기는 복사 스크립트는 `tools/`에 둔다(이슈 #5).
- 테스트의 이름·명단은 가명만 쓴다.
