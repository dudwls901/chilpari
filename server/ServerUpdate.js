// U1 서버 코드 업데이트 (이슈 #180, docs/design-server-update.md, 2026-12-27 결정: 공개 업데이트 페이지).
// 시트 메뉴 `칠팔이 > 서버 업데이트`(편집자만)가 작은 창(ServerUpdatePage.html)을 연다. 창은 지금 버전, 공개된 최신 버전,
// 그리고 개발자 공개 페이지의 업데이트 페이지(/update/)를 새 탭으로 여는 단추를 보인다. 실제 업데이트는 그 페이지가
// 관리자 본인의 구글 로그인(그때마다 허용)으로 Apps Script API를 불러서 한다.
//
// 왜 시트 안에서 하지 않나: 시트에 붙은 스크립트의 기본 Cloud 프로젝트는 숨겨져 있어 Apps Script API를 켤 수 없다
// (2026-12-27 테스트 계정에서 "Apps Script API has not been used in project … or it is disabled", 콘솔은 resourcemanager.projects.get 누락).
// API를 켜야 하는 프로젝트는 토큰을 만든 OAuth 클라이언트의 프로젝트라서, 개발자 프로젝트의 클라이언트를 쓰는 업데이트 페이지는 된다.
//
// 규칙
// - 업데이트 페이지로 넘기는 값은 스크립트 ID·웹앱 배포 ID·지금 버전뿐이고, 주소의 조각(#)에만 넣는다(GitHub Pages로 가지 않는다).
//   학생 정보·교사 열쇠·칠판 토큰·웹앱 주소는 넘기지 않는다(절대 규칙 2).
// - 배포 ID는 `?page=listcheck`로 점검한 지금 웹앱 주소에서만 꺼낸다(webAppUrlAuto_). 모르면 넘기지 않고, 페이지가 웹앱 배포가 하나뿐일 때만 그것을 쓴다.
// - 이 스크립트는 Apps Script API를 부르지 않고, 그 권한(프로젝트·배포 관리)도 갖지 않는다.

function menuServerUpdate() {
  const ui = SpreadsheetApp.getUi();
  try {
    assertEditor_();
    const view = serverUpdateView_();
    const tpl = HtmlService.createTemplateFromFile('ServerUpdatePage');
    tpl.current = view.current;
    tpl.latest = view.latest;
    tpl.newer = view.newer;
    tpl.pageUrl = view.pageUrl;
    tpl.deployKnown = view.deployKnown;
    tpl.installGuide = guideUrls_().install; // 공개 값(설치 안내)
    ui.showModalDialog(tpl.evaluate().setWidth(520).setHeight(420), '칠팔이 서버 업데이트');
  } catch (e) {
    ui.alert('서버 업데이트 창을 열지 못했습니다', e && e.code === 'forbidden' ? String(e.message) : '알 수 없는 오류가 났습니다. 잠시 뒤 다시 시도해 주세요.', ui.ButtonSet.OK);
  }
}

// 창에 보일 값. 최신 버전은 지금 한 번 release/latest.json을 읽고(server/Version.js), 못 읽으면 저장된 값을 쓴다.
// 결과 { current, latest(모르면 ''), newer, pageUrl(업데이트 페이지 + 조각, 만들 수 없으면 ''), deployKnown }
function serverUpdateView_() {
  const current = version_.SERVER_VERSION;
  let latest = fetchLatestRelease_();
  if (latest === null) latest = PropertiesService.getScriptProperties().getProperty(RELEASE_LATEST_PROP) || '';
  const auto = webAppUrlAuto_();
  const deploymentId = auto.url ? serverUpdate_.deploymentIdFromUrl(auto.url) : null;
  const fragment = serverUpdate_.buildUpdateFragment({ scriptId: ScriptApp.getScriptId(), deploymentIds: deploymentId ? [deploymentId] : [], version: current });
  return {
    current,
    latest,
    newer: latest !== '' && version_.isNewerRelease(current, latest),
    pageUrl: fragment === null ? '' : guideUrls_().update + fragment,
    deployKnown: deploymentId !== null,
  };
}
