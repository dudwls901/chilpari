// 개발자 공개 페이지(GitHub Pages)에 올릴 사람용 페이지를 만든다 (2026-12-26 사용자 결정, docs/decisions.md).
//   /                소개(랜딩) 페이지      ← public-site/index.html 그대로
//   /site.css        공통 스타일            ← public-site/site.css 그대로
//   /guide/          설치 안내(관리자용)    ← docs/install-guide.md를 변환
//   /guide/teacher/  선생님 안내            ← docs/teacher-guide.md를 변환
//   /guide/images/   설치 안내 그림         ← docs/images/install/에서 안내가 쓰는 것만 복사
//   /icon/           칠팔이 아이콘(교사용 웹·보드 탭 아이콘, 바로가기 아이콘) ← public-site/icon/ 그대로(tools/make-app-icons.mjs가 만듦)
//   /contact/        문의·소식 페이지       ← public-site/contact/index.html 틀 + public-site/contact/config.js의 값(빌드할 때 끼운다, 2026-12-30 결정)
//   /update/         서버 업데이트 페이지   ← public-site/update/ 그대로 + key.js(공개키, server/ScreenUpdate.js에서) + core/(core/update-page.js와 그 import)
// 화면 코드 묶음(/api<N>/)은 tools/build-screen-site.mjs가 만들고, 이 파일은 그 옆에 페이지만 더한다(묶음은 건드리지 않는다).
//
// 규칙
// - 원본은 md 하나(GitHub에서도 읽힌다). 변환은 tools/md-to-html.mjs(외부 패키지 없음).
// - 템플릿 사본 만들기 주소는 server/README.md의 그 한 줄에서 빌드할 때 읽는다(저장소에 새로 쓰지 않는다, 절대 규칙 4).
// - 공개 페이지 주소(github.io)도 저장소에 쓰지 않는다. 페이지끼리는 상대 주소로 잇는다.
// - 정적 파일만: 스크립트·외부 글꼴·분석 도구 없음. 페이지마다 CSP로 자기 파일만 받게 한다.
//   예외는 서버 업데이트 페이지(/update/, 2026-12-27 결정) 하나: 자기 스크립트와 구글 로그인 라이브러리만 쓰고, CSP로 연결할 곳을 좁힌다.
// - 업데이트 페이지의 서명 확인 공개키는 손으로 옮기지 않고 server/ScreenUpdate.js의 SCREEN_PUBLIC_KEY 한 줄에서 빌드할 때 읽는다.
//   OAuth 클라이언트 ID는 public-site/update/config.js의 한 줄에만 있다(절대 규칙 4 예외).
// - 문의·소식 페이지의 인스타그램 ID·폼 주소는 public-site/contact/config.js의 두 줄에만 있다(절대 규칙 4 예외). 빌드가 읽어 정적 페이지에 끼우고,
//   비어 있는 항목은 빼며 둘 다 비면 "준비 중"만 남긴다(페이지에는 스크립트가 없다).
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeHtml, mdToHtml } from './md-to-html.mjs';
import { isPublicKeyText } from '../core/screen-update.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_URL = 'https://github.com/dudwls901/chilpari';
const REPO_BLOB = `${REPO_URL}/blob/main/`;

// 안내 문서: 저장소 docs/ 안의 md → 사이트 경로
export const GUIDES = Object.freeze([
  { md: 'install-guide.md', out: 'guide/index.html', nav: 'guide' },
  { md: 'teacher-guide.md', out: 'guide/teacher/index.html', nav: 'teacher' },
]);
const IMAGE_SRC_DIR = 'images/install/'; // docs/ 기준
const IMAGE_OUT_DIR = 'guide/images/';
// 아이콘: 학교 서버가 SCREEN_PAGE_URL + 'icon/…'로 가리킨다(server/ScreenUpdate.js appIconUrls_). 이름을 바꾸면 그쪽도 함께
export const ICON_OUT_DIR = 'icon/';
export const ICON_FILES = Object.freeze(['chilpari-192.png', 'chilpari-512.png', 'chilpari.ico']);

