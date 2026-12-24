// 시트에 쓰는 글을 준비한다 (docs/spec-poc1.md 2장 "쓰기 규칙", 근거: docs/spike-sheet-text-write.md).
// 사용자가 넣은 글(보낸사람, 메시지, 장소, 이름)은 맨 앞에 작은따옴표를 붙여 setValues로 쓴다.
// 시트가 그 작은따옴표를 "글자로 취급" 표시로 쓰고 저장값에는 남기지 않아서, `=`로 시작하는 글도 수식이 되지 않는다.
// 빈 글은 붙이지 않는다.

export function toCellText(text) {
  const s = typeof text === 'string' ? text : '';
  return s === '' ? '' : "'" + s;
}
