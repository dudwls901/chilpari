// 저장소 위생 검사: 추적 중인 파일에 개인정보·비밀이 될 만한 파일이 섞였는지 확인한다.
// 사용: node tools/check-repo-hygiene.mjs   (CI와 로컬 모두에서 사용)
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// samples/ 밖에서는 커밋하면 안 되는 문서·명단 형식
const DATA_EXTENSIONS = ['.xlsx', '.xls', '.xlsm', '.ods', '.csv', '.tsv', '.hwp', '.hwpx'];
// 어디서든 커밋하면 안 되는 파일
const SECRET_BASENAMES = ['.clasprc.json', '.clasp.json', 'local.properties', 'keystore.properties', 'google-services.json'];
const SECRET_EXTENSIONS = ['.pem', '.key', '.jks', '.keystore'];
// 빌드 산출물(서명된 APK·AAB에는 키가 묻어 있을 수 있고 저장소에 둘 이유가 없다)
const BUILD_EXTENSIONS = ['.apk', '.aab'];
// 어디서든 커밋하면 안 되는 폴더
const FORBIDDEN_DIRS = ['reference/', '외부자료/', 'secrets/', 'private/'];

export function findViolations(paths) {
  const violations = [];
  for (const raw of paths) {
    const path = raw.replace(/\\/g, '/');
    const base = path.split('/').pop();
    const lower = base.toLowerCase();
    const inSamples = path.startsWith('samples/');

    if (FORBIDDEN_DIRS.some((d) => path.startsWith(d))) {
      violations.push({ path, reason: '커밋 금지 폴더' });
      continue;
    }
    if (SECRET_BASENAMES.includes(base)) {
      violations.push({ path, reason: '비밀/학교 고유 설정 파일 (예시는 .example 로)' });
      continue;
    }
    if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) {
      violations.push({ path, reason: '환경변수 파일' });
      continue;
    }
    if (SECRET_EXTENSIONS.some((e) => lower.endsWith(e))) {
      violations.push({ path, reason: '키/인증서 파일' });
      continue;
    }
    if (BUILD_EXTENSIONS.some((e) => lower.endsWith(e))) {
      violations.push({ path, reason: '빌드 산출물(APK/AAB)은 커밋하지 않는다' });
      continue;
    }
    if (!inSamples && DATA_EXTENSIONS.some((e) => lower.endsWith(e))) {
      violations.push({ path, reason: '명단/문서 파일은 samples/ 안에 가명 데이터만 허용' });
    }
  }
  return violations;
}

function main() {
  const out = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' });
  const paths = out.split('\0').filter(Boolean);
  const violations = findViolations(paths);
  if (violations.length === 0) {
    console.log(`위생 검사 통과 (${paths.length}개 파일)`);
    return;
  }
  console.error('위생 검사 실패:');
  for (const v of violations) console.error(`  - ${v.path}: ${v.reason}`);
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
