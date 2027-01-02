// アプリ版だけで動く。WebView には「ダウンロード」も「共有」もないので、できたファイルを NativeFilesPlugin に渡して保存・共有する。
// ページの読み込みが終わるたびに MainActivity が実行する（サイト側のファイルは変えない）
(() => {
  if (window.__nativeFiles || !window.Capacitor?.nativePromise) return
  window.__nativeFiles = true
  const call = (method, options) => Capacitor.nativePromise('NativeFiles', method, options)
  const CHUNK = 3 * 512 * 1024 // 大きな画像でもメモリを使いすぎないように、区切って渡す（3 の倍数にして、つなげても壊れないようにする）
  const base64 = (part) => new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(part)
  })
  let running = false
  const send = async (blob, name, share) => {
    if (running) return
    running = true
    let id
    try {
      ({ id } = await call('begin', { name, mime: blob.type || 'application/octet-stream', share }))
      for (let p = 0; p < blob.size; p += CHUNK) await call('append', { id, data: await base64(blob.slice(p, p + CHUNK)) })
      await call('finish', { id })
    } catch (e) {
      if (id) call('abort', { id }).catch(() => {})
      alert((navigator.language.startsWith('ja') ? '保存できませんでした: ' : 'Could not save the file: ') + (e?.message || e))
    } finally {
      running = false
    }
  }
  // blob: の［保存］リンクを横取りする。ページに置いていないリンクの click() は document まで届かないので、両方で受ける
  const take = (a) => {
    if (!a || !a.hasAttribute('download') || !a.href.startsWith('blob:')) return false
    const name = a.download || 'LargePic'
    fetch(a.href).then((r) => r.blob()).then((b) => send(b, name, false)).catch((e) => alert(String(e)))
    return true
  }
  document.addEventListener('click', (e) => { if (take(e.target.closest?.('a[download]'))) e.preventDefault() })
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () { if (this.isConnected || !take(this)) click.call(this) }

  if (!navigator.canShare) {
    navigator.canShare = (d) => d?.files?.length === 1
    navigator.share = (d) => send(d.files[0], d.files[0].name, true)
  }
})()
