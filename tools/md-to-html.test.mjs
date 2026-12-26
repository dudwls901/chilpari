// 작은 마크다운 변환기(tools/md-to-html.mjs) 표 기반 시험. 안내 문서가 쓰는 부분집합과 이스케이프를 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, inlineToHtml, mdToHtml, safeUrl, slugify, splitTableRow } from './md-to-html.mjs';

test('escapeHtml: 다섯 글자를 모두 바꾼다', () => {
  assert.equal(escapeHtml(`<a href="x" onclick='y'>&</a>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
});

test('safeUrl: http(s)·mailto·상대 주소·#만 받는다', () => {
  const cases = [
    ['https://example.org/a?b=1', 'https://example.org/a?b=1'],
    ['http://example.org', 'http://example.org'],
    ['mailto:x@example.org', 'mailto:x@example.org'],
    ['images/a.png', 'images/a.png'],
    ['../', '../'],
    ['#제목', '#제목'],
    ['javascript:alert(1)', null],
    ['JavaScript:alert(1)', null],
    ['data:text/html,x', null],
    ['vbscript:x', null],
    ['//evil.example', null],
    ['a b', null],
    ['a"b', null],
    ['', null],
  ];
  for (const [input, want] of cases) assert.equal(safeUrl(input), want, input);
});

test('slugify: 한글은 남기고 문장부호는 빼고 공백은 -', () => {
  const cases = [
    ['처음 한 번 (PC)', '처음-한-번-pc'],
    ['1. 시트 사본 만들기', '1-시트-사본-만들기'],
    ['3. <code>처음 설정</code>', '3-처음-설정'],
    ['칠판 연결 요청 (승인·거절)', '칠판-연결-요청-승인거절'],
  ];
  for (const [input, want] of cases) assert.equal(slugify(input), want, input);
});

test('splitTableRow: 바깥 |는 떼고, 코드 안의 |와 \\|는 나누지 않는다', () => {
  const cases = [
    ['| a | b |', ['a', 'b']],
    ['a | b', ['a', 'b']],
    ['| `x|y` | z |', ['`x|y`', 'z']],
    ['| a \\| b | c |', ['a \\| b', 'c']],
    ['| | 빈 칸 |', ['', '빈 칸']],
  ];
  for (const [input, want] of cases) assert.deepEqual(splitTableRow(input), want, input);
});

test('인라인: 표 기반', () => {
  const cases = [
    ['그냥 글', '그냥 글'],
    ['**굵게** 글', '<strong>굵게</strong> 글'],
    ['`코드 <b>`', '<code>코드 &lt;b&gt;</code>'],
    ['`**굵게 아님**`', '<code>**굵게 아님**</code>'],
    ['칠팔이 > 처음 설정', '칠팔이 &gt; 처음 설정'],
    ['<script>alert(1)</script>', '&lt;script&gt;alert(1)&lt;/script&gt;'],
    ['[링크](https://example.org)', '<a href="https://example.org" rel="noopener">링크</a>'],
    ['[상대](teacher/)', '<a href="teacher/">상대</a>'],
    ['[**굵은 링크**](a.md)', '<a href="a.md"><strong>굵은 링크</strong></a>'],
    ['[나쁜](javascript:alert(1))', '나쁜'],
    ['![그림 "설명"](images/a.png)', '<img src="images/a.png" alt="그림 &quot;설명&quot;" loading="lazy">'],
    ['![나쁜](javascript:x)', '나쁜'],
    ['[닫히지 않음(x', '[닫히지 않음(x'],
    ['** 혼자', '** 혼자'],
    ['`닫히지 않음', '`닫히지 않음'],
    ['\\*\\*별\\*\\*', '**별**'],
    ['"따옴표" & \'작은\'', '&quot;따옴표&quot; &amp; &#39;작은&#39;'],
  ];
  for (const [input, want] of cases) assert.equal(inlineToHtml(input), want, input);
});

test('인라인: rewriteLink가 주소를 바꾸고, null이면 글자만 남긴다', () => {
  const opts = { rewriteLink: (h) => (h === 'x.md' ? 'https://example.org/x' : h === 'drop.md' ? null : h), rewriteImage: (s) => `img/${s}` };
  assert.equal(inlineToHtml('[x](x.md)', opts), '<a href="https://example.org/x" rel="noopener">x</a>');
  assert.equal(inlineToHtml('[y](drop.md)', opts), 'y');
  assert.equal(inlineToHtml('![a](b.png)', opts), '<img src="img/b.png" alt="a" loading="lazy">');
  assert.equal(inlineToHtml('[z](q)', { rewriteLink: () => 'javascript:x' }), 'z', '바꾼 주소도 다시 검사한다');
});

test('블록: 표 기반', () => {
  const cases = [
    ['제목', '# 큰 제목\n## 작은 제목', '<h1 id="큰-제목">큰 제목</h1>\n<h2 id="작은-제목">작은 제목</h2>'],
    ['같은 제목은 id가 겹치지 않는다', '## 가\n## 가', '<h2 id="가">가</h2>\n<h2 id="가-1">가</h2>'],
    ['문단 두 개', '첫 줄\n이어진 줄\n\n둘째 문단', '<p>첫 줄\n이어진 줄</p>\n<p>둘째 문단</p>'],
    ['구분선', 'a\n\n---\n\nb', '<p>a</p>\n<hr>\n<p>b</p>'],
    ['인용', '> **굵게** 글\n> 다음 줄', '<blockquote>\n<p><strong>굵게</strong> 글\n다음 줄</p>\n</blockquote>'],
    ['목록', '- 하나\n- 둘', '<ul>\n<li>하나</li>\n<li>둘</li>\n</ul>'],
    ['번호 목록과 시작 번호', '3. 셋\n4. 넷', '<ol start="3">\n<li>셋</li>\n<li>넷</li>\n</ol>'],
    ['겹친 목록', '1. 가\n   - 나\n   - 다\n2. 라', '<ol>\n<li>가\n<ul>\n<li>나</li>\n<li>다</li>\n</ul></li>\n<li>라</li>\n</ol>'],
    ['빈 줄로 띄운 항목 안의 그림', '1. 가\n\n   ![그림](a.png)\n\n2. 나', '<ol>\n<li><p>가</p>\n<p class="figure"><img src="a.png" alt="그림" loading="lazy"></p></li>\n<li><p>나</p></li>\n</ol>'],
    ['목록 뒤 문단', '- 가\n\n뒤 문단', '<ul>\n<li>가</li>\n</ul>\n<p>뒤 문단</p>'],
    ['표', '| 가 | 나 |\n|---|---|\n| `1` | **2** |', '<div class="table-wrap"><table><thead><tr><th>가</th><th>나</th></tr></thead>\n<tbody>\n<tr><td><code>1</code></td><td><strong>2</strong></td></tr>\n</tbody></table></div>'],
    ['표의 모자란 칸은 빈 칸', '| 가 | 나 |\n|---|---|\n| 1 |', '<div class="table-wrap"><table><thead><tr><th>가</th><th>나</th></tr></thead>\n<tbody>\n<tr><td>1</td><td></td></tr>\n</tbody></table></div>'],
    ['그림만 있는 문단', '![설명](images/install/a.png)', '<p class="figure"><img src="images/install/a.png" alt="설명" loading="lazy"></p>'],
    ['원시 HTML은 글자로', '<img src=x onerror=alert(1)>', '<p>&lt;img src=x onerror=alert(1)&gt;</p>'],
    ['한 줄 HTML 주석은 뺀다', '가\n<!-- 숨김 -->\n나', '<p>가\n나</p>'],
    ['site:skip 줄은 뺀다', '> 깃허브에서만 <!-- site:skip -->\n\n본문', '<p>본문</p>'],
    ['CRLF와 탭', '- 가\r\n\t- 나', '<ul>\n<li>가\n<ul>\n<li>나</li>\n</ul></li>\n</ul>'],
  ];
  for (const [name, md, want] of cases) assert.equal(mdToHtml(md).html, want, name);
});

test('mdToHtml: 제목과 제목 목록을 돌려준다', () => {
  const r = mdToHtml('# 안내 & 설명\n\n## 하나\n\n### 둘');
  assert.equal(r.title, '안내 &amp; 설명');
  assert.deepEqual(r.headings.map((h) => [h.level, h.id]), [[1, '안내-설명'], [2, '하나'], [3, '둘']]);
});
