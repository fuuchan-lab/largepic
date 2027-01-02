// メモリの解放・自動保存の失敗・裏に回ったときの試験: node test/e2e-memory.mjs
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
const ctx = await b.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14) Mobile' });
await ctx.addInitScript(() => {
  let vis = 'visible';
  Object.defineProperty(document, 'visibilityState', { get: () => vis });
  Object.defineProperty(document, 'hidden', { get: () => vis === 'hidden' });
  window.setVis = (v) => { vis = v; document.dispatchEvent(new Event('visibilitychange')); };
  window.wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.addTile = async (x, y, w, h, seed) => {
    const L = window.largepic, c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.fillStyle = '#cde'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) { g.fillStyle = `hsl(${(seed * 97 + i * 37) % 360},60%,50%)`; g.fillRect((i * 131 * seed) % w, (i * 71 * seed) % h, 90, 60); }
    const frame = { canvas: c, gray: new Uint8Array(w * h).fill(100), w, h, rect: { sx: 0, sy: 0 }, masks: [] };
    return L.stitcher.makeTile(frame, L.stitcher.features(frame), null, x, y, true);
  };
});
const page = await ctx.newPage();
page.on('pageerror', (e) => check(false, 'ページのエラー: ' + e.message));
page.on('dialog', (d) => d.accept());
const ready = async () => { await page.goto(base); await page.waitForFunction(() => window.largepic); };
await ready();

// ---- 1画面に多くのタイルが見えるとき、読み込みが終わって落ち着くか ----
const idle = await page.evaluate(async () => {
  const { mosaic, view } = window.largepic;
  for (let i = 0; i < 24; i++) await window.addTile((i % 2) * 1100, Math.floor(i / 2) * 380, 1170, 400, i + 1);
  let n = 0;
  const load = mosaic.loadFull; mosaic.loadFull = (t) => { n++; return load.call(mosaic, t); };
  view.scale = 390 / 2270; view.ox = 0; view.oy = 0;   // 24枚がほぼ全部見え、サムネイルより細かい絵が要る大きさ
  for (const t of mosaic.tiles) t.thumbScale = 0.3;
  view.draw(); await window.wait(3000);
  const first = n; n = 0; await window.wait(2000);
  const keep = [...mosaic.cache.values()].reduce((s, x) => s + x.width * x.height, 0);
  return { first, after: n, mp: +(keep / 1e6).toFixed(1) };
});
check(idle.after === 0, `見ているだけのとき、画像の読み直しが続かない（最初 ${idle.first}枚、その後の2秒で ${idle.after}枚、保持 ${idle.mp}M画素）`);

// ---- 裏に回ったら手放し、戻ったら元どおり ----
const rel = await page.evaluate(async () => {
  const { mosaic } = window.largepic, a = mosaic.cache.size;
  window.setVis('hidden'); await window.wait(300); const h = mosaic.cache.size;
  window.setVis('visible'); await window.wait(2000);
  return [a, h, mosaic.cache.size];
});
check(rel[0] > 0 && rel[1] === 0 && rel[2] === rel[0], `裏に回ると大きな画像を手放し、戻ると読み直す (${rel.join(' → ')})`);

// ---- 「続きから」の画面のまま裏に回っても、前回の作業が消えない ----
await page.evaluate(() => window.largepic.store.flush());
await ready();
await page.waitForSelector('#dlgRestore[open]');
await page.evaluate(async () => { window.setVis('hidden'); await window.wait(500); window.setVis('visible'); });
await page.click('#restoreGo');
await page.waitForFunction(() => !document.querySelector('#dlgProgress').open && !document.querySelector('#dlgRestore').open);
await page.waitForTimeout(500);
check(await page.evaluate(() => window.largepic.mosaic.tiles.length) === 24, '「続きから始めますか」の画面で裏に回っても、前回の作業が残る');

