// 음성 점검 도구(Android, #73)의 시험 문장 픽스처가 core/tts-text.js의 buildSpeech와 같은지 확인한다.
// Kotlin 쪽 시험(CheckSentencesTest)이 같은 파일을 읽어 자기 규칙과 대조한다. 이름은 모두 가명이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSpeech } from '../core/tts-text.js';

const fixture = JSON.parse(readFileSync(new URL('../android/app/src/test/resources/voicecheck/voice-check-sentences.json', import.meta.url), 'utf8'));

test('픽스처의 모든 사례가 buildSpeech와 같다', () => {
  assert.ok(fixture.cases.length >= 8);
  for (const c of fixture.cases) {
    const text = buildSpeech({ type: c.type, number: c.number, name: c.name, message: '', place: c.place }, c.grade, c.klass, {});
    assert.equal(c.expected, text, c.id);
  }
});

test('이름은 core/pseudonym.js의 가명 성 글자로 시작한다', () => {
  const src = readFileSync(new URL('../core/pseudonym.js', import.meta.url), 'utf8');
  const family = [...src.match(/const FAMILY = \[([^\]]*)\]/)[1].matchAll(/'(.)'/g)].map((m) => m[1]);
  for (const c of fixture.cases.filter((x) => x.name)) assert.ok(family.includes(c.name[0]), c.id);
});
