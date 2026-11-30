import {randomBytes} from 'node:crypto';
import {cert, getApps, initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';

class RequestError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const photoExtensions = /\.(?:jpe?g|png|webp|gif|heic|heif|tiff?|avif|bmp|arw|cr2|cr3|nef|dng|raf|orf|rw2)$/i;
const albumToken = /^[a-f0-9]{48}$/;
const driveId = /^[\w-]{10,120}$/;
const roles = new Set(['reader', 'commenter', 'writer', 'owner']);
const canSharePublicly = item => item.permissions?.some(permission => permission.type === 'anyone' && roles.has(permission.role));

function services() {
  let app = getApps().find(item => item.name === '[DEFAULT]');
  if (!app) {
    const credential = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!credential) {
      throw new RequestError(503,'Netlify chưa có biến FIREBASE_SERVICE_ACCOUNT_JSON cho Functions.','firebase-config-missing');
    }
    try {
      app = initializeApp({credential:cert(JSON.parse(credential))});
    } catch {
      throw new RequestError(503,'Giá trị FIREBASE_SERVICE_ACCOUNT_JSON phải là toàn bộ JSON tài khoản dịch vụ Firebase hợp lệ.','firebase-config-invalid');
    }
  }
  return {auth:getAuth(app), db:getFirestore(app)};
}

function appsScriptBackend() {
  const {STUDIO_APPS_SCRIPT_URL:url, STUDIO_APPS_SCRIPT_KEY:key} = process.env;
  if (!url && !key) return null;
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url || '') || !key || key.length < 24) {
    throw new RequestError(503,'Kiểm tra URL /exec và khóa Studio trong cấu hình máy chủ.');
  }
  return {url,key};
}

async function appsScriptRequest(backend, operation, {owner,id,data,email} = {}) {
  let result;
  try {
    const response = await fetch(backend.url,{
      method:'POST',
      body:JSON.stringify({action:'studioOnline',key:backend.key,operation,owner,id,data,email}),
      signal:AbortSignal.timeout(20000)
    });
    if (!response.ok) throw new Error('Apps Script HTTP error');
    result = await response.json();
  } catch {
    throw new RequestError(502,'Studio chưa kết nối được với Apps Script. Vui lòng thử lại.');
  }
  if (result?.ok !== true) {
    const status = [400,401,404,409,413].includes(result?.status) ? result.status : null;
    if (status) throw new RequestError(status,result.error);
    throw new RequestError(502,'Kiểm tra phiên bản Apps Script và khóa kết nối trên máy chủ.');
  }
  return result.value;
}

function appsScriptAuth() {
  const name = 'studio-apps-script-auth';
  const app = getApps().find(item => item.name === name) ||
    initializeApp({projectId:'chonanhtudrive'},name);
  return getAuth(app);
}

async function getOwner(request, auth) {
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new RequestError(401,'Hãy đăng nhập Google.');
  try {
    const identity = await auth.verifyIdToken(token);
    if (identity.firebase.sign_in_provider !== 'google.com') throw new Error('Google required');
    return {
      owner:identity.uid,
      email:identity.email_verified === true ? identity.email : undefined
    };
  } catch {
    throw new RequestError(401,'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.');
  }
}

async function driveJson(path, query, token) {
  const url = new URL('https://www.googleapis.com/drive/v3/' + path);
  url.search = new URLSearchParams(query);
  const response = await fetch(url,{headers:{authorization:'Bearer ' + token},signal:AbortSignal.timeout(10000)});
  if (!response.ok) {
    if (response.status === 401) throw new RequestError(401,'Phiên truy cập Google Drive đã hết hạn. Bấm Tải ảnh để cấp lại quyền.','drive-token-expired');
    if (response.status === 403) throw new RequestError(403,'Google Drive chưa cấp quyền đọc. Kiểm tra Drive API và chấp thuận quyền đọc khi đăng nhập.');
    if (response.status === 404) throw new RequestError(404,'Không tìm thấy thư mục Google Drive.');
    throw new RequestError(502,'Google Drive chưa trả được danh sách ảnh.');
  }
  return response.json();
}

