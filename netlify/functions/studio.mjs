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
      throw new RequestError(503,'Netlify ch\u01b0a c\u00f3 bi\u1ebfn FIREBASE_SERVICE_ACCOUNT_JSON cho Functions.','firebase-config-missing');
    }
    try {
      app = initializeApp({credential:cert(JSON.parse(credential))});
    } catch {
      throw new RequestError(503,'Gi\u00e1 tr\u1ecb FIREBASE_SERVICE_ACCOUNT_JSON ph\u1ea3i l\u00e0 to\u00e0n b\u1ed9 JSON t\u00e0i kho\u1ea3n d\u1ecbch v\u1ee5 Firebase h\u1ee3p l\u1ec7.','firebase-config-invalid');
    }
  }
  return {auth:getAuth(app), db:getFirestore(app)};
}

function appsScriptBackend() {
  const {STUDIO_APPS_SCRIPT_URL:url, STUDIO_APPS_SCRIPT_KEY:key} = process.env;
  if (!url && !key) return null;
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url || '') || !key || key.length < 24) {
    throw new RequestError(503,'Ki\u1ec3m tra URL /exec v\u00e0 kh\u00f3a Studio trong c\u1ea5u h\u00ecnh m\u00e1y ch\u1ee7.');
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
    throw new RequestError(502,'Studio ch\u01b0a k\u1ebft n\u1ed1i \u0111\u01b0\u1ee3c v\u1edbi Apps Script. Vui l\u00f2ng th\u1eed l\u1ea1i.');
  }
  if (result?.ok !== true) {
    const status = [400,401,404,409,413].includes(result?.status) ? result.status : null;
    if (status) throw new RequestError(status,result.error);
    throw new RequestError(502,'Ki\u1ec3m tra phi\u00ean b\u1ea3n Apps Script v\u00e0 kh\u00f3a k\u1ebft n\u1ed1i tr\u00ean m\u00e1y ch\u1ee7.');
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
  if (!token) throw new RequestError(401,'H\u00e3y \u0111\u0103ng nh\u1eadp Google.');
  try {
    const identity = await auth.verifyIdToken(token);
    if (identity.firebase.sign_in_provider !== 'google.com') throw new Error('Google required');
    return {
      owner:identity.uid,
      email:identity.email_verified === true ? identity.email : undefined
    };
  } catch {
    throw new RequestError(401,'Phi\u00ean \u0111\u0103ng nh\u1eadp \u0111\u00e3 h\u1ebft h\u1ea1n. H\u00e3y \u0111\u0103ng nh\u1eadp l\u1ea1i.');
  }
}

async function driveJson(path, query, token, resourceHeader) {
  const url = new URL('https://www.googleapis.com/drive/v3/' + path);
  url.search = new URLSearchParams(query);
  const headers = {authorization:'Bearer ' + token};
  if (resourceHeader) headers['X-Goog-Drive-Resource-Keys'] = resourceHeader;
  const response = await fetch(url,{headers,signal:AbortSignal.timeout(10000)});
  if (!response.ok) {
    if (response.status === 401) throw new RequestError(401,'Phi\u00ean truy c\u1eadp Google Drive \u0111\u00e3 h\u1ebft h\u1ea1n. B\u1ea5m T\u1ea3i \u1ea3nh \u0111\u1ec3 c\u1ea5p l\u1ea1i quy\u1ec1n.','drive-token-expired');
    if (response.status === 403) throw new RequestError(403,'Google Drive ch\u01b0a c\u1ea5p quy\u1ec1n \u0111\u1ecdc. Ki\u1ec3m tra Drive API v\u00e0 ch\u1ea5p thu\u1eadn quy\u1ec1n \u0111\u1ecdc khi \u0111\u0103ng nh\u1eadp.');
    if (response.status === 404) throw new RequestError(404,'Kh\u00f4ng t\u00ecm th\u1ea5y th\u01b0 m\u1ee5c Google Drive.');
    throw new RequestError(502,'Google Drive ch\u01b0a tr\u1ea3 \u0111\u01b0\u1ee3c danh s\u00e1ch \u1ea3nh.');
  }
  return response.json();
}

