// csv·텍스트 파일 읽기 (이슈 #17). 환경에 의존하지 않는다(TextDecoder는 브라우저와 Node에 모두 있다).
//
// 글자 인코딩 판별(decodeBytes): BOM이 있으면 그것(UTF-8, UTF-16). 없으면 UTF-8로 엄격하게 읽어 보고(잘못된 바이트가 있으면 실패),
// 실패하면 한국어 윈도 엑셀이 저장하는 CP949로 읽는다. 브라우저의 'euc-kr' 디코더는 CP949(확장 완성형)를 포함한다.
// 칸 나누기(parseDelimited): 탭이 있으면 탭, 없고 쉼표가 있으면 쉼표, 둘 다 없으면 줄마다 한 칸. 큰따옴표로 감싼 칸을 지원한다.

export const CSV_LIMITS = Object.freeze({ MAX_ROWS: 5000 });

// 바이트 → { text, encoding, lossy }
export function decodeBytes(bytes) {
  const b = bytes;
  const has = (...sig) => sig.every((v, i) => b[i] === v);
  if (has(0xef, 0xbb, 0xbf)) return { text: new TextDecoder('utf-8').decode(b.subarray(3)), encoding: 'utf-8', lossy: false };
  if (has(0xff, 0xfe)) return { text: new TextDecoder('utf-16le').decode(b.subarray(2)), encoding: 'utf-16le', lossy: false };
  if (has(0xfe, 0xff)) return { text: new TextDecoder('utf-16be').decode(b.subarray(2)), encoding: 'utf-16be', lossy: false };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'utf-8', lossy: false };
  } catch (e) {
    const text = new TextDecoder('euc-kr').decode(b);
    return { text, encoding: 'cp949', lossy: text.includes(String.fromCharCode(0xFFFD)) };
  }
}

// 글 → 줄마다 칸 배열. 칸 앞뒤 공백은 그대로 둔다(정리는 명단 파서가 한다).
export function parseDelimited(text) {
  const src = (text == null ? '' : String(text)).replace(new RegExp("^" + String.fromCharCode(0xFEFF)), '');
  const probe = src.split(/\r\n|\n|\r/).slice(0, 30).join('\n');
  const delimiter = probe.includes('\t') ? '\t' : probe.includes(',') ? ',' : null;
  const rows = [];
  if (delimiter === null) {
    for (const line of src.split(/\r\n|\n|\r/)) rows.push([line]);
  } else {
    let row = [];
    let cell = '';
    let quoted = false;
    let touched = false; // 이 줄에 글자나 구분자가 있었나
    const endRow = () => {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      touched = false;
    };
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (quoted) {
        if (ch === '"') {
          if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
        } else cell += ch;
      } else if (ch === '"' && cell === '') {
        quoted = true;
        touched = true;
      } else if (ch === delimiter) {
        row.push(cell);
        cell = '';
        touched = true;
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && src[i + 1] === '\n') i++;
        endRow();
      } else {
        cell += ch;
        touched = true;
      }
      if (rows.length > CSV_LIMITS.MAX_ROWS) break;
    }
    if (touched || cell !== '' || row.length > 0) endRow();
  }
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c.trim() === '')) rows.pop();
  return rows.slice(0, CSV_LIMITS.MAX_ROWS);
}
