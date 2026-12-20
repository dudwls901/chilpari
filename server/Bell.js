// U1 관리 메뉴: 종 시간(교시 시간표) 설정 창. 시트에서 `칠팔이 > 교시 시간 설정`으로 열고, 입력한 시각을 보드 대기 화면에 준다.
// 창(BellPage.html)이 부르는 함수는 bellSave, bellClear 둘이다. 이 둘은 명단 등록 창의 함수(rosterPreview, rosterRegister)와 같은 종류로,
// 화면용 공개 함수 9개에 들지 않는 시트 메뉴 창 전용이다(편집자만, 아래 규칙).
//
// 규칙
// - 창이 부르는 함수(bellSave, bellClear)와 메뉴 함수(menuBellSchedule)는 전역 함수라 교사용 웹에서도 불릴 수 있다.
//   그래서 모두 맨 먼저 편집자인지 검사하고(assertEditor_, Setup.js), 아니면 { ok: false, error: 'forbidden' }으로 거부한다.
// - 창이 부르는 함수는 { ok: true } 또는 { ok: false, error: '<코드>' }를 돌려주고, 예외 문구는 화면에 내보내지 않는다(서버 로그에는 고정 문구만).
// - 서버는 창이 보낸 표를 다시 검사한다(core/bell.js validateSchedule). 창의 검사 결과를 믿지 않는다.
// - 저장은 Script Properties 한 키(BELL_SCHEDULE, JSON)다. 학생 정보가 아니라 평문이다. 시각과 입력 숫자만 있다.
// - 보드에는 boardInfo의 응답 `bells`로 간다(bellsField_). 매번 Script Properties에서 읽고 NEIS 캐시에는 섞지 않는다(고치면 다음 새로고침에 반영).
//   읽기에 실패하거나 저장값이 깨졌으면 bells 칸을 빼고(= 종 시간 없음) boardInfo 전체는 그대로 돌려준다.
// - 그 밖의 도우미는 이름을 밑줄(_)로 끝낸다.

const BELL_KEY = 'BELL_SCHEDULE';

function menuBellSchedule() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    const stored = bellStored_();
    const page = HtmlService.createTemplateFromFile('BellPage');
    // 저장된 값은 창 안 숨은 글 칸에 JSON 글자로 끼운다(HTML 이스케이프됨). 없으면 빈 글자다.
    page.initial = stored === null ? '' : JSON.stringify({ params: stored.params, periods: stored.periods, lunch: stored.lunch });
    page.defaults = JSON.stringify(bell_.DEFAULT_PARAMS);
    ui.showModalDialog(page.evaluate().setWidth(700).setHeight(600), '교시 시간 설정');
  } catch (e) {
    ui.alert('교시 시간 설정 창을 열지 못했습니다', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

// 저장된 종 시간 { params, periods, lunch } 또는 null (없음·깨짐·읽기 실패)
function bellStored_() {
  try {
    return bell_.parseStored(PropertiesService.getScriptProperties().getProperty(BELL_KEY));
  } catch (e) {
    return null;
  }
}

// req = { params: { firstStart, classMin, breakMin, count, lunchAfter, lunchMin }, periods: [{ start, end }], lunch: { start, end } | null }
// 응답: { ok: true, periods } | { ok: false, error: forbidden | bad_request | invalid | server_error, errors?: [{ field, message }] }
function bellSave(req) {
  try {
    assertEditor_();
    if (!req || typeof req !== 'object' || Array.isArray(req)) return { ok: false, error: 'bad_request' };
    const checked = bell_.validateSchedule({ periods: req.periods, lunch: req.lunch });
    if (!checked.ok) return { ok: false, error: 'invalid', errors: checked.errors };
    const params = bell_.readParams(req.params);
    const text = bell_.serializeBells({ params, periods: checked.value.periods, lunch: checked.value.lunch });
    PropertiesService.getScriptProperties().setProperty(BELL_KEY, text);
    return { ok: true, periods: checked.value.periods.length };
  } catch (e) {
    return bellFail_('bellSave', e);
  }
}

// 저장값을 지운다 (종 시간 없음으로 돌아간다). 저장값이 없어도 ok.
function bellClear() {
  try {
    assertEditor_();
    PropertiesService.getScriptProperties().deleteProperty(BELL_KEY);
    return { ok: true };
  } catch (e) {
    return bellFail_('bellClear', e);
  }
}

function bellFail_(name, e) {
  if (e && e.code === 'forbidden') return { ok: false, error: 'forbidden' };
  console.error(name + ' 실패'); // 예외 문구는 남기지 않는다
  return { ok: false, error: 'server_error' };
}

// boardInfo 응답에 펼쳐 넣는 칸: { bells } 또는 {} (종 시간 없음). 어떤 실패도 던지지 않는다.
function bellsField_() {
  try {
    const bells = bell_.boardBells(PropertiesService.getScriptProperties().getProperty(BELL_KEY));
    return bells === null ? {} : { bells };
  } catch (e) {
    return {};
  }
}
