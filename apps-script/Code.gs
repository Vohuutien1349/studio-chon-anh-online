const STUDIO_VERSION = '2026.12.01-raw-jpg-filter';
const TAB = 'Kết quả khách chọn ảnh';
const MAX_FILES = 10000;
const LINK_TAB = 'Lịch sử link album';
const DELETED_ALBUM_TAB = 'Album đã xóa';
const LOCKED_LINK_TAB = 'Link album đã khóa';
const RAW_EXT_RE = /\.(cr2|cr3|nef|nrw|arw|srf|sr2|dng|orf|raf|rw2|pef|srw|x3f|erf|kdc|dcr|mos|mef|3fr|iiq|bay|mrw|raw)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|avi|mkv|wmv|flv|webm|m4v|3gp|mts|m2ts)$/i;

function isRawPhoto_(fileName, mimeType) {
  const name = String(fileName || '');
  const mime = String(mimeType || '').toLowerCase();
  if (RAW_EXT_RE.test(name)) return true;
  if (mime.includes('raw') || mime.includes('canon') || mime.includes('nikon') ||
      mime.includes('sony') || mime.includes('adobe-dng')) return true;
  return false;
}

function isSelectableImage_(file) {
  const name = String(file.getName() || '');
  const mime = String(file.getMimeType() || '').toLowerCase();
  if (mime.startsWith('video/') || VIDEO_EXT_RE.test(name)) return false;
  return mime.startsWith('image/') || isRawPhoto_(name, mime);
}

function saveLink_(name, folderId, limit, url) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const spreadsheet = sheet_().getParent();
    let history = spreadsheet.getSheetByName(LINK_TAB);
    if (!history) {
      history = spreadsheet.insertSheet(LINK_TAB);
      history.appendRow(['Ngày tạo', 'Album', 'Mã thư mục', 'Giới hạn chọn', 'Link']);
      history.setFrozenRows(1);
    }
    history.appendRow([new Date(), "'" + name, folderId, limit, url]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function withHistoryEntries_(url, update) {
  if (typeof url !== 'string' || url.length > 3000 ||
      !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec\?album=[\w.-]+$/.test(url)) {
    throw new Error('Link album không hợp lệ.');
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const history = sheet_().getParent().getSheetByName(LINK_TAB);
    if (!history || history.getLastRow() < 2) return update(history, []);
    const entries = history.getRange(2, 5, history.getLastRow() - 1, 1).createTextFinder(url)
      .matchCase(true).matchEntireCell(true).findAll();
    const result = update(history, entries.map(entry => entry.getRow()));
    if (entries.length) SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function deleteHistory_(url) {
  withHistoryEntries_(url, (history, rows) => {
    for (const row of rows.sort((a, b) => b - a)) history.deleteRow(row);
  });
}

function renameHistory_(url, value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 100) throw new Error('Nhập tên album từ 1 đến 100 ký tự.');
  return withHistoryEntries_(url, (history, rows) => {
    if (!rows.length) throw new Error('Album không còn trong lịch sử.');
    for (const row of rows) history.getRange(row, 2).setValue("'" + name);
    return name;
  });
}

function historyAlbumKey_(url) {
  const match = String(url).match(/[?&]album=([\w.-]+)(?:&|$)/);
  return match ? albumResultId_(match[1]) : '';
}

function albumIsDeleted_(spreadsheet, id) {
  const deleted = spreadsheet.getSheetByName(DELETED_ALBUM_TAB);
  return Boolean(deleted && deleted.getLastRow() > 1 &&
    deleted.getRange(2, 1, deleted.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext());
}

function lockedLinkRow_(sheet, id) {
  return sheet && sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findNext()
    : null;
}

function isLinkLocked_(spreadsheet, id) {
  return Boolean(lockedLinkRow_(spreadsheet.getSheetByName(LOCKED_LINK_TAB), id));
}

function setLinkLock_(url, locked) {
  if (typeof locked !== 'boolean') throw new Error('Trạng thái khóa không hợp lệ.');
  return withHistoryEntries_(url, (history, rows) => {
    if (!rows.length) throw new Error('Album không còn trong lịch sử.');
    const id = historyAlbumKey_(url);
    if (!id) throw new Error('Link album không hợp lệ.');
    const spreadsheet = history.getParent();
    if (albumIsDeleted_(spreadsheet, id)) throw new Error('Album này đã bị xóa.');
    let sheet = spreadsheet.getSheetByName(LOCKED_LINK_TAB);
    if (locked && !sheet) {
      sheet = spreadsheet.insertSheet(LOCKED_LINK_TAB);
      sheet.appendRow(['Mã album', 'Thời gian khóa']);
    }
    const entry = lockedLinkRow_(sheet, id);
    if (locked && !entry) sheet.appendRow([id, new Date()]);
    if (!locked && entry) sheet.deleteRow(entry.getRow());
    return locked;
  });
}

function revokeGuestLink_(url) {
  withHistoryEntries_(url, (history, rows) => {
    if (!rows.length) return;
    const id = historyAlbumKey_(url);
    if (!id) throw new Error('Link album không hợp lệ.');
    const spreadsheet = history.getParent();
    let sheet = spreadsheet.getSheetByName(LOCKED_LINK_TAB);
    if (!sheet) {
      sheet = spreadsheet.insertSheet(LOCKED_LINK_TAB);
      sheet.appendRow(['Mã album', 'Thời gian khóa']);
    }
    if (!lockedLinkRow_(sheet, id)) sheet.appendRow([id, new Date()]);
    SpreadsheetApp.flush();
    for (const row of rows.sort((a, b) => b - a)) history.deleteRow(row);
  });
}

function guestLinkStatus(token) {
  tokenData_(token);
  const spreadsheet = sheet_().getParent();
  const id = albumResultId_(token);
  return {
    deleted: albumIsDeleted_(spreadsheet, id),
    locked: isLinkLocked_(spreadsheet, id)
  };
}

function deleteAlbum_(id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
    throw new Error('Mã album không hợp lệ.');
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = sheet_();
    const spreadsheet = sheet.getParent();
    const history = spreadsheet.getSheetByName(LINK_TAB);
    const urls = history && history.getLastRow() > 1
      ? history.getRange(2, 5, history.getLastRow() - 1, 1).getValues() : [];
    const matches = [];
    urls.forEach(([url], index) => { if (historyAlbumKey_(url) === id) matches.push(index + 2); });
    const result = selectionRow_(sheet, id);
    const isAlbum = matches.length || (result && readSelection_(sheet, result).ids.length);
    if (isAlbum && !albumIsDeleted_(spreadsheet, id)) {
      let deleted = spreadsheet.getSheetByName(DELETED_ALBUM_TAB);
      if (!deleted) {
        deleted = spreadsheet.insertSheet(DELETED_ALBUM_TAB);
        deleted.appendRow(['Mã album', 'Thời gian xóa']);
      }
      deleted.appendRow([id, new Date()]);
      SpreadsheetApp.flush();
    }
    for (const row of matches.reverse()) history.deleteRow(row);
    if (result) sheet.deleteRow(result.getRow());
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function linkHistory_() {
  const sheet = sheet_();
  const history = sheet.getParent().getSheetByName(LINK_TAB);
  if (!history || history.getLastRow() < 2) return [];
  const last = sheet.getLastRow();
  const rows = last > 1 ? sheet.getRange(2, 1, last - 1, Math.max(6, sheet.getLastColumn())).getValues() : [];
  const results = new Map(rows.map(row => [row[4], row]));
  const locked = sheet.getParent().getSheetByName(LOCKED_LINK_TAB);
  const lockedIds = new Set(locked && locked.getLastRow() > 1
    ? locked.getRange(2, 1, locked.getLastRow() - 1, 1).getValues().map(row => row[0])
    : []);
  return history.getRange(2, 1, history.getLastRow() - 1, 5).getValues().reverse().map(row => {
    const albumKey = historyAlbumKey_(row[4]);
    const match = results.get(albumKey);
    const selection = match ? selectionPayload_(match.slice(5)) : { files: [] };
    const total = selection.files.length;
    return {
      time: new Date(row[0]).toISOString(),
      name: row[1],
      folderId: row[2],
      limit: row[3],
      url: row[4],
      albumKey,
      total,
      locked: lockedIds.has(albumKey),
      supplementCount: total - firstSelectionCount_(selection)
    };
  });
}

function settings_() {
  const p = PropertiesService.getScriptProperties().getProperties();
  if (!p.SHEET_ID || !p.ADMIN_KEY || p.ADMIN_KEY.length < 24) {
    throw new Error('Đặt SHEET_ID và ADMIN_KEY (ít nhất 24 ký tự) trong Script properties.');
  }
  return p;
}

function sheet_() {
  const ss = SpreadsheetApp.openById(settings_().SHEET_ID);
  const sheet = ss.getSheetByName(TAB);
  if (!sheet) throw new Error('Chạy hàm setup để tạo bảng kết quả.');
  return sheet;
}

function setup() {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.openById(settings_().SHEET_ID);
    if (!ss.getSheetByName(TAB)) {
      const sheet = ss.insertSheet(TAB);
      sheet.appendRow(['Thời gian', 'Khách hàng', 'Mã thư mục', 'Số ảnh', 'Mã lượt gửi', 'Tên tệp (JSON)']);
      sheet.setFrozenRows(1);
      SpreadsheetApp.flush();
    }
  } finally {
    lock.releaseLock();
  }
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function folder_(id) {
  if (!/^[\w-]{10,120}$/.test(id)) throw new Error('Mã thư mục không hợp lệ.');
  return DriveApp.getFolderById(id);
}

function shared_(folder) {
  const access = folder.getSharingAccess();
  return access === DriveApp.Access.ANYONE || access === DriveApp.Access.ANYONE_WITH_LINK;
}

function album_(folder, maxPhotos) {
  const photos = [];
  let count = 0;
  let jpgCount = 0;
  let rawCount = 0;
  let skippedVideoCount = 0;
  let bytes = 0;
  let modified = folder.getLastUpdated().getTime();
  const files = folder.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    const fname = file.getName();
    const mime = String(file.getMimeType() || '').toLowerCase();
    if (mime.startsWith('video/') || VIDEO_EXT_RE.test(fname)) {
      skippedVideoCount++;
      continue;
    }
    if (!isSelectableImage_(file)) continue;
    const isRaw = isRawPhoto_(fname, mime);
    const kind = isRaw ? 'raw' : 'jpg';
    count++;
    if (isRaw) rawCount++;
    else jpgCount++;
    bytes += file.getSize();
    modified = Math.max(modified, file.getLastUpdated().getTime());
    if (photos.length < maxPhotos) {
      const id = file.getId();
      const key = file.getResourceKey();
      const url = 'https://drive.google.com/thumbnail?sz=w800&id=' + encodeURIComponent(id) + (key ? '&resourcekey=' + encodeURIComponent(key) : '');
      photos.push({ id, name: fname, kind, url, resourceKey: key || '' });
    }
  }
  return {
    name: folder.getName(),
    count,
    jpgCount,
    rawCount,
    skippedVideoCount,
    bytes,
    modified: new Date(modified).toISOString(),
    shared: shared_(folder),
    photos
  };
}

function guestPhotoDataUrl(token, fileId) {
  const data = tokenData_(token);
  const folder = folder_(data.id);
  if (!shared_(folder)) throw new Error('Thư mục đã đóng quyền chia sẻ.');
  if (!/^[\w-]{10,120}$/.test(fileId)) throw new Error('Mã ảnh không hợp lệ.');
  const sheet = sheet_();
  const albumKey = albumResultId_(token);
  if (albumIsDeleted_(sheet.getParent(), albumKey)) throw new Error('Album này đã bị xóa.');
  if (isLinkLocked_(sheet.getParent(), albumKey)) throw new Error('Chủ album đã khóa link này.');

  const files = folder.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    if (file.getId() === fileId && isSelectableImage_(file)) {
      const blob = file.getBlob();
      const mime = blob.getContentType() || file.getMimeType() || 'image/jpeg';
      return 'data:' + mime + ';base64,' + Utilities.base64Encode(blob.getBytes());
    }
  }
  throw new Error('Không tìm thấy ảnh trong thư mục.');
}

function sign_(data) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(data, settings_().ADMIN_KEY)).replace(/=+$/, '');
}

function tokenData_(token) {
  const parts = String(token).split('.');
  if (parts.length !== 2 || parts[0].length > 1600 || sign_(parts[0]) !== parts[1]) throw new Error('Link chọn ảnh không hợp lệ.');
  return JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString());
}

function shareDeploymentUrl_(requested) {
  const endpoint = requested === undefined ? ScriptApp.getService().getUrl() : requested;
  if (typeof endpoint !== 'string' ||
      !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(endpoint)) {
    throw new Error('URL Apps Script cần là đường dẫn triển khai kết thúc bằng /exec.');
  }
  return endpoint;
}

function adminAssertKey_(adminKey) {
  const expected = settings_().ADMIN_KEY;
  if (typeof adminKey !== 'string' || adminKey !== expected) {
    throw new Error('Khóa quản trị không đúng.');
  }
}

function adminPing(adminKey) {
  adminAssertKey_(adminKey);
  const sheet = sheet_();
  return {
    ok: true,
    version: STUDIO_VERSION,
    sheetName: sheet.getName(),
    sheetUrl: sheet.getParent().getUrl() + '#gid=' + sheet.getSheetId()
  };
}

function adminPreviewFolder(adminKey, rawFolderInput) {
  adminAssertKey_(adminKey);
  const match = String(rawFolderInput || '').match(/[-\w]{10,120}/);
  const folder = folder_(match ? match[0] : '');
  const info = album_(folder, 0);
  return {
    folderId: folder.getId(),
    folderName: info.name,
    count: info.count,
    jpgCount: info.jpgCount,
    rawCount: info.rawCount,
    skippedVideoCount: info.skippedVideoCount,
    shared: info.shared
  };
}

function adminCreateAlbumLink(adminKey, payload) {
  adminAssertKey_(adminKey);
  const endpoint = shareDeploymentUrl_(payload && payload.endpoint ? payload.endpoint : undefined);
  const name = String((payload && payload.name) || '').trim();
  const limit = Number(payload && payload.limit);
  const match = String((payload && payload.folderId) || '').match(/[-\w]{10,120}/);
  const folder = folder_(match ? match[0] : '');
  if (!name || name.length > 100 || !Number.isInteger(limit) || limit < 0 || limit > MAX_FILES) {
    throw new Error('Tên hoặc giới hạn ảnh không hợp lệ.');
  }
  if (!shared_(folder)) throw new Error('Hãy bật quyền xem thư mục qua đường liên kết.');
  const album = album_(folder, 0);
  if (!album.count) throw new Error('Thư mục chưa có ảnh.');
  const data = Utilities.base64EncodeWebSafe(
    Utilities.newBlob(JSON.stringify({ id: folder.getId(), name, limit, linkId: Utilities.getUuid() })).getBytes()
  ).replace(/=+$/, '');
  const url = endpoint + '?album=' + data + '.' + sign_(data);
  saveLink_(name, folder.getId(), limit, url);
  const sheet = sheet_();
  sendTelegramCreateAlbumNotify_({
    name,
    folderId: folder.getId(),
    folderName: album.name,
    photoCount: album.count,
    limit,
    url,
    sheetUrl: sheet.getParent().getUrl() + '#gid=' + sheet.getSheetId(),
    createdAt: new Date()
  });
  return { ok: true, url };
}

function adminGetHistory(adminKey) {
  adminAssertKey_(adminKey);
  return { ok: true, links: linkHistory_() };
}

function adminRenameHistory(adminKey, url, name) {
  adminAssertKey_(adminKey);
  return { ok: true, name: renameHistory_(url, name) };
}

function adminSetLinkLock(adminKey, url, locked) {
  adminAssertKey_(adminKey);
  return { ok: true, locked: setLinkLock_(url, Boolean(locked)) };
}

function adminRevokeGuestLink(adminKey, url) {
  adminAssertKey_(adminKey);
  revokeGuestLink_(url);
  return { ok: true };
}

function adminDeleteHistory(adminKey, url) {
  adminAssertKey_(adminKey);
  deleteHistory_(url);
  return { ok: true };
}

function adminDeleteAlbum(adminKey, albumKey) {
  adminAssertKey_(adminKey);
  deleteAlbum_(albumKey);
  return { ok: true };
}

function adminGetResults(adminKey) {
  adminAssertKey_(adminKey);
  const sheet = sheet_();
  const last = sheet.getLastRow();
  const start = Math.max(2, last - 499);
  const rows = last > 1 ? sheet.getRange(start, 1, last - start + 1, Math.max(6, sheet.getLastColumn())).getValues() : [];
  return {
    ok: true,
    sheetUrl: sheet.getParent().getUrl() + '#gid=' + sheet.getSheetId(),
    records: rows.reverse().map(row => {
      const result = selectionPayload_(row.slice(5));
      const files = result.files || [];
      const codes = Array.from(new Set(files.map(photoCode_)));
      const firstCount = firstSelectionCount_(result);
      const firstCodes = Array.from(new Set(files.slice(0, firstCount).map(photoCode_)));
      const supplementCodes = Array.from(new Set(files.slice(firstCount).map(photoCode_)));
      const batchHistory = supplementHistory_(result).map(batch => ({
        number: batch.number,
        time: batch.time,
        codes: Array.from(new Set(batch.files.map(photoCode_)))
      }));
      return {
        time: result.sentAt || new Date(row[0]).toISOString(),
        name: row[1],
        folderId: row[2],
        id: row[4],
        files,
        codes,
        firstCodes,
        supplementCodes,
        firstCount,
        supplements: result.supplements || 0,
        batches: batchHistory,
        albumKey: (result.ids && result.ids.length) ? row[4] : ''
      };
    })
  };
}