// server/README.md의 `- 템플릿 사본 만들기: <주소> <!-- gitleaks:allow ... -->` 한 줄에서 주소를 읽는다
export function readTemplateUrl(serverReadme) {
  const m = /^- 템플릿 사본 만들기: (https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,}\/copy) <!--/m.exec(serverReadme);
  if (!m) throw new Error("server/README.md에서 '- 템플릿 사본 만들기:' 줄을 찾지 못했습니다");
  return m[1];
}

// 사이트 안의 한 파일(from)에서 다른 파일(to)로 가는 상대 주소. 폴더의 index.html은 폴더 주소로 쓴다
export function relUrl(from, to) {
  const fromDir = posix.dirname(from);
  const target = to.endsWith('index.html') ? to.slice(0, -'index.html'.length) : to;
  let rel = posix.relative(fromDir, target || '.');
  if (target === '' || target.endsWith('/')) rel = rel === '' ? './' : `${rel}/`;
  return rel || './';
}

// md 안의 링크(docs/ 기준 상대 주소) → 웹 주소. 문서가 정하지 않은 저장소 파일은 GitHub의 그 파일로
export function makeLinkRewriter({ out, templateUrl }) {
  return (href) => {
    if (/^(https?:|mailto:|#)/i.test(href)) return href;
    const [path, hash = ''] = href.split('#');
    const repoPath = posix.normalize(posix.join('docs', path));
    if (repoPath.startsWith('..')) return null;
    if (repoPath === 'server/README.md') return templateUrl; // 템플릿 사본 만들기 링크
    if (repoPath === 'public-site/contact/index.html') return relUrl(out, CONTACT_OUT); // 문의·소식 페이지
    const guide = GUIDES.find((g) => `docs/${g.md}` === repoPath);
    if (guide) return relUrl(out, guide.out) + (hash ? `#${hash}` : '');
    return REPO_BLOB + repoPath + (hash ? `#${hash}` : '');
  };
}

export function makeImageRewriter({ out, used }) {
  return (src) => {
    const p = posix.normalize(src);
    if (!p.startsWith(IMAGE_SRC_DIR) || p.includes('..') || !/^[A-Za-z0-9/_.-]+\.(png|jpg|jpeg|webp|svg)$/i.test(p)) throw new Error(`안내 그림은 docs/${IMAGE_SRC_DIR} 안의 파일만 씁니다: ${src}`);
    const name = p.slice(IMAGE_SRC_DIR.length);
    if (name.includes('/')) throw new Error(`안내 그림은 한 폴더에 둡니다: ${src}`);
    used.add(name);
    return relUrl(out, IMAGE_OUT_DIR + name);
  };
}

const NAV = [
  { key: 'home', label: '소개', to: 'index.html' },
  { key: 'guide', label: '설치 안내', to: 'guide/index.html' },
  { key: 'teacher', label: '선생님 안내', to: 'guide/teacher/index.html' },
  { key: 'contact', label: '문의·소식', to: 'contact/index.html' },
];

// 안내 페이지 HTML. bodyHtml·titleHtml은 변환기가 이스케이프한 HTML이다
export function guidePage({ out, nav, titleHtml, bodyHtml, headings }) {
  const r = (to) => escapeHtml(relUrl(out, to));
  const navHtml = NAV.map((n) => `<li><a href="${r(n.to)}"${n.key === nav ? ' aria-current="page"' : ''}>${n.label}</a></li>`).join('\n        ');
  const h2 = headings.filter((h) => h.level === 2);
  const toc = h2.length >= 3
    ? `<nav class="card toc" aria-labelledby="toc-title">
      <h2 id="toc-title">이 페이지 차례</h2>
      <ol>
        ${h2.map((h) => `<li><a href="#${escapeHtml(h.id)}">${h.html.replace(/<[^>]*>/g, '')}</a></li>`).join('\n        ')}
      </ol>
    </nav>`
    : '';
  const plainTitle = titleHtml.replace(/<[^>]*>/g, '');
  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<title>${plainTitle} · 칠팔이</title>
<link rel="stylesheet" href="${r('site.css')}">
</head>
<body>
<a class="skip" href="#main">본문으로 건너뛰기</a>
<header class="top">
  <div class="top-in">
    <a class="brand" href="${r('index.html')}">칠팔이</a>
    <nav aria-label="사이트">
      <ul class="nav">
        ${navHtml}
        <li><a href="${REPO_URL}" rel="noopener">GitHub</a></li>
      </ul>
    </nav>
  </div>
</header>
<main id="main">
  <div class="doc-wrap${toc ? '' : ' no-toc'}">
    ${toc}
    <article class="doc">
${bodyHtml}
      <p class="doc-foot">이 안내의 원본은 저장소의 <a href="${REPO_BLOB}docs/${escapeHtml(GUIDES.find((g) => g.out === out).md)}" rel="noopener">docs/${escapeHtml(GUIDES.find((g) => g.out === out).md)}</a>입니다. 질문·문제는 <a href="${r('contact/index.html')}">문의·소식</a>으로 알려 주세요(학생 이름·학교 주소·교사용 링크는 쓰지 마세요).</p>
    </article>
  </div>
</main>
</body>
</html>
`;
}

// ---------- 문의·소식 페이지 (2026-12-30 결정) ----------
export const CONTACT_OUT = 'contact/index.html';
const INSTAGRAM_LINE = /^export const INSTAGRAM_ID = '([^'\n]*)';$/m;
const FORM_LINE = /^export const FORM_URL = '([^'\n]*)';$/m;
// 인스타그램 계정 ID: 영문·숫자·점·밑줄 30자까지(앞의 @는 떼어 준다)
const INSTAGRAM_ID_RE = /^[A-Za-z0-9._]{1,30}$/;
// 구글 폼 주소: 짧은 주소(forms.gle) 또는 응답 화면(viewform)
const FORM_URL_RE = /^https:\/\/(?:forms\.gle\/[A-Za-z0-9]{5,40}|docs\.google\.com\/forms\/d\/(?:e\/)?[A-Za-z0-9_-]{10,120}\/viewform(?:\?[A-Za-z0-9_=&.-]{0,80})?)$/;
export const CONTACT_BLOCKS = Object.freeze(['instagram', 'form', 'ready', 'empty']);

// config.js 글 → { instagramId, formUrl } ('' = 그 항목 없음). 줄이 없거나 모양이 틀리면 던진다
export function readContactConfig(configJs) {
  const ig = INSTAGRAM_LINE.exec(String(configJs));
  const form = FORM_LINE.exec(String(configJs));
  if (!ig || !form) throw new Error("public-site/contact/config.js에 `export const INSTAGRAM_ID = '...';`와 `export const FORM_URL = '...';` 줄이 있어야 합니다");
  const instagramId = ig[1].trim().replace(/^@/, '');
  const formUrl = form[1].trim();
  if (instagramId !== '' && (!INSTAGRAM_ID_RE.test(instagramId) || /^\.|\.$|\.\./.test(instagramId))) throw new Error('public-site/contact/config.js의 INSTAGRAM_ID 모양이 틀립니다 (영문·숫자·점·밑줄 30자까지, @ 없이)');
  if (formUrl !== '' && !FORM_URL_RE.test(formUrl)) throw new Error('public-site/contact/config.js의 FORM_URL 모양이 틀립니다 (https://forms.gle/… 또는 https://docs.google.com/forms/d/…/viewform)');
  return { instagramId, formUrl };
}

// 틀(public-site/contact/index.html) + 값 → 페이지 HTML. 틀의 맨 앞 설명 주석과 쓰지 않는 묶음은 빠진다
export function buildContactPage(template, { instagramId, formUrl }) {
  const keep = { instagram: instagramId !== '', form: formUrl !== '' };
  keep.ready = keep.instagram || keep.form;
  keep.empty = !keep.ready;
  let html = String(template).replace(/<body>\n<!--[\s\S]*?-->\n/, '<body>\n');
  for (const name of CONTACT_BLOCKS) {
    const re = new RegExp(`<!-- contact:${name} -->\\n([\\s\\S]*?)<!-- /contact:${name} -->\\n`);
    const m = re.exec(html);
    if (!m) throw new Error(`public-site/contact/index.html에 contact:${name} 묶음이 없습니다`);
    html = html.replace(re, () => (keep[name] ? m[1] : ''));
  }
  html = html
    .replaceAll('{{INSTAGRAM_URL}}', escapeHtml(`https://www.instagram.com/${instagramId}/`))
    .replaceAll('{{INSTAGRAM_ID}}', escapeHtml(instagramId))
    .replaceAll('{{FORM_URL}}', escapeHtml(formUrl));
  if (/<!--|\{\{/.test(html)) throw new Error('public-site/contact/index.html에 풀리지 않은 표시가 남았습니다');
  return html;
}

// ---------- 서버 업데이트 페이지 ----------
export const UPDATE_DIR = 'update/';
export const UPDATE_FILES = Object.freeze(['index.html', 'update.css', 'app.js', 'config.js']);
const UPDATE_CORE_ENTRIES = ['update-page', 'server-update']; // app.js가 부르는 core 파일
const CLIENT_ID_LINE = /^export const OAUTH_CLIENT_ID = '([^'\n]*)';(?: \/\/ gitleaks:allow[^\n]*)?$/m;
const CLIENT_ID_RE = /^(?:|[0-9]{6,30}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com)$/;

// server/ScreenUpdate.js 글 → 공개키(화면 코드와 같은 키)
export function readPublicKey(screenUpdateJs) {
  const m = /^const SCREEN_PUBLIC_KEY = '([^'\n]*)';/m.exec(String(screenUpdateJs));
  if (!m || !isPublicKeyText(m[1])) throw new Error('server/ScreenUpdate.js에서 SCREEN_PUBLIC_KEY(공개키)를 읽지 못했습니다');
  return m[1];
}