export async function readFolder(id, token, get = driveJson) {
  if (typeof id !== 'string' || !driveId.test(id)) throw new RequestError(400,'Link thư mục Drive không hợp lệ.');
  if (typeof token !== 'string' || !token || token.length > 4096) throw new RequestError(401,'Hãy cấp quyền truy cập Google Drive.','drive-token-expired');
  const folder = await get('files/' + id,{
    fields:'id,name,mimeType,permissions(type,role),modifiedTime',supportsAllDrives:'true'
  },token);
  if (folder.mimeType !== 'application/vnd.google-apps.folder') throw new RequestError(400,'Đường dẫn cần trỏ đến một thư mục Drive.');
  if (!canSharePublicly(folder)) throw new RequestError(403,'Bật quyền xem thư mục qua đường liên kết để khách có thể mở ảnh.');
  const photos = [];
  let bytes = 0;
  let modified = folder.modifiedTime || null;
  let cursor;
  do {
    const page = await get('files',{
      q:"'" + id + "' in parents and trashed = false",
      fields:'nextPageToken,files(id,name,mimeType,resourceKey,size,modifiedTime)',
      pageSize:'1000',orderBy:'name_natural',
      ...(cursor ? {pageToken:cursor} : {})
    },token);
    for (const file of page.files || []) {
      if (file.mimeType?.startsWith('image/') || photoExtensions.test(file.name)) {
        photos.push({id:file.id,name:file.name,key:file.resourceKey || ''});
        bytes += Number(file.size) || 0;
        if (file.modifiedTime && (!modified || Date.parse(file.modifiedTime) > Date.parse(modified))) modified = file.modifiedTime;
      }
    }
    cursor = page.nextPageToken;
  } while (cursor);
  return {id,name:folder.name,photos,bytes,modified};
}

function respond(value, status = 200) {
  return Response.json(value,{status,headers:{'cache-control':'no-store'}});
}

export function validateSelection(album, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > album.photos.length || new Set(ids).size !== ids.length) {
    throw new RequestError(400,'Hãy chọn ít nhất một ảnh hợp lệ.');
  }
  const available = new Set(album.photos.map(photo => photo.id));
  if (ids.some(id => !available.has(id))) throw new RequestError(400,'Có ảnh không thuộc album.');
  const previous = new Set(album.selected || []);
  const added = ids.filter(id => !previous.has(id));
  if (album.limit && previous.size + added.length > album.limit) {
    throw new RequestError(409,'Bạn đã vượt giới hạn chọn của album.');
  }
  return added;
}

