import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findViolations } from './check-repo-hygiene.mjs';

test('정상 파일은 통과한다', () => {
  assert.deepEqual(findViolations(['README.md', 'server/Code.gs', 'samples/명렬표_가명.xlsx', '.env.example', '.clasp.json.example']), []);
});

test('samples 밖의 엑셀/CSV/한글 파일은 막는다', () => {
  const v = findViolations(['명렬표.xlsx', 'data/students.csv', 'docs/공문.hwp']);
  assert.equal(v.length, 3);
});

test('samples 안의 가명 샘플은 허용한다', () => {
  assert.deepEqual(findViolations(['samples/05_기본_CP949.csv']), []);
});

test('비밀 파일은 어디에 있어도 막는다', () => {
  const v = findViolations(['.clasprc.json', 'server/.clasp.json', 'android/local.properties', 'app/release.jks', '.env', '.env.local']);
  assert.equal(v.length, 6);
});

test('samples 안이라도 비밀 파일은 막는다', () => {
  assert.equal(findViolations(['samples/.env', 'samples/key.pem']).length, 2);
});

test('reference·private 폴더는 막는다', () => {
  assert.equal(findViolations(['reference/Code.gs', 'private/plan.md']).length, 2);
});

test('APK, AAB, keystore, local.properties는 android 폴더 안에서도 막는다', () => {
  const v = findViolations([
    'android/app/build/outputs/apk/debug/app-debug.apk',
    'release.aab',
    'android/app/release.keystore',
    'android/local.properties',
  ]);
  assert.equal(v.length, 4);
});

test('Gradle 래퍼 JAR은 막지 않는다', () => {
  assert.deepEqual(findViolations(['android/gradle/wrapper/gradle-wrapper.jar', 'android/gradlew']), []);
});

// ---- 웹앱 배포 주소: server/Directory.js의 DIRECTORY_URL 한 줄만 허용 (spec-board-pairing 8-2a) ----
// 시험의 주소는 조각으로 만든 가짜 값이다(이 파일 자신이 걸리지 않게).
const fakeExec = 'https://script.google.com/macros/s/' + 'Q'.repeat(50) + '/exec';
const allowedLine = `const DIRECTORY_URL = '${fakeExec}'; // gitleaks:allow (공개 값)`;

test('웹앱 주소: Directory.js의 DIRECTORY_URL 한 줄만 통과한다', async () => {
  const { findContentViolations } = await import('./check-repo-hygiene.mjs');
  const rows = [
    ['server/Directory.js', `// 설명\n${allowedLine}\nfunction f() {}\n`, 0],
    ['server/Directory.js', `const DIRECTORY_URL = '${fakeExec}';\n`, 0],
    ['server/Directory.js', "const DIRECTORY_URL = ''; // gitleaks:allow\n", 0],
    ['server/Directory.js', `${allowedLine}\nconst OTHER = '${fakeExec}';\n`, 1], // 같은 파일의 다른 줄
    ['server/Directory.js', `${allowedLine}\n${allowedLine}\n`, 1], // 두 번째 줄은 안 된다
    ['server/Code.js', `${allowedLine}\n`, 1], // 다른 파일
    ['docs/spec.md', `주소: ${fakeExec}\n`, 1],
    ['docs/spec.md', `주소: ${fakeExec.replace('/exec', '/dev')}\n`, 1],
    ['docs/spec.md', 'https://script.google.com/a/macros/example.org/s/' + 'Q'.repeat(50) + '/exec\n', 1],
    ['docs/spec.md', '자리표시 https://script.google.com/macros/s/<배포ID>/exec 는 괜찮다\n', 0],
  ];
  for (const [path, text, want] of rows) assert.equal(findContentViolations([{ path, text }]).length, want, `${path}: ${text.slice(0, 60)}`);
});