function adminDeleteResultRow(adminKey, submissionId) {
  adminAssertKey_(adminKey);
  if (!/^[0-9a-f-]{36}$/.test(submissionId)) throw new Error('Mã lượt gửi không hợp lệ.');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = sheet_();
    const last = sheet.getLastRow();
    const entry = last > 1
      ? sheet.getRange(2, 5, last - 1, 1).createTextFinder(submissionId).matchEntireCell(true).findNext()
      : null;
    if (entry) {
      sheet.deleteRow(entry.getRow());
      SpreadsheetApp.flush();
    }
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function doPost(e) {
  try {
    const input = JSON.parse(e.postData.contents);
    if (input.key !== settings_().ADMIN_KEY) return json_({ ok: false, error: 'Khóa quản trị không đúng.' });
    if (input.action === 'studioOnline') return json_(studioOnlineRequest_(input));
    switch (input.action) {
      case 'selectedFiles': return json_({ ok: true, files: selectedFiles_(input.id) });
      case 'renameHistory': return json_({ ok: true, name: renameHistory_(input.url, input.name) });
      case 'revokeGuestLink':
        revokeGuestLink_(input.url);
        return json_({ ok: true });
      case 'setLinkLock': return json_({ ok: true, locked: setLinkLock_(input.url, input.locked) });
      case 'deleteAlbum':
        deleteAlbum_(input.id);
        return json_({ ok: true });
      case 'deleteHistory':
        deleteHistory_(input.url);
        return json_({ ok: true });
      case 'history': return json_({ ok: true, links: linkHistory_() });
      case 'ping': {
        const sheet = sheet_();
        return json_({ ok: true, version: STUDIO_VERSION, sheetName: sheet.getName(), sheetUrl: sheet.getParent().getUrl() + '#gid=' + sheet.getSheetId() });
      }
      case 'folder':
        return json_({ ok: true, album: album_(folder_(input.id), Infinity) });
      case 'create': {
        const endpoint = shareDeploymentUrl_(input.endpoint);
        const name = String(input.name || '').trim();
        const limit = Number(input.limit);
        const folder = folder_(input.id);
        if (!name || name.length > 100 || !Number.isInteger(limit) || limit < 0 || limit > MAX_FILES) throw new Error('Tên hoặc giới hạn ảnh không hợp lệ.');
        if (!shared_(folder)) throw new Error('Hãy bật quyền xem thư mục qua đường liên kết.');
        const album = album_(folder, 0);
        if (!album.count) throw new Error('Thư mục chưa có ảnh.');
        const data = Utilities.base64EncodeWebSafe(Utilities.newBlob(JSON.stringify({ id: folder.getId(), name, limit, linkId: Utilities.getUuid() })).getBytes()).replace(/=+$/, '');
        const url = endpoint + '?album=' + data + '.' + sign_(data);
        saveLink_(name, folder.getId(), limit, url);
        const sheet = sheet_();
        sendTelegramCreateAlbumNotify_({
          name,
          folderId: folder.getId(),
          folderName: album.name,
          photoCount: album.count,
          limit,
          url,
          sheetUrl: sheet.getParent().getUrl() + '#gid=' + sheet.getSheetId(),
          createdAt: new Date()
        });
        return json_({ ok: true, url });
      }
      case 'results': {
        const sheet = sheet_();
        const last = sheet.getLastRow();
        const start = Math.max(2, last - 499);
        const rows = last > 1 ? sheet.getRange(start, 1, last - start + 1, Math.max(6, sheet.getLastColumn())).getValues() : [];
        return json_({ ok: true, sheetUrl: sheet.getParent().getUrl() + '#gid=' + sheet.getSheetId(), records: rows.reverse().map(row => {
          const result = selectionPayload_(row.slice(5));
          return {
            time: result.sentAt || new Date(row[0]).toISOString(), name: row[1], folderId: row[2],
            id: row[4], files: result.files, firstCount: firstSelectionCount_(result),
            supplements: result.supplements || 0, batches: supplementHistory_(result), albumKey: result.ids.length ? row[4] : ''
          };
        }) });
      }
      case 'delete': {
        if (!/^[0-9a-f-]{36}$/.test(input.id)) throw new Error('Mã lượt gửi không hợp lệ.');
        const lock = LockService.getScriptLock();
        lock.waitLock(15000);
        try {
          const sheet = sheet_();
          const last = sheet.getLastRow();
          const entry = last > 1 && sheet.getRange(2, 5, last - 1, 1).createTextFinder(input.id).matchEntireCell(true).findNext();
          if (entry) {
            sheet.deleteRow(entry.getRow());
            SpreadsheetApp.flush();
          }
          return json_({ ok: true });
        } finally {
          lock.releaseLock();
        }
      }
      default: throw new Error('Thao tác không được hỗ trợ.');
    }
  } catch (error) {
    return json_({ ok: false, error: error.message });
  }
}

function selectionPayload_(cells) {
  const first = String(cells[0]);
  const json = first.startsWith('json:v2:')
    ? first.slice(8) + cells.slice(1).filter(cell => typeof cell === 'string' && cell.startsWith('part:')).map(cell => cell.slice(5)).join('')
    : first;
  const parsed = JSON.parse(json);
  return Array.isArray(parsed) ? { ids: [], files: parsed } : parsed;
}

function supplementBatches_(result) {
  if (Array.isArray(result.batches)) return result.batches;
  if (!result.supplements || !Array.isArray(result.newFiles) || !result.newFiles.length) return [];
  return [{
    number: result.supplements, start: result.files.length - result.newFiles.length,
    count: result.newFiles.length, time: result.sentAt || null
  }];
}

function supplementHistory_(result) {
  return supplementBatches_(result).map(batch => ({
    number: batch.number, time: batch.time,
    files: result.files.slice(batch.start, batch.start + batch.count)
  }));
}

function firstSelectionCount_(result) {
  const length = result.files.length;
  if (Number.isInteger(result.firstCount)) return Math.min(length, Math.max(0, result.firstCount));
  if (result.supplements && Array.isArray(result.newFiles)) return Math.max(0, length - result.newFiles.length);
  return length;
}

function readSelection_(sheet, entry) {
  const cells = sheet.getRange(entry.getRow(), 6, 1, Math.max(1, sheet.getLastColumn() - 5)).getValues()[0];
  return selectionPayload_(cells);
}

function writeSelection_(sheet, entry, header, result) {
  const json = JSON.stringify(result);
  const cells = [];
  const chunkSize = 16000;
  for (let offset = 0; offset < json.length;) {
    let end = Math.min(offset + chunkSize, json.length);
    const last = json.charCodeAt(end - 1);
    if (last >= 0xD800 && last <= 0xDBFF) end--;
    cells.push((offset === 0 ? 'json:v2:' : 'part:') + json.slice(offset, end));
    offset = end;
  }
  const width = Math.max(5 + cells.length, entry ? sheet.getLastColumn() : 6);
  const maxColumns = sheet.getMaxColumns();
  if (width > maxColumns) sheet.insertColumnsAfter(maxColumns, width - maxColumns);
  const row = header.concat(cells);
  while (row.length < width) row.push('');
  if (entry) sheet.getRange(entry.getRow(), 1, 1, width).setValues([row]);
  else sheet.appendRow(row);
}

function albumResultId_(token) {
  const hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token)
    .slice(0, 16).map(byte => ('0' + (byte & 255).toString(16)).slice(-2)).join('');
  return hash.replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
}

function selectionRow_(sheet, id) {
  const last = sheet.getLastRow();
  return last > 1 ? sheet.getRange(2, 5, last - 1, 1).createTextFinder(id).matchEntireCell(true).findNext() : null;
}

function driveDownload_(id, key) {
  return 'https://drive.google.com/uc?export=download&id=' + encodeURIComponent(id) +
    (key ? '&resourcekey=' + encodeURIComponent(key) : '');
}

function selectedFiles_(id) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Mã kết quả không hợp lệ.');
  const sheet = sheet_();
  const entry = selectionRow_(sheet, id);
  if (!entry) throw new Error('Không tìm thấy kết quả.');
  const row = sheet.getRange(entry.getRow(), 1, 1, Math.max(6, sheet.getLastColumn())).getValues()[0];
  const saved = selectionPayload_(row.slice(5));
  const names = new Set(saved.files);
  const ids = new Set(saved.ids);
  const files = folder_(row[2]).getFiles();
  const links = [];
  while (files.hasNext()) {
    const file = files.next();
    if (ids.size ? !ids.has(file.getId()) : !names.has(file.getName())) continue;
    links.push({ name: file.getName(), url: driveDownload_(file.getId(), file.getResourceKey()) });
  }
  return links;
}

function escapeHtml_(s) {
  return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function postTelegramMessage_(text) {
  const p = PropertiesService.getScriptProperties().getProperties();
  if (!p.TELEGRAM_TOKEN || !p.TELEGRAM_CHAT_ID) return;

  UrlFetchApp.fetch(`https://api.telegram.org/bot${p.TELEGRAM_TOKEN}/sendMessage`, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      chat_id: p.TELEGRAM_CHAT_ID,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true
    }),
    muteHttpExceptions: true
  });
}

function sendTelegramCreateAlbumNotify_(info) {
  try {
    const tz = Session.getScriptTimeZone() || 'Asia/Ho_Chi_Minh';
    const timeStr = Utilities.formatDate(info.createdAt, tz, 'HH:mm:ss dd/MM/yyyy');
    const folderUrl = 'https://drive.google.com/drive/folders/' + encodeURIComponent(info.folderId);
    const limitText = info.limit ? `Tối đa ${info.limit} ảnh` : 'Không giới hạn';

    const lines = [
      '🆕 <b>CHONANHTUDRIVE_VHT: ĐÃ TẠO LINK ALBUM THÀNH CÔNG!</b>',
      '━━━━━━━━━━━━━━━━━━━━',
      `📁 Album: <b>${escapeHtml_(info.name)}</b>`,
      `🖼️ Số ảnh trong thư mục: <b>${info.photoCount} ảnh</b>`,
      `🎯 Giới hạn chọn: <b>${limitText}</b>`,
      `🕒 Lúc: ${timeStr}`,
      '',
      '🔗 Link gửi khách (Chạm để Copy):',
      `<code>${escapeHtml_(info.url)}</code>`,
      '',
      `📂 <a href="${folderUrl}">Mở Thư Mục Drive</a>  •  📊 <a href="${info.sheetUrl}">Mở Google Sheets</a>`
    ];

    postTelegramMessage_(lines.join('\n'));
  } catch (err) {
    console.error('Lỗi gửi Telegram tạo album:', err);
  }
}

function sendTelegramNotify_(info) {
  try {
    const tz = Session.getScriptTimeZone() || 'Asia/Ho_Chi_Minh';
    const timeStr = Utilities.formatDate(info.sentAt, tz, 'HH:mm:ss dd/MM/yyyy');
    const folderUrl = 'https://drive.google.com/drive/folders/' + encodeURIComponent(info.folderId);

    const title = info.isSupplement
      ? `📸 <b>CHONANHTUDRIVE_VHT: KHÁCH GỬI BỔ SUNG (LẦN ${info.supplements})!</b>`
      : `📸 <b>CHONANHTUDRIVE_VHT: KHÁCH VỪA GỬI ẢNH!</b>`;

    const countText = info.isSupplement
      ? `${info.extra} ảnh mới (Tổng: ${info.total} ảnh · Bổ sung ${info.supplements} lần)`
      : `${info.total} ảnh`;

    const lines = [
      title,
      '━━━━━━━━━━━━━━━━━━━━',
      `👤 Khách hàng: <b>${escapeHtml_(info.name)}</b>`,
      `❤️ Số lượng: <b>${countText}</b>`,
      `🕒 Lúc: ${timeStr}`
    ];

    if (info.isSupplement) {
      lines.push(
        '',
        `📋 Tất cả (${info.codes.length} mã - Chạm để Copy):`,
        `<code>${escapeHtml_(info.codes.join(', '))}</code>`,
        '',
        `📌 Gửi trước (${info.firstCodes.length} mã):`,
        `<code>${escapeHtml_(info.firstCodes.join(', '))}</code>`
      );

      if (Array.isArray(info.batchHistory) && info.batchHistory.length) {
        for (const batch of info.batchHistory) {
          lines.push(
            '',
            `➕ Bổ sung lần ${batch.number} (${batch.codes.length} mã - Chạm để Copy):`,
            `<code>${escapeHtml_(batch.codes.join(', '))}</code>`
          );
        }
      }
    } else {
      lines.push(
        '',
        `📋 Mã lọc Lightroom (Chạm để Copy):`,
        `<code>${escapeHtml_(info.codes.join(', '))}</code>`
      );
    }

    lines.push(
      '',
      `📁 <a href="${folderUrl}">Mở Thư Mục Drive</a>  •  📊 <a href="${info.sheetUrl}">Mở Google Sheets</a>`
    );

    postTelegramMessage_(lines.join('\n'));
  } catch (err) {
    console.error('Lỗi gửi Telegram:', err);
  }
}

function submitSelection(token, ids) {
  const data = tokenData_(token);
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_FILES || new Set(ids).size !== ids.length) {
    throw new Error('Lựa chọn không hợp lệ.');
  }
  const folder = folder_(data.id);
  if (!shared_(folder)) throw new Error('Thư mục đã đóng quyền chia sẻ.');
  const wanted = new Set(ids);
  const added = new Map();
  const files = folder.getFiles();
  while (files.hasNext() && wanted.size) {
    const file = files.next();
    const id = file.getId();
    if (isSelectableImage_(file) && wanted.delete(id)) added.set(id, file.getName());
  }
  if (wanted.size) throw new Error('Một số ảnh không còn trong thư mục. Hãy tải lại trang.');
  const id = albumResultId_(token);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = sheet_();
    if (albumIsDeleted_(sheet.getParent(), id)) throw new Error('Album này đã bị xóa.');
    if (isLinkLocked_(sheet.getParent(), id)) throw new Error('Chủ album đã khóa link này.');
    const entry = selectionRow_(sheet, id);
    const saved = entry ? readSelection_(sheet, entry) : { ids: [], files: [] };
    const combined = new Map(saved.ids.map((fileId, i) => [fileId, saved.files[i]]));
    const newFiles = [];
    const names = new Set(saved.files.map(name => name.toLowerCase()));
    for (const [fileId, name] of added) {
      if (combined.has(fileId) || names.has(name.toLowerCase())) continue;
      combined.set(fileId, name);
      names.add(name.toLowerCase());
      newFiles.push(name);
    }
    const extra = newFiles.length;
    if (combined.size > (data.limit || MAX_FILES)) throw new Error('Đã vượt giới hạn chọn của album.');
    const sentAt = new Date();
    const batches = supplementBatches_(saved).slice();
    if (entry && extra) batches.push({
      number: (saved.supplements || 0) + 1, start: saved.files.length,
      count: extra, time: sentAt.toISOString()
    });
    const all = {
      batches, newFiles, sentAt: sentAt.toISOString(),
      firstCount: entry ? firstSelectionCount_(saved) : combined.size,
      ids: Array.from(combined.keys()), files: Array.from(combined.values()),
      supplements: (saved.supplements || 0) + (entry && extra ? 1 : 0)
    };
    if (extra) {
      writeSelection_(sheet, entry, [sentAt, "'" + data.name, data.id, all.ids.length, id], all);
      SpreadsheetApp.flush();
    }
    const firstCount = all.firstCount;
    const firstCodes = Array.from(new Set(all.files.slice(0, firstCount).map(photoCode_)));
    const supplementCodes = Array.from(new Set(all.files.slice(firstCount).map(photoCode_)));
    const codes = Array.from(new Set(all.files.map(photoCode_)));
    const batchHistory = supplementHistory_(all).map(batch => ({
      number: batch.number,
      time: batch.time,
      codes: Array.from(new Set(batch.files.map(photoCode_)))
    }));
    if (extra) {
      const ss = sheet.getParent();
      sendTelegramNotify_({
        name: data.name,
        folderId: data.id,
        sheetUrl: ss.getUrl() + '#gid=' + sheet.getSheetId(),
        sentAt,
        total: all.ids.length,
        extra,
        isSupplement: Boolean(entry),
        supplements: all.supplements,
        codes,
        firstCodes,
        supplementCodes,
        batchHistory
      });
    }
    return {
      count: all.ids.length, extra, ids: all.ids, supplements: all.supplements,
      firstCodes,
      supplementCodes,
      codes
    };
  } finally {
    lock.releaseLock();
  }
}

function photoCode_(name) {
  const stem = name.replace(/\.[^.]+$/, '');
  const number = stem.match(/(\d+)$/);
  return number ? number[1] : stem;
}

