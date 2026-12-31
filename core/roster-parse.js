// 명단 등록 창의 붙여넣기 파서와 교체 계획 (이슈 #16, docs/spec-poc1.md 8장). 환경에 의존하지 않는다.
//
// 파서(parseRosterText): 스프레드시트에서 복사해 붙인 글(탭으로 나뉨, 쉼표·공백도 모호하지 않으면 받는다)을
//   { number, name } 행으로 읽는다. 머리글·제목·합계 행은 건너뛰고(skipped), 번호 중복·빈 이름·번호 누락·번호 모양 오류는
//   문제(problems)로 알리고 등록 대상에서 뺀다. 파일 올리기(#17)도 같은 규칙을 쓸 수 있게, 파일에서 읽은 표는
//   줄 단위 글로 바꿔 parseRosterText에 넘기거나 rowsToText로 만들면 된다.
// 교체 계획(planReplace): 한 학급의 기존 행을 새 행으로 바꾸고 다른 학급의 행은 그대로 둔 새 시트 내용을 계산한다.
//
// 용어: 읽은 행 수(readCount) = 머리글·제목·합계·빈 줄을 뺀 자료 행. 등록할 행 수(registerCount) = 그중 문제가 없는 행.

import { toCellText } from './cell.js';

export const LIMITS = Object.freeze({
  MAX_GRADE: 3, // 학생 시트 학년은 1~3 (spec 2-1)
  MAX_CLASS: 99,
  MAX_NUMBER: 99, // 한 학급 번호 상한. 5자리 학번 해석은 파일 올리기(#17)에서 다룬다
  MAX_TEXT_LEN: 20000, // 붙여넣은 글의 최대 길이
});

// 머리글로 보는 낱말 (공백을 뺀 소문자로 비교)
const HEADER_WORDS = new Set(['번호', '번', '학번', '연번', '순번', '출석번호', 'no', 'no.', '번호순', '이름', '성명', '학생', '학생명', '학생이름', 'name']);
// 합계·요약 행의 낱말. 이름 자리에 올 수 없는 것만 둔다.
const SUMMARY_RE = /^(합계|총계|소계|총원|총인원|인원|인원수|계|남자|여자|남학생|여학생|total|sum)(\s*[:：]?\s*\d*\s*명?)?$/i;
const COUNT_RE = /^(총|합계)?\s*\d+\s*명$/; // '26명', '총 26명'
// 제목 행으로 보는 말: '2026학년도 1학년 3반 명렬표'
const TITLE_RE = /(명렬표|명단|출석부|학급|학년도|담임|\d\s*학년|\d\s*반)/;

const squash = (s) => (s == null ? '' : String(s)).replace(/\s+/g, ' ').trim();
const compact = (s) => (s == null ? '' : String(s)).replace(/\s+/g, '').toLowerCase();

const isHeaderCell = (c) => HEADER_WORDS.has(compact(c));
const isSummaryCell = (c) => {
  const s = squash(c);
  return s !== '' && (SUMMARY_RE.test(s) || COUNT_RE.test(s));
};

// 번호 칸: '3', '3번', '3.', 앞뒤 공백 허용. 숫자가 아니면 null
function numberOf(cell) {
  const m = squash(cell).match(/^(\d{1,6})\s*(번|\.)?$/);
  return m === null ? null : Number(m[1]);
}

// 한 줄을 칸으로 나눈다. 탭이 있으면 탭, 없고 쉼표가 있으면 쉼표, 아니면 공백.
// 공백 나눔은 '번호 이름' 순서(첫 낱말이 번호)일 때만 둘로 나눈다: 이름 안에 공백이 있을 수 있어서 나머지는 모두 이름이다.
function splitLine(line) {
  if (line.includes('\t')) return line.split('\t');
  if (line.includes(',')) return line.split(',');
  const trimmed = line.trim();
  const m = trimmed.match(/^(\S+)\s+(.+)$/);
  if (m !== null && (numberOf(m[1]) !== null || isHeaderCell(m[1]) || isSummaryCell(m[1]))) return [m[1], m[2]];
  return [trimmed];
}

