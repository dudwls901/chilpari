// 릴리스 서명 구성(#70)을 글자로 지키는 시험: 비밀이 저장소·로그에 새지 않고, 서명은 정해진 길로만 쓰인다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { findViolations, findContentViolations } from './check-repo-hygiene.mjs';
import { checkManifestDump, checkXmlDump } from './check-release-apk.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// 주석 줄은 빼고 본다(주석에 "pull_request", "set -x" 같은 설명 글자가 들어 있다).
const noComments = (t) => t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
const release = noComments(read('.github/workflows/release.yml'));
const script = noComments(read('tools/android-release.sh'));
const gradle = read('android/app/build.gradle.kts');
const toml = read('android/gradle/libs.versions.toml');
const workflows = readdirSync(new URL('../.github/workflows/', import.meta.url)).filter((f) => f.endsWith('.yml'));

// run: 블록만 모은다(env: 로 넘기는 secrets 참조와 구분하려고).
function runBlocks(yml) {
  const lines = yml.split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(?:- )?run:\s*(.*)$/);
    if (!m) continue;
    const indent = m[1].length;
    if (m[2] && m[2] !== '|') { out.push(m[2]); continue; }
    for (let j = i + 1; j < lines.length; j++) {
      if (lines[j].trim() !== '' && lines[j].search(/\S/) <= indent) break;
      out.push(lines[j]);
    }
  }
  return out.join('\n');
}

test('릴리스 워크플로우는 수동 실행과 v* 태그에서만 돌고 PR 이벤트를 받지 않는다', () => {
  const on = release.split(/^permissions:/m)[0];
  assert.match(on, /workflow_dispatch:/);
  assert.match(on, /tags: \['v\*'\]/);
  assert.doesNotMatch(release, /pull_request/);
  assert.doesNotMatch(release, /workflow_run|schedule:/);
  assert.match(release, /^\s+environment: release$/m);
});

