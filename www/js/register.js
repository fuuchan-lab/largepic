// 画像位置合わせ（平行移動のみ）
// 位相限定相関で粗く候補を探し、正規化相互相関(NCC)で検証・高解像度で詰める。
// DOM に依存しないので Node でもテストできる。

// ---------- FFT ----------
// 基数2の反復FFT。回転係数とビット反転の表を大きさごとに1回だけ作って使い回す。
const fftPlans = new Map();
function fftPlan(n) {
  let p = fftPlans.get(n);
  if (p) return p;
  const rev = new Uint32Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    rev[i] = j;
  }
  const cos = new Float64Array(n >> 1), sin = new Float64Array(n >> 1);
  for (let k = 0; k < n >> 1; k++) { cos[k] = Math.cos((2 * Math.PI * k) / n); sin[k] = Math.sin((2 * Math.PI * k) / n); }
  p = { rev, cos, sin };
  fftPlans.set(n, p);
  return p;
}

// re/im の off から n 個を、その場で変換（inverse は逆変換。1/n の正規化はしない）
function fft1d(re, im, n, inverse, off = 0) {
  const { rev, cos, sin } = fftPlan(n);
  for (let i = 1; i < n; i++) {
    const j = rev[i];
    if (i < j) {
      const a = off + i, b = off + j;
      let t = re[a]; re[a] = re[b]; re[b] = t;
      t = im[a]; im[a] = im[b]; im[b] = t;
    }
  }
  const sg = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0, t = 0; k < half; k++, t += step) {
        const wr = cos[t], wi = sg * sin[t];
        const a = off + i + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

// 実数画像の2次元FFT。実数の変換結果は左右対称（共役）なので、半分（kx = 0..nx/2）だけを計算して持つ。
//  - 行は2行ずつ「実部・虚部」に詰めて1回で変換する。全部 0 の行（h 以降の余白）は計算しない
//  - 結果は列（kx）ごとに連続した並び [kx * ny + ky]。メモリ節約のため Float32 で保持する
function rfft2d(real, nx, ny, h = ny) {
  const K = (nx >> 1) + 1;
  const re = new Float64Array(K * ny), im = new Float64Array(K * ny);
  const zr = new Float64Array(nx), zi = new Float64Array(nx);
  for (let y = 0; y < h; y += 2) {
    const o = y * nx;
    for (let x = 0; x < nx; x++) { zr[x] = real[o + x]; zi[x] = real[o + nx + x]; }
    fft1d(zr, zi, nx, false);
    for (let k = 0; k < K; k++) {
      const m = (nx - k) & (nx - 1), a = k * ny + y;
      re[a] = (zr[k] + zr[m]) / 2; im[a] = (zi[k] - zi[m]) / 2;
      re[a + 1] = (zi[k] + zi[m]) / 2; im[a + 1] = (zr[m] - zr[k]) / 2;
    }
  }
  for (let k = 0; k < K; k++) fft1d(re, im, ny, false, k * ny);
  return { re: Float32Array.from(re), im: Float32Array.from(im) };
}

// 位相相関：A × conj(B) を大きさ 1 にそろえて逆変換する（rfft2d の結果どうし）。戻り値は nx×ny の実数
function phaseCorrelate(fa, fb, nx, ny) {
  const K = (nx >> 1) + 1, n = K * ny;
  const re = new Float64Array(n), im = new Float64Array(n);
  const ar = fa.re, ai = fa.im, br = fb.re, bi = fb.im;
  for (let i = 0; i < n; i++) {
    const r = ar[i] * br[i] + ai[i] * bi[i], m = ai[i] * br[i] - ar[i] * bi[i];
    const mag = Math.sqrt(r * r + m * m) + 1e-9;
    re[i] = r / mag; im[i] = m / mag;
  }
  for (let k = 0; k < K; k++) fft1d(re, im, ny, true, k * ny);
  const out = new Float32Array(nx * ny);
  const zr = new Float64Array(nx), zi = new Float64Array(nx);
  for (let y = 0; y < ny; y += 2) {
    for (let k = 0; k < K; k++) {
      const a = k * ny + y, m = (nx - k) & (nx - 1);
      const pr = re[a], pi = im[a], qr = re[a + 1], qi = im[a + 1];
      zr[k] = pr - qi; zi[k] = pi + qr;
      if (m !== k) { zr[m] = pr + qi; zi[m] = qr - pi; }
    }
    fft1d(zr, zi, nx, true);
    out.set(zr, y * nx); out.set(zi, (y + 1) * nx);
  }
  return out;
}

const nextPow2 = (v) => { let n = 1; while (n < v) n <<= 1; return n; };

// ---------- 画像ピラミッド ----------
// gray: Uint8Array / Uint8ClampedArray (w*h)
export function downscale(gray, w, h, tw, th) {
  const out = new Float32Array(tw * th);
  const sx = w / tw, sy = h / th;
  for (let ty = 0; ty < th; ty++) {
    const y0 = Math.floor(ty * sy), y1 = Math.max(y0 + 1, Math.floor((ty + 1) * sy));
    for (let tx = 0; tx < tw; tx++) {
      const x0 = Math.floor(tx * sx), x1 = Math.max(x0 + 1, Math.floor((tx + 1) * sx));
      let s = 0;
      for (let y = y0; y < y1; y++) {
        const o = y * w;
        for (let x = x0; x < x1; x++) s += gray[o + x];
      }
      out[ty * tw + tx] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

function makeLevel(gray, w, h, scale) {
  if (scale >= 1) return { data: gray, w, h, scale: 1 };
  const lw = Math.max(8, Math.round(w * scale));
  const lh = Math.max(8, Math.round(h * scale));
  return { data: downscale(gray, w, h, lw, lh), w: lw, h: lh, scale: lw / w };
}

// scales: { coarse, mid }  （例: 最大辺 160px / 640px になる倍率）
export function makeFeatures(gray, w, h, scales) {
  return {
    w, h,
    coarse: makeLevel(gray, w, h, scales.coarse),
    mid: makeLevel(gray, w, h, scales.mid),
    full: { data: gray, w, h, scale: 1 },
    _fft: null,
  };
}

export function scalesFor(w, h) {
  const m = Math.max(w, h);
  return { coarse: Math.min(1, 160 / m), mid: Math.min(1, 640 / m) };
}

// 端を滑らかに 0 へ落とす重み（i: 位置, n: 長さ, t: 端の幅）
const taper = (i, n, t) => (i < t ? 0.5 - 0.5 * Math.cos(Math.PI * (i + 0.5) / t)
  : i >= n - t ? 0.5 - 0.5 * Math.cos(Math.PI * (n - i - 0.5) / t) : 1);

// 変換結果は使い回すが、タイルが何百枚もあるとメモリを圧迫するので、古いものから捨てる（要るときに作り直す）
const SPECTRA_MAX = 128;
const spectra = [];

// 平均を 0 にし、端をならした画像の FFT
// 覚えている計算結果をすべて手放す（必要になれば計算し直す）
export function releaseSpectra() {
  for (const f of spectra.splice(0)) f._fft = null;
}

function coarseSpectrum(f, nx, ny) {
  const key = nx + 'x' + ny;
  if (f._fft && f._fft.key === key) return f._fft;
  const { data, w, h } = f.coarse;
  let mean = 0;
  for (let i = 0; i < w * h; i++) mean += data[i];
  mean /= w * h;
  const real = new Float64Array(nx * ny);
  const tx = Math.max(2, Math.round(w * 0.1)), ty = Math.max(2, Math.round(h * 0.1));
  const wx = new Float64Array(w);
  for (let x = 0; x < w; x++) wx[x] = taper(x, w, tx);
  for (let y = 0; y < h; y++) {
    const wy = taper(y, h, ty);
    for (let x = 0; x < w; x++) {
      real[y * nx + x] = (data[y * w + x] - mean) * wy * wx[x];
    }
  }
  if (!f._fft) spectra.push(f);
  f._fft = { key, ...rfft2d(real, nx, ny, h) };
  while (spectra.length > SPECTRA_MAX) spectra.shift()._fft = null;
  return f._fft;
}

// エッジ（Sobel）の多い画素の累積和（積分画像）。長方形の中のエッジ密度を、位置によらず O(1) で求められる。
// ncc() は探索のたびに呼ばれるので、毎回その場で数えると重い。画像ごとに1回だけ作って使い回す。
function edgeIntegral(L) {
  if (L._edgeII) return L._edgeII;
  const { data, w, h } = L;
  const W = w + 1;
  const ii = new Uint32Array(W * (h + 1));
  for (let y = 1; y <= h; y++) {
    let row = 0;
    for (let x = 1; x <= w; x++) {
      let e = 0;
      if (y > 1 && y < h && x > 1 && x < w) {
        const o = (y - 1) * w + (x - 1);
        const gx = Math.abs(data[o - w - 1] + 2 * data[o - 1] + data[o + w - 1] - data[o - w + 1] - 2 * data[o + 1] - data[o + w + 1]);
        const gy = Math.abs(data[o - w - 1] + 2 * data[o - w] + data[o - w + 1] - data[o + w - 1] - 2 * data[o + w] - data[o + w + 1]);
        e = gx + gy > 50 ? 1 : 0;
      }
      row += e;
      ii[y * W + x] = ii[(y - 1) * W + x] + row;
    }
  }
  return (L._edgeII = ii);
}
function computeEdgeDensity(L, x0, y0, x1, y1) {
  const ii = edgeIntegral(L), W = L.w + 1;
  x0 = Math.max(1, x0); y0 = Math.max(1, y0); x1 = Math.min(L.w - 1, x1); y1 = Math.min(L.h - 1, y1);
  if (x1 <= x0 || y1 <= y0) return 0;
  const n = ii[y1 * W + x1] - ii[y0 * W + x1] - ii[y1 * W + x0] + ii[y0 * W + x0];
  return n / ((x1 - x0) * (y1 - y0));
}

// ---------- NCC ----------
// 画像の一部だけを保存しているタイル用：本物の画素がある範囲（その階層の座標）を feat の各階層に記録する
export function setValid(feat, ix, iy, iw, ih) {
  for (const k of Object.keys(feat)) {
    const L = feat[k];
    if (!L || !L.data) continue;
    const s = L.scale || 1;
    L.valid = { x0: Math.ceil(ix * s), y0: Math.ceil(iy * s), x1: Math.floor((ix + iw) * s), y1: Math.floor((iy + ih) * s) };
  }
}

// 重なり部分の和（合計・二乗和・積和）。画素が整数（全解像度の Uint8Array）のときは、行ごとに整数で足すと速い。
// 型ごとに関数を分けるのは、混ざるとブラウザの最適化が効かなくなるため。結果は sums に入れる（毎回の確保を避ける）
const sums = { n: 0, sa: 0, sb: 0, saa: 0, sbb: 0, sab: 0 };
function sumBytes(a, b, aw, bw, dx, dy, x0, y0, x1, y1, stride) {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  // 32 ビット整数であふれないよう、1回に足すのは 30000 点まで（255² × 30000 < 2³¹）
  const chunk = 30000 * stride;
  for (let y = y0; y < y1; y += stride) {
    const ao = y * aw, bo = (y - dy) * bw - dx;
    for (let xs = x0; xs < x1; xs += chunk) {
      const xe = Math.min(x1, xs + chunk);
      let ra = 0, rb = 0, raa = 0, rbb = 0, rab = 0;
      for (let x = xs; x < xe; x += stride) {
        const va = a[ao + x], vb = b[bo + x];
        ra = (ra + va) | 0; rb = (rb + vb) | 0;
        raa = (raa + Math.imul(va, va)) | 0; rbb = (rbb + Math.imul(vb, vb)) | 0; rab = (rab + Math.imul(va, vb)) | 0;
      }
      sa += ra; sb += rb; saa += raa; sbb += rbb; sab += rab;
    }
    n += Math.ceil((x1 - x0) / stride);
  }
  sums.n = n; sums.sa = sa; sums.sb = sb; sums.saa = saa; sums.sbb = sbb; sums.sab = sab;
}
function sumFloats(a, b, aw, bw, dx, dy, x0, y0, x1, y1, stride) {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let y = y0; y < y1; y += stride) {
    const ao = y * aw, bo = (y - dy) * bw - dx;
    for (let x = x0; x < x1; x += stride) {
      const va = a[ao + x], vb = b[bo + x];
      sa += va; sb += vb; saa += va * va; sbb += vb * vb; sab += va * vb;
      n++;
    }
  }
  sums.n = n; sums.sa = sa; sums.sb = sb; sums.saa = saa; sums.sbb = sbb; sums.sab = sab;
}
const isBytes = (d) => d instanceof Uint8Array || d instanceof Uint8ClampedArray;

// b を a 座標の (dx,dy) に置いたときの重なり部分の正規化相互相関
export function ncc(A, B, dx, dy, stride = 1) {
  let x0 = Math.max(0, dx), y0 = Math.max(0, dy);
  let x1 = Math.min(A.w, dx + B.w), y1 = Math.min(A.h, dy + B.h);
  if (A.valid) { x0 = Math.max(x0, A.valid.x0); y0 = Math.max(y0, A.valid.y0); x1 = Math.min(x1, A.valid.x1); y1 = Math.min(y1, A.valid.y1); }
  if (B.valid) { x0 = Math.max(x0, B.valid.x0 + dx); y0 = Math.max(y0, B.valid.y0 + dy); x1 = Math.min(x1, B.valid.x1 + dx); y1 = Math.min(y1, B.valid.y1 + dy); }
  if (x1 - x0 < 4 || y1 - y0 < 4) return { score: -1, overlap: 0 };
  (isBytes(A.data) && isBytes(B.data) ? sumBytes : sumFloats)(A.data, B.data, A.w, B.w, dx, dy, x0, y0, x1, y1, stride);
  const { n, sa, sb, saa, sbb, sab } = sums;
  const overlap = ((x1 - x0) * (y1 - y0)) / Math.min(A.w * A.h, B.w * B.h);
  const va = saa - sa * sa / n, vb = sbb - sb * sb / n;
  if (va <= 1e-6 * n || vb <= 1e-6 * n) return { score: 0, overlap, raw: 0, texture: 0 };

  // 模様が弱い（平坦な）重なりは割り引く。エッジが多ければ少し戻す。
  // 十分に模様があるとき（地図のほとんど）は補正の必要がないので、重いエッジの計算をしない
  const texture = Math.sqrt(Math.min(va, vb) / n);
  let flatScore = Math.min(1, texture / 2.5);
  if (flatScore < 1 && (computeEdgeDensity(A, x0, y0, x1, y1) > 0.05
    || computeEdgeDensity(B, x0 - dx, y0 - dy, x1 - dx, y1 - dy) > 0.05)) flatScore = Math.min(1, flatScore + 0.3);

  const raw = (sab - sa * sb / n) / Math.sqrt(va * vb);
  // raw: 平坦さの補正をしない純粋な相関 ／ texture: 重なり部分の模様の強さ（標準偏差）
  return { score: raw * flatScore, overlap, raw, texture };
}

function strideFor(area) {
  return area > 400000 ? 3 : area > 100000 ? 2 : 1;
}

function searchLocal(A, B, cx, cy, r, minOverlap, stride, step = 1) {
  let best = null;
  const s = stride || strideFor(Math.min(A.w * A.h, B.w * B.h));
  for (let dy = cy - r; dy <= cy + r; dy += step) {
    for (let dx = cx - r; dx <= cx + r; dx += step) {
      const res = ncc(A, B, dx, dy, s);
      if (res.overlap < minOverlap) continue;
      if (!best || res.score > best.score) best = { dx, dy, score: res.score, overlap: res.overlap };
    }
  }
  return best;
}

// 粗い解像度の (dx,dy) を高解像度まで詰める
function refine(a, b, cdx, cdy, minOverlap, fastScroll = false) {
  // mid
  const rm = a.mid.scale / a.coarse.scale;
  const midRadius = Math.ceil(rm) + (fastScroll ? 2 : 1);
  let best = searchLocal(a.mid, b.mid, Math.round(cdx * rm), Math.round(cdy * rm),
    midRadius, minOverlap * 0.8, 0, 2);
  if (!best) return null;
  best = searchLocal(a.mid, b.mid, best.dx, best.dy, 2, minOverlap * 0.8) || best;
  // full
  if (a.full && b.full && a.mid.scale < 1) {
    const rf = 1 / a.mid.scale;
    const cx = Math.round(best.dx * rf), cy = Math.round(best.dy * rf);
    const r = Math.ceil(rf) + (fastScroll ? 3 : 1);
    const big = Math.min(a.w * a.h, b.w * b.h);
    const s1 = big > 1500000 ? 4 : big > 400000 ? 3 : 2;
    let fb = searchLocal(a.full, b.full, cx, cy, r, minOverlap * 0.7, s1, 2);
    if (!fb) return null;
    fb = searchLocal(a.full, b.full, fb.dx, fb.dy, 1, minOverlap * 0.7, Math.max(1, s1 - 2)) || fb;
    return fb;
  }
  return best;
}

// 粗い解像度で候補を出して NCC で採点したリスト（良い順）
function coarseCandidates(a, b, opts) {
  const minOverlap = opts.minOverlap ?? 0.08;
  const A = a.coarse, B = b.coarse;
  // FFT の大きさ：重なりが十分ある（ずれが maxShift 以内）と分かっているときは、小さくできる（既定は全範囲）。
  // 位相相関は周期的なので、大きさは 2 のべき乗で、ずれの範囲の 2 倍以上あればよい。
  const f = 1 + (opts.maxShift ?? 1);
  const nx = nextPow2(Math.ceil(Math.max(A.w, B.w) * f)), ny = nextPow2(Math.ceil(Math.max(A.h, B.h) * f));
  const fa = coarseSpectrum(a, nx, ny), fb = coarseSpectrum(b, nx, ny);
  const corr = phaseCorrelate(fa, fb, nx, ny);

  // 上位ピーク
  const K = opts.candidates ?? 10;
  const peaks = [];
  const cap = K * 4;
  let minV = -Infinity;   // 上位 cap 個のうち最小の値（これ以下は調べない）
  for (let i = 0; i < corr.length; i++) {
    const v = corr[i];
    if (v <= minV) continue;
    peaks.push({ x: i % nx, y: (i / nx) | 0, v });
    if (peaks.length >= cap) {
      peaks.sort((p, q) => q.v - p.v);
      if (peaks.length > cap) peaks.length = cap;
      minV = peaks[peaks.length - 1].v;
    }
  }
  peaks.sort((p, q) => q.v - p.v);
  const cands = [];
  for (const p of peaks) {
    const dx = p.x >= nx / 2 ? p.x - nx : p.x;
    const dy = p.y >= ny / 2 ? p.y - ny : p.y;
    if (cands.some((c) => Math.abs(c.dx - dx) <= 2 && Math.abs(c.dy - dy) <= 2)) continue;
    cands.push({ dx, dy });
    if (cands.length >= K) break;
  }
  if (opts.hint) {
    cands.push({ dx: Math.round(opts.hint.dx * A.scale), dy: Math.round(opts.hint.dy * A.scale) });
  }
  // 粗い解像度で NCC 検証（±1 の近傍も見る）
  const scored = [];
  for (const c of cands) {
    const r = searchLocal(A, B, c.dx, c.dy, 1, minOverlap, 1);
    if (r) scored.push(r);
  }
  for (const r of scored) r.adj = adjusted(r, opts.prior, A);
  scored.sort((p, q) => q.adj - p.adj);
  if (opts.prior && scored.length) {
    const t = scored[0];
    const sn = snapToPrior(A, B, t.dx, t.dy, { dx: opts.prior.dx * A.scale, dy: opts.prior.dy * A.scale }, { stride: 1 });
    t.dx = sn.dx; t.dy = sn.dy;
  }
  return scored;
}

// 開口問題への対処：海岸線や等高線のような「一本の線」しか映っていないと、線に沿ってずらしても
// 同じくらいよく合ってしまい、位置が決まらない。その向き（合い方がほとんど変わらない範囲）では、
// 測定値ではなく直前の動き（prior）に最も近い位置を選ぶ（等速で動いたと見なす）。
// A, B: 位置合わせに使う解像度の画像 {data,w,h}、(dx,dy): 今の推定、prior: 期待する移動量（同じ単位）
function snapToPrior(A, B, dx, dy, prior, { range = 0.45, stride = 2, tol = 0.04 } = {}) {
  if (!prior) return { dx, dy };
  const base = ncc(A, B, dx, dy, stride);
  if (!(base.raw > 0.3)) return { dx, dy };
  const R = Math.round(range * Math.min(A.w, A.h));
  const scan = (axis, sign) => {
    let k = 0;
    for (let i = 1; i <= R; i++) {
      const r = ncc(A, B, dx + (axis === 'x' ? sign * i : 0), dy + (axis === 'y' ? sign * i : 0), stride);
      if (r.overlap < 0.1 || !(r.raw >= base.raw - tol)) break;
      k = i;
    }
    return k;
  };
  let nx = dx, ny = dy;
  for (const axis of ['y', 'x']) {
    const lo = scan(axis, -1), hi = scan(axis, 1);
    if (lo + hi === 0) continue;
    const cur = axis === 'x' ? nx : ny, want = axis === 'x' ? prior.dx : prior.dy;
    const t = Math.max(cur - lo, Math.min(cur + hi, Math.round(want)));
    if (axis === 'x') nx = t; else ny = t;
  }
  return { dx: nx, dy: ny };
}

// 候補の総合点：重なりが小さい一致は割り引き、直前の動き（prior）から外れる候補は減点する。
// 線状の特徴（海岸線など）だけが映っていると、線に沿ってずらしても高い値が出てしまい
// （開口問題）、重なりの小さい別の場所に合ってしまうのを防ぐ。
function adjusted(r, prior, L) {
  let v = r.score * (0.7 + 0.3 * Math.min(1, r.overlap / 0.5));
  if (prior) {
    const dx = r.dx - prior.dx * L.scale, dy = r.dy - prior.dy * L.scale;
    v -= 0.25 * Math.min(1, Math.hypot(dx, dy) / (0.5 * Math.min(L.w, L.h)));
  }
  return v;
}

// 粗い解像度だけで素早く当たりをつける（多数のタイルから探すとき用）
export function coarseMatch(a, b, opts = {}) {
  const s = coarseCandidates(a, b, { ...opts, candidates: opts.candidates ?? 6 });
  return s[0] || null;
}

// a に対する b の位置 (dx,dy) を推定する
// opts: { minOverlap, hint:{dx,dy} (フル解像度), candidates, fastScroll }
export function register(a, b, opts = {}) {
  const minOverlap = opts.minOverlap ?? 0.08;
  const scored = coarseCandidates(a, b, opts);
  let best = null, bestAdj = -Infinity;
  const L = { scale: 1, w: a.w, h: a.h };
  for (const c of scored.slice(0, 3)) {
    const r = refine(a, b, c.dx, c.dy, minOverlap, opts.fastScroll);
    if (!r) continue;
    const adj = adjusted(r, opts.prior, L);
    if (adj > bestAdj) { best = r; bestAdj = adj; }
    if (best && best.score > 0.85 && best.overlap >= 0.5) break;
  }
  // 位置が決まらない向きは、直前の動きに合わせる（中解像度で範囲を調べ、全解像度で仕上げる）
  if (best && opts.prior && a.mid && b.mid) {
    const m = a.mid.scale;
    const dxm = Math.round(best.dx * m), dym = Math.round(best.dy * m);
    const sn = snapToPrior(a.mid, b.mid, dxm, dym, { dx: opts.prior.dx * m, dy: opts.prior.dy * m });
    if (sn.dx !== dxm || sn.dy !== dym) {
      const nx = Math.round(best.dx + (sn.dx - dxm) / m), ny = Math.round(best.dy + (sn.dy - dym) / m);
      const fine = (a.full && b.full)
        ? searchLocal(a.full, b.full, nx, ny, Math.ceil(1 / m) + 1, minOverlap * 0.7, 3, 1) : null;
      best = fine ? { ...fine } : { ...best, dx: nx, dy: ny };
    }
  }
  return best; // {dx, dy, score, overlap} | null
}

// 現在位置付近だけを探す（手動配置後のスナップ用）
export function registerNear(a, b, dx, dy, radiusFull, opts = {}) {
  const minOverlap = opts.minOverlap ?? 0.03;
  const s = a.coarse.scale;
  const r = Math.max(2, Math.ceil(radiusFull * s));
  const c = searchLocal(a.coarse, b.coarse, Math.round(dx * s), Math.round(dy * s), r, minOverlap, 1);
  if (!c) return null;
  return refine(a, b, c.dx, c.dy, minOverlap);
}

// ---------- 回転・拡大率の検出（Fourier–Mellin）----------
// 平行移動だけでは合わないとき、2枚のあいだに回転や拡大率の違いがないかを調べる。
// 振幅スペクトルを対数極座標にすると、回転と拡大が「平行移動」になるので位相相関で求められる。
// 候補は、実際に画像を変形して位置合わせ（NCC）できるか確認してから採用する。
const FM_N = 256, FM_A = 128, FM_R = 128;
const FM_RMIN = 6, FM_RMAX = FM_N / 2 - 2;
const FM_LOGK = Math.log(FM_RMAX / FM_RMIN) / (FM_R - 1);

function logPolar(f) {
  if (f._lp) return f._lp;
  const { data, w, h } = f.coarse;
  const N = FM_N;
  const real = new Float64Array(N * N);
  let mean = 0;
  for (let i = 0; i < w * h; i++) mean += data[i];
  mean /= w * h;
  const tx = Math.max(2, Math.round(w * 0.15)), ty = Math.max(2, Math.round(h * 0.15));
  const ox = (N - w) >> 1, oy = (N - h) >> 1;
  for (let y = 0; y < h; y++) {
    const wy = taper(y, h, ty);
    for (let x = 0; x < w; x++) real[(y + oy) * N + x + ox] = (data[y * w + x] - mean) * wy * taper(x, w, tx);
  }
  const { re, im } = rfft2d(real, N, N);
  const mag = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x <= N / 2; x++) {
      const i = x * N + y;
      const v = Math.log(1 + Math.sqrt(re[i] * re[i] + im[i] * im[i]));
      mag[((y + N / 2) % N) * N + (x + N / 2) % N] = v;
      if (x) mag[((N - y + N / 2) % N) * N + N / 2 - x] = v;   // 左半分は点対称
    }
  }
  const out = new Float64Array(FM_A * FM_R);
  const cx = N / 2, cy = N / 2;
  for (let a = 0; a < FM_A; a++) {
    const th = (a * Math.PI) / FM_A, c = Math.cos(th), s = Math.sin(th);
    let m = 0;
    for (let r = 0; r < FM_R; r++) {
      const rr = FM_RMIN * Math.exp(r * FM_LOGK);
      const x = cx + rr * c, y = cy + rr * s;
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const v = mag[y0 * N + x0] * (1 - fx) * (1 - fy) + mag[y0 * N + x0 + 1] * fx * (1 - fy)
        + mag[(y0 + 1) * N + x0] * (1 - fx) * fy + mag[(y0 + 1) * N + x0 + 1] * fx * fy;
      out[a * FM_R + r] = v;
      m += v;
    }
    // 角度ごとの平均を引いて、低周波の偏りを除く
    m /= FM_R;
    for (let r = 0; r < FM_R; r++) {
      const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * (r + 0.5)) / FM_R);
      out[a * FM_R + r] = (out[a * FM_R + r] - m) * win;
    }
  }
  f._lp = out;
  return out;
}

