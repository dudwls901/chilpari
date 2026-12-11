// U1 학교 서버 진입점. 지금은 골격이라, 자동 생성된 core 코드가 Apps Script에서 실제로 읽히고 도는지
// 확인하는 응답만 한다. 화면에서 부를 수 있는 함수 6개는 이후 이슈에서 이 폴더에 추가한다.
//
// 규칙: 화면(google.script.run)에서 부를 함수가 아니면 이름을 밑줄(_)로 끝낸다.
// core_generated.js는 직접 고치지 않는다 (npm run sync:core).

function doGet() {
  const errors = config_.validateConfig(config_.CONFIG);
  const text = errors.length === 0 ? 'chilpari server: ok' : 'chilpari server: 설정 오류 ' + errors.length + '건';
  return ContentService.createTextOutput(text);
}
