// core/shortcut.js 시험 (교사용 웹 바로가기, docs/design-teacher-shortcut.md). 표 기반.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  entryLabel,
  SHORTCUT_NAME, isShortcutLink, detectDevice, isInstalledMode, shortcutPlan, shortcutFileName, buildUrlFile, buildWeblocFile, externalOpenUrl,
} from './shortcut.js';

const LINK = 'https://script.google.com/macros/s/EXAMPLE/exec?page=teacher&k=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const ICO = 'https://example.github.io/chilpari/icon/chilpari.ico';

// 실제 기기에서 볼 수 있는 모양의 User-Agent (버전 숫자는 예시)
const UA = {
  winChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  winEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  winWhale: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Whale/4.29.282.14 Safari/537.36',
  winFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  cros: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  andChrome: 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  andSamsung: 'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
  andKakao: 'Mozilla/5.0 (Linux; Android 14; SM-S921N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 KAKAOTALK 10.8.0',
  andNaver: 'Mozilla/5.0 (Linux; Android 14; SM-S921N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 NAVER(inapp; search; 2000; 12.10.3)',
  andBand: 'Mozilla/5.0 (Linux; Android 14; SM-S921N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 BAND/14.1.0',
  andWebview: 'Mozilla/5.0 (Linux; Android 14; SM-S921N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36',
  iosSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  iosKakao: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.8.0',
  iosNaver: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 NAVER(inapp; search; 2000; 12.10.3; 15PRO)',
  iosLine: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.20.0',
  iosInstagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.0',
  ipadSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
};

test('detectDevice: 운영체제·브라우저·앱 안 브라우저 (표)', () => {
  const table = [
    ['윈도우 크롬', UA.winChrome, 0, { os: 'windows', browser: 'chrome', inApp: null }],
    ['윈도우 엣지', UA.winEdge, 0, { os: 'windows', browser: 'edge', inApp: null }],
    ['윈도우 웨일', UA.winWhale, 0, { os: 'windows', browser: 'whale', inApp: null }],
    ['윈도우 파이어폭스', UA.winFirefox, 0, { os: 'windows', browser: 'firefox', inApp: null }],
    ['맥 크롬', UA.macChrome, 0, { os: 'mac', browser: 'chrome', inApp: null }],
    ['맥 사파리', UA.macSafari, 0, { os: 'mac', browser: 'safari', inApp: null }],
    ['크롬북', UA.cros, 0, { os: 'chromeos', browser: 'chrome', inApp: null }],
    ['안드로이드 크롬', UA.andChrome, 5, { os: 'android', browser: 'chrome', inApp: null }],
    ['삼성 인터넷', UA.andSamsung, 5, { os: 'android', browser: 'samsung', inApp: null }],
    ['안드로이드 카카오톡', UA.andKakao, 5, { os: 'android', browser: 'chrome', inApp: 'kakaotalk' }],
    ['안드로이드 네이버 앱', UA.andNaver, 5, { os: 'android', browser: 'chrome', inApp: 'naver' }],
    ['안드로이드 밴드', UA.andBand, 5, { os: 'android', browser: 'chrome', inApp: 'band' }],
    ['안드로이드 다른 앱 웹뷰', UA.andWebview, 5, { os: 'android', browser: 'chrome', inApp: 'webview' }],
    ['아이폰 사파리', UA.iosSafari, 5, { os: 'ios', browser: 'safari', inApp: null }],
    ['아이폰 크롬', UA.iosChrome, 5, { os: 'ios', browser: 'chrome', inApp: null }],
    ['아이폰 카카오톡', UA.iosKakao, 5, { os: 'ios', browser: 'safari', inApp: 'kakaotalk' }],
    ['아이폰 네이버 앱', UA.iosNaver, 5, { os: 'ios', browser: 'safari', inApp: 'naver' }],
    ['아이폰 라인', UA.iosLine, 5, { os: 'ios', browser: 'safari', inApp: 'line' }],
    ['아이폰 인스타그램', UA.iosInstagram, 5, { os: 'ios', browser: 'safari', inApp: 'instagram' }],
    ['아이패드(맥처럼 보임, 터치 있음)', UA.ipadSafari, 5, { os: 'ios', browser: 'safari', inApp: null }],
    ['빈 글', '', 0, { os: 'other', browser: 'other', inApp: null }],
    ['문자열 아님', undefined, undefined, { os: 'other', browser: 'other', inApp: null }],
  ];
  for (const [name, ua, touch, want] of table) assert.deepEqual(detectDevice(ua, touch), want, name);
});