// 줄 하나를 분류한다. { kind: 'blank' | 'header' | 'summary' | 'title' | 'row' | 'problem', ... }
function classifyLine(line) {
  if (line.trim() === '') return { kind: 'blank' };
  const whole = squash(line.replace(/[\t,]/g, ' '));
  const cells = splitLine(line).map(squash);
  const [c0 = '', c1 = ''] = cells;
  const n0 = numberOf(c0);

  // 합계: 첫 칸이 합계 낱말이거나, 첫 칸이 번호가 아니고 둘째 칸이 합계 낱말
  if (isSummaryCell(c0) || (n0 === null && isSummaryCell(c1)) || (cells.length === 1 && isSummaryCell(whole))) return { kind: 'summary' };
  // 머리글: 첫 칸이 번호가 아니고 첫·둘째 칸 중 하나가 머리글 낱말
  if (n0 === null && (isHeaderCell(c0) || isHeaderCell(c1))) return { kind: 'header' };

  // 번호가 먼저: [번호, 이름]
  if (n0 !== null) return numbered(n0, c1);
  // 이름이 먼저: [이름, 번호] (둘째 칸이 번호이고 첫 칸이 글자일 때)
  const n1 = numberOf(c1);
  if (c0 !== '' && n1 !== null) return numbered(n1, c0);
  // 번호가 없는 줄: 제목 같으면 건너뛰고, 아니면 번호 누락
  const text = c0 !== '' ? c0 : c1;
  if (text === '') return { kind: 'blank' }; // 탭만 있는 줄
  if (c0 !== '' && c1 === '' && TITLE_RE.test(c0)) return { kind: 'title' };
  if (TITLE_RE.test(whole) && cells.filter((c) => c !== '').length === 1) return { kind: 'title' };
  return { kind: 'problem', code: 'missing_number', name: text };
}

function numbered(number, name) {
  if (number < 1 || number > LIMITS.MAX_NUMBER) return { kind: 'problem', code: 'bad_number', number, name };
  if (name === '') return { kind: 'problem', code: 'empty_name', number, name: '' };
  return { kind: 'row', number, name };
}

const MESSAGES = {
  missing_number: (p) => `번호가 없습니다 (${p.name})`,
  empty_name: (p) => `${p.number}번의 이름이 비어 있습니다`,
  bad_number: (p) => `번호 ${p.number}은(는) 1~${LIMITS.MAX_NUMBER} 범위가 아닙니다`,
  duplicate_number: (p) => `${p.number}번이 ${p.count}줄에 겹칩니다 (이름: ${p.names.slice(0, 5).join(', ')}${p.names.length > 5 ? ' 외' : ''}). 모두 등록하지 않습니다`,
};

// 붙여넣은 글을 읽는다.
// 돌려주는 값: { rows, readCount, registerCount, problems, skipped, notices }
//   notices: 등록은 하지만 알려 줄 것 [{ code, line, number, message }] (공백·로마자·4글자 이상 이름)
//   rows: 등록할 행 [{ number, name, line }] (번호 오름차순)
//   problems: [{ code, line, message, ... }]  (code: missing_number, empty_name, bad_number, duplicate_number)
//   skipped: [{ line, reason }]  (reason: header, title, summary) 빈 줄은 세지도 알리지도 않는다
export function parseRosterText(text) {
  const source = typeof text === 'string' ? text.replace(/^﻿/, '') : '';
  const lines = source.split(/\r\n|\n|\r/);
  const data = []; // 자료 행: { line, number?, name, problem? }
  const skipped = [];
  lines.forEach((raw, i) => {
    const line = i + 1;
    const c = classifyLine(raw);
    if (c.kind === 'blank') return;
    if (c.kind === 'header' || c.kind === 'title' || c.kind === 'summary') {
      skipped.push({ line, reason: c.kind });
      return;
    }
    if (c.kind === 'problem') {
      data.push({ line, problem: { code: c.code, line, number: c.number == null ? null : c.number, name: c.name } });
      return;
    }
    data.push({ line, number: c.number, name: c.name });
  });

  // 번호 중복: 같은 번호가 둘 이상이면 전부 뺀다 (누가 맞는지 알 수 없다)
  const byNumber = new Map();
  for (const d of data) if (!d.problem) byNumber.set(d.number, [...(byNumber.get(d.number) || []), d]);
  const problems = data.filter((d) => d.problem).map((d) => d.problem);
  const dupLines = new Set();
  for (const [number, group] of byNumber) {
    if (group.length < 2) continue;
    group.forEach((g) => dupLines.add(g.line));
    problems.push({ code: 'duplicate_number', line: group[0].line, lines: group.map((g) => g.line), number, count: group.length, names: group.map((g) => g.name) });
  }
  const rows = data.filter((d) => !d.problem && !dupLines.has(d.line)).map((d) => ({ number: d.number, name: d.name, line: d.line })).sort((a, b) => a.number - b.number);
  problems.sort((a, b) => a.line - b.line);
  for (const p of problems) p.message = MESSAGES[p.code](p);
  return { rows, readCount: data.length, registerCount: rows.length, problems, skipped, notices: noticesFor(rows) };
}

