// 작은 마크다운 → HTML 변환기 (공개 페이지의 설치 안내·교사 안내용, 외부 패키지 없음).
// docs/install-guide.md·docs/teacher-guide.md가 쓰는 부분집합만 다룬다:
//   제목(#~######), 문단, 목록·번호 목록(들여쓰기로 겹침), 표, 그림, 굵게(**), 인라인 코드(`), 인용(>), 링크, 구분선(---).
// 그 밖의 것(원시 HTML 포함)은 글자로 이스케이프해서 그대로 보인다. 줄 전체가 HTML 주석인 줄과
// `<!-- site:skip -->`가 붙은 줄은 웹 페이지에서 뺀다(GitHub에서만 보일 줄).
//
// 안전
// - 모든 글자는 escapeHtml을 거친다. 속성 값은 따옴표까지 이스케이프한다.
// - 링크·그림 주소는 http(s)·mailto·상대 주소·#만 받는다(javascript: 등은 링크로 만들지 않고 글자로 둔다).
// - rewriteLink(href)·rewriteImage(src)로 저장소 상대 주소를 웹 주소로 바꾼다. null을 돌려주면 링크 없이 글자만 둔다.

export function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// 허용하는 주소면 그대로, 아니면 null
export function safeUrl(url) {
  const u = String(url ?? '').trim();
  if (u === '' || /[\s<>"'`]/.test(u)) return null;
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(u);
  if (scheme) return /^(https?|mailto)$/i.test(scheme[1]) ? u : null;
  if (u.startsWith('//')) return null; // 프로토콜 상대 주소는 받지 않는다
  return u;
}

// 제목 글 → id (한글은 그대로, 공백은 -, 문장부호는 뺌)
export function slugify(text) {
  return String(text)
    .toLowerCase()
    .replace(/<[^>]*>/g, '')
    .replace(/&[a-z#0-9]+;/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

const ident = (x) => x;

// ---------- 인라인 ----------

// 닫는 괄호 찾기: [글](주소) 꼴. 주소 안의 괄호 한 겹은 허용
function readLinkParts(s, i) {
  // s[i] === '['
  let depth = 0;
  let j = i;
  for (; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === '[') depth++;
    else if (s[j] === ']') { depth--; if (depth === 0) break; }
  }
  if (j >= s.length || s[j + 1] !== '(') return null;
  let k = j + 2;
  let paren = 1;
  for (; k < s.length; k++) {
    if (s[k] === '(') paren++;
    else if (s[k] === ')') { paren--; if (paren === 0) break; }
  }
  if (k >= s.length) return null;
  return { text: s.slice(i + 1, j), href: s.slice(j + 2, k).trim(), end: k + 1 };
}

export function inlineToHtml(src, opts = {}) {
  const rewriteLink = opts.rewriteLink || ident;
  const rewriteImage = opts.rewriteImage || ident;
  const s = String(src);
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    // 백슬래시 이스케이프: 다음 문장부호를 글자로
    if (c === '\\' && i + 1 < s.length && /[\\`*_[\]()#!>|-]/.test(s[i + 1])) {
      out += escapeHtml(s[i + 1]);
      i += 2;
      continue;
    }
    if (c === '`') {
      let n = 1;
      while (s[i + n] === '`') n++;
      const fence = '`'.repeat(n);
      const close = s.indexOf(fence, i + n);
      if (close > 0) {
        let code = s.slice(i + n, close);
        if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ')) code = code.slice(1, -1);
        out += `<code>${escapeHtml(code)}</code>`;
        i = close + n;
        continue;
      }
      out += escapeHtml(fence);
      i += n;
      continue;
    }
    if (c === '!' && s[i + 1] === '[') {
      const p = readLinkParts(s, i + 1);
      if (p) {
        const url = safeUrl(rewriteImage(p.href));
        if (url !== null) out += `<img src="${escapeHtml(url)}" alt="${escapeHtml(p.text)}" loading="lazy">`;
        else out += escapeHtml(p.text);
        i = p.end;
        continue;
      }
    }
    if (c === '[') {
      const p = readLinkParts(s, i);
      if (p) {
        const inner = inlineToHtml(p.text, opts);
        const mapped = rewriteLink(p.href);
        const url = mapped === null ? null : safeUrl(mapped);
        if (url !== null) {
          const external = /^https?:/i.test(url);
          out += `<a href="${escapeHtml(url)}"${external ? ' rel="noopener"' : ''}>${inner}</a>`;
        } else out += inner;
        i = p.end;
        continue;
      }
    }
    if (c === '*' && s[i + 1] === '*') {
      const close = s.indexOf('**', i + 2);
      if (close > i + 2) {
        out += `<strong>${inlineToHtml(s.slice(i + 2, close), opts)}</strong>`;
        i = close + 2;
        continue;
      }
    }
    out += escapeHtml(c);
    i++;
  }
  return out;
}

// ---------- 블록 ----------

const RE_HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RE_HR = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;
const RE_ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)(.*)$/;
const RE_TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const RE_COMMENT_LINE = /^\s*<!--[\s\S]*-->\s*$/;

const indentOf = (line) => line.length - line.trimStart().length;
const isBlank = (line) => line.trim() === '';

// 표 한 줄 → 칸 목록. 인라인 코드 안의 |와 \|는 칸을 나누지 않는다
export function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') { cur += '\\|'; i++; continue; }
    if (ch === '`') inCode = !inCode;
    if (ch === '|' && !inCode) { cells.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function startsBlock(lines, i) {
  const line = lines[i];
  return RE_HEADING.test(line) || RE_HR.test(line) || /^\s{0,3}>/.test(line) || RE_ITEM.test(line) || (line.trim().startsWith('|') && i + 1 < lines.length && RE_TABLE_SEP.test(lines[i + 1]));
}

// lines: 줄 배열 → HTML. ctx.headings에 제목을 모은다
function blocksToHtml(lines, opts, ctx) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }

    const h = RE_HEADING.exec(line);
    if (h && indentOf(line) <= 3) {
      const level = h[1].length;
      const html = inlineToHtml(h[2], opts);
      let id = slugify(html) || `h-${ctx.headings.length + 1}`;
      while (ctx.ids.has(id)) id += '-1';
      ctx.ids.add(id);
      ctx.headings.push({ level, id, html });
      out.push(`<h${level} id="${escapeHtml(id)}">${html}</h${level}>`);
      i++;
      continue;
    }
    if (RE_HR.test(line)) { out.push('<hr>'); i++; continue; }

    if (/^\s{0,3}>/.test(line)) {
      const inner = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) {
        inner.push(lines[i].replace(/^\s{0,3}> ?/, ''));
        i++;
      }
      out.push(`<blockquote>\n${blocksToHtml(inner, opts, ctx)}\n</blockquote>`);
      continue;
    }

    if (line.trim().startsWith('|') && i + 1 < lines.length && RE_TABLE_SEP.test(lines[i + 1])) {
      const head = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) { rows.push(splitTableRow(lines[i])); i++; }
      const cell = (tag, t) => `<${tag}>${inlineToHtml(t, opts)}</${tag}>`;
      const thead = `<thead><tr>${head.map((t) => cell('th', t)).join('')}</tr></thead>`;
      const tbody = rows.length ? `<tbody>\n${rows.map((r) => `<tr>${head.map((_, k) => cell('td', r[k] ?? '')).join('')}</tr>`).join('\n')}\n</tbody>` : '';
      out.push(`<div class="table-wrap"><table>${thead}\n${tbody}</table></div>`);
      continue;
    }

    const item = RE_ITEM.exec(line);
    if (item) {
      const r = readList(lines, i, opts, ctx);
      out.push(r.html);
      i = r.end;
      continue;
    }

    // 문단
    const para = [];
    while (i < lines.length && !isBlank(lines[i]) && (para.length === 0 || !startsBlock(lines, i))) { para.push(lines[i].trim()); i++; }
    const text = para.join('\n');
    const html = inlineToHtml(text, opts);
    const onlyImage = /^!\[[^\]]*\]\([^)]*\)$/.test(text);
    out.push(onlyImage ? `<p class="figure">${html}</p>` : `<p>${html}</p>`);
  }
  return out.join('\n');
}

