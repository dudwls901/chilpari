// U1 화면 코드 업데이트 2단계 (docs/design-auto-update.md 7장, docs/decisions.md `화면 코드 업데이트 (2026-12-23 결정)`).
// 보드(?page=board)·교사용 웹(?page=teacher)은 지금처럼 학교 서버가 연다(Code.js doGet). 페이지 안의 껍데기(server/screen_loader.html,
// 원본 core/screen-update.js)가 개발자 공개 페이지의 /api<API_VERSION>/에서 서명된 화면 코드를 받아 확인한 뒤 그리고,
// 받지 못하거나 확인에 실패하면 이 서버에 든 내장본(BoardPage.html·TeacherPage.html의 화면)을 그린다.
//
// 규칙
// - 자동 업데이트가 기본이다. 학교 관리자가 시트 메뉴 `화면 자동 업데이트 켜기·끄기`로 끌 수 있다(Script Properties SCREEN_UPDATE='off').
//   끄면 공개 페이지에 아무것도 묻지 않고 내장본만 쓴다.
// - 공개 페이지에는 주소만 있는 GET이 간다. 학교 서버 주소·토큰·열쇠·학생 정보는 가지 않는다(절대 규칙 2, core/screen-update.js).
// - 공개 페이지 주소와 서명 공개키는 공개 값이다. 저장소에서 공개 페이지 주소를 쓰는 곳은 아래 한 줄뿐이다(절대 규칙 4 예외, 위생 검사가 확인).
//   앱(android/)은 빌드할 때 이 파일에서 주소를 읽는다.
// - 공개키가 자리표시자('')이면 껍데기는 공개 페이지에 묻지 않고 내장본만 쓴다(닫힌 쪽으로 실패). 진짜 공개키를 넣는 방법: docs/screen-signing.md

const SCREEN_PAGE_URL = 'https://dudwls901.github.io/chilpari/';
// 화면 코드 서명 공개키 (ECDSA P-256, 압축하지 않은 점 65바이트의 base64). 자리표시자: ''
const SCREEN_PUBLIC_KEY = 'BJtVaL4i4xyjKMejiMPnKU8C6eEA7KyVLHfnS/j57FCZ5ojr3nX/GQNkJoX0UkX3bJADXDxxNOVYAKaLaLwV74Q=';

// 그림 안내 주소(2026-12-26): 같은 개발자 공개 페이지의 정적 안내(설치 안내 guide/, 교사 안내 guide/teacher/).
// 서버 업데이트 페이지(update/, 2026-12-27 결정)도 같은 페이지 안에 있다. 메뉴 `서버 업데이트` 창만 연다(server/ServerUpdate.js).
// 새 주소를 따로 쓰지 않고 SCREEN_PAGE_URL에서 만든다(절대 규칙 4). 공개 값이라 창·교사용 화면에 끼워도 된다.
// 문의·소식 페이지(contact/, 2026-12-30 결정)도 같은 공개 페이지 안의 정적 페이지다. 교사용 웹 바닥·보드 진단·교사용 링크 창이 가리킨다.
// 안내 페이지는 읽기만 하는 정적 페이지다. 링크는 새 탭으로 열고 referrer를 보내지 않는다(교사용 웹 주소의 열쇠가 새지 않게).
function guideUrls_() {
  return { install: SCREEN_PAGE_URL + 'guide/', teacher: SCREEN_PAGE_URL + 'guide/teacher/', update: SCREEN_PAGE_URL + 'update/', contact: SCREEN_PAGE_URL + 'contact/' };
}

