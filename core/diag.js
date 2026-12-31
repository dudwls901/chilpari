// 웹 보드 진단(B4)의 기록과 리포트 (docs/spec-poc1.md 7장, docs/decisions.md '보드 진단값').
// 진단값은 서버로 보내지 않고 보드 화면 안에서만 쓴다. 상태는 바꾸지 않고 새 객체를 돌려준다.
//
// 규칙
// - 리포트에는 정해 둔 항목만 넣는다(허용 목록). 연결 코드·토큰·학생 이름·메시지·장소는 기록에도 리포트에도 들어가지 않는다.
//   호출은 ID의 앞 8자만 남긴다. 오류는 영문 소문자 코드(bad_token 등)만 남기고 그 밖의 글은 "unknown"으로 바꾼다.
// - 응답 시간은 최근 20번만 기억한다.
import { formatClockSeconds } from './board-ui.js';
import { PAGE_NEEDS_API_VERSION, SERVER_UPDATE_TEXT } from './version.js';

export const MAX_SAMPLES = 20;

export function createDiag() {
  return { samples: [], okCount: 0, failCount: 0, lastOk: null, lastFail: null, lastCallId: null };
}

const safeError = (e) => (typeof e === 'string' && /^[a-z_]{1,30}$/.test(e) ? e : 'unknown');

// 폴링 한 번의 결과를 기록한다. at: 끝난 시각(ms), ms: 걸린 시간, ok: 성공 여부, error: 실패 코드(네트워크 실패는 'network')
export function recordPoll(diag, { ok, at, ms, error }) {
  const duration = Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : null;
  const samples = duration === null ? diag.samples : [...diag.samples, duration].slice(-MAX_SAMPLES);
  if (ok) return { ...diag, samples, okCount: diag.okCount + 1, lastOk: { at, ms: duration } };
  return { ...diag, samples, failCount: diag.failCount + 1, lastFail: { at, error: safeError(error) } };
}

