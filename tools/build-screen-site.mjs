// 개발자 공개 페이지(GitHub Pages)에 올릴 화면 코드 묶음을 만든다 (docs/design-auto-update.md 7장 2단계, docs/screen-signing.md).
// 사용:
//   SCREEN_SIGNING_KEY="<PEM 글>" node tools/build-screen-site.mjs --out site   서명해서 만든다 (CI의 Pages 배포)
//   node tools/build-screen-site.mjs --out site --unsigned                      서명 없이 모양만 만든다 (학교 화면은 서명 없는 묶음을 쓰지 않는다)
// 결과: <out>/index.html, <out>/.nojekyll, <out>/api<N>/manifest.json, manifest.sig, board.json, teacher.json
//       + 사람용 페이지(소개 /, 설치 안내 /guide/, 선생님 안내 /guide/teacher/, tools/build-public-pages.mjs). index.html은 소개 페이지로 바뀐다
//
// 규칙
// - 묶음은 학교 서버에 든 내장본과 같은 원본에서 만든다: server/BoardPage.html·TeacherPage.html의 스타일, 화면 틀(chilpari-screen-end 표시까지),
//   실행되지 않는 글(text/x-chilpari-builtin data-part="page")의 화면 JS, server/core_client.html의 화면용 core.
// - 목록(manifest.json)에는 API 버전·릴리스 번호(core/version.js)와 묶음마다 SHA-256·크기만 쓴다. 만든 시각을 넣지 않아 같은 원본이면 같은 결과다.
// - 서명은 ECDSA P-256 / SHA-256, r||s 64바이트(WebCrypto 모양)의 base64. 비밀 키는 환경 변수로만 받고 파일·로그에 쓰지 않는다.
// - 비밀 키의 공개키가 server/ScreenUpdate.js의 SCREEN_PUBLIC_KEY와 다르면 만들지 않는다(학교 화면이 확인에 실패해 내장본만 쓰게 되므로).
// - 서버 코드 묶음(이슈 #180, docs/design-server-update.md): <out>/server1/manifest.json·manifest.sig·files.json.
//   files.json은 clasp push가 올리는 server/의 .js·.html·appsscript.json 그대로이고, 목록에는 버전·API 버전·변경 요약(release/server-changes.md의
//   그 버전 절)과 files.json의 SHA-256·크기를 쓴다. 같은 키로 서명하고, 목록의 kind: 'server'로 화면 목록과 구별한다.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_VERSION, SERVER_VERSION } from '../core/version.js';
import { MANIFEST_FORMAT, PAGES, MAX_FILE_BYTES, MAX_MANIFEST_BYTES, bytesToBase64, isPublicKeyText } from '../core/screen-update.js';
import { SERVER_BUNDLE_FORMAT, SERVER_BUNDLE_DIR, SERVER_FILES_NAME, MAX_SERVER_FILES_BYTES, MAX_SERVER_MANIFEST_BYTES, checkChanges, fileEntryOf, orderServerFiles, parseServerFiles } from '../core/server-update.js';
import { buildPublicPages, readPublicSources } from './build-public-pages.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE_FILES = { board: 'BoardPage.html', teacher: 'TeacherPage.html' };
export const HTML_END_MARK = '<template id="chilpari-screen-end"></template>';
const PAGE_SCRIPT_RE = /<script type="text\/x-chilpari-builtin" data-part="page">([\s\S]*?)<\/script>/g;

// server/ScreenUpdate.js에서 공개 페이지 주소와 공개키를 읽는다(저장소에서 주소를 쓰는 곳은 그 한 줄뿐)
export function readScreenConstants(text) {
  const url = /^const SCREEN_PAGE_URL = '([^'\n]*)';/m.exec(text);
  const key = /^const SCREEN_PUBLIC_KEY = '([^'\n]*)';/m.exec(text);
  if (!url || !key) throw new Error('server/ScreenUpdate.js에서 SCREEN_PAGE_URL·SCREEN_PUBLIC_KEY를 찾지 못했습니다');
  return { url: url[1], publicKey: key[1] };
}

