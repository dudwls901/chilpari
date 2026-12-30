// 공개 페이지의 사람용 페이지(소개·설치 안내·선생님 안내, tools/build-public-pages.mjs)를 시험한다.
// 화면 코드 묶음(api<N>/)은 그대로여야 하고, 페이지는 정적 파일만(스크립트·외부 자원 없음)이어야 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildFullSite, buildSite, mergeSite, readRepo } from './build-screen-site.mjs';
import { CONTACT_OUT, GUIDES, buildContactPage, buildPublicPages, makeImageRewriter, makeLinkRewriter, readContactConfig, readPublicSources, readTemplateUrl, relUrl } from './build-public-pages.mjs';
import { API_VERSION } from '../core/version.js';

const REPO = readRepo();
const PUB = readPublicSources();
const TEMPLATE = readTemplateUrl(PUB.serverReadme);
const PAGES = ['index.html', 'guide/index.html', 'guide/teacher/index.html', 'contact/index.html'];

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
  assert.equal(full['index.html'], PUB.landing, '/는 소개 페이지');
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
    // 바깥 링크는 GitHub 저장소, is.gd 짧은 주소, 템플릿 사본 만들기, 문의·소식 설정의 인스타그램·폼뿐
    const live = readContactConfig(PUB.contact.config);
    for (const m of html.matchAll(/href="(https?:[^"]+)"/g)) {
      const u = m[1];
      const contact = (live.instagramId && u === `https://www.instagram.com/${live.instagramId}/`) || (live.formUrl && u === live.formUrl);
      assert.ok(u.startsWith('https://github.com/dudwls901/chilpari') || u === 'https://is.gd/chilpari' || u === TEMPLATE || contact, `${p}: 바깥 링크 ${u}`);
    }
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
      const resolved = new URL(u, `https://x.invalid/${dir}`).pathname.slice(1);
      assert.ok(exists(resolved), `${p}: ${u} → ${resolved}가 사이트에 없다`);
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
  for (const src of [PUB.landing, PUB.css, ...Object.values(PUB.guides)]) {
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
  const html = PUB.landing;
  assert.match(html, /시범/);
  assert.match(html, /href="guide\/"/);
  assert.match(html, /href="guide\/teacher\/"/);
  assert.match(html, /href="https:\/\/is\.gd\/chilpari"/);
  assert.match(html, /href="https:\/\/github\.com\/dudwls901\/chilpari\/issues"/);
  assert.match(html, /가명/);
  // 그림 속 이름은 core/pseudonym.js처럼 실제 성씨로 쓰이지 않는 글자로 시작한다
  for (const name of ['별하율', '숲지윤', '솔도현', '샘예린']) assert.ok(html.includes(name), name);
  assert.ok(!/무료|요금|원\/월|개 학교가|학교에서 사용 중/.test(html), '확인되지 않은 주장(가격·학교 수)이 없다');
});

