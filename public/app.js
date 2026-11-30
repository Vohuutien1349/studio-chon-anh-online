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
  catch (error) { status(error.message || 'ChÆ°a xá»­ lĂ½ Ä‘Æ°á»£c thao tĂ¡c.'); }
  finally { button.disabled = false; }
}
async function api(path,method = 'GET',data,guest = false) {
  const currentOwner = owner;
  const headers = data ? {'content-type':'application/json'} : {};
  if (!guest) {
    if (!owner) throw new Error('HĂ£y Ä‘Äƒng nháº­p Google.');
    headers.authorization = 'Bearer ' + await currentOwner.getIdToken();
  }
  const result = await fetch('/api/' + path,{method,headers,body:data ? JSON.stringify(data) : undefined});
  const payload = await result.json();
  if (!guest && currentOwner.uid !== owner?.uid) throw new Error('TĂ i khoáº£n vá»«a thay Ä‘á»•i. HĂ£y thá»­ láº¡i.');
  if (!result.ok) throw Object.assign(new Error(payload.error || 'MĂ¡y chá»§ chÆ°a pháº£n há»“i.'),{status:result.status,code:payload.code});
  return payload;
}
function albumLink(id) {
  const link = new URL(location.pathname,location.origin);
  link.searchParams.set('album',id);
  return link.href;
}
function folderId() {
  let link;
  try { link = new URL(el('folder').value); } catch {}
  const id = link?.hostname === 'drive.google.com' && link.pathname.match(/\/folders\/([\w-]{10,120})(?:\/|$)/)?.[1];
  if (!id) throw new Error('Nháº­p URL thÆ° má»¥c Google Drive.');
  return id;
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
  if (!account) throw new Error('HĂ£y Ä‘Äƒng nháº­p Studio trÆ°á»›c.');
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
    throw new Error('HĂ£y cáº¥p quyá»n Drive báº±ng cĂ¹ng tĂ i khoáº£n Ä‘ang Ä‘Äƒng nháº­p Studio.');
  }
  if (!token) throw new Error('Google chÆ°a tráº£ quyá»n truy cáº­p Drive. HĂ£y thá»­ cáº¥p quyá»n láº¡i.');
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
  try { await navigator.clipboard.writeText(text); status('ÄĂ£ sao chĂ©p.'); }
  catch { window.prompt('Sao chĂ©p ná»™i dung',text); }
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
      button.textContent = sent ? 'âœ“ ÄĂ£ gá»­i' : picked.has(id) ? 'â™¥ ÄĂ£ chá»n' : 'â™¡ Chá»n';
      button.setAttribute('aria-pressed',String(sent || picked.has(id)));
    }
    el('selectionCount').textContent = 'ÄĂ£ gá»­i ' + selected.size + ' áº£nh Â· Äang chá»n ' + picked.size + ' áº£nh';
    el('favorites').textContent = 'â™¥ ÄĂ£ thĂ­ch (' + (selected.size + picked.size) + ')';
    el('send').disabled = !picked.size;
  }
  function toggle(photo) {
    if (selected.has(photo.id)) return;
    if (picked.has(photo.id)) picked.delete(photo.id);
    else if (guestAlbum.limit && selected.size + picked.size >= guestAlbum.limit) {
      status('Báº¡n Ä‘Ă£ chá»n Ä‘á»§ sá»‘ áº£nh cho phĂ©p.');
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
    image.setAttribute('aria-label','Xem lá»›n ' + photo.name);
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
      download.textContent = 'Táº£i gá»‘c';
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
  el('guestCount').textContent = guestAlbum.photos.length + ' áº£nh' + (guestAlbum.limit ? ' Â· Tá»‘i Ä‘a ' + guestAlbum.limit + ' áº£nh' : '');
  el('send').textContent = guestAlbum.selected.length ? 'Gá»­i bá»• sung' : 'Gá»­i áº£nh Ä‘Ă£ chá»n';
  el('guest').hidden = false;
}
async function guestFlow() {
  document.body.classList.add('guest-page');
  el('access').hidden = true;
  el('subtitle').textContent = 'Chá»n áº£nh vĂ  gá»­i káº¿t quáº£ cho Studio';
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
      status('Link album hiá»‡n khĂ´ng kháº£ dá»¥ng.');
    }
  };
  setInterval(recheck,20000);
  document.addEventListener('visibilitychange',recheck);
  el('send').onclick = () => run(el('send'),async () => {
    const result = await api('guest/' + guestId + '/selection','POST',{ids:Array.from(picked)},true);
    if (result.added) {
      guestAlbum = {...guestAlbum,selected:[...new Set([...guestAlbum.selected,...picked])]};
      picked.clear();
      status(result.round === 1 ? 'ÄĂ£ gá»­i ' + result.added + ' áº£nh.' : 'ÄĂ£ gá»­i bá»• sung láº§n ' + (result.round - 1) + ' Â· ' + result.added + ' áº£nh má»›i.');
    } else status('CĂ¡c áº£nh nĂ y Ä‘Ă£ Ä‘Æ°á»£c gá»­i.');
    guestAlbum = await api('guest/' + guestId,'GET',undefined,true);
    picked.clear();
    drawGuest();
  }).finally(() => { el('send').disabled = !picked.size; });
}
function driveFolderLink(album) {
  const link = document.createElement('a');
  link.className = 'button';
  link.href = 'https://drive.google.com/drive/folders/' + encodeURIComponent(album.folderId);
  link.textContent = 'Má»Ÿ thÆ° má»¥c Drive';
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

async function matchLocalFiles(albumId) {
  if (!window.showDirectoryPicker) {
    throw new Error('DĂ¹ng Chrome hoáº·c Edge trĂªn mĂ¡y tĂ­nh Ä‘á»ƒ Ä‘á»‘i chiáº¿u vĂ  sao chĂ©p áº£nh vĂ o thÆ° má»¥c mĂ¡y.');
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
      throw new Error('HĂ£y chá»n thÆ° má»¥c áº£nh nguá»“n chá»©a thÆ° má»¥c káº¿t quáº£ Studio.');
    }
    localSourceFolders.set(key,source);
  }
  const album = await api('albums/' + albumId);
  if (owner?.uid !== uid) throw new Error('TĂ i khoáº£n Studio vá»«a thay Ä‘á»•i. HĂ£y thá»­ láº¡i.');
  status('Äang Ä‘á»‘i chiáº¿u áº£nh khĂ¡ch Ä‘Ă£ chá»nâ€¦');
  const scan = () => copyMatchedPhotos(source,album);
  const result = navigator.locks ? await navigator.locks.request('studio-local-copy:' + albumId,scan) : await scan();
  const summary = [
    'ÄĂ£ chĂ©p ' + result.copied + ' áº£nh má»›i',
    'bá» qua ' + result.skipped + ' áº£nh Ä‘Ă£ cĂ³',
    result.missing ? result.missing + ' áº£nh chÆ°a tĂ¬m tháº¥y' : '',
    result.ambiguous ? result.ambiguous + ' áº£nh trĂ¹ng tĂªn cáº§n kiá»ƒm tra' : '',
    result.failed ? result.failed + ' áº£nh chĂ©p lá»—i' : ''
  ].filter(Boolean).join(' Â· ');
  status(summary + (result.copied || result.skipped ? ' Â· ThÆ° má»¥c: ' + result.outputName : '') + '.');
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
    throw Object.assign(new Error('Quyá»n Ä‘á»c Drive Ä‘Ă£ háº¿t háº¡n. HĂ£y káº¿t ná»‘i láº¡i Drive Ä‘á»ƒ táº£i tiáº¿p.'),{expired:true});
  }
  if (!response.ok || !response.body) throw new Error('Drive khĂ´ng tráº£ Ä‘Æ°á»£c tá»‡p gá»‘c.');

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
    throw new Error('DĂ¹ng Chrome hoáº·c Edge trĂªn mĂ¡y tĂ­nh Ä‘á»ƒ chá»n thÆ° má»¥c vĂ  táº£i áº£nh theo lĂ´.');
  }
  const uid = owner?.uid;
  if (!uid) throw new Error('HĂ£y Ä‘Äƒng nháº­p Studio trÆ°á»›c.');
  const key = 'studio-downloaded:' + uid + ':' + album.id;
  const selected = new Set(album.selected);
  const photos = album.photos.filter(photo => selected.has(photo.id));
  const dialog = document.createElement('dialog');
  dialog.className = 'result-files';
  dialog.setAttribute('aria-label','Táº£i áº£nh khĂ¡ch Ä‘Ă£ chá»n');
  const title = document.createElement('h3');
  title.textContent = 'Táº£i toĂ n bá»™ áº£nh khĂ¡ch Ä‘Ă£ chá»n';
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
  const connect = makeButton('Káº¿t ná»‘i Google Drive',() => {});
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
  const start = makeButton('Chá»n thÆ° má»¥c vĂ  táº£i áº£nh má»›i',() => {},'primary');
  start.onclick = async () => {
    if (busy || owner?.uid !== uid || !token) return;
    busy = true;
    refresh();
    let folder;
    try {
      folder = await window.showDirectoryPicker({mode:'readwrite',id:'studio-originals'});
    } catch (error) {
      if (error.name !== 'AbortError') warning.textContent = 'KhĂ´ng má»Ÿ Ä‘Æ°á»£c thÆ° má»¥c lÆ°u. HĂ£y chá»n thÆ° má»¥c khĂ¡c.';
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
          warning.textContent = 'TĂ i khoáº£n Studio Ä‘Ă£ thay Ä‘á»•i. LÆ°á»£t táº£i Ä‘Ă£ dá»«ng.';
          break;
        }
        rows.get(photo.id).textContent = photo.name + ' Â· Äang táº£i';
        try {
          await saveOriginalPhoto(folder,photo,token);
        } catch (error) {
          if (error.expired) {
            token = null;
            if (owner?.uid === uid) storeDriveSession(null);
            warning.textContent = error.message;
            rows.get(photo.id).textContent = photo.name + ' Â· ChÆ°a táº£i';
            break;
          }
          failed++;
          rows.get(photo.id).textContent = photo.name + ' Â· Táº£i lá»—i';
          continue;
        }
        downloaded.add(photo.id);
        rows.get(photo.id).textContent = photo.name + ' Â· âœ“ ÄĂ£ táº£i';
        try { localStorage.setItem(key,JSON.stringify([...downloaded])); }
        catch {
          warning.textContent = 'ÄĂ£ lÆ°u tá»‡p nhÆ°ng trĂ¬nh duyá»‡t khĂ´ng lÆ°u Ä‘Æ°á»£c dáº¥u Ä‘Ă£ táº£i cho láº§n má»Ÿ sau.';
        }
        refresh();
      }
    };
    try {
      if (navigator.locks) await navigator.locks.request(key,download);
      else await download();
      if (failed) warning.textContent += (warning.textContent ? ' ' : '') + failed + ' áº£nh lá»—i. Báº¡n cĂ³ thá»ƒ báº¥m táº£i láº¡i.';
    } catch (error) {
      warning.textContent = error.message;
    } finally {
      busy = false;
      refresh();
    }
  };
  const close = makeButton('ÄĂ³ng',() => dialog.close());
  dialog.addEventListener('cancel',event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close',() => dialog.remove(),{once:true});

  function refresh() {
    const count = photos.filter(photo => downloaded.has(photo.id)).length;
    note.textContent = count + '/' + photos.length + ' áº£nh Ä‘Ă£ táº£i trĂªn trĂ¬nh duyá»‡t nĂ y';
    connect.hidden = !!token || count === photos.length;
    start.disabled = busy || !token || count === photos.length;
    close.disabled = busy;
  }
  function updateRows() {
    for (const photo of photos) {
      rows.get(photo.id).textContent = photo.name + (downloaded.has(photo.id) ? ' Â· âœ“ ÄĂ£ táº£i' : ' Â· ChÆ°a táº£i');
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
  const scopes = [{label:'Táº¥t cáº£',ids:album.selected}, ...album.rounds.map((round,index) => ({
    ...round,label:index ? 'Bá»• sung láº§n ' + index : 'Gá»­i láº§n Ä‘áº§u'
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
    heading.textContent = scope.label + (scope.time ? ' Â· ' + timeLocal.format(new Date(scope.time)) : '');
    const text = document.createElement('p');
    text.className = 'record-codes';
    text.textContent = files.map(file => file.name).join(', ');
    const codes = Array.from(new Set(files.map(file => {
      const stem = file.name.replace(/\.[^.]+$/,'');
      return stem.match(/(\d+)$/)?.[1] || stem;
    })));
    const actions = document.createElement('div');
    actions.className = 'result-actions';
    actions.append(makeButton('Copy mĂ£ Lightroom',() => copy(codes.join(', ')),'primary'),
      makeButton('Copy tĂªn tá»‡p gá»‘c',() => copy(text.textContent)),
      makeButton('Äá»‘i chiáº¿u thÆ° má»¥c trĂªn mĂ¡y',() => matchLocalFiles(album.id)),
      makeButton('Táº£i áº£nh khĂ¡ch Ä‘Ă£ chá»n',() => downloadSelectedPhotos(album)),
      driveFolderLink(album));
    panel.replaceChildren(heading,text,actions);
  }
  if (!album.selected.length) {
    target.textContent = 'KhĂ¡ch chÆ°a gá»­i áº£nh.';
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
  info.textContent = timeLocal.format(new Date(album.createdAt)) + ' Â· ' + (album.revoked ? 'ÄĂ£ xĂ³a link khĂ¡ch' : album.locked ? 'ÄĂ£ khĂ³a link' : 'Link Ä‘ang má»Ÿ');
  return info;
}
function openAlbumLink(album) {
  const link = document.createElement('a');
  link.className = 'button';
  link.href = albumLink(album.id);
  link.textContent = 'Má»Ÿ album';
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
    info.textContent = 'KhĂ¡ch Ä‘Ă£ chá»n ' + album.selectedCount + ' áº£nh Â· Bá»• sung ' + (album.supplementCount ?? 0) + ' áº£nh';
    const group = document.createElement('div');
    group.className = 'result-actions';
    group.append(makeButton('Má»Ÿ trong Studio',async () => {
      const detail = await api('albums/' + album.id);
      tab('create');
      resetAlbumForm();
      el('folder').value = driveFolderLink(album).href;
      el('name').value = detail.name;
      el('limit').value = detail.limit;
      updateCaption();
      setPreview({id:detail.folderId,name:detail.name,photos:detail.photos});
    }),makeButton('Xem káº¿t quáº£ album nĂ y',() => openResults(album.id)),
    makeButton('Äá»•i tĂªn',async () => {
      const name = window.prompt('TĂªn má»›i cá»§a album',album.name)?.trim();
      if (!name || name === album.name) return;
      if (name.length > 100) throw new Error('TĂªn album tá»‘i Ä‘a 100 kĂ½ tá»±.');
      await api('albums/' + album.id,'PATCH',{name});
      await loadAlbums();
    }));
    if (!album.revoked) group.append(openAlbumLink(album),
      makeButton('Sao chĂ©p link',() => copy(albumLink(album.id)),'primary'),
      makeButton(album.locked ? 'Má»Ÿ láº¡i link' : 'KhĂ³a link',async () => {
        await api('albums/' + album.id,'PATCH',{locked:!album.locked});
        await loadAlbums();
      }),
      makeButton('XĂ³a link khĂ¡ch',async () => {
        if (!window.confirm('XĂ³a link khĂ¡ch cá»§a â€œ' + album.name + 'â€? Album vĂ  áº£nh Ä‘Ă£ chá»n váº«n Ä‘Æ°á»£c lÆ°u.')) return;
        await api('albums/' + album.id,'PATCH',{revoke:true});
        await loadAlbums();
      }));
    row.append(albumTitle(album),albumMeta(album),info,group);
    return row;
  });
  el('albumList').replaceChildren(...rows);
  if (!rows.length) el('albumList').textContent = 'ChÆ°a cĂ³ album.';
}
async function renderResults() {
  const id = selectedAlbumId;
  const query = el('resultSearch').value.trim().toLowerCase();
  const selected = albumsCache.find(album => album.id === id);
  el('resultScope').hidden = !id;
  el('resultAlbumLabel').textContent = selected ? 'Káº¿t quáº£ cá»§a â€œ' + selected.name + 'â€' : '';
  const list = albumsCache.filter(album => (!id || id === album.id) && album.selectedCount > 0);
  const rows = [];
  for (const album of list) {
    const row = document.createElement('article');
    row.className = 'record';
    const badge = document.createElement('p');
    badge.className = 'sub';
    badge.textContent = album.selectedCount + ' áº£nh Â· Bá»• sung ' + Math.max(0,album.roundCount - 1) + ' láº§n';
    const details = document.createElement('div');
    row.append(albumTitle(album),albumMeta(album),badge);
    if (id || query) {
      const fileNames = await showRounds(album.id,details);
      if (query && ![album.name,fileNames || ''].some(value => value.toLowerCase().includes(query))) continue;
    } else row.append(makeButton('Xem tá»«ng láº§n gá»­i',() => showRounds(album.id,details),'primary'));
    row.append(details);
    rows.push(row);
  }
  if (id !== selectedAlbumId || query !== el('resultSearch').value.trim().toLowerCase()) return;
  el('resultList').replaceChildren(...rows);
  el('resultsNote').textContent = rows.length ? '' : id ? 'Album nĂ y chÆ°a cĂ³ káº¿t quáº£ phĂ¹ há»£p.' : 'ChÆ°a cĂ³ káº¿t quáº£ phĂ¹ há»£p.';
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
  el('folderName').textContent = folder?.name || 'ChÆ°a táº£i thÆ° má»¥c';
  el('fileCount').textContent = has ? folder.photos.length + ' áº£nh' : 'â€”';
  el('size').textContent = Number.isFinite(folder?.bytes) ? (folder.bytes / 1e6).toLocaleString('vi-VN',{maximumFractionDigits:2}) + ' MB' : 'â€”';
  el('modified').textContent = folder?.modified ? timeLocal.format(new Date(folder.modified)) : 'â€”';
  el('loadedAt').textContent = has ? timeLocal.format(new Date()) : 'â€”';
  el('folderStatus').textContent = has ? 'âœ“ Quyá»n chia sáº» Â· Báº¥t ká»³ ai cĂ³ Ä‘Æ°á»ng liĂªn káº¿t' : 'DĂ¡n Ä‘Æ°á»ng liĂªn káº¿t tá»« Google Drive Ä‘á»ƒ táº£i danh sĂ¡ch áº£nh.';
  el('previewCount').textContent = has ? folder.photos.length + '/' + folder.photos.length + ' áº£nh' : '';
  drawGallery(el('preview'),folder?.photos || []);
  el('previewPanel').hidden = !has;
}
function clientName() {
  const name = el('name').value.trim();
  return el('strip').checked ? name.normalize('NFD').replace(/\p{M}/gu,'').replace(/Ä‘/g,'d').replace(/Ä/g,'D') : name;
}
function updateCaption() {
  el('caption').textContent = clientName().toLocaleUpperCase('vi') || 'â€”';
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
    status('Cáº§n nháº­p cáº¥u hĂ¬nh Firebase Web cá»§a dá»± Ă¡n chonanhtudrive Ä‘á»ƒ báº­t Ä‘Äƒng nháº­p.');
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
    el('mode').textContent = user ? 'â— ÄĂ£ Ä‘Äƒng nháº­p Google' : 'â— ChÆ°a Ä‘Äƒng nháº­p';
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
    catch { el('folder').focus(); throw new Error('DĂ¡n link trá»±c tiáº¿p vĂ o Ă´ Google Drive.'); }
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
    const id = folderId();
    const folder = await driveRequest('drive',{folderId:id});
    setPreview(folder);
    if (!el('name').value.trim()) el('name').value = folder.name.slice(0,100);
    updateCaption();
  });
  el('createForm').onsubmit = event => {
    event.preventDefault();
    run(el('publish'),async () => {
      const id = folderId();
      const {id:created} = await driveRequest('albums',{name:clientName(),limit:Number(el('limit').value),folderId:id});
      el('shareUrl').value = albumLink(created);
      el('openShare').href = el('shareUrl').value;
      el('shareDetails').textContent = clientName() + ' Â· ' + (Number(el('limit').value) ? 'Tá»‘i Ä‘a ' + el('limit').value + ' áº£nh' : 'KhĂ´ng giá»›i háº¡n');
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
if (guestId) guestFlow().catch(error => status(error.message));
else ownerFlow();
