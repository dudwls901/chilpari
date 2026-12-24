// 관리 함수를 실행해도 되는 사람인지 (docs/spec-poc1.md 5-4).
// 시트 편집자(소유자 포함)의 메일 목록에 실행자가 있어야 한다.
// 메일을 알 수 없으면(교사용 웹처럼 익명으로 들어온 경우) 거부한다.

const norm = (s) => (typeof s === 'string' ? s.trim().toLowerCase() : '');

export function isSheetEditor(activeEmail, editorEmails) {
  const email = norm(activeEmail);
  if (email === '') return false;
  return (editorEmails || []).some((e) => norm(e) === email);
}