// 등록은 하지만 눈으로 한 번 보면 좋은 이름 (이슈 #17). 등록할 행에서 빼지 않는다.
//   space_in_name: 이름 안에 공백이 있다(연속 공백은 하나로 줄여 등록한다)  latin_name: 로마자가 들어 있다(음성이 어색할 수 있다)
//   long_name: 한글 이름이 공백을 빼고 4글자 이상이다(복성 등일 수 있다. 길이 제한은 없다)
const NOTICE_MESSAGES = {
  space_in_name: (r) => `${r.number}번 이름에 공백이 있습니다 (공백 하나로 정리해 등록): ${r.name}`,
  latin_name: (r) => `${r.number}번 이름에 로마자가 있습니다 (음성이 어색할 수 있음): ${r.name}`,
  long_name: (r) => `${r.number}번 이름이 4글자 이상입니다 (그대로 등록): ${r.name}`,
};

function noticesFor(rows) {
  const notices = [];
  for (const r of rows) {
    const codes = [];
    if (r.name.includes(' ')) codes.push('space_in_name');
    if (/[A-Za-z]/.test(r.name)) codes.push('latin_name');
    else if (r.name.replace(/\s/g, '').length >= 4) codes.push('long_name');
    for (const code of codes) notices.push({ code, line: r.line, number: r.number, message: NOTICE_MESSAGES[code](r) });
  }
  return notices;
}

// 학년·반 검사. 글자로 온 숫자도 받는다. { ok: true, grade, class } 또는 { ok: false, error: 'bad_request' }
export function validateTarget(grade, klass) {
  const toInt = (v) => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null);
  const g = toInt(grade);
  const c = toInt(klass);
  if (g === null || g < 1 || g > LIMITS.MAX_GRADE || c === null || c < 1 || c > LIMITS.MAX_CLASS) return { ok: false, error: 'bad_request' };
  return { ok: true, grade: g, class: c };
}

// 파일에서 읽은 표(줄마다 칸 배열)를 붙여넣기와 같은 글로 바꾼다 (파일 올리기 #17에서 쓴다)
export function rowsToText(table) {
  return table.map((cells) => cells.map((c) => (c == null ? '' : String(c))).join('\t')).join('\n');
}

// 교체 계획. existingRows: 학생 시트의 머리글 아래 모든 줄(5칸), target: { grade, class }, newRows: [{ number, name }]
// 돌려주는 값:
//   rows: 시트 2행부터 쓸 새 내용(5칸씩). 다른 학급의 줄은 원래 순서 그대로, 바꾼 학급의 줄은 맨 뒤에 번호순.
//         빈 줄은 빠진다. 이름은 쓰기 규칙대로 작은따옴표를 붙인 글이다.
//   replaced: 바뀌는 기존 줄 수(그 학급의 숨긴 학생 포함), added: 새 줄 수, kept: 그대로 둔 다른 학급 줄 수
//   clearCount: 새 내용 뒤에 지워야 하는 남는 줄 수
export function planReplace(existingRows, target, newRows) {
  const isEmpty = (r) => r.every((v) => v === '' || v === null || v === undefined);
  const sameClass = (r) => asInt(r[0]) === target.grade && asInt(r[1]) === target.class;
  const others = [];
  let replaced = 0;
  for (const r of existingRows) {
    if (isEmpty(r)) continue;
    if (sameClass(r)) replaced++;
    else others.push(r);
  }
  const keep = others.map((r) => [r[0], r[1], r[2], nameCell(r[3]), r[4] == null ? '' : r[4]]);
  const added = [...newRows].sort((a, b) => a.number - b.number).map((r) => [target.grade, target.class, r.number, toCellText(r.name), 'Y']);
  const rows = [...keep, ...added];
  return { rows, replaced, added: added.length, kept: keep.length, clearCount: Math.max(existingRows.length - rows.length, 0) };
}

const asInt = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? v : null) : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null);

// 읽어 온 이름을 다시 쓸 글로: 시트가 접두 작은따옴표를 저장값에서 빼고 돌려주므로 다시 붙여야 같은 값이 된다
function nameCell(v) {
  if (v === '' || v === null || v === undefined) return '';
  return toCellText(String(v));
}
