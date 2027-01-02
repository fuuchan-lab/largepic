// オフラインでも開けるようにアプリ本体をキャッシュ（ネット優先）
// ファイルを追加・削除したら FILES も直すこと（test/sw.test.mjs が漏れを調べる）
const CACHE = 'largepic-v6';
const FILES = ['./', 'index.html', 'privacy.html', 'css/style.css', 'manifest.webmanifest', 'appver.js',
  'icons/icon-192.png', 'icons/icon-32.png', 'icons/icon-180.png',
  ...['analyze', 'app', 'awake', 'config', 'cropdialog', 'drive', 'idb', 'imageutil', 'jobs', 'library', 'mask', 'mosaic', 'native', 'optimize',
    'perf', 'register', 'stitcher', 'store', 'tiles', 'trim', 'view', 'viewer-sources', 'viewer'].map((n) => `js/${n}.js`)];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // no-cache：ブラウザが覚えている古いファイルを、必ずサーバーに確かめてから使う。
  // これがないと、更新の直後に新しいファイルと古いファイルが混ざり、起動や取り込みがエラーになる
  e.respondWith(fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }).then((r) => {
    if (r.ok) {
      const copy = r.clone();
      e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request.url, copy)));
    }
    return r;
  }).catch(async () => (await caches.match(e.request.url, { ignoreSearch: true })) || Response.error()));
});
