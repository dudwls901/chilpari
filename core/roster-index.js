// 학생 시트에서 읽은 행으로 학급·학생을 찾는다. 시트는 읽지 않는다(행을 인자로 받는다).
// 행: [학년, 반, 번호, 이름, 표시여부]. 시트가 숫자를 글자로 돌려주기도 하므로 둘 다 받는다.

const toInt = (v) => {
  if (typeof v === 'number') return Number.isInteger(v) ? v : null;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
};

// 표시여부: 비우면 Y. N이면 숨김
const isVisible = (v) => String(v ?? '').trim().toUpperCase() !== 'N';

// 행 하나를 읽는다. 학년·반·번호가 정수가 아니거나 이름이 비면 null (건너뛰는 행)
export function parseRosterRow(row) {
  const grade = toInt(row[0]);
  const klass = toInt(row[1]);
  const number = toInt(row[2]);
  const name = typeof row[3] === 'string' ? row[3].trim() : '';
  if (grade === null || klass === null || number === null || name === '') return null;
  return { grade, class: klass, number, name, visible: isVisible(row[4]) };
}

export function buildRosterIndex(rows) {
  const classes = new Set(); // '학년-반'
  const students = new Map(); // '학년-반-번호' → { name }
  for (const row of rows) {
    const r = parseRosterRow(row);
    if (r === null) continue; // 비었거나 깨진 행은 건너뛴다
    classes.add(`${r.grade}-${r.class}`);
    const key = `${r.grade}-${r.class}-${r.number}`;
    if (r.visible && !students.has(key)) students.set(key, { name: r.name }); // 번호가 겹치면 먼저 나온 행
  }
  return {
    hasClass: (grade, klass) => classes.has(`${grade}-${klass}`),
    findStudent: (grade, klass, number) => students.get(`${grade}-${klass}-${number}`) ?? null,
  };
}
