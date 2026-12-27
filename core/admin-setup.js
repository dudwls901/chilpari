// 학교 관리자 `처음 설정` 체크리스트 (이슈 #187, docs/design-admin-setup.md 2-1). 서버(server/SetupWizard.js)가 모은 사실로 항목과 다음 할 일을 정하는 순수 함수.
//
// 규칙
// - 사실(facts)은 참/거짓·개수·상태 이름뿐이다. 키·토큰·주소·학생 이름은 받지 않는다(학교 이름만 공개 값으로 받는다).
// - 항목 순서는 관리자 흐름(docs/admin-flow.md) 순서다. 다음 할 일은 끝나지 않은 첫 항목 하나다.
// - 선택 항목(교시 시간, NEIS 인증키, 서버 업데이트 준비)은 체크리스트가 끝났는지에 넣지 않는다.

import { apiStateDetail, USER_SETTINGS_URL } from './server-update.js';

export const STEP_IDS = Object.freeze(['sheets', 'webapp', 'roster', 'school', 'link']);

const WEBAPP_DETAIL = Object.freeze({
  ok: '이 시트의 웹앱이 최신 코드로 답합니다',
  none: '아직 배포하지 않았거나 주소를 모릅니다',
  old: '웹앱이 옛 코드로 배포돼 있습니다',
  unreachable: '알고 있는 웹앱 주소가 열리지 않습니다 (없어진 배포이거나 액세스 제한)',
});

// 웹앱 배포 절차 (처음 설정 창이 그대로 번호를 붙여 보인다). 구글 화면의 이름을 그대로 쓴다.
export const WEBAPP_DEPLOY_STEPS = Object.freeze([
  '시트 위쪽 메뉴 확장 프로그램 > Apps Script를 엽니다.',
  '오른쪽 위 배포 > 새 배포를 누릅니다. (이미 배포가 있으면 배포 > 배포 관리 > 연필 > 버전: 새 버전 > 배포. 웹앱 배포는 하나만 둡니다)',
  '유형 선택(톱니바퀴)에서 웹 앱을 고릅니다.',
  '다음 사용자 인증 정보로 실행: 나, 액세스 권한이 있는 사용자: 모든 사용자로 두고 배포를 누릅니다.',
  '권한을 물으면 액세스 승인 > 내 계정 > 고급 > (안전하지 않음)으로 이동 > 허용을 누릅니다.',
  '웹 앱 주소(https://script.google.com/로 시작하고 /exec로 끝남)를 복사해 아래 칸에 붙여 넣습니다.',
]);

const n = (v) => (Number.isInteger(v) && v > 0 ? v : 0);