test('화면 코드 공개 페이지 주소: ScreenUpdate.js의 SCREEN_PAGE_URL 한 줄만 통과한다 (호스트는 그 줄에서 읽는다)', async () => {
  const { findContentViolations, screenPageHost } = await import('./check-repo-hygiene.mjs');
  const host = 'example-owner.github.io'; // 시험용 가짜 호스트
  const line = `const SCREEN_PAGE_URL = 'https://${host}/chilpari/';`;
  const screen = { path: 'server/ScreenUpdate.js', text: `// 설명\n${line}\nconst SCREEN_PUBLIC_KEY = '';\n` };
  assert.equal(screenPageHost(screen.text), host);
  const rows = [
    [[screen], 0],
    [[screen, { path: 'docs/a.md', text: `주소는 https://${host}/chilpari/api1/ 이다\n` }], 1],
    [[screen, { path: 'android/app/build.gradle.kts', text: `val h = "${host.toUpperCase()}"\n` }], 1],
    [[{ path: 'server/ScreenUpdate.js', text: `${line}\nconst X = '${host}';\n` }], 1], // 같은 파일의 다른 줄
    [[screen, { path: 'docs/a.md', text: '`<계정>.github.io`는 괜찮다\n' }], 0],
    [[{ path: 'server/ScreenUpdate.js', text: 'const SCREEN_PAGE_URL = PAGE;\n' }], 1], // 한 줄을 찾지 못함
    [[{ path: 'docs/a.md', text: `https://${host}/\n` }], 0], // ScreenUpdate.js가 없는 목록(다른 시험)
    // 만든 사람 허브 주소(2026-12-30): tools/build-public-pages.mjs의 HUB_URL 한 줄만
    [[screen, { path: 'tools/build-public-pages.mjs', text: `// 설명\nexport const HUB_URL = 'https://${host}/';\n` }], 0],
    [[screen, { path: 'tools/build-public-pages.mjs', text: `export const HUB_URL = 'https://${host}/';\nconst X = 'https://${host}/';\n` }], 1], // 같은 파일의 다른 줄
    [[screen, { path: 'tools/build-public-pages.mjs', text: `export const HUB_URL = 'https://${host}/chilpari/';\n` }], 1], // 허브는 맨 위 주소만
    [[screen, { path: 'tools/other.mjs', text: `export const HUB_URL = 'https://${host}/';\n` }], 1], // 다른 파일
  ];
  for (const [files, want] of rows) assert.equal(findContentViolations(files).length, want, JSON.stringify(files).slice(0, 160));
});

// ---- 구글 시트 주소: server/README.md의 템플릿 사본 만들기 한 줄만 허용 (2026-12-24 결정) ----
test('시트 주소: README의 템플릿 사본 만들기 한 줄(/copy)만 통과하고, 그 밖의 시트 주소는 막는다', async () => {
  const { findContentViolations } = await import('./check-repo-hygiene.mjs');
  const fakeSheet = 'https://docs.google.com/spreadsheets/d/' + 'T'.repeat(44); // 조각으로 만든 가짜 값
  const line = `- 템플릿 사본 만들기: ${fakeSheet}/copy <!-- gitleaks:allow (공개 템플릿) -->`;
  const rows = [
    ['server/README.md', `# 설치\n${line}\n다음 줄\n`, 0],
    ['server/README.md', `${line}\n${line}\n`, 1], // 두 번째 줄은 안 된다
    ['server/README.md', `${line}\n편집 주소 ${fakeSheet}/edit\n`, 1], // 같은 파일의 다른 줄
    ['server/README.md', line.replace('/copy', '/edit') + '\n', 1], // 사본 만들기 링크가 아니다
    ['server/README.md', line.replace(' <!-- gitleaks:allow (공개 템플릿) -->', '') + '\n', 1], // gitleaks 허용 표시가 없다
    ['docs/admin-flow.md', `${line}\n`, 1], // 다른 파일
    ['docs/spec.md', `학교 시트 ${fakeSheet}/edit#gid=0\n`, 1],
    ['docs/spec.md', '자리표시 https://docs.google.com/spreadsheets/d/<시트ID>/edit 는 괜찮다\n', 0],
  ];
  for (const [path, text, want] of rows) assert.equal(findContentViolations([{ path, text }]).length, want, `${path}: ${text.slice(0, 60)}`);
});

