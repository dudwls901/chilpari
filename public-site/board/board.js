// 웹 칠판 입구(/board/, 2026-12-31 결정). 칠판 앱을 쓸 수 없을 때 칠판 브라우저에서 학교를 찾아 그 학교 서버의 웹 칠판(?page=board)을 연다.
//
// 규칙
// - 보내는 것은 학교 이름 검색어 하나뿐이다: 공개 학교 목록에 GET ?q=<검색어> (config.js의 CHILPARI_DIRECTORY_URL, 빌드가 server/Directory.js에서 만든다).
//   쿠키·리퍼러 없이 보낸다. 토큰·열쇠·학생 정보는 이 페이지에 없다.
// - 학교를 누르면 이 창을 <학교 서버 주소>?page=board로 옮긴다. 학년·반 → QR 연결은 학교 서버의 웹 칠판이 한다(core/board-pairing.js).
//   웹 칠판은 학교 서버가 연 페이지라 학교를 다시 묻지 않으므로 넘길 것이 없다.
// - 고른 학교(이름·공개 서버 주소)만 이 브라우저의 localStorage에 둔다(다음에 [이 학교 칠판 열기]).
// - 오래된 칠판 브라우저(크로미움 80 무렵)에서도 돌게 ES2017까지만 쓴다(?. ?? replaceAll 없음). 화면 글자는 textContent로만 넣는다.
// - 규칙 부분(검색어 다듬기·주소·응답 읽기)은 window.chilpariBoardEntry로 내놓아 Node에서 시험한다(tools/public-pages.test.mjs).
(function (root) {
  'use strict';

  var QUERY_MIN = 2;
  var QUERY_MAX = 20;
  var MAX_SCHOOLS = 20;
  var TEXT_MAX = 60;
  var LAST_KEY = 'chilpari.boardEntry.last';
  // 학교 서버 주소로 받는 모양: 구글 웹앱 배포 주소(core/directory-link.js isWebAppUrl과 같다)
  var WEB_APP_RE = /^https:\/\/script\.google\.com\/(?:a\/macros\/[A-Za-z0-9.-]{1,100}\/|macros\/)s\/[A-Za-z0-9_-]{10,200}\/exec$/;

  var TEXT = {
    notReady: '공개 학교 목록이 아직 준비되지 않았습니다. 학교 관리자 선생님께 학교 서버 주소를 받아 끝에 ?page=board를 붙여 여세요.',
    tooShort: '학교 이름을 두 글자 이상 넣으세요.',
    searching: '찾는 중…',
    none: '찾는 학교가 없습니다. 칠팔이를 설치하고 학교 등록을 마친 학교만 검색됩니다. 학교 담당 선생님께 학교 등록을 했는지 물어보세요.',
    found: function (n, more) { return '학교 ' + n + '곳' + (more ? ' (더 있습니다. 이름을 더 넣으면 좁혀집니다)' : '') + '. 우리 학교를 누르세요.'; },
    failed: '공개 학교 목록에 닿지 못했습니다. 인터넷 연결을 확인하고 다시 찾으세요.',
    opening: function (name) { return name + ' 칠판 화면을 여는 중…'; },
  };

  function isWebAppUrl(s) {
    return typeof s === 'string' && s.length <= 400 && WEB_APP_RE.test(s);
  }

  // 검색어: 앞뒤 공백을 떼고 20자까지. 두 글자 미만이면 null (앱의 PairingWire.normalizeQuery와 같다)
  function normalizeQuery(raw) {
    var q = typeof raw === 'string' ? raw.trim() : '';
    if (Array.from(q).length < QUERY_MIN) return null;
    return Array.from(q).slice(0, QUERY_MAX).join('');
  }

  function searchUrl(directoryUrl, query) {
    if (!isWebAppUrl(directoryUrl)) return null;
    var q = normalizeQuery(query);
    if (q === null) return null;
    return directoryUrl + (directoryUrl.indexOf('?') >= 0 ? '&' : '?') + 'q=' + encodeURIComponent(q);
  }

  function cleanText(v) {
    if (typeof v !== 'string') return '';
    var t = v.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    return Array.from(t).slice(0, TEXT_MAX).join('');
  }

  // 목록 응답 → { ok: true, schools: [{ name, region, kind, url }], more } 또는 { ok: false }. 학교 서버 주소 모양이 아닌 줄은 버린다
  function parseSearch(body) {
    if (!body || typeof body !== 'object' || body.ok !== true || !Array.isArray(body.schools)) return { ok: false };
    var out = [];
    for (var i = 0; i < body.schools.length && out.length < MAX_SCHOOLS; i++) {
      var s = body.schools[i];
      if (!s || typeof s !== 'object') continue;
      var name = cleanText(s.name);
      if (name === '' || !isWebAppUrl(s.url)) continue;
      out.push({ name: name, region: cleanText(s.region), kind: cleanText(s.kind), url: s.url });
    }
    return { ok: true, schools: out, more: body.more === true };
  }

  // 학교 서버 주소 → 웹 칠판 주소. 주소 모양이 아니면 null
  function boardUrl(serverUrl) {
    return isWebAppUrl(serverUrl) ? serverUrl + '?page=board' : null;
  }

  function schoolMeta(s) {
    return [s.region, s.kind].filter(function (t) { return t !== ''; }).join(' · ');
  }

  // 지난번에 연 학교(localStorage). 모양이 틀리면 null
  function parseLast(raw) {
    var v;
    try { v = JSON.parse(raw); } catch (e) { return null; }
    if (!v || typeof v !== 'object') return null;
    var name = cleanText(v.name);
    return name !== '' && isWebAppUrl(v.url) ? { name: name, url: v.url } : null;
  }

  function serializeLast(school) {
    return JSON.stringify({ name: school.name, url: school.url });
  }

  // env: { document, location, fetch, storage(없으면 null), directoryUrl }
  function start(env) {
    var doc = env.document;
    var $ = function (id) { return doc.getElementById(id); };
    var busy = false;

    function status(text, bad) {
      $('status').textContent = text;
      $('status').className = bad ? 'status bad' : 'status';
    }

    function remember(school) {
      try { if (env.storage) env.storage.setItem(LAST_KEY, serializeLast(school)); } catch (e) { /* 저장하지 못해도 연다 */ }
    }

    function open(school) {
      var url = boardUrl(school.url);
      if (url === null) return;
      remember(school);
      status(TEXT.opening(school.name), false);
      env.location.assign(url);
    }

    function render(result) {
      var list = $('results');
      while (list.firstChild) list.removeChild(list.firstChild);
      if (result.schools.length === 0) { status(TEXT.none, true); return; }
      status(TEXT.found(result.schools.length, result.more), false);
      result.schools.forEach(function (s) {
        var li = doc.createElement('li');
        var b = doc.createElement('button');
        b.type = 'button';
        var n = doc.createElement('span');
        n.className = 'name';
        n.textContent = s.name;
        b.appendChild(n);
        var meta = schoolMeta(s);
        if (meta !== '') {
          var m = doc.createElement('span');
          m.className = 'meta';
          m.textContent = meta;
          b.appendChild(m);
        }
        b.addEventListener('click', function () { open(s); });
        li.appendChild(b);
        list.appendChild(li);
      });
    }

    function search() {
      if (busy) return;
      var url = searchUrl(env.directoryUrl, $('q').value);
      if (url === null) { status(isWebAppUrl(env.directoryUrl) ? TEXT.tooShort : TEXT.notReady, true); return; }
      busy = true;
      $('go').disabled = true;
      status(TEXT.searching, false);
      env.fetch(url, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'follow' })
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (body) {
          var r = parseSearch(body);
          if (r.ok) render(r); else status(TEXT.failed, true);
        }, function () { status(TEXT.failed, true); })
        .then(function () { busy = false; $('go').disabled = false; });
    }

    $('find').addEventListener('submit', function (ev) { ev.preventDefault(); search(); });

    var last = null;
    try { last = env.storage ? parseLast(env.storage.getItem(LAST_KEY)) : null; } catch (e) { last = null; }
    if (last) {
      $('last-name').textContent = last.name;
      $('last-open').href = boardUrl(last.url);
      $('last-open').addEventListener('click', function (ev) { ev.preventDefault(); open(last); });
      $('last').hidden = false;
    }
    if (!isWebAppUrl(env.directoryUrl)) {
      status(TEXT.notReady, true);
      $('go').disabled = true;
    }
  }

  var api = { QUERY_MIN: QUERY_MIN, QUERY_MAX: QUERY_MAX, MAX_SCHOOLS: MAX_SCHOOLS, LAST_KEY: LAST_KEY, TEXT: TEXT, isWebAppUrl: isWebAppUrl, normalizeQuery: normalizeQuery, searchUrl: searchUrl, parseSearch: parseSearch, boardUrl: boardUrl, schoolMeta: schoolMeta, parseLast: parseLast, serializeLast: serializeLast, start: start };
  root.chilpariBoardEntry = api;

  if (root.document && root.document.getElementById && root.document.getElementById('find')) {
    var storage = null;
    try { storage = root.localStorage; } catch (e) { storage = null; }
    start({ document: root.document, location: root.location, fetch: root.fetch.bind(root), storage: storage, directoryUrl: typeof root.CHILPARI_DIRECTORY_URL === 'string' ? root.CHILPARI_DIRECTORY_URL : '' });
  }
})(typeof window !== 'undefined' ? window : this);
