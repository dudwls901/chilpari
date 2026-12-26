// 개발자 공개 페이지(GitHub Pages)에 올릴 사람용 페이지를 만든다 (2026-12-26 사용자 결정, docs/decisions.md).
//   /                소개(랜딩) 페이지      ← public-site/index.html 그대로
//   /site.css        공통 스타일            ← public-site/site.css 그대로
//   /guide/          설치 안내(관리자용)    ← docs/install-guide.md를 변환
//   /guide/teacher/  선생님 안내            ← docs/teacher-guide.md를 변환
//   /guide/images/   설치 안내 그림         ← docs/images/install/에서 안내가 쓰는 것만 복사
// 화면 코드 묶음(/api<N>/)은 tools/build-screen-site.mjs가 만들고, 이 파일은 그 옆에 페이지만 더한다(묶음은 건드리지 않는다).
//
// 규칙
// - 원본은 md 하나(GitHub에서도 읽힌다). 변환은 tools/md-to-html.mjs(외부 패키지 없음).
// - 템플릿 사본 만들기 주소는 server/README.md의 그 한 줄에서 빌드할 때 읽는다(저장소에 새로 쓰지 않는다, 절대 규칙 4).
// - 공개 페이지 주소(github.io)도 저장소에 쓰지 않는다. 페이지끼리는 상대 주소로 잇는다.
// - 정적 파일만: 스크립트·외부 글꼴·분석 도구 없음. 페이지마다 CSP로 자기 파일만 받게 한다.
import { readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeHtml, mdToHtml } from './md-to-html.mjs';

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
      <p class="doc-foot">이 안내의 원본은 저장소의 <a href="${REPO_BLOB}docs/${escapeHtml(GUIDES.find((g) => g.out === out).md)}" rel="noopener">docs/${escapeHtml(GUIDES.find((g) => g.out === out).md)}</a>입니다. 질문·문제는 <a href="${REPO_URL}/issues" rel="noopener">GitHub 이슈</a>로 알려 주세요(공개되므로 학생 이름·학교 주소·교사용 링크는 쓰지 마세요).</p>
    </article>
  </div>
</main>
</body>
</html>
`;
}

// 저장소 원본 → { '사이트 경로': 글 또는 Buffer }
export function buildPublicPages({ landing, css, guides, images, serverReadme }) {
  const templateUrl = readTemplateUrl(serverReadme);
  const files = { 'index.html': landing, 'site.css': css };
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
  return {
    landing: readFileSync(join(root, 'public-site', 'index.html'), 'utf8'),
    css: readFileSync(join(root, 'public-site', 'site.css'), 'utf8'),
    guides,
    images,
    serverReadme: readFileSync(join(root, 'server', 'README.md'), 'utf8'),
  };
}
