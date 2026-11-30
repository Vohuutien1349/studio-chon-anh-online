const ONLINE_TAB = 'Studio Online Albums';
const ONLINE_CHUNKS = 32;
const ONLINE_CHUNK_SIZE = 30000;

function studioOnlineRequest_(input) {
  const notification = {};
  const result = studioOnlineStoreRequest_(input, notification);
  if (result.ok && notification.event) {
    try { studioOnlineNotify_(notification); }
    catch { console.warn('Studio Online: không xử lý được thông báo.'); }
  }
  return result;
}

function studioOnlineStoreRequest_(input, notification) {
  const {operation, id, owner, data, email} = input;
  const isGuest = ['guest','status','selection'].includes(operation);
  if (!isGuest && (typeof owner !== 'string' || !owner || owner.length > 128)) {
    return {ok:false,status:401,error:'Tài khoản Google không hợp lệ.'};
  }
  if (operation !== 'list' && !/^[a-f0-9]{48}$/.test(id || '')) {
    return {ok:false,status:404,error:'Không tìm thấy album.'};
  }
  if (!isGuest && ['list','detail','create'].includes(operation) && studioOnlineValidEmail_(email)) {
    const properties = PropertiesService.getScriptProperties();
    const key = 'STUDIO_ONLINE_EMAIL:' + owner;
    if (properties.getProperty(key) !== email) properties.setProperty(key,email);
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const spreadsheet = SpreadsheetApp.openById(settings_().SHEET_ID);
    let sheet = spreadsheet.getSheetByName(ONLINE_TAB);
    if (!sheet) {
      sheet = spreadsheet.insertSheet(ONLINE_TAB);
      sheet.insertColumnsAfter(sheet.getMaxColumns(), ONLINE_CHUNKS + 2 - sheet.getMaxColumns());
      sheet.appendRow(['Mã album','Tài khoản Google','Dữ liệu album']);
    }
    const last = sheet.getLastRow();
    if (operation === 'list') {
      const rows = last > 1
        ? sheet.getRange(2,2,last - 1,1).createTextFinder(JSON.stringify(owner)).matchEntireCell(true).matchCase(true).findAll()
        : [];
      const albums = rows.map(cell => {
        const {id, name, folderId, locked, revoked, limit, selected, rounds, createdAt} = studioOnlineRead_(sheet,cell.getRow());
        return {id,name,folderId,locked,revoked:!!revoked,limit,createdAt,selectedCount:selected.length,
          roundCount:rounds.length,supplementCount:selected.length - (rounds[0]?.ids.length || 0)};
      });
      albums.sort((a,b) => b.createdAt.localeCompare(a.createdAt));
      return {ok:true,value:{albums}};
    }
    const found = last > 1
      ? sheet.getRange(2,1,last - 1,1).createTextFinder('id:' + id).matchEntireCell(true).matchCase(true).findNext()
      : null;
    if (operation === 'create') {
      if (found) return {ok:false,status:409,error:'Mã album đã tồn tại.'};
      const album = {...data,id,owner,locked:false,selected:[],rounds:[],createdAt:new Date().toISOString()};
      if (!studioOnlineWrite_(sheet,last + 1,album)) {
        return {ok:false,status:413,error:'Dữ liệu album quá lớn.'};
      }
      Object.assign(notification,{event:'create',album});
      return {ok:true,value:{id}};
    }
    const row = found?.getRow();
    const album = row ? studioOnlineRead_(sheet,row) : null;
    if (!album || (isGuest ? album.locked || album.revoked : album.owner !== owner)) {
      return {ok:false,status:404,error:isGuest ? 'Link album hiện không khả dụng.' : 'Không tìm thấy album.'};
    }
    if (operation === 'status') return {ok:true,value:{open:true}};
    if (operation === 'guest') {
      const {name,photos,selected,limit} = album;
      return {ok:true,value:{name,photos,selected,limit}};
    }
    if (operation === 'detail') return {ok:true,value:album};
    if (operation === 'lock' || operation === 'rename' || operation === 'revoke') {
      if (operation === 'lock' && album.revoked) return {ok:false,status:409,error:'Link khách đã bị xóa.'};
      const changes = operation === 'rename' ? {name:data.name}
        : operation === 'revoke' ? {revoked:true,locked:true} : {locked:data.locked};
      if (!studioOnlineWrite_(sheet,row,{...album,...changes})) {
        return {ok:false,status:413,error:'Dữ liệu album quá lớn.'};
      }
      return {ok:true,value:changes};
    }
    if (operation !== 'selection') return {ok:false,status:404,error:'Không tìm thấy chức năng.'};
    const ids = data.ids;
    const allowed = new Set(album.photos.map(photo => photo.id));
    if (!Array.isArray(ids) || !ids.length || ids.length > allowed.size ||
        new Set(ids).size !== ids.length || ids.some(value => !allowed.has(value))) {
      return {ok:false,status:400,error:'Danh sách ảnh chọn không hợp lệ.'};
    }
    const previous = new Set(album.selected);
    const added = ids.filter(value => !previous.has(value));
    if (!added.length) return {ok:true,value:{added:0,total:previous.size}};
    if (album.limit && previous.size + added.length > album.limit) {
      return {ok:false,status:409,error:'Bạn đã vượt giới hạn chọn của album.'};
    }
    album.selected.push(...added);
    album.rounds.push({ids:added,time:new Date().toISOString()});
    if (!studioOnlineWrite_(sheet,row,album)) return {ok:false,status:413,error:'Dữ liệu album quá lớn.'};
    Object.assign(notification,{event:'selection',album,added});
    return {ok:true,value:{added:added.length,total:album.selected.length,round:album.rounds.length}};
  } finally {
    try { SpreadsheetApp.flush(); }
    finally { lock.releaseLock(); }
  }
}

