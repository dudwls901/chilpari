// 칠팔이 서버 업데이트 페이지의 화면과 구글 로그인 (이슈 #180, docs/design-server-update.md, 2026-12-27 결정).
// 무엇을 어떤 순서로 부를지는 core/update-page.js(빌드가 ./core/로 복사)가 정한다. 이 파일은 화면 글자·단추와 구글 로그인 라이브러리만 다룬다.
// 조각에 m=owner가 있으면 데이터 이전 ① 담당자 바꾸기 모드다(docs/design-handover.md 3-2): 시트의 새 주인이 로그인해 같은 웹앱 배포를
// 새 버전으로 옮긴다(주소 그대로). 서버 코드가 이미 최신이면 내용은 바꾸지 않는다(planRun).
//
// 규칙
// - 학교 값(스크립트 ID·배포 ID·지금 버전)은 주소의 조각(#)에서만 읽고, 읽자마자 주소창에서 지운다(history.replaceState).
// - 접근 토큰은 이 모듈의 변수에만 둔다. 브라우저 저장소에 두지 않고, script.googleapis.com 말고는 보내지 않는다. 끝나면 돌려준다(revoke).
// - 구글 로그인 창은 단추를 누를 때만 연다(팝업 차단을 피하려고 누른 그 순간에 부른다).
// - 화면 글자는 textContent로만 넣는다.
import { OAUTH_CLIENT_ID } from './config.js';
import { PUBLIC_KEY } from './key.js';
import { parseUpdateFragment } from './core/server-update.js';
import {
  UPDATE_SCOPES, USER_SETTINGS_URL, MANUAL_DEPLOY_TEXT, OWNER_MANUAL_DEPLOY_TEXT,
  loadServerBundle, bundleProblemText, makeScriptApi, preflight, applyUpdate, newUpdateState, apiText, planRun, versionDescription,
} from './core/update-page.js';

const GIS_SRC = 'https://accounts.google.com/gsi/client';
const CLIENT_ID_RE = /^[0-9]{6,30}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com$/;

