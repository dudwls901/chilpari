// server/ 파일 이름 검사. Apps Script는 확장자를 빼고 같은 이름의 파일을 둘 수 없다
// (예: RosterDialog.js와 RosterDialog.html). clasp push에서야 드러나므로 여기서 미리 막는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';

const SERVER = new URL('../server/', import.meta.url);

test('server/ 파일은 확장자를 빼면 이름이 겹치지 않는다 (Apps Script 제약)', () => {
  const seen = new Map();
  for (const file of readdirSync(SERVER)) {
    if (file === 'README.md') continue; // clasp가 올리지 않는 문서
    const base = file.replace(/\.[^.]+$/, '');
    assert.ok(!seen.has(base), `${seen.get(base)}와 ${file}의 이름이 겹친다. Apps Script는 확장자를 뺀 이름이 같은 파일을 올릴 수 없다`);
    seen.set(base, file);
  }
  assert.ok(seen.size > 5);
});