function studioOnlineRead_(sheet,row) {
  const cells = sheet.getRange(row,3,1,ONLINE_CHUNKS).getValues()[0];
  return JSON.parse(cells.filter(Boolean).map(value => String(value).slice(1)).join(''));
}

function studioOnlineWrite_(sheet,row,album) {
  const json = JSON.stringify(album);
  if (json.length > ONLINE_CHUNKS * ONLINE_CHUNK_SIZE) return false;
  const values = ['id:' + album.id,JSON.stringify(album.owner)];
  let offset = 0;
  while (offset < json.length) {
    let end = Math.min(offset + ONLINE_CHUNK_SIZE,json.length);
    if (end < json.length && /[\uD800-\uDBFF]/.test(json.charAt(end - 1))) --end;
    values.push(':' + json.slice(offset,end));
    offset = end;
  }
  if (values.length > ONLINE_CHUNKS + 2) return false;
  while (values.length < ONLINE_CHUNKS + 2) values.push('');
  if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(),1);
  sheet.getRange(row,1,1,values.length).setValues([values]);
  return true;
}

function studioOnlineValidEmail_(value) {
  return typeof value === 'string' && value.length <= 254 &&
    /^[^\s,@<>]+@[^\s,@<>]+\.[^\s,@<>]+$/.test(value);
}

function studioOnlineNotify_({event,album,added = []}) {
  const properties = PropertiesService.getScriptProperties();
  const email = properties.getProperty('STUDIO_ONLINE_EMAIL:' + album.owner);
  if (!studioOnlineValidEmail_(email)) return;
  const name = album.name.replace(/[\r\n]+/g,' ');
  const round = album.rounds.length;
  const title = event === 'create' ? 'Đã tạo album'
    : round === 1 ? 'Khách gửi ảnh lần đầu' : 'Khách bổ sung lần ' + (round - 1);
  const wanted = new Set(added);
  const names = added.length ? album.photos.filter(photo => wanted.has(photo.id)).map(photo => photo.name) : [];
  const lines = [
    title + ' · ' + name,
    event === 'create' ? 'Số ảnh trong album: ' + album.photos.length
      : 'Ảnh mới: ' + added.length + ' · Tổng đã chọn: ' + album.selected.length,
    'Mã album: ' + album.id
  ];
  const text = lines.join('\n') + (names.length ? '\n\n' + names.join('\n') : '');
  try {
    MailApp.sendEmail({to:email,subject:'[Studio] ' + title + ' · ' + name,body:text,name:'Studio Chọn Ảnh'});
  } catch {
    console.warn('Studio Online: không gửi được email thông báo.');
  }

  const telegramOwner = properties.getProperty('STUDIO_TELEGRAM_OWNER_EMAIL');
  if (telegramOwner?.trim().toLowerCase() !== email.toLowerCase()) return;
  try {
    const telegramText = lines.join('\n') + (names.length ? '\n\n' + names.slice(0,12).join('\n') : '') +
      (names.length > 12 ? '\n… còn ' + (names.length - 12) + ' ảnh' : '');
    postTelegramMessage_(escapeHtml_(telegramText.slice(0,3400)));
  } catch {
    console.warn('Studio Online: không gửi được Telegram.');
  }
}

function authorizeStudioOnlineMail() {
  console.log('Số email có thể gửi hôm nay: ' + MailApp.getRemainingDailyQuota());
}
