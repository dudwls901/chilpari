// 시험: 학교 서버가 받아 실행하는 기능 코드
function handle(e, api) {
  return 'remote logic v1 | props=' + (typeof api.PropertiesService.getScriptProperties === 'function') + ' | param=' + (e && e.parameter && e.parameter.x || '');
}