test('docs: 설치 안내와 선생님 안내가 저장소에 있고 # 제목이 있다', () => {
  for (const g of GUIDES) assert.match(readFileSync(new URL(`../docs/${g.md}`, import.meta.url), 'utf8'), /^# /m, g.md);
});

// 칠팔이 아이콘(2026-12-28, docs/design-teacher-shortcut.md): 공개 페이지 /icon/에 그대로 올라가고, 저장소 파일은 만드는 스크립트의 결과와 같다
test('아이콘: /icon/에 PNG 192·512와 ICO가 있고, public-site/icon/은 tools/make-app-icons.mjs의 결과와 같다', async () => {
  const { buildIcons } = await import('./make-app-icons.mjs');
  const files = buildPublicPages(PUB);
  const want = buildIcons();
  for (const [name, buf] of Object.entries(want)) {
    assert.ok(Buffer.isBuffer(files[`icon/${name}`]), name);
    assert.ok(files[`icon/${name}`].equals(buf), `${name}가 스크립트 결과와 다르다 (node tools/make-app-icons.mjs)`);
  }
  assert.equal(files['icon/chilpari-192.png'].readUInt32BE(16), 192);
  assert.equal(files['icon/chilpari.ico'].readUInt16LE(4), 4, 'ICO 안 그림 4개(16·32·48·256)');
});

// ---------- 문의·소식 페이지 (2026-12-30 결정) ----------
const IG = 'sample_dev.page'; // 시험용 가짜 계정 ID (실제 계정 아님)
const FORM = 'https://forms' + '.gle/AbCdEf12345'; // 시험용 가짜 폼 주소(조립해서 위생 검사의 '폼 주소는 설정 한 줄에만'에 걸리지 않게)
const GFORM = 'https://docs.google.com/' + 'forms/d/e/1FAIpQLSc_sample-Form_Id_123/viewform'; // 시험용 가짜(조립)
const cfg = (ig, form) => `// 설명\nexport const INSTAGRAM_ID = '${ig}';\nexport const FORM_URL = '${form}';\n`;

test('문의·소식: 저장소의 설정 값은 모양이 맞고, 사이트에는 설정대로 페이지 하나만 만들어진다', () => {
  const live = readContactConfig(PUB.contact.config);
  assert.ok(live.instagramId === '' || /^[A-Za-z0-9._]{1,30}$/.test(live.instagramId), '인스타 ID 모양');
  const files = buildPublicPages(PUB);
  assert.equal(typeof files[CONTACT_OUT], 'string');
  assert.ok(!Object.keys(files).some((k) => k.startsWith('contact/') && k !== CONTACT_OUT), '설정 파일·틀은 올리지 않는다');
  if (!live.instagramId && !live.formUrl) assert.match(files[CONTACT_OUT], /준비 중/);
  else assert.doesNotMatch(files[CONTACT_OUT], /준비 중/);
});

test('문의·소식: 값마다 보이는 항목 (빈 항목은 빠지고, 둘 다 없으면 "준비 중"만)', () => {
  const rows = [
    // [경우, 인스타 ID, 폼 주소, 인스타 보임, 폼 보임, 안내 보임, 준비 중]
    ['둘 다 없음', '', '', false, false, false, true],
    ['인스타만', IG, '', true, false, true, false],
    ['폼만', '', FORM, false, true, true, false],
    ['둘 다', IG, FORM, true, true, true, false],
    ['@를 붙여 넣음', `@${IG}`, '', true, false, true, false],
  ];
  for (const [label, ig, form, showIg, showForm, showHow, empty] of rows) {
    const html = buildContactPage(PUB.contact.template, readContactConfig(cfg(ig, form)));
    assert.equal(html.includes('id="instagram"'), showIg, `${label}: 인스타`);
    assert.equal(html.includes(`href="https://www.instagram.com/${IG}/"`), showIg, `${label}: 인스타 링크`);
    assert.equal(html.includes(`@${IG}</strong>`), showIg, `${label}: 계정 ID를 글자로 보인다`);
    assert.equal(html.includes('id="form"'), showForm, `${label}: 폼`);
    assert.equal(html.includes(`href="${FORM}"`), showForm, `${label}: 폼 링크`);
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
  const html = buildContactPage(PUB.contact.template, readContactConfig(cfg(IG, '')));
  for (const want of ['무슨 일', '어느 화면', '언제', '칠판 기종', '학생 이름은 절대 쓰지 마세요', '진단 리포트 복사']) assert.ok(html.includes(want), want);
  // 진단 리포트(core/diag.js buildReport)에 실제로 든 항목만 말한다: 토큰·이름·호출 내용·서버 주소는 없다
  assert.match(html, /학생 이름, 호출 내용, 연결 코드·토큰, 학교 서버 주소는 들어 있지 않아/);
});

test('문의·소식 설정: 모양이 틀리면 빌드를 멈춘다 (표 기반)', () => {
  const bad = [
    ['줄 없음', '// 비어 있음\n'],
    ['인스타 ID에 공백', cfg('a b', '')],
    ['인스타 ID가 주소', cfg(['https://www', 'instagram', 'com/x/'].join('.'), '')],
    ['인스타 ID 31자', cfg('a'.repeat(31), '')],
    ['인스타 ID가 점으로 끝남', cfg('abc.', '')],
    ['폼이 http', cfg('', FORM.replace('https:', 'http:'))],
    ['폼이 다른 사이트', cfg('', 'https://example.org/form')],
    ['폼이 시트 주소', cfg('', 'https://docs.google.com/spreadsheets/d/SHORT/edit')],
    ['폼 주소에 따옴표', cfg('', 'https://forms.gle/Ab"x')],
  ];
  for (const [label, text] of bad) assert.throws(() => readContactConfig(text), /contact\/config\.js/, label);
  const good = [
    [cfg('', GFORM), ''],
    [cfg('', GFORM + '?usp=sf_link'), ''],
    [cfg('chilpari.dev_1', ''), 'chilpari.dev_1'],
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