// facts: { sheets: 'ok'|'missing'|'mismatch', mismatchSheets: ['학생'...], trigger: bool, webapp: 'ok'|'none'|'old'|'unreachable',
//          classes: int, students: int, directoryReady: bool, registered: bool, schoolName: string, neisSchool: bool,
//          teacherKey: bool, linkShown: bool, bells: bool, neisKey: bool }
// 결과: [{ id, title, done, detail }] (STEP_IDS 순서)
export function setupSteps(f) {
  const facts = f && typeof f === 'object' ? f : {};
  const sheetsDone = facts.sheets === 'ok' && facts.trigger === true;
  let sheetsDetail = '학생·호출 탭과 정리 작업(1시간마다)이 준비됐습니다';
  if (facts.sheets === 'mismatch') {
    const names = Array.isArray(facts.mismatchSheets) && facts.mismatchSheets.length > 0 ? facts.mismatchSheets.map((s) => `'${String(s)}'`).join(', ') : '어떤';
    sheetsDetail = `${names} 탭의 머리글이 칠팔이와 다릅니다. 그 탭 이름을 바꾸면(예: 학생_예전) 새로 만듭니다`;
  } else if (facts.sheets !== 'ok') sheetsDetail = '아직 없습니다 (단추를 누르면 만듭니다)';
  else if (facts.trigger !== true) sheetsDetail = '정리 작업(1시간마다)을 켜지 못했습니다. 구글 권한 승인을 마친 뒤 다시 눌러 주세요';

  const classes = n(facts.classes);
  const students = n(facts.students);
  const schoolName = typeof facts.schoolName === 'string' ? facts.schoolName.slice(0, 40) : '';
  let schoolDetail;
  if (facts.registered === true) schoolDetail = `${schoolName || '학교'} 등록됨${facts.neisSchool === true ? ' · 급식·학사일정 나옴' : ''}`;
  else if (facts.directoryReady !== true) schoolDetail = '공개 학교 목록 서비스가 준비 중입니다';
  else schoolDetail = '학교를 찾아 공개 학교 목록에 올립니다 (칠판이 학교 이름으로 이 서버를 찾습니다)';

  const linkDone = facts.teacherKey === true && facts.linkShown === true;
  return [
    { id: 'sheets', title: '시트 준비', done: sheetsDone, detail: sheetsDetail },
    { id: 'webapp', title: '웹앱 배포', done: facts.webapp === 'ok', detail: WEBAPP_DETAIL[facts.webapp] ?? WEBAPP_DETAIL.none },
    { id: 'roster', title: '학생 명단', done: students > 0, detail: students > 0 ? `${classes}개 학급, ${students}명` : '아직 없습니다' },
    { id: 'school', title: '학교 등록', done: facts.registered === true, detail: schoolDetail },
    { id: 'link', title: '교사용 링크', done: linkDone, detail: linkDone ? '만들었습니다 (다시 보려면 단추)' : '선생님들께 보낼 링크를 만듭니다' },
  ];
}

// 선택 항목: 하지 않아도 체크리스트는 끝난다
export function setupExtras(f) {
  const facts = f && typeof f === 'object' ? f : {};
  return [
    { id: 'bells', title: '교시 시간 (선택)', done: facts.bells === true, detail: facts.bells === true ? '저장됨' : '칠판에 지금 몇 교시인지 보입니다' },
    { id: 'neisKey', title: 'NEIS 인증키 (선택, 시간표용)', done: facts.neisKey === true, detail: facts.neisKey === true ? '저장됨 · 주간 시간표 나옴' : '급식·학사일정은 키 없이 나옵니다. 주간 시간표만 키가 필요합니다 (메뉴 `NEIS 인증키 넣기`)' },
    // 서버 업데이트 준비(이슈 #180, docs/design-server-update.md): 구글 Apps Script API 설정을 한 번 켠다. 켜지 않아도 칠팔이는 동작하고 서버 업데이트 메뉴만 못 쓴다.
    // updateApi: 마지막으로 확인한 상태('ok'|'user_disabled'|'project_disabled', 모르면 없음). 창의 [확인]이 다시 본다
    { id: 'serverUpdate', title: '서버 업데이트 준비 (선택)', done: facts.updateApi === 'ok', detail: apiStateDetail(facts.updateApi), link: facts.updateApi === 'ok' ? '' : USER_SETTINGS_URL },
  ];
}

// 다음 할 일: 끝나지 않은 첫 항목의 id, 모두 끝났으면 null
export function nextStep(steps) {
  const s = Array.isArray(steps) ? steps.find((x) => x && x.done !== true) : undefined;
  return s ? s.id : null;
}

// 시트를 열 때(onOpen, 단순 트리거) 알림을 띄울지. 단순 트리거는 트리거 목록·외부 요청을 못 쓰므로 시트 머리글과 Script Properties만 본다.
// facts: { sheets: 'ok'|..., registered: bool, teacherKey: bool }
export const needsSetupNotice = (f) => !(f && f.sheets === 'ok' && f.registered === true && f.teacherKey === true);

export const SETUP_NOTICE = Object.freeze({ title: '칠팔이 처음 설정', message: '처음이면 칠팔이 > 처음 설정을 누르세요. 남은 할 일을 차례로 안내합니다. 그림 안내는 칠팔이 > 도움말에 있습니다.' });