// env: { document, location, history, fetch, subtle, loadGis() → Promise<google.accounts.oauth2>, clientId, publicKey, addPageHide(fn) }
export function start(env) {
  const doc = env.document;
  const $ = (id) => doc.getElementById(id);
  const show = (id, on = true) => { $(id).hidden = !on; };
  const status = (text, bad = false) => { $('status').textContent = text; $('status').className = bad ? 'status bad' : 'status'; };

  // 1. 조각을 읽고 주소창에서 지운다(준비 중이어도 지운다)
  const target = parseUpdateFragment(env.location.hash);
  if (env.location.hash) env.history.replaceState(null, '', env.location.pathname + env.location.search);

  if (!CLIENT_ID_RE.test(String(env.clientId || ''))) {
    status('업데이트 페이지는 아직 준비 중입니다. 지금은 설치 안내의 업데이트 방법(사본 새로 받기)을 써 주세요.');
    return { state: 'not_ready' };
  }
  if (!target.ok) {
    status(target.reason === 'empty'
      ? '이 페이지는 학교 시트에서 엽니다. 시트 메뉴 칠팔이 > 서버 업데이트를 누르고 [업데이트 페이지 열기]를 눌러 주세요. (새로 고침하면 다시 열어야 합니다.)'
      : '링크 모양이 맞지 않습니다. 시트 메뉴 칠팔이 > 서버 업데이트에서 다시 열어 주세요.', true);
    return { state: 'no_target' };
  }

  $('settings-link').href = USER_SETTINGS_URL;
  const owner = target.mode === 'owner';
  const text = (kind) => apiText(kind, target.mode);
  const manualText = owner ? OWNER_MANUAL_DEPLOY_TEXT : MANUAL_DEPLOY_TEXT;
  if (owner) {
    // 담당자 바꾸기 모드의 글자(설계 3-2, 7장). 단추와 안내는 같은 자리를 쓴다
    $('title').textContent = '담당자 바꾸기: 웹앱을 내 계정으로';
    $('lead').textContent = '이 시트의 새 주인(새 담당 선생님) 계정으로 웹앱을 다시 배포합니다. 웹앱 주소는 그대로라 칠판·교사용 링크·바탕화면 아이콘이 모두 그대로입니다.';
    $('go-title').textContent = '웹앱 옮기기';
    $('update-btn').textContent = '웹앱 옮기기';
    show('how-update', false);
    show('how-owner');
    $('step-version').textContent = '지금 서버 코드로 새 버전 만들기';
    $('step-deploy').textContent = '웹앱을 내 계정의 새 버전으로 옮기기';
    $('done-title').textContent = '웹앱을 선생님 계정으로 옮겼습니다';
  }
  const ctx = { target, bundle: null, content: true, token: null, tokenExp: 0, oauth2: null, client: null, waiter: null, state: newUpdateState(), hold: false, busy: false };
  const gis = env.loadGis().then((o) => { ctx.oauth2 = o; }, () => { ctx.oauth2 = null; });

  // ---- 구글 로그인 ----
  function ensureClient() {
    if (ctx.client || !ctx.oauth2) return ctx.client;
    ctx.client = ctx.oauth2.initTokenClient({
      client_id: env.clientId,
      scope: UPDATE_SCOPES.join(' '),
      callback: (resp) => { const w = ctx.waiter; ctx.waiter = null; if (w) w.resolve(resp); },
      error_callback: (err) => { const w = ctx.waiter; ctx.waiter = null; if (w) w.reject(err); },
    });
    return ctx.client;
  }
  // 단추를 누른 그 순간(await 앞)에 불러야 한다. 결과 Promise<토큰>. 실패하면 reject(kind)
  function getToken(now) {
    if (ctx.token && now < ctx.tokenExp) return Promise.resolve(ctx.token);
    const client = ensureClient();
    if (!client) return Promise.reject('gis');
    return new Promise((resolve, reject) => {
      ctx.waiter = {
        resolve: (resp) => {
          if (!resp || resp.error || typeof resp.access_token !== 'string') return reject('denied');
          if (!ctx.oauth2.hasGrantedAllScopes(resp, ...UPDATE_SCOPES)) {
            ctx.oauth2.revoke(resp.access_token, () => {});
            return reject('scopes');
          }
          ctx.token = resp.access_token;
          ctx.tokenExp = now + Math.max(0, (Number(resp.expires_in) || 0) - 120) * 1000;
          resolve(ctx.token);
        },
        reject: () => reject('denied'),
      };
      client.requestAccessToken({ prompt: '' });
    });
  }
  function revoke() {
    if (ctx.token && ctx.oauth2) ctx.oauth2.revoke(ctx.token, () => {});
    ctx.token = null;
    ctx.tokenExp = 0;
  }
  env.addPageHide(revoke);

  const TOKEN_TEXT = {
    gis: '구글 로그인 도구를 불러오지 못했습니다. 인터넷 연결이나 브라우저의 차단 설정을 확인하고 새로 고침 없이 다시 눌러 주세요.',
    denied: '구글 로그인을 마치지 않았습니다. 다시 눌러 로그인하고 허용해 주세요. (팝업이 막혔다면 이 사이트의 팝업을 허용해 주세요.)',
    scopes: '권한 두 개를 모두 체크해야 업데이트할 수 있습니다. 다시 눌러 두 칸을 모두 체크하고 허용해 주세요.',
  };

  // ---- 화면 ----
  const STEP_IDS = { check: 'step-check', content: 'step-content', version: 'step-version', deploy: 'step-deploy' };
  const ORDER = ['check', 'content', 'version', 'deploy'];
  function mark(step, how) {
    show('steps');
    const i = ORDER.indexOf(step);
    ORDER.forEach((s, j) => { $(STEP_IDS[s]).className = j < i ? 'ok' : j === i ? how : ''; });
  }
  function setBusy(on) {
    ctx.busy = on;
    for (const id of ['update-btn', 'continue-btn', 'deploy-btn', 'retry-btn']) $(id).disabled = on;
  }
  function fail(text, { manual = false, retry = false } = {}) {
    $('error').textContent = text;
    show('error');
    $('manual').textContent = manual ? '손으로 마무리하려면: ' + manualText : '';
    show('manual', manual);
    show('retry-btn', retry);
    setBusy(false);
  }
  function clearError() {
    show('error', false);
    show('manual', false);
  }
  function done() {
    mark('deploy', 'ok');
    revoke();
    show('c-go', false);
    $('done-text').textContent = owner
      ? '웹앱이 이제 선생님 계정으로 돌아갑니다(주소는 그대로). 학교 시트로 돌아가 데이터 이전 창의 [확인]을 눌러 주세요.' + (ctx.content ? ' 서버 코드도 ' + ctx.bundle.version + '로 바꿨습니다.' : '')
      : '이 학교 서버는 이제 ' + ctx.bundle.version + '입니다. 웹앱 주소는 그대로이고, 칠판·교사용 화면은 1분쯤 뒤부터 새 버전을 씁니다.';
    show('c-done');
    status('');
  }

  // 바꾸기(내용 → 버전 → 배포). 실패하면 어디까지 했는지 ctx.state에 남는다
  async function runApply(api) {
    const r = await applyUpdate({
      api, scriptId: target.scriptId, bundle: ctx.bundle, deploymentIds: target.deploymentIds, state: ctx.state, hold: ctx.hold,
      content: ctx.content, description: versionDescription(target.mode, ctx.content ? ctx.bundle.version : target.version), onStep: (s) => mark(s, 'now'),
    });
    if (r.ok && r.done) return done();
    if (r.ok && r.hold) {
      mark('deploy', 'now');
      $('scopes-warn').textContent = '서버 코드와 새 버전(' + r.versionNumber + '번)은 만들었습니다. 이 버전은 구글 권한이 하나 더 필요합니다.\n' +
        '학교 시트를 열고 칠팔이 메뉴의 아무 항목(예: 처음 설정)을 눌러 구글 승인 창에서 허용한 뒤, 이 탭으로 돌아와 [승인했습니다 · 웹앱 옮기기]를 눌러 주세요. 그때까지 칠판은 이전 버전으로 동작합니다.';
      show('scopes-warn');
      show('continue-btn', false);
      show('deploy-btn');
      setBusy(false);
      return undefined;
    }
    mark(r.step, 'fail');
    if (r.kind === 'auth') { ctx.token = null; ctx.tokenExp = 0; }
    const changed = ctx.state.contentDone;
    const why = text(r.kind) + (r.kind === 'user_disabled' ? ' (위의 Apps Script 설정 열기)' : '');
    if (owner && !ctx.content) {
      // 내용은 바꾸지 않았다. 새 버전까지 만들었으면 남은 단계만 다시 한다
      if (ctx.state.versionNumber === null) return fail(why + '\n아무것도 바뀌지 않았습니다. 웹앱은 아직 이전 담당 선생님 계정으로 돌아갑니다.', { retry: false });
      return fail(why + '\n새 버전은 만들었지만 웹앱은 아직 옮기지 못했습니다(칠판은 그대로 동작합니다). [남은 단계 다시 하기]를 눌러 주세요.', { manual: true, retry: true });
    }
    if (!changed) return fail(why + '\n아무것도 바뀌지 않았습니다. 지금 버전 그대로입니다.', { retry: false });
    return fail(why + '\n서버 코드는 새 버전으로 바뀌었지만 웹앱은 아직 이전 버전입니다(칠판은 그대로 동작합니다). [남은 단계 다시 하기]를 눌러 주세요.', { manual: true, retry: true });
  }

  function onClick(handler) {
    return () => {
      if (ctx.busy) return;
      clearError();
      setBusy(true);
      const tokenP = getToken(Date.now()); // 누른 그 순간에 로그인 창을 연다
      const started = () => (ctx.content ? ctx.state.contentDone : ctx.state.versionNumber !== null);
      tokenP.then((token) => handler(makeScriptApi({ fetch: env.fetch, token, scriptId: target.scriptId })), (kind) => fail(TOKEN_TEXT[kind] || TOKEN_TEXT.denied, { retry: started(), manual: started() }))
        .catch(() => fail(text('other'), { retry: started(), manual: started() }));
    };
  }

  $('update-btn').addEventListener('click', onClick(async (api) => {
    mark('check', 'now');
    const pre = await preflight(api, ctx.content ? ctx.bundle : null);
    if (!pre.ok) {
      mark('check', 'fail');
      if (pre.kind === 'auth') { ctx.token = null; ctx.tokenExp = 0; }
      return fail(text(pre.kind) + (pre.kind === 'user_disabled' ? ' (위의 Apps Script 설정 열기)' : '') + '\n아무것도 바뀌지 않았습니다.');
    }
    show('update-btn', false);
    if (pre.added.length > 0) {
      ctx.hold = true;
      mark('check', 'ok');
      $('scopes-warn').textContent = '이 새 버전은 학교 서버가 구글 권한을 하나 더 씁니다(' + pre.added.length + '개). 계속하면 서버 코드와 새 버전을 만든 뒤 멈춥니다. 학교 시트에서 승인한 다음 웹앱을 옮깁니다(그동안 칠판은 이전 버전으로 동작합니다).';
      show('scopes-warn');
      show('continue-btn');
      setBusy(false);
      return undefined;
    }
    return runApply(api);
  }));
  $('continue-btn').addEventListener('click', onClick(async (api) => { show('continue-btn', false); return runApply(api); }));
  $('deploy-btn').addEventListener('click', onClick(async (api) => { ctx.hold = false; show('deploy-btn', false); show('scopes-warn', false); return runApply(api); }));
  $('retry-btn').addEventListener('click', onClick(async (api) => { show('retry-btn', false); return runApply(api); }));

  function fillChanges(lines) {
    const ul = $('changes');
    while (ul.firstChild) ul.removeChild(ul.firstChild);
    for (const line of lines) {
      const li = doc.createElement('li');
      li.textContent = line;
      ul.appendChild(li);
    }
  }

  // 2. 서명된 묶음을 받아 확인한다(담당자 바꾸기 모드에서는 못 받아도 멈추지 않는다)
  const ready = loadServerBundle({
    fetchBytes: async (url) => {
      const res = await env.fetch(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) throw Object.assign(new Error('fetch'), { status: res.status });
      return new Uint8Array(await res.arrayBuffer());
    },
    decode: (bytes) => new TextDecoder('utf-8').decode(bytes),
    subtle: env.subtle,
    publicKey: env.publicKey,
    dir: new URL('../server1/', env.location.href).href,
    currentVersion: target.version,
  }).then((b) => {
    const plan = planRun(target.mode, b);
    if (owner) {
      // 담당자 바꾸기: 묶음은 더 새로울 때만 쓴다. 못 받았거나 이미 최신이면 지금 내용 그대로 새 버전 → 배포
      ctx.content = plan.content;
      ctx.bundle = plan.content ? b : null;
      show('step-content', plan.content);
      if (plan.content) {
        $('current').textContent = target.version;
        $('latest').textContent = b.version;
        fillChanges(b.changes);
        show('c-version');
        status('새 서버 코드(' + b.version + ')도 있어 함께 바꿉니다. 바뀐 것을 확인한 뒤 [웹앱 옮기기]를 눌러 주세요.');
      } else {
        status('');
      }
      show('c-go');
      return { state: 'ready', content: plan.content };
    }
    if (!b.ok) {
      status(bundleProblemText(b.reason), true);
      return { state: 'bundle_' + b.reason };
    }
    ctx.bundle = b;
    $('current').textContent = target.version;
    $('latest').textContent = b.version;
    fillChanges(b.changes);
    show('c-version');
    if (!plan.run) {
      status('이 학교 서버는 이미 최신 버전입니다. 할 일이 없습니다.');
      return { state: 'latest' };
    }
    status('');
    show('c-go');
    return { state: 'ready' };
  });
  return { ready, gis };
}

// 브라우저에서 쓸 env
export function browserEnv(win) {
  return {
    document: win.document,
    location: win.location,
    history: win.history,
    fetch: win.fetch.bind(win),
    subtle: win.crypto && win.crypto.subtle,
    clientId: OAUTH_CLIENT_ID,
    publicKey: PUBLIC_KEY,
    addPageHide: (fn) => win.addEventListener('pagehide', fn),
    loadGis: () => new Promise((resolve, reject) => {
      const ok = () => (win.google && win.google.accounts && win.google.accounts.oauth2 ? resolve(win.google.accounts.oauth2) : reject(new Error('gis')));
      if (win.google && win.google.accounts && win.google.accounts.oauth2) return ok();
      const s = win.document.createElement('script');
      s.src = GIS_SRC;
      s.async = true;
      s.onload = ok;
      s.onerror = () => reject(new Error('gis'));
      win.document.head.appendChild(s);
      return undefined;
    }),
  };
}

// 브라우저에서만 저절로 시작한다(Node 시험은 start를 직접 부른다). 클라이언트 ID가 비어 있으면 start가 구글 로그인 도구를 부르기 전에 멈춘다
if (typeof window !== 'undefined' && window.document && window.location) start(browserEnv(window));