function escape_(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function doGet(e) {
  try {
    const token = e && e.parameter ? e.parameter.album : '';
    if (!token) {
      const serviceUrl = ScriptApp.getService().getUrl() || '';
      const htmlAdmin = ADMIN_HTML_TEMPLATE.replace('__DEPLOY_URL__', () => JSON.stringify(serviceUrl));
      return HtmlService.createHtmlOutput(htmlAdmin)
        .setTitle('Quản Lý Chọn Ảnh Studio')
        .addMetaTag('viewport', 'width=device-width, initial-scale=1');
    }
    const data = tokenData_(token);
    const folder = folder_(data.id);
    if (!shared_(folder)) throw new Error('Thư mục đã đóng quyền chia sẻ.');
    const sheet = sheet_();
    const albumKey = albumResultId_(token);
    if (albumIsDeleted_(sheet.getParent(), albumKey)) throw new Error('Album này đã bị xóa.');
    if (isLinkLocked_(sheet.getParent(), albumKey)) throw new Error('Chủ album đã khóa link này.');
    const album = album_(folder, Infinity);
    const previous = selectionRow_(sheet, albumKey);
    const saved = previous ? readSelection_(sheet, previous).ids : [];
    const tiles = album.photos.map(photo => {
      const key = photo.resourceKey ? '&resourcekey=' + encodeURIComponent(photo.resourceKey) : '';
      const largeUrl = 'https://drive.google.com/thumbnail?sz=w1600&id=' + encodeURIComponent(photo.id) + key;
      const fallbackUrl = 'https://lh3.googleusercontent.com/d/' + encodeURIComponent(photo.id);
      const download = 'https://drive.google.com/uc?export=download&id=' + encodeURIComponent(photo.id) + key;
      const original = 'https://drive.google.com/file/d/' + encodeURIComponent(photo.id) + '/view?' + key.slice(1);
      const kindTag = photo.kind === 'raw' ? '<em class="kind-tag raw">RAW</em>' : '<em class="kind-tag jpg">JPG</em>';
      return '<article class="album-tile" data-id="' + escape_(photo.id) + '" data-kind="' + escape_(photo.kind) +
        '" data-name="' + escape_(photo.name.toLowerCase()) +
        '" data-large="' + escape_(largeUrl) + '" data-fallback="' + escape_(fallbackUrl) +
        '" data-download="' + escape_(download) + '" data-original="' + escape_(original) + '">' +
        '<button type="button" class="photo zoom-photo" aria-label="Phóng to ' + escape_(photo.name) + '">' +
        '<img loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="" src="' + escape_(photo.url) + '" data-stage="0">' +
        kindTag + '<span>' + escape_(photoCode_(photo.name)) + '</span></button>' +
        '<a class="button tile-download" aria-label="Tải tệp gốc" target="_blank" rel="noopener" href="' + escape_(download) + '">↓</a>' +
        '<button type="button" class="like-photo" aria-label="Chọn ' + escape_(photo.name) + '" aria-pressed="false">♡</button></article>';
    }).join('');
    const summaryParts = [
      album.count + ' ảnh',
      'JPG: ' + album.jpgCount,
      'RAW: ' + album.rawCount,
      data.limit ? 'Chọn tối đa ' + data.limit + ' ảnh' : 'Chọn những ảnh bạn yêu thích'
    ];
    if (album.skippedVideoCount) summaryParts.push('Bỏ qua ' + album.skippedVideoCount + ' video');

    const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
    :root{color-scheme:dark;--page:#101012;--panel:#1a1a1f;--inset:#111115;--line:#2d2d35;--muted:#aaa9b4;--text:#f2f0f4;--gold:#dbb957;--green:#9dda9c}*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 90% 0%,#211c14 0%,transparent 43%),var(--page);font:16px/1.5 Inter,system-ui,sans-serif;color:var(--text);min-height:100vh}main{width:min(880px,calc(100% - 32px));margin:32px auto 0}header,.head,.line,.shortcuts,.guest-actions{display:flex;gap:10px;align-items:center}header,.head,.shortcuts,.guest-actions{justify-content:space-between}.brand{display:flex;gap:13px;align-items:center}.logo{color:var(--gold);background:#2c2516;border:1px solid #4b3d23;border-radius:12px;width:46px;height:46px;display:grid;place-items:center;font-size:27px}h1,h2,h3,p{margin:0}h1{font-size:26px;line-height:1.2;letter-spacing:-.035em}header p,.sub,footer{color:var(--muted);font-size:.85rem}header p{margin-top:5px}.pill,.share{border:1px solid #395136;background:#1c2a20;color:var(--green);font-size:.8rem;border-radius:7px;padding:5px 10px}.pill{border-radius:99px;white-space:nowrap}nav{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;background:var(--inset);border:1px solid var(--line);padding:6px;border-radius:12px;margin:19px 0 14px}button,.button{font:inherit;font-weight:650;font-size:.86rem;background:#24242b;color:var(--text);border:1px solid #32323b;border-radius:8px;padding:8px 12px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap}button:hover,.button:hover{filter:brightness(1.22)}button:disabled{opacity:.65;cursor:wait}nav button{border-color:transparent;background:transparent;color:var(--muted);white-space:normal}nav button.active,.primary{background:var(--gold);border-color:var(--gold);color:#181409}.panel{border:1px solid var(--line);border-radius:15px;padding:16px;background:var(--panel);margin-bottom:14px;box-shadow:0 8px 18px #0002}.head{margin-bottom:11px}h2{font-size:1rem;display:flex;align-items:center;gap:8px}h2 b{display:inline-grid;place-items:center;width:23px;height:23px;border-radius:6px;background:var(--gold);color:#211a0c}h3{font-size:.95rem}.connection{display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--inset);font-size:.85rem;margin-top:8px}.connection span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}.connection.green{background:#1b2720;border-color:#334839}.connection strong{color:var(--green)}label{font-size:.88rem;font-weight:550;display:block}input,textarea{font:inherit;color:var(--text);background:var(--inset);border:1px solid #35353e;border-radius:8px;padding:9px 11px;width:100%;min-width:0}input:focus,textarea:focus{outline:1px solid var(--gold)}input[type=checkbox]{width:auto;accent-color:var(--gold)}.line input{flex:1}.album{border:1px solid var(--line);background:var(--inset);border-radius:12px;padding:12px;margin:10px 0}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:9px}.stats div{background:#1d1d23;border:1px solid var(--line);border-radius:8px;color:var(--muted);font-size:.78rem;padding:6px 9px;min-width:0}.stats strong{display:block;color:var(--text);font-size:.87rem}.stats div:first-child strong{color:var(--green)}.share{margin-bottom:8px}.photos{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-top:5px}.photo{position:relative;display:block;width:100%;aspect-ratio:3/4;padding:0;overflow:hidden;background:#2b2423 center/cover}.photo img{display:block;width:100%;height:100%;object-fit:cover}.photo.sample{background-image:none;background-size:500% 100%;background-position:var(--pos) center}.photo span{position:absolute;bottom:5px;left:5px;right:auto;max-width:calc(100% - 10px);overflow:hidden;text-overflow:ellipsis;background:#111d;color:white;padding:1px 6px;border-radius:5px;font-size:.73rem}.kind-tag{position:absolute;top:6px;left:6px;font-style:normal;font-size:.66rem;font-weight:700;padding:1px 6px;border-radius:5px;border:1px solid #444;background:#141418d9;color:#ddd}.kind-tag.jpg{border-color:#3a5c3d;color:var(--green);background:#162419d9}.kind-tag.raw{border-color:#695426;color:var(--gold);background:#282011d9}.type-filters{display:inline-flex;gap:6px;flex-wrap:wrap}.type-filters button[aria-pressed=true]{border-color:var(--gold);color:var(--gold);background:#282214}.photo[aria-pressed=true]{outline:3px solid var(--gold);outline-offset:-3px}.photo[aria-pressed=true]::after{content:"✓";position:absolute;right:7px;top:7px;border-radius:50%;width:24px;background:var(--gold);color:#171109}.fields{display:grid;grid-template-columns:3fr 1.16fr;gap:12px}.fields input,.line input,#config input{margin-top:4px}.shortcuts{margin:8px 0;color:var(--muted);font-size:.8rem}.shortcuts button{padding:2px 8px;color:var(--gold)}.caption{background:var(--inset);border:1px solid var(--line);border-radius:8px;padding:7px 10px;font-size:.8rem;color:var(--muted);margin:10px 0}.caption strong{color:var(--gold);margin-left:7px;overflow-wrap:anywhere}.wide{width:100%;min-height:43px}.success{border-color:#3b5839;background:#17201a}.success h2{color:var(--green)}.success p{margin:7px 0;color:var(--muted);font-size:.86rem}.success textarea{display:block;margin-bottom:8px;resize:vertical;color:var(--green)}#notice{padding:9px 12px;background:#292317;border:1px solid #594a2c;border-radius:8px;margin-bottom:10px}dialog{background:var(--panel);border:1px solid var(--line);border-radius:14px;color:var(--text);padding:20px;width:min(480px,calc(100% - 30px))}dialog::backdrop{background:#000b}#config label,#config p{margin-bottom:12px}#lightbox{width:min(780px,calc(100% - 30px))}#largePhoto .photo{aspect-ratio:4/5;max-height:75vh;margin:auto;background-repeat:no-repeat}#largePhoto img{object-fit:contain}#closePhoto{float:right;margin:0 0 8px}li{margin-bottom:9px}#help a{color:var(--gold)}.record{padding:12px;background:var(--inset);border-radius:8px;margin-top:10px;overflow-wrap:anywhere}.record p{margin:6px 0}.guest-actions{margin-top:15px}footer{text-align:center;padding:10px 0 24px}[hidden]{display:none!important}@media(max-width:610px){main{margin-top:16px;width:calc(100% - 20px)}h1{font-size:21px}header p{font-size:.72rem}.logo{display:none}.panel{padding:11px}nav button{font-size:.76rem;padding:7px 4px}.line{flex-wrap:wrap}.line input{min-width:100%}.photos{gap:4px}.guest-grid{grid-template-columns:repeat(3,1fr)}.connection{flex-wrap:wrap}.fields{grid-template-columns:1.5fr 1fr}.shortcuts{flex-wrap:wrap}.stats{gap:4px}.stats div{padding:5px}.photo span{font-size:.63rem}}
    #results{padding:20px}#results .head{flex-wrap:wrap}#resultSearch{margin:5px 0}.result-actions,.record-head,.guest-head,.guest-tools,.receipt-meta{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.record-head,.guest-head,.receipt-meta{justify-content:space-between}.sheet-button{background:#1b2b20;border-color:#3b5b40;color:var(--green)}.record{border:1px solid var(--line);padding:14px;border-radius:12px}.record h3,.guest-head h2{color:var(--gold);font-size:1.12rem}.record-badge{border:1px solid #77404f;border-radius:99px;padding:4px 9px;color:#ffa1b1;background:#372029;white-space:nowrap}.record .record-codes{padding:11px;margin:8px 0 12px;background:#0d0d10;border:1px solid var(--line);border-radius:8px;font: .95rem monospace;color:var(--green)}.remove-record{margin-left:auto;color:#ffa4a4;background:#322020;border-color:#704040}.guest-page main{width:min(1260px,calc(100% - 28px));margin-top:14px}.guest-page header,.guest-page footer{display:none}.guest-page #guest{background:none;padding:0;border:0;box-shadow:none}.guest-tools{margin:12px 0}.guest-grid .photo{border-radius:8px}.guest-grid .photo span{left:0;bottom:0;max-width:100%;width:100%;padding:5px 10px;text-align:left;border-radius:0}.guest-grid .photo::after{content:"♡";position:absolute;bottom:4px;right:7px;border-radius:100%;background:#18181c;color:#eee;padding:0 5px}.guest-grid .photo[aria-pressed=true]{outline-color:#e95b7b}.guest-grid .photo[aria-pressed=true]::after{content:"♥";width:auto;top:auto;background:#e95b7b;color:#1a0d12}.guest-grid.fit .photo{aspect-ratio:1}.guest-grid.fit img{object-fit:contain}#favorites[aria-pressed=true],#fitPhotos[aria-pressed=true]{border-color:#e95b7b;color:#ffa1b1}.guest-actions{position:sticky;bottom:0;z-index:2;padding:10px 0;background:var(--page)}.pink{border:1px solid #f27390;background:#ed6080;color:#220b13;border-radius:99px;padding:9px 16px}#guestStatus{min-height:1.5em;color:var(--gold)}#receipt{text-align:center;width:min(440px,calc(100% - 28px))}#receipt h2{justify-content:center;color:var(--green);margin:8px 0 3px}#receiptMessage{font-size:.88rem;color:var(--muted);margin-bottom:14px}.receipt-check{display:grid;place-items:center;width:48px;height:48px;margin:auto;border-radius:50%;border:1px solid var(--green);color:var(--green);background:#223626;font-size:1.55rem}.receipt-meta{margin-bottom:6px}.receipt-meta button{color:var(--gold)}#receiptCodes{text-align:center;color:var(--green);resize:vertical;font-family:monospace}#receiptNotice{min-height:1.4em;color:var(--green);font-size:.82rem}.guest-head button{white-space:nowrap}@media(max-width:610px){#results{padding:12px}.guest-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.record-head{align-items:start}.remove-record{margin-left:0}}
    .guest-page main{width:min(1720px,calc(100% - 32px))}.guest-grid{grid-template-columns:repeat(auto-fill,minmax(min(145px,42vw),1fr));gap:10px}.album-tile{position:relative;min-width:0}.album-tile:has(.like-photo[aria-pressed=true]) .photo{outline:2px solid #ed6080;outline-offset:-2px}.guest-grid .zoom-photo::after{content:none}.like-photo{position:absolute;bottom:5px;right:5px;border-radius:50%;padding:0;width:30px;height:30px}.like-photo[aria-pressed=true]{background:#ed6080;color:#220b13}.guest-grid .photo span{padding-right:40px}.guest-actions{flex-wrap:wrap}.image-dialog{width:min(1250px,calc(100% - 20px));max-height:95vh}.zoom-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px}.zoom-bar input{width:110px}.zoom-area{overflow:auto;height:65vh;background:#09090c}.zoom-area img{display:block;width:100%;max-width:none;margin:auto}.photo-error{padding:8px;color:var(--muted)}#selectedDownloads a{margin:4px}#guestStatus{scroll-margin-bottom:70px}
    dialog.photo-viewer{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;border-radius:0;overflow:hidden;background:#0a0a0d;color:#fff}
.viewer-stage{position:absolute;inset:0;overflow:hidden;touch-action:none;user-select:none;cursor:grab}
.viewer-stage:active{cursor:grabbing}
.viewer-stage img{position:absolute;left:50%;top:50%;max-width:none;transform-origin:center;pointer-events:none}
.viewer-top,.viewer-controls{position:absolute;display:flex;align-items:center;gap:8px}
.viewer-top{top:10px;left:10px;right:10px;flex-wrap:wrap}
.viewer-top strong{flex:1;min-width:100px;overflow-wrap:anywhere;text-shadow:0 1px 6px #000}
.viewer-controls{bottom:12px;left:50%;transform:translateX(-50%)}
.photo-viewer button,.photo-viewer .button{border-radius:999px;background:#24242aeb;min-height:42px}
.photo-viewer [data-prev],.photo-viewer [data-next]{position:absolute;top:50%;transform:translateY(-50%);font-size:1.4rem}
.photo-viewer [data-prev]{left:10px}.photo-viewer [data-next]{right:10px}
.viewer-message{position:absolute;bottom:64px;left:12px;right:12px;text-align:center;pointer-events:none;text-shadow:0 2px 7px #000}
.tile-download{position:absolute;right:41px;bottom:4px;padding:4px 8px!important;border-radius:99px!important}
.guest-grid .photo span{padding-right:80px}
    .photo-frame{overflow:auto;scrollbar-gutter:stable}.frame-size{display:inline-flex;align-items:center;gap:8px;margin:4px 0}.frame-size input{width:5.5rem}
    </style></head><body class="guest-page"><main><section id="guest"><div class="guest-head"><div><h2>${escape_(data.name)}</h2><p class="sub" id="summary">${escape_(summaryParts.join(' · '))}</p></div><button id="favorites" aria-pressed="false">♡ Đã thích (0)</button></div><div class="guest-tools"><input id="photoSearch" type="search" placeholder="Tìm mã ảnh…" aria-label="Tìm mã ảnh"><div class="type-filters" role="group" aria-label="Phân loại JPG và RAW"><button type="button" data-kind="all" aria-pressed="true">Tất cả (${album.count})</button><button type="button" data-kind="jpg" aria-pressed="false">JPG (${album.jpgCount})</button><button type="button" data-kind="raw" aria-pressed="false">RAW (${album.rawCount})</button></div><button id="fitPhotos" aria-pressed="false">Đủ khung</button><button id="downloadAll">Tải toàn bộ</button></div><label class="frame-size">Số ảnh trong khung<input id="guestFrameSize" type="number" min="0" step="1" value="50" title="Nhập 0 để mở toàn bộ khung"></label><div class="photo-frame" tabindex="0" aria-label="Cuộn xem ảnh trong album"><div class="photos guest-grid">${tiles}</div></div><div class="guest-actions"><strong id="count">Đã chọn 0 ảnh</strong><button type="button" id="addMore" hidden>Chọn bổ sung</button><button type="button" id="downloadSelected" disabled>Tải ảnh đã chọn</button><button type="button" id="submit" class="pink" disabled>Gửi ảnh đã chọn</button></div><p id="guestStatus" role="status"></p></section></main><dialog id="receipt" aria-labelledby="receiptTitle"><div class="receipt-check" aria-hidden="true">✓</div><h2 id="receiptTitle">Đã gửi thành công về Studio!</h2><p id="receiptMessage"></p><div class="receipt-meta"><label for="receiptCodes">Danh sách mã đã lưu</label><button id="copyReceipt">Sao chép mã ảnh</button></div><label for="receiptScope">Nhóm ảnh</label><select id="receiptScope"><option value="all">Tất cả</option><option value="first">Gửi trước</option><option value="extra">Bổ sung</option></select><textarea id="receiptCodes" readonly rows="2"></textarea><p id="receiptNotice" role="status"></p><button id="closeReceipt" class="pink">Hoàn tất và quay lại xem ảnh</button></dialog><dialog class="photo-viewer" id="zoomDialog" aria-label="Xem ảnh lớn"></dialog><dialog class="photo-viewer" id="downloadDialog" aria-label="Tải ảnh đã chọn"><div class="head"><h2>Tải tệp gốc từ Drive</h2><button id="closeDownloads">Đóng</button></div><div id="selectedDownloads"></div></dialog><script>
    const createPhotoViewer = ${createPhotoViewer_.toString()};
    const sent = new Set(${JSON.stringify(saved)});
    const picked = new Set();
    const limit = ${data.limit};
    const token = ${JSON.stringify(token)};
    const byId = id => document.getElementById(id);
    const status = byId('guestStatus');
    const submit = document.getElementById('submit');
    const grid = document.querySelector('.guest-grid');
    const bindPhotoFrame = ${bindPhotoFrame_.toString()};
    bindPhotoFrame(byId('guestFrameSize'),grid);
    const dataUrlCache = new Map();
    function loadViewerSafePhoto(fileId, onDone, onFail) {
      if (dataUrlCache.has(fileId)) return onDone(dataUrlCache.get(fileId));
      google.script.run.withSuccessHandler(dataUrl => {
        dataUrlCache.set(fileId, dataUrl);
        onDone(dataUrl);
      }).withFailureHandler(err => {
        if (onFail) onFail(err);
      }).guestPhotoDataUrl(token, fileId);
    }
    grid.addEventListener('error', event => {
      const img = event.target;
      if (!img || img.tagName !== 'IMG') return;
      const tile = img.closest('.album-tile');
      if (!tile) return;
      const stage = Number(img.dataset.stage || '0');
      if (stage === 0 && tile.dataset.fallback) {
        img.dataset.stage = '1';
        img.src = tile.dataset.fallback;
        return;
      }
      if (stage < 2) {
        img.dataset.stage = '2';
        loadViewerSafePhoto(tile.dataset.id, url => { img.src = url; });
      }
    }, true);
    const favorites = byId('favorites');
    const search = byId('photoSearch');
    const fit = byId('fitPhotos');
    let activeKind = 'all';
    const kindButtons = Array.from(document.querySelectorAll('.type-filters button[data-kind]'));
    kindButtons.forEach(btn => {
      btn.onclick = () => {
        activeKind = btn.dataset.kind;
        kindButtons.forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
        filter();
      };
    });
    const filter = () => {
      const query = search.value.trim().replace(/^#/, '').toLowerCase();
      const onlySelected = favorites.getAttribute('aria-pressed') === 'true';
      for (const tile of grid.children) {
        const matchKind = activeKind === 'all' || tile.dataset.kind === activeKind;
        tile.hidden = !matchKind || !tile.dataset.name.includes(query) ||
          (onlySelected && !picked.has(tile.dataset.id) && !sent.has(tile.dataset.id));
      }
    };
    search.oninput = filter;
    favorites.onclick = () => {
      favorites.setAttribute('aria-pressed', String(favorites.getAttribute('aria-pressed') !== 'true'));
      filter();
    };
    fit.onclick = () => fit.setAttribute('aria-pressed', String(grid.classList.toggle('fit')));
    byId('closeReceipt').onclick = () => byId('receipt').close();
    byId('copyReceipt').onclick = async () => {
      const field = byId('receiptCodes');
      field.select();
      try {
        if (!document.execCommand('copy')) await navigator.clipboard.writeText(field.value);
        byId('receiptNotice').textContent = 'Đã sao chép mã ảnh.';
      } catch { byId('receiptNotice').textContent = 'Mã ảnh đã được chọn để bạn sao chép.'; }
    };
    let locked = false;
    let editing = !sent.size;
    const addMore = byId('addMore');
    const zoom = byId('zoomDialog');
    const downloads = byId('downloadSelected');
    const openViewer = createPhotoViewer(zoom, (fileId, cb) => loadViewerSafePhoto(fileId, cb, () => cb(null)));
    byId('closeDownloads').onclick = () => byId('downloadDialog').close();
    const toggle = tile => {
      if (!tile || locked || !editing || sent.has(tile.dataset.id)) return;
      const id = tile.dataset.id;
      status.textContent = '';
      if (picked.has(id)) picked.delete(id);
      else if (limit && sent.size + picked.size >= limit) {
        status.textContent = 'Bạn đã chọn đủ số ảnh cho phép.';
        if (zoom.open) window.alert(status.textContent);
        return;
      } else picked.add(id);
      const button = tile.querySelector('.like-photo');
      button.setAttribute('aria-pressed', String(picked.has(id)));
      button.textContent = picked.has(id) ? '♥' : '♡';
      refreshSelection();
    };
    function refreshSelection() {
      for (const tile of grid.children) {
        const sentAlready = sent.has(tile.dataset.id);
        const selected = sentAlready || picked.has(tile.dataset.id);
        const button = tile.querySelector('.like-photo');
        button.setAttribute('aria-pressed',String(selected));
        button.textContent = sentAlready ? '✓' : selected ? '♥' : '♡';
        button.disabled = locked || !editing || sentAlready;
      }
      byId('count').textContent = (sent.size ? 'Đã gửi ' + sent.size + ' ảnh · ' : '') + 'Đang chọn ' + picked.size + ' ảnh';
      submit.disabled = locked || !editing || !picked.size;
      submit.textContent = !editing ? 'Đã gửi' : sent.size ? 'Gửi bổ sung' : 'Gửi ảnh đã chọn';
      addMore.hidden = editing || !sent.size;
      addMore.disabled = Boolean(limit && sent.size >= limit);
      downloads.disabled = !sent.size && !picked.size;
      favorites.textContent = '♥ Đã thích (' + (sent.size + picked.size) + ')';
      filter();
    }
    addMore.onclick = () => {
      editing = true;
      status.textContent = 'Chọn thêm ảnh rồi bấm Gửi bổ sung.';
      refreshSelection();
    };
    refreshSelection();
    grid.addEventListener('click', event => {
      const tile = event.target.closest('.album-tile');
      if (!tile) return;
      if (event.target.closest('.like-photo')) return toggle(tile);
      if (!event.target.closest('.zoom-photo')) return;
      const visible = Array.from(grid.children).filter(item => !item.hidden);
      const entries = visible.map(item => ({
        tile:item, id:item.dataset.id, name:item.querySelector('img').closest('button').getAttribute('aria-label').slice(8),
        thumb:item.querySelector('img').getAttribute('src'), large:item.dataset.large, fallback:item.dataset.fallback, download:item.dataset.download
      }));
      openViewer(entries,visible.indexOf(tile),entry => toggle(entry.tile), entry => {
        const id = entry.tile.dataset.id;
        return {editable:editing && !locked && !sent.has(id),sent:sent.has(id),picked:picked.has(id)};
      });
    });
    function showDownloads(all) {
      const list = byId('selectedDownloads');
      list.replaceChildren();
      for (const tile of grid.children) {
        if (!all && !picked.has(tile.dataset.id) && !sent.has(tile.dataset.id)) continue;
        const anchor = document.createElement('a');
        anchor.href = tile.dataset.download;
        anchor.target = '_blank';
        anchor.rel = 'noopener';
        anchor.className = 'button';
        anchor.textContent = tile.querySelector('.zoom-photo').getAttribute('aria-label').slice(8);
        list.append(anchor);
      }
      byId('downloadDialog').showModal();
    }
    downloads.onclick = () => showDownloads(false);
    byId('downloadAll').onclick = () => showDownloads(true);
    let statusPending = false;
    let linkClosed = false;
    function checkLinkStatus() {
      if (statusPending || linkClosed || document.hidden) return;
      statusPending = true;
      google.script.run.withSuccessHandler(result => {
        statusPending = false;
        if (!result.locked && !result.deleted) return;
        linkClosed = true;
        const message = document.createElement('p');
        message.textContent = result.deleted ? 'Album này đã bị xóa.' : 'Chủ album đã ngừng chia sẻ link này.';
        const main = document.createElement('main');
        main.append(message);
        document.body.replaceChildren(main);
      }).withFailureHandler(() => { statusPending = false; }).guestLinkStatus(token);
    }
    setInterval(checkLinkStatus,20000);
    document.addEventListener('visibilitychange',checkLinkStatus);
    submit.onclick = () => {
      if (linkClosed || locked || !picked.size) return;
      locked = true;
      refreshSelection();
      status.textContent = 'Đang gửi ảnh đã chọn…';
      google.script.run.withSuccessHandler(result => {
        if (linkClosed) return;
        status.textContent = 'Đã gửi ' + result.count + ' ảnh cho studio.';
        const supplement = sent.size > 0;
        result.ids.forEach(id => sent.add(id));
        picked.clear();
        locked = false;
        editing = false;
        refreshSelection();
        byId('receiptMessage').textContent = supplement
          ? (result.extra ? 'Đã gửi bổ sung lần ' + result.supplements + ' · ' + result.extra + ' ảnh mới. Tổng cộng ' + result.count + ' ảnh.' : 'Các ảnh này đã có trong kết quả.')
          : 'Studio đã nhận danh sách ' + result.count + ' ảnh. Cảm ơn bạn!';
        const groups = {all:result.codes,first:result.firstCodes,extra:result.supplementCodes};
        const scope = byId('receiptScope');
        scope.options[2].disabled = !groups.extra.length;
        scope.value = 'all';
        scope.onchange = () => { byId('receiptCodes').value = groups[scope.value].join(', '); };
        scope.onchange();
        byId('receipt').showModal();
      }).withFailureHandler(error => {
        if (linkClosed) return;
        locked = false;
        refreshSelection();
        status.textContent = error.message;
      }).submitSelection(token, Array.from(picked));
    };
    </script></body></html>`;
    return HtmlService.createHtmlOutput(html).setTitle(data.name).addMetaTag('viewport', 'width=device-width, initial-scale=1');
  } catch (error) {
    return HtmlService.createHtmlOutput('<p>' + escape_(error.message) + '</p>').setTitle('Album chọn ảnh');
  }
}

function createPhotoViewer_(dialog, onViewerFallback) {
  dialog.innerHTML = '<div class="viewer-stage"><img draggable="false" alt=""></div>' +
    '<div class="viewer-top"><button data-close aria-label="Đóng">✕</button><strong></strong><a class="button" target="_blank" rel="noopener">Tải tệp gốc</a><button data-like>♡ Chọn ảnh</button></div>' +
    '<button data-prev aria-label="Ảnh trước">‹</button><button data-next aria-label="Ảnh sau">›</button>' +
    '<div class="viewer-controls"><button data-minus aria-label="Thu nhỏ">−</button><button data-reset aria-label="Về kích thước vừa khung">100%</button><button data-plus aria-label="Phóng to">+</button></div><p class="viewer-message" role="status"></p>';
  const get = selector => dialog.querySelector(selector);
  const stage = get('.viewer-stage');
  const image = get('img');
  const message = get('.viewer-message');
  const pointers = new Map();
  let entries = [], index = 0, scale = 1, x = 0, y = 0;
  let baseWidth = 0, baseHeight = 0;
  let onToggle, getChoice;

  function draw() {
    const maxX = Math.max(0, (baseWidth * scale - stage.clientWidth) / 2);
    const maxY = Math.max(0, (baseHeight * scale - stage.clientHeight) / 2);
    x = Math.max(-maxX, Math.min(maxX, x));
    y = Math.max(-maxY, Math.min(maxY, y));
    image.style.transform = 'translate(-50%, -50%) translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
    get('[data-reset]').textContent = Math.round(scale * 100) + '%';
  }
  function fit() {
    if (!image.naturalWidth || !dialog.open) return;
    const ratio = Math.min(stage.clientWidth / image.naturalWidth, stage.clientHeight / image.naturalHeight, 1);
    baseWidth = image.naturalWidth * ratio;
    baseHeight = image.naturalHeight * ratio;
    image.style.width = baseWidth + 'px';
    image.style.height = baseHeight + 'px';
    draw();
  }
  function zoom(next, clientX, clientY, shiftX = 0, shiftY = 0) {
    const rect = stage.getBoundingClientRect();
    const anchorX = (clientX ?? rect.left + rect.width / 2) - rect.left - rect.width / 2;
    const anchorY = (clientY ?? rect.top + rect.height / 2) - rect.top - rect.height / 2;
    const target = Math.min(8, Math.max(1, next));
    x = anchorX - (anchorX - x) * target / scale + shiftX;
    y = anchorY - (anchorY - y) * target / scale + shiftY;
    scale = target;
    draw();
  }
  function refreshChoice() {
    const button = get('[data-like]');
    button.hidden = !onToggle;
    if (!onToggle) return;
    const choice = getChoice(entries[index]);
    button.disabled = !choice.editable;
    button.textContent = choice.sent ? '✓ Đã gửi' : choice.picked ? '♥ Đã chọn' : '♡ Chọn ảnh';
    button.setAttribute('aria-pressed', String(choice.sent || choice.picked));
  }
  function show(position) {
    index = Math.max(0, Math.min(entries.length - 1, position));
    const item = entries[index];
    pointers.clear();
    x = y = 0;
    scale = 1;
    message.textContent = '';
    image.alt = item.name;
    image.hidden = false;
    image.dataset.stage = '0';
    image.dataset.fallback = item.fallback || '';
    image.dataset.thumb = item.thumb || '';
    image.src = item.large;
    get('strong').textContent = item.name + ' · ' + (index + 1) + '/' + entries.length;
    const download = get('a');
    download.hidden = !item.download;
    if (item.download) download.href = item.download;
    get('[data-prev]').disabled = index === 0;
    get('[data-next]').disabled = index === entries.length - 1;
    refreshChoice();
    draw();
  }
  image.onload = fit;
  image.onerror = () => {
    const st = Number(image.dataset.stage || '0');
    if (st === 0 && image.dataset.fallback) {
      image.dataset.stage = '1';
      image.src = image.dataset.fallback;
      return;
    }
    if (st === 1 && image.dataset.thumb) {
      image.dataset.stage = '2';
      image.src = image.dataset.thumb;
      message.textContent = 'Đang dùng ảnh xem trước của Drive.';
      return;
    }
    const item = entries[index];
    if (st < 3 && typeof onViewerFallback === 'function' && item && item.id) {
      image.dataset.stage = '3';
      message.textContent = 'Đang tải ảnh qua Studio...';
      onViewerFallback(item.id, dataUrl => {
        if (entries[index] !== item) return;
        if (dataUrl) {
          message.textContent = '';
          image.hidden = false;
          image.src = dataUrl;
        } else {
          image.hidden = true;
          message.textContent = 'Drive chưa có bản xem trước. Hãy tải tệp gốc để kiểm tra ảnh.';
        }
      });
      return;
    }
    image.hidden = true;
    message.textContent = 'Drive chưa có bản xem trước. Hãy tải tệp gốc để kiểm tra ảnh.';
  };
  stage.addEventListener('wheel', event => {
    event.preventDefault();
    zoom(scale * Math.exp(-event.deltaY * (event.deltaMode ? 0.035 : 0.002)), event.clientX, event.clientY);
  }, { passive: false });
  stage.onpointerdown = event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (pointers.size >= 2) return;
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  };
  stage.onpointermove = event => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const after = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, after);
    if (pointers.size === 2) {
      const other = Array.from(pointers.entries()).find(([id]) => id !== event.pointerId)[1];
      const distance = Math.hypot(before.x - other.x, before.y - other.y);
      if (distance) zoom(scale * Math.hypot(after.x - other.x, after.y - other.y) / distance,
        (before.x + other.x) / 2, (before.y + other.y) / 2, (after.x - before.x) / 2, (after.y - before.y) / 2);
    } else {
      x += after.x - before.x;
      y += after.y - before.y;
      draw();
    }
  };
  stage.onpointerup = stage.onpointercancel = stage.onlostpointercapture = event => pointers.delete(event.pointerId);
  stage.ondblclick = event => zoom(scale > 1 ? 1 : 2, event.clientX, event.clientY);
  get('[data-close]').onclick = () => dialog.close();
  get('[data-prev]').onclick = () => show(index - 1);
  get('[data-next]').onclick = () => show(index + 1);
  get('[data-plus]').onclick = () => zoom(scale * 1.25);
  get('[data-minus]').onclick = () => zoom(scale / 1.25);
  get('[data-reset]').onclick = () => zoom(1);
  get('[data-like]').onclick = () => {
    onToggle(entries[index]);
    refreshChoice();
  };
  dialog.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') show(index - 1);
    if (event.key === 'ArrowRight') show(index + 1);
  });
  dialog.addEventListener('close', () => pointers.clear());
  window.addEventListener('resize', fit);
  return (items, position, toggle, choice) => {
    entries = items;
    if (!entries.length) return;
    onToggle = toggle;
    getChoice = choice;
    dialog.showModal();
    show(position);
  };
}

function bindPhotoFrame_(input, grid) {
  const frame = grid.parentElement;
  function resize() {
    const tile = grid.querySelector(':scope > :not([hidden])');
    const requested = Number(input.value);
    if (!tile || requested <= 0 || !grid.clientWidth) {
      frame.style.maxHeight = '';
      return;
    }
    const style = getComputedStyle(grid);
    const columns = Math.max(1, style.gridTemplateColumns.trim().split(/\s+/).filter(track => parseFloat(track) > 0).length);
    const rows = Math.ceil(requested / columns);
    const gap = parseFloat(style.rowGap) || 0;
    const margin = parseFloat(style.marginTop) || 0;
    frame.style.maxHeight = Math.ceil(rows * tile.getBoundingClientRect().height + (rows - 1) * gap + margin) + 'px';
  }
  input.addEventListener('input', resize);
  new ResizeObserver(resize).observe(grid);
  resize();
}


function adminStudioRequest(key, action, parameters) {
  const input = Object.assign({}, parameters || {}, {key,action});
  return JSON.parse(doPost({postData:{contents:JSON.stringify(input)}}).getContent());
}

const ADMIN_HTML_TEMPLATE = "<!doctype html><html lang=\"vi\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta name=\"description\" content=\"Tạo album chọn ảnh và quản lý kết quả cho studio.\"><title>Studio Chọn Ảnh</title><style>\n:root{color-scheme:dark;--page:#101012;--panel:#1a1a1f;--inset:#111115;--line:#2d2d35;--muted:#aaa9b4;--text:#f2f0f4;--gold:#dbb957;--green:#9dda9c}*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 90% 0%,#211c14 0%,transparent 43%),var(--page);font:16px/1.5 Inter,system-ui,sans-serif;color:var(--text);min-height:100vh}main{width:calc(100% - 48px);margin:24px auto 0}header,.head,.line,.shortcuts,.guest-actions{display:flex;gap:10px;align-items:center}header,.head,.shortcuts,.guest-actions{justify-content:space-between}.brand{display:flex;gap:13px;align-items:center}.logo{color:var(--gold);background:#2c2516;border:1px solid #4b3d23;border-radius:12px;width:46px;height:46px;display:grid;place-items:center;font-size:27px}h1,h2,h3,p{margin:0}h1{font-size:26px;line-height:1.2;letter-spacing:-.035em}header p,.sub,footer{color:var(--muted);font-size:.85rem}header p{margin-top:5px}.pill,.share{border:1px solid #395136;background:#1c2a20;color:var(--green);font-size:.8rem;border-radius:7px;padding:5px 10px}.pill{border-radius:99px;white-space:nowrap}nav{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;background:var(--inset);border:1px solid var(--line);padding:6px;border-radius:12px;margin:19px 0 14px}button,.button{font:inherit;font-weight:650;font-size:.86rem;background:#24242b;color:var(--text);border:1px solid #32323b;border-radius:8px;padding:8px 12px;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap}button:hover,.button:hover{filter:brightness(1.22)}button:disabled{opacity:.65;cursor:wait}nav button{border-color:transparent;background:transparent;color:var(--muted);white-space:normal}nav button[aria-pressed=true],.primary{background:var(--gold);border-color:var(--gold);color:#181409}.panel{border:1px solid var(--line);border-radius:15px;padding:16px;background:var(--panel);margin-bottom:14px;box-shadow:0 8px 18px #0002}.head{margin-bottom:11px}h2{font-size:1rem;display:flex;align-items:center;gap:8px}h2 b{display:inline-grid;place-items:center;width:23px;height:23px;border-radius:6px;background:var(--gold);color:#211a0c}h3{font-size:.95rem}.connection{display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--inset);font-size:.85rem;margin-top:8px}.connection span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}.connection.green{background:#1b2720;border-color:#334839}.connection strong{color:var(--green)}label{font-size:.88rem;font-weight:550;display:block}input,textarea{font:inherit;color:var(--text);background:var(--inset);border:1px solid #35353e;border-radius:8px;padding:9px 11px;width:100%;min-width:0}input:focus,textarea:focus{outline:1px solid var(--gold)}input[type=checkbox]{width:auto;accent-color:var(--gold)}.line input{flex:1}.album{border:1px solid var(--line);background:var(--inset);border-radius:12px;padding:12px;margin:10px 0}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:9px}.stats div{background:#1d1d23;border:1px solid var(--line);border-radius:8px;color:var(--muted);font-size:.78rem;padding:6px 9px;min-width:0}.stats strong{display:block;color:var(--text);font-size:.87rem}.stats div:first-child strong{color:var(--green)}.share{margin-bottom:8px}.photos{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin-top:5px}.photo{position:relative;display:block;width:100%;aspect-ratio:3/4;padding:0;overflow:hidden;background:#2b2423 center/cover}.photo img{display:block;width:100%;height:100%;object-fit:cover}.photo.sample{background-image:url(wedding.webp);background-size:500% 100%;background-position:var(--pos) center}.photo span{position:absolute;bottom:5px;left:5px;right:auto;max-width:calc(100% - 10px);overflow:hidden;text-overflow:ellipsis;background:#111d;color:white;padding:1px 6px;border-radius:5px;font-size:.73rem}.photo[aria-pressed=true]{outline:3px solid var(--gold);outline-offset:-3px}.photo[aria-pressed=true]::after{content:\"✓\";position:absolute;right:7px;top:7px;border-radius:50%;width:24px;background:var(--gold);color:#171109}.fields{display:grid;grid-template-columns:3fr 1.16fr;gap:12px}.fields input,.line input,#config input{margin-top:4px}.shortcuts{margin:8px 0;color:var(--muted);font-size:.8rem}.shortcuts button{padding:2px 8px;color:var(--gold)}.caption{background:var(--inset);border:1px solid var(--line);border-radius:8px;padding:7px 10px;font-size:.8rem;color:var(--muted);margin:10px 0}.caption strong{color:var(--gold);margin-left:7px;overflow-wrap:anywhere}.wide{width:100%;min-height:43px}.success{border-color:#3b5839;background:#17201a}.success h2{color:var(--green)}.success p{margin:7px 0;color:var(--muted);font-size:.86rem}.success textarea{display:block;margin-bottom:8px;resize:vertical;color:var(--green)}#notice{padding:9px 12px;background:#292317;border:1px solid #594a2c;border-radius:8px;margin-bottom:10px}dialog{background:var(--panel);border:1px solid var(--line);border-radius:14px;color:var(--text);padding:20px;width:min(480px,calc(100% - 30px))}dialog::backdrop{background:#000b}#config label,#config p{margin-bottom:12px}li{margin-bottom:9px}.record{padding:12px;background:var(--inset);border-radius:8px;margin-top:10px;overflow-wrap:anywhere}.record p{margin:6px 0}.guest-actions{margin-top:15px}footer{text-align:center;padding:10px 0 24px}[hidden]{display:none!important}@media(max-width:610px){main{margin-top:16px;width:calc(100% - 20px)}h1{font-size:21px}header p{font-size:.72rem}.logo{display:none}.panel{padding:11px}nav button{font-size:.76rem;padding:7px 4px}.line{flex-wrap:wrap}.line input{min-width:100%}.photos{gap:4px}.guest-grid{grid-template-columns:repeat(3,1fr)}.connection{flex-wrap:wrap}.fields{grid-template-columns:1.5fr 1fr}.shortcuts{flex-wrap:wrap}.stats{gap:4px}.stats div{padding:5px}.photo span{font-size:.63rem}}\n#results{padding:20px}#results .head{flex-wrap:wrap}#resultSearch{margin:5px 0}.result-actions,.record-head,.guest-head,.guest-tools,.receipt-meta{display:flex;gap:8px;align-items:center}.result-actions{flex-wrap:wrap}.record-head,.guest-head,.receipt-meta{justify-content:space-between}.sheet-button{background:#1b2b20;border-color:#3b5b40;color:var(--green)}.record{border:1px solid var(--line);padding:14px;border-radius:12px}.record h3,.guest-head h2{color:var(--gold);font-size:1.12rem}.record-badge{border:1px solid #77404f;border-radius:99px;padding:4px 9px;color:#ffa1b1;background:#372029;white-space:nowrap}.record .record-codes{padding:11px;margin:8px 0 12px;background:#0d0d10;border:1px solid var(--line);border-radius:8px;font: .95rem monospace;color:var(--green)}.remove-record{margin-left:auto;color:#ffa4a4;background:#322020;border-color:#704040}.guest-page main{width:min(1260px,calc(100% - 28px));margin-top:14px}.guest-page header,.guest-page footer{display:none}.guest-page #guest{background:none;padding:0;border:0;box-shadow:none}.guest-tools{margin:12px 0}.guest-grid .photo{border-radius:8px}.guest-grid .photo span{left:0;bottom:0;max-width:100%;width:100%;padding:5px 10px;text-align:left;border-radius:0}.guest-grid .photo::after{content:\"♡\";position:absolute;bottom:4px;right:7px;border-radius:100%;background:#18181c;color:#eee;padding:0 5px}.guest-grid .photo[aria-pressed=true]{outline-color:#e95b7b}.guest-grid .photo[aria-pressed=true]::after{content:\"♥\";width:auto;top:auto;background:#e95b7b;color:#1a0d12}.guest-grid.fit .photo{aspect-ratio:1}.guest-grid.fit img{object-fit:contain}#favorites[aria-pressed=true],#fitPhotos[aria-pressed=true]{border-color:#e95b7b;color:#ffa1b1}.guest-actions{position:sticky;bottom:0;z-index:2;padding:10px 0;background:var(--page)}.pink{border:1px solid #f27390;background:#ed6080;color:#220b13;border-radius:99px;padding:9px 16px}#guestStatus{min-height:1.5em;color:var(--gold)}#receipt{text-align:center;width:min(440px,calc(100% - 28px))}#receipt h2{justify-content:center;color:var(--green);margin:8px 0 3px}#receiptMessage{font-size:.88rem;color:var(--muted);margin-bottom:14px}.receipt-check{display:grid;place-items:center;width:48px;height:48px;margin:auto;border-radius:50%;border:1px solid var(--green);color:var(--green);background:#223626;font-size:1.55rem}.receipt-meta{margin-bottom:6px}.receipt-meta button{color:var(--gold)}#receiptCodes{text-align:center;color:var(--green);resize:vertical;font-family:monospace}#receiptNotice{min-height:1.4em;color:var(--green);font-size:.82rem}.guest-head button{white-space:nowrap}@media(max-width:610px){#results{padding:12px}.guest-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.record-head{align-items:start}.remove-record{margin-left:0}}\nnav{grid-template-columns:repeat(3,minmax(0,1fr))}.code-download{display:inline-block;color:var(--gold);margin-top:12px;font-size:.88rem}\n\n#preview{grid-template-columns:repeat(auto-fill,minmax(min(150px,40vw),1fr));gap:10px}#preview .photo{content-visibility:auto;contain-intrinsic-size:auto 200px}#previewCount{text-align:right}\n#resultFiles{width:min(740px,calc(100% - 30px));max-height:85vh}#resultFileLinks{display:grid;gap:7px;margin-top:12px}#resultFileLinks a{white-space:normal;overflow-wrap:anywhere;justify-content:flex-start}\ndialog.photo-viewer{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;border-radius:0;overflow:hidden;background:#0a0a0d;color:#fff}\n.viewer-stage{position:absolute;inset:0;overflow:hidden;touch-action:none;user-select:none;cursor:grab}\n.viewer-stage:active{cursor:grabbing}\n.viewer-stage img{position:absolute;left:50%;top:50%;max-width:none;transform-origin:center;pointer-events:none}\n.viewer-top,.viewer-controls{position:absolute;display:flex;align-items:center;gap:8px}\n.viewer-top{top:10px;left:10px;right:10px;flex-wrap:wrap}\n.viewer-top strong{flex:1;min-width:100px;overflow-wrap:anywhere;text-shadow:0 1px 6px #000}\n.viewer-controls{bottom:12px;left:50%;transform:translateX(-50%)}\n.photo-viewer button,.photo-viewer .button{border-radius:999px;background:#24242aeb;min-height:42px}\n.photo-viewer [data-prev],.photo-viewer [data-next]{position:absolute;top:50%;transform:translateY(-50%);font-size:1.4rem}\n.photo-viewer [data-prev]{left:10px}.photo-viewer [data-next]{right:10px}\n.viewer-message{position:absolute;bottom:64px;left:12px;right:12px;text-align:center;pointer-events:none;text-shadow:0 2px 7px #000}\n.tile-download{position:absolute;right:41px;bottom:4px;padding:4px 8px!important;border-radius:99px!important}\n.guest-grid .photo span{padding-right:80px}\n.stats{grid-template-columns:repeat(4,minmax(0,1fr))}#drivePreviewTools,#drivePreview,#resultFileFallback{margin-top:12px}#drivePreview iframe{width:100%;height:min(70vh,760px);border:1px solid var(--line);border-radius:8px;background:white}@media(max-width:610px){.stats{grid-template-columns:repeat(2,minmax(0,1fr))}}\n.record-scopes{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}.record-scopes:empty{display:none}.record-scopes button[aria-pressed=true]{background:var(--gold);border-color:var(--gold);color:#181409}\n#deleteConfirm p{margin:12px 0}\n#renameAlbum label{margin:12px 0}#renameAlbum .result-actions{margin-top:10px}\n.supplement-history:not(:empty){display:grid;gap:6px;margin-top:12px}.supplement-history details{padding:8px 10px;border:1px solid var(--line);border-radius:8px}.supplement-history summary{cursor:pointer;color:var(--gold)}#supplementNotification{background:var(--inset);color:var(--gold);padding:10px;margin-top:10px;border-radius:8px;overflow-wrap:anywhere}\n.supplement-round{padding:8px 10px;border:1px solid var(--line);border-radius:8px}.supplement-round h4{margin:0;color:var(--gold)}.supplement-history:not([hidden])+.result-actions{margin-top:10px}\n.photo-frame{overflow:auto;scrollbar-gutter:stable}.frame-size{display:inline-flex;align-items:center;gap:8px;margin:4px 0}.frame-size input{width:5.5rem}#previewPanel>.head{flex-wrap:wrap}#previewCount{margin-left:auto}\n#resultAlbumFilter{margin:8px 0 10px;justify-content:space-between}#resultAlbumLabel{color:var(--gold)}\n\n.frame-size select{font:inherit;color:var(--text);background:var(--inset);border:1px solid var(--line);border-radius:8px;padding:8px}.download-source{margin-left:auto} #preview .photo img{background:#24242b}\n</style></head>\n<body><main>\n<header><div class=\"brand\"><span class=\"logo\" aria-hidden=\"true\">▧</span><div><h1>Studio Chọn Ảnh</h1><p>Tạo link gửi khách · Lưu Google Sheets · Lọc ảnh Lightroom</p></div></div><span class=\"pill\" id=\"mode\">● Chưa kết nối</span></header>\n<nav id=\"nav\" aria-label=\"Quản lý studio\"><button data-tab=\"create\" aria-pressed=\"true\">⌁ &nbsp; Tạo link gửi khách</button><button data-tab=\"results\" aria-pressed=\"false\">▤ &nbsp; Kết quả khách gửi <span id=\"count\"></span></button><button data-tab=\"history\" aria-pressed=\"false\">◷ &nbsp; Lịch sử link</button></nav>\n<div id=\"notice\" role=\"status\" hidden></div>\n<section id=\"create\">\n<article class=\"panel\"><div class=\"head\"><h2><b>1</b> Kết nối Google Apps Script và Sheets</h2><button id=\"settings\">Cài đặt</button></div>\n<div class=\"connection\"><strong id=\"webStatus\"></strong><span id=\"webAddress\"></span><button id=\"check\">Kiểm tra</button></div>\n<div class=\"connection green\"><strong>▤ Bảng lưu kết quả</strong><span id=\"sheetName\"></span><a id=\"sheetOpen\" class=\"button\" target=\"_blank\" rel=\"noopener\" hidden>Mở Google Sheets</a></div></article>\n<article class=\"panel\"><div class=\"head\"><h2><b>2</b> Thư mục ảnh và thông tin khách hàng</h2><button id=\"reset\">Làm mới</button></div>\n<label for=\"drive\">Link thư mục ảnh trên Google Drive</label><div class=\"line\"><input id=\"drive\" type=\"url\" placeholder=\"https://drive.google.com/drive/folders/…\"><button id=\"paste\">Dán nhanh</button><button id=\"load\">Tải ảnh</button></div>\n<div class=\"album\"><div class=\"head\"><h3 id=\"folderName\"></h3><button id=\"nameFromFolder\">Dùng tên thư mục</button></div><div class=\"stats\"><div>Số lượng ảnh<strong id=\"fileCount\"></strong></div><div>Tổng dung lượng<strong id=\"size\"></strong></div><div>Ảnh sửa gần nhất trên Drive<strong id=\"modified\"></strong></div><div>Studio tải ảnh lúc<strong id=\"loadedAt\"></strong></div></div><p class=\"share\" id=\"albumStatus\"></p></div>\n<form id=\"generate\"><div class=\"fields\"><label>Tên khách hàng<input id=\"client\" required maxlength=\"100\"></label><label>Giới hạn ảnh (0 = Tự do)<input id=\"limit\" type=\"number\" min=\"0\" max=\"10000\" step=\"1\" value=\"0\" required></label></div><div class=\"shortcuts\"><div>Chèn nhanh <button type=\"button\" data-char=\"&\">&amp;</button> <button type=\"button\" data-char=\"-\">−</button> <button type=\"button\" data-char=\"+\">+</button> <button type=\"button\" data-char=\"_\">_</button></div><label><input id=\"strip\" type=\"checkbox\"> Bỏ dấu tiếng Việt</label></div><div class=\"caption\">Tiêu đề trên trang chọn ảnh <strong id=\"caption\"></strong></div><button class=\"primary wide\">Tạo và copy link gửi khách</button></form></article>\n<article class=\"panel\" id=\"previewPanel\" hidden><div class=\"head\"><h2>Ảnh xem trước trong thư mục</h2><label class=\"frame-size\">Loại ảnh <select id=\"previewKind\"><option value=\"all\">Tất cả</option><option value=\"jpg\">JPG</option><option value=\"raw\">RAW</option></select></label><span class=\"sub\" id=\"previewCount\"></span><label class=\"frame-size\">Số ảnh trong khung<input id=\"previewFrameSize\" type=\"number\" min=\"0\" step=\"1\" value=\"50\" title=\"Nhập 0 để mở toàn bộ khung\"></label></div><div class=\"photo-frame\" tabindex=\"0\" aria-label=\"Cuộn xem ảnh trong thư mục\"><div class=\"photos\" id=\"preview\"></div></div><div id=\"drivePreviewTools\" class=\"result-actions\" hidden><button id=\"showDrivePreview\" type=\"button\" aria-expanded=\"false\">Xem toàn bộ thư mục trong Studio</button><a id=\"previewDriveLink\" class=\"button\" target=\"_blank\" rel=\"noopener\">Mở thư mục trên Drive</a></div><div id=\"drivePreview\" hidden></div></article>\n<article id=\"generated\" class=\"panel success\" hidden><h2>✓ Link chọn ảnh đã sẵn sàng</h2><p id=\"linkDetails\"></p><textarea id=\"link\" readonly aria-label=\"Link chọn ảnh\"></textarea><div class=\"line\"><button id=\"copyLink\" class=\"primary\">Copy link</button><a id=\"openLink\" class=\"button\" target=\"_blank\" rel=\"noopener\">Mở trang chọn ảnh</a><button id=\"generatedResults\" type=\"button\">Xem kết quả album này</button></div></article>\n</section>\n<section id=\"results\" class=\"panel\" hidden><div class=\"head\"><h2>Danh sách ảnh khách đã gửi</h2><div class=\"result-actions\"><a id=\"resultsSheet\" class=\"button sheet-button\" target=\"_blank\" rel=\"noopener\" hidden>Mở Google Sheets</a><button id=\"refresh\" class=\"primary\">Làm mới dữ liệu</button></div></div><div id=\"resultAlbumFilter\" class=\"result-actions\" hidden><strong id=\"resultAlbumLabel\"></strong><button id=\"clearResultAlbum\" type=\"button\">Xem tất cả album</button></div><input id=\"resultSearch\" type=\"search\" aria-label=\"Tìm theo tên khách hàng hoặc mã ảnh\" placeholder=\"Tìm theo tên khách hàng hoặc mã ảnh…\"><p class=\"sub\" id=\"resultsNote\"></p><p id=\"supplementNotification\" class=\"sub\" role=\"status\" hidden></p><div id=\"records\"></div></section>\n<section id=\"history\" class=\"panel\" hidden><div class=\"head\"><h2>Lịch sử link album</h2><button id=\"refreshHistory\">Làm mới</button></div><p class=\"sub\" id=\"historyNote\"></p><div id=\"historyLinks\"></div></section>\n<footer>Studio Chọn Ảnh</footer>\n</main>\n<dialog id=\"config\"><form id=\"configForm\"><div class=\"head\"><h2>Cài đặt kết nối</h2><button type=\"button\" id=\"closeConfig\" aria-label=\"Đóng\">✕</button></div><label>URL Google Apps Script<input id=\"endpoint\" type=\"url\" placeholder=\"https://script.google.com/macros/s/…/exec\"></label><label>Khóa quản trị<input id=\"key\" type=\"password\" autocomplete=\"off\"></label><p class=\"sub\">URL và khóa được lưu trong trình duyệt này.</p><button class=\"primary wide\">Lưu cấu hình</button></form></dialog>\n<dialog id=\"lightbox\" class=\"photo-viewer\" aria-label=\"Xem ảnh lớn\"></dialog>\n<dialog id=\"resultFiles\" aria-labelledby=\"resultFilesTitle\"><div class=\"head\"><h2 id=\"resultFilesTitle\">Ảnh khách đã chọn</h2><button id=\"closeResultFiles\" type=\"button\">Đóng</button></div><p class=\"sub\" id=\"resultFilesNote\" role=\"status\"></p><div id=\"resultFileLinks\"></div><div id=\"resultFileFallback\" class=\"result-actions\" hidden><button id=\"resultPickLocal\" type=\"button\">Đối chiếu thư mục trên máy</button><a id=\"resultOpenDrive\" class=\"button\" target=\"_blank\" rel=\"noopener\">Mở thư mục trên Drive</a></div></dialog>\n<input id=\"localFolder\" type=\"file\" webkitdirectory multiple hidden>\n<dialog id=\"renameAlbum\" aria-labelledby=\"renameTitle\"><form id=\"renameForm\"><h2 id=\"renameTitle\">Đổi tên album trong lịch sử</h2><label>Tên album<input id=\"renameValue\" required maxlength=\"100\" autofocus></label><p id=\"renameStatus\" class=\"sub\" role=\"status\"></p><div class=\"result-actions\"><button id=\"cancelRename\" type=\"button\">Hủy</button><button id=\"saveRename\" type=\"submit\" class=\"primary\">Lưu tên</button></div></form></dialog>\n<dialog id=\"deleteConfirm\" aria-labelledby=\"deleteTitle\"><form method=\"dialog\"><h2 id=\"deleteTitle\">Xác nhận xóa</h2><p id=\"deleteMessage\"></p><div class=\"result-actions\"><button value=\"cancel\" autofocus>Hủy</button><button value=\"confirm\" class=\"remove-record\">Xác nhận xóa</button></div></form></dialog>\n<script>\nfunction createPhotoViewer(dialog) {\n  dialog.innerHTML = '<div class=\"viewer-stage\"><img draggable=\"false\" alt=\"\"></div>' +\n    '<div class=\"viewer-top\"><button data-close aria-label=\"Đóng\">✕</button><strong></strong><a class=\"button\" target=\"_blank\" rel=\"noopener\">Tải tệp gốc</a><button data-like>♡ Chọn ảnh</button></div>' +\n    '<button data-prev aria-label=\"Ảnh trước\">‹</button><button data-next aria-label=\"Ảnh sau\">›</button>' +\n    '<div class=\"viewer-controls\"><button data-minus aria-label=\"Thu nhỏ\">−</button><button data-reset aria-label=\"Về kích thước vừa khung\">100%</button><button data-plus aria-label=\"Phóng to\">+</button></div><p class=\"viewer-message\" role=\"status\"></p>';\n  const get = selector => dialog.querySelector(selector);\n  const stage = get('.viewer-stage');\n  const image = get('img');\n  const message = get('.viewer-message');\n  const pointers = new Map();\n  let entries = [], index = 0, scale = 1, x = 0, y = 0;\n  let baseWidth = 0, baseHeight = 0;\n  let onToggle, getChoice;\n\n  function draw() {\n    const maxX = Math.max(0, (baseWidth * scale - stage.clientWidth) / 2);\n    const maxY = Math.max(0, (baseHeight * scale - stage.clientHeight) / 2);\n    x = Math.max(-maxX, Math.min(maxX, x));\n    y = Math.max(-maxY, Math.min(maxY, y));\n    image.style.transform = 'translate(-50%, -50%) translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';\n    get('[data-reset]').textContent = Math.round(scale * 100) + '%';\n  }\n  function fit() {\n    if (!image.naturalWidth || !dialog.open) return;\n    const ratio = Math.min(stage.clientWidth / image.naturalWidth, stage.clientHeight / image.naturalHeight, 1);\n    baseWidth = image.naturalWidth * ratio;\n    baseHeight = image.naturalHeight * ratio;\n    image.style.width = baseWidth + 'px';\n    image.style.height = baseHeight + 'px';\n    draw();\n  }\n  function zoom(next, clientX, clientY, shiftX = 0, shiftY = 0) {\n    const rect = stage.getBoundingClientRect();\n    const anchorX = (clientX ?? rect.left + rect.width / 2) - rect.left - rect.width / 2;\n    const anchorY = (clientY ?? rect.top + rect.height / 2) - rect.top - rect.height / 2;\n    const target = Math.min(8, Math.max(1, next));\n    x = anchorX - (anchorX - x) * target / scale + shiftX;\n    y = anchorY - (anchorY - y) * target / scale + shiftY;\n    scale = target;\n    draw();\n  }\n  function refreshChoice() {\n    const button = get('[data-like]');\n    button.hidden = !onToggle;\n    if (!onToggle) return;\n    const choice = getChoice(entries[index]);\n    button.disabled = !choice.editable;\n    button.textContent = choice.sent ? '✓ Đã gửi' : choice.picked ? '♥ Đã chọn' : '♡ Chọn ảnh';\n    button.setAttribute('aria-pressed',String(choice.sent || choice.picked));\n  }\n  function show(position) {\n    index = Math.max(0, Math.min(entries.length - 1, position));\n    const item = entries[index];\n    pointers.clear();\n    x = y = 0;\n    scale = 1;\n    message.textContent = '';\n    image.alt = item.name;\n    image.hidden = false;\n    image.dataset.fallback = item.thumb || '';\n    image.src = item.large;\n    get('strong').textContent = item.name + ' · ' + (index + 1) + '/' + entries.length;\n    const download = get('a');\n    download.hidden = !item.download;\n    if (item.download) download.href = item.download;\n    get('[data-prev]').disabled = index === 0;\n    get('[data-next]').disabled = index === entries.length - 1;\n    refreshChoice();\n    draw();\n  }\n  image.onload = fit;\n  image.onerror = () => {\n    const fallback = image.dataset.fallback;\n    if (fallback && image.getAttribute('src') !== fallback) {\n      image.src = fallback;\n      message.textContent = 'Đang dùng ảnh xem trước của Drive.';\n      return;\n    }\n    image.hidden = true;\n    message.textContent = 'Drive chưa có bản xem trước. Hãy tải tệp gốc để kiểm tra ảnh.';\n  };\n  stage.addEventListener('wheel', event => {\n    event.preventDefault();\n    zoom(scale * Math.exp(-event.deltaY * (event.deltaMode ? 0.035 : 0.002)),event.clientX,event.clientY);\n  },{passive:false});\n  stage.onpointerdown = event => {\n    if (event.pointerType === 'mouse' && event.button !== 0) return;\n    if (pointers.size >= 2) return;\n    stage.setPointerCapture(event.pointerId);\n    pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});\n  };\n  stage.onpointermove = event => {\n    const before = pointers.get(event.pointerId);\n    if (!before) return;\n    const after = {x:event.clientX,y:event.clientY};\n    pointers.set(event.pointerId,after);\n    if (pointers.size === 2) {\n      const other = Array.from(pointers.entries()).find(([id]) => id !== event.pointerId)[1];\n      const distance = Math.hypot(before.x - other.x,before.y - other.y);\n      if (distance) zoom(scale * Math.hypot(after.x - other.x,after.y - other.y) / distance,\n        (before.x + other.x) / 2,(before.y + other.y) / 2,(after.x - before.x) / 2,(after.y - before.y) / 2);\n    } else {\n      x += after.x - before.x;\n      y += after.y - before.y;\n      draw();\n    }\n  };\n  stage.onpointerup = stage.onpointercancel = stage.onlostpointercapture = event => pointers.delete(event.pointerId);\n  stage.ondblclick = event => zoom(scale > 1 ? 1 : 2,event.clientX,event.clientY);\n  get('[data-close]').onclick = () => dialog.close();\n  get('[data-prev]').onclick = () => show(index - 1);\n  get('[data-next]').onclick = () => show(index + 1);\n  get('[data-plus]').onclick = () => zoom(scale * 1.25);\n  get('[data-minus]').onclick = () => zoom(scale / 1.25);\n  get('[data-reset]').onclick = () => zoom(1);\n  get('[data-like]').onclick = () => {\n    onToggle(entries[index]);\n    refreshChoice();\n  };\n  dialog.addEventListener('keydown',event => {\n    if (event.key === 'ArrowLeft') show(index - 1);\n    if (event.key === 'ArrowRight') show(index + 1);\n  });\n  dialog.addEventListener('close',() => pointers.clear());\n  window.addEventListener('resize',fit);\n  return (items, position, toggle, choice) => {\n    entries = items;\n    if (!entries.length) return;\n    onToggle = toggle;\n    getChoice = choice;\n    dialog.showModal();\n    show(position);\n  };\n}\nfunction bindPhotoFrame(input, grid) {\n  const frame = grid.parentElement;\n  function resize() {\n    const tile = grid.querySelector(':scope > :not([hidden])');\n    const requested = Number(input.value);\n    if (!tile || requested <= 0 || !grid.clientWidth) {\n      frame.style.maxHeight = '';\n      return;\n    }\n    const style = getComputedStyle(grid);\n    const columns = Math.max(1,style.gridTemplateColumns.trim().split(/\\s+/).filter(track => parseFloat(track) > 0).length);\n    const rows = Math.ceil(requested / columns);\n    const gap = parseFloat(style.rowGap) || 0;\n    const margin = parseFloat(style.marginTop) || 0;\n    frame.style.maxHeight = Math.ceil(rows * tile.getBoundingClientRect().height + (rows - 1) * gap + margin) + 'px';\n  }\n  input.addEventListener('input',resize);\n  new ResizeObserver(resize).observe(grid);\n  resize();\n}\n\nconst el = id => document.getElementById(id);\nconst read = (key, fallback) => {\n  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }\n  catch { return fallback; }\n};\nconst save = (key, value) => localStorage.setItem(key, JSON.stringify(value));\nconst embeddedDeployment = __DEPLOY_URL__;\nconst configKey = 'studio-admin-config';\nlet config = read(configKey, null) || {url: embeddedDeployment};\n\nlet album = null;\nconst openPreview = createPhotoViewer(el('lightbox'));\nbindPhotoFrame(el('previewFrameSize'),el('preview'));\nlet checked = null;\nlet loadVersion = 0;\n\nfunction announce(message) {\n  el('notice').textContent = message;\n  el('notice').hidden = !message;\n}\nasync function perform(button, action) {\n  button.disabled = true;\n  announce('');\n  try { await action(); }\n  catch (error) { announce(error.message || 'Có lỗi. Vui lòng thử lại.'); }\n  finally { button.disabled = false; }\n}\nasync function api(action, data = {}) {\n  if (!config.url || !config.key) throw new Error('Hãy lưu URL Apps Script và khóa quản trị trong Cài đặt.');\n  const operations = {\n    ping:'kiểm tra kết nối', folder:'đọc thư mục ảnh',\n    create:'tạo link', selectedFiles:'tìm tệp gốc'\n  };\n  const seconds = ['folder','create','selectedFiles'].includes(action) ? 120 : 45;\n  if (embeddedDeployment && config.url === embeddedDeployment && globalThis.google?.script?.run) {\n    return new Promise((resolve,reject) => {\n      const timer = setTimeout(() => reject(new Error('Apps Script chưa phản hồi khi ' +\n        (operations[action] || 'đọc dữ liệu') + ' sau ' + seconds + ' giây.')),seconds * 1000);\n      google.script.run.withSuccessHandler(result => {\n        clearTimeout(timer);\n        if (result.ok) resolve(result);\n        else reject(new Error(result.error || 'Apps Script báo lỗi.'));\n      }).withFailureHandler(error => {\n        clearTimeout(timer);\n        reject(new Error(error.message || String(error)));\n      }).adminStudioRequest(config.key,action,data);\n    });\n  }\n  const signal = AbortSignal.timeout(seconds * 1000);\n  try {\n    const response = await fetch(config.url, {\n      method:'POST',\n      body:JSON.stringify({action, key:config.key, ...data}),\n      signal\n    });\n    if (!response.ok) throw new Error('Apps Script trả lỗi HTTP ' + response.status + '.');\n    const raw = await response.text();\n    let result;\n    try { result = JSON.parse(raw); }\n    catch { throw new Error('Apps Script trả về một trang web. Kiểm tra URL /exec và quyền truy cập của bản triển khai.'); }\n    if (!result.ok) throw new Error(result.error);\n    return result;\n  } catch (error) {\n    if (signal.aborted || error.name === 'TimeoutError') {\n      const detail = action === 'create' ? ' Mở Lịch sử link để kiểm tra trước khi tạo lại.' : '';\n      throw new Error('Apps Script chưa phản hồi khi ' + (operations[action] || 'đọc dữ liệu') + ' sau ' + seconds + ' giây.' + detail);\n    }\n    throw error;\n  }\n}\nfunction photoTile(photo, callback) {\n  const tile = document.createElement(callback ? 'button' : 'div');\n  tile.className = 'photo';\n  if (callback) {\n    tile.type = 'button';\n    tile.setAttribute('aria-label', photo.name);\n    tile.onclick = () => callback(tile);\n  }\n  if (Number.isInteger(photo.index)) {\n    tile.classList.add('sample');\n    tile.style.setProperty('--pos', photo.index * 25 + '%');\n  } else {\n    const img = document.createElement('img');\n    img.src = photo.url;\n    img.alt = photo.name;\n    img.loading = 'lazy';\n    tile.append(img);\n  }\n  const text = document.createElement('span');\n  text.textContent = Number.isInteger(photo.index) ? '#' + photo.id : photo.name;\n  tile.append(text);\n  return tile;\n}\nfunction displayAlbum(value) {\n  album = value;\n  el('folderName').textContent = value?.name || 'Chưa tải thư mục';\n  el('fileCount').textContent = value ? value.count + ' ảnh' : '—';\n  el('size').textContent = value ? new Intl.NumberFormat('vi-VN', {maximumFractionDigits: 2}).format(value.bytes / 1e6) + ' MB' : '—';\n  el('modified').textContent = value?.modified ? vietnamTime.format(new Date(value.modified)) : '—';\n  el('loadedAt').textContent = value?.loadedAt ? vietnamTime.format(new Date(value.loadedAt)) : '—';\n  el('albumStatus').textContent = value?.shared ? '✓ Quyền chia sẻ · Bất kỳ ai có đường liên kết' : value ? 'Thư mục chưa mở quyền xem qua đường liên kết' : 'Dán đường liên kết từ Google Drive để tải danh sách ảnh.';\n  const available = value?.photos ?? [];\n  const filter = el('previewKind');\n  filter.options[1].textContent = 'JPG (' + (value?.jpgCount ?? available.filter(photo => photo.kind !== 'raw').length) + ')';\n  filter.options[2].textContent = 'RAW (' + (value?.rawCount ?? available.filter(photo => photo.kind === 'raw').length) + ')';\n  const photos = filter.value === 'all' ? available : available.filter(photo => (photo.kind || 'jpg') === filter.value);\n  const partial = Boolean(value?.id && available.length < value.count);\n  el('previewPanel').hidden = !available.length && !partial;\n  el('drivePreviewTools').hidden = !partial;\n  el('drivePreview').hidden = true;\n  el('drivePreview').replaceChildren();\n  el('showDrivePreview').setAttribute('aria-expanded','false');\n  el('showDrivePreview').textContent = 'Xem toàn bộ thư mục trong Studio';\n  if (partial) el('previewDriveLink').href = 'https://drive.google.com/drive/folders/' + encodeURIComponent(value.id);\n  const previewTotal = value?.count ?? photos.length;\n  el('previewCount').textContent = photos.length + '/' + previewTotal +\n    (partial ? ' ảnh · Apps Script chỉ gửi ' + photos.length + ' ảnh' : ' ảnh');\n  const tiles = document.createDocumentFragment();\n  const entries = photos.map(photo => ({\n    name:photo.name,\n    large:photo.url?.replace(/([?&]sz=)w\\d+/, '$1w4096'),\n    thumb:photo.url,\n    download:photo.url ? 'https://drive.google.com/uc?export=download&id=' + encodeURIComponent(photo.id) +\n      (photo.resourceKey ? '&resourcekey=' + encodeURIComponent(photo.resourceKey) : '') : ''\n  }));\n  photos.forEach((photo,index) => {\n    tiles.append(photoTile(photo, photo.url ? () => openPreview(entries,index) : undefined));\n  });\n  el('preview').replaceChildren(tiles);\n  el('nameFromFolder').disabled = !value;\n}\nfunction updateConnection() {\n  el('mode').textContent = checked?.version ? '● Đã kết nối' : checked ? '● Apps Script bản cũ' : config.url ? '● Chờ kiểm tra' : '● Chưa kết nối';\n  el('webStatus').textContent = checked ? '✓ Web App' : 'Web App';\n  el('webAddress').textContent = config.url || 'Chưa cấu hình URL Apps Script';\n  el('sheetName').textContent = checked?.sheetName || 'Kết quả khách chọn ảnh';\n  el('sheetOpen').hidden = !checked?.sheetUrl;\n  if (checked?.sheetUrl) el('sheetOpen').href = checked.sheetUrl;\n}\nfunction clientName() {\n  const name = el('client').value.trim();\n  return el('strip').checked ? name.normalize('NFD').replace(/\\p{M}/gu, '').replace(/đ/g,'d').replace(/Đ/g,'D') : name;\n}\nfunction updateTitle() {\n  el('caption').textContent = clientName().toLocaleUpperCase('vi-VN') || '—';\n  el('generated').hidden = true;\n}\nfunction folderId() {\n  let url;\n  try { url = new URL(el('drive').value.trim()); } catch {}\n  const id = url?.hostname === 'drive.google.com' && url.pathname.match(/\\/folders\\/([\\w-]+)(?:\\/|$)/)?.[1];\n  if (!id) throw new Error('Nhập link thư mục hợp lệ từ Google Drive.');\n  return id;\n}\nasync function loadFolder() {\n  const id = folderId();\n  const version = ++loadVersion;\n  const progress = 'Đang tải danh sách ảnh từ Drive…';\n  announce(progress);\n  let result;\n  try { result = await api('folder', {id, fullPreview:true}); }\n  finally {\n    if (version === loadVersion && el('notice').textContent === progress) announce('');\n  }\n  if (version !== loadVersion) return;\n  el('previewKind').value = 'all';\n  displayAlbum({...result.album, id, loadedAt:new Date().toISOString()});\n  if (!el('client').value) el('client').value = result.album.name.slice(0,100);\n  updateTitle();\n}\nasync function copy(value, field) {\n  try { await navigator.clipboard.writeText(value); announce('Đã sao chép.'); }\n  catch {\n    if (field) { field.focus(); field.select(); }\n    else window.prompt('Sao chép nội dung bên dưới', value);\n    announce('Hãy sao chép nội dung đã chọn.');\n  }\n}\nfunction selectTab(tab) {\n  for (const button of el('nav').querySelectorAll('button[data-tab]')) {\n    const active = button.dataset.tab === tab;\n    const panel = el(button.dataset.tab);\n    if (panel) panel.hidden = !active;\n    button.setAttribute('aria-pressed', String(active));\n  }\n  announce('');\n  if (tab === 'results') perform(el('refresh'), loadRecords);\n  if (tab === 'history') perform(el('refreshHistory'), loadHistory);\n}\nfunction confirmDeletion(message) {\n  const dialog = el('deleteConfirm');\n  el('deleteMessage').textContent = message;\n  dialog.returnValue = 'cancel';\n  return new Promise(resolve => {\n    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), {once:true});\n    dialog.showModal();\n  });\n}\nlet historyRevision = 0;\nfunction historyKey() {\n  return config.url ? 'studio-link-history:' + config.url : 'studio-demo-links';\n}\nlet resultAlbum = null;\nasync function albumKeyFromLink(url) {\n  const token = new URL(url).searchParams.get('album');\n  if (!token) return null;\n  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));\n  const hash = Array.from(bytes.slice(0,16),byte => byte.toString(16).padStart(2,'0')).join('');\n  return hash.replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');\n}\nfunction matchesResultAlbum(record, selected) {\n  if (!selected) return true;\n  if (!selected.key) return record.albumUrl === selected.url;\n  return (record.albumKey || record.id) === selected.key &&\n    (!selected.folderId || record.folderId === selected.folderId);\n}\nasync function filterAlbumResults(link, open = true) {\n  const key = await albumKeyFromLink(link.url);\n  if (!key && link.folderId) throw new Error('Link này không có mã album để lọc kết quả.');\n  resultAlbum = {...link,key};\n  el('supplementNotification').hidden = true;\n  el('resultSearch').value = '';\n  if (open) selectTab('results');\n  renderRecords();\n}\nfunction showGenerated(link) {\n  el('link').value = link.url;\n  el('openLink').href = link.url;\n  el('generatedResults').onclick = () => perform(el('generatedResults'), () => filterAlbumResults(link));\n  el('linkDetails').textContent = link.name + ' · ' + (link.limit ? 'Tối đa ' + link.limit + ' ảnh' : 'Không giới hạn') + (link.folderId ? '' : ' · Link mẫu');\n  if (link.folderId && config.url && !usesConnectedDeployment(link.url,config.url)) {\n    el('linkDetails').textContent += ' · Link này dùng bản /exec khác với kết nối Studio';\n  }\n  el('generated').hidden = false;\n}\nlet historyPolling = false;\nasync function loadHistory(background = false) {\n  const key = historyKey();\n  const revision = ++historyRevision;\n  if (!background) renderHistory(read(key, []));\n  if (!config.url) return;\n  try {\n    const data = await api('history');\n    if (key !== historyKey() || revision !== historyRevision) return;\n    const links = data.links.slice().sort((a,b) => b.time.localeCompare(a.time));\n    const changed = JSON.stringify(read(key,[])) !== JSON.stringify(links);\n    save(key,links);\n    if (changed || !background) renderHistory(links);\n  } catch (error) {\n    if (key === historyKey() && revision === historyRevision) el('historyNote').textContent = 'Chưa đồng bộ được Google Sheets. ' + error.message;\n  }\n}\nfunction openRename(link) {\n  const dialog = el('renameAlbum');\n  const field = el('renameValue');\n  const button = el('saveRename');\n  const status = el('renameStatus');\n  const key = historyKey();\n  field.value = link.name;\n  status.textContent = '';\n  field.oninput = () => { status.textContent = ''; };\n  el('cancelRename').onclick = () => dialog.close();\n  el('renameForm').onsubmit = async event => {\n    event.preventDefault();\n    const name = field.value.trim();\n    if (!name) {\n      status.textContent = 'Nhập tên album.';\n      return;\n    }\n    if (button.disabled) return;\n    button.disabled = true;\n    el('cancelRename').disabled = true;\n    try {\n      ++historyRevision;\n      const savedName = config.url ? (await api('renameHistory', {url:link.url,name})).name : name;\n      ++historyRevision;\n      const links = read(key, []).map(item => item.url === link.url ? {...item,name:savedName} : item);\n      save(key,links);\n      if (key === historyKey()) renderHistory(links);\n      if (el('link').value === link.url && !el('generated').hidden) showGenerated({...link,name:savedName});\n      dialog.close();\n    } catch (error) {\n      status.textContent = error.message;\n    } finally {\n      button.disabled = false;\n      el('cancelRename').disabled = false;\n    }\n  };\n  dialog.oncancel = event => { if (button.disabled) event.preventDefault(); };\n  dialog.showModal();\n  field.select();\n}\nfunction usesConnectedDeployment(url, endpoint) {\n  const guest = new URL(url);\n  const admin = new URL(endpoint);\n  return guest.origin === admin.origin && guest.pathname === admin.pathname;\n}\nfunction prepareAlbumForm(link) {\n  selectTab('create');\n  ++loadVersion;\n  el('client').value = link.name;\n  el('limit').value = link.limit;\n  el('strip').checked = false;\n  el('drive').value = link.folderId ? 'https://drive.google.com/drive/folders/' + link.folderId : '';\n  displayAlbum(null);\n  updateTitle();\n}\nasync function removeHistoryEntry(link, revoke) {\n  const key = historyKey();\n  ++historyRevision;\n  if (config.url) await api(revoke ? 'revokeGuestLink' : 'deleteHistory',{url:link.url});\n  ++historyRevision;\n  const remaining = read(key,[]).filter(item => item.url !== link.url);\n  save(key,remaining);\n  if (key !== historyKey()) return;\n  if (el('link').value === link.url) el('generated').hidden = true;\n  renderHistory(remaining);\n}\nfunction renderHistory(links) {\n  el('historyNote').textContent = links.length ? '' : 'Chưa có link được tạo.';\n  el('historyLinks').replaceChildren(...links.map(link => {\n    const row = document.createElement('article');\n    row.className = 'record';\n    const title = document.createElement('h3');\n    title.textContent = link.name;\n    const info = document.createElement('p');\n    info.className = 'sub';\n    info.textContent = new Date(link.time).toLocaleString('vi-VN', {timeZone:'Asia/Ho_Chi_Minh'}) +\n      ' · ' + (link.limit ? 'Tối đa ' + link.limit + ' ảnh' : 'Chọn tự do');\n    const activity = document.createElement('p');\n    activity.className = 'sub';\n    if (Number.isInteger(link.total) && Number.isInteger(link.supplementCount)) {\n      activity.textContent = 'Khách đã chọn ' + link.total + ' ảnh · Bổ sung ' + link.supplementCount + ' ảnh';\n    } else if (!link.folderId) {\n      const total = new Set(read('studio-demo-results',[]).filter(record => record.albumUrl === link.url).flatMap(record => record.files)).size;\n      activity.textContent = 'Khách đã chọn ' + total + ' ảnh · Bổ sung 0 ảnh';\n    } else {\n      activity.textContent = 'Chưa đồng bộ số ảnh từ Apps Script.';\n    }\n    const actions = document.createElement('div');\n    actions.className = 'result-actions';\n    const open = document.createElement('a');\n    open.href = link.url;\n    open.className = 'button';\n    open.target = '_blank';\n    open.rel = 'noopener';\n    open.textContent = 'Mở album';\n    const copyButton = document.createElement('button');\n    copyButton.className = 'primary';\n    copyButton.textContent = 'Sao chép link';\n    copyButton.onclick = () => copy(link.url);\n    const restore = document.createElement('button');\n    restore.textContent = 'Mở trong Studio';\n    restore.onclick = () => perform(restore, async () => {\n      prepareAlbumForm(link);\n      await filterAlbumResults(link,false);\n      showGenerated(link);\n      if (link.folderId) {\n        try { await loadFolder(); }\n        finally { showGenerated(link); }\n      }\n    });\n    const detach = document.createElement('button');\n    detach.type = 'button';\n    detach.className = 'remove-record';\n    detach.textContent = 'Xóa link khách';\n    detach.onclick = async () => {\n      const sameDeployment = config.url && usesConnectedDeployment(link.url,config.url);\n      const message = sameDeployment\n        ? 'Xóa link khách của “' + link.name + '”? Khách sẽ mất quyền truy cập qua link này. Ảnh gốc và kết quả vẫn được giữ.'\n        : 'Gỡ link khách của “' + link.name + '” khỏi lịch sử? URL cũ ở bản triển khai khác vẫn có thể hoạt động. Ảnh gốc và kết quả vẫn được giữ.';\n      if (!await confirmDeletion(message)) return;\n      perform(detach,async () => {\n        await removeHistoryEntry(link,Boolean(sameDeployment));\n        announce(sameDeployment ? 'Đã vô hiệu hóa link khách. Ảnh gốc và kết quả vẫn được giữ.' : 'Đã gỡ link khỏi lịch sử.');\n      });\n    };\n    const rename = document.createElement('button');\n    rename.type = 'button';\n    rename.textContent = 'Đổi tên';\n    rename.onclick = () => openRename(link);\n    const results = document.createElement('button');\n    results.type = 'button';\n    results.textContent = 'Xem kết quả album này';\n    results.onclick = () => perform(results, () => filterAlbumResults(link));\n    actions.append(restore, open, results, copyButton, rename);\n    if (link.folderId && config.url && usesConnectedDeployment(link.url,config.url)) {\n      const lock = document.createElement('button');\n      lock.type = 'button';\n      lock.textContent = link.locked ? 'Mở lại link' : 'Khóa link';\n      lock.onclick = () => perform(lock,async () => {\n        if (!usesConnectedDeployment(link.url,config.url)) {\n          throw new Error('Link khách dùng URL /exec khác URL Studio đang kết nối. Cập nhật Code.gs trên bản triển khai của link khách, rồi kết nối đúng URL đó để khóa.');\n        }\n        const key = historyKey();\n        const connection = await api('ping');\n        if (key !== historyKey()) throw new Error('Kết nối Studio vừa thay đổi. Hãy thử lại.');\n        if (connection.version !== '2026.12.01-raw-jpg-filter') {\n          throw new Error('URL /exec của link khách chưa chạy bản 2026.12.01-raw-jpg-filter.');\n        }\n        ++historyRevision;\n        const data = await api('setLinkLock',{url:link.url,locked:!link.locked});\n        ++historyRevision;\n        const links = read(key,[]).map(item => item.url === link.url ? {...item,locked:data.locked} : item);\n        save(key,links);\n        if (key === historyKey()) renderHistory(links);\n        announce(data.locked ? 'Đã khóa link khách.' : 'Đã mở lại link khách.');\n      });\n      actions.append(lock);\n      info.textContent += link.locked ? ' · Đã khóa link' : ' · Link đang mở';\n    }\n    actions.append(detach);\n    row.append(title, info, activity, actions);\n    return row;\n  }));\n}\nfunction photoCode(name) {\n  const stem = name.replace(/\\.[^.]+$/, '');\n  return stem.match(/(\\d+)$/)?.[1] || stem;\n}\nfunction showResultFiles(files, message, fallback) {\n  el('resultFileFallback').hidden = !fallback;\n  if (fallback) {\n    el('resultPickLocal').onclick = () => chooseLocalFiles(fallback);\n    el('resultOpenDrive').hidden = !fallback.folderId;\n    if (fallback.folderId) el('resultOpenDrive').href = 'https://drive.google.com/drive/folders/' + encodeURIComponent(fallback.folderId);\n  }\n  el('resultFilesNote').textContent = message;\n  el('resultFileLinks').replaceChildren(...files.map(file => {\n    const anchor = document.createElement('a');\n    anchor.className = 'button';\n    anchor.textContent = file.name;\n    if (file.local) {\n      anchor.href = '#';\n      anchor.onclick = event => {\n        event.preventDefault();\n        const url = URL.createObjectURL(file.local);\n        const download = document.createElement('a');\n        download.href = url;\n        download.download = file.local.name;\n        download.click();\n        setTimeout(() => URL.revokeObjectURL(url),30000);\n      };\n    } else {\n      anchor.href = file.url;\n      anchor.target = '_blank';\n      anchor.rel = 'noopener';\n    }\n    return anchor;\n  }));\n  if (!el('resultFiles').open) el('resultFiles').showModal();\n}\nfunction chooseLocalFiles(record) {\n  const input = el('localFolder');\n  input.value = '';\n  input.onchange = () => {\n    const wanted = new Set((record.allFiles || record.files).map(name => name.toLowerCase()));\n    const files = Array.from(input.files).filter(file => wanted.has(file.name.toLowerCase()));\n    const found = new Set(files.map(file => file.name.toLowerCase()));\n    showResultFiles(files.map(file => ({name:file.webkitRelativePath || file.name,local:file})),\n      'Khớp ' + found.size + '/' + wanted.size + ' tên tệp trong thư mục. Bấm tên tệp để tải bản sao.');\n  };\n  input.click();\n}\nconst vietnamTime = new Intl.DateTimeFormat('vi-VN', {\n  timeZone:'Asia/Ho_Chi_Minh', hourCycle:'h23',\n  hour:'2-digit', minute:'2-digit', second:'2-digit',\n  day:'2-digit', month:'2-digit', year:'numeric'\n});\nfunction resultGroups(record) {\n  const files = Array.from(new Set(record.files));\n  const count = Number.isInteger(record.firstCount)\n    ? record.firstCount\n    : record.supplements && Array.isArray(record.newFiles)\n      ? record.files.length - record.newFiles.length\n      : record.files.length;\n  const first = Array.from(new Set(record.files.slice(0,count)));\n  const firstNames = new Set(first);\n  const extra = files.filter(file => !firstNames.has(file));\n  return {all:files,first,extra};\n}\nfunction resultScopeOptions(record, groups) {\n  const options = [['all','Tất cả'],['first','Gửi trước'],['extra','Tất cả bổ sung']];\n  const extraNames = new Set(groups.extra);\n  const assigned = new Set();\n  const batches = (record.batches || []).slice().sort((a,b) => a.number - b.number);\n  for (const batch of batches) {\n    const scope = 'batch-' + batch.number;\n    groups[scope] = batch.files.filter(name => extraNames.has(name) && !assigned.has(name));\n    for (const name of groups[scope]) assigned.add(name);\n    if (groups[scope].length) options.push([scope,'Bổ sung lần ' + batch.number]);\n  }\n  groups.unassigned = groups.extra.filter(name => !assigned.has(name));\n  if (groups.unassigned.length) {\n    const previousRounds = (record.supplements || 0) - batches.length;\n    const contiguousPrefix = previousRounds > 0 &&\n      batches.every((batch,index) => batch.number === previousRounds + index + 1);\n    const label = contiguousPrefix\n      ? (previousRounds === 1 ? 'Bổ sung lần 1' : 'Bổ sung lần 1–' + previousRounds + ' (gộp)')\n      : 'Bổ sung cũ (gộp)';\n    options.splice(3,0,['unassigned',label]);\n  }\n  return options;\n}\nfunction visibleResults(records) {\n  return records.filter(record => record.files.length)\n    .slice().sort((a,b) => Date.parse(b.time) - Date.parse(a.time));\n}\nconst resultScopes = new Map();\nlet recordsRequest;\nlet resultSnapshot;\nlet currentRecords = [];\nfunction renderSupplementHistory(record, groups, options) {\n  const list = document.createElement('div');\n  list.className = 'supplement-history';\n  const times = new Map((record.batches || []).map(batch => ['batch-' + batch.number,batch.time]));\n  for (const [key,label] of options.slice(3)) {\n    const files = groups[key];\n    const round = document.createElement('section');\n    round.className = 'supplement-round';\n    const heading = document.createElement('h4');\n    const time = times.get(key);\n    heading.textContent = label + ' · ' + files.length + ' ảnh' + (time ? ' · ' + vietnamTime.format(new Date(time)) : '');\n    const names = document.createElement('p');\n    names.className = 'record-codes';\n    names.textContent = files.join(', ');\n    const actions = document.createElement('div');\n    actions.className = 'result-actions';\n    for (const [label,value] of [\n      ['Copy mã Lightroom',Array.from(new Set(files.map(photoCode))).join(', ')],\n      ['Copy tên tệp',files.join(', ')]\n    ]) {\n      const button = document.createElement('button');\n      button.type = 'button';\n      button.textContent = label;\n      button.onclick = () => copy(value);\n      actions.append(button);\n    }\n    round.append(heading,names,actions);\n    list.append(round);\n  }\n  if (record.supplements > (record.batches || []).length) {\n    const note = document.createElement('p');\n    note.className = 'sub';\n    note.textContent = 'Ảnh bổ sung cũ vẫn có trong nhóm gộp. Bản ghi cũ thiếu danh sách riêng của từng lần.';\n    list.append(note);\n  }\n  return list;\n}\nlet resultEndpoint;\nfunction renderRecords() {\n  const query = el('resultSearch').value.trim().toLocaleLowerCase('vi');\n  el('resultAlbumFilter').hidden = !resultAlbum;\n  el('resultAlbumLabel').textContent = resultAlbum ? 'Kết quả của “' + resultAlbum.name + '”' +\n    (resultAlbum.key ? ' · ' + resultAlbum.key.slice(0,8) : '') : '';\n  const matches = currentRecords.filter(record =>\n    matchesResultAlbum(record,resultAlbum) && [record.name, ...record.files, ...record.files.map(photoCode)].some(value => value.toLocaleLowerCase('vi').includes(query))\n  );\n  el('resultsNote').textContent = matches.length ? '' : query ? 'Không có lượt gửi phù hợp.' : resultAlbum ? 'Album này chưa có lượt gửi ảnh.' : 'Chưa có lượt gửi ảnh.';\n  el('records').replaceChildren(...matches.map(record => {\n    const row = document.createElement('article');\n    row.className = 'record';\n    const groups = resultGroups(record);\n    const options = resultScopeOptions(record,groups);\n    const scopeKey = record.id || record;\n    const previousScope = resultScopes.get(scopeKey);\n    let scope = groups[previousScope]?.length ? previousScope : 'all';\n    const scopedRecord = () => ({...record,files:groups[scope],allFiles:groups[scope]});\n    const head = document.createElement('div');\n    head.className = 'record-head';\n    const identity = document.createElement('div');\n    const title = document.createElement('h3');\n    title.textContent = record.name;\n    const when = document.createElement('p');\n    when.className = 'sub';\n    when.textContent = 'Gửi lúc ' + vietnamTime.format(new Date(record.time)) + ' (giờ Việt Nam)';\n    if (record.supplements) when.textContent += ' · Bổ sung ' + record.supplements + ' lần';\n    identity.append(title, when);\n    if (record.id) {\n      const reference = document.createElement('p');\n      reference.className = 'sub';\n      reference.textContent = (record.albumKey ? 'Mã album ' : 'Mã lượt gửi ') + (record.albumKey || record.id);\n      identity.append(reference);\n    }\n    const badge = document.createElement('span');\n    badge.className = 'record-badge';\n    badge.textContent = '♥ ' + groups.all.length + ' ảnh';\n    head.append(identity, badge);\n    const codes = document.createElement('p');\n    codes.className = 'record-codes';\n    const filter = document.createElement('div');\n    filter.className = 'record-scopes';\n    filter.setAttribute('aria-label','Nhóm ảnh cần xem hoặc sao chép');\n    const scopeButtons = new Map();\n    const roundList = renderSupplementHistory(record,groups,options);\n    const updateScope = () => {\n      for (const [value,button] of scopeButtons) button.setAttribute('aria-pressed',String(scope === value));\n      roundList.hidden = scope !== 'extra';\n      codes.hidden = scope === 'extra';\n      codes.textContent = scope === 'all' || scope === 'first'\n        ? Array.from(new Set(groups[scope].map(photoCode))).join(', ')\n        : groups[scope].join(', ');\n    };\n    if (groups.extra.length) {\n      for (const [value,label] of options) {\n        const button = document.createElement('button');\n        button.type = 'button';\n        button.textContent = label + ' (' + groups[value].length + ')';\n        button.onclick = () => {\n          scope = value;\n          resultScopes.set(scopeKey,scope);\n          updateScope();\n        };\n        scopeButtons.set(value,button);\n        filter.append(button);\n      }\n    } else scope = 'all';\n    updateScope();\n    const actions = document.createElement('div');\n    actions.className = 'result-actions';\n    const copyCodes = document.createElement('button');\n    copyCodes.className = 'primary';\n    copyCodes.textContent = 'Copy mã lọc Lightroom';\n    copyCodes.onclick = () => copy(Array.from(new Set(groups[scope].map(photoCode))).join(', '));\n    const copyFiles = document.createElement('button');\n    copyFiles.textContent = 'Copy tên file gốc';\n    copyFiles.onclick = () => copy(groups[scope].join(', '));\n    const local = document.createElement('button');\n    local.textContent = 'Đối chiếu thư mục trên máy';\n    local.onclick = () => chooseLocalFiles(scopedRecord());\n    actions.append(copyCodes, copyFiles, local);\n    if (config.url && record.id) {\n      const download = document.createElement('button');\n      download.textContent = 'Tải ảnh khách đã chọn';\n      download.onclick = () => perform(download, async () => {\n        const selected = scopedRecord();\n        try {\n          const {files} = await api('selectedFiles',{id:record.id});\n          const wanted = new Set(selected.files.map(file => file.toLowerCase()));\n          const matching = files.filter(file => wanted.has(file.name.toLowerCase()));\n          showResultFiles(matching,matching.length ? 'Bấm tên tệp để tải bản gốc từ Drive.' : 'Không tìm thấy tệp trong thư mục Drive.', !matching.length && selected);\n        } catch (error) {\n          if (!/không được hỗ trợ/i.test(error.message)) throw error;\n          showResultFiles([], 'Phiên bản Apps Script đang chạy chưa trả link tải cho kết quả này. Dùng một trong hai tùy chọn bên dưới.',selected);\n        }\n      });\n      actions.append(download);\n    }\n    if (/^[\\w-]{10,120}$/.test(record.folderId || '')) {\n      const drive = document.createElement('a');\n      drive.className = 'button';\n      drive.href = 'https://drive.google.com/drive/folders/' + record.folderId;\n      drive.target = '_blank';\n      drive.rel = 'noopener';\n      drive.textContent = 'Mở thư mục Drive';\n      actions.append(drive);\n    }\n    if (record.id) {\n      const remove = document.createElement('button');\n      remove.className = 'remove-record';\n      remove.textContent = 'Xóa kết quả';\n      remove.onclick = async () => {\n        if (!await confirmDeletion('Xóa kết quả chọn ảnh của “' + record.name + '”?')) return;\n        perform(remove,async () => {\n          if (config.url) await api('delete',{id:record.id});\n          else save('studio-demo-results',read('studio-demo-results',[]).filter(item => item.id !== record.id));\n          if (recordsRequest) await recordsRequest.catch(() => {});\n          await loadRecords();\n        });\n      };\n      actions.append(remove);\n    }\n    row.append(head, filter, codes, roundList, actions);\n    return row;\n  }));\n}\nfunction loadRecords() {\n  if (recordsRequest) return recordsRequest;\n  const endpoint = config.url;\n  const key = config.key;\n  recordsRequest = (async () => {\n    const data = endpoint ? await api('results') : {records:read('studio-demo-results', [])};\n    if (endpoint !== config.url || key !== config.key) return;\n    const sheetUrl = data.sheetUrl || checked?.sheetUrl;\n    el('resultsSheet').hidden = !sheetUrl;\n    if (sheetUrl) el('resultsSheet').href = sheetUrl;\n    const next = visibleResults(data.records);\n    const snapshot = JSON.stringify(next);\n    if (snapshot === resultSnapshot && endpoint === resultEndpoint) return;\n    const notification = el('supplementNotification');\n    if (resultSnapshot && endpoint === resultEndpoint) {\n      const previous = new Map(currentRecords.map(record => [record.id,record.supplements || 0]));\n      const messages = [];\n      for (const record of next) {\n        if (!matchesResultAlbum(record,resultAlbum)) continue;\n        for (const batch of record.batches || []) {\n          if (batch.number > (previous.get(record.id) || 0)) {\n            messages.push(record.name + ' · Bổ sung lần ' + batch.number + ' · ' + batch.files.join(', '));\n          }\n        }\n      }\n      if (messages.length) {\n        notification.textContent = messages.join(' | ');\n        notification.hidden = false;\n      }\n    } else {\n      notification.hidden = true;\n    }\n    resultEndpoint = endpoint;\n    currentRecords = next;\n    resultSnapshot = snapshot;\n    el('count').textContent = currentRecords.length ? ' · ' + currentRecords.length : '';\n    renderRecords();\n  })().finally(() => { recordsRequest = null; });\n  return recordsRequest;\n}\nfunction reset() {\n  ++loadVersion;\n  el('drive').value = '';\n  el('client').value = '';\n  el('limit').value = '0';\n  el('strip').checked = false;\n  displayAlbum(null);\n  updateTitle();\n  announce('');\n}\n{\n  reset();\n  updateConnection();\n  el('count').textContent = !config.url && read('studio-demo-results', []).length ? ' · ' + read('studio-demo-results', []).length : '';\n  el('nav').onclick = event => {\n    const button = event.target.closest('button[data-tab]');\n    if (button) selectTab(button.dataset.tab);\n  };\n  el('settings').onclick = () => {\n    const endpoint = config.url || embeddedDeployment || '';\n    el('endpoint').value = endpoint;\n    el('key').value = endpoint === config.url ? config.key || '' : '';\n    el('endpoint').setCustomValidity('');\n    el('config').showModal();\n  };\n  el('closeConfig').onclick = () => el('config').close();\n  el('configForm').onsubmit = event => {\n    event.preventDefault();\n    const url = el('endpoint').value.trim();\n    const key = el('key').value.trim();\n    if (url && (!/^https:\\/\\/script\\.google\\.com\\/macros\\/s\\/[\\w-]+\\/exec$/.test(url) || !key)) {\n      el('endpoint').setCustomValidity('Nhập URL /exec hợp lệ và khóa quản trị.');\n      el('endpoint').reportValidity();\n      return;\n    }\n    config = url ? {url,key} : {};\n    save(configKey,config);\n    checked = null;\n    el('config').close();\n    reset();\n    updateConnection();\n  };\n  for (const id of ['endpoint','key']) el(id).oninput = () => el('endpoint').setCustomValidity('');\n  el('check').onclick = () => perform(el('check'), async () => {\n    checked = await api('ping');\n    updateConnection();\n    announce('Đã kết nối với Apps Script ' + (checked.version || '') + '.');\n  });\n  el('drive').oninput = () => {\n    ++loadVersion;\n    if (album?.id) displayAlbum(null);\n    el('generated').hidden = true;\n  };\n  el('paste').onclick = () => perform(el('paste'), async () => {\n    try { el('drive').value = (await navigator.clipboard.readText()).trim(); }\n    catch { el('drive').focus(); throw new Error('Dán link trực tiếp vào ô Google Drive.'); }\n    el('drive').oninput();\n    if (el('drive').value) await loadFolder();\n  });\n  el('load').onclick = () => perform(el('load'),loadFolder);\n  el('reset').onclick = reset;\n  el('nameFromFolder').onclick = () => { el('client').value = album.name.slice(0,100); updateTitle(); };\n  for (const id of ['client','strip','limit']) el(id).oninput = updateTitle;\n  document.querySelectorAll('[data-char]').forEach(button => {\n    button.onclick = () => {\n      const input = el('client');\n      const char = button.dataset.char;\n      if (input.value.length < input.maxLength) input.setRangeText(char, input.selectionStart, input.selectionEnd, 'end');\n      input.focus();\n      updateTitle();\n    };\n  });\n  el('generate').onsubmit = event => {\n    event.preventDefault();\n    perform(event.submitter, async () => {\n      const name = clientName();\n      const limit = Number(el('limit').value);\n      if (!name) throw new Error('Nhập tên khách hàng.');\n      const savedFolderId = folderId();\n      if (album?.id !== savedFolderId) await loadFolder();\n      if (album?.id !== savedFolderId || !album.shared || !album.count) throw new Error('Kiểm tra thư mục, quyền chia sẻ và số lượng ảnh.');\n      const url = (await api('create', {id:savedFolderId,name,limit,endpoint:config.url})).url;\n      const entry = {name,limit,url,folderId:savedFolderId,time:new Date().toISOString(),total:0,supplementCount:0};\n      const key = historyKey();\n      ++historyRevision;\n      const links = [entry,...read(key, []).filter(item => item.url !== url)];\n      save(key,links);\n      renderHistory(links);\n      showGenerated(entry);\n      await filterAlbumResults(entry,false);\n      await copy(url, el('link'));\n      el('generated').scrollIntoView({block:'nearest',behavior:'smooth'});\n    });\n  };\n  el('copyLink').onclick = () => copy(el('link').value, el('link'));\n  el('refresh').onclick = () => perform(el('refresh'),loadRecords);\n  el('refreshHistory').onclick = () => perform(el('refreshHistory'),loadHistory);\n  el('resultSearch').oninput = renderRecords;\n  el('previewKind').onchange = () => { if (album) displayAlbum(album); };\n  el('clearResultAlbum').onclick = () => {\n    resultAlbum = null;\n    el('supplementNotification').hidden = true;\n    renderRecords();\n  };\n  el('closeResultFiles').onclick = () => el('resultFiles').close();\n  el('showDrivePreview').onclick = () => {\n    if (!album?.id) return;\n    const container = el('drivePreview');\n    const visible = container.hidden;\n    container.hidden = !visible;\n    el('showDrivePreview').setAttribute('aria-expanded',String(visible));\n    el('showDrivePreview').textContent = visible ? 'Ẩn thư mục Drive' : 'Xem toàn bộ thư mục trong Studio';\n    if (!visible || container.firstChild) return;\n    const frame = document.createElement('iframe');\n    frame.title = 'Toàn bộ ảnh từ Google Drive';\n    frame.src = 'https://drive.google.com/embeddedfolderview?id=' + encodeURIComponent(album.id) + '#grid';\n    container.append(frame);\n  };\n\n  setInterval(() => {\n    if (config.url && !document.hidden && !el('history').hidden &&\n        !historyPolling && !el('refreshHistory').disabled && !el('renameAlbum').open && !el('deleteConfirm').open) {\n      historyPolling = true;\n      loadHistory(true).finally(() => { historyPolling = false; });\n    }\n    if (config.url && !document.hidden && !el('results').hidden) {\n      loadRecords().catch(error => {\n        el('resultsNote').textContent = 'Chưa đồng bộ: ' + error.message;\n        resultSnapshot = undefined;\n      });\n    }\n  },10000);\n}\nwindow.addEventListener('storage', event => {\n  if (event.key === historyKey() && !el('history').hidden) renderHistory(read(historyKey(), []));\n});\n\n</script></body></html>\n";
