// 작은 XML 읽기 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseXml, decodeEntities, childrenOf, firstChild, joinedText, XML_LIMITS } from './xml-lite.js';

// [이름, 입력, 기대 글자]
const ENTITY_CASES = [
  ['기본 다섯 개', '&amp;&lt;&gt;&quot;&apos;', '&<>"\''],
  ['10진 문자 참조', '&#44032;', '가'],
  ['16진 문자 참조', '&#xAC00;&#xac01;', '가각'],
  ['없는 이름은 그대로 둔다', '&nbsp;x', '&nbsp;x'],
  ['범위 밖 문자 참조는 지운다', '&#xD800;&#x110000;a', 'a'],
  ['&amp;lt;는 한 번만 푼다', '&amp;lt;', '&lt;'],
];
for (const [name, input, expected] of ENTITY_CASES) test(`문자 참조: ${name}`, () => assert.equal(decodeEntities(input), expected));

test('요소·속성·글자·접두 떼기', () => {
  const root = parseXml('<?xml version="1.0"?>\n<x:a xmlns:x="u" r:id="rId1" name=\'한 글\'><x:b>글 &amp; 자</x:b><c/><c k="v"/></x:a>');
  assert.equal(root.name, 'a');
  assert.deepEqual(root.attrs, { x: 'u', id: 'rId1', name: '한 글' });
  assert.equal(firstChild(root, 'b').text, '글 & 자');
  assert.equal(childrenOf(root, 'c').length, 2);
  assert.equal(childrenOf(root, 'c')[1].attrs.k, 'v');
});

test('속성 값 안의 > 와 / 를 건너뛴다', () => {
  const root = parseXml('<a t="x>y" u="a/b"><b/></a>');
  assert.deepEqual(root.attrs, { t: 'x>y', u: 'a/b' });
  assert.equal(root.children.length, 1);
});

test('주석·CDATA·BOM', () => {
  const root = parseXml('﻿<a><!-- 무시 --><t><![CDATA[<b>&amp;</b>]]></t></a>');
  assert.equal(firstChild(root, 't').text, '<b>&amp;</b>');
});

test('공백만 있는 글자도 그대로 둔다 (xml:space="preserve")', () => {
  assert.equal(firstChild(parseXml('<a><t xml:space="preserve"> </t></a>'), 't').text, ' ');
});

test('joinedText: 조각난 글자를 잇고 skip한 요소는 건너뛴다', () => {
  const si = parseXml('<si><r><rPr><b/></rPr><t>별</t></r><r><t>하늘</t></r><rPh><t>흐름</t></rPh></si>');
  assert.equal(joinedText(si, 't', ['rPh']), '별하늘');
  assert.equal(joinedText(si, 't'), '별하늘흐름');
});

// [이름, 입력]
const BAD = [
  ['DOCTYPE(엔티티 부풀리기 방지)', '<!DOCTYPE a [<!ENTITY x "y">]><a/>'],
  ['태그가 맞지 않음', '<a><b></a></b>'],
  ['닫히지 않음', '<a><b></b>'],
  ['루트가 둘', '<a/><b/>'],
  ['루트가 없음', '<?xml version="1.0"?>'],
  ['주석이 닫히지 않음', '<a><!-- x</a>'],
  ['CDATA가 닫히지 않음', '<a><![CDATA[x</a>'],
  ['태그가 닫히지 않음', '<a'],
  ['닫는 태그만 있음', '</a>'],
];
for (const [name, input] of BAD) {
  test(`깨진 XML: ${name}`, () => assert.throws(() => parseXml(input), (e) => e.code === 'xml_broken'));
}

test('글자가 아닌 입력과 너무 큰 입력, 너무 깊은 입력을 거부한다', () => {
  assert.throws(() => parseXml(5), (e) => e.code === 'xml_broken');
  assert.throws(() => parseXml('<a>' + 'x'.repeat(XML_LIMITS.MAX_CHARS) + '</a>'), (e) => e.code === 'xml_broken');
  assert.throws(() => parseXml('<a>'.repeat(XML_LIMITS.MAX_DEPTH + 2) + '</a>'.repeat(XML_LIMITS.MAX_DEPTH + 2)), (e) => e.code === 'xml_broken');
});
