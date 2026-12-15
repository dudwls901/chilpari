// 릴리스 APK 점검(#70): aapt2가 풀어 준 매니페스트·XML 글자를 보고 규칙 위반을 찾는다.
// 사용: node tools/check-release-apk.mjs <apk> [--aapt2 경로] [--min-version-code N] [--expected-version-name X]
// 순수 함수(checkManifestDump, checkXmlDump)는 Node에서 시험한다. 학교 주소·토큰·학생 정보는 다루지 않는다.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const attr = (text, name) => {
  const m = text.match(new RegExp(`:${name}\\([^)]*\\)=("([^"]*)"|[^\\s]+)`));
  return m ? (m[2] ?? m[1]) : null;
};
const isTrue = (v) => v === 'true' || v === '0xffffffff';

// 매니페스트 덤프(aapt2 dump xmltree) 점검. 문제 목록(문자열)을 돌려준다.
export function checkManifestDump(dump, { minVersionCode = 0, expectedVersionName = null } = {}) {
  const problems = [];
  if (attr(dump, 'allowBackup') !== 'false') problems.push('allowBackup=false 가 아니다');
  if (isTrue(attr(dump, 'usesCleartextTraffic'))) problems.push('usesCleartextTraffic=true (평문 HTTP 허용)');
  if (isTrue(attr(dump, 'debuggable'))) problems.push('debuggable=true');
  if (/Debug(Connection|Signal)Receiver/.test(dump)) problems.push('debug 입구(Debug*Receiver)가 있다');
  if (/\.spike\./i.test(dump)) problems.push('스파이크(debug 전용) 구성요소가 있다');
  if (dump.includes('android.permission.PACKAGE_USAGE_STATS')) problems.push('PACKAGE_USAGE_STATS 권한이 있다(debug 전용)');
  if (dump.includes('android.permission.SYSTEM_ALERT_WINDOW')) problems.push('SYSTEM_ALERT_WINDOW 권한이 있다(debug 전용)');
  // BoardService 는 앱 안에서만 시작한다. debug 가 adb 시작용으로 exported=true 로 덮어쓴 흔적이 없어야 한다.
  const blocks = dump.split(/\n(?=\s*E: )/);
  const board = blocks.find((b) => /BoardService"/.test(b));
  if (board && isTrue(attr(board, 'exported'))) problems.push('BoardService 가 exported=true 다');
  const code = Number(attr(dump, 'versionCode'));
  if (!Number.isInteger(code) || code < 1) problems.push('versionCode 를 읽지 못했다');
  else if (code <= minVersionCode) problems.push(`versionCode(${code})가 이전 릴리스(${minVersionCode})보다 커야 한다`);
  if (expectedVersionName !== null && attr(dump, 'versionName') !== expectedVersionName) {
    problems.push(`versionName(${attr(dump, 'versionName')})이 태그(${expectedVersionName})와 다르다`);
  }
  return problems;
}

// XML 리소스 덤프 하나 점검: 평문 허용 설정이 없어야 한다.
export function checkXmlDump(name, dump) {
  const problems = [];
  if (/cleartextTrafficPermitted\([^)]*\)=(true|0xffffffff)/.test(dump)) problems.push(`${name}: 평문 HTTP 허용(cleartextTrafficPermitted=true)`);
  return problems;
}

function main(argv) {
  const args = { aapt2: 'aapt2', min: 0, name: null, apk: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--aapt2') args.aapt2 = argv[++i];
    else if (argv[i] === '--min-version-code') args.min = Number(argv[++i]);
    else if (argv[i] === '--expected-version-name') args.name = argv[++i];
    else args.apk = argv[i];
  }
  if (!args.apk) {
    console.error('사용: check-release-apk.mjs <apk> [--aapt2 경로] [--min-version-code N] [--expected-version-name X]');
    process.exit(2);
  }
  const dump = (file) => execFileSync(args.aapt2, ['dump', 'xmltree', '--file', file, args.apk], { encoding: 'utf8' });
  const list = execFileSync(args.aapt2, ['dump', 'resources', args.apk], { encoding: 'utf8' });
  const xmlFiles = [...new Set([...list.matchAll(/\(file\) (res\/\S+\.xml)/g)].map((m) => m[1]))];
  const problems = checkManifestDump(dump('AndroidManifest.xml'), { minVersionCode: args.min, expectedVersionName: args.name });
  for (const f of xmlFiles) problems.push(...checkXmlDump(f, dump(f)));
  if (problems.length === 0) {
    console.log(`릴리스 APK 점검 통과 (XML ${xmlFiles.length}개 확인)`);
    return;
  }
  console.error('릴리스 APK 점검 실패:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
