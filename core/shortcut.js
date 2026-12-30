// 교사용 웹 바로가기 만들기 (2026-12-28 사용자 요청, docs/design-teacher-shortcut.md).
// 선생님이 교사용 링크를 PC 바탕화면·폰 홈 화면에 아이콘으로 두게 돕는다. 화면용 묶음에 들어간다.
//
// 규칙
// - 바로가기는 학교 서버의 교사용 링크(<서버주소>?page=teacher&k=<열쇠>)를 곧바로 가리킨다. 개발자 공개 페이지를 거치지 않는다(절대 규칙 2).
// - 바로가기 파일(.url, .webloc)은 브라우저 안에서 만들어 내려받게 할 뿐이고 어디로도 보내지 않는다.
// - 다른 브라우저로 열기는 운영체제·앱의 주소 형식(kakaotalk://, intent://)으로만 넘긴다. 다른 웹 서버를 거치지 않는다.
// - 기기 판별은 User-Agent 글자와 터치 점 수만 본다(아이패드는 맥처럼 보이므로 터치 점으로 가른다). 틀려도 `링크 복사`와 다른 기기 안내를 늘 함께 보인다.
// - 화면 글은 짧게. 메뉴 이름은 2026-12 기준 각 브라우저의 한국어 메뉴(docs/design-teacher-shortcut.md 3장).

