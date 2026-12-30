// 학교 서버가 여는 화면(교사용 웹·보드·시트 창, server/*.html)의 바깥 링크가 referrer를 보내지 않는지 시험한다 (2026-12-30).
// 교사용 웹 주소에는 교사용 링크 열쇠(&k=)가 있다. 링크를 눌러 개발자 공개 페이지(문의·소식·안내) 같은 바깥으로 갈 때
// 브라우저가 Referer로 그 주소를 보내면 열쇠가 개발자 쪽으로 간다(절대 규칙 2). 그래서 모든 <a>는
// rel="noopener noreferrer"와 referrerpolicy="no-referrer"를 함께 가져야 한다(같은 페이지 안 #링크만 예외).
// 화면 JS가 만드는 <a>는 이 기기 안의 파일 받기(URL.createObjectURL)에만 쓴다. window.open은 쓰지 않는다.
// 탭 아이콘 요청의 Referer(docs/board-check.md A-14)는 사람이 개발자 도구로 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const DIR = new URL('../server/', import.meta.url);
const FILES = readdirSync(DIR).filter((n) => n.endsWith('.html')).sort();
// 설명 주석은 빼고, 서버 템플릿 표시(<?= 이름 ?>)는 태그 끝(>)으로 읽히지 않게 이름만 남긴다
const read = (name) => readFileSync(new URL(name, DIR), 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/<\?!?=?\s*([\s\S]*?)\s*\?>/g, 'TPL($1)');

// <a> 태그 하나 → 빠진 것 목록
export function missingNoReferrer(tag) {
  const href = /\shref="([^"]*)"/.exec(tag);
  if (href && href[1].startsWith('#')) return [];
  const missing = [];
  const rel = /\srel="([^"]*)"/.exec(tag);
  const rels = rel ? rel[1].split(/\s+/) : [];
  if (!rels.includes('noopener')) missing.push('rel noopener');
  if (!rels.includes('noreferrer')) missing.push('rel noreferrer');
  if (!/\sreferrerpolicy="no-referrer"/.test(tag)) missing.push('referrerpolicy="no-referrer"');
  return missing;
}

test('표 기반: <a> 태그 검사', () => {
  const rows = [
    ['<a href="https://x.test/" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">', []],
    ['<a id="x" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" hidden>', []],
    ['<a href="#top">', []],
    ['<a href="https://x.test/">', ['rel noopener', 'rel noreferrer', 'referrerpolicy="no-referrer"']],
    ['<a href="<?= contactPage ?>" target="_blank" rel="noopener">', ['rel noreferrer', 'referrerpolicy="no-referrer"']],
    ['<a id="y" rel="noopener noreferrer">', ['referrerpolicy="no-referrer"']],
  ];
  for (const [tag, want] of rows) assert.deepEqual(missingNoReferrer(tag), want, tag);
});

test('server/*.html의 모든 <a>는 referrer를 보내지 않는다 (교사용 웹 주소의 열쇠가 새지 않게)', () => {
  let count = 0;
  for (const name of FILES) {
    for (const m of read(name).matchAll(/<a\s[^>]*>/g)) {
      count++;
      assert.deepEqual(missingNoReferrer(m[0]), [], `${name}: ${m[0]}`);
    }
  }
  assert.ok(count >= 8, `검사한 링크 수가 너무 적다(${count}): 파일을 제대로 읽었나`);
});

test('문의·소식 링크가 교사용 웹·교사용 링크 창·도움말 창에 있다', () => {
  for (const [name, id] of [['TeacherPage.html', 'contact-link'], ['TeacherLinkPage.html', 'contact-page'], ['HelpPage.html', 'contact-page']]) {
    assert.match(read(name), new RegExp(`<a [^>]*id="${id}"`), name);
  }
});

test('화면 JS가 만드는 <a>는 이 기기 안의 파일 받기(blob 주소)에만 쓰고, window.open은 쓰지 않는다', () => {
  for (const name of FILES) {
    const text = read(name);
    assert.ok(!/window\.open\s*\(/.test(text), `${name}: window.open`);
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      if (!/createElement\(\s*['"]a['"]\s*\)/.test(line)) return;
      const around = lines.slice(Math.max(0, i - 3), i + 4).join('\n');
      assert.match(around, /URL\.createObjectURL\(/, `${name}:${i + 1}: 만든 <a>가 blob 주소가 아니다`);
      assert.match(around, /\.download\s*=/, `${name}:${i + 1}: 파일 받기용이 아니다`);
    });
  }
});
