// 스파이크(버릴 실험): HtmlService 페이지가 외부 스크립트를 불러 google.script.run을 쓸 수 있는지 본다.
(function () {
  window.__extLoaded = true;
  function show(text) {
    var p = document.createElement('p');
    p.textContent = text;
    document.body.appendChild(p);
  }
  document.title = 'EXT_LOADED';
  show('외부 스크립트 실행됨 (origin: ' + location.origin + ')');
  if (typeof google === 'undefined' || !google.script || !google.script.run) {
    document.title = 'FAIL:no google.script.run';
    show('google.script.run 없음');
    return;
  }
  google.script.run
    .withSuccessHandler(function (r) {
      document.body.dataset.ping = r;
      document.title = 'PING:' + r;
      show('ping 성공: ' + r);
    })
    .withFailureHandler(function (e) {
      document.title = 'FAIL:' + e;
      show('ping 실패: ' + e);
    })
    .ping();
})();
