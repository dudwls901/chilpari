// 웹 보드(노트북 브라우저, ?page=board)의 칠판 QR 연결 흐름 (docs/spec-board-pairing.md 11장, 13장 5단계).
// 앱의 연결 화면(android PairingPresenter)과 같은 규칙을 웹 보드에 맞게 줄였다:
// - 웹 보드는 학교 서버가 연 페이지라 학교를 고르지 않는다. 학년·반은 숫자 단추(학년 1~6, 반 1~20)로 고른다
//   (pairClasses는 doPost 전용이라 화면에서 부르지 않는다, 설계 5-1·11장).
// - S는 화면이 crypto.getRandomValues로 만들고 h = SHA-256(S의 원본 32바이트)는 crypto.subtle로 만든다(설계 5-2a). 둘 다 인자(makeSecret)로 받는다.
// - 서버는 google.script.run의 pairStart(h, 학년, 반)·pairClaim(r, s)만 부른다(인자 call). 새 공개 함수는 없다.
// - 승인되면 받은 토큰·학년·반을 save로 넘긴다(화면이 연결 코드로 저장할 때와 같은 저장소·같은 모양으로 저장한다).
// - S·토큰은 이 흐름 안에만 있고 ui(화면이 그리는 값)에는 담지 않는다.
// 시계·타이머·난수·서버 호출은 모두 인자라 Node에서 표로 시험한다(core/board-pairing.test.js).
import { isRequestId, isCheck, normalizeHex64, WAIT_SEC, GRADE_MAX } from './pairing.js';

export const STEP = Object.freeze({ GRADE: 'grade', CLASS: 'class', QR: 'qr', CONNECTED: 'connected', FAILED: 'failed' });
export const QR_STATE = Object.freeze({ STARTING: 'starting', WAITING: 'waiting', BUSY: 'busy', REJECTED: 'rejected', TIMED_OUT: 'timed_out', SAVING: 'saving' });
export const FAILURE = Object.freeze({ UNREACHABLE: 'unreachable', UNSUPPORTED: 'unsupported', NOT_READY: 'not_ready', NO_CRYPTO: 'no_crypto' });

export const FALLBACK_GRADES = 6;
export const FALLBACK_CLASSES = 20;
export const CLAIM_INTERVAL_MS = 3000;
export const TICK_MS = 1000;
export const BUSY_RETRY_MS = 10000;
export const CONNECTED_SHOW_MS = 3000;
export const MAX_RENEWALS = 3; // 요청이 끝나면 새 QR로 저절로 바꾸는 최대 횟수(설계 3-1)
const URL_MAX = 2000;
const CLASS_RESULT_MAX = 99;

export const TEXT = Object.freeze({
  title: '칠판 연결',
  pickGrade: '이 칠판은 몇 학년인가요?',
  pickClass: (g) => `${g}학년 · 몇 반인가요?`,
  qrTitle: (g, c) => `${g}학년 ${c}반 · 선생님 폰의 교사용 웹에서 승인하세요`,
  checkLabel: '확인 숫자',
  qrGuide: '교사용 웹 맨 위에 뜬 요청의 숫자가 이 숫자와 같을 때만 승인하세요. 교사용 웹의 ‘칠판 QR 찍기’로 이 QR을 찍어도 됩니다.',
  remaining: (t) => `남은 시간 ${t}`,
  starting: '연결 요청을 만드는 중…',
  busy: '잠시 뒤 다시 시도하세요.',
  rejected: '연결이 거절됐습니다.',
  timedOut: '시간이 지났습니다.',
  saving: '연결하는 중…',
  connected: '연결됐습니다',
  connectedClass: (g, c) => `${g}학년 ${c}반`,
  failUnreachable: '학교 서버에 닿지 못했습니다. 잠시 뒤 다시 시도하세요. 학교 서버가 이전 버전이면 연결 코드로 연결하세요.',
  failUnsupported: '이 학교 서버는 QR 연결을 아직 지원하지 않습니다. 관리자에게 서버 업데이트를 요청하거나 연결 코드로 연결하세요.',
  failNotReady: "학교 관리자가 시트 메뉴에서 준비를 마쳐야 합니다('학교 등록'). 그 전에는 연결 코드로 연결하세요.",
  failNoCrypto: '이 브라우저에서는 QR 연결을 쓸 수 없습니다. 연결 코드로 연결하세요.',
  retry: '다시 요청',
  restart: '다시 시작',
  tryAgain: '다시 시도',
  backToGrades: '학년 다시 고르기',
  changeClass: '학년·반 바꾸기',
  useCode: '연결 코드로 연결',
  useQr: 'QR로 연결',
});

// 바이트(0~255) → 소문자 16진수
export function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (!Number.isInteger(b) || b < 0 || b > 255) throw new Error('바이트가 아닙니다');
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}