export const SHORTCUT_NAME = '칠팔이 호출';
export const SHORTCUT_HIDE_KEY = 'chilpari.shortcutHidden'; // localStorage: '1'이면 머리줄 단추를 숨긴다(아래쪽 작은 링크는 남는다)
const LINK_RE = /^https:\/\/script\.google\.com\/[^\s"'<>\\#]+$/;

// 바로가기에 넣어도 되는 주소: 학교 서버(script.google.com)의 https 주소이고 줄바꿈·따옴표·꺾쇠·# 이 없다.
export function isShortcutLink(link) {
  return typeof link === 'string' && link.length <= 600 && LINK_RE.test(link);
}

// User-Agent → { os, browser, inApp }
// os: windows | mac | chromeos | linux | android | ios | other
// browser: chrome | edge | whale | samsung | safari | firefox | other
// inApp: kakaotalk | naver | band | line | instagram | facebook | daum | webview | null (앱 안 브라우저면 바로가기를 만들 수 없다)
export function detectDevice(ua, maxTouchPoints) {
  const s = typeof ua === 'string' ? ua : '';
  const touch = typeof maxTouchPoints === 'number' && maxTouchPoints > 1;
  let os = 'other';
  if (/iPhone|iPad|iPod/.test(s)) os = 'ios';
  else if (/Android/.test(s)) os = 'android';
  else if (/Macintosh|Mac OS X/.test(s)) os = touch ? 'ios' : 'mac'; // iPadOS 사파리는 맥처럼 보인다
  else if (/Windows/.test(s)) os = 'windows';
  else if (/CrOS/.test(s)) os = 'chromeos';
  else if (/Linux|X11/.test(s)) os = 'linux';

  let inApp = null;
  if (/KAKAOTALK/i.test(s)) inApp = 'kakaotalk';
  else if (/NAVER\(inapp|NAVER\/\d|\bNAVER\b.*inapp/i.test(s)) inApp = 'naver';
  else if (/\bBAND\//.test(s)) inApp = 'band';
  else if (/\bLine\//.test(s)) inApp = 'line';
  else if (/Instagram/.test(s)) inApp = 'instagram';
  else if (/FBAN|FBAV|FB_IAB/.test(s)) inApp = 'facebook';
  else if (/DaumApps/.test(s)) inApp = 'daum';
  else if (os === 'android' && /; wv\)/.test(s)) inApp = 'webview';

  let browser = 'other';
  if (/Whale\//.test(s)) browser = 'whale';
  else if (/Edg(?:e|A|iOS)?\//.test(s)) browser = 'edge';
  else if (/SamsungBrowser\//.test(s)) browser = 'samsung';
  else if (/Firefox\/|FxiOS\//.test(s)) browser = 'firefox';
  else if (/CriOS\//.test(s)) browser = 'chrome';
  else if (/Chrome\//.test(s)) browser = 'chrome';
  else if (os === 'ios' || os === 'mac') browser = /Safari\//.test(s) || os === 'ios' ? 'safari' : 'other';
  return { os, browser, inApp };
}

// 교사가 보는 단추 이름(2026-12-28 사용자 의견: "바로가기 만들기"는 무슨 기능인지 모른다. 결과로 말한다)
export function entryLabel(device) {
  const d = device || {};
  return d.inApp || d.os === 'android' || d.os === 'ios' ? '홈 화면에 아이콘 만들기' : '바탕화면에 아이콘 만들기';
}

const IN_APP_NAMES = { kakaotalk: '카카오톡', naver: '네이버 앱', band: '밴드', line: '라인', instagram: '인스타그램', facebook: '페이스북', daum: '다음 앱', webview: '앱' };

// 지금 화면이 이미 바로가기(앱 창, 홈 화면 아이콘)로 열렸나. displayMode: matchMedia로 찾은 display-mode 값, iosStandalone: navigator.standalone
export function isInstalledMode(displayMode, iosStandalone) {
  return iosStandalone === true || displayMode === 'standalone' || displayMode === 'fullscreen' || displayMode === 'minimal-ui' || displayMode === 'window-controls-overlay';
}

// 기기에 맞는 안내. hasLink: 교사용 링크(열쇠 포함)를 만들 수 있나(못 만들면 파일 받기·링크 복사·다른 브라우저로 열기를 숨긴다)
// 결과 { kind: 'pc' | 'mobile' | 'inapp', title, file: 'url' | 'webloc' | null, fileHint, open: 'kakaotalk' | 'intent' | null, openLabel, steps: [글], note }
export function shortcutPlan(device, hasLink) {
  const d = device || { os: 'other', browser: 'other', inApp: null };
  const link = hasLink === true;
  if (d.inApp) {
    const app = IN_APP_NAMES[d.inApp] || '앱';
    const plan = { kind: 'inapp', title: `${app}에서는 아이콘을 만들 수 없어요`, file: null, fileHint: '', open: null, openLabel: '', steps: [], note: '' };
    if (link && d.inApp === 'kakaotalk') {
      plan.open = 'kakaotalk';
      plan.openLabel = d.os === 'ios' ? '사파리로 열기' : '크롬(기본 브라우저)으로 열기';
    } else if (link && d.os === 'android') {
      plan.open = 'intent';
      plan.openLabel = '크롬으로 열기';
    }
    plan.steps = plan.open
      ? [`[${plan.openLabel}]를 누릅니다.`, `열린 브라우저에서 [${entryLabel(d)}]를 다시 누릅니다.`]
      : [
          `${app} 오른쪽 위(또는 아래) 메뉴에서 "다른 브라우저로 열기"(또는 "기본 브라우저로 열기")를 누릅니다.`,
          link ? '메뉴가 없으면 [링크 복사]를 누르고 ' + (d.os === 'ios' ? '사파리' : '크롬') + ' 주소창에 붙여 넣습니다.' : '메뉴가 없으면 처음 받은 교사용 링크를 ' + (d.os === 'ios' ? '사파리' : '크롬') + '에서 엽니다.',
          `열린 브라우저에서 [${entryLabel(d)}]를 다시 누릅니다.`,
        ];
    return plan;
  }
  if (d.os === 'android') {
    const samsung = d.browser === 'samsung';
    return {
      kind: 'mobile', title: '홈 화면에 아이콘 만들기', file: null, fileHint: '', open: null, openLabel: '',
      steps: samsung
        ? ['아래쪽 메뉴(줄 세 개 ≡)를 누릅니다.', '"현재 페이지 추가" → "홈 화면"을 누릅니다.', '"추가"를 누릅니다.']
        : ['오른쪽 위 점 세 개(⋮)를 누릅니다.', '"홈 화면에 추가"를 누릅니다.', '"설치"(또는 "바로가기 만들기") → "추가"를 누릅니다.'],
      note: '홈 화면의 칠팔이 아이콘을 누르면 이 화면이 바로 열립니다.',
    };
  }
  if (d.os === 'ios') {
    const chrome = d.browser === 'chrome';
    return {
      kind: 'mobile', title: '홈 화면에 아이콘 만들기', file: null, fileHint: '', open: null, openLabel: '',
      steps: chrome
        ? ['주소창 오른쪽 공유 단추(□↑)를 누릅니다.', '"홈 화면에 추가"를 누릅니다.', '오른쪽 위 "추가"를 누릅니다.']
        : ['아래(또는 주소창 옆) 공유 단추(□↑)를 누릅니다. 안 보이면 "⋯"을 먼저 누릅니다.', '목록을 올려 "홈 화면에 추가"를 누릅니다.', '오른쪽 위 "추가"를 누릅니다.'],
      note: d.browser === 'safari' || chrome ? '홈 화면의 아이콘을 누르면 이 화면이 바로 열립니다.' : '공유 단추가 없으면 [링크 복사] 뒤 사파리에서 열고 따라 하세요.',
    };
  }
  // PC (윈도우, 맥, 크롬북, 리눅스, 모름)
  const file = !link ? null : d.os === 'windows' ? 'url' : d.os === 'mac' ? 'webloc' : null;
  let steps;
  if (d.browser === 'edge') steps = ['오른쪽 위 점 세 개(⋯)를 누릅니다.', '"앱" → "이 사이트를 앱으로 설치"를 누릅니다.', '"설치"를 누릅니다. 바탕화면에 두는 칸을 켜면 아이콘이 생깁니다.'];
  else if (d.browser === 'chrome') steps = ['오른쪽 위 점 세 개(⋮)를 누릅니다.', '"전송, 저장 및 공유" → "바로가기 만들기..."를 누릅니다.', '"만들기"를 누릅니다.'];
  else if (d.browser === 'safari') steps = ['메뉴 막대의 "파일" → "Dock에 추가"를 누릅니다.'];
  else steps = ['주소창 왼쪽 자물쇠(사이트 정보) 그림을 바탕화면으로 끌어다 놓습니다.'];
  return {
    kind: 'pc',
    title: '바탕화면에 아이콘 만들기',
    file,
    fileHint: file === 'url' ? '받은 "칠팔이 호출" 파일을 바탕화면으로 끌어다 놓으세요. "위험할 수 있음" 안내가 뜨면 "유지"를 누릅니다.' : file === 'webloc' ? '받은 파일을 바탕화면이나 Dock으로 끌어다 놓으세요.' : '',
    open: null,
    openLabel: '',
    steps,
    note: '바탕화면의 칠팔이 아이콘을 두 번 누르면 이 화면이 바로 열립니다.',
  };
}

// 파일 이름: '칠팔이 호출.url' / '칠팔이 호출.webloc'
export function shortcutFileName(kind) {
  return kind === 'webloc' ? `${SHORTCUT_NAME}.webloc` : `${SHORTCUT_NAME}.url`;
}

// 윈도우 인터넷 바로가기(.url). iconUrl은 공개 아이콘(.ico) 주소이거나 ''(없으면 브라우저 아이콘)
export function buildUrlFile(link, iconUrl) {
  if (!isShortcutLink(link)) throw new Error('바로가기 주소가 올바르지 않습니다');
  const lines = ['[InternetShortcut]', `URL=${link}`];
  if (typeof iconUrl === 'string' && /^https:\/\/[^\s"'<>\\#?]+\.ico$/.test(iconUrl)) lines.push(`IconFile=${iconUrl}`, 'IconIndex=0');
  return lines.join('\r\n') + '\r\n';
}

function xmlEscape(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 맥 인터넷 위치(.webloc, XML plist)
export function buildWeblocFile(link) {
  if (!isShortcutLink(link)) throw new Error('바로가기 주소가 올바르지 않습니다');
  return [
    '<' + '?xml version="1.0" encoding="UTF-8"?' + '>', // 화면용 묶음(HTML 안 스크립트)에 '<' 뒤 '?'가 바로 오면 안 되어 나눠 쓴다
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '\t<key>URL</key>',
    `\t<string>${xmlEscape(link)}</string>`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

// 앱 안 브라우저에서 바깥 브라우저로 넘기는 주소. 운영체제·앱이 처리하는 주소 형식뿐이다(웹 서버를 거치지 않는다)
// kakaotalk: 카카오톡이 기본 브라우저로 연다. intent: 안드로이드가 크롬으로 연다
export function externalOpenUrl(kind, link) {
  if (!isShortcutLink(link)) return '';
  if (kind === 'kakaotalk') return 'kakaotalk://web/openExternal?url=' + encodeURIComponent(link);
  if (kind === 'intent') return 'intent://' + link.slice('https://'.length) + '#Intent;scheme=https;package=com.android.chrome;end';
  return '';
}
