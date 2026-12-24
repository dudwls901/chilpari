import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSheetEditor } from './permission.js';

// [이름, 실행자, 편집자 목록, 기대]
const CASES = [
  ['편집자에 있음', 'a@example.com', ['a@example.com', 'b@example.com'], true],
  ['대소문자·공백 무시', ' A@Example.com ', ['a@example.com'], true],
  ['편집자가 아님', 'c@example.com', ['a@example.com'], false],
  ['실행자 메일을 알 수 없음(빈 문자열)', '', ['a@example.com'], false],
  ['실행자 메일이 공백뿐', '   ', ['a@example.com', ''], false],
  ['실행자 메일이 없음(undefined)', undefined, ['a@example.com'], false],
  ['실행자 메일이 문자열이 아님', 123, ['a@example.com'], false],
  ['편집자 목록이 비어 있음', 'a@example.com', [], false],
  ['편집자 목록이 없음', 'a@example.com', undefined, false],
  ['편집자 목록에 빈 값이 섞여 있어도 빈 실행자는 거부', '', ['', 'a@example.com'], false],
  ['부분 일치는 안 됨', 'a@example.co', ['a@example.com'], false],
];
for (const [name, email, editors, expected] of CASES) {
  test(`isSheetEditor: ${name}`, () => assert.equal(isSheetEditor(email, editors), expected));
}
