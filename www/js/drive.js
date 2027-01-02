// Googleドライブ連携：保存した画像を、利用者自身のドライブへ直接アップロード／ダウンロードする。
// 画像はこのアプリのサーバーを通らない。権限は drive.file（このアプリが作ったファイルだけが見える）。
import { DRIVE_CLIENT_ID } from './config.js';
import { isNative } from './native.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'LargePic', FOLDER_TYPE = 'application/vnd.google-apps.folder';
const CHUNK = 8 * 1024 * 1024;   // 分けて送る大きさ（256KB の倍数であること）

// テストでは window.LARGEPIC_DRIVE_CLIENT_ID で差し替える
const clientId = () => window.LARGEPIC_DRIVE_CLIENT_ID || DRIVE_CLIENT_ID;
// アプリ内ブラウザ（ネイティブ版）では Google がログインを許可しないので使わない（共有ボタンからドライブに保存できる）
export const driveEnabled = () => !!clientId() && !isNative;

let gis = null, token = null, tokenUntil = 0;

// ログイン用の部品を先に読んでおく。押してから読むと、ログイン画面がポップアップとしてブロックされることがある
export function prepareDrive() {
  if (!driveEnabled()) return Promise.resolve();
  gis ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = () => res();
    s.onerror = () => { gis = null; s.remove(); rej(new Error('Googleに接続できません。通信環境を確認してください')); };
    document.head.appendChild(s);
  });
  return gis;
}

async function login() {
  if (token && Date.now() < tokenUntil) return token;
  await prepareDrive();
  return new Promise((res, rej) => {
    window.google.accounts.oauth2.initTokenClient({
      client_id: clientId(), scope: SCOPE,
      callback: (r) => {
        if (r.error || !r.access_token) return rej(new Error('Googleドライブの使用が許可されませんでした'));
        token = r.access_token;
        tokenUntil = Date.now() + (Number(r.expires_in || 3600) - 60) * 1000;
        res(token);
      },
      error_callback: (e) => rej(new Error(e?.type === 'popup_failed_to_open'
        ? 'ログイン画面を開けませんでした。ポップアップを許可して、もう一度押してください' : 'Googleへのログインを中止しました')),
    }).requestAccessToken({ prompt: '' });
  });
}

async function call(url, init = {}) {
  return checked(await fetch(url, { ...init, headers: { ...init.headers, Authorization: 'Bearer ' + await login() } }));
}

// 始めたあとの送信。送り先の URL 自体が鍵になるので、途中でログインの期限が切れても、ログイン画面を出さずに続きを送る
async function put(url, init) {
  const auth = token && Date.now() < tokenUntil ? { Authorization: 'Bearer ' + token } : {};
  const r = await fetch(url, { ...init, method: 'PUT', headers: { ...init.headers, ...auth } });
  if (r.status >= 500) throw new TypeError('server');   // Google 側の一時的な失敗。通信の失敗と同じく、届いた所から続ける
  return checked(r);
}

async function checked(r) {
  if (r.ok || r.status === 308) return r;
  if (r.status === 401) token = null;   // 期限切れ：次に押したときにログインし直す
  const reason = await r.json().then((j) => j.error?.errors?.[0]?.reason, () => '');
  throw new Error(reason === 'storageQuotaExceeded' ? 'Googleドライブの空き容量が足りません'
    : r.status === 401 ? 'ログインの期限が切れました。もう一度押してください' : `Googleドライブのエラー（${r.status}）`);
}

// 同時に2つ送っても、フォルダを2つ作らないように1回にまとめる
let finding = null;
function folderId() {
  finding ||= findFolder().finally(() => { finding = null; });
  return finding;
}
async function findFolder() {
  const q = `name='${FOLDER}' and mimeType='${FOLDER_TYPE}' and trashed=false`;
  const { files } = await (await call(`${API}?${new URLSearchParams({ q, orderBy: 'createdTime', fields: 'files(id)' })}`)).json();
  if (files.length) return files[0].id;
  const r = await call(`${API}?fields=id`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: FOLDER, mimeType: FOLDER_TYPE }),
  });
  return (await r.json()).id;
}

// 大きなファイルも送れるよう、分割して送る（再開可能アップロード）。通信が切れたら、届いた所から続ける
export async function uploadToDrive(blob, { name, width, height, kind }, onProgress) {
  const type = blob.type || 'application/octet-stream';
  const parent = await folderId();
  // 同じ画像をもう一度送っても、ドライブに2つ作らない
  const esc = name.replace(/[\\']/g, '\\$&');
  const same = await (await call(`${API}?${new URLSearchParams({ q: `'${parent}' in parents and name='${esc}' and trashed=false`, fields: 'files(name,size)' })}`)).json();
  if (same.files.some((f) => f.name === name && Number(f.size) === blob.size)) { onProgress?.(1); return; }
  const start = await call(`${UPLOAD}?uploadType=resumable&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(blob.size) },
    body: JSON.stringify({ name, parents: [parent], appProperties: { width: String(width), height: String(height), kind } }),
  });
  const url = start.headers.get('Location');
  if (!url) throw new Error('Googleドライブへの送信を始められませんでした');
  let at = 0, fails = 0, resync = false;
  while (true) {
    let r;
    try {
      const end = Math.min(blob.size, at + CHUNK);
      r = resync
        ? await put(url, { headers: { 'Content-Range': `bytes */${blob.size}` } })
        : await put(url, { headers: { 'Content-Range': `bytes ${at}-${end - 1}/${blob.size}` }, body: blob.slice(at, end) });
      if (r.status !== 308) { onProgress?.(1); return; }
      const range = /-(\d+)$/.exec(r.headers.get('Range') || '');
      at = range ? Number(range[1]) + 1 : resync ? 0 : end;
      resync = false; fails = 0;
      onProgress?.(at / blob.size);
    } catch (e) {
      if (!(e instanceof TypeError) || ++fails > 4) throw e instanceof TypeError ? new Error('通信が切れて送れませんでした') : e;   // TypeError = 通信の失敗
      await new Promise((ok) => setTimeout(ok, 1000 * 2 ** (fails - 1)));
      resync = true;
    }
  }
}

// このアプリが保存したファイルの一覧（新しい順）
export async function listDrive() {
  const q = `mimeType!='${FOLDER_TYPE}' and trashed=false`;
  const files = [];
  let pageToken = '';
  do {   // 1回に100件まで。それより前に保存した分も出す
    const p = new URLSearchParams({ q, orderBy: 'createdTime desc', pageSize: '100', fields: 'nextPageToken,files(id,name,size,mimeType,createdTime,appProperties)' });
    if (pageToken) p.set('pageToken', pageToken);
    const r = await (await call(`${API}?${p}`)).json();
    files.push(...r.files);
    pageToken = r.nextPageToken;
  } while (pageToken);
  return files.map((f) => ({
    id: f.id, name: f.name, size: Number(f.size || 0), type: f.mimeType, createdAt: Date.parse(f.createdTime),
    width: Number(f.appProperties?.width || 0), height: Number(f.appProperties?.height || 0), kind: f.appProperties?.kind || 'image',
  }));
}

export async function downloadFromDrive(file) {
  const r = await call(`${API}/${encodeURIComponent(file.id)}?alt=media`);
  return new Blob([await r.blob()], { type: file.type });
}
