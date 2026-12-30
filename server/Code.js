// U1 학교 서버 진입점. 웹앱 주소로 들어오면 doGet이 응답한다.
//   (기본)        'chilpari server: ok'  (서버가 살아 있고 설정이 맞는지 확인하는 글자)
//   ?page=board   웹 보드 화면 (이슈 #21~). &lay=a|b|c&mode=dark|light|auto는 화면 모양 미리보기(저장하지 않음)
//   ?page=teacher 교사용 웹 호출 화면 (이슈 #18~). &k=<열쇠>는 교사용 링크 열쇠 (server/TeacherKey.js)
//   ?page=listcheck&n=<확인값>  공개 학교 목록 서비스의 등록 확인(Directory.js). 글자 한 줄만 답하고 아무것도 바꾸지 않는다
//                     &o=1이면 데이터 이전 ① 담당자 바꾸기의 실행 계정 확인(Handover.js handoverProbeAnswer_): 시트 메뉴가 먼저 적어 둔 확인값이
//                     있을 때만 웹앱 실행 계정의 해시를 Script Properties에 적는다. 응답 본문은 같다
//   ?page=approve 칠판 연결 승인 화면(폰 기본 카메라로 QR을 찍었을 때의 지름길, 2026-12-24부터 승인의 기본은 교사용 웹 안). &r=<요청번호>. 화면은 상태를 바꾸지 않고, 승인은 화면 안 google.script.run(pairDecide)으로만 (server/Pairing.js)
//   doPost        JSON 본문 {action, ...}. 화면이 없는 보드(안드로이드 서비스)용 (이슈 #53). 칠판 QR 연결의 pairClasses·pairStart·pairClaim도 여기로 온다.
//                 데이터 이전 ②의 서버 사이 가져오기 handover와 칠판의 새 서버 확인 boardKnow도 여기로 온다(server/HandoverMove.js)
// 화면에서 부를 수 있는 함수는 13개(sendCall, boardPoll, boardReport, listNotices, pairStart, pairInfo 등)이고 각각 자기 파일에 있다.
// 교사용 6개는 첫 인자로 교사용 링크 열쇠를 받는다(server/TeacherKey.js). 교사용 웹·승인 화면의 pairInfo·pairDecide도 같은 열쇠를 받는다.
//
// 규칙: 화면(google.script.run)에서 부를 함수가 아니면 이름을 밑줄(_)로 끝낸다.
// core_generated.js와 core_client.html은 직접 고치지 않는다 (npm run sync:core).