test('isInstalledMode: 바로가기로 열린 창이면 단추를 숨긴다 (표)', () => {
  const table = [
    ['standalone', 'standalone', undefined, true],
    ['minimal-ui', 'minimal-ui', undefined, true],
    ['fullscreen', 'fullscreen', undefined, true],
    ['window-controls-overlay', 'window-controls-overlay', undefined, true],
    ['아이폰 홈 화면', 'browser', true, true],
    ['보통 탭', 'browser', false, false],
    ['모름', '', undefined, false],
  ];
  for (const [name, mode, ios, want] of table) assert.equal(isInstalledMode(mode, ios), want, name);
});

test('shortcutPlan: 기기마다 안내 종류·파일·바깥 브라우저 (표)', () => {
  const table = [
    // 이름, UA, 터치, 링크 있음, kind, file, open
    ['윈도우 크롬', UA.winChrome, 0, true, 'pc', 'url', null],
    ['윈도우 엣지', UA.winEdge, 0, true, 'pc', 'url', null],
    ['윈도우 웨일', UA.winWhale, 0, true, 'pc', 'url', null],
    ['윈도우 링크 없음(파일 못 만듦)', UA.winChrome, 0, false, 'pc', null, null],
    ['맥 크롬', UA.macChrome, 0, true, 'pc', 'webloc', null],
    ['맥 사파리', UA.macSafari, 0, true, 'pc', 'webloc', null],
    ['크롬북(파일 없음)', UA.cros, 0, true, 'pc', null, null],
    ['안드로이드 크롬', UA.andChrome, 5, true, 'mobile', null, null],
    ['삼성 인터넷', UA.andSamsung, 5, true, 'mobile', null, null],
    ['아이폰 사파리', UA.iosSafari, 5, true, 'mobile', null, null],
    ['아이폰 크롬', UA.iosChrome, 5, true, 'mobile', null, null],
    ['아이패드', UA.ipadSafari, 5, true, 'mobile', null, null],
    ['안드로이드 카카오톡', UA.andKakao, 5, true, 'inapp', null, 'kakaotalk'],
    ['아이폰 카카오톡', UA.iosKakao, 5, true, 'inapp', null, 'kakaotalk'],
    ['안드로이드 네이버 앱(크롬으로)', UA.andNaver, 5, true, 'inapp', null, 'intent'],
    ['안드로이드 밴드(크롬으로)', UA.andBand, 5, true, 'inapp', null, 'intent'],
    ['아이폰 네이버 앱(메뉴 안내만)', UA.iosNaver, 5, true, 'inapp', null, null],
    ['아이폰 라인(메뉴 안내만)', UA.iosLine, 5, true, 'inapp', null, null],
    ['카카오톡 링크 없음', UA.andKakao, 5, false, 'inapp', null, null],
  ];
  for (const [name, ua, touch, hasLink, kind, file, open] of table) {
    const p = shortcutPlan(detectDevice(ua, touch), hasLink);
    assert.equal(p.kind, kind, name + ' kind');
    assert.equal(p.file, file, name + ' file');
    assert.equal(p.open, open, name + ' open');
    assert.ok(p.title.length > 0 && p.steps.length >= 1 && p.steps.length <= 3, name + ' 짧은 안내');
    for (const s of p.steps) assert.ok(s.length <= 90, name + ' 한 줄이 짧다: ' + s);
    if (open) assert.ok(p.openLabel.length > 0, name + ' 단추 글');
    if (file) assert.ok(p.fileHint.length > 0, name + ' 파일 안내');
  }
});

test('shortcutPlan: 메뉴 이름 (브라우저별 핵심 단어)', () => {
  const plan = (ua, t = 0) => shortcutPlan(detectDevice(ua, t), true).steps.join(' ');
  assert.match(plan(UA.winChrome), /전송, 저장 및 공유.*바로가기 만들기/);
  assert.match(plan(UA.winEdge), /이 사이트를 앱으로 설치/);
  assert.match(plan(UA.winWhale), /자물쇠/);
  assert.match(plan(UA.andChrome, 5), /홈 화면에 추가/);
  assert.match(plan(UA.andSamsung, 5), /현재 페이지 추가/);
  assert.match(plan(UA.iosSafari, 5), /공유.*홈 화면에 추가/);
  assert.match(plan(UA.iosKakao, 5), /사파리로 열기/);
  assert.match(plan(UA.andKakao, 5), /크롬/);
  assert.match(plan(UA.iosNaver, 5), /다른 브라우저로 열기/);
  assert.match(shortcutPlan(detectDevice(UA.iosNaver, 5), true).title, /네이버 앱에서는 아이콘을 만들 수 없어요/);
  assert.match(shortcutPlan(null, true).title, /바탕화면/);
});

