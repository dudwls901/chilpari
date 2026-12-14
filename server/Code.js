// U1 학교 서버 진입점. 웹앱 주소로 들어오면 doGet이 응답한다.
//   (기본)        'chilpari server: ok'  (서버가 살아 있고 설정이 맞는지 확인하는 글자)
//   ?page=board   웹 보드 화면 (이슈 #21~)
//   ?page=teacher 교사용 웹 호출 화면 (이슈 #18~)
// 화면에서 부를 수 있는 함수는 6개(sendCall, boardPoll, boardReport 등)이고 각각 자기 파일에 있다.
//
// 규칙: 화면(google.script.run)에서 부를 함수가 아니면 이름을 밑줄(_)로 끝낸다.
// core_generated.js와 core_client.html은 직접 고치지 않는다 (npm run sync:core).

function doGet(e) {
  const page = e && e.parameter ? e.parameter.page : '';
  if (page === 'board') {
    return HtmlService.createTemplateFromFile('BoardPage')
      .evaluate()
      .setTitle('칠팔이 보드')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  if (page === 'teacher') {
    return HtmlService.createTemplateFromFile('TeacherPage')
      .evaluate()
      .setTitle('칠팔이 호출')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  const errors = config_.validateConfig(config_.CONFIG);
  const text = errors.length === 0 ? 'chilpari server: ok' : 'chilpari server: 설정 오류 ' + errors.length + '건';
  return ContentService.createTextOutput(text);
}

// HTML 파일 안에서 <?!= include_('이름') ?>로 다른 HTML 파일(core_client 등)을 끼워 넣는다
function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}
