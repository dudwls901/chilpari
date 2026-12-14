// 학급 목록과 한 학급의 학생 목록 (docs/spec-poc1.md 5장 listClasses, listStudents).
// 시트는 읽지 않는다. 학생 시트의 행([학년, 반, 번호, 이름, 표시여부])을 인자로 받는다.
// 깨진 행을 건너뛰는 규칙, 번호가 겹칠 때 먼저 나온 행을 쓰는 규칙, 표시여부 규칙은 roster-index.js와 같다.
import { parseRosterRow } from './roster-index.js';

// listStudents의 인자 검사: 학년·반은 1 이상의 정수(글자로 온 숫자도 받는다). 아니면 bad_request.
export function validateClassArgs(grade, klass) {
  const toInt = (v) => (typeof v === 'number' && Number.isInteger(v) ? v : typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v.trim()) : null);
  const g = toInt(grade);
  const c = toInt(klass);
  if (g === null || g < 1 || c === null || c < 1) return { ok: false, error: 'bad_request' };
  return { ok: true, grade: g, class: c };
}

// 학급 목록: 학년·반 순. count는 화면에 보이는(표시여부 N이 아닌) 학생 수.
// 숨긴 학생만 있는 학급도 목록에 넣는다(보낼 수 있는 학급 판정 hasClass와 같게 하려고).
export function buildClassList(rows) {
  const classes = new Map(); // '학년-반' → { grade, class, numbers: Set }
  for (const row of rows) {
    const r = parseRosterRow(row);
    if (r === null) continue;
    const key = `${r.grade}-${r.class}`;
    if (!classes.has(key)) classes.set(key, { grade: r.grade, class: r.class, numbers: new Set() });
    if (r.visible) classes.get(key).numbers.add(r.number);
  }
  return [...classes.values()]
    .sort((a, b) => a.grade - b.grade || a.class - b.class)
    .map((c) => ({ grade: c.grade, class: c.class, count: c.numbers.size }));
}

// 한 학급의 학생 목록: 표시여부 N 제외, 번호 순. 학급이 시트에 없으면 null.
export function buildStudentList(rows, grade, klass) {
  let found = false;
  const byNumber = new Map();
  for (const row of rows) {
    const r = parseRosterRow(row);
    if (r === null || r.grade !== grade || r.class !== klass) continue;
    found = true;
    if (r.visible && !byNumber.has(r.number)) byNumber.set(r.number, { number: r.number, name: r.name });
  }
  if (!found) return null;
  return [...byNumber.values()].sort((a, b) => a.number - b.number);
}