// 칠팔이 아이콘 주소(2026-12-28, docs/design-teacher-shortcut.md): 같은 공개 페이지의 정적 그림(/icon/, tools/make-app-icons.mjs).
// png는 탭·바로가기·홈 화면 아이콘(HtmlOutput.setFaviconUrl), ico는 교사용 웹이 만드는 윈도우 바로가기 파일(.url)의 아이콘.
// 화면 자동 업데이트를 끈 학교는 공개 페이지에 아무것도 묻지 않기로 했으므로 아이콘도 쓰지 않는다(빈 값, 브라우저 기본 아이콘).
// 아이콘 요청에는 학교 정보가 없다: 탭 아이콘은 바깥 페이지(script.google.com)가 받고 브라우저 기본 정책상 Referer는 많아야 출처뿐이다(열쇠가 든 주소 전체는 가지 않는다).
function appIconUrls_() {
  if (!screenUpdateEnabled_()) return { png: '', ico: '' };
  return { png: SCREEN_PAGE_URL + 'icon/chilpari-192.png', ico: SCREEN_PAGE_URL + 'icon/chilpari.ico' };
}

// HtmlOutput에 탭 아이콘을 붙인다(자동 업데이트를 껐으면 그대로)
function withAppIcon_(output) {
  const png = appIconUrls_().png;
  return png ? output.setFaviconUrl(png) : output;
}

// 자동 업데이트가 켜져 있나. 값이 없거나 'off'가 아니면 켜짐(기본)
function screenUpdateEnabled_() {
  try {
    return PropertiesService.getScriptProperties().getProperty(screenUpdate_.SCREEN_UPDATE_PROP) !== 'off';
  } catch (e) {
    return true;
  }
}

// doGet이 보드·교사용 템플릿에 넣는 껍데기 설정. 템플릿은 <?= ?>로 글자 그대로(이스케이프해서) 끼운다
function screenShellFields_(tpl) {
  tpl.screenMode = screenUpdateEnabled_() ? 'on' : 'off';
  tpl.screenBase = SCREEN_PAGE_URL;
  tpl.screenKey = SCREEN_PUBLIC_KEY;
  tpl.screenApi = String(version_.API_VERSION);
  tpl.screenVersion = version_.SERVER_VERSION;
  tpl.contactPage = guideUrls_().contact; // 문의·소식 페이지 주소(공개 값). 교사용 웹 바닥 링크·보드 진단 화면이 쓴다(2026-12-30)
  return tpl;
}

// 시트 메뉴 `화면 자동 업데이트 켜기·끄기`: 지금 상태를 보여 주고 바꿀지 묻는다
function menuScreenUpdate() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    const props = PropertiesService.getScriptProperties();
    const on = props.getProperty(screenUpdate_.SCREEN_UPDATE_PROP) !== 'off';
    const answer = on
      ? ui.alert(
          '화면 자동 업데이트: 켜짐',
          '지금은 칠판·교사용 화면을 열 때 칠팔이 공개 페이지에서 서명이 확인된 새 화면을 받아 씁니다. 받지 못하면 이 학교 서버에 든 화면을 씁니다.\n\n' +
            '끄면 이 학교 서버에 든 화면만 씁니다(서버 코드를 업데이트할 때만 화면이 바뀝니다).\n\n끌까요?',
          ui.ButtonSet.YES_NO
        )
      : ui.alert(
          '화면 자동 업데이트: 꺼짐',
          '지금은 이 학교 서버에 든 화면만 씁니다.\n\n켜면 칠판·교사용 화면을 열 때 칠팔이 공개 페이지에서 서명이 확인된 새 화면을 받아 씁니다. 학생 정보·토큰·열쇠는 공개 페이지로 가지 않습니다.\n\n켤까요?',
          ui.ButtonSet.YES_NO
        );
    if (answer !== ui.Button.YES) return;
    if (on) props.setProperty(screenUpdate_.SCREEN_UPDATE_PROP, 'off');
    else props.deleteProperty(screenUpdate_.SCREEN_UPDATE_PROP);
    ui.alert(
      on ? '화면 자동 업데이트를 껐습니다' : '화면 자동 업데이트를 켰습니다',
      '칠판·교사용 화면을 다음에 열 때(새로 고침 포함)부터 적용됩니다.',
      ui.ButtonSet.OK
    );
  } catch (e) {
    ui.alert('화면 자동 업데이트를 바꾸지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}
