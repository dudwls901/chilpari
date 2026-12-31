import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MULTI_LOGIN_HINT, dialogFailText } from './multi-login.js';

test('여러 계정 안내: 시크릿 창과 계정 하나를 말한다', () => {
  assert.match(MULTI_LOGIN_HINT, /여러 개 로그인/);
  assert.match(MULTI_LOGIN_HINT, /시크릿 창/);
  assert.match(MULTI_LOGIN_HINT, /계정 하나로만/);
});

test('dialogFailText: 앞말 + 안내 + 다시 시도', () => {
  const cases = [
    ['앞말 있음', '서버에 닿지 않았습니다.', '서버에 닿지 않았습니다. '],
    ['앞말 앞뒤 공백 정리', '  저장하지 못했습니다.  ', '저장하지 못했습니다. '],
    ['앞말 없음 → 기본', undefined, '서버에 닿지 못했습니다. '],
    ['빈 앞말 → 기본', '   ', '서버에 닿지 못했습니다. '],
    ['글자가 아닌 앞말 → 기본', 3, '서버에 닿지 못했습니다. '],
  ];
  for (const [name, lead, start] of cases) {
    const text = dialogFailText(lead);
    assert.ok(text.startsWith(start), name);
    assert.ok(text.includes(MULTI_LOGIN_HINT), name);
    assert.match(text, /잠시 뒤 다시 눌러 주세요\.$/, name);
  }
});
