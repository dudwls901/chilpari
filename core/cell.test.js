import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toCellText } from './cell.js';

// [이름, 입력, 기대]
const CASES = [
  ['보통 글', '과학실', "'과학실"],
  ['= 로 시작(수식이 될 수 있는 글)', '=1+1', "'=1+1"],
  ['+ 로 시작', '+1+1', "'+1+1"],
  ['= HYPERLINK', '=HYPERLINK("https://example.com","x")', "'=HYPERLINK(\"https://example.com\",\"x\")"],
  ['날짜처럼 보이는 글', '1-2', "'1-2"],
  ['숫자처럼 보이는 글', '01', "'01"],
  ['작은따옴표로 시작하는 글은 하나 더 붙는다', "'=1+1", "''=1+1"],
  ['빈 글은 붙이지 않는다', '', ''],
  ['문자열이 아니면 빈 글', undefined, ''],
  ['숫자는 글이 아니므로 빈 글', 5, ''],
];
for (const [name, input, expected] of CASES) {
  test(`toCellText: ${name}`, () => assert.equal(toCellText(input), expected));
}
