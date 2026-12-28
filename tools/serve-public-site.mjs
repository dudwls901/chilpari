// 개발자 공개 페이지(소개·안내·서버 업데이트 페이지·화면/서버 묶음)를 이 Mac에서 띄워 본다 (docs/update-oauth-setup.md 4장).
// 사용:
//   node tools/serve-public-site.mjs                      서명 없이 (업데이트 페이지는 "서명이 맞지 않음"에서 멈춘다: 화면만 볼 때)
//   node tools/serve-public-site.mjs --test-key           일회용 키로 서버 묶음에 서명하고, 업데이트 페이지에 그 공개키를 넣는다(끝까지 시험할 때)
//   SCREEN_SIGNING_KEY="<PEM>" node tools/serve-public-site.mjs   진짜 키로 서명 (공개키가 server/ScreenUpdate.js와 같아야 한다)
//   --port 8787 (기본)
// 주소는 http://localhost:8787/ 이다. 구글 OAuth 클라이언트의 승인된 JavaScript 원본에 이 주소를 넣어 두면 업데이트 페이지의 로그인이 된다.
//
// 규칙
// - 127.0.0.1에만 연다(같은 Mac에서만). 파일은 메모리에서 만든 사이트에서만 내준다(디스크의 다른 파일을 읽지 않는다).
// - 일회용 키는 이 프로세스 메모리에만 있고 파일·로그에 쓰지 않는다. 그 키로 서명한 묶음은 진짜 학교 서버의 화면 껍데기가 믿지 않는다.
// - 요청을 기록하지 않는다(주소의 조각 #은 브라우저가 보내지 않는다).
import http from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildSite, mergeSite, publicKeyOf, readRepo } from './build-screen-site.mjs';
import { buildPublicPages, readPublicSources } from './build-public-pages.mjs';

const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8', sig: 'text/plain; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon' };

// { testKey, envKey } → 사이트 파일 { 경로: 글 또는 Buffer }
export function buildLocalSite({ testKey = false, envKey = '' } = {}) {
  const repo = readRepo();
  let pem = null;
  let updatePublicKey = null;
  if (envKey.trim() !== '') {
    pem = envKey;
  } else if (testKey) {
    pem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'pem', type: 'pkcs8' });
    updatePublicKey = publicKeyOf(pem);
  }
  // 일회용 키: 빌드의 공개키 일치 검사를 그 키로 맞춘다(화면 묶음도 그 키로 서명되지만 학교 서버는 믿지 않는다)
  const screenUpdateJs = updatePublicKey ? repo.screenUpdateJs.replace(/^const SCREEN_PUBLIC_KEY = '[^'\n]*';/m, `const SCREEN_PUBLIC_KEY = '${updatePublicKey}';`) : repo.screenUpdateJs;
  const site = buildSite({ ...repo, screenUpdateJs, privateKeyPem: pem });
  return mergeSite(site, buildPublicPages({ ...readPublicSources(), updatePublicKey }));
}

// 요청 경로 → 사이트 경로('' → index.html, 'x/' → x/index.html). 모양이 틀리면 null
export function sitePath(urlPath) {
  let p;
  try {
    p = decodeURIComponent(String(urlPath).split('?')[0]);
  } catch {
    return null;
  }
  if (!p.startsWith('/') || p.includes('..') || p.includes('\\')) return null;
  p = p.slice(1);
  if (p === '' || p.endsWith('/')) p += 'index.html';
  return p;
}

export function createSiteServer(files) {
  return http.createServer((req, res) => {
    const rel = req.method === 'GET' || req.method === 'HEAD' ? sitePath(req.url) : null;
    if (rel !== null && !Object.prototype.hasOwnProperty.call(files, rel) && Object.prototype.hasOwnProperty.call(files, `${rel}/index.html`)) {
      res.writeHead(301, { Location: `${req.url.split('?')[0]}/` });
      res.end();
      return;
    }
    if (rel === null || !Object.prototype.hasOwnProperty.call(files, rel)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = rel.split('.').pop().toLowerCase();
    res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : files[rel]);
  });
}

function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--port');
  const port = i >= 0 ? Number(args[i + 1]) : 8787;
  const testKey = args.includes('--test-key');
  let files;
  try {
    files = buildLocalSite({ testKey, envKey: process.env.SCREEN_SIGNING_KEY || '' });
  } catch (e) {
    console.error(`사이트를 만들지 못했습니다: ${e.message}`);
    process.exit(1);
  }
  const mode = process.env.SCREEN_SIGNING_KEY ? '진짜 키로 서명' : testKey ? '일회용 키로 서명' : '서명 없음';
  createSiteServer(files).listen(port, '127.0.0.1', () => {
    console.log(`공개 페이지(${mode}): http://localhost:${port}/  ·  업데이트 페이지: http://localhost:${port}/update/#s=<스크립트 ID>&d=<배포 ID>&v=<지금 버전>`);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
