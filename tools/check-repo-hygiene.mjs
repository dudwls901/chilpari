// 저장소 위생 검사: 추적 중인 파일에 개인정보·비밀이 될 만한 파일이 섞였는지 확인한다.
// 사용: node tools/check-repo-hygiene.mjs   (CI와 로컬 모두에서 사용)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// samples/ 밖에서는 커밋하면 안 되는 문서·명단 형식
const DATA_EXTENSIONS = ['.xlsx', '.xls', '.xlsm', '.ods', '.csv', '.tsv', '.hwp', '.hwpx'];
// 어디서든 커밋하면 안 되는 파일
const SECRET_BASENAMES = ['.clasprc.json', '.clasp.json', 'local.properties', 'keystore.properties', 'google-services.json'];
const SECRET_EXTENSIONS = ['.pem', '.key', '.jks', '.keystore', '.p12', '.pfx', '.p8'];
// 빌드 산출물(서명된 APK·AAB에는 키가 묻어 있을 수 있고 저장소에 둘 이유가 없다)
const BUILD_EXTENSIONS = ['.apk', '.aab'];
// 어디서든 커밋하면 안 되는 폴더
const FORBIDDEN_DIRS = ['reference/', '외부자료/', 'secrets/', 'private/'];

export function findViolations(paths) {
  const violations = [];
  for (const raw of paths) {
    const path = raw.replace(/\\/g, '/');
    const base = path.split('/').pop();
    const lower = base.toLowerCase();
    const inSamples = path.startsWith('samples/');

    if (FORBIDDEN_DIRS.some((d) => path.startsWith(d))) {
      violations.push({ path, reason: '커밋 금지 폴더' });
      continue;
    }
    if (SECRET_BASENAMES.includes(base)) {
      violations.push({ path, reason: '비밀/학교 고유 설정 파일 (예시는 .example 로)' });
      continue;
    }
    if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) {
      violations.push({ path, reason: '환경변수 파일' });
      continue;
    }
    if (SECRET_EXTENSIONS.some((e) => lower.endsWith(e))) {
      violations.push({ path, reason: '키/인증서 파일' });
      continue;
    }
    if (BUILD_EXTENSIONS.some((e) => lower.endsWith(e))) {
      violations.push({ path, reason: '빌드 산출물(APK/AAB)은 커밋하지 않는다' });
      continue;
    }
    if (!inSamples && DATA_EXTENSIONS.some((e) => lower.endsWith(e))) {
      violations.push({ path, reason: '명단/문서 파일은 samples/ 안에 가명 데이터만 허용' });
    }
  }
  return violations;
}

// 파일 안의 글자 검사(#70): 서명 키·비밀번호 같은 값이 코드·문서·워크플로우에 박혀 있으면 막는다.
// 규칙은 조립해서 만들어 이 파일 자신은 걸리지 않는다. 문서의 자리표시자(<...>, ${...}, $변수)는 통과한다.
const PEM_PRIVATE = new RegExp('-----BEGIN ' + '[A-Z ]*' + 'PRIVATE KEY-----');
const PASSWORD_LITERAL = /(?:storePassword|keyPassword|CHILPARI_[A-Z_]*PASSWORD)\s*[=:]\s*["']?[A-Za-z0-9+/]{6,}(?![A-Za-z0-9+/.(])/;
const BASE64_BLOB = /[A-Za-z0-9+/]{200,}={0,2}/;
// 웹앱 배포 주소(학교 서버·목록 서비스): 저장소에 쓰지 않는다. 예외는 공개 학교 목록 서비스 주소 한 곳뿐이다(8-2a):
// server/Directory.js의 `const DIRECTORY_URL = '<주소>';` 한 줄. 그 밖의 파일·줄, 같은 파일의 다른 줄은 막는다.
const WEB_APP_URL = new RegExp('script\\.google\\.com/(?:a/macros/[^/\\s]+|macros)/s/[A-Za-z0-9_-]{20,}/(?:exec|dev)');
export const DIRECTORY_URL_FILE = 'server/Directory.js';
const DIRECTORY_URL_LINE = /^const DIRECTORY_URL = '[^'\n]*';(?: \/\/ gitleaks:allow[^\n]*)?$/;

// 웹앱 주소가 있는 줄이 허용된 한 줄 밖에 있으면 true
export function hasForbiddenWebAppUrl(path, text) {
  const lines = text.split('\n');
  let allowedUsed = false;
  for (const line of lines) {
    if (!WEB_APP_URL.test(line)) continue;
    if (path === DIRECTORY_URL_FILE && !allowedUsed && DIRECTORY_URL_LINE.test(line)) {
      allowedUsed = true;
      continue;
    }
    return true;
  }
  return false;
}

