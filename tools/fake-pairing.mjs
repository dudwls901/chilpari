// 가짜 칠판 QR 연결(학교 서버 pairClasses·pairStart·pairClaim)과 가짜 공개 학교 목록 (docs/spec-board-pairing.md 5-2, 8-2).
// 가짜 보드 서버(fake-board-server.mjs)가 doPost 앞에서 이 세 action을 여기로 보낸다. 실제 server/의 같은 함수(13장 2단계)가
// 들어온 뒤에도 앱 시험은 이 가짜의 계약 그대로 돈다(계약이 바뀌면 둘을 함께 고친다).
// 승인은 교사 폰 대신 관리 경로(/admin/approve)가 한다. 학교 이름·주소·토큰은 모두 가짜다. S·h·토큰은 기록하지 않는다.
import { createHash, randomInt } from 'node:crypto';

export const PAIR_ACTIONS = Object.freeze(['pairClasses', 'pairStart', 'pairClaim']);
export const PAIR_EXPIRES_SEC = 600; // 대기 10분
export const PAIR_DONE_KEEP_SEC = 120; // 승인·거절 뒤 2분
export const PAIR_START_LIMIT = 30; // 10분에 30건
export const PAIR_BAD_SECRET_LIMIT = 5;
const R_PATTERN = /^[A-Za-z0-9]{16}$/;
// 가짜 공개 학교 목록. url은 요청한 쪽에서 본 이 가짜 서버 주소(/exec)로 채운다.
export const FAKE_SCHOOLS = Object.freeze([
  { code: 'FAKE0001', name: '샘플중학교', region: 'OO교육청', kind: '중학교' },
  { code: 'FAKE0002', name: '샘플고등학교', region: 'OO교육청', kind: '고등학교' },
  { code: 'FAKE0003', name: '샘플중학교', region: 'XX교육청', kind: '중학교' },
  { code: 'FAKE0004', name: '가명초등학교', region: 'OO교육청', kind: '초등학교' },
]);

const R_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
// h = hex(SHA-256(S의 원본 32바이트)), S는 16진수 64자로 온다(설계 5-2a). 대문자도 받는다.
const hashOfSecret = (s) => createHash('sha256').update(Buffer.from(s.toLowerCase(), 'hex')).digest('hex');
const isHex64 = (v) => typeof v === 'string' && /^[0-9a-fA-F]{64}$/.test(v);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

