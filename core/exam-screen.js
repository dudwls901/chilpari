// 시험 화면 2판 (2026-12-31 현장 요구, docs/design-board-pages.md 7장).
// 1920x1080 한 화면: 왼쪽 시간표(교시·과목·시간, 지금·다음 강조, 지난 것 흐리게) · 가운데 큰 시계·날짜·지킬 것·아래 안내 ·
// 오른쪽 이 칠판 반(재적·응시·결시, 결번, 결시생 학번·성명·사유).
// 화면 둘이 같은 모양을 쓴다: 학교 서버가 여는 칠판 화면(server/BoardPage.html)과, 네트워크가 없어 그 화면을 못 열 때
// 앱이 띄우는 오프라인 시험 화면(android assets offline-exam.html, tools/build-offline-exam.mjs가 만든다).
// 여기는 DOM이 없다: 그릴 모양(작은 나무 { t, c, x, k })과 스냅숏(앱·localStorage에 두는 마지막 값)만 만든다.
import { examView, examIsHome, boardExam, parseStoredExam, isActiveExam } from './exam-timetable.js';
import { attendanceView, parseStoredAttendance, boardAttendance } from './exam-attendance.js';

const pad = (n) => (n < 10 ? '0' : '') + n;
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];

// 기기 시계 → 'YYYYMMDD', 하루 중 분, 'HH:MM', '12월 31일 목요일'. 오프라인 화면은 이 기기 시계만 믿는다
export const localYmd = (d) => '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
export const localMinutes = (d) => d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
export const clockText = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
export const dateText = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일 ${DAYS[d.getDay()]}요일`;

// 그릴 모양 노드
const n = (t, c, x, k) => ({ t, c: c || '', x: x === undefined ? '' : String(x), k: k || [] });

// 시험 화면 모델. exam: boardInfo의 exam, att: boardInfo의 examAttendance(없으면 null), grade·klass: 이 칠판
// 돌려줌: null(시험 화면이 없다) 또는 { title, rangeText, head, rules: [글], footer, tt: 노드, cls: 노드, home }
export function examScreen(examIn, attIn, grade, klass, todayYmd, nowMin) {
  const v = examView(examIn, todayYmd, nowMin);
  if (!v) return null;
  // 왼쪽: 한 날짜를 크게
  const f = v.focusDay;
  const ttHead = n('div', 'xt-h', '', [n('b', '', f.today ? '오늘 시험' : '다음 시험 날'), n('span', '', `${f.md} (${f.dow})`)]);
  const rows = f.items.map((it) => {
    const p = it.time.split('–');
    return n('div', 'xr' + (it.state ? ' ' + it.state : ''), '', [
      n('div', 'xp', it.period + '교시'),
      n('div', 'xs', it.subject),
      n('div', 'xm', '', [n('span', '', p[0]), n('span', '', '~' + (p[1] || ''))]),
    ]);
  });
  const others = v.otherDays.length
    ? [n('div', 'xo', '', v.otherDays.slice(0, 4).map((d) => n('div', 'xo-r' + (d.past ? ' past' : ''), '', [n('b', '', `${d.md}(${d.dow})`), n('span', '', d.subjects)])))]
    : [];
  const tt = n('div', 'xt' + (f.items.length > 5 ? ' many' : ''), '', [ttHead, n('div', 'xrs', '', rows)].concat(others));
  // 오른쪽: 이 칠판 반
  const a = attendanceView(attIn, grade, klass);
  const clsHead = n('div', 'xc-h', '', [n('b', '', `${grade}학년 ${klass}반`), n('span', '', a.entered && a.savedText ? `응시 현황 · ${a.savedText} 넣음` : '응시 현황')]);
  let cls;
  if (!a.entered) {
    cls = n('div', 'xc', '', [clsHead, n('div', 'xc-empty', '', [n('b', '', '아직 넣지 않았습니다'), n('span', '', '담임 선생님이 이 칠판에서 넣습니다')])]);
  } else {
    const stat = (lab, val, cc) => n('div', 'xc-s' + (cc ? ' ' + cc : ''), '', [n('span', '', lab), n('b', '', val)]);
    const table = a.rows.length
      ? n('div', 'xc-t', '', [n('div', 'xc-tr xc-th', '', [n('span', '', '학번'), n('span', '', '성명'), n('span', '', '결시 사유')])]
        .concat(a.rows.slice(0, 12).map((r) => n('div', 'xc-tr', '', [n('span', '', r.id), n('span', '', r.name), n('span', '', r.reason)])))
        .concat(a.rows.length > 12 ? [n('div', 'xc-more', `외 ${a.rows.length - 12}명`)] : []))
      : n('div', 'xc-none', '결시생 없음');
    cls = n('div', 'xc' + (a.rows.length > 6 ? ' many' : ''), '', [
      clsHead,
      n('div', 'xc-ss', '', [stat('재적', a.enrolled), stat('응시', a.present, 'ok'), stat('결시', a.absentCount, a.absentCount ? 'bad' : '')]),
      n('div', 'xc-miss', '', [n('span', '', '결번'), n('b', '', a.missingText)]),
      table,
    ]);
  }
  // 가운데 지킬 것·아래 안내: 학교 전체 것이 먼저, 이 학년 것이 뒤(2027-01-01 결정). 두 가지가 다 있을 때만 작은 이름표를 붙인다
  const common = v.common || { rules: [], footer: '' };
  const groups = [{ label: '학교 전체', rules: common.rules || [] }, { label: `${grade}학년`, rules: v.rules || [] }].filter((g) => g.rules.length > 0);
  const both = groups.length > 1;
  const ruleGroups = groups.map((g) => ({ label: both ? g.label : '', rules: g.rules }));
  const footers = [common.footer || '', v.footer || ''].filter((x) => x !== '');
  const ruleCount = groups.reduce((sum, g) => sum + g.rules.length, 0);
  return { title: v.title, rangeText: v.rangeText, head: v.head, ruleGroups, ruleCount, footers, tt, cls, home: examIsHome(examIn, todayYmd, nowMin) };
}

// ---------- 스냅숏: 네트워크가 끊겨도 시험 화면을 그릴 마지막 값 ----------
// 웹: 이 칠판 localStorage(chilpari.board.exam). 앱: 다리 saveExamSnapshot으로 앱 전용 저장소(암호화, 백업 제외)에.
// 결시생 이름이 들어 있다: 학교 서버가 이 칠판에 준 그대로이고 운영자 쪽으로 가지 않는다(절대 규칙 2).
export const SNAPSHOT_KEY = 'chilpari.board.exam';
export const SNAPSHOT_MAX_CHARS = 16000;

// { v: 1, grade, class, ymd(받은 날, 서버의 오늘), exam, att, theme: { lay, mode }, savedAt } 의 글자. 시험이 없으면 null
export function makeSnapshot({ grade, klass, todayYmd, exam, att, theme, savedAt }) {
  const e = boardExam(parseStoredExam(exam), todayYmd);
  if (!e) return null;
  const a = att ? boardAttendance(parseStoredAttendance(att), todayYmd) : null;
  const th = theme && typeof theme === 'object' ? { lay: String(theme.lay || ''), mode: String(theme.mode || '') } : { lay: '', mode: '' };
  const text = JSON.stringify({ v: 1, grade, class: klass, ymd: todayYmd, exam: e, att: a && a.grade === grade && a['class'] === klass ? a : null, theme: th, savedAt: Math.floor(savedAt || 0) });
  return text.length > SNAPSHOT_MAX_CHARS ? null : text;
}

// 스냅숏 글자를 읽는다. grade·klass가 있으면 같은 반 것만. todayYmd(그리는 날)에 시험이 끝났으면 null.
// 응시 현황은 그리는 날과 같은 날 것만 남긴다(어제 결시생을 오늘 보이지 않게).
export function parseSnapshot(text, grade, klass, todayYmd) {
  if (typeof text !== 'string' || text.length > SNAPSHOT_MAX_CHARS) return null;
  let o;
  try { o = JSON.parse(text); } catch (e) { return null; }
  if (!o || typeof o !== 'object' || o.v !== 1 || !Number.isInteger(o.grade) || !Number.isInteger(o['class'])) return null;
  if ((grade !== undefined && grade !== null && o.grade !== grade) || (klass !== undefined && klass !== null && o['class'] !== klass)) return null;
  const exam = parseStoredExam(o.exam);
  if (!exam || exam.grade !== o.grade || !isActiveExam(exam, todayYmd)) return null;
  const att = o.att ? parseStoredAttendance(o.att) : null;
  const theme = o.theme && typeof o.theme === 'object' ? { lay: typeof o.theme.lay === 'string' ? o.theme.lay : '', mode: typeof o.theme.mode === 'string' ? o.theme.mode : '' } : { lay: '', mode: '' };
  return {
    grade: o.grade, class: o['class'], ymd: typeof o.ymd === 'string' ? o.ymd : '',
    exam: boardExam(exam, todayYmd), att: att && att.ymd === todayYmd && att.grade === o.grade && att['class'] === o['class'] ? boardAttendance(att, todayYmd) : null,
    theme, savedAt: Number.isFinite(o.savedAt) ? o.savedAt : 0,
  };
}

// 오프라인 표시 한 줄: '오프라인 · 12:40에 받은 내용' (savedAt이 없으면 '오프라인')
export function offlineText(savedAt) {
  if (!(savedAt > 0)) return '오프라인';
  return '오프라인 · ' + clockText(new Date(savedAt)) + '에 받은 내용';
}