// 画像を中心まわりに phi (rad) 回転し k 倍にした画像（同じ大きさ、はみ出しは平均値）
function warpGray(img, phi, k) {
  const { data, w, h } = img;
  let mean = 0;
  for (let i = 0; i < w * h; i++) mean += data[i];
  mean /= w * h;
  const out = new Float32Array(w * h);
  const cx = (w - 1) / 2, cy = (h - 1) / 2;
  const c = Math.cos(phi), s = Math.sin(phi);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x - cx) / k, dy = (y - cy) / k;
      const sx = c * dx + s * dy + cx, sy = -s * dx + c * dy + cy;
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 >= w - 1 || y0 >= h - 1) { out[y * w + x] = mean; continue; }
      const fx = sx - x0, fy = sy - y0, o = y0 * w + x0;
      out[y * w + x] = data[o] * (1 - fx) * (1 - fy) + data[o + 1] * fx * (1 - fy)
        + data[o + w] * (1 - fx) * fy + data[o + w + 1] * fx * fy;
    }
  }
  return { data: out, w, h, scale: img.scale };
}

// 模様の豊かさ：粗い画像で勾配が大きい画素の割合（海や空白が多いと小さい）
export function richness(f) {
  if (f._rich != null) return f._rich;
  const { data, w, h } = f.coarse;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const o = y * w + x;
      if (Math.abs(data[o + 1] - data[o - 1]) + Math.abs(data[o + w] - data[o - w]) > 14) n++;
    }
  }
  return (f._rich = n / ((w - 2) * (h - 2)));
}

