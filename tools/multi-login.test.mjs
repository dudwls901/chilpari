// 시트 창(google.script.run을 부르는 창)은 실패하면 "크롬에 구글 계정이 여러 개" 안내를 보인다(2026-12-31 현장 설치).
// 웹앱 화면(칠판·교사용 웹·승인 화면)은 시트 창이 아니라서 빼고, 새 시트 창이 생기면 이 시험이 잡는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = join(dirname(fileURLToPath(import.meta.url)), '..', 'server');
const WEB_APP_PAGES = new Set(['BoardPage.html', 'TeacherPage.html', 'ApprovePage.html', 'core_client.html', 'screen_loader.html']);

test('google.script.run을 부르는 시트 창은 실패 문구에 여러 계정 안내를 쓴다', () => {
  const dialogs = readdirSync(SERVER).filter((f) => f.endsWith('.html') && !WEB_APP_PAGES.has(f)).filter((f) => /google\.script\.run\s*\./.test(readFileSync(join(SERVER, f), 'utf8')));
  assert.deepEqual(dialogs.sort(), ['BellPage.html', 'HandoverPage.html', 'RosterDialogPage.html', 'SetupPage.html']);
  for (const f of dialogs) {
    const src = readFileSync(join(SERVER, f), 'utf8');
    assert.match(src, /var NETWORK = typeof multiLogin_ !== 'undefined' \? multiLogin_\.dialogFailText\(/, f);
    // 실패 처리기는 모두 NETWORK를 보인다(창마다 직접 쓴 다른 실패 문구가 없다)
    for (const m of src.matchAll(/withFailureHandler\(function \(\) \{([^}]*)\}/g)) assert.match(m[1], /NETWORK/, `${f}: ${m[1].trim()}`);
  }
});