function doGet(e) {
  const page = e && e.parameter ? e.parameter.page : '';
  if (page === 'board' || page === 'teacher') handoverRunAsSeen_(); // 웹앱 실행 계정 해시를 한 시간에 한 번 맞춘다(담당자 바뀜 알림용, Handover.js)
  if (page === 'board') {
    // 미리보기 값(?lay=a|b|c&mode=dark|light|auto)은 허용된 값만 화면에 넘긴다 (저장하지 않는다)
    const tpl = HtmlService.createTemplateFromFile('BoardPage');
    const preview = boardTheme_.parsePreview(e.parameter);
    tpl.previewLay = preview.lay;
    tpl.previewMode = preview.mode;
    screenShellFields_(tpl); // 화면 코드 업데이트 껍데기 설정 (server/ScreenUpdate.js)
    return withAppIcon_(tpl.evaluate())
      .setTitle('칠팔이 보드')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  if (page === 'teacher') {
    // 교사용 링크 열쇠(&k=): 모양이 맞을 때만 화면에 끼워 준다. 서버에 열쇠가 있는지도 알려 준다(없으면 이행 중이라 열쇠 없이 쓴다)
    const keyInfo = teacherPageKeyInfo_(e.parameter);
    const tpl = HtmlService.createTemplateFromFile('TeacherPage');
    tpl.teacherKey = keyInfo.urlKey;
    tpl.keyRequired = keyInfo.required ? 'yes' : 'no';
    tpl.approveBase = keyInfo.required ? webAppUrl_() : ''; // 승인 화면 주소. 옛 화면 코드(`이어서 승인` 카드)와의 약속이라 남긴다 (열쇠가 없는 서버는 승인이 없다)
    tpl.teacherGuide = guideUrls_().teacher; // 머리줄 `사용법` 링크(교사 안내, 공개 값. server/ScreenUpdate.js)
    tpl.appIcon = appIconUrls_().ico; // `바로가기 만들기`의 윈도우 바로가기 파일 아이콘(공개 값, 자동 업데이트를 껐으면 ''). 2026-12-28
    screenShellFields_(tpl);
    return withAppIcon_(tpl.evaluate()) // 탭·바로가기·홈 화면 아이콘 (docs/design-teacher-shortcut.md)
      .setTitle('칠팔이 호출')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  }
  if (page === 'listcheck') {
    if (e.parameter.o === '1') handoverProbeAnswer_(e.parameter);
    return directoryListcheck_(e.parameter);
  }
  if (page === 'approve') {
    // 요청번호(&r=)는 모양이 맞을 때만 화면에 끼운다. 열쇠는 주소로 받지 않는다(화면이 이 기기 저장소에서 꺼낸다)
    const r = e.parameter && typeof e.parameter.r === 'string' && pairing_.isRequestId(e.parameter.r) ? e.parameter.r : '';
    const tpl = HtmlService.createTemplateFromFile('ApprovePage');
    tpl.requestId = r;
    return withAppIcon_(tpl.evaluate())
      .setTitle('칠팔이 칠판 연결')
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

// 보드·교사용 화면의 내장본용: <script>로 감싼 파일(core_client)을 실행되지 않는 글 <script type="text/x-chilpari-builtin">로 끼운다.
// 껍데기(server/screen_loader.html)가 공개 페이지 화면을 쓰지 않기로 정했을 때만 이 글을 실행한다(server/ScreenUpdate.js).
function includeBuiltin_(name) {
  const text = include_(name);
  const open = '<script>';
  if (text.indexOf(open) !== 0) throw new Error(name + ': <script>로 시작하지 않습니다');
  return '<script type="text/x-chilpari-builtin" data-part="core">' + text.slice(open.length);
}

// ---- doPost: 화면 없는 보드(안드로이드 서비스)용 JSON 진입점 (이슈 #53, docs/spec-poc1.md 5-6) ----
// - action은 boardPoll, boardReport와 칠판 QR 연결의 pairClasses, pairStart, pairClaim, 데이터 이전 ②의 handover, boardKnow 일곱 가지뿐이다
//   (handover는 이전 코드의 비밀이 맞을 때만, boardKnow는 토큰을 주고받지 않는 HMAC 확인, docs/design-handover.md 8장). sendCall·pairInfo·pairDecide 등 나머지는
//   모두 bad_request다 (호출 보내기·승인을 스크립트로 쏠 길을 만들지 않는다. 승인은 교사용 웹·승인 화면 안에서만).
// - 토큰·S는 JSON 본문으로만 받는다. 주소(e.parameter)와 헤더는 읽지 않는다.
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
    if (body.action === 'boardPoll') {
      const polled = boardPoll(body.token, body.grade, body.class, body.cursor);
      if (polled && polled.ok === true) handoverRunAsSeen_(); // 토큰이 맞을 때만, 한 시간에 한 번(캐시). 담당자 바뀜 알림용(Handover.js)
      return polled;
    }
    if (body.action === 'boardReport') return boardReport(body.token, body.callId, body.stage, body.displayState);
    if (body.action === 'pairClasses') return pairClassesPost_();
    if (body.action === 'pairStart') return pairStart(body.h, body.grade, body.class);
    if (body.action === 'pairClaim') return pairClaim(body.r, body.s);
    if (body.action === 'handover') return handoverPost_(body);
    if (body.action === 'boardKnow') return boardKnowPost_(body);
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