async function publicDriveFolder(id, resourceHeader) {
  const key = process.env.STUDIO_DRIVE_API_KEY?.trim();
  if (!key) return false;
  const url = new URL('https://www.googleapis.com/drive/v3/files/' + id);
  url.search = new URLSearchParams({fields:'id,mimeType,trashed',supportsAllDrives:'true'});
  const headers = {'X-Goog-Api-Key':key};
  if (resourceHeader) headers['X-Goog-Drive-Resource-Keys'] = resourceHeader;
  const response = await fetch(url,{headers,signal:AbortSignal.timeout(5000)});
  if (response.status === 404) return false;
  if (!response.ok) throw new RequestError(502,'Google Drive ch\u01b0a x\u00e1c minh \u0111\u01b0\u1ee3c quy\u1ec1n xem c\u00f4ng khai. Ki\u1ec3m tra c\u1ea5u h\u00ecnh Drive API c\u1ee7a Studio.');
  const item = await response.json();
  return item.id === id && item.mimeType === 'application/vnd.google-apps.folder' && !item.trashed;
}

export async function readFolder(id, token, get = driveJson, resourceKey = '', probe = publicDriveFolder) {
  if (typeof id !== 'string' || !driveId.test(id)) throw new RequestError(400,'Link th\u01b0 m\u1ee5c Drive kh\u00f4ng h\u1ee3p l\u1ec7.');
  if (typeof token !== 'string' || !token || token.length > 4096) throw new RequestError(401,'H\u00e3y c\u1ea5p quy\u1ec1n truy c\u1eadp Google Drive.','drive-token-expired');
  if (typeof resourceKey !== 'string' || (resourceKey && !/^[\w-]{1,200}$/.test(resourceKey))) {
    throw new RequestError(400,'M\u00e3 truy c\u1eadp th\u01b0 m\u1ee5c Drive kh\u00f4ng h\u1ee3p l\u1ec7.');
  }
  const resourceHeader = resourceKey ? id + '/' + resourceKey : '';
  const folder = await get('files/' + id,{
    fields:'id,name,mimeType,permissions(type,role),modifiedTime',supportsAllDrives:'true'
  },token,resourceHeader);
  if (folder.mimeType !== 'application/vnd.google-apps.folder') throw new RequestError(400,'\u0110\u01b0\u1eddng d\u1eabn c\u1ea7n tr\u1ecf \u0111\u1ebfn m\u1ed9t th\u01b0 m\u1ee5c Drive.');
  if (!canSharePublicly(folder)) {
    let shared = false;
    if (!folder.permissions?.length) {
      let permissionPage;
      try {
        do {
          const page = await get('files/' + id + '/permissions',{
            fields:'nextPageToken,permissions(type,role)',supportsAllDrives:'true',
            ...(permissionPage ? {pageToken:permissionPage} : {})
          },token,resourceHeader);
          shared = Boolean(canSharePublicly(page));
          permissionPage = page.nextPageToken;
        } while (!shared && permissionPage);
      } catch (error) {
        if (error.status !== 403 && error.status !== 404) throw error;
      }
      if (!shared) shared = await probe(id,resourceHeader);
    }
    if (!shared) throw new RequestError(403,'Studio ch\u01b0a x\u00e1c minh \u0111\u01b0\u1ee3c quy\u1ec1n xem qua \u0111\u01b0\u1eddng li\u00ean k\u1ebft. B\u1eadt B\u1ea5t k\u1ef3 ai c\u00f3 \u0111\u01b0\u1eddng li\u00ean k\u1ebft \u2192 Ng\u01b0\u1eddi xem, ho\u1eb7c th\u1eed b\u1eb1ng t\u00e0i kho\u1ea3n ch\u1ee7 th\u01b0 m\u1ee5c.');
  }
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
    },token,resourceHeader);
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

const normalizeAlbumName = name => name.trim().normalize('NFC').replace(/\s+/g,' ').toLowerCase();

