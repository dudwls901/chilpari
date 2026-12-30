// 공개 페이지의 사람용 페이지(소개·설치 안내·선생님 안내, tools/build-public-pages.mjs)를 시험한다.
// 화면 코드 묶음(api<N>/)은 그대로여야 하고, 페이지는 정적 파일만(스크립트·외부 자원 없음)이어야 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildFullSite, buildSite, mergeSite, readRepo } from './build-screen-site.mjs';
import { CONTACT_OUT, GUIDES, HAND_PAGES, HUB_URL, NAV, buildContactPage, buildPublicPages, fillPage, makeImageRewriter, makeLinkRewriter, readContactConfig, readPublicSources, readSiteUrl, readTemplateUrl, relUrl, serverChangesHtml } from './build-public-pages.mjs';
import { API_VERSION, SERVER_VERSION } from '../core/version.js';

const ROOT_URL = new URL('../', import.meta.url);
const ROOT_DIR = fileURLToPath(ROOT_URL);
const REPO = readRepo();
const PUB = readPublicSources();
const TEMPLATE = readTemplateUrl(PUB.serverReadme);
// 사람용 페이지 전부(2026-12-30: 서비스 마스터 페이지). /update/는 스크립트가 있는 도구라 따로 시험한다
const PAGES = ['index.html', 'install/index.html', 'guides/index.html', 'intro/index.html', 'faq/index.html', 'changes/index.html', 'guide/index.html', 'guide/teacher/index.html', 'guide/successor/index.html', 'contact/index.html', 'privacy/index.html', 'terms/index.html'];
// 개인정보처리방침이 잇는 바깥 주소(구글 권한 거두기, 구글 API 사용자 데이터 정책). 이 두 페이지에서만 허용한다
const LEGAL_LINKS = ['https://myaccount.google.com/permissions', 'https://developers.google.com/terms/api-services-user-data-policy'];

test('전체 사이트: 화면 코드 묶음 파일은 buildSite 결과와 글자 하나까지 같고, 사람용 페이지가 더해진다', () => {
  const site = buildSite({ ...REPO, privateKeyPem: null });
  const full = buildFullSite({ ...REPO, privateKeyPem: null }, PUB);
  for (const [rel, text] of Object.entries(site)) {
    if (rel === 'index.html') continue;
    assert.equal(full[rel], text, rel);
  }
  assert.ok(full[`api${API_VERSION}/manifest.json`] && full[`api${API_VERSION}/board.json`] && full[`api${API_VERSION}/teacher.json`]);
  assert.equal(full['.nojekyll'], '');
  for (const p of [...PAGES, 'site.css']) assert.equal(typeof full[p], 'string', p);
  assert.match(full['index.html'], /<h1 id="hero-title">/, '/는 소개 페이지');
  const images = Object.keys(full).filter((k) => k.startsWith('guide/images/'));
  assert.ok(images.length >= 6, '설치 안내 그림이 복사된다');
  for (const k of images) assert.ok(Buffer.isBuffer(full[k]) && full[k].length > 0, k);
});

test('전체 사이트: 사람용 페이지가 화면 코드 경로를 쓰면 만들지 않는다 (index.html만 덮을 수 있다)', () => {
  const site = buildSite({ ...REPO, privateKeyPem: null });
  assert.throws(() => mergeSite(site, { [`api${API_VERSION}/board.json`]: 'x' }), /덮으려/);
  assert.throws(() => mergeSite(site, { 'api9/x.json': 'x' }), /화면·서버 코드 경로/);
  assert.throws(() => mergeSite(site, { '.nojekyll': 'x' }), /덮으려|화면·서버 코드 경로/);
  assert.equal(mergeSite(site, { 'index.html': 'L' })['index.html'], 'L');
});