// 목록 하나(같은 들여쓰기·같은 종류)를 읽는다
function readList(lines, start, opts, ctx) {
  const first = RE_ITEM.exec(lines[start]);
  const baseIndent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const startNum = ordered ? parseInt(first[2], 10) : 1;
  const items = [];
  let i = start;
  let loose = false;
  while (i < lines.length) {
    const m = RE_ITEM.exec(lines[i]);
    if (!m || m[1].length !== baseIndent || /\d/.test(m[2]) !== ordered) break;
    const contentIndent = baseIndent + m[2].length + Math.max(1, m[3].length || 1);
    const body = [m[4]];
    i++;
    let sawBlank = false;
    let blankInside = false;
    while (i < lines.length) {
      const l = lines[i];
      if (isBlank(l)) { sawBlank = true; body.push(''); i++; continue; }
      const ind = indentOf(l);
      if (ind >= contentIndent || (ind > baseIndent && RE_ITEM.test(l))) {
        if (sawBlank) blankInside = true;
        sawBlank = false;
        body.push(l.slice(Math.min(ind, contentIndent)));
        i++;
        continue;
      }
      // 빈 줄 없이 이어지는 게으른 줄(같은 문단의 다음 줄)
      if (!sawBlank && ind > baseIndent && !startsBlock(lines, i)) { body.push(l.trim()); i++; continue; }
      break;
    }
    while (body.length && body[body.length - 1] === '') body.pop();
    if (blankInside) loose = true;
    items.push(body);
    // 항목 사이의 빈 줄 뒤에 같은 목록이 이어지면 계속
    if (sawBlank) {
      const next = RE_ITEM.exec(lines[i] ?? '');
      if (!next || next[1].length !== baseIndent || /\d/.test(next[2]) !== ordered) break;
    }
  }
  const lis = items.map((body) => {
    let html = blocksToHtml(body, opts, ctx);
    if (!loose) html = html.replace(/^<p>([\s\S]*?)<\/p>(?=\n|$)/, '$1');
    return `<li>${html}</li>`;
  });
  const tag = ordered ? 'ol' : 'ul';
  const startAttr = ordered && startNum !== 1 ? ` start="${startNum}"` : '';
  return { html: `<${tag}${startAttr}>\n${lis.join('\n')}\n</${tag}>`, end: i };
}

// 마크다운 → { html, title, headings }
export function mdToHtml(md, opts = {}) {
  const lines = String(md)
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '    ')
    .split('\n')
    .filter((l) => !l.includes('<!-- site:skip -->') && !RE_COMMENT_LINE.test(l));
  const ctx = { headings: [], ids: new Set() };
  const html = blocksToHtml(lines, opts, ctx);
  const h1 = ctx.headings.find((h) => h.level === 1);
  const title = h1 ? h1.html.replace(/<[^>]*>/g, '') : '';
  return { html, title, headings: ctx.headings };
}