// config.js 글 → 클라이언트 ID('' = 준비 중). 모양이 틀리면 던진다
export function readClientId(configJs) {
  const m = CLIENT_ID_LINE.exec(String(configJs));
  if (!m || !CLIENT_ID_RE.test(m[1])) throw new Error("public-site/update/config.js의 `export const OAUTH_CLIENT_ID = '...';` 줄이 없거나 모양이 틀립니다 (웹 애플리케이션 클라이언트 ID 또는 '')");
  return m[1];
}

// core 파일 { 이름: 글 } 중 entries와 그 파일들이 부르는 것(이어서 부르는 것까지) → { 이름: 글 }
export function coreClosure(coreSources, entries = UPDATE_CORE_ENTRIES) {
  const out = {};
  const queue = [...entries];
  while (queue.length > 0) {
    const name = queue.shift();
    if (out[name] !== undefined) continue;
    const text = coreSources[name];
    if (typeof text !== 'string') throw new Error(`업데이트 페이지에 넣을 core/${name}.js가 없습니다`);
    out[name] = text;
    for (const m of text.matchAll(/^import \{[^}]*\} from '\.\/([a-z0-9-]+)\.js';$/gm)) queue.push(m[1]);
    if (/^import\b(?! \{[^}]*\} from '\.\/[a-z0-9-]+\.js';$)/m.test(text)) throw new Error(`core/${name}.js에 업데이트 페이지가 읽을 수 없는 import가 있습니다`);
  }
  return out;
}

