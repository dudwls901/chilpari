// 목록 시트(탭 `학교`)와 검색 캐시.
// - 시트가 원본이다. 검색은 캐시만 읽고, 캐시가 비었거나 깨졌으면 시트에서 다시 만든다.
// - 캐시: 공개 항목만 [코드, 이름, 교육청, 학교급, 주소]로 줄여 조각(값 하나 100KB 제한)으로 나눠 6시간 둔다.
//   조각 열쇠에 판 번호(v)를 붙이고 조각을 다 쓴 뒤에 목차(IDX_META)를 바꾼다. 그래서 읽는 쪽이 섞인 판을 보지 않는다.
// - 등록·해제·보류 승인·메뉴 `검색 캐시 다시 만들기` 때 다시 만든다. 운영자가 시트를 손으로 고쳤으면 그 메뉴를 누른다.

const INDEX_META_KEY = 'IDX_META';
const INDEX_CACHE_SEC = 21600; // 6시간 (CacheService 최대값)

function listSheet_() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(directory_.SHEET_NAME);
  if (sheet === null) throw new Error('목록 시트가 없습니다. 메뉴 `초기화`를 먼저 하세요.');
  return sheet;
}

// 시트 순서대로 항목 배열(모양이 틀린 줄은 null로 자리만 지킨다)
function readEntries_() {
  const sheet = listSheet_();
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, directory_.COLUMNS.length).getValues().map(directory_.rowToEntry);
}

// index가 null이면 맨 아래 새 줄(count = 지금 항목 수), 아니면 그 줄을 덮어쓴다
function writeEntry_(index, entry, count) {
  const sheet = listSheet_();
  const row = (index === null ? count : index) + 2;
  if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 100);
  sheet.getRange(row, 1, 1, directory_.COLUMNS.length).setValues([directory_.entryToRow(entry)]);
  SpreadsheetApp.flush();
}

// 검색 줄 배열. 캐시에 온전히 있으면 그것, 아니면 시트에서 다시 만든다.
function readIndex_() {
  const cache = CacheService.getScriptCache();
  let meta = null;
  try {
    meta = JSON.parse(cache.get(INDEX_META_KEY) || 'null');
  } catch (e) {
    meta = null;
  }
  if (meta && typeof meta.v === 'string' && Number.isInteger(meta.n) && meta.n > 0 && meta.n <= 200) {
    const keys = [];
    for (let i = 0; i < meta.n; i++) keys.push(`IDX_${meta.v}_${i}`);
    const got = cache.getAll(keys);
    const index = directory_.joinIndex(keys.map((k) => (Object.prototype.hasOwnProperty.call(got, k) ? got[k] : null)));
    if (index !== null) return index;
  }
  return rebuildIndex_();
}

function rebuildIndex_() {
  const index = directory_.buildIndex(readEntries_());
  const parts = directory_.splitIndex(index);
  const v = Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  const chunk = {};
  parts.forEach((p, i) => { chunk[`IDX_${v}_${i}`] = p; });
  const cache = CacheService.getScriptCache();
  try {
    cache.putAll(chunk, INDEX_CACHE_SEC);
    cache.put(INDEX_META_KEY, JSON.stringify({ v, n: parts.length }), INDEX_CACHE_SEC);
  } catch (e) {
    console.error('검색 캐시를 쓰지 못했습니다'); // 다음 검색이 시트에서 다시 만든다
  }
  return index;
}