// ---- 업데이트 페이지 OAuth 클라이언트 ID: public-site/update/config.js의 한 줄만 허용 (2026-12-27 결정) ----
test('OAuth 클라이언트 ID: config.js의 OAUTH_CLIENT_ID 한 줄만 통과하고, 보안 비밀은 어디서든 막는다', async () => {
  const { findContentViolations } = await import('./check-repo-hygiene.mjs');
  const id = ['123456789012-' + 'a'.repeat(32), 'apps', 'googleusercontent', 'com'].join('.'); // 조각으로 만든 가짜 값
  const line = `export const OAUTH_CLIENT_ID = '${id}';`;
  const rows = [
    [{ path: 'public-site/update/config.js', text: `// 설명\n${line}\n` }, 0],
    [{ path: 'public-site/update/config.js', text: `${line} // gitleaks:allow (공개 값)\n` }, 0],
    [{ path: 'public-site/update/config.js', text: "export const OAUTH_CLIENT_ID = '';\n" }, 0],
    [{ path: 'public-site/update/config.js', text: `${line}\nconst B = '${id}';\n` }, 1], // 같은 파일의 다른 줄
    [{ path: 'docs/update-oauth-setup.md', text: `ID: ${id}\n` }, 1],
    [{ path: 'docs/update-oauth-setup.md', text: '`<숫자>-<글자>.apps.googleusercontent.com` 모양\n' }, 0],
    [{ path: 'public-site/update/config.js', text: `${line}\nconst S = '${'GOCSPX'}-${'x'.repeat(28)}';\n` }, 1],
  ];
  for (const [file, want] of rows) assert.equal(findContentViolations([file]).length, want, file.text.slice(0, 80));
});

// ---- 문의·소식 연락처: 폼 주소는 public-site/contact/config.js의 FORM_URL 한 줄만, 인스타 주소는 어디에도 (2026-12-30 결정) ----
test('문의·소식: 폼 주소는 config.js의 FORM_URL 한 줄만 통과하고, 인스타그램 계정 주소는 어디서든 막는다', async () => {
  const { findContentViolations } = await import('./check-repo-hygiene.mjs');
  const form = ['https://forms', 'gle/AbCdEf12345'].join('.'); // 조각으로 만든 가짜 값
  const gform = ['https://docs', 'google', 'com/forms/d/e/1FAIpQLSc_sample/viewform'].join('.');
  const ig = ['https://www', 'instagram', 'com/sample_dev/'].join('.');
  const rows = [
    [{ path: 'public-site/contact/config.js', text: `// 설명\nexport const INSTAGRAM_ID = 'sample_dev';\nexport const FORM_URL = '${form}';\n` }, 0],
    [{ path: 'public-site/contact/config.js', text: `export const FORM_URL = '${gform}';\n` }, 0],
    [{ path: 'public-site/contact/config.js', text: "export const INSTAGRAM_ID = '';\nexport const FORM_URL = '';\n" }, 0],
    [{ path: 'public-site/contact/config.js', text: `export const FORM_URL = '${form}';\nconst B = '${form}';\n` }, 1], // 같은 파일의 다른 줄
    [{ path: 'docs/decisions.md', text: `폼: ${form}\n` }, 1],
    [{ path: 'server/TeacherPage.html', text: `<a href="${gform}">\n` }, 1],
    [{ path: 'public-site/contact/config.js', text: `export const INSTAGRAM_ID = '${ig}';\n` }, 1], // ID 자리에 주소
    [{ path: 'public-site/index.html', text: `<a href="${ig}">\n` }, 1],
    [{ path: 'tools/build-public-pages.mjs', text: "const u = `https://www.instagram.com/${id}/`;\n" }, 0], // 빌드가 만드는 틀
  ];
  for (const [file, want] of rows) assert.equal(findContentViolations([file]).length, want, `${file.path}: ${file.text.slice(0, 80)}`);
});