// options: { token, nowMs: () => ms, classes: () => [{ grade, class }] }
export function createFakePairing({ token, nowMs, classes }) {
  let mode;
  let pairs; // r -> { h, check, grade, class, state, bad, expiresAtMs }
  let starts; // 시작 시각들(상한)
  let counts;

  function reset() {
    mode = { classes: 'roster', notReady: false, claimNotReady: false, claimBusy: 0, unsupported: false, directory: 'ok', directoryLimit: 20, expiresInSec: PAIR_EXPIRES_SEC, autoApprove: false };
    pairs = new Map();
    starts = [];
    counts = { classes: 0, start: 0, claim: 0, search: 0 };
  }
  reset();

  const newR = () => Array.from({ length: 16 }, () => R_CHARS[randomInt(R_CHARS.length)]).join('');
  const newCheck = () => String(randomInt(10000)).padStart(4, '0');

  function sweep() {
    const now = nowMs();
    for (const [r, p] of pairs) if (p.expiresAtMs <= now) pairs.delete(r);
  }

  // doPost action 하나. host는 기기에서 본 이 서버(승인 주소용).
  function handle(action, body, host) {
    if (mode.unsupported) return { ok: false, error: 'bad_request' }; // QR 연결을 모르는 이전 서버
    sweep();
    if (action === 'pairClasses') {
      counts.classes++;
      if (mode.classes === 'error') return { ok: false, error: 'server_error' };
      if (mode.classes === 'empty') return { ok: true, classes: [] };
      const list = classes().map((c) => ({ grade: c.grade, class: c.class })).sort((a, b) => a.grade - b.grade || a.class - b.class);
      return { ok: true, classes: list };
    }
    if (action === 'pairStart') {
      counts.start++;
      if (!isHex64(body.h)) return { ok: false, error: 'bad_request' };
      if (!isInt(body.grade, 1, 6) || !isInt(body.class, 1, 99)) return { ok: false, error: 'bad_class' };
      if (mode.notReady) return { ok: false, error: 'not_ready' };
      const now = nowMs();
      starts = starts.filter((t) => t > now - 600000);
      if (starts.length >= PAIR_START_LIMIT) return { ok: false, error: 'busy' };
      starts.push(now);
      const r = newR();
      const check = newCheck();
      pairs.set(r, { h: body.h.toLowerCase(), check, grade: body.grade, class: body.class, state: 'waiting', bad: 0, expiresAtMs: now + mode.expiresInSec * 1000 });
      return { ok: true, r, check, approveUrl: `http://${host}/exec?page=approve&r=${r}`, expiresInSec: mode.expiresInSec }; // QR에 그대로 넣는 전체 주소(5-2a)
    }
    if (action === 'pairClaim') {
      counts.claim++;
      const p = typeof body.r === 'string' && R_PATTERN.test(body.r) ? pairs.get(body.r) : undefined;
      if (!p) return { ok: false, error: 'not_found' };
      if (mode.claimBusy > 0) { mode.claimBusy--; return { ok: false, error: 'busy' }; } // 잠금 실패(5-2a): 칠판은 waiting처럼
      if (!isHex64(body.s) || hashOfSecret(body.s) !== p.h) {
        p.bad++;
        if (p.bad >= PAIR_BAD_SECRET_LIMIT) pairs.delete(body.r);
        return { ok: false, error: 'bad_secret' };
      }
      if (p.state === 'waiting' && mode.autoApprove) decide(body.r, 'approve');
      if (p.state === 'waiting') return { ok: true, state: 'waiting' };
      if (p.state === 'rejected') return { ok: true, state: 'rejected' };
      if (mode.claimNotReady) return { ok: false, error: 'not_ready' }; // 승인됐지만 토큰 평문 없음(5-2a)
      return { ok: true, state: 'approved', token, grade: p.grade, class: p.class };
    }
    return { ok: false, error: 'bad_request' };
  }

  // 교사 폰의 승인·거절 대신. r이 없으면 가장 최근의 대기 요청.
  function decide(r, decision) {
    sweep();
    const key = r ?? [...pairs].filter(([, p]) => p.state === 'waiting').map(([k]) => k).pop();
    const p = key === undefined ? undefined : pairs.get(key);
    if (!p || p.state !== 'waiting') return { ok: false, error: 'not_found' };
    if (decision !== 'approve' && decision !== 'reject') return { ok: false, error: 'bad_decision' };
    p.state = decision === 'approve' ? 'approved' : 'rejected';
    p.expiresAtMs = nowMs() + PAIR_DONE_KEEP_SEC * 1000;
    return { ok: true, decision, grade: p.grade, class: p.class, check: p.check };
  }

  // 관리 경로가 보는 요청 목록(h·S·토큰 없음)
  function list() {
    sweep();
    return [...pairs].map(([r, p]) => ({ r, check: p.check, grade: p.grade, class: p.class, state: p.state, bad: p.bad }));
  }

  // GET /directory?q=
  function search(q, host) {
    counts.search++;
    if (mode.directory === 'error') return { status: 500, body: { ok: false, error: 'server_error' } };
    if (q === null || q === undefined) return { status: 200, body: { ok: true, service: 'chilpari-directory' } }; // q 없이 부르면 서비스 확인
    const query = typeof q === 'string' ? q.trim() : '';
    if (query.length < 2 || query.length > 20) return { status: 200, body: { ok: false, error: 'bad_request' } };
    // 가짜만: 학교 코드(영문)로도 찾는다. 에뮬레이터의 `adb shell input text`가 한글을 칠 수 없어서다.
    const found = mode.directory === 'empty' ? [] : FAKE_SCHOOLS.filter((s) => s.name.includes(query) || s.code.toLowerCase().startsWith(query.toLowerCase()));
    const limit = mode.directoryLimit;
    const schools = found.slice(0, limit).map((s) => ({ ...s, url: `http://${host}/exec` }));
    return { status: 200, body: { ok: true, schools, more: found.length > limit } }; // more: 잘렸으면 true(8-2)
  }

  function setMode(m) {
    const ok = (m.classes === undefined || ['roster', 'empty', 'error'].includes(m.classes))
      && (m.directory === undefined || ['ok', 'empty', 'error'].includes(m.directory))
      && ['notReady', 'claimNotReady', 'unsupported', 'autoApprove'].every((k) => m[k] === undefined || typeof m[k] === 'boolean')
      && (m.claimBusy === undefined || isInt(m.claimBusy, 0, 100))
      && (m.expiresInSec === undefined || isInt(m.expiresInSec, 5, 3600))
      && (m.directoryLimit === undefined || isInt(m.directoryLimit, 1, 20));
    if (!ok) return null;
    for (const k of Object.keys(mode)) if (m[k] !== undefined) mode[k] = m[k];
    return { ...mode };
  }

  return { handle, decide, list, search, setMode, reset, counts: () => ({ ...counts }), mode: () => ({ ...mode }) };
}