async function requireUniqueAlbumName(tx,albums,owner,folderId,name,exceptId) {
  const query = albums.where('owner','==',owner).select('name','folderId');
  const snapshot = await tx.get(query);
  const normalized = normalizeAlbumName(name);
  if (snapshot.docs.some(doc => doc.id !== exceptId && doc.data().folderId === folderId &&
      normalizeAlbumName(doc.data().name) === normalized)) {
    throw new RequestError(409,'T\u00ean n\u00e0y \u0111\u00e3 \u0111\u01b0\u1ee3c d\u00f9ng cho c\u00f9ng th\u01b0 m\u1ee5c Drive. H\u00e3y \u0111\u1eb7t t\u00ean kh\u00e1c.');
  }
}

function respond(value, status = 200) {
  return Response.json(value,{status,headers:{'cache-control':'no-store'}});
}

export function validateSelection(album, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > album.photos.length || new Set(ids).size !== ids.length) {
    throw new RequestError(400,'H\u00e3y ch\u1ecdn \u00edt nh\u1ea5t m\u1ed9t \u1ea3nh h\u1ee3p l\u1ec7.');
  }
  const available = new Set(album.photos.map(photo => photo.id));
  if (ids.some(id => !available.has(id))) throw new RequestError(400,'C\u00f3 \u1ea3nh kh\u00f4ng thu\u1ed9c album.');
  const previous = new Set(album.selected || []);
  const added = ids.filter(id => !previous.has(id));
  if (album.limit && previous.size + added.length > album.limit) {
    throw new RequestError(409,'B\u1ea1n \u0111\u00e3 v\u01b0\u1ee3t gi\u1edbi h\u1ea1n ch\u1ecdn c\u1ee7a album.');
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
        if (!snapshot.exists || (snapshot.data().locked || snapshot.data().revoked)) throw new RequestError(404,'Link album hi\u1ec7n kh\u00f4ng kh\u1ea3 d\u1ee5ng.');
        if (action === 'status') return respond({open:true});
        const {name, photos, selected, limit} = snapshot.data();
        return respond({name,photos,selected,limit});
      }
      if (request.method === 'POST' && action === 'selection') {
        const {ids} = await request.json();
        if (backend) return respond(await appsScriptRequest(backend,'selection',{id,data:{ids}}));
        const result = await db.runTransaction(async tx => {
          const snapshot = await tx.get(ref);
          if (!snapshot.exists || (snapshot.data().locked || snapshot.data().revoked)) throw new RequestError(404,'Link album hi\u1ec7n kh\u00f4ng kh\u1ea3 d\u1ee5ng.');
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
    if (resource === 'notification-email' && !id && request.method === 'POST') {
      if (!backend) throw new RequestError(503,'Email th\u00f4ng b\u00e1o c\u1ea7n k\u1ebft n\u1ed1i Apps Script.');
      return respond(await appsScriptRequest(backend,'notificationEmail',{owner,email}));
    }
    if (resource === 'drive' && request.method === 'POST') {
      const {folderId,driveToken,resourceKey} = await request.json();
      return respond(await readFolder(folderId,driveToken,driveJson,resourceKey));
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
      const {name,limit,folderId,driveToken,resourceKey} = await request.json();
      if (typeof name !== 'string' || !name.trim() || name.length > 100 || !Number.isInteger(limit) || limit < 0) {
        throw new RequestError(400,'T\u00ean album ho\u1eb7c gi\u1edbi h\u1ea1n ch\u1ecdn kh\u00f4ng h\u1ee3p l\u1ec7.');
      }
      const folder = await readFolder(folderId,driveToken,driveJson,resourceKey);
      if (!folder.photos.length) throw new RequestError(400,'Th\u01b0 m\u1ee5c ch\u01b0a c\u00f3 \u1ea3nh.');
      const photoBytes = Buffer.byteLength(JSON.stringify(folder.photos));
      if (photoBytes > 600000 || folder.photos.length > 3500) {
        throw new RequestError(413,'Th\u01b0 m\u1ee5c n\u00e0y qu\u00e1 l\u1edbn cho m\u1ed9t album. H\u00e3y chia th\u01b0 m\u1ee5c th\u00e0nh c\u00e1c album nh\u1ecf h\u01a1n.');
      }
      const key = randomBytes(24).toString('hex');
      if (backend) {
        const result = await appsScriptRequest(backend,'create',{owner,email,id:key,data:{name:name.trim(),folderId,photos:folder.photos,limit}});
        return respond(result,result.reused ? 200 : 201);
      }
      const result = await db.runTransaction(async tx => {
        await requireUniqueAlbumName(tx,albums,owner,folderId,name);
        tx.create(albums.doc(key),{
          owner,name:name.trim(),folderId,photos:folder.photos,limit,locked:false,
          selected:[],rounds:[],createdAt:new Date().toISOString()
        });
        return {id:key};
      });
      return respond(result,result.reused ? 200 : 201);
    }
    if (resource === 'albums' && albumToken.test(id || '')) {
      const ref = albums?.doc(id);
      if (request.method === 'GET') {
        if (backend) return respond(await appsScriptRequest(backend,'detail',{owner,email,id}));
        const snapshot = await ref.get();
        if (!snapshot.exists || snapshot.data().owner !== owner) throw new RequestError(404,'Kh\u00f4ng t\u00ecm th\u1ea5y album.');
        return respond(snapshot.data());
      }
      if (request.method === 'DELETE') {
        if (backend) return respond(await appsScriptRequest(backend,'delete',{owner,id}));
        await db.runTransaction(async tx => {
          const snapshot = await tx.get(ref);
          if (!snapshot.exists || snapshot.data().owner !== owner) throw new RequestError(404,'Kh\u00f4ng t\u00ecm th\u1ea5y album.');
          tx.delete(ref);
        });
        return respond({deleted:true});
      }
      if (request.method === 'PATCH') {
        const {locked,name} = await request.json();
        let operation, changes;
        if (typeof name === 'string' && name.trim() && name.trim().length <= 100) {
          operation = 'rename';
          changes = {name:name.trim()};
        } else if (typeof locked === 'boolean') {
          operation = 'lock';
          changes = {locked};
        } else throw new RequestError(400,'Thay \u0111\u1ed5i album kh\u00f4ng h\u1ee3p l\u1ec7.');
        if (backend) return respond(await appsScriptRequest(backend,operation,{owner,id,data:changes}));
        await db.runTransaction(async tx => {
          const snapshot = await tx.get(ref);
          if (!snapshot.exists || snapshot.data().owner !== owner) throw new RequestError(404,'Kh\u00f4ng t\u00ecm th\u1ea5y album.');
          if (operation === 'lock' && snapshot.data().revoked) throw new RequestError(409,'Link kh\u00e1ch \u0111\u00e3 b\u1ecb x\u00f3a.');
          const album = snapshot.data();
          if (operation === 'rename' && normalizeAlbumName(album.name) !== normalizeAlbumName(name)) {
            await requireUniqueAlbumName(tx,albums,owner,album.folderId,name,id);
          }
          tx.update(ref,changes);
        });
        return respond(changes);
      }
    }
    throw new RequestError(404,'Kh\u00f4ng t\u00ecm th\u1ea5y ch\u1ee9c n\u0103ng.');
  } catch (error) {
    if (error instanceof RequestError) return respond({error:error.message,code:error.code},error.status);
    if (error instanceof SyntaxError) return respond({error:'D\u1eef li\u1ec7u ho\u1eb7c c\u1ea5u h\u00ecnh m\u00e1y ch\u1ee7 kh\u00f4ng h\u1ee3p l\u1ec7.'},400);
    console.error('Studio request failed',error.code || error.name);
    return respond({error:'Studio ch\u01b0a x\u1eed l\u00fd \u0111\u01b0\u1ee3c y\u00eau c\u1ea7u. Ki\u1ec3m tra c\u1ea5u h\u00ecnh Firebase ho\u1eb7c th\u1eed l\u1ea1i.'},500);
  }
}
