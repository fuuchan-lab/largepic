// Googleドライブ連携（Google の API は模擬）と、保存・書き出しまわりの回帰テスト: node test/e2e-drive.mjs
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'www');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/json' };
const server = createServer(async (q, r) => { try { const p = path.join(root, new URL(q.url, 'http://x').pathname); const f = p.endsWith('/') ? p + 'index.html' : p; r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); r.end(await readFile(f)); } catch { r.writeHead(404); r.end(); } }).listen(0);
const base = `http://localhost:${server.address().port}/`;
let ng = 0;
const check = (ok, name) => { console.log(ok ? 'OK ' : 'NG ', name); if (!ok) ng++; };
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 420, height: 860 } });

// ---- Google の模擬 ----
const files = []; let folder = null, up = null, drops = 1, auths = 0, err500 = 1;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'Location, Range' };
await ctx.route('https://accounts.google.com/gsi/client', (r) => r.fulfill({ contentType: 'text/javascript', body: `window.google={accounts:{oauth2:{initTokenClient:(o)=>({requestAccessToken(){ setTimeout(()=>o.callback({access_token:'T',expires_in:3600,scope:o.scope}),10); }})}}};` }));
await ctx.route('https://www.googleapis.com/**', async (route) => {
  const q = route.request(), u = new URL(q.url()), m = q.method(), h = q.headers();
  const send = (status, json, extra = {}) => route.fulfill({ status, headers: { ...cors, ...extra }, contentType: 'application/json', body: json ? JSON.stringify(json) : '' });
  if (m === 'OPTIONS') return send(204);
  if (h.authorization !== 'Bearer T') return send(401, {});
  auths++;
  if (u.pathname.startsWith('/upload/')) {
    if (m === 'POST') { up = { meta: q.postDataJSON(), size: +h['x-upload-content-length'], type: h['x-upload-content-type'], parts: [], got: 0 }; return send(200, null, { Location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=1' }); }
    const c = h['content-range'];
    if (c.startsWith('bytes */')) return send(308, null, up.got ? { Range: `bytes=0-${up.got - 1}` } : {});
    const [, s, e] = /bytes (\d+)-(\d+)\//.exec(c).map(Number);
    if (s === up.got && s > 0 && drops-- > 0) return route.abort('connectionreset');   // 途中で1回、通信を切る
    if (s !== up.got) return send(400, {});
    if (err500-- > 0) return send(503, {});   // Google 側の一時的な失敗
    up.parts.push(q.postDataBuffer()); up.got = e + 1;
    if (up.got < up.size) return send(308, null, { Range: `bytes=0-${e}` });
    files.push({ id: 'f' + files.length, name: up.meta.name, size: String(up.size), mimeType: up.type, createdTime: new Date().toISOString(), appProperties: up.meta.appProperties, parents: up.meta.parents, data: Buffer.concat(up.parts) });
    return send(200, { id: 'x' });
  }
  if (m === 'POST') { folder = q.postDataJSON(); return send(200, { id: 'FOLDER' }); }
  if (u.searchParams.get('alt') === 'media') { const f = files.find((x) => u.pathname.endsWith(x.id)); return route.fulfill({ status: 200, headers: cors, contentType: f.mimeType, body: f.data }); }
  if ((u.searchParams.get('q') || '').startsWith('name=')) return send(200, { files: folder ? [{ id: 'FOLDER' }] : [] });
  const list = files.map(({ data, ...f }) => f);
  if (u.searchParams.get('pageSize') && !u.searchParams.get('pageToken')) return send(200, { files: [], nextPageToken: 'p2' });   // 一覧が2回に分かれて届く
  return send(200, { files: list });
});

const page = await ctx.newPage();
page.on('pageerror', (e) => check(false, 'ページのエラー: ' + e.message));
page.on('dialog', (d) => d.accept());
await page.goto(base);
await page.waitForFunction(() => window.largepic);
await page.click('#btnViewer');
check(await page.locator('#galleryDrive').isHidden(), 'クライアントIDがないときは、ドライブのボタンを出さない');
await page.click('#galleryClose');

// タイルを直接作る（w×h の模様）。
await page.evaluate(() => {
  window.addTile = async (x, y, w, h, seed, noise = false) => {
    const L = window.largepic, c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.fillStyle = '#cde'; g.fillRect(0, 0, w, h);
    let s = seed; const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 60; i++) { g.fillStyle = `hsl(${r() * 360},60%,50%)`; g.fillRect(r() * w, r() * h, 40, 30); }
    if (noise) { const d = g.getImageData(0, 0, w, h); for (let i = 0; i < d.data.length; i++) if (i % 4 !== 3) d.data[i] = r() * 256; g.putImageData(d, 0, 0); }
    const gray = new Uint8Array(w * h).fill(100);
    const frame = { canvas: c, gray, w, h, rect: { sx: 0, sy: 0 }, masks: [] };
    return L.stitcher.makeTile(frame, L.stitcher.features(frame), null, x, y, true);
  };
});

// ---- 回帰：保存 ----
const db = () => page.evaluate(() => new Promise((res) => { const r = indexedDB.open('largepic'); r.onsuccess = () => { const t = r.result.transaction(['meta', 'blobs']); const m = t.objectStore('meta').get('project'), k = t.objectStore('blobs').getAllKeys(); t.oncomplete = () => { r.result.close(); res({ n: m.result?.tiles.length || 0, ids: m.result?.tiles.map((x) => x.id) || [], keys: k.result }); }; }; }));
await page.evaluate(async () => { for (let i = 0; i < 6; i++) { await window.addTile(i * 200, 0, 220, 200, i + 1); await new Promise((r) => setTimeout(r, 300)); } });
check((await db()).n >= 2, `変更が続いている間も保存される (${(await db()).n}枚)`);
await page.evaluate(async () => { const L = window.largepic; const p = L.store.flush(); L.mosaic.clear(); const q = L.store.clear(); await Promise.all([p, q]); await window.addTile(0, 0, 220, 200, 50); await window.addTile(200, 0, 220, 200, 51); await L.store.flush(); });
const d1 = await db();
check(d1.n === 2 && d1.ids.every((i) => d1.keys.includes(i)) && d1.keys.filter((k) => typeof k === 'number').length === 2, `保存中に全消去しても、古い画像が残らず新しい画像が保存される (${JSON.stringify(d1)})`);

// ---- 回帰：読めないタイルの書き出し・選択範囲 ----
const px = await page.evaluate(async () => {
  const L = window.largepic, t = L.mosaic.tiles[1];
  const c = document.createElement('canvas'); c.width = t.w; c.height = t.h; c.getContext('2d').fillRect(0, 0, t.w, t.h);
  const keep = t.src; t.src = await new Promise((r) => c.toBlob(r));   // 真っ黒に化けた画像
  const o = await L.mosaic.exportCanvas({}); const d = o.getContext('2d').getImageData(210, 0, 200, 200).data;
  let lit = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) lit++;
  t.src = keep; t.fullBad = false;
  Object.assign(t, { ix: 100, iy: 0, iw: 120, ih: 200 });
  const hit = [L.mosaic.hitTest(250, 50)?.id ?? null, L.mosaic.hitTest(350, 50)?.id];
  for (const k of ['ix', 'iy', 'iw', 'ih']) delete t[k];
  return { lit, hit, id: t.id };
});
check(px.lit > 30000, `読めない画像は、黒く抜けずサムネイルで書き出される (${px.lit}/40000)`);
check(px.hit[0] === null && px.hit[1] === px.id, 'タップは、絵がある所だけに反応する');

// ---- 回帰：最適化の取り消しは、並びが変わったら無効 ----
const opt = await page.evaluate(() => {
  const L = window.largepic, [a, b] = L.mosaic.tiles; const x0 = b.x;
  b.links = [{ id: a.id, dx: 200, dy: 0, w: 1 }, { id: a.id, dx: 200, dy: 0, w: 1 }]; b.x = 210;
  const btn = document.querySelector('#btnOptimize'); btn.click();
  const applied = [b.x - a.x, btn.textContent]; btn.click(); const undone = [b.x, btn.textContent];
  btn.click(); L.mosaic.bringToFront(a); const after = btn.textContent; b.x = x0; b.links = null;
  return { applied, undone, after };
});
check(opt.applied[0] === 200 && opt.applied[1].includes('取り消す') && opt.undone[0] === 210 && opt.after === '全体を最適化', `最適化と取り消し ${JSON.stringify(opt)}`);

// ---- ドライブ ----
await page.evaluate(async () => { window.LARGEPIC_DRIVE_CLIENT_ID = 'test'; window.largepic.mosaic.clear(); await window.addTile(0, 0, 2000, 1800, 9, true); });
await page.click('#btnExport');
await page.click('#expGo');
await page.waitForSelector('#expDrive:not([hidden])', { timeout: 30000 });
await page.click('#expDrive');
await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('フォルダに保存しました') || document.querySelector('#toast').textContent.includes('エラー'), null, { timeout: 30000 });
const same = await page.evaluate(async () => { const a = await fetch(document.querySelector('#expDownload').href).then((r) => r.arrayBuffer()); const h = await crypto.subtle.digest('SHA-256', a); return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join(''); });
const { createHash } = await import('node:crypto');
check(files.length === 1 && up.parts.length >= 2 && createHash('sha256').update(files[0].data).digest('hex') === same, `分割して送り、途中で切れても続きから送って同じ中身になる (${up?.parts.length}回, ${(up.size / 1e6).toFixed(1)}MB)`);
check(folder?.name === 'LargePic' && files[0].parents[0] === 'FOLDER', '「LargePic」フォルダに入る');
await page.evaluate(() => { document.querySelector('#toast').textContent = ''; });
await page.click('#expDrive');
await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('保存しました'), null, { timeout: 30000 });
check(files.length === 1, '同じ画像をもう一度送っても、ドライブに2つ作らない');
await page.click('#dlgExport [data-close]');
await page.evaluate(async () => { const { library } = await import('./js/library.js'); for (const i of await library.list()) await library.remove(i.id); });
await page.click('#btnViewer');
await page.click('#galleryDrive');
await page.waitForSelector('[data-act=get]');
check((await page.textContent('#galleryTitle')) === 'Googleドライブの画像' && (await page.textContent('.ginfo')).includes('2,000×1,800px'), 'ドライブの一覧が出る');
await page.click('[data-act=get]');
await page.waitForSelector('[data-act=drive]');
await page.click('.gthumb');
await page.waitForFunction(() => window.largepic.viewer.w === 2000, null, { timeout: 15000 });
check(true, 'ドライブから端末に取り込んで、ビューアで見られる');
await b.close(); server.close();
console.log(ng ? `NG ${ng}件` : 'all passed'); process.exit(ng ? 1 : 0);