// b が a に対して回転・拡大縮小していないかを調べる。
// 戻り値: { angle: 度（b を a に重ねるために回す角。-180〜180）, scale: b を a に重ねるための倍率, score } か null
//   scale < 1 … b のほうが拡大されている（ズームインした）／ scale > 1 … 縮小されている
// opts.minAngle (度) / opts.minScale (比率の差) 未満の違いは「なし」として null を返す
export function diagnoseTransform(a, b, opts = {}) {
  // 模様の少ない画像（海など）では回転・拡大の推定が偶然の一致になりやすいので、診断しない
  const minRich = opts.minRichness ?? 0.05;
  if (richness(a) < minRich || richness(b) < minRich) return null;
  const minAngle = opts.minAngle ?? 3, minScale = opts.minScale ?? 0.04;
  const la = logPolar(a), lb = logPolar(b);
  const re = phaseCorrelate(rfft2d(la, FM_R, FM_A), rfft2d(lb, FM_R, FM_A), FM_R, FM_A);
  // 上位ピークを何本か候補にする
  const peaks = [];
  for (let y = 0; y < FM_A; y++) {
    for (let x = 0; x < FM_R; x++) {
      const v = re[y * FM_R + x];
      if (peaks.length < 12 || v > peaks[peaks.length - 1].v) {
        peaks.push({ x, y, v });
        peaks.sort((p, q) => q.v - p.v);
        if (peaks.length > 12) peaks.pop();
      }
    }
  }
  const tried = new Set();
  const plain = coarseMatch(a, b, { candidates: 4 });
  if (plain && plain.score >= 0.6) return null; // 平行移動だけで十分合う
  let best = null;
  const A = a.coarse, B = b.coarse;
  for (const p of peaks.slice(0, 6)) {
    if (best && best.score >= 0.7) break;
    const sa = p.y >= FM_A / 2 ? p.y - FM_A : p.y;       // 角度方向（周期 π）
    const sr = p.x >= FM_R / 2 ? p.x - FM_R : p.x;       // 対数半径方向
    const dth = (sa * Math.PI) / FM_A;
    const ls = sr * FM_LOGK;
    for (const sg of [1, -1]) {
      for (const inv of [1, -1]) {
        for (const flip of [0, Math.PI]) {
          const phi = sg * dth + flip, k = Math.exp(inv * ls);
          const key = `${Math.round(phi * 40)}_${Math.round(Math.log(k) * 100)}`;
          if (tried.has(key)) continue;
          tried.add(key);
          const warped = { w: B.w, h: B.h, _fft: null, coarse: warpGray(B, phi, k) };
          const r = coarseMatch(a, warped, { candidates: 3 });
          if (r && (!best || r.score > best.score)) {
            let ang = (phi * 180) / Math.PI;
            ang = ((ang + 180) % 360 + 360) % 360 - 180;
            best = { angle: ang, scale: k, score: r.score };
          }
        }
      }
    }
  }
  if (!best) return null;
  if (plain && plain.score >= best.score * 0.9) return null; // 回転・拡大なしでも同じくらい合う
  const significant = Math.abs(best.angle) >= minAngle || Math.abs(Math.log(best.scale)) >= Math.log(1 + minScale);
  // 偽陽性を避けるため、変形後にしっかり合う（0.6 以上）ものだけ採用する。
  // 模様の少ない海などでは偶然に近い値が出るので、平行移動で合う場合との差も求める。
  const margin = best.score - (plain ? Math.max(0, plain.score) : 0);
  return significant && best.score >= (opts.minScore ?? 0.6) && margin >= 0.15 ? best : null;
}
