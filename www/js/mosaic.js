// 貼り合わせ中の画像（タイル）の集合
import { perf } from './perf.js';
import { inAny, fillTileCells, flattenGray } from './mask.js';
import { grayPadded, decodeCrop, newCanvas, canvasToBlob, isBlank, isMobile } from './imageutil.js';
import { setValid, releaseSpectra } from './register.js';

// 保存してある画像の範囲（モザイクの座標）。フレームの一部だけを保存したタイルは、フレームより小さい
export const imgRect = (t) => ({ x: t.x + (t.ix || 0), y: t.y + (t.iy || 0), w: t.iw ?? t.w, h: t.ih ?? t.h });
export const intersects = (a, b) => a.x < b.x + b.w && a.y < b.y + b.h && a.x + a.w > b.x && a.y + a.h > b.y;

// tile: {
//   id, x, y, w, h,          … モザイク座標（px）とサイズ
//   placed,                  … 位置が確定しているか（false=手動で合わせる必要あり）
//   thumb, thumbScale,       … 表示用の縮小画像
//   src, sx, sy,             … 元画像 Blob と切り抜き位置（フル解像度はここから再デコード）
//   feat,                    … 位置合わせ用特徴（register.js）
// }
export class Mosaic {
  constructor() {
    this.tiles = [];
    this.nextId = 1;
    this.listeners = new Set();
    this.cache = new Map();   // id -> フル解像度 ImageBitmap (LRU)
    this.cachePixels = 0;
    this.cacheBudget = isMobile ? 24e6 : 64e6;   // 保持する合計画素数の上限（1e6 画素 = 約 4MB）
    this.frameUse = { ids: new Set(), pixels: 0 };   // いまの画面を描くのに使っている分
    this.loading = new Set();
    this.fullGray = [];       // feat.full を保持しているタイル (LRU)
  }

  onChange(fn) { this.listeners.add(fn); }
  changed(kind = 'tiles') { for (const fn of this.listeners) fn(kind); }

  // 取り込み単位（動画1本・画像まとめて1回など）。あとから単位で取り消せるように印を付ける
  newBatch() { this.batch = (this.batchSeq = (this.batchSeq || 0) + 1); return this.batch; }

  batchTiles(b) { return this.tiles.filter((t) => t.batch === b); }

  // 新しい順に n 枚を取り消す
  removeLast(n) { return this.removeAll([...this.tiles].sort((a, b) => b.id - a.id).slice(0, n)); }

  add(tile) {
    tile.id = this.nextId++;
    if (tile.batch == null) tile.batch = this.batch ?? 0;
    this.tiles.push(tile);
    this.changed();
    return tile;
  }

  remove(tile) { this.removeAll([tile]); }

  // まとめて取り除く（画面の更新と保存は最後に1回だけ）。戻り値: 取り除いた枚数
  removeAll(list) {
    const gone = new Set(list.filter((t) => this.tiles.includes(t)));
    if (!gone.size) return 0;
    this.tiles = this.tiles.filter((t) => !gone.has(t));
    this.fullGray = this.fullGray.filter((t) => !gone.has(t));
    for (const t of gone) {
      t.thumb?.close?.();
      this._drop(t.id);
    }
    if (!this.tiles.length) releaseSpectra();
    this.changed();
    return gone.size;
  }

  // 番号（id）は消しても巻き戻さない。同じ番号を使い回すと、保存済みの古い画像と取り違えるため
  clear() { this.removeAll(this.tiles); }

  bringToFront(tile) {
    const i = this.tiles.indexOf(tile);
    if (i >= 0) { this.tiles.splice(i, 1); this.tiles.push(tile); this.changed(); }
  }

  placed() { return this.tiles.filter((t) => t.placed); }

