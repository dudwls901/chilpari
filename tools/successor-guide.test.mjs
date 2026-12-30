// 담당 선생님 안내(docs/successor-guide.md)가 백틱으로 쓴 화면 이름이 실제 코드에 있는지 본다.
// 안내의 약속: 칠팔이 화면(시트 메뉴·창, 교사용 웹, 칠판 화면·앱, 업데이트 페이지)의 이름은 `백틱`,
// 구글·안드로이드가 띄우는 화면의 이름은 **굵게**. 그래서 백틱 안의 글은 모두 우리 코드 어딘가에 그대로 있어야 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const GUIDE = readFileSync(join(ROOT, 'docs', 'successor-guide.md'), 'utf8');

function readDir(dir, exts) {
  return readdirSync(join(ROOT, dir))
    .filter((f) => exts.some((e) => f.endsWith(e)))
    .map((f) => readFileSync(join(ROOT, dir, f), 'utf8'));
}

// 학교 서버(시트 메뉴·창·교사용 웹·웹 보드), 칠판 앱 문구, 공개 업데이트 페이지
const SERVER_TEXT = readDir('server', ['.js', '.html']).join('\n');
const APP_TEXT = readDir('android/app/src/main/res/values', ['.xml']).join('\n').replace(/\\'/g, "'");
const UPDATE_PAGE_TEXT = readDir('public-site/update', ['.js', '.html']).join('\n');
const ALL_TEXT = [SERVER_TEXT, APP_TEXT, UPDATE_PAGE_TEXT].join('\n');

// 시트 메뉴 `칠팔이`의 항목 이름(server/Setup.js의 addItem)
const MENU_ITEMS = [...readFileSync(join(ROOT, 'server', 'Setup.js'), 'utf8').matchAll(/\.addItem\('([^']+)'/g)].map((m) => m[1]);

// 백틱 안 글 → 이름 목록. `칠팔이 > 데이터 이전`처럼 경로는 ' > '로 나눈다
export function uiNames(md) {
  const names = [];
  for (const m of md.matchAll(/`([^`\n]+)`/g)) {
    const path = m[1].split(' > ').map((s) => s.trim());
    names.push({ raw: m[1], path });
  }
  return names;
}

test('uiNames: 백틱 안 글을 뽑고 메뉴 경로를 나눈다', () => {
  assert.deepEqual(uiNames('a `칠팔이 > 처음 설정` b `복사`'), [
    { raw: '칠팔이 > 처음 설정', path: ['칠팔이', '처음 설정'] },
    { raw: '복사', path: ['복사'] },
  ]);
});

test('담당 선생님 안내: 백틱으로 쓴 화면 이름이 모두 코드에 있다', () => {
  const names = uiNames(GUIDE);
  assert.ok(names.length >= 40, `화면 이름을 충분히 뽑았다 (${names.length})`);
  const missing = [];
  for (const { raw, path } of names) for (const part of path) if (!ALL_TEXT.includes(part)) missing.push(`${part} (${raw})`);
  assert.deepEqual([...new Set(missing)], [], '코드에 없는 이름');
});

test('담당 선생님 안내: `칠팔이 > …`로 쓴 것은 시트 메뉴의 실제 항목이다', () => {
  assert.ok(MENU_ITEMS.includes('데이터 이전') && MENU_ITEMS.includes('서버 업데이트'), 'Setup.js 메뉴를 읽었다');
  const used = uiNames(GUIDE).filter((n) => n.path[0] === '칠팔이' && n.path.length > 1);
  assert.ok(used.length >= 10, '메뉴 경로가 쓰였다');
  for (const { raw, path } of used) {
    assert.equal(path.length, 2, `${raw}: 메뉴는 한 단계`);
    assert.ok(MENU_ITEMS.includes(path[1]), `${raw}: 시트 메뉴에 없는 항목`);
  }
});

test('담당 선생님 안내: 꼭 들어갈 내용 (모든 사용자 막힘, Play 프로텍트, 데이터 이전 ①②③, 학생 이름 금지)', () => {
  assert.match(GUIDE, /^# 칠팔이 담당 선생님 안내 \(인수인계\)$/m);
  assert.match(GUIDE, /모든 사용자"가 없고[^\n]*멈추고 개발자에게 연락/);
  assert.match(GUIDE, /is\.gd\/chilpari/);
  assert.match(GUIDE, /\*\*무시하고 설치\*\*/);
  assert.match(GUIDE, /\*\*확인\*\* 은 절대 누르지 마세요/);
  assert.match(GUIDE, /`새 버전 설치`/);
  assert.match(GUIDE, /`칠팔이 > 서버 업데이트`/);
  assert.match(GUIDE, /시험 사용자/);
  assert.match(GUIDE, /`칠팔이 > 데이터 이전`/);
  assert.ok(!/아직 준비 중/.test(GUIDE), '② 다른 계정으로 옮기기도 된다(2026-12-30, 설계 10장 4·5단계)');
  assert.match(GUIDE, /### ② 다른 계정으로 옮기기/);
  assert.match(GUIDE, /`이전 코드 만들기`/);
  assert.match(GUIDE, /2주 이상/);
  assert.match(GUIDE, /칠판은 다시 QR 연결/);
  assert.match(GUIDE, /학생 이름은 절대 보내지 마세요/);
  assert.match(GUIDE, /\.\.\/public-site\/contact\/index\.html/, '문의·소식 페이지를 가리킨다(아이디를 쓰지 않는다)');
  for (let i = 1; i <= 7; i++) assert.match(GUIDE, new RegExp(`^## ${i}\\. `, 'm'), `${i}장`);
  // 공개 저장소: 학교 주소·시트 주소를 쓰지 않는다
  assert.ok(!/docs\.google\.com|script\.google\.com|github\.io/.test(GUIDE));
});
