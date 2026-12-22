// U1 관리 메뉴: 연결 코드 보기(예비)·칠판 토큰 새로 만들기, 그리고 보드 요청의 토큰 검사 (이슈 #11, 2026-12-22 메뉴 정리).
//
// 규칙
// - 칠판은 QR로 연결하는 것이 기본이다(docs/spec-board-pairing.md). 연결 코드(주소#토큰)는 QR 연결이 안 될 때만 쓰는 예비 수단이다.
// - 칠판 토큰은 해시(BOARD_TOKEN_HASH, 검사용)와 평문(BOARD_TOKEN, QR 연결용, 2026-12-21 결정, 설계 6-1)으로 Script Properties에 둔다.
//   평문을 읽을 수 있는 사람은 이미 토큰을 다시 만들 수 있는 스크립트 편집자다.
// - 토큰은 세 곳에서만 만든다: `학교 등록`의 준비(없을 때, server/Directory.js), `연결 코드 보기 (예비)`(없을 때 물어보고),
//   `칠판 토큰 새로 만들기`(두 번 확인). 만들면 해시와 평문을 함께 바꿔서 이전 토큰으로 연결한 칠판은 모두 끊긴다.
// - `연결 코드 보기 (예비)`는 저장된 평문으로 연결 코드를 보여 줄 뿐 토큰을 새로 만들지 않는다(칠판이 끊기지 않는다).
//   연결 코드는 창에만 보이고 로그·시트·다른 속성에 남기지 않는다.
// - 토큰은 요청 본문(인자)으로만 받는다.
// - 연결 코드 창(ConnectionCodePage.html)에는 [파일로 받기]가 있다. 파일은 창 안(브라우저)에서만 만들어지고(chilpari-code.txt) 서버로 돌아오지 않는다.

const TOKEN_HASH_KEY = 'BOARD_TOKEN_HASH';

function sha256Hex_(text) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return bytes.map((b) => ('0' + (b < 0 ? b + 256 : b).toString(16)).slice(-2)).join('');
}

// 보드용 공개 함수가 맨 먼저 부른다. { ok: true } 또는 { ok: false, error: 'bad_token' }
function checkBoardToken_(token) {
  const stored = PropertiesService.getScriptProperties().getProperty(TOKEN_HASH_KEY);
  return token_.verifyToken(token, stored, sha256Hex_);
}

// 새 칠판 토큰을 만들어 평문(QR 연결용, server/Pairing.js BOARD_TOKEN_PROP)과 해시를 함께 저장하고 평문을 돌려준다.
// 이전 토큰으로 연결한 칠판은 모두 끊긴다. 확인은 부르는 쪽이 한다.
function makeBoardToken_() {
  const token = token_.makeToken(Utilities.getUuid(), Utilities.getUuid());
  const props = PropertiesService.getScriptProperties();
  props.setProperty(BOARD_TOKEN_PROP, token);
  props.setProperty(TOKEN_HASH_KEY, token_.hashToken(token, sha256Hex_));
  return token;
}

// 칠판 토큰 상태: 'ok'(평문과 해시가 맞음) | 'none'(해시도 평문도 없음) | 'hash_only'(해시만 있음: 평문이 생기기 전 서버, 또는 평문이 맞지 않음)
function boardTokenState_() {
  if (boardTokenPlain_() !== null) return 'ok';
  const props = PropertiesService.getScriptProperties();
  return props.getProperty(TOKEN_HASH_KEY) || props.getProperty(BOARD_TOKEN_PROP) ? 'hash_only' : 'none';
}

const BOARD_TOKEN_RECONNECT_NOTE = '연결 코드로 이미 연결한 칠판이 있다면 QR로 다시 연결해야 합니다.';

// 시트 메뉴 `연결 코드 보기 (예비)`: 저장된 토큰으로 연결 코드를 보여 준다(새로 만들지 않는다). 토큰이 없으면 만들지 묻는다.
// 함수 이름은 예전 메뉴(`연결 코드 만들기`)와 같다: 열려 있던 시트의 옛 메뉴를 눌러도 토큰이 바뀌지 않고 보기만 한다.
function menuConnectionCode() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    const url = ScriptApp.getService().getUrl();
    if (!url) {
      ui.alert('연결 코드를 보여 주지 못했습니다', '웹앱이 아직 배포되지 않았습니다. 확장 프로그램 > Apps Script > 배포 > 새 배포(웹 앱)를 먼저 하세요.', ui.ButtonSet.OK);
      return;
    }
    let token = boardTokenPlain_();
    let note = '';
    if (token === null) {
      const state = boardTokenState_();
      const message = state === 'none'
        ? '칠판 토큰이 아직 없습니다. 지금 만들까요? (보통은 `학교 등록`이 알아서 만듭니다)'
        : '이 서버에는 연결 코드를 다시 보여 줄 토큰이 없습니다. 새로 만들까요? ' + BOARD_TOKEN_RECONNECT_NOTE;
      if (ui.alert('칠판 토큰을 만들까요?', message, ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
      token = makeBoardToken_();
      note = '칠판 토큰을 새로 만들었습니다.';
    }
    // 코드는 창에 끼워 보여 준다. 창은 서버 함수를 부르지 않는다(공개 함수가 늘지 않는다). [파일로 받기]는 창 안에서만 일어난다.
    const page = HtmlService.createTemplateFromFile('ConnectionCodePage');
    page.code = token_.makeConnectionCode(url, token);
    page.note = note;
    ui.showModalDialog(page.evaluate().setWidth(640).setHeight(440), '연결 코드 (예비)');
  } catch (e) {
    ui.alert('연결 코드를 보여 주지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

// 시트 메뉴 `칠판 토큰 새로 만들기`: 두 번 확인한 뒤 토큰(해시·평문)을 바꾼다. 모든 칠판이 끊긴다. 토큰이 새어 나갔거나 낯선 연결이 있을 때 쓴다.
function menuBoardTokenRenew() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    const first = ui.alert(
      '칠판 토큰을 새로 만들까요?',
      '모든 칠판이 끊기고 QR로 다시 연결해야 합니다. 칠판 연결 기록에 낯선 승인이 있거나 연결 코드가 새어 나갔을 때 씁니다. (교사용 링크에는 영향이 없습니다)',
      ui.ButtonSet.YES_NO
    );
    if (first !== ui.Button.YES) return;
    const second = ui.alert('한 번 더 확인합니다', '정말 새로 만들까요? 지금 연결된 칠판은 모두 호출을 받지 못하게 되고, 교실마다 QR로 다시 연결해야 합니다.', ui.ButtonSet.YES_NO);
    if (second !== ui.Button.YES) return;
    makeBoardToken_();
    ui.alert('칠판 토큰을 새로 만들었습니다', '이전 토큰은 이제 쓸 수 없습니다. 교실마다 칠판 앱에서 QR로 다시 연결해 주세요.', ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('칠판 토큰을 새로 만들지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}