test('isShortcutLink: 학교 서버 https 주소만 (표)', () => {
  const table = [
    ['교사용 링크', LINK, true],
    ['http', LINK.replace('https:', 'http:'), false],
    ['다른 호스트', 'https://example.org/exec?page=teacher', false],
    ['줄바꿈 끼움', LINK + '\r\nIconFile=x', false],
    ['따옴표', LINK + '"', false],
    ['꺾쇠', LINK + '<b>', false],
    ['조각', LINK + '#x', false],
    ['문자열 아님', null, false],
    ['너무 김', 'https://script.google.com/' + 'a'.repeat(600), false],
  ];
  for (const [name, link, want] of table) assert.equal(isShortcutLink(link), want, name);
});

test('buildUrlFile: 윈도우 인터넷 바로가기 모양', () => {
  assert.equal(buildUrlFile(LINK, ICO), `[InternetShortcut]\r\nURL=${LINK}\r\nIconFile=${ICO}\r\nIconIndex=0\r\n`);
  assert.equal(buildUrlFile(LINK, ''), `[InternetShortcut]\r\nURL=${LINK}\r\n`, '아이콘 주소가 없으면 줄을 넣지 않는다');
  assert.equal(buildUrlFile(LINK, 'http://x/a.ico'), `[InternetShortcut]\r\nURL=${LINK}\r\n`, 'https .ico만');
  assert.equal(buildUrlFile(LINK, 'https://x/a.ico\r\nURL=evil'), `[InternetShortcut]\r\nURL=${LINK}\r\n`);
  assert.throws(() => buildUrlFile('https://example.org/', ICO));
});

test('buildWeblocFile: 맥 인터넷 위치(plist), &는 이스케이프', () => {
  const text = buildWeblocFile(LINK);
  assert.match(text, /^<\?xml version="1.0" encoding="UTF-8"\?>\n/);
  assert.ok(text.includes('<key>URL</key>'));
  assert.ok(text.includes('<string>' + LINK.replace('&', '&amp;') + '</string>'));
  assert.ok(!text.includes('&k='), '날 &가 없다');
  assert.throws(() => buildWeblocFile('javascript:alert(1)'));
});

test('shortcutFileName', () => {
  assert.equal(shortcutFileName('url'), SHORTCUT_NAME + '.url');
  assert.equal(shortcutFileName('webloc'), SHORTCUT_NAME + '.webloc');
});

test('externalOpenUrl: 앱 주소 형식으로만 넘긴다 (표)', () => {
  assert.equal(externalOpenUrl('kakaotalk', LINK), 'kakaotalk://web/openExternal?url=' + encodeURIComponent(LINK));
  assert.equal(externalOpenUrl('intent', LINK), 'intent://' + LINK.slice(8) + '#Intent;scheme=https;package=com.android.chrome;end');
  assert.equal(externalOpenUrl('other', LINK), '');
  assert.equal(externalOpenUrl('kakaotalk', 'https://example.org/'), '', '학교 서버 주소가 아니면 만들지 않는다');
});

test('단추 이름: PC는 바탕화면, 폰·앱 안 브라우저는 홈 화면 (2026-12-28 사용자 의견)', () => {
  const cases = [
    [{ os: 'windows', browser: 'chrome', inApp: null }, '바탕화면에 아이콘 만들기'],
    [{ os: 'mac', browser: 'safari', inApp: null }, '바탕화면에 아이콘 만들기'],
    [{ os: 'android', browser: 'chrome', inApp: null }, '홈 화면에 아이콘 만들기'],
    [{ os: 'ios', browser: 'safari', inApp: null }, '홈 화면에 아이콘 만들기'],
    [{ os: 'ios', browser: 'safari', inApp: 'kakaotalk' }, '홈 화면에 아이콘 만들기'],
    [null, '바탕화면에 아이콘 만들기'],
  ];
  for (const [d, want] of cases) assert.equal(entryLabel(d), want, JSON.stringify(d));
});
