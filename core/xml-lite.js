// 아주 작은 XML 읽기 (이슈 #17, xlsx 안의 XML용). 환경에 의존하지 않는다(브라우저의 DOMParser를 쓰지 않아 Node에서도 시험한다).
//
// 지원: 요소·속성·글자·CDATA·주석·XML 선언, 기본 문자 참조(&amp; &lt; &gt; &quot; &apos; &#N; &#xH;).
// 이름 앞 접두(x:, r:)는 떼고 본다. DOCTYPE은 받지 않는다(엔티티 부풀리기 공격을 막으려고).
// 요소 모양: { name, attrs: { 이름: 값 }, children: [요소], text: 직접 들어 있는 글자 }

export const XML_LIMITS = Object.freeze({ MAX_CHARS: 40 * 1024 * 1024, MAX_NODES: 600000, MAX_DEPTH: 64 });

const fail = (message) => Object.assign(new Error(message), { code: 'xml_broken' });
const local = (qname) => qname.slice(qname.indexOf(':') + 1);

export function decodeEntities(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '';
  });
}

export function parseXml(xml) {
  if (typeof xml !== 'string') throw fail('XML이 글자가 아닙니다');
  if (xml.length > XML_LIMITS.MAX_CHARS) throw fail('XML이 너무 큽니다');
  const src = xml.charCodeAt(0) === 0xfeff ? xml.slice(1) : xml;
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let nodes = 0;
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    const textEnd = lt < 0 ? n : lt;
    if (textEnd > i) stack[stack.length - 1].text += decodeEntities(src.slice(i, textEnd));
    if (lt < 0) break;
    i = lt;
    if (src.startsWith('<!--', i)) {
      const e = src.indexOf('-->', i + 4);
      if (e < 0) throw fail('주석이 닫히지 않았습니다');
      i = e + 3;
    } else if (src.startsWith('<![CDATA[', i)) {
      const e = src.indexOf(']]>', i + 9);
      if (e < 0) throw fail('CDATA가 닫히지 않았습니다');
      stack[stack.length - 1].text += src.slice(i + 9, e);
      i = e + 3;
    } else if (src.startsWith('\u003c?', i) /* XML 선언·처리 명령. HTML에 끼우는 묶음에 여는 꺾쇠와 물음표가 붙어 나오면 안 돼서 이스케이프로 쓴다 */) {
      const e = src.indexOf('?>', i + 2);
      if (e < 0) throw fail('처리 명령이 닫히지 않았습니다');
      i = e + 2;
    } else if (src.startsWith('<!', i)) {
      throw fail('DOCTYPE 같은 선언은 읽지 않습니다');
    } else if (src.startsWith('</', i)) {
      const e = src.indexOf('>', i);
      if (e < 0) throw fail('닫는 태그가 닫히지 않았습니다');
      const name = local(src.slice(i + 2, e).trim());
      const top = stack.pop();
      if (stack.length === 0 || top.name !== name) throw fail(`태그가 맞지 않습니다: ${name}`);
      i = e + 1;
    } else {
      // 여는 태그. 속성 값 안의 '>'를 건너뛰며 끝을 찾는다.
      let j = i + 1;
      let quote = '';
      while (j < n) {
        const ch = src[j];
        if (quote !== '') {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '>') break;
        j++;
      }
      if (j >= n) throw fail('태그가 닫히지 않았습니다');
      let inner = src.slice(i + 1, j);
      const selfClose = inner.endsWith('/');
      if (selfClose) inner = inner.slice(0, -1);
      const m = inner.match(/^([^\s/>]+)([\s\S]*)$/);
      if (m === null) throw fail('태그 이름이 없습니다');
      const attrs = {};
      for (const a of m[2].matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[local(a[1])] = decodeEntities(a[2] != null ? a[2] : a[3] != null ? a[3] : '');
      if (++nodes > XML_LIMITS.MAX_NODES) throw fail('요소가 너무 많습니다');
      const el = { name: local(m[1]), attrs, children: [], text: '' };
      stack[stack.length - 1].children.push(el);
      if (!selfClose) {
        if (stack.length >= XML_LIMITS.MAX_DEPTH) throw fail('태그가 너무 깊습니다');
        stack.push(el);
      }
      i = j + 1;
    }
  }
  if (stack.length !== 1) throw fail('닫히지 않은 태그가 있습니다');
  if (root.children.length !== 1) throw fail('루트 요소가 하나가 아닙니다');
  return root.children[0];
}

// 도우미
export const childrenOf = (el, name) => el.children.filter((c) => c.name === name);
export const firstChild = (el, name) => el.children.find((c) => c.name === name) || null;
// 요소 아래의 모든 <name> 글자를 이어 붙인다 (공유 문자열의 <r><t>…</t></r> 조각을 잇는 데 쓴다). skip에 든 이름의 하위는 건너뛴다.
export function joinedText(el, name, skip = []) {
  let out = '';
  for (const c of el.children) {
    if (skip.includes(c.name)) continue;
    if (c.name === name) out += c.text;
    else out += joinedText(c, name, skip);
  }
  return out;
}
