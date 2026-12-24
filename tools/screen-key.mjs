// 화면 코드 서명 키 도우미 (docs/screen-signing.md). 개발자 컴퓨터에서 사람이 한 번 실행한다. CI는 이 도구를 쓰지 않는다.
// 사용:
//   node tools/screen-key.mjs new <비밀 키 파일>     ECDSA P-256 키를 새로 만들어 비밀 키(PEM)를 파일에 쓰고, 공개키를 보여 준다
//   node tools/screen-key.mjs public <비밀 키 파일>  비밀 키 파일의 공개키(server/ScreenUpdate.js의 SCREEN_PUBLIC_KEY 모양)를 보여 준다
// 규칙
// - 비밀 키 파일은 이 저장소 폴더 밖에만 쓴다(실수로 커밋하지 않게). 이미 있는 파일은 덮어쓰지 않는다. 파일 권한은 0600.
// - 비밀 키 글은 화면·로그에 내지 않는다. 보여 주는 것은 공개키뿐이다.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicKeyOf } from './build-screen-site.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// path가 root 안에 있나 (파일은 아직 없어도 된다. 폴더는 실제 경로로 바꿔 비교한다)
export function isInside(path, root = ROOT) {
  const abs = resolve(path);
  let dir = dirname(abs);
  try {
    dir = realpathSync(dir);
  } catch (e) {
    // 폴더가 없으면 쓸 때 실패한다
  }
  const rel = relative(realpathSync(root), join(dir, basename(abs)));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export function newKeyFile(path, root = ROOT) {
  if (isInside(path, root)) throw new Error('비밀 키 파일은 저장소 폴더 밖에 두세요 (실수로 커밋하지 않게)');
  if (existsSync(path)) throw new Error('이미 있는 파일입니다. 덮어쓰지 않습니다');
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' });
  writeFileSync(path, pem, { mode: 0o600, flag: 'wx' });
  return publicKeyOf(pem);
}

function main() {
  const [cmd, file] = process.argv.slice(2);
  try {
    if (cmd === 'new' && file) {
      const pub = newKeyFile(file);
      console.log('비밀 키를 만들었습니다. 이 파일을 안전한 곳 두 군데 이상에 백업하세요(잃으면 새 키로 바꾸고 모든 학교 서버를 업데이트해야 합니다).');
      console.log(`공개키 (server/ScreenUpdate.js의 SCREEN_PUBLIC_KEY에 넣는다):\n${pub}`);
      return;
    }
    if (cmd === 'public' && file) {
      console.log(publicKeyOf(readFileSync(file, 'utf8')));
      return;
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  console.error('사용: node tools/screen-key.mjs new <비밀 키 파일> | public <비밀 키 파일>');
  process.exit(2);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
