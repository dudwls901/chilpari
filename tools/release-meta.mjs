// 공개 릴리스의 버전 정보 파일(chilpari-board.json)을 만든다.
// 앱의 [새 버전 설치]가 고정 주소 releases/latest/download/chilpari-board.json 을 읽으므로 형식을 바꾸지 않는다.
//   {"format":1,"versionCode":<정수>,"versionName":"X.Y.Z","sha256":"<APK sha256 소문자 16진수>","apk":"chilpari-board.apk"}
// 사용: node tools/release-meta.mjs <apk> --aapt2 <경로> --out <json 경로> [--expected-version-name X]
// versionCode·versionName은 서명된 APK의 매니페스트(aapt2)에서 읽고, sha256은 APK 파일에서 직접 계산한다.
// 학교 주소·토큰·학생 정보는 다루지 않는다.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const META_FORMAT = 1;
export const FIXED_APK_NAME = 'chilpari-board.apk';
export const FIXED_META_NAME = 'chilpari-board.json';

const attr = (text, name) => {
  const m = text.match(new RegExp(`:${name}\\([^)]*\\)=("([^"]*)"|[^\\s]+)`));
  return m ? (m[2] ?? m[1]) : null;
};

// aapt2 dump xmltree 매니페스트에서 versionCode·versionName을 읽는다. 못 읽으면 null.
export function readManifestVersion(dump) {
  const rawCode = attr(dump, 'versionCode');
  const versionCode = rawCode !== null && /^(0x[0-9a-f]+|\d+)$/i.test(rawCode) ? Number(rawCode) : null;
  const versionName = attr(dump, 'versionName');
  return { versionCode, versionName };
}

// 버전 정보 객체를 만든다. 값이 형식에 맞지 않으면 던진다(잘못된 파일을 공개하지 않게).
export function buildReleaseMeta({ versionCode, versionName, sha256 }) {
  if (!Number.isSafeInteger(versionCode) || versionCode < 1) throw new Error(`versionCode가 1 이상의 정수가 아니다: ${versionCode}`);
  if (typeof versionName !== 'string' || !/^\d+\.\d+\.\d+$/.test(versionName)) throw new Error(`versionName이 X.Y.Z가 아니다: ${versionName}`);
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('sha256이 소문자 16진수 64자가 아니다');
  return { format: META_FORMAT, versionCode, versionName, sha256, apk: FIXED_APK_NAME };
}

export function releaseMetaJson(fields) {
  return `${JSON.stringify(buildReleaseMeta(fields))}\n`;
}

export function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function main(argv) {
  const args = { aapt2: 'aapt2', out: null, name: null, apk: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--aapt2') args.aapt2 = argv[++i];
    else if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--expected-version-name') args.name = argv[++i];
    else args.apk = argv[i];
  }
  if (!args.apk || !args.out) {
    console.error('사용: release-meta.mjs <apk> --aapt2 <경로> --out <json 경로> [--expected-version-name X]');
    process.exit(2);
  }
  const dump = execFileSync(args.aapt2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', args.apk], { encoding: 'utf8' });
  const { versionCode, versionName } = readManifestVersion(dump);
  if (args.name !== null && versionName !== args.name) {
    console.error(`APK의 versionName(${versionName})이 기대(${args.name})와 다르다`);
    process.exit(1);
  }
  const json = releaseMetaJson({ versionCode, versionName, sha256: sha256Hex(readFileSync(args.apk)) });
  writeFileSync(args.out, json);
  console.log(`버전 정보: ${json.trim()}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`버전 정보 파일을 만들지 못했다: ${e.message}`);
    process.exit(1);
  }
}