// ---- 端末の保存領域 ----
const db = await page.evaluate(async () => {
  const { store } = window.largepic, toast = document.querySelector('#toast'), P = IDBDatabase.prototype, real = P.transaction;
  const count = () => new Promise((res) => { const r = indexedDB.open('largepic'); r.onsuccess = () => { const q = real.call(r.result, 'meta').objectStore('meta').get('project'); q.onsuccess = () => { r.result.close(); res(q.result.tiles.length); }; }; });
  let once = true;
  P.transaction = function (...a) { if (once) { once = false; throw new DOMException('closing', 'InvalidStateError'); } return real.apply(this, a); };
  await window.addTile(2400, 0, 300, 300, 90); await store.flush().catch(() => {});
  const lost = await count();
  P.transaction = function () { throw new DOMException('full', 'QuotaExceededError'); };
  toast.textContent = '';
  await window.addTile(2800, 0, 300, 300, 91); await store.flush().catch(() => {});
  const msg = toast.textContent;
  P.transaction = real;
  await store.flush();
  return { lost, msg, retry: await count() };
});
check(db.lost === 25, `端末に接続を切られても、つなぎ直して保存する (${db.lost}枚)`);
check(db.msg.includes('自動保存できません') && db.retry === 26, `保存できないときは知らせ、次の機会に保存し直す (${db.retry}枚)`);

// ---- ビューア ----
const v = await page.evaluate(async () => {
  const { viewer } = window.largepic;
  const make = (w) => { const c = document.createElement('canvas'); c.width = w; c.height = 900; c.getContext('2d').fillRect(0, 0, 9, 9); return new Promise((r) => c.toBlob(r)); };
  const [a, c] = [await make(1200), await make(700)];
  document.querySelector('#viewer').hidden = false;
  const p = viewer.load(a); viewer.dispose(); await p;
  const closed = viewer.source === null;
  const p1 = viewer.load(a), p2 = viewer.load(c); await Promise.all([p1, p2]);
  const w = viewer.w; viewer.dispose(); document.querySelector('#viewer').hidden = true;
  return { closed, w, px: viewer.canvas.width * viewer.canvas.height };
});
check(v.closed, '読み込み中に閉じたら、あとから画像が残らない');
check(v.w === 700, `続けて開いたら、あとに開いた画像になる (${v.w})`);
check(v.px === 0, '閉じたら、画面1枚分のキャンバスも手放す');

// ---- 大きな画面で分割保存を見る ----
const big = await (await b.newContext({ viewport: { width: 3840, height: 2160 } })).newPage();
await big.goto(base);
await big.waitForFunction(() => window.largepic);
const tiled = await big.evaluate(async () => {
  const { ZipWriter } = await import('./js/tiles.js');
  const zip = new ZipWriter(), W = 10240, H = 7168;
  const c = document.createElement('canvas'); c.width = c.height = 1024; c.getContext('2d').fillRect(0, 0, 500, 500);
  const png = await new Promise((r) => c.toBlob(r));
  for (let z = 0; z <= 4; z++) for (let y = 0; y < Math.ceil(H / 1024 / 2 ** z); y++) for (let x = 0; x < Math.ceil(W / 1024 / 2 ** z); x++) await zip.add(`L${z}/${x}_${y}.png`, png);
  await zip.add('manifest.json', new Blob([JSON.stringify({ format: 'largepic-tiles', version: 1, width: W, height: H, tileSize: 1024, levels: 4, tileExt: {} })]));
  const { viewer } = window.largepic; document.querySelector('#viewer').hidden = false;
  await viewer.load(zip.finish());
  let n = 0; const z = viewer.source.zip, real = z.blob.bind(z); z.blob = (...a) => { n++; return real(...a); };
  viewer.setView(0.51, -450, -490);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(5000); const first = n; n = 0; await wait(2000);
  return { first, after: n };
});
check(tiled.after === 0, `4K の画面で分割保存を見ているだけのとき、読み直しが続かない（最初 ${tiled.first}、その後の2秒で ${tiled.after}）`);

await b.close(); server.close();
console.log(ng ? `NG ${ng}件` : 'all passed'); process.exit(ng ? 1 : 0);
