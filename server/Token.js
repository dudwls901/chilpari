// U1 관리 메뉴: 연결 코드 만들기, 그리고 보드 요청의 토큰 검사 (이슈 #11).
//
// 규칙
// - 토큰 평문과 연결 코드는 화면의 안내창에 한 번만 보여 주고, 로그·시트·속성 어디에도 남기지 않는다. 저장하는 것은 해시뿐이다.
// - 해시는 Script Properties의 BOARD_TOKEN_HASH에 둔다. 다시 만들면 덮어써서 이전 코드는 쓸 수 없게 된다.
// - 토큰은 요청 본문(인자)으로만 받는다.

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
      const answer = ui.alert('연결 코드를 다시 만들까요?', '이전에 만든 연결 코드는 쓸 수 없게 됩니다. 이미 연결한 보드는 새 코드로 다시 연결해야 합니다.', ui.ButtonSet.YES_NO);
      if (answer !== ui.Button.YES) return;
    }
    const token = token_.makeToken(Utilities.getUuid(), Utilities.getUuid());
    const code = token_.makeConnectionCode(url, token);
    props.setProperty(TOKEN_HASH_KEY, token_.hashToken(token, sha256Hex_));
    ui.alert('연결 코드 (이 창을 닫으면 다시 볼 수 없습니다)', '아래 코드를 복사해서 보드에 붙여넣으세요.\n\n' + code, ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('연결 코드를 만들지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}