// 남은 초 → '9:42'
export function formatRemaining(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// 숫자 단추 목록
export function gradeChoices() {
  const out = [];
  for (let g = 1; g <= FALLBACK_GRADES; g++) out.push(g);
  return out;
}
export function classChoices() {
  const out = [];
  for (let c = 1; c <= FALLBACK_CLASSES; c++) out.push(c);
  return out;
}

// pairStart 응답 → { kind: 'ok', r, check, link, expiresInSec } | { kind: 'busy' | 'not_ready' | 'unsupported' }
export function readStart(res) {
  if (!res || typeof res !== 'object') return { kind: 'unsupported' };
  if (res.ok === true) {
    const link = typeof res.approveUrl === 'string' ? res.approveUrl : '';
    if (!isRequestId(res.r) || !isCheck(res.check) || link.length > URL_MAX || !/^https:\/\/\S+$/.test(link)) return { kind: 'unsupported' };
    const sec = Number.isInteger(res.expiresInSec) && res.expiresInSec > 0 && res.expiresInSec <= WAIT_SEC ? res.expiresInSec : WAIT_SEC;
    return { kind: 'ok', r: res.r, check: res.check, link, expiresInSec: sec };
  }
  if (res.error === 'busy') return { kind: 'busy' };
  if (res.error === 'not_ready') return { kind: 'not_ready' };
  return { kind: 'unsupported' }; // bad_request(이전 서버)·bad_class·server_error·모르는 응답
}

// pairClaim 응답 → { kind: 'waiting' | 'rejected' | 'expired' | 'not_ready' | 'unsupported' } | { kind: 'approved', token, grade, class }
// grade·klass: 요청에 실은 학년·반(응답 값이 없거나 범위 밖이면 이 값)
export function readClaim(res, grade, klass) {
  if (!res || typeof res !== 'object') return { kind: 'waiting' };
  if (res.ok === true) {
    if (res.state === 'waiting') return { kind: 'waiting' };
    if (res.state === 'rejected') return { kind: 'rejected' };
    if (res.state === 'approved') {
      const token = normalizeHex64(res.token);
      if (token === null) return { kind: 'unsupported' };
      const g = Number.isInteger(res.grade) && res.grade >= 1 && res.grade <= GRADE_MAX ? res.grade : grade;
      const c = Number.isInteger(res['class']) && res['class'] >= 1 && res['class'] <= CLASS_RESULT_MAX ? res['class'] : klass;
      return { kind: 'approved', token, grade: g, class: c };
    }
    return { kind: 'waiting' };
  }
  if (res.error === 'not_found' || res.error === 'bad_secret') return { kind: 'expired' };
  if (res.error === 'not_ready') return { kind: 'not_ready' };
  return { kind: 'waiting' }; // busy·server_error: 다음 차례에 다시 묻는다
}

// 흐름 하나. deps:
//   call(name, args, onOk, onFail)  name은 'pairStart' | 'pairClaim' (화면은 google.script.run으로 이어 준다)
//   schedule(ms, fn) → 취소 함수
//   now() → ms
//   makeSecret(done)  done(s, h): s·h는 16진수 64자. 만들 수 없으면 done(null, null)
//   save({ token, grade, class }) → 저장했으면 true (화면이 연결 코드 경로와 같은 저장소에 저장)
//   done()            연결됨 화면을 잠깐 보인 뒤 대기 화면으로
//   render(ui)        화면 다시 그리기. ui에는 S·토큰이 없다
export function createPairingFlow(deps) {
  let ui = { step: STEP.GRADE, grade: null, klass: null, qr: QR_STATE.STARTING, request: null, remainingSec: 0, failure: null, stored: true };
  let gen = 0;
  let secret = null;
  let renewals = 0;
  let disposed = false;
  let timers = [];

  const set = (patch) => {
    ui = Object.assign({}, ui, patch);
    if (!disposed) deps.render(ui);
  };

  const schedule = (mine, ms, task) => {
    if (disposed) return;
    let cancel = null;
    cancel = deps.schedule(ms, () => {
      timers = timers.filter((c) => c !== cancel);
      if (!disposed && mine === gen) task();
    });
    timers.push(cancel);
  };

  const cancelRequest = () => {
    gen++;
    secret = null;
    const list = timers;
    timers = [];
    for (const c of list) {
      try {
        if (typeof c === 'function') c();
      } catch (e) {
        // 이미 지난 타이머
      }
    }
  };

  const remaining = (req) => {
    const ms = req.expiresAt - deps.now();
    return ms <= 0 ? 0 : Math.ceil(ms / 1000);
  };

  const fail = (failure) => {
    cancelRequest();
    set({ step: STEP.FAILED, failure, request: null });
  };

  const newRequest = (resetRenewals) => {
    if (ui.grade === null || ui.klass === null) return;
    cancelRequest();
    if (resetRenewals) renewals = 0;
    const mine = gen;
    const grade = ui.grade;
    const klass = ui.klass;
    set({ step: STEP.QR, qr: QR_STATE.STARTING, request: null, remainingSec: 0, failure: null });
    let made = false;
    const onSecret = (s, h) => {
      if (made) return;
      made = true;
      if (disposed || mine !== gen) return;
      const sOk = normalizeHex64(s);
      const hOk = normalizeHex64(h);
      if (sOk === null || hOk === null) return fail(FAILURE.NO_CRYPTO);
      secret = sOk;
      deps.call('pairStart', [hOk, grade, klass], (res) => {
        if (disposed || mine !== gen) return;
        const out = readStart(res);
        if (out.kind === 'ok') {
          const request = { r: out.r, check: out.check, link: out.link, expiresAt: deps.now() + out.expiresInSec * 1000 };
          set({ qr: QR_STATE.WAITING, request, remainingSec: remaining(request) });
          schedule(mine, TICK_MS, () => tick(mine));
          schedule(mine, CLAIM_INTERVAL_MS, () => claim(mine));
        } else if (out.kind === 'busy') {
          set({ qr: QR_STATE.BUSY });
          schedule(mine, BUSY_RETRY_MS, () => newRequest(false));
        } else if (out.kind === 'not_ready') {
          fail(FAILURE.NOT_READY);
        } else {
          fail(FAILURE.UNSUPPORTED);
        }
      }, () => {
        if (disposed || mine !== gen) return;
        fail(FAILURE.UNREACHABLE);
      });
    };
    try {
      deps.makeSecret(onSecret);
    } catch (e) {
      onSecret(null, null);
    }
  };

  const expired = () => {
    if (renewals >= MAX_RENEWALS) {
      cancelRequest();
      set({ qr: QR_STATE.TIMED_OUT, request: null, remainingSec: 0 });
      return;
    }
    renewals++;
    newRequest(false);
  };

  const tick = (mine) => {
    if (mine !== gen || ui.qr !== QR_STATE.WAITING || !ui.request) return;
    const left = remaining(ui.request);
    if (left <= 0) return expired();
    if (left !== ui.remainingSec) set({ remainingSec: left });
    schedule(mine, TICK_MS, () => tick(mine));
  };

  const approved = (out) => {
    cancelRequest();
    const mine = gen;
    set({ qr: QR_STATE.SAVING, grade: out.grade, klass: out['class'] });
    let stored = false;
    try {
      stored = deps.save({ token: out.token, grade: out.grade, class: out['class'] }) === true;
    } catch (e) {
      stored = false;
    }
    set({ step: STEP.CONNECTED, request: null, stored });
    schedule(mine, CONNECTED_SHOW_MS, () => deps.done(stored));
  };

  const claim = (mine) => {
    if (mine !== gen || ui.qr !== QR_STATE.WAITING || !ui.request || secret === null) return;
    const grade = ui.grade;
    const klass = ui.klass;
    deps.call('pairClaim', [ui.request.r, secret], (res) => {
      if (disposed || mine !== gen || ui.qr !== QR_STATE.WAITING) return;
      const out = readClaim(res, grade, klass);
      if (out.kind === 'waiting') schedule(mine, CLAIM_INTERVAL_MS, () => claim(mine));
      else if (out.kind === 'rejected') {
        cancelRequest();
        set({ qr: QR_STATE.REJECTED, request: null });
      } else if (out.kind === 'expired') expired();
      else if (out.kind === 'not_ready') fail(FAILURE.NOT_READY);
      else if (out.kind === 'unsupported') fail(FAILURE.UNSUPPORTED);
      else approved(out);
    }, () => {
      // 잠깐 끊김: 다음 차례에 다시 묻는다
      if (disposed || mine !== gen || ui.qr !== QR_STATE.WAITING) return;
      schedule(mine, CLAIM_INTERVAL_MS, () => claim(mine));
    });
  };

  // 학년 고르기부터
  const start = () => {
    cancelRequest();
    set({ step: STEP.GRADE, grade: null, klass: null, qr: QR_STATE.STARTING, request: null, remainingSec: 0, failure: null, stored: true });
  };

  return {
    state: () => ui,
    start,
    pickGrade(g) {
      if (ui.step !== STEP.GRADE || !Number.isInteger(g) || g < 1 || g > FALLBACK_GRADES) return;
      set({ step: STEP.CLASS, grade: g, klass: null });
    },
    // 반을 누르면 바로 QR로 간다
    pickClass(c) {
      if (ui.step !== STEP.CLASS || !Number.isInteger(c) || c < 1 || c > FALLBACK_CLASSES) return;
      set({ klass: c });
      newRequest(true);
    },
    backToGrades() {
      if (ui.step !== STEP.CLASS) return;
      set({ step: STEP.GRADE, grade: null });
    },
    // [학년·반 바꾸기]: 진행 중인 요청을 버리고 학년부터
    changeClass() {
      if (ui.step !== STEP.QR && ui.step !== STEP.FAILED) return;
      start();
    },
    // 거절·시간 지남 뒤 [다시 요청]·[다시 시작], 실패 화면의 [다시 시도]
    retry() {
      if (ui.grade === null || ui.klass === null) return;
      if ((ui.step === STEP.QR && (ui.qr === QR_STATE.REJECTED || ui.qr === QR_STATE.TIMED_OUT)) || ui.step === STEP.FAILED) newRequest(true);
    },
    // 화면을 떠날 때(연결 코드로, 취소): 요청과 타이머를 버린다. 다시 쓰려면 start()
    stop() {
      cancelRequest();
    },
    dispose() {
      disposed = true;
      cancelRequest();
    },
  };
}
