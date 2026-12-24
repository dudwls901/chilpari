// 시트 스키마와 초기화 계획 (docs/spec-poc1.md 2장, 5-4).
// 시트는 읽지 않는다. 시트의 머리글 행을 인자로 받아 "무엇을 해야 하는지"만 돌려준다.
// 열 이름과 순서는 여기 한 곳에서만 정의한다.

export const SHEET_NAMES = Object.freeze({ STUDENTS: '학생', CALLS: '호출' });

export const STUDENT_COLUMNS = Object.freeze(['학년', '반', '번호', '이름', '표시여부']);

export const CALL_COLUMNS = Object.freeze([
  '순번', '호출ID', '생성시각', '만료시각', '보낸사람', '학년', '반', '유형',
  '번호', '이름', '메시지', '장소', '상태', '수신시각', '표시시각', '표시상태',
]);

const COLUMNS_BY_SHEET = Object.freeze({
  [SHEET_NAMES.STUDENTS]: STUDENT_COLUMNS,
  [SHEET_NAMES.CALLS]: CALL_COLUMNS,
});

// 시트 이름과 열 이름으로 열 번호(0부터)를 찾는다. 없으면 오류를 던진다(코드 실수를 빨리 잡기 위해).
export function columnIndex(sheetName, columnName) {
  const columns = COLUMNS_BY_SHEET[sheetName];
  if (!columns) throw new Error(`알 수 없는 시트: ${sheetName}`);
  const i = columns.indexOf(columnName);
  if (i < 0) throw new Error(`${sheetName} 시트에 '${columnName}' 열이 없습니다`);
  return i;
}

// 머리글 행 뒤쪽의 빈 칸을 지운다 (시트에서 읽으면 빈 칸이 붙어 오는 경우가 있다).
function trimTrailingEmpty(row) {
  const cells = (row || []).map((c) => (c === null || c === undefined ? '' : String(c).trim()));
  while (cells.length > 0 && cells[cells.length - 1] === '') cells.pop();
  return cells;
}

// existing: { '학생': 머리글 행(배열) 또는 null(시트 없음), '호출': ... }
// 돌려주는 값: 시트마다 { sheet, action, columns, textColumns, problems }
//   action
//     'create'   시트가 없다 → 만들고 머리글을 쓴다
//     'header'   시트는 있는데 머리글이 비어 있다 → 머리글을 쓴다
//     'ok'       머리글이 스키마와 같다 → 아무것도 바꾸지 않는다
//     'mismatch' 머리글이 다르다 → 건드리지 않고 무엇이 다른지 알린다 (데이터를 지우지 않는다)
//   textColumns: 텍스트 서식으로 맞출 열 수 (모든 열을 텍스트로 둬서 '1-2'가 날짜로, '01'이 숫자로 바뀌는 것을 막는다. 수식 방지는 이것만으로 되지 않는다. 아래 참고)
//   참고: 사람이 시트에 직접 입력하면 텍스트 서식이어도 '=1+1'이 계산된다(2026-12-11 확인). 스크립트가 쓸 때의 동작은 이슈 #10에서 실험으로 확인한다
export function planInit(existing) {
  return Object.values(SHEET_NAMES).map((sheet) => {
    const columns = COLUMNS_BY_SHEET[sheet];
    const base = { sheet, columns, textColumns: columns.length, problems: [] };
    const header = existing ? existing[sheet] : undefined;
    if (header === null || header === undefined) return { ...base, action: 'create' };

    const cells = trimTrailingEmpty(header);
    if (cells.length === 0) return { ...base, action: 'header' };

    const problems = [];
    const len = Math.max(cells.length, columns.length);
    for (let i = 0; i < len; i++) {
      if (cells[i] !== columns[i]) {
        problems.push({ column: i + 1, expected: columns[i] ?? '(없음)', actual: cells[i] ?? '(없음)' });
      }
    }
    return problems.length === 0 ? { ...base, action: 'ok' } : { ...base, action: 'mismatch', problems };
  });
}

// 계획을 사람이 읽을 한국어 문장으로 (메뉴 실행 뒤 안내창에 쓴다)
export function describePlan(plan) {
  return plan
    .map((p) => {
      if (p.action === 'create') return `'${p.sheet}' 시트를 만들었습니다.`;
      if (p.action === 'header') return `'${p.sheet}' 시트의 머리글을 채웠습니다.`;
      if (p.action === 'ok') return `'${p.sheet}' 시트는 이미 맞습니다.`;
      const first = p.problems[0];
      return `'${p.sheet}' 시트의 머리글이 다릅니다 (${first.column}번째 열: '${first.expected}'이어야 하는데 '${first.actual}'). 건드리지 않았습니다.`;
    })
    .join('\n');
}