// 화면 HTML 파일 → { css, html, js }
export function extractScreen(pageHtml, label = '화면') {
  const once = (needle) => {
    const i = pageHtml.indexOf(needle);
    if (i < 0 || pageHtml.indexOf(needle, i + 1) >= 0) throw new Error(`${label}: '${needle}'가 정확히 한 번 있어야 합니다`);
    return i;
  };
  const cssStart = once('<style>') + '<style>'.length;
  const cssEnd = pageHtml.indexOf('</style>', cssStart);
  const bodyStart = once('<body>') + '<body>'.length;
  const htmlEnd = once(HTML_END_MARK);
  const scripts = [...pageHtml.matchAll(PAGE_SCRIPT_RE)];
  if (cssEnd < 0 || htmlEnd < bodyStart || scripts.length !== 1) throw new Error(`${label}: 스타일·화면 틀·화면 JS를 찾지 못했습니다`);
  const out = { css: pageHtml.slice(cssStart, cssEnd), html: pageHtml.slice(bodyStart, htmlEnd).replace(/^\n+/, ''), js: scripts[0][1] };
  for (const [k, v] of Object.entries(out)) if (v.includes('<?')) throw new Error(`${label}: ${k}에 서버 템플릿 표시(<?)가 남아 있습니다. 서버가 끼워 주는 값은 '서버가 끼워 주는 값' 스크립트에 둡니다`);
  if (/<script/i.test(out.html)) throw new Error(`${label}: 화면 틀에 <script>가 있습니다`);
  return out;
}

// server/core_client.html(<script>로 감싼 화면용 core) → JS 글
export function coreFromClient(text) {
  const m = /^<script>\n([\s\S]*)<\/script>\n$/.exec(text);
  if (!m) throw new Error('server/core_client.html의 모양이 다릅니다 (npm run sync:core)');
  return m[1];
}

// { board: 화면 HTML, teacher: ... }, core 글 → { 'board.json': 글, ... }
export function buildBundles(pages, core) {
  const out = {};
  for (const page of PAGES) {
    const s = extractScreen(pages[page], page);
    const text = JSON.stringify({ format: MANIFEST_FORMAT, page, css: s.css, html: s.html, core, js: s.js });
    if (Buffer.byteLength(text) > MAX_FILE_BYTES) throw new Error(`${page}.json이 너무 큽니다`);
    out[`${page}.json`] = text;
  }
  return out;
}

export const sha256Base64 = (text) => createHash('sha256').update(text, 'utf8').digest('base64');

export function buildManifest({ api, version, bundles }) {
  const files = {};
  for (const name of Object.keys(bundles).sort()) files[name] = { sha256: sha256Base64(bundles[name]), size: Buffer.byteLength(bundles[name]) };
  const text = JSON.stringify({ format: MANIFEST_FORMAT, api, version, files }, null, 2) + '\n';
  if (Buffer.byteLength(text) > MAX_MANIFEST_BYTES) throw new Error('manifest.json이 너무 큽니다');
  return text;
}

