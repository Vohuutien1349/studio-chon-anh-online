import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth,GoogleAuthProvider,onAuthStateChanged,signInWithPopup,signOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {firebaseConfig} from './firebase-config.js';

const el = id => document.getElementById(id);
const viewPhoto = createPhotoViewer(el('viewer'));
const guestId = new URLSearchParams(location.search).get('album');
let auth, owner, driveToken, previewFolder, guestAlbum;
const picked = new Set();

function status(message) {
  el('notice').textContent = message;
  el('notice').hidden = !message;
}
async function run(button, operation) {
  button.disabled = true;
  status('');
  try { await operation(); }
  catch (error) { status(error.message || 'Chưa xử lý được thao tác.'); }
  finally { button.disabled = false; }
}
async function api(path,method = 'GET',data,guest = false) {
  const currentOwner = owner;
  const headers = data ? {'content-type':'application/json'} : {};
  if (!guest) {
    if (!owner) throw new Error('Hãy đăng nhập Google.');
    headers.authorization = 'Bearer ' + await currentOwner.getIdToken();
  }
  const result = await fetch('/api/' + path,{method,headers,body:data ? JSON.stringify(data) : undefined});
  const payload = await result.json();
  if (!guest && currentOwner.uid !== owner?.uid) throw new Error('Tài khoản vừa thay đổi. Hãy thử lại.');
  if (!result.ok) throw Object.assign(new Error(payload.error || 'Máy chủ chưa phản hồi.'),{status:result.status});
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
  if (!id) throw new Error('Nhập URL thư mục Google Drive.');
  return id;
}
async function login(includeDrive = false) {
  const provider = new GoogleAuthProvider();
  if (includeDrive) provider.addScope('https://www.googleapis.com/auth/drive.readonly');
  const result = await signInWithPopup(auth,provider);
  owner = result.user;
  driveToken = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); status('Đã sao chép.'); }
  catch { window.prompt('Sao chép nội dung',text); }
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
      button.textContent = sent ? '✓ Đã gửi' : picked.has(id) ? '♥ Đã chọn' : '♡ Chọn';
      button.setAttribute('aria-pressed',String(sent || picked.has(id)));
    }
    el('selectionCount').textContent = 'Đã gửi ' + selected.size + ' · Đang chọn ' + picked.size;
    el('send').disabled = !picked.size;
  }
  function toggle(photo) {
    if (selected.has(photo.id)) return;
    if (picked.has(photo.id)) picked.delete(photo.id);
    else if (guestAlbum.limit && selected.size + picked.size >= guestAlbum.limit) {
      status('Bạn đã chọn đủ số ảnh cho phép.');
      return;
    } else picked.add(photo.id);
    refresh();
  }
  entries.forEach((photo,index) => {
    const tile = document.createElement('section');
    const image = makeButton('',() => viewPhoto(entries,index,interactive ? toggle : undefined,entry => ({
      picked:picked.has(entry.id),sent:selected.has(entry.id),editable:!selected.has(entry.id)
    })),'photo');
    image.setAttribute('aria-label','Xem lớn ' + photo.name);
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
      download.textContent = 'Tải gốc';
      actions.append(like,download);
      tile.append(actions);
    }
    fragment.append(tile);
  });
  container.replaceChildren(fragment);
  refresh();
}
function drawGuest() {
  const search = el('guestSearch').value.trim().toLowerCase();
  drawGallery(el('guestGrid'),guestAlbum.photos.filter(photo => photo.name.toLowerCase().includes(search)),true);
  el('guestName').textContent = guestAlbum.name;
  el('guestCount').textContent = guestAlbum.photos.length + ' ảnh' + (guestAlbum.limit ? ' · Tối đa ' + guestAlbum.limit + ' ảnh' : '');
  el('send').textContent = guestAlbum.selected.length ? 'Gửi bổ sung' : 'Gửi ảnh đã chọn';
  el('guest').hidden = false;
}
async function guestFlow() {
  el('access').hidden = true;
  el('subtitle').textContent = 'Chọn ảnh và gửi kết quả cho Studio';
  guestAlbum = await api('guest/' + guestId,'GET',undefined,true);
  drawGuest();
  el('guestSearch').oninput = drawGuest;
  const recheck = async () => {
    if (document.hidden || el('guest').hidden) return;
    try { await api('guest/' + guestId + '/status','GET',undefined,true); }
    catch (error) {
      if (error.status !== 404) return;
      if (el('viewer').open) el('viewer').close();
      el('guest').hidden = true;
      el('guestGrid').replaceChildren();
      picked.clear();
      status('Link album hiện không khả dụng.');
    }
  };
  setInterval(recheck,20000);
  document.addEventListener('visibilitychange',recheck);
  el('send').onclick = () => run(el('send'),async () => {
    const result = await api('guest/' + guestId + '/selection','POST',{ids:Array.from(picked)},true);
    if (result.added) {
      guestAlbum = {...guestAlbum,selected:[...new Set([...guestAlbum.selected,...picked])]};
      picked.clear();
      status(result.round === 1 ? 'Đã gửi ' + result.added + ' ảnh.' : 'Đã gửi bổ sung lần ' + (result.round - 1) + ' · ' + result.added + ' ảnh mới.');
    } else status('Các ảnh này đã được gửi.');
    guestAlbum = await api('guest/' + guestId,'GET',undefined,true);
    picked.clear();
    drawGuest();
  }).finally(() => { el('send').disabled = !picked.size; });
}
async function showRounds(id,target) {
  const album = await api('albums/' + id);
  const names = new Map(album.photos.map(photo => [photo.id,photo.name]));
  const rounds = album.rounds.map((round,index) => {
    const item = document.createElement('div');
    item.className = 'record';
    const heading = document.createElement('strong');
    heading.textContent = (index ? 'Bổ sung lần ' + index : 'Gửi lần đầu') + ' · ' +
      new Date(round.time).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'});
    const files = round.ids.map(id => names.get(id));
    const text = document.createElement('p');
    text.className = 'record-codes';
    text.textContent = files.join(', ');
    const codes = Array.from(new Set(files.map(file => {
      const stem = file.replace(/\.[^.]+$/,'');
      return stem.match(/(\d+)$/)?.[1] || stem;
    })));
    const actions = document.createElement('div');
    actions.className = 'result-actions';
    actions.append(makeButton('Copy mã Lightroom',() => copy(codes.join(', ')),'primary'),
      makeButton('Copy tên tệp gốc',() => copy(text.textContent)));
    item.append(heading,text,actions);
    return item;
  });
  target.replaceChildren(...rounds);
  if (!rounds.length) target.textContent = 'Khách chưa gửi ảnh.';
}
async function loadAlbums() {
  const {albums} = await api('albums');
  const rows = albums.map(album => {
    const row = document.createElement('article');
    row.className = 'record';
    const title = document.createElement('h3');
    title.textContent = album.name;
    const info = document.createElement('p');
    info.className = 'sub';
    info.textContent = (album.locked ? 'Đã khóa' : 'Đang mở') + ' · ' + album.selectedCount +
      ' ảnh đã gửi · ' + Math.max(0,album.roundCount - 1) + ' lần bổ sung';
    const group = document.createElement('div');
    group.className = 'result-actions';
    const details = document.createElement('div');
    group.append(
      makeButton('Copy link khách',() => copy(albumLink(album.id)),'primary'),
      makeButton('Xem kết quả',() => showRounds(album.id,details)),
      makeButton(album.locked ? 'Mở lại link' : 'Khóa link',async () => {
        await api('albums/' + album.id,'PATCH',{locked:!album.locked});
        await loadAlbums();
      })
    );
    row.append(title,info,group,details);
    return row;
  });
  el('albumList').replaceChildren(...rows);
  if (!rows.length) el('albumList').textContent = 'Chưa có album.';
}
function tab(name) {
  const create = name === 'create';
  el('create').hidden = !create;
  el('history').hidden = create;
  el('createTab').classList.toggle('active',create);
  el('historyTab').classList.toggle('active',!create);
}
function ownerFlow() {
  if (!firebaseConfig.apiKey || !firebaseConfig.authDomain || !firebaseConfig.appId) {
    el('login').disabled = true;
    status('Cần nhập cấu hình Firebase Web của dự án chonanhtudrive để bật đăng nhập.');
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
    if (changed || !user) {
      previewFolder = null;
      if (!user) driveToken = null;
      el('albumList').replaceChildren();
      el('preview').replaceChildren();
      el('previewPanel').hidden = true;
      el('share').hidden = true;
      el('createForm').reset();
      el('folder').value = '';
      tab('create');
    }
  });
  el('login').onclick = () => run(el('login'),() => login());
  el('logout').onclick = () => run(el('logout'),() => signOut(auth));
  el('createTab').onclick = () => tab('create');
  el('historyTab').onclick = () => run(el('historyTab'),async () => { tab('history'); await loadAlbums(); });
  el('refresh').onclick = () => run(el('refresh'),loadAlbums);
  el('load').onclick = () => run(el('load'),async () => {
    const id = folderId();
    if (!driveToken) await login(true);
    const folder = await api('drive','POST',{folderId:id,driveToken}).catch(error => { driveToken = null; throw error; });
    previewFolder = folder;
    if (!el('name').value.trim()) el('name').value = folder.name;
    el('previewCount').textContent = folder.photos.length + '/' + folder.photos.length + ' ảnh';
    drawGallery(el('preview'),folder.photos);
    el('previewPanel').hidden = false;
  });
  el('createForm').onsubmit = event => {
    event.preventDefault();
    run(el('publish'),async () => {
      const id = folderId();
      if (!driveToken) await login(true);
      const {id:created} = await api('albums','POST',{name:el('name').value.trim(),limit:Number(el('limit').value),folderId:id,driveToken})
        .catch(error => { driveToken = null; throw error; });
      el('shareUrl').value = albumLink(created);
      el('openShare').href = el('shareUrl').value;
      el('share').hidden = false;
    });
  };
  el('copyShare').onclick = () => copy(el('shareUrl').value);
  el('folder').oninput = () => {
    if (previewFolder && previewFolder.id !== el('folder').value) {
      el('previewPanel').hidden = true;
      el('share').hidden = true;
    }
  };
}
if (guestId) guestFlow().catch(error => status(error.message));
else ownerFlow();