// 마지막으로 받은 호출. ID의 앞 8자만 남긴다.
export function recordCall(diag, id) {
  return typeof id === 'string' && id ? { ...diag, lastCallId: id.slice(0, 8) } : diag;
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)}초`;
const clock = (ms) => formatClockSeconds(new Date(ms));

// 응답 시간 통계: { count, avg, max } (기록이 없으면 count 0)
export function responseStats(diag) {
  const s = diag.samples;
  if (s.length === 0) return { count: 0, avg: null, max: null };
  return { count: s.length, avg: s.reduce((a, b) => a + b, 0) / s.length, max: Math.max(...s) };
}

// 시간표를 어느 키로 가져왔나 (2026-12-31 결정, core/neis.js TIMETABLE_SOURCES)
const SOURCE_TEXT = { school: '학교 인증키로 가져옴', operator: '개발자 공용 키로 가져옴' };
const sourceSuffix = (t) => (Object.prototype.hasOwnProperty.call(SOURCE_TEXT, t.source) ? ` (${SOURCE_TEXT[t.source]})` : '');

// 시간표 상태 한 줄 (이슈 #93). t: { status, code, source? } 또는 null(아직 받지 못했거나 NEIS 설정이 없다)
export function timetableLabel(t) {
  if (!t || typeof t !== 'object') return '확인 못 함 (NEIS 설정이 없거나 아직 받지 못함)';
  switch (t.status) {
    case 'ok': return `표시 중${sourceSuffix(t)}`;
    case 'empty': return `내용 없음 (이번 주 데이터 없음)${sourceSuffix(t)}`;
    case 'unsupported': return '학교급 미지원';
    case 'none': return '설정 없음 (학년·반 확인 불가)';
    case 'no_key': return '학교 등록 필요 (시트 메뉴 `처음 설정`의 학교 등록. 인증키는 보통 필요 없음)';
    case 'error': return `오류${typeof t.code === 'string' && /^(INFO|ERROR)-\d{3}$/.test(t.code) ? ` (${t.code})` : ''}`;
    default: return '확인 못 함 (NEIS 설정이 없거나 아직 받지 못함)';
  }
}

// env: { now(ms), grade, klass, connected(bool), failures, soundOn, hasSynth, voiceLang(없으면 null), info(infoOutcome 결과, 없으면 확인 전), timetable(선택) } — 이 항목만 읽는다
const PART_TEXT = { ok: '있음', empty: '자료 없음', error: '오류' };
// 급식·학사일정 한 줄 (이슈 #92). state: core/neis.js infoOutcome의 결과 (없으면 아직 확인 전). 토큰·키·학교 정보는 받지도 쓰지도 않는다.
export function infoDiagText(state) {
  const kind = state && typeof state === 'object' ? state.kind : null;
  if (kind === 'shown') return '표시 중';
  if (kind === 'not_configured') return '서버에 학교 설정 없음 (시트 메뉴 `처음 설정`의 학교 등록)';
  if (kind === 'server_error') return `서버가 오류 응답 (${safeError(state.code)})`;
  if (kind === 'network') return '요청 실패 (통신)';
  if (kind === 'no_token') return '토큰 없음 (연결 코드를 확인)';
  if (kind === 'empty') return `받았으나 오늘 표시할 내용 없음 (급식 ${PART_TEXT[state.meals] || '?'}, 일정 ${PART_TEXT[state.events] || '?'})`;
  return '아직 확인 전';
}

// 학교 서버 API 버전 한 줄 (docs/design-auto-update.md 6장). api: 성공 응답의 apiVersion(core/version.js serverApiOf), 아직 받지 못했으면 null.
// 서버가 이 화면보다 낮으면 업데이트 안내를 붙인다. 진단 화면에만 보인다(학생 앞 화면에는 띄우지 않는다).
export function serverApiLine(api, need = PAGE_NEEDS_API_VERSION) {
  if (!Number.isInteger(api) || api < 0) return '학교 서버 버전: 확인 전';
  if (api < need) return `학교 서버 버전: API ${api} (이 화면은 ${need} 이상 필요). ${SERVER_UPDATE_TEXT}`;
  return `학교 서버 버전: API ${api}`;
}

// 화면 코드 한 줄 (docs/design-auto-update.md 7장 2단계). screen: 껍데기가 둔 window.chilpariScreen { source, reason, version }.
// 이유는 고정 문구로만 바꾼다(받은 글을 그대로 보이지 않는다).
const SCREEN_REASONS = {
  off: '관리자가 자동 업데이트를 끔', no_key: '서명 공개키 없음', no_crypto: '이 기기에서 서명 확인 불가', no_storage: '기기 저장소 막힘',
  config: '설정 오류', timeout: '시간 초과', fetch_manifest: '공개 페이지에 닿지 못함', fetch_bundle: '공개 페이지에 닿지 못함',
  signature: '서명 불일치', older_than_builtin: '공개 페이지가 더 오래됨', crashed_before: '이전에 깨진 화면이라 건너뜀',
};
export function screenLine(screen) {
  if (!screen || typeof screen !== 'object') return '화면 코드: 확인 전';
  const version = typeof screen.version === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(screen.version) ? screen.version : '?';
  if (screen.source === 'remote') return `화면 코드: 공개 페이지 ${version}`;
  if (screen.source === 'builtin') return `화면 코드: 학교 서버 내장본 ${version} (${Object.prototype.hasOwnProperty.call(SCREEN_REASONS, screen.reason) ? SCREEN_REASONS[screen.reason] : '확인 실패'})`;
  return '화면 코드: 확인 전';
}

export function buildReport(diag, env) {
  const stats = responseStats(diag);
  const lines = [
    '칠팔이 웹 보드 진단 리포트',
    `시각: ${clock(env.now)}`,
    `반: ${Number.isInteger(env.grade) && Number.isInteger(env.klass) ? `${env.grade}학년 ${env.klass}반` : '설정 없음'}`,
    `연결: ${env.connected ? '연결됨' : '끊김'} (연속 실패 ${Number.isInteger(env.failures) ? env.failures : 0}번)`,
    `마지막 성공: ${diag.lastOk ? `${clock(diag.lastOk.at)}${diag.lastOk.ms === null ? '' : `, 응답 ${seconds(diag.lastOk.ms)}`}` : '없음'}`,
    `마지막 실패: ${diag.lastFail ? `${clock(diag.lastFail.at)}, ${diag.lastFail.error}` : '없음'}`,
    `응답 시간(최근 ${stats.count}번): ${stats.count === 0 ? '기록 없음' : `평균 ${seconds(stats.avg)}, 최대 ${seconds(stats.max)}`}`,
    `폴링 횟수: 성공 ${diag.okCount}번, 실패 ${diag.failCount}번`,
    `마지막 수신 호출ID: ${diag.lastCallId == null ? '없음' : diag.lastCallId}`,
    `소리: ${env.soundOn ? '켜짐' : '꺼짐 ([시작하기]를 누르기 전)'}`,
    `음성 엔진: ${env.hasSynth ? '있음' : '없음'}`,
    `한국어 기기 음성: ${env.voiceLang ? `있음 (${/^[A-Za-z_-]{2,12}$/.test(env.voiceLang) ? env.voiceLang : '?'})` : '없음 (알림음만 낸다)'}`,
    `급식·일정: ${infoDiagText(env.info)}`,
  ];
  if ('timetable' in env) lines.push(`시간표: ${timetableLabel(env.timetable)}`);
  if ('serverApi' in env) lines.push(serverApiLine(env.serverApi));
  if ('screen' in env) lines.push(screenLine(env.screen));
  return lines.join('\n');
}