test('GitHub Secrets는 release 워크플로우와 화면 코드 배포(screen-pages)의 env 에서만 쓰고, 다른 워크플로우는 GITHUB_TOKEN 밖을 쓰지 않는다', () => {
  for (const f of workflows) {
    const text = read(`.github/workflows/${f}`);
    const refs = [...text.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
    if (f === 'release.yml') {
      assert.deepEqual([...new Set(refs)].sort(), [
        'CHILPARI_KEYSTORE_BASE64', 'CHILPARI_KEYSTORE_PASSWORD', 'CHILPARI_KEY_ALIAS', 'CHILPARI_KEY_PASSWORD',
      ]);
    } else if (f === 'screen-pages.yml') {
      assert.deepEqual([...new Set(refs)], ['SCREEN_SIGNING_KEY']);
    } else {
      for (const r of refs) assert.equal(r, 'GITHUB_TOKEN', `${f} 가 ${r} 를 쓴다`);
    }
  }
});

test('릴리스 워크플로우는 run 블록에서 비밀을 직접 쓰거나 출력하지 않는다', () => {
  const runs = runBlocks(release);
  assert.doesNotMatch(runs, /secrets\./);
  assert.doesNotMatch(runs, /CHILPARI_(KEYSTORE|KEY)_/);
  assert.doesNotMatch(release, /set -x|xtrace|ACTIONS_STEP_DEBUG/);
  // 비밀은 서명 단계 한 곳의 env 로만 들어간다.
  const stepsWithSecrets = release.split(/\n\s+- /).filter((s) => /secrets\./.test(s));
  assert.equal(stepsWithSecrets.length, 1);
  assert.match(stepsWithSecrets[0], /run: tools\/android-release\.sh/);
});

test('서명 스크립트는 비밀을 출력하지 않고 임시 keystore를 지운다', () => {
  assert.doesNotMatch(script, /set -[a-z]*x/);
  assert.doesNotMatch(script, /xtrace/);
  const printing = script.split('\n').filter((l) => /^\s*(echo|printf)\b/.test(l) && !/>\s*"\$work\/release\.p12"/.test(l));
  for (const l of printing) {
    assert.doesNotMatch(l, /\$\{?CHILPARI_(KEYSTORE_BASE64|KEYSTORE_PASSWORD|KEY_PASSWORD)\}?/, `비밀 출력: ${l}`);
    assert.doesNotMatch(l, /ORG_GRADLE_PROJECT/, `비밀 출력: ${l}`);
  }
  assert.match(script, /trap cleanup EXIT/);
  assert.match(script, /rm -rf "\$work"/);
  assert.match(script, /mktemp -d/);
  assert.match(script, /umask 077/);
  // 비밀이 비면 서명 없는 APK로 넘어가지 않고 실패한다.
  assert.match(script, /필요한 환경변수가 비어 있다/);
});

test('Gradle 서명 설정은 값이 모두 있을 때만 켜지고 일부만 있으면 실패한다', () => {
  assert.match(gradle, /providers\.gradleProperty\("chilpariKeystoreFile"\)|"chilpariKeystoreFile"/);
  assert.match(gradle, /if \(releaseSigning\) \{\s*signingConfigs \{/);
  assert.match(gradle, /if \(releaseSigning\) signingConfig = /);
  assert.match(gradle, /signingPresent != 0 && signingPresent != signingKeys\.size/);
  // 비밀 값이 글자로 박혀 있지 않다.
  assert.deepEqual(findContentViolations([{ path: 'android/app/build.gradle.kts', text: gradle }]), []);
  assert.doesNotMatch(gradle, /(storePassword|keyPassword)\s*=\s*"/);
});

test('versionCode와 versionName은 libs.versions.toml 한 곳에서만 정한다', () => {
  assert.match(toml, /^versionCode = "\d+"$/m);
  assert.match(toml, /^versionName = "\d+\.\d+\.\d+"$/m);
  assert.match(gradle, /versionCode = libs\.versions\.versionCode\.get\(\)\.toInt\(\)/);
  assert.match(gradle, /versionName = libs\.versions\.versionName\.get\(\)/);
  assert.doesNotMatch(gradle, /versionCode = \d/);
  assert.doesNotMatch(gradle, /versionName = "/);
});

test('CI 는 비밀 없이 일회용 키 시험만 돌린다', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /tools\/android-release-selftest\.sh/);
  assert.doesNotMatch(ci, /CHILPARI_/);
  assert.doesNotMatch(ci, /environment:/);
});

test('저장소에는 keystore·APK·비밀 파일이 추적되지 않는다', () => {
  const paths = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  assert.deepEqual(findViolations(paths), []);
  for (const p of paths) assert.doesNotMatch(p, /\.(jks|keystore|p12|pfx|p8|apk|aab)$/i, p);
});

test('위생 검사는 keystore 확장자와 키·비밀번호 글자를 막는다', () => {
  assert.equal(findViolations(['a/release.p12', 'b/x.pfx', 'c.p8']).length, 3);
  const pem = '-----BEGIN ' + 'RSA PRIVATE KEY-----\nabc';
  assert.equal(findContentViolations([{ path: 'x.txt', text: pem }]).length, 1);
  const pw = 'storePass' + 'word = "' + 'hunter2' + 'hunter2"';
  assert.equal(findContentViolations([{ path: 'x.kts', text: pw }]).length, 1);
  assert.equal(findContentViolations([{ path: 'x.sh', text: 'CHILPARI_KEY_' + 'PASSWORD=' + 'abcdefgh' + '1234' }]).length, 1);
  assert.equal(findContentViolations([{ path: 'x.txt', text: 'A'.repeat(220) }]).length, 1);
  // 자리표시자·환경변수 참조는 통과한다.
  const ok = [
    'storePassword = signingValues.getValue("a")',
    'CHILPARI_KEY_PASSWORD: ${{ secrets.CHILPARI_KEY_PASSWORD }}',
    'CHILPARI_KEY_PASSWORD="$key_pw"',
    'CHILPARI_KEYSTORE_PASSWORD=<비밀번호>',
  ].join('\n');
  assert.deepEqual(findContentViolations([{ path: 'x.md', text: ok }]), []);
});

// 점검기 시험: 정상 매니페스트와 위반 매니페스트
const GOOD = [
  'N: android=http://schemas.android.com/apk/res/android (line=2)',
  '  E: manifest (line=2)',
  '    A: http://schemas.android.com/apk/res/android:versionCode(0x0101021b)=2',
  '    A: http://schemas.android.com/apk/res/android:versionName(0x0101021c)="0.2.0" (Raw: "0.2.0")',
  '      E: application (line=33)',
  '        A: http://schemas.android.com/apk/res/android:allowBackup(0x01010280)=false',
  '        E: service (line=60)',
  '          A: http://schemas.android.com/apk/res/android:name(0x01010003)="kr.chilpari.board.BoardService" (Raw: "kr.chilpari.board.BoardService")',
  '          A: http://schemas.android.com/apk/res/android:exported(0x01010010)=false',
].join('\n');

test('점검기: 정상 매니페스트는 통과한다', () => {
  assert.deepEqual(checkManifestDump(GOOD, { minVersionCode: 1, expectedVersionName: '0.2.0' }), []);
});

test('점검기: 위반 매니페스트를 거부한다(표 기반)', () => {
  const cases = [
    ['allowBackup=true', GOOD.replace('allowBackup(0x01010280)=false', 'allowBackup(0x01010280)=true'), /allowBackup/],
    ['allowBackup 없음', GOOD.replace(/.*allowBackup.*\n/, ''), /allowBackup/],
    ['평문 허용', GOOD + '\n        A: http://schemas.android.com/apk/res/android:usesCleartextTraffic(0x010104ec)=true', /평문/],
    ['debuggable', GOOD + '\n        A: http://schemas.android.com/apk/res/android:debuggable(0x0101000f)=true', /debuggable/],
    ['debug 수신기', GOOD + '\n          A: ...:name(0x01010003)="kr.chilpari.board.debug.DebugConnectionReceiver"', /debug 입구/],
    ['사용 통계 권한', GOOD + '\n      A: ...:name(0x01010003)="android.permission.PACKAGE_USAGE_STATS"', /PACKAGE_USAGE_STATS/],
    ['서비스 exported', GOOD.replace('exported(0x01010010)=false', 'exported(0x01010010)=true'), /BoardService/],
    ['versionCode 안 오름', GOOD, /versionCode/, { minVersionCode: 2 }],
    ['versionName 불일치', GOOD, /versionName/, { expectedVersionName: '0.3.0' }],
  ];
  for (const [name, dump, re, opts] of cases) {
    const problems = checkManifestDump(dump, opts ?? {});
    assert.ok(problems.some((p) => re.test(p)), `${name}: ${problems.join('|')}`);
  }
});

test('점검기: 오버레이 권한은 릴리스에서 허용한다(웹뷰 호스트가 쓴다)', () => {
  const dump = GOOD + '\n      A: ...:name(0x01010003)="android.permission.SYSTEM_ALERT_WINDOW"';
  assert.deepEqual(checkManifestDump(dump, {}), []);
});

test('점검기: 평문 HTTP를 허용하는 네트워크 설정을 거부한다', () => {
  const bad = 'A: http://schemas.android.com/apk/res/android:cleartextTrafficPermitted(0x0101055f)=true';
  const good = 'A: http://schemas.android.com/apk/res/android:cleartextTrafficPermitted(0x0101055f)=false';
  assert.equal(checkXmlDump('res/xml/n.xml', bad).length, 1);
  assert.deepEqual(checkXmlDump('res/xml/n.xml', good), []);
});

test('화면 코드 배포 워크플로우: main에서만, PR 이벤트 없음, 비밀은 env로만 넣고 run에서 출력하지 않는다. 키가 없으면 배포를 건너뛴다', () => {
  const yml = noComments(read('.github/workflows/screen-pages.yml'));
  const on = yml.split(/^permissions:/m)[0];
  assert.match(on, /push:\n\s+branches: \[main\]/);
  assert.doesNotMatch(yml, /pull_request|workflow_run|schedule:/);
  assert.match(yml, /if: github\.ref == 'refs\/heads\/main'/);
  const runs = runBlocks(yml);
  assert.doesNotMatch(runs, /secrets\./);
  assert.doesNotMatch(runs, /echo[^\n]*\$\{?SCREEN_SIGNING_KEY/, '키 값을 출력하지 않는다');
  assert.doesNotMatch(yml, /set -x|xtrace|ACTIONS_STEP_DEBUG/);
  assert.match(runs, /if \[ -z "\$\{SCREEN_SIGNING_KEY\}" \]/);
  assert.match(yml, /needs\.build\.outputs\.has_key == 'true'/, '키가 없으면 배포 작업이 돌지 않는다');
  assert.match(yml, /^\s+environment:\n\s+name: github-pages$/m);
});

test('공개 릴리스: 태그 실행에서만, 비밀 없는 별도 작업이 쓰기 권한으로 고정 이름 자산을 올린다', () => {
  // 워크플로우 전체 권한은 읽기 그대로다.
  assert.match(release, /^permissions:\n\s+contents: read$/m);
  const [buildJob, publishJob] = release.split(/^ {2}publish:$/m);
  assert.ok(publishJob, 'publish 작업이 있다');
  // 비밀이 있는 build 작업에는 쓰기 권한이 없다.
  assert.doesNotMatch(buildJob, /contents: write/);
  assert.match(publishJob, /needs: build/);
  assert.match(publishJob, /if: github\.ref_type == 'tag'/);
  assert.match(publishJob, /permissions:\n\s+contents: write/);
  assert.doesNotMatch(publishJob, /secrets\.|environment:/);
  assert.match(publishJob, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  // 자산: 버전 이름 APK, 그 체크섬, 고정 이름 APK, 버전 정보 json.
  for (const a of ['"chilpari-board-${tag}.apk"', '"chilpari-board-${tag}.apk.sha256"', 'chilpari-board.apk', 'chilpari-board.json']) {
    assert.ok(publishJob.includes(a), `자산 ${a}`);
  }
  // 다시 실행해도 안전하다(있으면 덮어쓰기), 최신·정식으로 표시한다.
  assert.match(publishJob, /gh release upload "\$tag" "\$\{assets\[@\]\}" --clobber/);
  assert.match(publishJob, /gh release create "\$tag" "\$\{assets\[@\]\}" --verify-tag --latest/);
  assert.match(publishJob, /gh release edit "\$tag" --latest --prerelease=false/);
  assert.doesNotMatch(publishJob, /--prerelease(?!=false)|--draft/);
  // 결과물에는 버전 정보 파일도 담는다(publish 가 내려받는다).
  assert.match(buildJob, /release-out\/chilpari-board\.json/);
  assert.match(script, /tools\/release-meta\.mjs" "\$apk" --aapt2/);
});
