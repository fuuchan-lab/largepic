// 作業中のプロジェクトを端末内 (IndexedDB) に自動保存する
// 撮影のために他のアプリへ切り替えている間にページが閉じられても、続きから再開できる
import { decodeCrop, decodeBitmap, grayPadded, makeThumb, isBlank, newCanvas, canvasToBlob } from './imageutil.js';
import { makeFeatures, scalesFor, setValid } from './register.js';
import { flattenGray } from './mask.js';

const DB = 'largepic';
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore('meta');
      db.createObjectStore('blobs');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

function tx(db, stores, mode, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(stores, mode);
    const out = fn(t);
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export class ProjectStore {
  constructor(mosaic) {
    this.mosaic = mosaic;
    this.saved = new Set(); // 保存済み blob の id
    this.timer = 0;
    this.enabled = typeof indexedDB !== 'undefined';
    this.saving = Promise.resolve();
  }

  // 変更のたびに呼ぶ（まとめて保存）。取り込み中のように変更が続いても、必ず一定時間ごとに保存する
  schedule() {
    if (!this.enabled || this.timer) return;
    this.timer = setTimeout(() => { this.flush().catch((e) => console.warn('save failed', e)); }, 600);
  }

  // 保存と消去は順番に1つずつ行う（消去のあとに、古い保存が終わって復活するのを防ぐ）
  _queue(fn) {
    const p = this.saving.then(fn);
    this.saving = p.catch(() => {});
    return p;
  }

  async flush() {
    clearTimeout(this.timer);
    this.timer = 0;
    if (this.enabled) await this._queue(() => this._save());
  }

  async _save() {
    const db = await open();
    const tiles = this.mosaic.tiles;
    const ids = new Set(tiles.map((t) => t.id));
    const meta = {
      version: 1,
      nextId: this.mosaic.nextId,
      tiles: tiles.map((t) => ({ id: t.id, x: t.x, y: t.y, w: t.w, h: t.h, placed: t.placed, sx: t.sx, sy: t.sy, ix: t.ix, iy: t.iy, iw: t.iw, ih: t.ih, weak: !!t.weak, conf: t.conf, batch: t.batch ?? 0, masks: t.masks || null, links: t.links || null })),
    };
    const add = tiles.filter((t) => !this.saved.has(t.id));
    const del = [...this.saved].filter((id) => !ids.has(id));
    // 元画像の読み込みに失敗したときの保険として、小さなプレビュー(JPEG)も別に保存する
    const previews = new Map();
    for (const tile of add) {
      try {
        const c = newCanvas(tile.thumb.width, tile.thumb.height);
        c.getContext('2d').drawImage(tile.thumb, 0, 0);
        previews.set(tile.id, await canvasToBlob(c, 'image/jpeg', 0.9));
        c.width = c.height = 0;
      } catch { /* プレビューなしでも保存は続ける */ }
    }
    await tx(db, ['meta', 'blobs'], 'readwrite', (t) => {
      const b = t.objectStore('blobs');
      for (const tile of add) b.put(tile.src, tile.id);
      for (const [id, blob] of previews) b.put(blob, 'p' + id);
      for (const id of del) { b.delete(id); b.delete('p' + id); }
      t.objectStore('meta').put(meta, 'project');
    });
    for (const tile of add) this.saved.add(tile.id);
    for (const id of del) this.saved.delete(id);
  }

  async hasProject() {
    if (!this.enabled) return false;
    try {
      const db = await open();
      const m = await req(db.transaction('meta').objectStore('meta').get('project'));
      return !!(m && m.tiles && m.tiles.length);
    } catch {
      return false;
    }
  }

  async load(stitcher, onProgress) {
    const db = await open();
    const t = db.transaction(['meta', 'blobs']);
    const meta = await req(t.objectStore('meta').get('project'));
    if (!meta || !meta.tiles?.length) return 0;
    const first = meta.tiles[0];
    stitcher.scales = scalesFor(first.w, first.h);
    let n = 0;
    for (const m of meta.tiles) {
      const os = db.transaction('blobs').objectStore('blobs');
      const src = await req(os.get(m.id));
      if (!src) continue;
      const preview = await req(os.get('p' + m.id));
      let bad = false;
      let bmp = null;
      const iw = m.iw ?? m.w, ih = m.ih ?? m.h;   // フレームの一部だけを保存したタイルは、その大きさ
      try { bmp = await decodeCrop(src, m.sx, m.sy, iw, ih); } catch { /* 下で代替 */ }
      const pv = (!bmp || isBlank(bmp)) && preview ? await decodeBitmap(preview) : null;
      if (!bmp && !pv) continue;
      if (pv && !(bmp && isBlank(pv))) {   // プレビューも真っ黒なら、もともと暗い絵なので元画像をそのまま使う
        // 元画像を読み込めない（真っ黒）→ プレビューから復元して位置合わせは粗い解像度で行う
        bmp?.close?.();
        bad = true;
        const c = newCanvas(iw, ih);
        c.getContext('2d').drawImage(pv, 0, 0, iw, ih);
        bmp = await createImageBitmap(c);
        c.width = c.height = 0;
      }
      pv?.close?.();
      const gray = grayPadded(bmp, m.w, m.h, m.ix || 0, m.iy || 0);
      // 旧形式（mask が1つ）の保存データも読めるようにする
      const ms = m.masks || (m.mask ? [m.mask] : null);
      if (ms) flattenGray(gray, m.w, m.h, ms);   // 透明にした部分は、位置合わせ用にはならしておく
      const { bmp: thumb, scale } = await makeThumb(bmp, iw, ih, stitcher.settings.thumbSize);
      bmp.close?.();
      const feat = makeFeatures(gray, m.w, m.h, stitcher.scales);
      feat.full = null;
      if (m.iw != null && (m.iw !== m.w || m.ih !== m.h)) setValid(feat, m.ix || 0, m.iy || 0, m.iw, m.ih);
      this.mosaic.tiles.push({ ...m, masks: ms, thumb, thumbScale: scale, src, feat, fullBad: bad, grayBad: bad });
      this.saved.add(m.id);
      if (bad) this.mosaic.warn?.('一部の画像を高解像度で読み込めませんでした');
      onProgress?.(++n / meta.tiles.length);
    }
    this.mosaic.batchSeq = Math.max(0, ...this.mosaic.tiles.map((x) => x.batch || 0));
    this.mosaic.nextId = Math.max(meta.nextId || 1, ...this.mosaic.tiles.map((x) => x.id + 1));
    this.mosaic.changed();
    return n;
  }

  async clear() {
    if (!this.enabled) return;
    clearTimeout(this.timer);
    this.timer = 0;
    await this._queue(async () => {
      const db = await open();
      await tx(db, ['meta', 'blobs'], 'readwrite', (t) => {
        t.objectStore('meta').clear();
        t.objectStore('blobs').clear();
      });
      this.saved.clear();
    });
  }
}