function p256Key(privateKeyPem) {
  let key;
  try {
    key = createPrivateKey(privateKeyPem);
  } catch (e) {
    throw new Error('서명 키를 읽지 못했습니다 (PEM 모양의 ECDSA P-256 비밀 키여야 합니다)');
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('서명 키가 ECDSA P-256이 아닙니다');
  return key;
}

// 비밀 키 → 공개키(압축하지 않은 점 65바이트의 base64, server/ScreenUpdate.js의 SCREEN_PUBLIC_KEY 모양)
export function publicKeyOf(privateKeyPem) {
  const jwk = createPublicKey(p256Key(privateKeyPem)).export({ format: 'jwk' });
  const raw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  return bytesToBase64(new Uint8Array(raw));
}

export function signManifest(manifestText, privateKeyPem) {
  return sign('sha256', Buffer.from(manifestText, 'utf8'), { key: p256Key(privateKeyPem), dsaEncoding: 'ieee-p1363' }).toString('base64') + '\n';
}

// ---------- 서버 코드 묶음 ----------

// release/server-changes.md에서 그 버전 절(`## 0.2.0`)의 `- ` 줄들 → 변경 요약. 없거나 모양이 틀리면 던진다
export function readServerChanges(markdown, version) {
  const lines = String(markdown).split('\n');
  const start = lines.findIndex((l) => l.trim() === `## ${version}`);
  if (start < 0) throw new Error(`release/server-changes.md에 '## ${version}' 절이 없습니다. 서버 버전을 올릴 때 변경 요약을 함께 씁니다`);
  const out = [];
  for (let i = start + 1; i < lines.length && !/^## /.test(lines[i]); i++) {
    const m = /^- (.+)$/.exec(lines[i].trim());
    if (m) out.push(m[1].trim());
  }
  const checked = checkChanges(out);
  if (checked === null) throw new Error(`release/server-changes.md의 '## ${version}' 절은 '- '로 시작하는 줄이 1~20개, 줄마다 200자 이하여야 합니다`);
  return checked;
}

// { '파일 이름': 글 } (server/ 안의 파일) → files.json 글. clasp push가 올리지 않는 파일(README.md 등)은 뺀다
export function buildServerFiles(sources, version) {
  const files = [];
  for (const fileName of Object.keys(sources).sort()) {
    const entry = fileEntryOf(fileName);
    if (entry !== null) files.push({ name: entry.name, type: entry.type, source: sources[fileName] });
  }
  const text = JSON.stringify({ format: SERVER_BUNDLE_FORMAT, kind: 'server', version, files: orderServerFiles(files) });
  if (Buffer.byteLength(text) > MAX_SERVER_FILES_BYTES) throw new Error('서버 묶음(files.json)이 너무 큽니다');
  const parsed = parseServerFiles(text, version);
  if (!parsed.ok) throw new Error(`서버 묶음이 학교 서버가 받는 모양이 아닙니다 (${parsed.reason}). server/appsscript.json의 권한·웹앱 설정을 확인하세요`);
  return text;
}

export function buildServerManifest({ api, version, changes, filesText }) {
  const text = JSON.stringify({ format: SERVER_BUNDLE_FORMAT, kind: 'server', version, api, changes, files: { [SERVER_FILES_NAME]: { sha256: sha256Base64(filesText), size: Buffer.byteLength(filesText) } } }, null, 2) + '\n';
  if (Buffer.byteLength(text) > MAX_SERVER_MANIFEST_BYTES) throw new Error('서버 묶음 목록이 너무 큽니다 (변경 요약을 줄이세요)');
  return text;
}

const INDEX_HTML = `<!DOCTYPE html>
<html lang="ko">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>칠팔이 화면 코드</title></head>
<body>
<p>칠팔이 화면 코드 공개 페이지입니다. 학교 서버가 연 칠판·교사용 화면이 이곳의 서명된 파일을 받아 씁니다.</p>
<p>이 페이지는 파일만 내려 줍니다. 아무것도 받거나 기록하지 않습니다.</p>
</body>
</html>
`;

// 저장소 원본 → { '상대 경로': 글 }. privateKeyPem이 null이면 서명 파일을 만들지 않는다
// serverSources({ '파일 이름': 글 })와 serverChanges(release/server-changes.md 글)가 있으면 서버 코드 묶음(server1/)도 만든다(readRepo는 늘 준다)
export function buildSite({ pages, coreClient, screenUpdateJs, privateKeyPem, api = API_VERSION, version = SERVER_VERSION, serverSources = null, serverChanges = null }) {
  if (privateKeyPem !== null) {
    const { publicKey } = readScreenConstants(screenUpdateJs);
    if (!isPublicKeyText(publicKey)) throw new Error('server/ScreenUpdate.js의 SCREEN_PUBLIC_KEY가 아직 자리표시자입니다. docs/screen-signing.md대로 공개키를 넣으세요');
    if (publicKeyOf(privateKeyPem) !== publicKey) throw new Error('서명 키의 공개키가 server/ScreenUpdate.js의 SCREEN_PUBLIC_KEY와 다릅니다');
  }
  const bundles = buildBundles(pages, coreFromClient(coreClient));
  const manifest = buildManifest({ api, version, bundles });
  const dir = `api${api}/`;
  const files = { 'index.html': INDEX_HTML, '.nojekyll': '', [`${dir}manifest.json`]: manifest };
  for (const [name, text] of Object.entries(bundles)) files[dir + name] = text;
  if (privateKeyPem !== null) files[`${dir}manifest.sig`] = signManifest(manifest, privateKeyPem);
  if (serverSources !== null || serverChanges !== null) {
    if (serverSources === null || serverChanges === null) throw new Error('서버 묶음에는 server/ 파일과 release/server-changes.md가 모두 필요합니다');
    const filesText = buildServerFiles(serverSources, version);
    const serverManifest = buildServerManifest({ api, version, changes: readServerChanges(serverChanges, version), filesText });
    files[`${SERVER_BUNDLE_DIR}${SERVER_FILES_NAME}`] = filesText;
    files[`${SERVER_BUNDLE_DIR}manifest.json`] = serverManifest;
    if (privateKeyPem !== null) files[`${SERVER_BUNDLE_DIR}manifest.sig`] = signManifest(serverManifest, privateKeyPem);
  }
  return files;
}

// 화면 코드 묶음 + 사람용 페이지. 묶음 파일(api<N>/, .nojekyll)은 buildSite 결과 그대로이고, 페이지가 같은 경로를 덮으면 index.html만 허용한다
export function buildFullSite(siteInput, publicInput) {
  return mergeSite(buildSite(siteInput), buildPublicPages(publicInput));
}

export function mergeSite(site, pages) {
  for (const rel of Object.keys(pages)) {
    if (rel !== 'index.html' && Object.prototype.hasOwnProperty.call(site, rel)) throw new Error(`사람용 페이지가 화면 코드 묶음 파일을 덮으려 합니다: ${rel}`);
    if (/^(?:api|server)\d+\//.test(rel) || rel === '.nojekyll') throw new Error(`사람용 페이지가 화면·서버 코드 경로를 씁니다: ${rel}`);
  }
  return { ...site, ...pages };
}

export function readRepo(root = ROOT) {
  const pages = {};
  for (const page of PAGES) pages[page] = readFileSync(join(root, 'server', PAGE_FILES[page]), 'utf8');
  return {
    pages,
    coreClient: readFileSync(join(root, 'server', 'core_client.html'), 'utf8'),
    screenUpdateJs: readFileSync(join(root, 'server', 'ScreenUpdate.js'), 'utf8'),
    serverSources: readServerSources(root),
    serverChanges: readFileSync(join(root, 'release', 'server-changes.md'), 'utf8'),
  };
}

// server/ 안에서 clasp push가 올리는 파일만 { 이름: 글 }
export function readServerSources(root = ROOT) {
  const out = {};
  for (const name of readdirSync(join(root, 'server'))) if (fileEntryOf(name) !== null) out[name] = readFileSync(join(root, 'server', name), 'utf8');
  return out;
}

function main() {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  const out = outIdx >= 0 ? args[outIdx + 1] : null;
  const unsigned = args.includes('--unsigned');
  if (!out) {
    console.error('사용: node tools/build-screen-site.mjs --out <폴더> [--unsigned]');
    process.exit(2);
  }
  const pem = process.env.SCREEN_SIGNING_KEY || '';
  if (!unsigned && pem.trim() === '') {
    console.error('서명 키(SCREEN_SIGNING_KEY)가 없습니다. 서명 없이 모양만 보려면 --unsigned를 붙이세요.');
    process.exit(3);
  }
  let files;
  try {
    files = buildFullSite({ ...readRepo(), privateKeyPem: unsigned ? null : pem }, readPublicSources());
  } catch (e) {
    console.error(`화면 코드 묶음을 만들지 못했습니다: ${e.message}`);
    process.exit(1);
  }
  for (const [rel, text] of Object.entries(files)) {
    const path = join(out, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  console.log(`화면·서버 코드 묶음과 사람용 페이지: api${API_VERSION}, server1, 릴리스 ${SERVER_VERSION}, 파일 ${Object.keys(files).length}개${unsigned ? ' (서명 없음)' : ''} → ${out}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