// 화면 코드를 내려 주는 개발자 공개 페이지 주소(2026-12-23 결정): 공개 값이지만 저장소에는 server/ScreenUpdate.js의
// `const SCREEN_PAGE_URL = '<주소>';` 한 줄에만 쓴다(앱은 빌드할 때 이 줄을 읽는다). 그 호스트가 다른 파일·줄에 있으면 막는다.
// 호스트는 이 파일에 쓰지 않고 그 한 줄에서 읽는다.
export const SCREEN_URL_FILE = 'server/ScreenUpdate.js';
const SCREEN_URL_LINE = /^const SCREEN_PAGE_URL = 'https:\/\/([a-z0-9.-]+)\/[^'\n]*';$/;

export function screenPageHost(text) {
  for (const line of text.split('\n')) {
    const m = SCREEN_URL_LINE.exec(line);
    if (m) return m[1];
  }
  return null;
}

// 만든 사람의 허브 페이지 주소(2026-12-30 결정): 같은 호스트의 맨 위(https://<호스트>/)다. 공개 값이고
// tools/build-public-pages.mjs의 `export const HUB_URL = '<주소>';` 한 줄에만 쓴다(그 파일의 다른 줄은 막는다).
export const HUB_URL_FILE = 'tools/build-public-pages.mjs';
const HUB_URL_LINE = /^export const HUB_URL = 'https:\/\/[a-z0-9.-]+\/';$/;

// 공개 페이지 호스트가 있는 줄이 허용된 한 줄(파일마다) 밖에 있으면 true
export function hasForbiddenScreenUrl(path, text, host) {
  if (!host) return false;
  let allowedUsed = false;
  for (const line of text.split('\n')) {
    if (!line.toLowerCase().includes(host)) continue;
    if (path === SCREEN_URL_FILE && !allowedUsed && SCREEN_URL_LINE.test(line)) {
      allowedUsed = true;
      continue;
    }
    if (path === HUB_URL_FILE && !allowedUsed && HUB_URL_LINE.test(line)) {
      allowedUsed = true;
      continue;
    }
    return true;
  }
  return false;
}

// 구글 시트 주소: 학교 시트 주소는 학교 데이터로 가는 열쇠라 저장소에 쓰지 않는다(.gitleaks.toml과 같은 모양).
// 예외는 개발자의 공개 템플릿 시트 사본 만들기 링크 한 곳뿐이다(2026-12-24 사용자 결정):
// server/README.md의 `- 템플릿 사본 만들기: <주소>/copy <!-- gitleaks:allow ... -->` 한 줄. 그 밖의 파일·줄, 같은 파일의 다른 줄은 막는다.
const SHEET_URL = new RegExp('docs\\.google\\.com/spreadsheets/d/[A-Za-z0-9_-]{20,}');
export const TEMPLATE_URL_FILE = 'server/README.md';
const TEMPLATE_URL_LINE = /^- 템플릿 사본 만들기: https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,}\/copy <!-- gitleaks:allow[^\n]*-->$/;

// 시트 주소가 있는 줄이 허용된 한 줄 밖에 있으면 true
export function hasForbiddenSheetUrl(path, text) {
  let allowedUsed = false;
  for (const line of text.split('\n')) {
    if (!SHEET_URL.test(line)) continue;
    if (path === TEMPLATE_URL_FILE && !allowedUsed && TEMPLATE_URL_LINE.test(line)) {
      allowedUsed = true;
      continue;
    }
    return true;
  }
  return false;
}

// 서버 업데이트 페이지의 구글 OAuth 클라이언트 ID(2026-12-27 결정): 공개 값이지만 저장소에는 public-site/update/config.js의
// `export const OAUTH_CLIENT_ID = '<ID>';` 한 줄에만 쓴다. 그 밖의 파일·줄, 같은 파일의 다른 줄에 클라이언트 ID 모양이 있으면 막는다.
// 클라이언트 보안 비밀(GOCSPX-로 시작)은 어디에도 두지 않는다.
const OAUTH_CLIENT_ID = new RegExp('[0-9]{6,30}-[a-z0-9]{10,64}\\.apps\\.googleusercontent\\.com');
const OAUTH_CLIENT_SECRET = new RegExp('GOCSPX' + '-[A-Za-z0-9_-]{10,}');
export const CLIENT_ID_FILE = 'public-site/update/config.js';
const CLIENT_ID_LINE = /^export const OAUTH_CLIENT_ID = '[^'\n]*';(?: \/\/ gitleaks:allow[^\n]*)?$/;

// 클라이언트 ID가 있는 줄이 허용된 한 줄 밖에 있으면 true
export function hasForbiddenClientId(path, text) {
  let allowedUsed = false;
  for (const line of text.split('\n')) {
    if (!OAUTH_CLIENT_ID.test(line)) continue;
    if (path === CLIENT_ID_FILE && !allowedUsed && CLIENT_ID_LINE.test(line)) {
      allowedUsed = true;
      continue;
    }
    return true;
  }
  return false;
}

