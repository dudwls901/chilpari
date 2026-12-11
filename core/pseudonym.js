// 가명 명단 만들기 (이슈 #8). 시트는 읽지 않는다. 학급 수와 학급당 인원으로 가명 학생 목록을 만든다.
//
// 실제 학생과 이름이 겹치지 않게 한다: 성 자리에 실제 성씨로 쓰이지 않는 글자(별, 봄, 숲 …)만 쓴다.
// 이름 부분은 보통 이름에 쓰는 글자(받침 포함)라서 음성 발음 시험에도 쓸 수 있다.
// 무작위는 seed로 정한다. 같은 seed면 같은 명단이 나온다(시험용). 서버는 시각을 seed로 준다.

export const LIMITS = Object.freeze({
  MAX_CLASSES: 60, // 제안: 한 학교에 이보다 많은 학급은 시험용으로 쓰지 않는다
  MAX_PER_CLASS: 45,
  GRADES: 3,
  DEFAULT_CLASSES: 23,
  DEFAULT_PER_CLASS: 26,
});

// 실제 성씨로 쓰이지 않는 글자
const FAMILY = ['별', '봄', '솔', '숲', '샘', '꿈', '들', '해', '달', '잎', '벼', '쑥', '눈', '꽃', '솜', '밤', '틈', '뫼'];
// 이름 첫 글자 / 둘째 글자 (받침 있는 글자와 없는 글자를 섞는다)
const GIVEN_1 = ['하', '서', '지', '민', '도', '예', '주', '수', '현', '유', '재', '태', '은', '소', '시', '아', '채', '건', '율', '린'];
const GIVEN_2 = ['율', '윤', '진', '빈', '준', '솔', '람', '결', '찬', '혁', '훈', '언', '연', '안', '온', '늘', '봄', '영', '원', '우'];

// 숫자만 있는 글이면 정수로, 비어 있으면 기본값, 그 밖이면 null
export function parseCount(text, defaultValue) {
  const s = typeof text === 'string' ? text.trim() : '';
  if (s === '') return defaultValue;
  return /^\d+$/.test(s) ? Number(s) : null;
}

// 학급을 학년에 나눈다. 23학급이면 8, 8, 7. 앞 학년이 하나씩 더 가진다.
function layoutClasses(classCount) {
  const base = Math.floor(classCount / LIMITS.GRADES);
  const extra = classCount % LIMITS.GRADES;
  const classes = [];
  for (let grade = 1; grade <= LIMITS.GRADES; grade++) {
    const n = base + (grade <= extra ? 1 : 0);
    for (let c = 1; c <= n; c++) classes.push({ grade, class: c });
  }
  return classes;
}

// 입력을 검사한다. 성공: { ok: true, total, classes } / 실패: { ok: false, error }
export function planRoster({ classCount, perClass }) {
  const isCount = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;
  if (!isCount(classCount, LIMITS.MAX_CLASSES)) return { ok: false, error: `학급 수는 1~${LIMITS.MAX_CLASSES} 사이의 숫자여야 합니다.` };
  if (!isCount(perClass, LIMITS.MAX_PER_CLASS)) return { ok: false, error: `학급당 인원은 1~${LIMITS.MAX_PER_CLASS} 사이의 숫자여야 합니다.` };
  return { ok: true, total: classCount * perClass, classes: layoutClasses(classCount) };
}

// 같은 seed면 같은 값이 나오는 작은 난수 생성기 (mulberry32)
function makeRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 학생 목록을 만든다. 각 항목: { grade, class, number, name, visible }
// 한 학급 안에서 이름이 겹치지 않는다. 입력이 올바르지 않으면 오류를 던진다(먼저 planRoster로 검사한다).
export function generateRoster({ classCount, perClass, seed }) {
  const plan = planRoster({ classCount, perClass });
  if (!plan.ok) throw new Error(plan.error);
  const random = makeRandom(Number.isInteger(seed) ? seed : 0);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const rows = [];
  for (const { grade, class: klass } of plan.classes) {
    const used = new Set();
    for (let number = 1; number <= perClass; number++) {
      let name;
      do {
        name = pick(FAMILY) + pick(GIVEN_1) + pick(GIVEN_2);
      } while (used.has(name));
      used.add(name);
      rows.push({ grade, class: klass, number, name, visible: 'Y' });
    }
  }
  return rows;
}
