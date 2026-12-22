// U1 관리 메뉴: 연결 코드 만들기, 그리고 보드 요청의 토큰 검사 (이슈 #11).
//
// 규칙
// - 연결 코드는 화면의 안내창에 한 번만 보여 주고, 로그·시트에 남기지 않는다.
// - 해시는 Script Properties의 BOARD_TOKEN_HASH(검사용)에 둔다. 다시 만들면 덮어써서 이전 코드는 쓸 수 없게 된다.
// - 칠판 QR 연결(2026-12-21 결정, 설계 6-1): 칠판이 학교 서버에서 토큰을 직접 받으려면 서버가 평문을 알아야 하므로
//   평문도 Script Properties BOARD_TOKEN에 둔다. 읽을 수 있는 사람은 이미 토큰을 다시 만들 수 있는 스크립트 편집자다.
//   이 메뉴가 생기기 전에 만든 서버(해시만 있음)는 QR 연결이 not_ready이고, 이 메뉴를 한 번 다시 하면 준비된다.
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

function menuConnectionCode() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    const url = ScriptApp.getService().getUrl();
    if (!url) {
      ui.alert('연결 코드를 만들지 못했습니다', '웹앱이 아직 배포되지 않았습니다. 확장 프로그램 > Apps Script > 배포 > 새 배포(웹 앱)를 먼저 하세요.', ui.ButtonSet.OK);
      return;
    }
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty(TOKEN_HASH_KEY)) {
      const answer = ui.alert('연결 코드를 다시 만들까요?', '이전에 만든 연결 코드는 쓸 수 없게 됩니다. 이미 연결한 보드는 새 코드로 다시 연결해야 합니다. QR로 연결한 칠판도 모두 다시 연결해야 합니다.', ui.ButtonSet.YES_NO);
      if (answer !== ui.Button.YES) return;
    }
    const token = token_.makeToken(Utilities.getUuid(), Utilities.getUuid());
    const code = token_.makeConnectionCode(url, token);
    props.setProperty(BOARD_TOKEN_PROP, token); // QR 연결용 평문 (server/Pairing.js)
    props.setProperty(TOKEN_HASH_KEY, token_.hashToken(token, sha256Hex_));
    // 코드는 창에 한 번만 끼워 보여 준다. 창은 서버 함수를 부르지 않는다(공개 함수가 늘지 않는다). [파일로 받기]는 창 안에서만 일어난다.
    const page = HtmlService.createTemplateFromFile('ConnectionCodePage');
    page.code = code;
    ui.showModalDialog(page.evaluate().setWidth(640).setHeight(420), '연결 코드');
  } catch (e) {
    ui.alert('연결 코드를 만들지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}
