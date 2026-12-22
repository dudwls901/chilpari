// U1 학교 서버 진입점. 웹앱 주소로 들어오면 doGet이 응답한다.
//   (기본)        'chilpari server: ok'  (서버가 살아 있고 설정이 맞는지 확인하는 글자)
//   ?page=board   웹 보드 화면 (이슈 #21~). &lay=a|b|c&mode=dark|light|auto는 화면 모양 미리보기(저장하지 않음)
//   ?page=teacher 교사용 웹 호출 화면 (이슈 #18~). &k=<열쇠>는 교사용 링크 열쇠 (server/TeacherKey.js)
//   ?page=listcheck&n=<확인값>  공개 학교 목록 서비스의 등록 확인(Directory.js). 글자 한 줄만 답하고 아무것도 바꾸지 않는다
//   doPost        JSON 본문 {action, token, ...}. 화면이 없는 보드(안드로이드 서비스)용 (이슈 #53)
// 화면에서 부를 수 있는 함수는 9개(sendCall, boardPoll, boardReport, listNotices 등)이고 각각 자기 파일에 있다.
// 교사용 6개는 첫 인자로 교사용 링크 열쇠를 받는다(server/TeacherKey.js).
//
// 규칙: 화면(google.script.run)에서 부를 함수가 아니면 이름을 밑줄(_)로 끝낸다.
// core_generated.js와 core_client.html은 직접 고치지 않는다 (npm run sync:core).

function doGet(e) {
  const page = e && e.parameter ? e.parameter.page : '';
  if (page === 'board') {
    // 미리보기 값(?lay=a|b|c&mode=dark|light|auto)은 허용된 값만 화면에 넘긴다 (저장하지 않는다)
    const tpl = HtmlService.createTemplateFromFile('BoardPage');
    const preview = boardTheme_.parsePreview(e.parameter);
    tpl.previewLay = preview.lay;
    tpl.previewMode = preview.mode;
    return tpl
      .evaluate()
      .setTitle('칠팔이 보드')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  if (page === 'teacher') {
    // 교사용 링크 열쇠(&k=): 모양이 맞을 때만 화면에 끼워 준다. 서버에 열쇠가 있는지도 알려 준다(없으면 이행 중이라 열쇠 없이 쓴다)
    const keyInfo = teacherPageKeyInfo_(e.parameter);
    const tpl = HtmlService.createTemplateFromFile('TeacherPage');
    tpl.teacherKey = keyInfo.urlKey;
    tpl.keyRequired = keyInfo.required ? 'yes' : 'no';
    return tpl
      .evaluate()
      .setTitle('칠팔이 호출')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  if (page === 'listcheck') return directoryListcheck_(e.parameter);
  const errors = config_.validateConfig(config_.CONFIG);
  const text = errors.length === 0 ? 'chilpari server: ok' : 'chilpari server: 설정 오류 ' + errors.length + '건';
  return ContentService.createTextOutput(text);
}

// HTML 파일 안에서 <?!= include_('이름') ?>로 다른 HTML 파일(core_client 등)을 끼워 넣는다
function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

// ---- doPost: 화면 없는 보드(안드로이드 서비스)용 JSON 진입점 (이슈 #53, docs/spec-poc1.md 5-6) ----
// - action은 boardPoll, boardReport 둘뿐이다. sendCall 등 나머지는 모두 bad_request다 (호출 보내기를 스크립트로 쏠 길을 만들지 않는다).
// - 토큰은 JSON 본문으로만 받는다. 주소(e.parameter)와 헤더는 읽지 않는다.
// - 검사와 응답은 기존 함수(boardPoll, boardReport)가 한다. 여기서 복제하지 않는다.
// - 본문이 JSON이 아니거나 너무 크면 시트·캐시를 건드리지 않고 bad_request. 예외 문구는 내보내지 않는다.

const POST_MAX_BYTES = 2048;

function doPost(e) {
  return jsonOutput_(handlePost_(e));
}

function handlePost_(e) {
  try {
    const body = parsePostBody_(e);
    if (body === null) return { ok: false, error: 'bad_request' };
    if (body.action === 'boardPoll') return boardPoll(body.token, body.grade, body.class, body.cursor);
    if (body.action === 'boardReport') return boardReport(body.token, body.callId, body.stage, body.displayState);
    return { ok: false, error: 'bad_request' };
  } catch (err) {
    console.error('doPost 실패');
    return { ok: false, error: 'server_error' };
  }
}

// 본문 글을 JSON 객체로 읽는다. 없거나 크거나 객체가 아니면 null.
function parsePostBody_(e) {
  const data = e && e.postData;
  if (!data || typeof data.contents !== 'string') return null;
  if (data.contents.length > POST_MAX_BYTES) return null;
  if (typeof data.length === 'number' && data.length > POST_MAX_BYTES) return null; // 실제 바이트 수 (한글은 글자당 3바이트)
  let parsed;
  try {
    parsed = JSON.parse(data.contents);
  } catch (err) {
    return null;
  }
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
}

function jsonOutput_(result) {
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
