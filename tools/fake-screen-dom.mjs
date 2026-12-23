// 시험용 가짜 문서: 보드·교사용 화면 껍데기(core/screen-update.js boot)가 쓰는 DOM만 흉내 낸다.
// head: [내장본 스타일, 가림 스타일(chilpari-wait)], body: [화면 틀..., 표시(chilpari-screen-end), 실행되지 않는 글..., 그 밖의 것...]
// onScript(text): 껍데기가 <script>를 넣을 때(=브라우저라면 실행할 때) 부른다.
export function fakeScreenDom({ markup = ['(내장본 틀 1)', '(내장본 틀 2)'], inert = [], extraBody = ['(서버가 끼워 주는 값)', '(껍데기)'], onScript = () => {} } = {}) {
  const make = (tagName, props = {}) => ({ tagName, id: '', textContent: '', parentNode: null, ...props });
  const container = (name) => {
    const kids = [];
    const c = {
      name,
      kids,
      get firstChild() {
        return kids[0] ?? null;
      },
      removeChild(el) {
        const i = kids.indexOf(el);
        if (i < 0) throw new Error(`${name}에 없는 것을 지움`);
        kids.splice(i, 1);
        el.parentNode = null;
        return el;
      },
      insertBefore(el, ref) {
        const i = kids.indexOf(ref);
        if (i < 0) throw new Error(`${name}에 없는 기준`);
        kids.splice(i, 0, el);
        el.parentNode = c;
        return el;
      },
      appendChild(el) {
        kids.push(el);
        el.parentNode = c;
        if (el.tagName === 'SCRIPT') onScript(el.textContent);
        return el;
      },
      insertAdjacentHTML(pos, html) {
        if (pos !== 'afterbegin') throw new Error(pos);
        const el = make('#html', { html });
        kids.unshift(el);
        el.parentNode = c;
      },
    };
    return c;
  };
  const head = container('head');
  const body = container('body');
  const style = make('STYLE', { textContent: '(내장본 스타일)' });
  const wait = make('STYLE', { id: 'chilpari-wait' });
  head.appendChild(style);
  head.appendChild(wait);
  Object.defineProperty(wait, 'previousElementSibling', { get: () => head.kids[head.kids.indexOf(wait) - 1] ?? null });
  for (const m of markup) body.appendChild(make('#markup', { html: m }));
  const end = make('TEMPLATE', { id: 'chilpari-screen-end' });
  body.appendChild(end);
  const inertEls = inert.map((x) => make('SCRIPT-INERT', { textContent: x.textContent, part: x.part }));
  for (const el of inertEls) body.kids.push(Object.assign(el, { parentNode: body }));
  for (const x of extraBody) body.kids.push(make('#other', { html: x, parentNode: body }));
  const all = () => [...head.kids, ...body.kids];
  const document = {
    head,
    body,
    getElementById: (id) => all().find((el) => el.id === id) ?? null,
    createElement: (tag) => make(tag.toUpperCase()),
    querySelectorAll: (sel) => {
      if (sel === 'script[type="text/x-chilpari-builtin"]') return body.kids.filter((el) => el.tagName === 'SCRIPT-INERT');
      throw new Error(`가짜 문서가 모르는 선택자: ${sel}`);
    },
  };
  return { document, head, body, style, wait, end };
}
