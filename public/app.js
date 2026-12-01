import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth,GoogleAuthProvider,onAuthStateChanged,reauthenticateWithPopup,signInWithPopup,signOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {firebaseConfig} from './firebase-config.js';

const el = id => document.getElementById(id);
const viewPhoto = createPhotoViewer(el('viewer'));
const guestId = new URLSearchParams(location.search).get('album');
let auth, owner, previewFolder, guestAlbum;
let driveSession;
const picked = new Set();
let selectedAlbumId = null;
let albumsCache = [];
const timeLocal = new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'medium'});
bindPhotoFrame(el('previewFrameSize'),el('preview'));
bindPhotoFrame(el('guestFrameSize'),el('guestGrid'));

function status(message) {
  el('notice').textContent = message;
  el('notice').hidden = !message;
}
async function run(button, operation) {
  button.disabled = true;
  status('');
  try { await operation(); }
  catch (error) { status(error.message || 'Ch\u01b0a x\u1eed l\u00fd \u0111\u01b0\u1ee3c thao t\u00e1c.'); }
  finally { button.disabled = false; }
}
async function api(path,method = 'GET',data,guest = false) {
  const currentOwner = owner;
  const headers = data ? {'content-type':'application/json'} : {};
  if (!guest) {
    if (!owner) throw new Error('H\u00e3y \u0111\u0103ng nh\u1eadp Google.');
    headers.authorization = 'Bearer ' + await currentOwner.getIdToken();
  }
  const result = await fetch('/api/' + path,{method,headers,body:data ? JSON.stringify(data) : undefined});
  const payload = await result.json();
  if (!guest && currentOwner.uid !== owner?.uid) throw new Error('T\u00e0i kho\u1ea3n v\u1eeba thay \u0111\u1ed5i. H\u00e3y th\u1eed l\u1ea1i.');
  if (!result.ok) throw Object.assign(new Error(payload.error || 'M\u00e1y ch\u1ee7 ch\u01b0a ph\u1ea3n h\u1ed3i.'),{status:result.status,code:payload.code});
  return payload;
}
function albumLink(id) {
  const link = new URL(location.pathname,location.origin);
  link.searchParams.set('album',id);
  return link.href;
}
function folderReference() {
  let link;
  try { link = new URL(el('folder').value); } catch {}
  const id = link?.hostname === 'drive.google.com' && link.pathname.match(/\/folders\/([\w-]{10,120})(?:\/|$)/)?.[1];
  if (!id) throw new Error('Nh\u1eadp URL th\u01b0 m\u1ee5c Google Drive.');
  return {folderId:id,resourceKey:link.searchParams.get('resourcekey') || ''};
}
function storedDriveSession(uid) {
  try { return JSON.parse(sessionStorage.getItem('studio-drive:' + uid)); }
  catch { return null; }
}
function storeDriveSession(session) {
  driveSession = session;
  if (!owner) return;
  try {
    if (session) sessionStorage.setItem('studio-drive:' + owner.uid,JSON.stringify(session));
    else sessionStorage.removeItem('studio-drive:' + owner.uid);
  } catch {}
}
async function login() {
  await signInWithPopup(auth,new GoogleAuthProvider());
}
async function getDriveToken() {
  const account = owner;
  if (!account) throw new Error('H\u00e3y \u0111\u0103ng nh\u1eadp Studio tr\u01b0\u1edbc.');
  const cached = driveSession?.uid === account.uid ? driveSession : storedDriveSession(account.uid);
  if (cached?.uid === account.uid && cached.expires > Date.now()) {
    driveSession = cached;
    return cached.token;
  }
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/drive.readonly');
  provider.setCustomParameters({login_hint:account.email || ''});
  const result = await reauthenticateWithPopup(account,provider);
  const token = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
  if (result.user.uid !== owner?.uid || result.user.uid !== account.uid) {
    throw new Error('H\u00e3y c\u1ea5p quy\u1ec1n Drive b\u1eb1ng c\u00f9ng t\u00e0i kho\u1ea3n \u0111ang \u0111\u0103ng nh\u1eadp Studio.');
  }
  if (!token) throw new Error('Google ch\u01b0a tr\u1ea3 quy\u1ec1n truy c\u1eadp Drive. H\u00e3y th\u1eed c\u1ea5p quy\u1ec1n l\u1ea1i.');
  storeDriveSession({uid:account.uid,token,expires:Date.now() + 50 * 60 * 1000});
  return token;
}
async function driveRequest(path, data) {
  const driveToken = await getDriveToken();
  try { return await api(path,'POST',{...data,driveToken}); }
  catch (error) {
    if (error.code === 'drive-token-expired') storeDriveSession(null);
    throw error;
  }
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); status('\u0110\u00e3 sao ch\u00e9p.'); }
  catch { window.prompt('Sao ch\u00e9p n\u1ed9i dung',text); }
}
function imageEntry(photo) {
  const key = photo.key ? '&resourcekey=' + encodeURIComponent(photo.key) : '';
  const id = encodeURIComponent(photo.id);
  return {
    ...photo,
    thumb:'https://drive.google.com/thumbnail?sz=w600&id=' + id + key,
    large:'https://drive.google.com/thumbnail?sz=w4096&id=' + id + key,
    download:'https://drive.google.com/uc?export=download&id=' + id + key
  };
}
function makeButton(label,click,classes = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = classes;
  button.textContent = label;
  button.onclick = () => run(button,click);
  return button;
}
function drawGallery(container,photos,interactive = false) {
  const entries = photos.map(imageEntry);
  const fragment = document.createDocumentFragment();
  const selected = new Set(guestAlbum?.selected || []);
  const buttons = new Map();
  function refresh() {
    if (!interactive) return;
    for (const [id,button] of buttons) {
      const sent = selected.has(id);
      button.disabled = sent;
      button.textContent = sent ? '\u2713 \u0110\u00e3 g\u1eedi' : picked.has(id) ? '\u2665 \u0110\u00e3 ch\u1ecdn' : '\u2661 Ch\u1ecdn';
      button.setAttribute('aria-pressed',String(sent || picked.has(id)));
    }
    el('selectionCount').textContent = '\u0110\u00e3 g\u1eedi ' + selected.size + ' \u1ea3nh \u00b7 \u0110ang ch\u1ecdn ' + picked.size + ' \u1ea3nh';
    el('favorites').textContent = '\u2665 \u0110\u00e3 th\u00edch (' + (selected.size + picked.size) + ')';
    el('send').disabled = !picked.size;
  }
  function toggle(photo) {
    if (selected.has(photo.id)) return;
    if (picked.has(photo.id)) picked.delete(photo.id);
    else if (guestAlbum.limit && selected.size + picked.size >= guestAlbum.limit) {
      status('B\u1ea1n \u0111\u00e3 ch\u1ecdn \u0111\u1ee7 s\u1ed1 \u1ea3nh cho ph\u00e9p.');
      return;
    } else picked.add(photo.id);
    if (el('favorites').getAttribute('aria-pressed') === 'true') drawGuest();
    else refresh();
  }
  entries.forEach((photo,index) => {
    const tile = document.createElement('section');
    const image = makeButton('',() => viewPhoto(entries,index,interactive ? toggle : undefined,entry => ({
      picked:picked.has(entry.id),sent:selected.has(entry.id),editable:!selected.has(entry.id)
    })),'photo');
    image.setAttribute('aria-label','Xem l\u1edbn ' + photo.name);
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.alt = photo.name;
    img.src = photo.thumb;
    const name = document.createElement('span');
    name.textContent = photo.name;
    image.append(img,name);
    tile.append(image);
    if (interactive) {
      const actions = document.createElement('div');
      actions.className = 'photo-actions';
      const like = document.createElement('button');
      like.type = 'button';
      like.onclick = () => toggle(photo);
      buttons.set(photo.id,like);
      const download = document.createElement('a');
      download.className = 'button';
      download.href = photo.download;
      download.target = '_blank';
      download.rel = 'noopener';
      download.textContent = 'T\u1ea3i g\u1ed1c';
      actions.append(like,download);
      tile.append(actions);
    }
    fragment.append(tile);
  });
  container.replaceChildren(fragment);
  refresh();
}
function drawGuest() {
  const search = el('guestSearch').value.trim().replace(/^#/,'').toLowerCase();
  const favorites = el('favorites').getAttribute('aria-pressed') === 'true';
  const sent = new Set(guestAlbum.selected);
  drawGallery(el('guestGrid'),guestAlbum.photos.filter(photo =>
    photo.name.toLowerCase().includes(search) && (!favorites || sent.has(photo.id) || picked.has(photo.id))),true);
  el('guestName').textContent = guestAlbum.name;
  el('guestCount').textContent = guestAlbum.photos.length + ' \u1ea3nh' + (guestAlbum.limit ? ' \u00b7 T\u1ed1i \u0111a ' + guestAlbum.limit + ' \u1ea3nh' : '');
  el('send').textContent = guestAlbum.selected.length ? 'G\u1eedi b\u1ed5 sung' : 'G\u1eedi \u1ea3nh \u0111\u00e3 ch\u1ecdn';
  el('guest').hidden = false;
}
async function guestFlow() {
  document.body.classList.add('guest-page');
  el('access').hidden = true;
  el('subtitle').textContent = 'Ch\u1ecdn \u1ea3nh v\u00e0 g\u1eedi k\u1ebft qu\u1ea3 cho Studio';
  guestAlbum = await api('guest/' + guestId,'GET',undefined,true);
  drawGuest();
  el('guestSearch').oninput = drawGuest;
  el('favorites').onclick = () => {
    el('favorites').setAttribute('aria-pressed',String(el('favorites').getAttribute('aria-pressed') !== 'true'));
    drawGuest();
  };
  el('fitPhotos').onclick = () => {
    el('fitPhotos').setAttribute('aria-pressed',String(el('guestGrid').classList.toggle('fit')));
  };
  const recheck = async () => {
    if (document.hidden || el('guest').hidden) return;
    try { await api('guest/' + guestId + '/status','GET',undefined,true); }
    catch (error) {
      if (error.status !== 404) return;
      if (el('viewer').open) el('viewer').close();
      el('guest').hidden = true;
      el('guestGrid').replaceChildren();
      picked.clear();
      status('Link album hi\u1ec7n kh\u00f4ng kh\u1ea3 d\u1ee5ng.');
    }
  };
  setInterval(recheck,20000);
  document.addEventListener('visibilitychange',recheck);
  el('send').onclick = () => run(el('send'),async () => {
    const result = await api('guest/' + guestId + '/selection','POST',{ids:Array.from(picked)},true);
    if (result.added) {
      guestAlbum = {...guestAlbum,selected:[...new Set([...guestAlbum.selected,...picked])]};
      picked.clear();
      status(result.round === 1 ? '\u0110\u00e3 g\u1eedi ' + result.added + ' \u1ea3nh.' : '\u0110\u00e3 g\u1eedi b\u1ed5 sung l\u1ea7n ' + (result.round - 1) + ' \u00b7 ' + result.added + ' \u1ea3nh m\u1edbi.');
    } else status('C\u00e1c \u1ea3nh n\u00e0y \u0111\u00e3 \u0111\u01b0\u1ee3c g\u1eedi.');
    guestAlbum = await api('guest/' + guestId,'GET',undefined,true);
    picked.clear();
    drawGuest();
  }).finally(() => { el('send').disabled = !picked.size; });
}
function driveFolderLink(album) {
  const link = document.createElement('a');
  link.className = 'button';
  link.href = 'https://drive.google.com/drive/folders/' + encodeURIComponent(album.folderId);
  link.textContent = 'M\u1edf th\u01b0 m\u1ee5c Drive';
  link.target = '_blank';
  link.rel = 'noopener';
  return link;
}
const localSourceFolders = new Map();
const localResultPrefix = 'Studio - Anh da chon - ';

async function copyMatchedPhotos(source, album) {
  const outputName = localResultPrefix + album.id;
  const selectedIds = new Set(album.selected);
  const wanted = new Map();
  for (const photo of album.photos) {
    if (!selectedIds.has(photo.id)) continue;
    const key = photo.name.toLowerCase();
    if (wanted.has(key)) wanted.get(key).push(photo.name);
    else wanted.set(key,[photo.name]);
  }
  let output;
  try { output = await source.getDirectoryHandle(outputName); }
  catch (error) {
    if (error.name !== 'NotFoundError') throw error;
  }

  const existing = new Set();
  if (output) for await (const [name,entry] of output.entries()) {
    if (entry.kind === 'file') existing.add(name.toLowerCase());
  }
  const candidates = new Map();
  const pending = [source];
  const needsScan = [...wanted.keys()].some(key => !existing.has(key));
  while (needsScan && pending.length) {
    const directory = pending.pop();
    for await (const [name,entry] of directory.entries()) {
      if (entry.kind === 'directory') {
        if (!name.startsWith(localResultPrefix)) pending.push(entry);
      } else {
        const key = name.toLowerCase();
        if (!wanted.has(key) || existing.has(key)) continue;
        if (candidates.has(key)) candidates.set(key,null);
        else candidates.set(key,entry);
      }
    }
  }

  const counts = {copied:0,skipped:0,missing:0,ambiguous:0,failed:0};
  for (const [key,names] of wanted) {
    if (names.length !== 1 || candidates.get(key) === null) {
      counts.ambiguous += names.length;
      continue;
    }
    if (existing.has(key)) {
      counts.skipped++;
      continue;
    }
    const entry = candidates.get(key);
    if (!entry) {
      counts.missing++;
      continue;
    }
    let created = false;
    try {
      const file = await entry.getFile();
      output ||= await source.getDirectoryHandle(outputName,{create:true});
      const destination = await output.getFileHandle(file.name,{create:true});
      created = true;
      await file.stream().pipeTo(await destination.createWritable());
      counts.copied++;
    } catch {
      if (created) await output.removeEntry(entry.name).catch(() => {});
      counts.failed++;
    }
  }
  return {outputName,...counts};
}

async function matchLocalFiles(albumId, suppliedAlbum) {
  if (!window.showDirectoryPicker) {
    throw new Error('D\u00f9ng Chrome ho\u1eb7c Edge tr\u00ean m\u00e1y t\u00ednh \u0111\u1ec3 \u0111\u1ed1i chi\u1ebfu v\u00e0 sao ch\u00e9p \u1ea3nh v\u00e0o th\u01b0 m\u1ee5c m\u00e1y.');
  }
  const uid = owner?.uid;
  const key = uid + ':' + albumId;
  let source = localSourceFolders.get(key);
  if (!source || await source.queryPermission({mode:'readwrite'}) !== 'granted') {
    try { source = await window.showDirectoryPicker({mode:'readwrite',id:'studio-local-source'}); }
    catch (error) {
      if (error.name === 'AbortError') return;
      throw error;
    }
    if (source.name.startsWith(localResultPrefix)) {
      throw new Error('H\u00e3y ch\u1ecdn th\u01b0 m\u1ee5c \u1ea3nh ngu\u1ed3n ch\u1ee9a th\u01b0 m\u1ee5c k\u1ebft qu\u1ea3 Studio.');
    }
    localSourceFolders.set(key,source);
  }
  const album = suppliedAlbum || await api('albums/' + albumId);
  if (owner?.uid !== uid) throw new Error('T\u00e0i kho\u1ea3n Studio v\u1eeba thay \u0111\u1ed5i. H\u00e3y th\u1eed l\u1ea1i.');
  status('\u0110ang \u0111\u1ed1i chi\u1ebfu \u1ea3nh kh\u00e1ch \u0111\u00e3 ch\u1ecdn\u2026');
  const scan = () => copyMatchedPhotos(source,album);
  const result = navigator.locks ? await navigator.locks.request('studio-local-copy:' + albumId,scan) : await scan();
  const summary = [
    '\u0110\u00e3 ch\u00e9p ' + result.copied + ' \u1ea3nh m\u1edbi',
    'b\u1ecf qua ' + result.skipped + ' \u1ea3nh \u0111\u00e3 c\u00f3',
    result.missing ? result.missing + ' \u1ea3nh ch\u01b0a t\u00ecm th\u1ea5y' : '',
    result.ambiguous ? result.ambiguous + ' \u1ea3nh tr\u00f9ng t\u00ean c\u1ea7n ki\u1ec3m tra' : '',
    result.failed ? result.failed + ' \u1ea3nh ch\u00e9p l\u1ed7i' : ''
  ].filter(Boolean).join(' \u00b7 ');
  status(summary + (result.copied || result.skipped ? ' \u00b7 Th\u01b0 m\u1ee5c: ' + result.outputName : '') + '.');
}

function readDownloadedPhotos(key) {
  try {
    const ids = JSON.parse(localStorage.getItem(key) || '[]');
    return new Set(Array.isArray(ids) ? ids : []);
  } catch {
    return new Set();
  }
}

async function saveOriginalPhoto(folder, photo, token) {
  const url = new URL('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(photo.id));
  url.search = new URLSearchParams({alt:'media',supportsAllDrives:'true'});
  const headers = {Authorization:'Bearer ' + token};
  if (photo.key) headers['X-Goog-Drive-Resource-Keys'] = photo.id + '/' + photo.key;
  const response = await fetch(url,{headers});
  if (response.status === 401) {
    throw Object.assign(new Error('Quy\u1ec1n \u0111\u1ecdc Drive \u0111\u00e3 h\u1ebft h\u1ea1n. H\u00e3y k\u1ebft n\u1ed1i l\u1ea1i Drive \u0111\u1ec3 t\u1ea3i ti\u1ebfp.'),{expired:true});
  }
  if (!response.ok || !response.body) throw new Error('Drive kh\u00f4ng tr\u1ea3 \u0111\u01b0\u1ee3c t\u1ec7p g\u1ed1c.');

  const safeName = photo.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_').replace(/[. ]+$/,'') || photo.id;
  const extension = safeName.match(/\.[^.]+$/)?.[0] || '';
  const stem = extension ? safeName.slice(0,-extension.length) : safeName;
  let name = safeName;
  let handle;
  for (let suffix = 1; !handle; suffix++) {
    try {
      await folder.getFileHandle(name);
    } catch (error) {
      if (error.name === 'NotFoundError') {
        handle = await folder.getFileHandle(name,{create:true});
        break;
      }
      if (error.name !== 'TypeMismatchError') throw error;
    }
    name = stem + ' (' + suffix + ')' + extension;
  }
  try {
    await response.body.pipeTo(await handle.createWritable());
  } catch (error) {
    await folder.removeEntry(name).catch(() => {});
    throw error;
  }
}

function downloadSelectedPhotos(album) {
  if (!window.showDirectoryPicker) {
    throw new Error('D\u00f9ng Chrome ho\u1eb7c Edge tr\u00ean m\u00e1y t\u00ednh \u0111\u1ec3 ch\u1ecdn th\u01b0 m\u1ee5c v\u00e0 t\u1ea3i \u1ea3nh theo l\u00f4.');
  }
  const uid = owner?.uid;
  if (!uid) throw new Error('H\u00e3y \u0111\u0103ng nh\u1eadp Studio tr\u01b0\u1edbc.');
  const key = 'studio-downloaded:' + uid + ':' + album.id;
  const selected = new Set(album.selected);
  const photos = album.photos.filter(photo => selected.has(photo.id));
  const dialog = document.createElement('dialog');
  dialog.className = 'result-files';
  dialog.setAttribute('aria-label','T\u1ea3i \u1ea3nh kh\u00e1ch \u0111\u00e3 ch\u1ecdn');
  const title = document.createElement('h3');
  title.textContent = 'T\u1ea3i to\u00e0n b\u1ed9 \u1ea3nh kh\u00e1ch \u0111\u00e3 ch\u1ecdn';
  const note = document.createElement('p');
  note.setAttribute('aria-live','polite');
  const warning = document.createElement('p');
  warning.setAttribute('role','status');
  const list = document.createElement('ul');
  const rows = new Map(photos.map(photo => {
    const item = document.createElement('li');
    list.append(item);
    return [photo.id,item];
  }));
  const actions = document.createElement('div');
  actions.className = 'result-actions';
  let token = driveSession?.uid === uid && driveSession.expires > Date.now() ? driveSession.token : null;
  let busy = false;
  let downloaded = readDownloadedPhotos(key);
  const connect = makeButton('K\u1ebft n\u1ed1i Google Drive',() => {});
  connect.onclick = async () => {
    connect.disabled = true;
    try {
      token = await getDriveToken();
      warning.textContent = '';
    } catch (error) {
      warning.textContent = error.message;
    } finally {
      connect.disabled = false;
      refresh();
    }
  };
  const start = makeButton('Ch\u1ecdn th\u01b0 m\u1ee5c v\u00e0 t\u1ea3i \u1ea3nh m\u1edbi',() => {},'primary');
  start.onclick = async () => {
    if (busy || owner?.uid !== uid || !token) return;
    busy = true;
    refresh();
    let folder;
    try {
      folder = await window.showDirectoryPicker({mode:'readwrite',id:'studio-originals'});
    } catch (error) {
      if (error.name !== 'AbortError') warning.textContent = 'Kh\u00f4ng m\u1edf \u0111\u01b0\u1ee3c th\u01b0 m\u1ee5c l\u01b0u. H\u00e3y ch\u1ecdn th\u01b0 m\u1ee5c kh\u00e1c.';
      busy = false;
      refresh();
      return;
    }
    warning.textContent = '';
    refresh();
    let failed = 0;
    const download = async () => {
      for (const id of readDownloadedPhotos(key)) downloaded.add(id);
      updateRows();
      for (const photo of photos) {
        if (downloaded.has(photo.id)) continue;
        if (owner?.uid !== uid) {
          warning.textContent = 'T\u00e0i kho\u1ea3n Studio \u0111\u00e3 thay \u0111\u1ed5i. L\u01b0\u1ee3t t\u1ea3i \u0111\u00e3 d\u1eebng.';
          break;
        }
        rows.get(photo.id).textContent = photo.name + ' \u00b7 \u0110ang t\u1ea3i';
        try {
          await saveOriginalPhoto(folder,photo,token);
        } catch (error) {
          if (error.expired) {
            token = null;
            if (owner?.uid === uid) storeDriveSession(null);
            warning.textContent = error.message;
            rows.get(photo.id).textContent = photo.name + ' \u00b7 Ch\u01b0a t\u1ea3i';
            break;
          }
          failed++;
          rows.get(photo.id).textContent = photo.name + ' \u00b7 T\u1ea3i l\u1ed7i';
          continue;
        }
        downloaded.add(photo.id);
        rows.get(photo.id).textContent = photo.name + ' \u00b7 \u2713 \u0110\u00e3 t\u1ea3i';
        try { localStorage.setItem(key,JSON.stringify([...downloaded])); }
        catch {
          warning.textContent = '\u0110\u00e3 l\u01b0u t\u1ec7p nh\u01b0ng tr\u00ecnh duy\u1ec7t kh\u00f4ng l\u01b0u \u0111\u01b0\u1ee3c d\u1ea5u \u0111\u00e3 t\u1ea3i cho l\u1ea7n m\u1edf sau.';
        }
        refresh();
      }
    };
    try {
      if (navigator.locks) await navigator.locks.request(key,download);
      else await download();
      if (failed) warning.textContent += (warning.textContent ? ' ' : '') + failed + ' \u1ea3nh l\u1ed7i. B\u1ea1n c\u00f3 th\u1ec3 b\u1ea5m t\u1ea3i l\u1ea1i.';
    } catch (error) {
      warning.textContent = error.message;
    } finally {
      busy = false;
      refresh();
    }
  };
  const close = makeButton('\u0110\u00f3ng',() => dialog.close());
  dialog.addEventListener('cancel',event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close',() => dialog.remove(),{once:true});

  function refresh() {
    const count = photos.filter(photo => downloaded.has(photo.id)).length;
    note.textContent = count + '/' + photos.length + ' \u1ea3nh \u0111\u00e3 t\u1ea3i tr\u00ean tr\u00ecnh duy\u1ec7t n\u00e0y';
    connect.hidden = !!token || count === photos.length;
    start.disabled = busy || !token || count === photos.length;
    close.disabled = busy;
  }
  function updateRows() {
    for (const photo of photos) {
      rows.get(photo.id).textContent = photo.name + (downloaded.has(photo.id) ? ' \u00b7 \u2713 \u0110\u00e3 t\u1ea3i' : ' \u00b7 Ch\u01b0a t\u1ea3i');
    }
  }
  actions.append(connect,start,close);
  dialog.append(title,note,warning,actions,list);
  document.body.append(dialog);
  refresh();
  updateRows();
  dialog.showModal();
}

async function showRounds(id,target) {
  const album = await api('albums/' + id);
  const photos = new Map(album.photos.map(photo => [photo.id,photo]));
  const scopes = [{label:'T\u1ea5t c\u1ea3',ids:album.selected}, ...album.rounds.map((round,index) => ({
    ...round,label:index ? 'B\u1ed5 sung l\u1ea7n ' + index : 'G\u1eedi l\u1ea7n \u0111\u1ea7u'
  }))];
  const filter = document.createElement('div');
  filter.className = 'result-actions';
  const panel = document.createElement('div');
  panel.className = 'online-round';
  const buttons = scopes.map((scope,index) => makeButton(scope.label + ' (' + scope.ids.length + ')',() => select(index)));
  filter.append(...buttons);

  function select(index) {
    buttons.forEach((button,position) => {
      button.classList.toggle('primary',index === position);
      button.setAttribute('aria-pressed',String(index === position));
    });
    const scope = scopes[index];
    const files = scope.ids.map(id => photos.get(id)).filter(Boolean);
    const heading = document.createElement('h4');
    heading.textContent = scope.label + (scope.time ? ' \u00b7 ' + timeLocal.format(new Date(scope.time)) : '');
    const text = document.createElement('p');
    text.className = 'record-codes';
    text.textContent = files.map(file => file.name).join(', ');
    const codes = Array.from(new Set(files.map(file => {
      const stem = file.name.replace(/\.[^.]+$/,'');
      return stem.match(/(\d+)$/)?.[1] || stem;
    })));
    const actions = document.createElement('div');
    actions.className = 'result-actions';
    actions.append(makeButton('Copy m\u00e3 Lightroom',() => copy(codes.join(', ')),'primary'),
      makeButton('Copy t\u00ean t\u1ec7p g\u1ed1c',() => copy(text.textContent)),
      makeButton('\u0110\u1ed1i chi\u1ebfu th\u01b0 m\u1ee5c tr\u00ean m\u00e1y',() => matchLocalFiles(album.id)),
      makeButton('T\u1ea3i \u1ea3nh kh\u00e1ch \u0111\u00e3 ch\u1ecdn',() => downloadSelectedPhotos(album)),
      driveFolderLink(album));
    panel.replaceChildren(heading,text,actions);
  }
  if (!album.selected.length) {
    target.textContent = 'Kh\u00e1ch ch\u01b0a g\u1eedi \u1ea3nh.';
    return;
  }
  select(scopes.length === 2 ? 1 : 0);
  target.replaceChildren(filter,panel);
  return album.selected.map(id => photos.get(id)?.name || '').join(' ');
}
function albumTitle(album) {
  const title = document.createElement('h3');
  title.textContent = album.name;
  return title;
}
function albumMeta(album) {
  const info = document.createElement('p');
  info.className = 'sub';
  info.textContent = timeLocal.format(new Date(album.createdAt)) + ' \u00b7 ' + (album.revoked ? '\u0110\u00e3 x\u00f3a link kh\u00e1ch' : album.locked ? '\u0110\u00e3 kh\u00f3a link' : 'Link \u0111ang m\u1edf');
  return info;
}
function openAlbumLink(album) {
  const link = document.createElement('a');
  link.className = 'button';
  link.href = albumLink(album.id);
  link.textContent = 'M\u1edf album';
  link.target = '_blank';
  link.rel = 'noopener';
  return link;
}
async function loadAlbums() {
  const {albums} = await api('albums');
  albumsCache = albums;
  const rows = albums.map(album => {
    const row = document.createElement('article');
    row.className = 'record';
    const info = document.createElement('p');
    info.className = 'sub';
    info.textContent = 'Kh\u00e1ch \u0111\u00e3 ch\u1ecdn ' + album.selectedCount + ' \u1ea3nh \u00b7 B\u1ed5 sung ' + (album.supplementCount ?? 0) + ' \u1ea3nh';
    const group = document.createElement('div');
    group.className = 'result-actions';
    group.append(makeButton('M\u1edf trong Studio',async () => {
      const detail = await api('albums/' + album.id);
      tab('create');
      resetAlbumForm();
      el('folder').value = driveFolderLink(album).href;
      el('name').value = detail.name;
      el('limit').value = detail.limit;
      updateCaption();
      setPreview({id:detail.folderId,name:detail.name,photos:detail.photos});
    }),makeButton('Xem k\u1ebft qu\u1ea3 album n\u00e0y',() => openResults(album.id)),
    makeButton('\u0110\u1ed5i t\u00ean',async () => {
      const name = window.prompt('T\u00ean m\u1edbi c\u1ee7a album',album.name)?.trim();
      if (!name || name === album.name) return;
      if (name.length > 100) throw new Error('T\u00ean album t\u1ed1i \u0111a 100 k\u00fd t\u1ef1.');
      await api('albums/' + album.id,'PATCH',{name});
      await loadAlbums();
    }));
    if (!album.revoked) group.append(openAlbumLink(album),
      makeButton('Sao ch\u00e9p link',() => copy(albumLink(album.id)),'primary'),
      makeButton(album.locked ? 'M\u1edf l\u1ea1i link' : 'Kh\u00f3a link',async () => {
        await api('albums/' + album.id,'PATCH',{locked:!album.locked});
        await loadAlbums();
      }));
    group.append(makeButton('X\u00f3a album',async () => {
      if (!window.confirm('X\u00f3a v\u0129nh vi\u1ec5n album \u201c' + album.name + '\u201d v\u00e0 k\u1ebft qu\u1ea3 kh\u00e1ch \u0111\u00e3 g\u1eedi trong Studio? \u1ea2nh g\u1ed1c tr\u00ean Drive v\u1eabn \u0111\u01b0\u1ee3c gi\u1eef.')) return;
      await api('albums/' + album.id,'DELETE');
      if (selectedAlbumId === album.id) selectedAlbumId = null;
      await loadAlbums();
      status('\u0110\u00e3 x\u00f3a album.');
    }));
    row.append(albumTitle(album),albumMeta(album),info,group);
    return row;
  });
  const folders = new Map();
  albums.forEach((album,index) => {
    const key = album.folderId || album.id;
    if (!folders.has(key)) folders.set(key,[]);
    folders.get(key).push({album,row:rows[index]});
  });
  const groups = Array.from(folders.values(),entries => {
    const section = document.createElement('section');
    section.className = 'record';
    const header = document.createElement('div');
    header.className = 'head';
    const title = document.createElement('h3');
    title.textContent = 'Th\u01b0 m\u1ee5c Drive \u00b7 ' + entries.length + ' link';
    header.append(title);
    if (entries[0].album.folderId) header.append(driveFolderLink(entries[0].album));
    section.append(header,...entries.map(({row}) => row));
    return section;
  });
  el('albumList').replaceChildren(...groups);
  if (!rows.length) el('albumList').textContent = 'Ch\u01b0a c\u00f3 album.';
}
async function renderResults() {
  const id = selectedAlbumId;
  const query = el('resultSearch').value.trim().toLowerCase();
  const selected = albumsCache.find(album => album.id === id);
  el('resultScope').hidden = !id;
  el('resultAlbumLabel').textContent = selected ? 'K\u1ebft qu\u1ea3 c\u1ee7a \u201c' + selected.name + '\u201d' : '';
  const list = albumsCache.filter(album => (!id || id === album.id) && album.selectedCount > 0);
  const rows = [];
  for (const album of list) {
    const row = document.createElement('article');
    row.className = 'record';
    const badge = document.createElement('p');
    badge.className = 'sub';
    badge.textContent = album.selectedCount + ' \u1ea3nh \u00b7 B\u1ed5 sung ' + Math.max(0,album.roundCount - 1) + ' l\u1ea7n';
    const details = document.createElement('div');
    row.append(albumTitle(album),albumMeta(album),badge);
    if (id || query) {
      const fileNames = await showRounds(album.id,details);
      if (query && ![album.name,fileNames || ''].some(value => value.toLowerCase().includes(query))) continue;
    } else row.append(makeButton('Xem t\u1eebng l\u1ea7n g\u1eedi',() => showRounds(album.id,details),'primary'));
    row.append(details);
    rows.push(row);
  }
  if (id !== selectedAlbumId || query !== el('resultSearch').value.trim().toLowerCase()) return;
  el('resultList').replaceChildren(...rows);
  el('resultsNote').textContent = rows.length ? '' : id ? 'Album n\u00e0y ch\u01b0a c\u00f3 k\u1ebft qu\u1ea3 ph\u00f9 h\u1ee3p.' : 'Ch\u01b0a c\u00f3 k\u1ebft qu\u1ea3 ph\u00f9 h\u1ee3p.';
}
async function openResults(id) {
  selectedAlbumId = id;
  el('resultSearch').value = '';
  tab('results');
  await loadAlbums();
  await renderResults();
}
function tab(name) {
  for (const view of ['create','results','history']) {
    el(view).hidden = view !== name;
    el(view + 'Tab').setAttribute('aria-pressed',String(view === name));
  }
}
function setPreview(folder) {
  previewFolder = folder;
  const has = Boolean(folder);
  el('useFolderName').disabled = !has;
  el('folderName').textContent = folder?.name || 'Ch\u01b0a t\u1ea3i th\u01b0 m\u1ee5c';
  el('fileCount').textContent = has ? folder.photos.length + ' \u1ea3nh' : '\u2014';
  el('size').textContent = Number.isFinite(folder?.bytes) ? (folder.bytes / 1e6).toLocaleString('vi-VN',{maximumFractionDigits:2}) + ' MB' : '\u2014';
  el('modified').textContent = folder?.modified ? timeLocal.format(new Date(folder.modified)) : '\u2014';
  el('loadedAt').textContent = has ? timeLocal.format(new Date()) : '\u2014';
  el('folderStatus').textContent = has ? '\u2713 Quy\u1ec1n chia s\u1ebb \u00b7 B\u1ea5t k\u1ef3 ai c\u00f3 \u0111\u01b0\u1eddng li\u00ean k\u1ebft' : 'D\u00e1n \u0111\u01b0\u1eddng li\u00ean k\u1ebft t\u1eeb Google Drive \u0111\u1ec3 t\u1ea3i danh s\u00e1ch \u1ea3nh.';
  el('previewCount').textContent = has ? folder.photos.length + '/' + folder.photos.length + ' \u1ea3nh' : '';
  drawGallery(el('preview'),folder?.photos || []);
  el('previewPanel').hidden = !has;
}
function clientName() {
  const name = el('name').value.trim();
  return el('strip').checked ? name.normalize('NFD').replace(/\p{M}/gu,'').replace(/\u0111/g,'d').replace(/\u0110/g,'D') : name;
}
function updateCaption() {
  el('caption').textContent = clientName().toLocaleUpperCase('vi') || '\u2014';
}
function resetAlbumForm() {
  el('createForm').reset();
  el('folder').value = '';
  el('share').hidden = true;
  setPreview(null);
  updateCaption();
}
function ownerFlow() {
  if (!firebaseConfig.apiKey || !firebaseConfig.authDomain || !firebaseConfig.appId) {
    el('login').disabled = true;
    status('C\u1ea7n nh\u1eadp c\u1ea5u h\u00ecnh Firebase Web c\u1ee7a d\u1ef1 \u00e1n chonanhtudrive \u0111\u1ec3 b\u1eadt \u0111\u0103ng nh\u1eadp.');
    return;
  }
  auth = getAuth(initializeApp(firebaseConfig));
  let displayedUid;
  onAuthStateChanged(auth,user => {
    const changed = displayedUid !== user?.uid;
    displayedUid = user?.uid;
    owner = user;
    el('owner').hidden = !user;
    el('access').hidden = Boolean(user);
    el('logout').hidden = !user;
    el('identity').textContent = user?.email || '';
    const recipient = el('notificationEmail');
    if (recipient && user) {
      recipient.textContent = '\u0110ang x\u00e1c nh\u1eadn\u2026';
      api('notification-email','POST').then(({email}) => {
        if (owner?.uid === user.uid) recipient.textContent = email;
      }).catch(error => {
        if (owner?.uid === user.uid) recipient.textContent = 'Ch\u01b0a x\u00e1c nh\u1eadn \u0111\u01b0\u1ee3c \u00b7 ' + error.message;
      });
    } else if (recipient) recipient.textContent = '\u2014';
    el('mode').textContent = user ? '\u25cf \u0110\u00e3 \u0111\u0103ng nh\u1eadp Google' : '\u25cf Ch\u01b0a \u0111\u0103ng nh\u1eadp';
    if (changed || !user) {
      previewFolder = null;
      localSourceFolders.clear();
      driveSession = user ? storedDriveSession(user.uid) : null;
      el('albumList').replaceChildren();
      el('resultList').replaceChildren();
      albumsCache = [];
      selectedAlbumId = null;
      resetAlbumForm();
      tab('create');
    }
  });
  el('login').onclick = () => run(el('login'),() => login());
  el('logout').onclick = () => run(el('logout'),async () => { storeDriveSession(null); await signOut(auth); });
  el('createTab').onclick = () => tab('create');
  el('historyTab').onclick = () => run(el('historyTab'),async () => { tab('history'); await loadAlbums(); });
  el('refresh').onclick = () => run(el('refresh'),loadAlbums);
  el('resultsTab').onclick = () => run(el('resultsTab'),() => openResults(null));
  el('clearResults').onclick = () => run(el('clearResults'),() => openResults(null));
  el('refreshResults').onclick = () => run(el('refreshResults'),async () => { await loadAlbums(); await renderResults(); });
  let searchTimer;
  el('resultSearch').oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderResults().catch(error => status(error.message)),250);
  };
  el('reset').onclick = resetAlbumForm;
  el('paste').onclick = () => run(el('paste'),async () => {
    try { el('folder').value = (await navigator.clipboard.readText()).trim(); }
    catch { el('folder').focus(); throw new Error('D\u00e1n link tr\u1ef1c ti\u1ebfp v\u00e0o \u00f4 Google Drive.'); }
    el('folder').oninput();
  });
  el('name').oninput = el('strip').onchange = updateCaption;
  el('useFolderName').onclick = () => { if (previewFolder) el('name').value = previewFolder.name.slice(0,100); updateCaption(); };
  document.querySelectorAll('[data-char]').forEach(button => {
    button.onclick = () => {
      const field = el('name');
      if (field.value.length < field.maxLength) field.setRangeText(button.dataset.char,field.selectionStart,field.selectionEnd,'end');
      field.focus();
      updateCaption();
    };
  });
  el('load').onclick = () => run(el('load'),async () => {
    const folder = await driveRequest('drive',folderReference());
    setPreview(folder);
    if (!el('name').value.trim()) el('name').value = folder.name.slice(0,100);
    updateCaption();
  });
  el('createForm').onsubmit = event => {
    event.preventDefault();
    run(el('publish'),async () => {
      const {id:created,reused,locked} = await driveRequest('albums',{name:clientName(),limit:Number(el('limit').value),...folderReference()});
      el('shareUrl').value = albumLink(created);
      el('openShare').href = el('shareUrl').value;
      el('shareDetails').textContent = (reused ? (locked ? '\u0110\u00e3 d\u00f9ng l\u1ea1i link \u0111ang kh\u00f3a \u00b7 ' : '\u0110\u00e3 d\u00f9ng l\u1ea1i link hi\u1ec7n c\u00f3 \u00b7 ') : '') + clientName() + ' \u00b7 ' + (Number(el('limit').value) ? 'T\u1ed1i \u0111a ' + el('limit').value + ' \u1ea3nh' : 'Kh\u00f4ng gi\u1edbi h\u1ea1n');
      el('shareResults').onclick = () => run(el('shareResults'),() => openResults(created));
      el('share').hidden = false;
      await copy(el('shareUrl').value);
    });
  };
  el('copyShare').onclick = () => copy(el('shareUrl').value);
  el('folder').oninput = () => {
    setPreview(null);
    el('share').hidden = true;
  };
}
function appsScriptFilesFlow(nonce) {
  el('access').hidden = true;
  el('owner').hidden = true;
  const panel = document.createElement('section');
  panel.className = 'panel';
  const title = document.createElement('h2');
  title.textContent = '\u0110ang nh\u1eadn danh s\u00e1ch \u1ea3nh t\u1eeb Studio\u2026';
  panel.append(title);
  el('access').after(panel);
  const sender = window.opener;
  if (!sender || !/^[a-f0-9-]{36}$/.test(nonce)) {
    title.textContent = 'H\u00e3y m\u1edf ch\u1ee9c n\u0103ng n\u00e0y t\u1eeb trang qu\u1ea3n tr\u1ecb Apps Script.';
    return;
  }
  const timeout = setTimeout(() => {
    title.textContent = 'Ch\u01b0a nh\u1eadn \u0111\u01b0\u1ee3c danh s\u00e1ch. H\u00e3y m\u1edf l\u1ea1i t\u1eeb trang Apps Script.';
    window.removeEventListener('message',receive);
  },130000);
  function receive(event) {
    const {origin,source,data} = event;
    if (source !== sender || !/^https:\/\/(?:script\.google\.com|[a-z0-9-]+-script\.googleusercontent\.com)$/.test(origin) ||
        data?.type !== 'studio-files-data' || data.nonce !== nonce) return;
    window.removeEventListener('message',receive);
    clearTimeout(timeout);
    if (typeof data.error === 'string') {
      title.textContent = data.error;
      return;
    }
    const {album,operation} = data;
    if (!/^[a-f0-9-]{36}$/.test(album?.id) || !Array.isArray(album.photos) ||
        !album.photos.every(photo => typeof photo.name === 'string' && typeof photo.id === 'string')) {
      title.textContent = 'Danh s\u00e1ch \u1ea3nh kh\u00f4ng h\u1ee3p l\u1ec7.';
      return;
    }
    album.selected = album.photos.map(photo => photo.id);
    if (!album.selected.length) {
      title.textContent = 'Kh\u00e1ch ch\u01b0a g\u1eedi \u1ea3nh.';
      return;
    }
    title.textContent = operation === 'local' ? '\u0110\u1ed1i chi\u1ebfu th\u01b0 m\u1ee5c tr\u00ean m\u00e1y' : 'T\u1ea3i \u1ea3nh g\u1ed1c kh\u00e1ch \u0111\u00e3 ch\u1ecdn';
    const description = document.createElement('p');
    description.textContent = album.name + ' \u00b7 ' + album.photos.length + ' \u1ea3nh';
    panel.append(description);
    if (operation === 'local') {
      panel.append(makeButton('Ch\u1ecdn th\u01b0 m\u1ee5c v\u00e0 \u0111\u1ed1i chi\u1ebfu',() => matchLocalFiles(album.id,album),'primary'));
      return;
    }
    if (operation !== 'download') return;
    auth = getAuth(initializeApp(firebaseConfig));
    const signIn = makeButton('\u0110\u0103ng nh\u1eadp Google',login,'primary');
    const download = makeButton('T\u1ea3i to\u00e0n b\u1ed9 \u1ea3nh kh\u00e1ch \u0111\u00e3 ch\u1ecdn',() => downloadSelectedPhotos(album),'primary');
    download.hidden = true;
    panel.append(signIn,download);
    onAuthStateChanged(auth,user => {
      owner = user;
      driveSession = user ? storedDriveSession(user.uid) : null;
      signIn.hidden = Boolean(user);
      download.hidden = !user;
    });
  }
  window.addEventListener('message',receive);
  sender.postMessage({type:'studio-files-ready',nonce},'*');
}

const filesNonce = new URLSearchParams(location.hash.slice(1)).get('apps-script-files');
if (filesNonce) appsScriptFilesFlow(filesNonce);
else if (guestId) guestFlow().catch(error => status(error.message));
else ownerFlow();
