// Service Worker：更新直後に古いファイルが混ざらないこと、オフラインで起動できること: node test/e2e-offline.mjs
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'www');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/json' };
let ver = 'v1', ng = 0;
const check = (ok, n) => { console.log(ok ? 'OK ' : 'NG ', n); if (!ok) ng++; };
// GitHub Pages と同じく、ブラウザに10分覚えさせる設定で配る
const server = createServer(async (q, r) => {
  try {
    const u = new URL(q.url, 'http://x').pathname, f = path.join(root, u.endsWith('/') ? u + 'index.html' : u);
    let body = await readFile(f); if (u.endsWith('perf.js')) body += `\nwindow.__ver = '${ver}';`;
    r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'max-age=600' }); r.end(body);
  } catch { r.writeHead(404); r.end(); }
}).listen(0);
const b = await chromium.launch(); const ctx = await b.newContext(); let page = await ctx.newPage();
const url = `http://localhost:${server.address().port}/`;
// 開き直す（同じページの再読み込みだと、Service Worker を通らないメモリ上の控えが使われることがある）
const reopen = async (u) => { const old = page; page = await ctx.newPage(); await old.close(); await page.goto(u); await page.waitForFunction(() => window.largepic, null, { timeout: 10000 }).catch(() => {}); };
await page.goto(url);
await page.evaluate(async () => { await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready; });
await page.waitForFunction(() => navigator.serviceWorker.controller);
await reopen(url);
ver = 'v2';
await reopen(url);
const got = await page.evaluate(() => window.__ver);
check(got === 'v2', '更新したファイルが、すぐに使われる');
server.closeAllConnections(); await new Promise((r) => server.close(r));
await reopen(url + '?x=1').catch(() => {});
check(await page.evaluate(() => !!window.largepic && window.__ver === 'v2'), 'サーバーにつながらなくても起動できる');
await b.close(); process.exit(ng ? 1 : 0);