export default async function handler(request) {
  try {
    const url = new URL(request.url);
    const parts = url.pathname.replace(/^\/(?:api|\.netlify\/functions\/studio)\/?/,'').split('/').filter(Boolean);
    const [resource,id,action] = parts;
    const backend = appsScriptBackend();
    const {auth,db} = backend ? {auth:appsScriptAuth()} : services();
    const albums = db?.collection('studioAlbums');

    if (resource === 'guest' && albumToken.test(id || '')) {
      const ref = albums?.doc(id);
      if (request.method === 'GET' && (!action || action === 'status')) {
        if (backend) return respond(await appsScriptRequest(backend,action || 'guest',{id}));
        const snapshot = await ref.get();
        if (!snapshot.exists || (snapshot.data().locked || snapshot.data().revoked)) throw new RequestError(404,'Link album hiện không khả dụng.');
        if (action === 'status') return respond({open:true});
        const {name, photos, selected, limit} = snapshot.data();
        return respond({name,photos,selected,limit});
      }
      if (request.method === 'POST' && action === 'selection') {
        const {ids} = await request.json();
        if (backend) return respond(await appsScriptRequest(backend,'selection',{id,data:{ids}}));
        const result = await db.runTransaction(async tx => {
          const snapshot = await tx.get(ref);
          if (!snapshot.exists || (snapshot.data().locked || snapshot.data().revoked)) throw new RequestError(404,'Link album hiện không khả dụng.');
          const album = snapshot.data();
          const added = validateSelection(album,ids);
          if (!added.length) return {added:0,total:album.selected.length};
          const selected = album.selected.concat(added);
          const rounds = album.rounds.concat({ids:added,time:new Date().toISOString()});
          tx.update(ref,{selected,rounds});
          return {added:added.length,total:selected.length,round:rounds.length};
        });
        return respond(result);
      }
    }

    const {owner,email} = await getOwner(request,auth);
    if (resource === 'drive' && request.method === 'POST') {
      const {folderId,driveToken} = await request.json();
      return respond(await readFolder(folderId,driveToken));
    }
    if (resource === 'albums' && !id && request.method === 'GET') {
      if (backend) return respond(await appsScriptRequest(backend,'list',{owner,email}));
      const snapshot = await albums.where('owner','==',owner).select('name','folderId','locked','revoked','limit','selected','rounds','createdAt').get();
      return respond({albums:snapshot.docs.map(doc => {
        const {selected,rounds,...album} = doc.data();
        return {...album,id:doc.id,selectedCount:selected.length,roundCount:rounds.length,supplementCount:selected.length - (rounds[0]?.ids.length || 0)};
      }).sort((a,b) => b.createdAt.localeCompare(a.createdAt))});
    }
    if (resource === 'albums' && !id && request.method === 'POST') {
      const {name,limit,folderId,driveToken} = await request.json();
      if (typeof name !== 'string' || !name.trim() || name.length > 100 || !Number.isInteger(limit) || limit < 0) {
        throw new RequestError(400,'Tên album hoặc giới hạn chọn không hợp lệ.');
      }
      const folder = await readFolder(folderId,driveToken);
      if (!folder.photos.length) throw new RequestError(400,'Thư mục chưa có ảnh.');
      const photoBytes = Buffer.byteLength(JSON.stringify(folder.photos));
      if (photoBytes > 600000 || folder.photos.length > 3500) {
        throw new RequestError(413,'Thư mục này quá lớn cho một album. Hãy chia thư mục thành các album nhỏ hơn.');
      }
      const key = randomBytes(24).toString('hex');
      if (backend) {
        return respond(await appsScriptRequest(backend,'create',{owner,email,id:key,data:{name:name.trim(),folderId,photos:folder.photos,limit}}),201);
      }
      await albums.doc(key).create({
        owner,name:name.trim(),folderId,photos:folder.photos,limit,locked:false,
        selected:[],rounds:[],createdAt:new Date().toISOString()
      });
      return respond({id:key},201);
    }
    if (resource === 'albums' && albumToken.test(id || '')) {
      const ref = albums?.doc(id);
      if (request.method === 'GET') {
        if (backend) return respond(await appsScriptRequest(backend,'detail',{owner,email,id}));
        const snapshot = await ref.get();
        if (!snapshot.exists || snapshot.data().owner !== owner) throw new RequestError(404,'Không tìm thấy album.');
        return respond(snapshot.data());
      }
      if (request.method === 'PATCH') {
        const {locked,name,revoke} = await request.json();
        let operation, changes;
        if (typeof name === 'string' && name.trim() && name.trim().length <= 100) {
          operation = 'rename';
          changes = {name:name.trim()};
        } else if (revoke === true) {
          operation = 'revoke';
          changes = {revoked:true,locked:true};
        } else if (typeof locked === 'boolean') {
          operation = 'lock';
          changes = {locked};
        } else throw new RequestError(400,'Thay đổi album không hợp lệ.');
        if (backend) return respond(await appsScriptRequest(backend,operation,{owner,id,data:changes}));
        await db.runTransaction(async tx => {
          const snapshot = await tx.get(ref);
          if (!snapshot.exists || snapshot.data().owner !== owner) throw new RequestError(404,'Không tìm thấy album.');
          if (operation === 'lock' && snapshot.data().revoked) throw new RequestError(409,'Link khách đã bị xóa.');
          tx.update(ref,changes);
        });
        return respond(changes);
      }
    }
    throw new RequestError(404,'Không tìm thấy chức năng.');
  } catch (error) {
    if (error instanceof RequestError) return respond({error:error.message,code:error.code},error.status);
    if (error instanceof SyntaxError) return respond({error:'Dữ liệu hoặc cấu hình máy chủ không hợp lệ.'},400);
    console.error('Studio request failed',error.code || error.name);
    return respond({error:'Studio chưa xử lý được yêu cầu. Kiểm tra cấu hình Firebase hoặc thử lại.'},500);
  }
}
