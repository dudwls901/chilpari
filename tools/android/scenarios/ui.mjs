// 화면 조작 도우미 (이슈 #81): uiautomator 덤프를 읽어 글자로 단추를 찾는다. 순수 부분(parseNodes, contains, center)은 Node 시험이 확인한다.
// 시스템 파일 선택창(DocumentsUI)은 화면 터치가 항목에 닿지 않는 에뮬레이터가 있어, 키보드(Tab으로 초점을 옮기고 엔터)로 파일 항목을 고른다.
// 폰에서는 쓰지 않는다(우리 앱이 앞에 있을 때만 uiautomator를 쓴다는 규칙 때문에 시스템 선택창을 덤프할 수 없다).

// <node ... /> 하나하나를 { text, desc, id, cls, focused, bounds: [l, t, r, b] }로 읽는다. 덤프 글자는 XML 이스케이프를 푼다.
export function parseNodes(xml) {
  const unescape = (s) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&');
  const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`)); return m ? unescape(m[1]) : ''; };
  const out = [];
  for (const m of String(xml).matchAll(/<node\b[^>]*>/g)) {
    const tag = m[0];
    const b = attr(tag, 'bounds').match(/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/);
    if (!b) continue;
    out.push({ text: attr(tag, 'text'), desc: attr(tag, 'content-desc'), id: attr(tag, 'resource-id'), cls: attr(tag, 'class'), focused: attr(tag, 'focused') === 'true', bounds: b.slice(1).map(Number) });
  }
  return out;
}

export const center = (n) => [Math.round((n.bounds[0] + n.bounds[2]) / 2), Math.round((n.bounds[1] + n.bounds[3]) / 2)];
export const contains = (outer, inner) => { const [x, y] = center(inner); return x >= outer.bounds[0] && x <= outer.bounds[2] && y >= outer.bounds[1] && y <= outer.bounds[3]; };
export const findText = (nodes, text) => nodes.find((n) => n.text === text) ?? null;
export const findTextStarting = (nodes, prefix) => nodes.find((n) => n.text.startsWith(prefix)) ?? null;
export const findDesc = (nodes, desc) => nodes.find((n) => n.desc === desc) ?? null;
// 글자 노드(title)를 품은, 키보드 초점이 있는 노드가 있나 (목록 항목 하나가 초점을 가진 상태)
export const focusedOn = (nodes, title) => title !== null && nodes.some((n) => n.focused && n !== title && contains(n, title));

const DUMP_FILE = '/sdcard/chilpari-ui.xml';

export function createUi({ adb, sleep, until }) {
  const dump = () => {
    const r = adb.sh('uiautomator', 'dump', DUMP_FILE);
    if (r.code !== 0) return [];
    const x = adb.sh('cat', DUMP_FILE).stdout;
    return parseNodes(x);
  };
  const focusPkg = () => adb.sh('dumpsys', 'window').stdout.split('\n').filter((l) => /mCurrentFocus/.test(l)).join(' ');
  const tap = (n) => { const [x, y] = center(n); adb.sh('input', 'tap', String(x), String(y)); };
  const waitFor = (pred, ms = 15000) => until(async () => { const nodes = dump(); return pred(nodes) ? nodes : null; }, ms, 600);
  const cleanup = () => adb.sh('rm', '-f', DUMP_FILE);
  return { dump, focusPkg, tap, waitFor, cleanup, sleep };
}