test('페이지: 스크립트·외부 자원·분석 도구가 없고, CSP와 언어·제목·뷰포트가 있다', () => {
  const files = buildPublicPages(PUB);
  for (const p of PAGES) {
    const html = files[p];
    assert.ok(html.startsWith('<!DOCTYPE html>'), p);
    assert.match(html, /<html lang="ko">/, p);
    assert.match(html, /<meta name="viewport"/, p);
    assert.match(html, /Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'/, p);
    assert.match(html, /<title>[^<]+<\/title>/, p);
    assert.ok(!/<script|<iframe|<object|<embed|\son[a-z]+=|style="/i.test(html), `${p}: 스크립트·이벤트 속성·인라인 스타일 없음`);
    assert.ok(!/analytics|gtag|googletagmanager|fonts\.googleapis|cdn\./i.test(html), p);
    // 스타일·그림은 자기 파일만
    for (const m of html.matchAll(/<(?:link|img)\b[^>]*(?:href|src)="([^"]+)"/g)) assert.ok(!/^(https?:)?\/\//.test(m[1]), `${p}: 외부 자원 ${m[1]}`);
    // 바깥 링크는 GitHub 저장소, is.gd 짧은 주소, 템플릿 사본 만들기, 만든 사람 허브 페이지, 문의·소식 설정의 인스타그램뿐
    const live = readContactConfig(PUB.contact.config);
    for (const m of html.matchAll(/href="(https?:[^"]+)"/g)) {
      const u = m[1];
      const contact = live.instagramId && u === `https://www.instagram.com/${live.instagramId}/`;
      const legal = p === 'privacy/index.html' && LEGAL_LINKS.includes(u);
      assert.ok(u.startsWith('https://github.com/dudwls901/chilpari') || u === 'https://is.gd/chilpari' || u === TEMPLATE || u === HUB_URL || contact || legal, `${p}: 바깥 링크 ${u}`);
    }
    assert.ok(!/\{\{/.test(html), `${p}: 틀 표시가 남지 않는다`);
    assert.ok(!/<body>\n<!--/.test(html), `${p}: 틀 맨 앞 설명 주석은 올리지 않는다`);
    // 그림에는 대체 글
    for (const m of html.matchAll(/<img\b[^>]*>/g)) assert.match(m[0], /alt="[^"]+"/, p);
    // 제목 순서: h1 하나, 단계를 건너뛰지 않는다
    assert.equal((html.match(/<h1\b/g) || []).length, 1, `${p}: h1 하나`);
    let prev = 0;
    for (const m of html.matchAll(/<h([1-6])\b/g)) {
      const level = Number(m[1]);
      assert.ok(level <= prev + 1 || prev === 0, `${p}: 제목이 h${prev}에서 h${level}로 건너뜀`);
      prev = level;
    }
  }
  assert.ok(!/@import|url\(\s*['"]?https?:/i.test(files['site.css']), 'CSS도 외부 자원 없음');
});

test('페이지: 상대 링크가 사이트 안의 파일·폴더를 가리키고, 페이지 안 # 링크는 그 id가 있다', () => {
  const files = buildPublicPages(PUB);
  const exists = (path) => Object.prototype.hasOwnProperty.call(files, path) || Object.prototype.hasOwnProperty.call(files, `${path}index.html`) || (path === '' && files['index.html']);
  for (const p of PAGES) {
    const html = files[p];
    const dir = p.slice(0, p.lastIndexOf('/') + 1);
    for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      const u = m[1];
      if (/^(https?:|mailto:)/.test(u)) continue;
      if (u.startsWith('#')) {
        assert.ok(html.includes(`id="${u.slice(1)}"`), `${p}: ${u}의 id가 없다`);
        continue;
      }
      const url = new URL(u, `https://x.invalid/${dir}`);
      const resolved = decodeURIComponent(url.pathname.slice(1));
      assert.ok(exists(resolved), `${p}: ${u} → ${resolved}가 사이트에 없다`);
      // 다른 페이지의 # 링크는 그 페이지에 id가 있다
      if (url.hash && /\.html$|\/$|^$/.test(resolved)) {
        const target = files[resolved.endsWith('.html') ? resolved : `${resolved}index.html`];
        assert.ok(typeof target === 'string' && target.includes(`id="${decodeURIComponent(url.hash.slice(1))}"`), `${p}: ${u}의 id가 ${resolved}에 없다`);
      }
    }
  }
});

test('설치 안내: 템플릿 링크는 server/README.md의 그 한 줄에서 읽고, 저장소 원본에는 공개 페이지 주소가 없다', () => {
  const files = buildPublicPages(PUB);
  assert.match(TEMPLATE, /^https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,}\/copy$/);
  assert.ok(files['guide/index.html'].includes(`href="${TEMPLATE}"`), '템플릿 사본 만들기 링크');
  assert.ok(!files['guide/index.html'].includes('server/README.md"'), '저장소 상대 링크가 남지 않는다');
  assert.ok(files['guide/index.html'].includes('href="teacher/"'), '선생님 안내로 가는 링크');
  assert.ok(files['guide/teacher/index.html'].includes('href="../"'), '설치 안내로 가는 링크');
  assert.ok(!/site:skip|<!--/.test(files['guide/index.html'] + files['guide/teacher/index.html']), 'GitHub에서만 보일 줄은 빠진다');
  for (const src of [...Object.values(PUB.hand), PUB.contact.template, PUB.css, ...Object.values(PUB.guides)]) {
    assert.ok(!/github\.io/i.test(src), '공개 페이지 주소는 server/ScreenUpdate.js 한 곳에만');
    assert.ok(!/docs\.google\.com\/spreadsheets/.test(src), '시트 주소는 server/README.md 한 곳에만');
  }
  assert.throws(() => readTemplateUrl('# 없음'), /템플릿 사본 만들기/);
});

test('링크·그림 바꾸기: 표 기반', () => {
  const link = makeLinkRewriter({ out: 'guide/index.html', templateUrl: 'T' });
  const cases = [
    ['../server/README.md', 'T'],
    ['teacher-guide.md', 'teacher/'],
    ['install-guide.md', './'],
    ['install-guide.md#새-학년도', './#새-학년도'],
    ['decisions.md', 'https://github.com/dudwls901/chilpari/blob/main/docs/decisions.md'],
    ['../core/qr.js', 'https://github.com/dudwls901/chilpari/blob/main/core/qr.js'],
    ['../../밖', null],
    ['https://is.gd/chilpari', 'https://is.gd/chilpari'],
    ['#제목', '#제목'],
    ['../public-site/contact/index.html', '../contact/'], // 문의·소식 페이지(2026-12-30)
  ];
  for (const [href, want] of cases) assert.equal(link(href), want, href);
  const teacherLink = makeLinkRewriter({ out: 'guide/teacher/index.html', templateUrl: 'T' });
  assert.equal(teacherLink('install-guide.md'), '../');
  const successorLink = makeLinkRewriter({ out: 'guide/successor/index.html', templateUrl: 'T' });
  assert.equal(successorLink('install-guide.md'), '../');
  assert.equal(successorLink('teacher-guide.md'), '../teacher/');
  assert.equal(successorLink('../public-site/contact/index.html'), '../../contact/');
  assert.equal(successorLink('../server/README.md'), 'T');
  const used = new Set();
  const img = makeImageRewriter({ out: 'guide/teacher/index.html', used });
  assert.equal(img('images/install/01-copy.png'), '../images/01-copy.png');
  assert.deepEqual([...used], ['01-copy.png']);
  assert.throws(() => img('../secret.png'), /안내 그림/);
  assert.throws(() => img('images/other/a.png'), /안내 그림/);
  assert.throws(() => img('images/install/a/b.png'), /한 폴더/);
});

test('relUrl: 사이트 안 상대 주소', () => {
  const cases = [
    ['guide/index.html', 'site.css', '../site.css'],
    ['guide/index.html', 'index.html', '../'],
    ['guide/teacher/index.html', 'index.html', '../../'],
    ['guide/teacher/index.html', 'guide/index.html', '../'],
    ['guide/teacher/index.html', 'guide/teacher/index.html', './'],
    ['guide/index.html', 'guide/teacher/index.html', 'teacher/'],
    ['index.html', 'guide/index.html', 'guide/'],
  ];
  for (const [from, to, want] of cases) assert.equal(relUrl(from, to), want, `${from} → ${to}`);
});

test('소개 페이지: 가명만, 시범 단계 표시, 시작하기·교사 안내·앱 받기·이슈 링크', () => {
  const html = PUB.hand['index.html'];
  assert.match(html, /시범/);
  assert.match(html, /href="install\/"/);
  assert.match(html, /href="intro\/"/);
  assert.match(html, /href="guide\/"/);
  assert.match(html, /href="guide\/teacher\/"/);
  assert.match(html, /href="https:\/\/is\.gd\/chilpari"/);
  assert.match(html, /href="https:\/\/github\.com\/dudwls901\/chilpari\/issues"/);
  assert.match(html, /가명/);
  // 그림 속 이름은 core/pseudonym.js처럼 실제 성씨로 쓰이지 않는 글자로 시작한다
  for (const name of ['별하율', '숲지윤', '솔도현', '샘예린']) assert.ok(html.includes(name), name);
  assert.ok(!/무료|요금|원\/월|개 학교가|학교에서 사용 중/.test(html), '확인되지 않은 주장(가격·학교 수)이 없다');
});

test('담당 선생님 안내(인수인계): guide/successor/로 나가고 가이드 모음에서 가며, 저장소 상대 링크가 사이트 안을 가리킨다', () => {
  const files = buildPublicPages(PUB);
  const html = files['guide/successor/index.html'];
  assert.match(html, /<title>칠팔이 담당 선생님 안내 \(인수인계\) · 칠팔이<\/title>/);
  assert.ok(html.includes(`href="${TEMPLATE}"`), '템플릿 사본 만들기 링크');
  assert.ok(html.includes('href="../"') && html.includes('href="../teacher/"'), '설치 안내·선생님 안내로');
  assert.ok(html.includes('href="../../contact/"'), '문의·소식 페이지로(인스타그램 아이디는 그 페이지에만)');
  assert.ok(!html.includes('server/README.md"') && !html.includes('public-site/'), '저장소 상대 링크가 남지 않는다');
  assert.match(html, /<a href="\.\.\/\.\.\/guides\/" aria-current="true">가이드<\/a>/);
  assert.ok(files['guides/index.html'].includes('href="../guide/successor/"'), '가이드 모음 타일');
  // 인스타그램 아이디는 public-site/contact/config.js 한 곳에만 둔다
  const id = readContactConfig(PUB.contact.config).instagramId;
  if (id) assert.ok(!PUB.guides['successor-guide.md'].includes(id), '안내 원본에 아이디를 쓰지 않는다');
});

test('docs: 설치 안내와 선생님 안내가 저장소에 있고 # 제목이 있다', () => {
  for (const g of GUIDES) assert.match(readFileSync(new URL(`../docs/${g.md}`, import.meta.url), 'utf8'), /^# /m, g.md);
});

// 칠팔이 아이콘(2026-12-28, docs/design-teacher-shortcut.md): 공개 페이지 /icon/에 그대로 올라가고, 저장소 파일은 만드는 스크립트의 결과와 같다
test('아이콘: /icon/에 PNG 120(구글 OAuth 로고)·192·512와 ICO가 있고, public-site/icon/은 tools/make-app-icons.mjs의 결과와 같다', async () => {
  const { buildIcons } = await import('./make-app-icons.mjs');
  const files = buildPublicPages(PUB);
  const want = buildIcons();
  for (const [name, buf] of Object.entries(want)) {
    assert.ok(Buffer.isBuffer(files[`icon/${name}`]), name);
    assert.ok(files[`icon/${name}`].equals(buf), `${name}가 스크립트 결과와 다르다 (node tools/make-app-icons.mjs)`);
  }
  assert.equal(files['icon/chilpari-192.png'].readUInt32BE(16), 192);
  assert.equal(files['icon/chilpari-120.png'].readUInt32BE(16), 120, '구글 OAuth 동의 화면 로고는 120x120');
  assert.equal(files['icon/chilpari-120.png'].readUInt32BE(20), 120);
  assert.equal(files['icon/chilpari.ico'].readUInt16LE(4), 4, 'ICO 안 그림 4개(16·32·48·256)');
});

// ---------- 문의·소식 페이지 (2026-12-30 결정) ----------
const IG = 'sample_dev.page'; // 시험용 가짜 계정 ID (실제 계정 아님)
const cfg = (ig) => `// 설명\nexport const INSTAGRAM_ID = '${ig}';\n`;

test('문의·소식: 저장소의 설정 값은 모양이 맞고, 사이트에는 설정대로 페이지 하나만 만들어진다', () => {
  const live = readContactConfig(PUB.contact.config);
  assert.ok(live.instagramId === '' || /^[A-Za-z0-9._]{1,30}$/.test(live.instagramId), '인스타 ID 모양');
  const files = buildPublicPages(PUB);
  assert.equal(typeof files[CONTACT_OUT], 'string');
  assert.ok(!Object.keys(files).some((k) => k.startsWith('contact/') && k !== CONTACT_OUT), '설정 파일·틀은 올리지 않는다');
  if (!live.instagramId) assert.match(files[CONTACT_OUT], /준비 중/);
  else assert.doesNotMatch(files[CONTACT_OUT], /준비 중/);
});

test('문의·소식: 값마다 보이는 항목 (인스타 ID가 없으면 "준비 중"만, 폼은 없다)', () => {
  const rows = [
    // [경우, 인스타 ID, 인스타 보임, 안내 보임, 준비 중]
    ['없음', '', false, false, true],
    ['인스타', IG, true, true, false],
    ['@를 붙여 넣음', `@${IG}`, true, true, false],
  ];
  for (const [label, ig, showIg, showHow, empty] of rows) {
    const html = buildContactPage(PUB.contact.template, readContactConfig(cfg(ig)));
    assert.equal(html.includes('id="instagram"'), showIg, `${label}: 인스타`);
    assert.equal(html.includes(`href="https://www.instagram.com/${IG}/"`), showIg, `${label}: 인스타 링크`);
    assert.equal(html.includes(`@${IG}</strong>`), showIg, `${label}: 계정 ID를 글자로 보인다`);
    assert.ok(!/id="form"|forms\.gle|google\.com\/forms/.test(html), `${label}: 문의 폼은 없다(2026-12-30 사용자 결정)`);
    assert.equal(html.includes('id="how"'), showHow, `${label}: 이렇게 보내 주세요`);
    assert.equal(html.includes('준비 중'), empty, `${label}: 준비 중`);
    assert.ok(!/<!--|\{\{|<script/.test(html), `${label}: 표시·주석·스크립트가 남지 않는다`);
    // 바깥 링크(GitHub 말고)는 referrer를 보내지 않는다
    for (const m of html.matchAll(/<a [^>]*href="https:[^"]*"[^>]*>/g)) {
      if (m[0].includes('github.com/dudwls901/chilpari')) continue;
      assert.match(m[0], /rel="noopener noreferrer"/, `${label}: ${m[0]}`);
      assert.match(m[0], /referrerpolicy="no-referrer"/, `${label}: ${m[0]}`);
    }
    assert.match(html, /<meta name="referrer" content="no-referrer">/);
  }
});

test('문의·소식: 안내는 학생 이름을 쓰지 말라고 하고, 진단 리포트에 든 것만 말한다', () => {
  const html = buildContactPage(PUB.contact.template, readContactConfig(cfg(IG)));
  for (const want of ['무슨 일', '어느 화면', '언제', '칠판 기종', '학생 이름은 절대 쓰지 마세요', '진단 리포트 복사']) assert.ok(html.includes(want), want);
  // 진단 리포트(core/diag.js buildReport)에 실제로 든 항목만 말한다: 토큰·이름·호출 내용·서버 주소는 없다
  assert.match(html, /학생 이름, 호출 내용, 연결 코드·토큰, 학교 서버 주소는 들어 있지 않아/);
});

test('문의·소식 설정: 모양이 틀리면 빌드를 멈춘다 (표 기반)', () => {
  const bad = [
    ['줄 없음', '// 비어 있음\n'],
    ['인스타 ID에 공백', cfg('a b')],
    ['인스타 ID가 주소', cfg(['https://www', 'instagram', 'com/x/'].join('.'))],
    ['인스타 ID 31자', cfg('a'.repeat(31))],
    ['인스타 ID가 점으로 끝남', cfg('abc.')],
  ];
  for (const [label, text] of bad) assert.throws(() => readContactConfig(text), /contact\/config\.js/, label);
  const good = [
    [cfg(''), ''],
    [cfg('chilpari.dev_1'), 'chilpari.dev_1'],
  ];
  for (const [text, ig] of good) assert.equal(readContactConfig(text).instagramId, ig, text);
});

test('문의·소식: 소개·안내·업데이트 페이지에서 이어진다', () => {
  const files = buildPublicPages(PUB);
  assert.ok(files['index.html'].includes('href="contact/"'), '소개 페이지');
  assert.ok(files['guide/index.html'].includes('href="../contact/"'), '설치 안내');
  assert.ok(files['guide/teacher/index.html'].includes('href="../../contact/"'), '선생님 안내');
  assert.ok(files['update/index.html'].includes('href="../contact/"'), '서버 업데이트 페이지');
});

// ---------- 서비스 마스터 페이지 (2026-12-30 결정) ----------
test('마스터 페이지: 모든 사람용 페이지가 같은 위 메뉴(소개·설치·가이드·FAQ·문의·소식·업데이트)와 바닥 줄을 쓴다', () => {
  const files = buildPublicPages(PUB);
  assert.deepEqual(NAV.map((n) => n.label), ['소개', '설치', '가이드', 'FAQ', '문의·소식', '업데이트']);
  for (const p of PAGES) {
    const html = files[p];
    const nav = /<ul class="nav">([\s\S]*?)<\/ul>/.exec(html);
    assert.ok(nav, `${p}: 위 메뉴`);
    const labels = [...nav[1].matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => m[1]);
    assert.deepEqual(labels, [...NAV.map((n) => n.label), 'GitHub'], p);
    // 지금 페이지가 메뉴에 있으면 그 칸만 aria-current="page"
    const own = NAV.find((n) => n.to === p);
    assert.equal((nav[1].match(/aria-current="page"/g) || []).length, own ? 1 : 0, `${p}: aria-current`);
    assert.equal((html.match(/<footer class="foot">/g) || []).length, 1, `${p}: 바닥 줄`);
    assert.ok(html.includes(`href="${HUB_URL}"`), `${p}: 만든 사람 링크`);
    const foot = /<footer class="foot">([\s\S]*?)<\/footer>/.exec(html)[1];
    assert.ok(foot.includes(`href="${relUrl(p, 'privacy/index.html')}">개인정보처리방침</a>`), `${p}: 바닥 줄의 개인정보처리방침`);
    assert.ok(foot.includes(`href="${relUrl(p, 'terms/index.html')}">이용 약관</a>`), `${p}: 바닥 줄의 이용 약관`);
    assert.match(html, /만든 사람/, p);
  }
  // 하위 페이지는 속한 칸이 aria-current="true"
  assert.match(files['guide/teacher/index.html'], /<a href="\.\.\/\.\.\/guides\/" aria-current="true">가이드<\/a>/);
  assert.match(files['intro/index.html'], /<a href="\.\.\/guides\/" aria-current="true">가이드<\/a>/);
  // 손으로 쓴 틀은 모두 빌드에 들어간다
  for (const { src } of HAND_PAGES) assert.equal(typeof files[src], 'string', src);
});

test('마스터 페이지: 학교 서버·앱이 가리키는 경로는 그대로 있다 (/update/, /icon/, /contact/, /guide/, /guide/teacher/)', () => {
  const files = buildPublicPages(PUB);
  for (const p of ['update/index.html', 'update/app.js', 'update/key.js', 'icon/chilpari-192.png', 'icon/chilpari.ico', 'contact/index.html', 'guide/index.html', 'guide/teacher/index.html']) assert.ok(files[p] !== undefined, p);
  // server/ScreenUpdate.js가 만드는 안내 주소(guideUrls_)도 같은 경로다
  const screenUpdate = PUB.screenUpdateJs;
  for (const path of ["'guide/'", "'guide/teacher/'", "'update/'", "'contact/'", "'icon/chilpari-192.png'"]) assert.ok(screenUpdate.includes(`SCREEN_PAGE_URL + ${path}`), path);
  // 서버 업데이트 페이지(스크립트가 있는 도구)의 메뉴도 같은 순서이고, 링크가 사이트 안을 가리킨다
  const upd = files['update/index.html'];
  const nav = /<ul class="nav">([\s\S]*?)<\/ul>/.exec(upd)[1];
  assert.deepEqual([...nav.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => m[1]), NAV.map((n) => n.label));
  for (const m of nav.matchAll(/href="([^"]+)"/g)) {
    const resolved = new URL(m[1], 'https://x.invalid/update/').pathname.slice(1);
    assert.ok(files[resolved === '' ? 'index.html' : `${resolved}index.html`], `update/: ${m[1]}`);
  }
});

test('설치 페이지: 템플릿 사본 → 처음 설정 → 칠판 앱(is.gd/chilpari) → 칠판 연결 순서', () => {
  const html = buildPublicPages(PUB)['install/index.html'];
  const order = ['id="step-copy"', 'id="step-setup"', 'id="step-apk"', 'id="step-pair"'].map((id) => html.indexOf(id));
  assert.ok(order.every((i) => i > 0), '네 단계가 있다');
  assert.deepEqual([...order].sort((a, b) => a - b), order, '순서대로');
  assert.ok(html.includes(`href="${TEMPLATE}"`), '템플릿 사본 만들기 단추');
  assert.ok(html.includes('href="https://is.gd/chilpari"'), '칠판 앱 받기');
  assert.match(html, /처음 설정/);
  assert.match(html, /칠판 연결 요청/);
  assert.ok(html.includes('href="../guide/"') && html.includes('href="../guide/teacher/"'), '자세한 안내로');
});

test('소개서: 인쇄용 한 장, 무엇·안전·준비물·비용을 담고 공개 페이지 주소를 글자로 찍는다', () => {
  const files = buildPublicPages(PUB);
  const html = files['intro/index.html'];
  for (const id of ['p-what', 'p-safe', 'p-need', 'p-cost', 'p-stage']) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /무료/);
  assert.match(html, /학생 이름·명단·호출 내용은 학교 관리자 선생님의 구글 계정 안 구글 시트/);
  assert.match(html, /안드로이드 11 이상/);
  const siteUrl = readSiteUrl(PUB.screenUpdateJs);
  assert.ok(html.includes(`<span class="url">${siteUrl}</span>`), '인쇄물에 보일 공개 페이지 주소(SCREEN_PAGE_URL에서 읽음)');
  assert.ok(!html.includes(`href="${siteUrl}`), '주소는 글자로만(링크는 상대 주소)');
  assert.match(html, /class="print-hint no-print"/);
  // 인쇄 CSS: 메뉴·바닥 줄을 숨기고, 밝은 종이색, A4
  const print = [...files['site.css'].matchAll(/@media print \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join('\n');
  assert.match(print, /\.top[^{]*footer\.foot[^{]*\.no-print[^{]*\{ display: none !important; \}/);
  assert.match(print, /@page \{ size: A4;/);
  assert.match(print, /--ink: #111/);
});

test('FAQ: 질문마다 링크로 보낼 수 있는 id가 있고, 안내 문서와 같은 답을 한다', () => {
  const html = buildPublicPages(PUB)['faq/index.html'];
  const qs = [...html.matchAll(/<h3 id="(q-[a-z-]+)">/g)].map((m) => m[1]);
  assert.ok(qs.length >= 10, `질문 ${qs.length}개`);
  assert.equal(new Set(qs).size, qs.length, 'id가 겹치지 않는다');
  // 안내 문서(docs/install-guide.md·teacher-guide.md)에 있는 사실과 같은 말
  const facts = [
    ['무시하고 설치', 'install-guide.md'],
    ['미디어 음량', 'install-guide.md'],
    ['교사용 열쇠 새로 만들기', 'install-guide.md'],
    ['칠판 QR 찍기', 'teacher-guide.md'],
    ['20초 뒤 저절로 닫힙니다', 'teacher-guide.md'],
    ['1분에 30번', 'teacher-guide.md'],
    ['학생이 봤다는 뜻', 'teacher-guide.md'],
  ];
  for (const [text, md] of facts) {
    assert.ok(html.includes(text), `FAQ: ${text}`);
    assert.ok(PUB.guides[md].includes(text), `${md}: ${text}`);
  }
  assert.match(html, /학생 이름은 쓰지 마세요/);
  assert.ok(html.includes('href="https://github.com/dudwls901/chilpari/issues"'));
});

test('업데이트 페이지: 방법과 학교 서버에서 바뀐 것(release/server-changes.md의 지금 버전 절부터)', () => {
  const html = buildPublicPages(PUB)['changes/index.html'];
  assert.ok(html.includes(`id="server-${SERVER_VERSION.replaceAll('.', '-')}"`), `서버 ${SERVER_VERSION} 절`);
  assert.match(html, /칠팔이 → 서버 업데이트/);
  assert.match(html, /새 버전 설치/);
  assert.ok(html.includes('href="https://github.com/dudwls901/chilpari/releases"'));
});

test('서버 바뀐 것 변환: 표 기반', () => {
  const md = '# 제목\n\n- 머리말 줄은 빼고\n\n## 0.3.0\n\n- 새 `메뉴` <b>\n- 둘째\n\n## 0.2.0\n\n- 예전\n\n## 0.1.0\n\n## 0.0.9\n\n- 아주 예전\n';
  const html = serverChangesHtml(md, 2);
  assert.match(html, /<h3 id="server-0-3-0">서버 0\.3\.0<\/h3>/);
  assert.match(html, /<li>새 <code>메뉴<\/code> &lt;b&gt;<\/li>/);
  assert.match(html, /서버 0\.2\.0/);
  assert.ok(!html.includes('0.0.9') && !html.includes('머리말'), '최신 2개 절만, 절 밖 줄은 빼고');
  assert.ok(serverChangesHtml(md, 5).includes('0.0.9') && !serverChangesHtml(md, 5).includes('0.1.0'), '줄이 없는 절은 건너뛴다');
  assert.throws(() => serverChangesHtml('# 없음\n'), /server-changes/);
});

test('틀 채우기: 표시가 남으면 멈추고, 맨 앞 설명 주석은 올리지 않는다', () => {
  const tpl = '<body>\n<!--\n설명 {{SITE_URL}}\n-->\n{{SITE_HEADER}}\n<main id="main">{{X}}</main>\n{{SITE_FOOTER}}\n</body>';
  const html = fillPage(tpl, { out: 'faq/index.html', nav: 'faq', values: { X: '값' } });
  assert.ok(html.includes('<main id="main">값</main>') && !html.includes('설명'));
  assert.ok(html.includes('<a href="./" aria-current="page">FAQ</a>'));
  assert.throws(() => fillPage(tpl, { out: 'faq/index.html', nav: 'faq' }), /\{\{X\}\}/);
});

test('문의·소식: GitHub 이슈를 공개 기록으로 잇고, 자주 묻는 질문으로 모은다고 알린다 (설정과 관계없이)', () => {
  for (const config of [cfg(''), cfg(IG)]) {
    const html = buildContactPage(PUB.contact.template, readContactConfig(config));
    assert.ok(html.includes('id="archive"') && html.includes('href="https://github.com/dudwls901/chilpari/issues"'), '공개 기록');
    assert.ok(html.includes('id="answers"') && html.includes('href="../faq/"'), '자주 묻는 질문');
    assert.match(html, /이슈는 누구나 보는 공개 글입니다/);
  }
});

test('만든 사람 허브 주소: tools/build-public-pages.mjs의 HUB_URL 한 줄에만 있다 (저장소 전체)', () => {
  assert.match(HUB_URL, /^https:\/\/[a-z0-9.-]+\/$/);
  const files = execFileSync('git', ['ls-files'], { cwd: ROOT_DIR, encoding: 'utf8' }).split('\n').filter((f) => f && !/\.(png|jpg|jpeg|ico|webp|jar|apk|keystore|woff2?)$/i.test(f));
  // 허브 주소 바로 뒤에 경로가 이어지는 것(예: 공개 페이지 주소 SCREEN_PAGE_URL)은 다른 주소다
  const re = new RegExp(HUB_URL.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '(?![A-Za-z0-9_-])');
  const hits = [];
  for (const f of files) {
    let text;
    try { text = readFileSync(new URL(f, ROOT_URL), 'utf8'); } catch { continue; }
    text.split('\n').forEach((line, i) => { if (re.test(line)) hits.push(`${f}:${i + 1}`); });
  }
  assert.equal(hits.length, 1, hits.join(', '));
  assert.match(hits[0], /^tools\/build-public-pages\.mjs:\d+$/);
});

// ---------- 개인정보처리방침·이용 약관 (2026-12-30, 구글 OAuth 앱 확인, docs/oauth-verification.md) ----------
test('개인정보처리방침: 업데이트 페이지가 요청하는 범위를 빠짐없이 그대로 적고, 토큰 처리·거두기·문의·영어 요약이 있다', async () => {
  const { UPDATE_SCOPES } = await import('../core/update-page.js');
  const files = buildPublicPages(PUB);
  const html = files['privacy/index.html'];
  // 범위: 코드가 요청하는 것과 페이지에 적은 것이 같다(하나 더 늘거나 빠지면 둘 다 고친다)
  const listed = [...new Set([...html.matchAll(/https:\/\/www\.googleapis\.com\/auth\/[a-z._]+/g)].map((m) => m[0]))].sort();
  assert.deepEqual(listed, [...UPDATE_SCOPES].sort());
  for (const short of UPDATE_SCOPES.map((s) => s.split('/').pop())) assert.ok(html.includes(`<code>${short}</code>`), `영어 요약의 ${short}`);
  for (const word of ['메모리', '돌려줍니다', 'revoke', 'script.googleapis.com', '분석 도구', 'Limited Use', 'myaccount.google.com/permissions', '시행일']) assert.ok(html.includes(word), word);
  assert.ok(html.includes('href="../contact/"'), '문의 페이지로');
  assert.match(html, /<section lang="en" aria-labelledby="en-title">/, '영어 요약');
  assert.ok(html.includes('href="../update/"'), '업데이트 페이지로');
  // 업데이트 페이지의 CSP가 연결을 허용하는 곳만 적는다(구글 외 연결이 늘면 이 시험과 방침을 함께 고친다)
  const csp = /connect-src ([^;]+);/.exec(PUB.update['index.html'])[1].split(' ');
  assert.deepEqual(csp, ["'self'", 'https://script.googleapis.com', 'https://oauth2.googleapis.com', 'https://accounts.google.com/gsi/']);
});

test('이용 약관: 짧고, 개인정보처리방침·문의로 잇고, 영어 요약이 있다', () => {
  const files = buildPublicPages(PUB);
  const html = files['terms/index.html'];
  assert.ok(html.includes('href="../privacy/"'));
  assert.ok(html.includes('href="../contact/"'));
  assert.match(html, /<section lang="en" aria-labelledby="en-title">/);
  assert.ok(html.length < 12000, '짧게 둔다');
});

test('서버 업데이트 페이지: 개인정보처리방침·이용 약관으로 잇는다', () => {
  const files = buildPublicPages(PUB);
  assert.ok(files['update/index.html'].includes('href="../privacy/"'));
  assert.ok(files['update/index.html'].includes('href="../terms/"'));
});