// { update: { 파일 이름: 글 }, coreSources, publicKey } → { 'update/…': 글 }
export function buildUpdatePage({ update, coreSources, publicKey }) {
  if (!isPublicKeyText(publicKey)) throw new Error('업데이트 페이지의 공개키 모양이 틀립니다');
  const files = {};
  for (const name of UPDATE_FILES) {
    if (typeof update[name] !== 'string') throw new Error(`public-site/update/${name}가 없습니다`);
    files[UPDATE_DIR + name] = update[name];
  }
  readClientId(update['config.js']);
  files[`${UPDATE_DIR}key.js`] = `// 빌드가 server/ScreenUpdate.js의 SCREEN_PUBLIC_KEY에서 만든 파일입니다(화면 코드·서버 묶음 서명 확인용 공개키).\nexport const PUBLIC_KEY = '${publicKey}';\n`;
  for (const [name, text] of Object.entries(coreClosure(coreSources))) files[`${UPDATE_DIR}core/${name}.js`] = text;
  return files;
}

// 저장소 원본 → { '사이트 경로': 글 또는 Buffer }
// updatePublicKey: 업데이트 페이지에 넣을 공개키(없으면 screenUpdateJs의 SCREEN_PUBLIC_KEY). 로컬 시험 서버가 일회용 키를 넣을 때만 준다
export function buildPublicPages({ landing, css, guides, images, icons, serverReadme, update, contact, coreSources, screenUpdateJs, updatePublicKey = null }) {
  const templateUrl = readTemplateUrl(serverReadme);
  const files = { 'index.html': landing, 'site.css': css };
  for (const name of ICON_FILES) {
    if (!icons || !Buffer.isBuffer(icons[name])) throw new Error(`public-site/icon/${name}가 없습니다 (node tools/make-app-icons.mjs)`);
    files[ICON_OUT_DIR + name] = icons[name];
  }
  const used = new Set();
  for (const g of GUIDES) {
    const md = guides[g.md];
    if (typeof md !== 'string') throw new Error(`docs/${g.md}가 없습니다`);
    const { html, title, headings } = mdToHtml(md, {
      rewriteLink: makeLinkRewriter({ out: g.out, templateUrl }),
      rewriteImage: makeImageRewriter({ out: g.out, used }),
    });
    if (!title) throw new Error(`docs/${g.md}에 # 제목이 없습니다`);
    files[g.out] = guidePage({ out: g.out, nav: g.nav, titleHtml: title, bodyHtml: html, headings });
  }
  for (const name of [...used].sort()) {
    if (!images[name]) throw new Error(`안내 그림이 없습니다: docs/${IMAGE_SRC_DIR}${name}`);
    files[IMAGE_OUT_DIR + name] = images[name];
  }
  if (!contact || typeof contact.template !== 'string' || typeof contact.config !== 'string') throw new Error('public-site/contact/의 index.html·config.js가 없습니다');
  files[CONTACT_OUT] = buildContactPage(contact.template, readContactConfig(contact.config));
  Object.assign(files, buildUpdatePage({ update, coreSources, publicKey: updatePublicKey ?? readPublicKey(screenUpdateJs) }));
  return files;
}