// 문의·소식 페이지의 연락처(2026-12-30 결정): 공개 값이지만 저장소에는 public-site/contact/config.js에만 쓴다.
// - 구글 폼 주소는 그 파일의 `export const FORM_URL = '<주소>';` 한 줄에만. 그 밖의 파일·줄, 같은 파일의 다른 줄은 막는다.
// - 인스타그램 계정은 그 파일의 `export const INSTAGRAM_ID = '<ID>';` 한 줄에 ID만 쓰고, 주소(instagram.com/<ID>)는 빌드가 만든다.
//   그래서 instagram.com/<ID> 모양의 주소는 저장소 어디에도 두지 않는다.
const FORM_URL_ANY = new RegExp('forms\\.gle/[A-Za-z0-9]{5,}|docs\\.google\\.com/forms/d/(?:e/)?[A-Za-z0-9_-]{10,}');
const INSTAGRAM_PROFILE_URL = new RegExp('instagram\\.com/[A-Za-z0-9._]{1,30}');
export const CONTACT_CONFIG_FILE = 'public-site/contact/config.js';
const FORM_URL_LINE = /^export const FORM_URL = '[^'\n]*';$/;

// 폼 주소가 있는 줄이 허용된 한 줄 밖에 있으면 true
export function hasForbiddenFormUrl(path, text) {
  let allowedUsed = false;
  for (const line of text.split('\n')) {
    if (!FORM_URL_ANY.test(line)) continue;
    if (path === CONTACT_CONFIG_FILE && !allowedUsed && FORM_URL_LINE.test(line)) {
      allowedUsed = true;
      continue;
    }
    return true;
  }
  return false;
}

export function findContentViolations(files) {
  const violations = [];
  const screenFile = files.find((f) => f.path.replace(/\\/g, '/') === SCREEN_URL_FILE);
  const screenHost = screenFile ? screenPageHost(screenFile.text) : null;
  if (screenFile && !screenHost) violations.push({ path: SCREEN_URL_FILE, reason: 'SCREEN_PAGE_URL 한 줄을 찾지 못했다' });
  for (const { path, text } of files) {
    const p = path.replace(/\\/g, '/');
    if (PEM_PRIVATE.test(text)) violations.push({ path: p, reason: '개인 키(PEM) 내용이 들어 있다' });
    else if (PASSWORD_LITERAL.test(text)) violations.push({ path: p, reason: '서명 비밀번호로 보이는 값이 글자로 박혀 있다' });
    else if (BASE64_BLOB.test(text)) violations.push({ path: p, reason: '긴 base64 덩어리(keystore일 수 있음)가 들어 있다' });
    else if (hasForbiddenWebAppUrl(p, text)) violations.push({ path: p, reason: `웹앱 배포 주소가 들어 있다 (허용: ${DIRECTORY_URL_FILE}의 DIRECTORY_URL 한 줄뿐)` });
    else if (hasForbiddenSheetUrl(p, text)) violations.push({ path: p, reason: `구글 시트 주소가 들어 있다 (허용: ${TEMPLATE_URL_FILE}의 '템플릿 사본 만들기' 한 줄뿐)` });
    else if (OAUTH_CLIENT_SECRET.test(text)) violations.push({ path: p, reason: '구글 OAuth 클라이언트 보안 비밀이 들어 있다 (업데이트 페이지는 쓰지 않는다)' });
    else if (hasForbiddenClientId(p, text)) violations.push({ path: p, reason: `구글 OAuth 클라이언트 ID가 들어 있다 (허용: ${CLIENT_ID_FILE}의 OAUTH_CLIENT_ID 한 줄뿐)` });
    else if (hasForbiddenFormUrl(p, text)) violations.push({ path: p, reason: `구글 폼 주소가 들어 있다 (허용: ${CONTACT_CONFIG_FILE}의 FORM_URL 한 줄뿐)` });
    else if (INSTAGRAM_PROFILE_URL.test(text)) violations.push({ path: p, reason: `인스타그램 계정 주소가 들어 있다 (계정은 ${CONTACT_CONFIG_FILE}의 INSTAGRAM_ID 한 줄에 ID만 쓴다)` });
    else if (hasForbiddenScreenUrl(p, text, screenHost)) violations.push({ path: p, reason: `화면 코드 공개 페이지 주소가 들어 있다 (허용: ${SCREEN_URL_FILE}의 SCREEN_PAGE_URL 한 줄, ${HUB_URL_FILE}의 HUB_URL 한 줄뿐)` });
  }
  return violations;
}

function readTextFiles(paths) {
  const files = [];
  for (const path of paths) {
    if (/\.(jar|png|jpg|jpeg|gif|webp|ico|zip|apk|aab|ttf|otf|woff2?|mp3|wav|ogg)$/i.test(path)) continue;
    let buf;
    try {
      buf = readFileSync(path);
    } catch {
      continue;
    }
    if (buf.includes(0)) continue;
    files.push({ path, text: buf.toString('utf8') });
  }
  return files;
}

function main() {
  const out = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' });
  const paths = out.split('\0').filter(Boolean);
  const violations = [...findViolations(paths), ...findContentViolations(readTextFiles(paths))];
  if (violations.length === 0) {
    console.log(`위생 검사 통과 (${paths.length}개 파일)`);
    return;
  }
  console.error('위생 검사 실패:');
  for (const v of violations) console.error(`  - ${v.path}: ${v.reason}`);
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