  bbox(all = false) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const t of this.tiles) {
      if (!all && !t.placed) continue;
      const r = imgRect(t);
      x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
      x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
    }
    if (x0 === Infinity) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  covers(x, y) {
    for (const t of this.tiles) {
      if (!t.placed) continue;
      const r = imgRect(t);
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h && !(t.masks && inAny(t.masks, x - t.x, y - t.y))) return true;
    }
    return false;
  }

  // 外接矩形のうち画像で埋まっている割合
  coverage() {
    const bb = this.bbox();
    if (!bb) return 0;
    const c = Math.max(bb.w, bb.h) / 120;
    const { g } = this._grid(bb, c, Math.max(1, Math.round(bb.w / c)), Math.max(1, Math.round(bb.h / c)));
    let hit = 0;
    for (let k = 0; k < g.length; k++) hit += g[k];
    return hit / g.length;
  }

  // 長方形 r を c px の格子に分け、覆われているマスを 1 にする。
  // ignore: r の座標系でのマスクの配列（新しいコマ自身の、記録しない領域）。そこは埋められないので、覆われている扱いにする
  _grid(r, c, gw = Math.ceil(r.w / c), gh = Math.ceil(r.h / c), ignore = null) {
    const g = new Uint8Array(gw * gh);
    for (const t of this.tiles) if (t.placed && intersects(imgRect(t), r)) fillTileCells(g, gw, gh, r.x, r.y, c, t);
    for (const m of ignore || []) {
      const j1 = Math.min(gh, Math.ceil((m.y + m.h) / c)), i1 = Math.min(gw, Math.ceil((m.x + m.w) / c));
      for (let j = Math.max(0, Math.floor(m.y / c)); j < j1; j++) {
        for (let i = Math.max(0, Math.floor(m.x / c)); i < i1; i++) if (inAny([m], (i + 0.5) * c, (j + 0.5) * c)) g[j * gw + i] = 1;
      }
    }
    return { g, gw, gh };
  }

  // 矩形のうち、どのタイルにも覆われていない面積（px²）と割合。小さな抜け（穴）も見落とさないよう、細かい格子で数える
  uncoveredArea(x, y, w, h, ignore = null) {
    const c = Math.max(3, Math.round(Math.min(w, h) / 160));
    const { g } = this._grid({ x, y, w, h }, c, undefined, undefined, ignore);
    let miss = 0;
    for (let k = 0; k < g.length; k++) if (!g[k]) miss++;
    return { area: miss * c * c, frac: miss / g.length };
  }

  // 新しいフレーム (x, y, w, h) のうち、まだどのタイルにも覆われていない部分を囲む長方形（フレームの座標）。
  // その部分だけを保存すれば足りる。ほとんど全部が新しいとき（8割以上）や、判定できないときは null（全体を保存）。
  newRegion(x, y, w, h, ignore = null) {
    const c = Math.max(4, Math.round(Math.min(w, h) / 120));
    const { g, gw, gh } = this._grid({ x, y, w, h }, c, undefined, undefined, ignore);
    let i0 = gw, j0 = gh, i1 = -1, j1 = -1, miss = 0;
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      if (g[j * gw + i]) continue;
      miss++;
      if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j;
    }
    if (!miss) return null;
    const pad = Math.ceil(c * 1.5) + 4;   // 隣との境目に隙間があかないよう、少し広めに
    const rx = Math.max(0, i0 * c - pad), ry = Math.max(0, j0 * c - pad);
    const rw = Math.min(w, (i1 + 1) * c + pad) - rx, rh = Math.min(h, (j1 + 1) * c + pad) - ry;
    if (rw * rh > 0.8 * w * h) return null;
    return { x: Math.floor(rx), y: Math.floor(ry), w: Math.ceil(rw), h: Math.ceil(rh) };
  }

  hitTest(x, y) {
    for (let i = this.tiles.length - 1; i >= 0; i--) {
      const r = imgRect(this.tiles[i]);   // 絵がある所だけに反応する
      if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return this.tiles[i];
    }
    return null;
  }

  // ---- フル解像度 ----
  loadFull(tile) { return decodeCrop(tile.src, tile.sx, tile.sy, tile.iw ?? tile.w, tile.ih ?? tile.h); }

  // 読み込みに失敗した（真っ黒になった）画像か。もともと暗い絵なら、サムネイルも暗いので失敗とみなさない
  isBroken(bmp, tile) { return isBlank(bmp) && !isBlank(tile.thumb); }

  // 書き出し用：元の解像度の画像。読み込めないタイルは、黒く抜けないようサムネイルで代用する。使い終わったら close() する
  async loadForExport(tile) {
    if (!tile.fullBad) {
      try {
        const bmp = await this.loadFull(tile);
        if (!this.isBroken(bmp, tile)) return bmp;
        bmp.close?.();
      } catch (e) { console.warn('元の画像を読み込めません', tile.id, e); }
      tile.fullBad = true;
      this.warn?.('一部の画像を高解像度で読み込めませんでした');
    }
    return createImageBitmap(tile.thumb);
  }

  _drop(id) {
    const b = this.cache.get(id);
    if (!b) return;
    this.cache.delete(id);
    this.cachePixels -= b.width * b.height;
    b.close?.();
  }

  // 作り直せるもの（フル解像度の画像・位置合わせの計算結果）を手放す。画面が隠れたときに呼ぶ
  releaseCaches() {
    for (const id of [...this.cache.keys()]) this._drop(id);
    this.cachePixels = 0;
    releaseSpectra();
  }

  // 画面を描き始めるときに呼ぶ
  beginFrame() { this.frameUse = { ids: new Set(), pixels: 0 }; }

  getFullCached(tile) {
    if (tile.fullBad) return null;
    const b = this.cache.get(tile.id);
    // 1画面で使う分が上限を超えるなら、超えた分はサムネイルのまま表示する
    // （読み込むと、同じ画面のほかの画像を追い出し、追い出した画像をまた読み込む、が終わらなくなる）
    const px = (tile.iw ?? tile.w) * (tile.ih ?? tile.h), use = this.frameUse;
    if (use.pixels + px > this.cacheBudget) return b || null;
    use.pixels += px;
    use.ids.add(tile.id);
    if (b) {
      this.cache.delete(tile.id);
      this.cache.set(tile.id, b);
      return b;
    }
    this.requestFull(tile);
    return null;
  }

  requestFull(tile) {
    if (this.loading.has(tile.id) || this.loading.size >= 2) return;
    this.loading.add(tile.id);
    this.loadFull(tile).then((bmp) => {
      this.loading.delete(tile.id);
      if (!this.tiles.includes(tile)) { bmp.close?.(); return; }
      if (this.isBroken(bmp, tile)) {
        // 保存した画像の読み込みに失敗（真っ黒）。サムネイルで表示を続ける
        bmp.close?.();
        tile.fullBad = true;
        this.warn?.('一部の画像を高解像度で読み込めませんでした');
        this.changed('redraw');
        return;
      }
      this._drop(tile.id);
      this.cache.set(tile.id, bmp);
      this.cachePixels += bmp.width * bmp.height;
      for (const id of [...this.cache.keys()]) {
        if (this.cachePixels <= this.cacheBudget) break;
        if (!this.frameUse.ids.has(id)) this._drop(id);   // 古いものから。いまの画面で使っているものは残す
      }
      this.changed('redraw');
    }, () => this.loading.delete(tile.id));
  }

  // 位置合わせ用のフル解像度グレースケールを用意する（メモリ節約のため少数だけ保持）
  async ensureFullGray(tile) {
    if (!tile.feat.full && !tile.grayBad) {
      const cached = this.cache.get(tile.id);
      const bmp = cached || await perf.time('fullGray.decode', () => this.loadFull(tile));
      if (this.isBroken(bmp, tile)) {
        // 読み込み失敗（真っ黒）の画像で位置合わせしても合わないので、粗い解像度だけで合わせる
        tile.grayBad = true; tile.fullBad = true;
        this.warn?.('一部の画像を高解像度で読み込めませんでした');
      } else {
        // 位置合わせの座標はフレーム全体にそろえる（フレームの一部だけ保存しているタイルは、保存していない所をならす）
        tile.feat.full = { data: grayPadded(bmp, tile.w, tile.h, tile.ix || 0, tile.iy || 0), w: tile.w, h: tile.h, scale: 1 };
        if (tile.masks) flattenGray(tile.feat.full.data, tile.w, tile.h, tile.masks);   // 透明にした所が黒い模様として残らないように
        if (tile.iw != null && (tile.iw !== tile.w || tile.ih !== tile.h)) setValid({ f: tile.feat.full }, tile.ix || 0, tile.iy || 0, tile.iw, tile.ih);
      }
      if (!cached) bmp.close?.();
    }
    this.touchFullGray(tile);
  }

  touchFullGray(tile) {
    this.fullGray = this.fullGray.filter((t) => t !== tile);
    this.fullGray.push(tile);
    while (this.fullGray.length > 4) {
      const old = this.fullGray.shift();
      old.feat.full = null;
    }
  }

  // ---- 書き出し ----
  // region: 書き出す範囲（省略時は外接矩形）、circle: 丸く切り抜く（範囲の外は透明）
  async exportCanvas({ scale = 1, background = '#ffffff', region = null, circle = false, outside = null, onProgress } = {}) {
    const bb = region || this.bbox();
    if (!bb) throw new Error('画像がありません');
    const W = Math.max(1, Math.round(bb.w * scale)), H = Math.max(1, Math.round(bb.h * scale));
    const c = newCanvas(W, H);
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('キャンバスを作成できません（サイズが大きすぎます）');
    if (circle) {
      if (outside) { ctx.fillStyle = outside; ctx.fillRect(0, 0, W, H); }
      ctx.beginPath();
      ctx.ellipse(W / 2, H / 2, W / 2, H / 2, 0, 0, Math.PI * 2);
      ctx.clip();
    }
    if (background !== 'transparent') { ctx.fillStyle = background; ctx.fillRect(0, 0, W, H); }
    ctx.imageSmoothingQuality = 'high';
    const tiles = this.placed().filter((t) => intersects(imgRect(t), bb));
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      const useThumb = scale <= t.thumbScale;
      const shared = useThumb ? t.thumb : this.cache.get(t.id);
      const bmp = shared || await this.loadForExport(t);
      const r = imgRect(t);
      ctx.drawImage(bmp, (r.x - bb.x) * scale, (r.y - bb.y) * scale, r.w * scale, r.h * scale);
      if (!shared) bmp.close?.();
      onProgress?.((i + 1) / tiles.length);
    }
    return c;
  }

  async exportBlob(opts) {
    const c = await this.exportCanvas(opts);
    try {
      return await canvasToBlob(c, opts.type || 'image/png', opts.quality);
    } finally {
      c.width = c.height = 0;
    }
  }
}