export function readPublicSources(root = ROOT) {
  const guides = {};
  for (const g of GUIDES) guides[g.md] = readFileSync(join(root, 'docs', g.md), 'utf8');
  // 그림은 안내가 쓰는 이름만 필요하지만, 어떤 이름인지는 변환해야 알므로 필요할 때 읽는다
  const images = new Proxy({}, {
    get(_, name) {
      if (typeof name !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(name)) return undefined;
      try {
        return readFileSync(join(root, 'docs', IMAGE_SRC_DIR, name));
      } catch {
        return undefined;
      }
    },
  });
  const icons = {};
  for (const name of ICON_FILES) icons[name] = readFileSync(join(root, 'public-site', 'icon', name));
  const update = {};
  for (const name of UPDATE_FILES) update[name] = readFileSync(join(root, 'public-site', 'update', name), 'utf8');
  const contact = {
    template: readFileSync(join(root, 'public-site', 'contact', 'index.html'), 'utf8'),
    config: readFileSync(join(root, 'public-site', 'contact', 'config.js'), 'utf8'),
  };
  const coreSources = {};
  for (const n of readdirSync(join(root, 'core'))) if (n.endsWith('.js') && !n.endsWith('.test.js')) coreSources[n.slice(0, -3)] = readFileSync(join(root, 'core', n), 'utf8');
  return {
    update,
    contact,
    icons,
    coreSources,
    screenUpdateJs: readFileSync(join(root, 'server', 'ScreenUpdate.js'), 'utf8'),
    landing: readFileSync(join(root, 'public-site', 'index.html'), 'utf8'),
    css: readFileSync(join(root, 'public-site', 'site.css'), 'utf8'),
    guides,
    images,
    serverReadme: readFileSync(join(root, 'server', 'README.md'), 'utf8'),
  };
}
