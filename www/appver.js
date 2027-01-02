// 版番号とクレジットの表示、新しい版への切り替え（全アプリ共通）。
// 読み込み方: <script src="appver.js" data-version="2026.12.31" defer></script>
// ビルドしないアプリは、変更して公開する時に data-version の日付を上げる（ビルドするアプリは自動）。
//   data-credit="" でクレジットなし。data-mode="game" は、操作を始めた後は勝手に読み込み直さず、ボタンで知らせる。
// data-appver を付けた要素に「v版番号 · © …」を出す（後から作られる要素にも出る）。
// data-update="off" は表示だけ（アプリ側に更新の仕組みがある時）。
// 読み込み直すと消える作業がある時は、window.appBusy = () => true を返すようにする。
(() => {
  const me = document.currentScript
  if (!me) return
  const version = me.dataset.version || ''
  const credit = me.dataset.credit ?? '© 2026 DoItMyself.net'
  const game = me.dataset.mode === 'game'
  const label = [version && 'v' + version, credit].filter(Boolean).join(' · ')

  const style = document.createElement('style')
  style.textContent =
    '[data-appver]{font:10px/1.6 system-ui,sans-serif;text-align:center;opacity:.6;user-select:none;pointer-events:none}' +
    '[data-appver]::after{content:' + JSON.stringify(label) + '}'
  document.head.appendChild(style)

  if (me.dataset.update === 'off' || !/^https?:$/.test(location.protocol)) return

  // 開いた直後（まだ何も触っていない）なら、すぐ切り替えてよい
  const openedAt = Date.now()
  let touched = false
  let typed = false
  addEventListener('pointerdown', () => (touched = true), true)
  addEventListener('keydown', () => (touched = true), true)
  addEventListener('input', () => (typed = true), true)
  addEventListener('change', () => (typed = true), true)

  const busy = () => {
    if (window.appBusy?.()) return true
    // まだ何も触っていなければ、ゲームはいつでも、ほかは開いた直後なら切り替えてよい
    if (!touched && (game || Date.now() - openedAt < 10000)) return false
    if (game) return true
    if (typed) return true
    const a = document.activeElement
    if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return true
    return [...document.querySelectorAll('dialog[open],[role="dialog"],[aria-modal="true"]')].some((el) => el.getClientRects().length > 0)
  }

  const KEY = 'appver:reloaded:' + location.pathname
  let pending = false
  let bar

  const reload = () => {
    try {
      sessionStorage.setItem(KEY, String(Date.now()))
    } catch {}
    location.reload()
  }

  const showBar = () => {
    if (bar || !document.body) return
    const ja = (navigator.language || '').startsWith('ja')
    bar = document.createElement('button')
    bar.type = 'button'
    bar.textContent = ja ? '新しい版があります。ここを押して更新' : 'A new version is available. Tap to update'
    bar.style.cssText =
      'position:fixed;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top,0px) + 8px);z-index:2147483647;' +
      'max-width:92vw;padding:10px 16px;border:0;border-radius:999px;background:#1f2937;color:#fff;font:14px system-ui,sans-serif;box-shadow:0 4px 12px #0006'
    bar.addEventListener('click', reload)
    document.body.appendChild(bar)
  }

  // 新しい版が見つかった時。作業の途中なら、知らせるだけにして待つ
  const apply = () => {
    pending = true
    let last = 0
    try {
      last = Number(sessionStorage.getItem(KEY)) || 0
    } catch {}
    // 読み込み直した直後にまた見つかった時は、繰り返さないようにボタンだけ出す
    if (busy() || Date.now() - last < 60000) showBar()
    else reload()
  }

  // 1) Service Worker がある場合: 新しい SW に交代したら切り替える
  const sw = navigator.serviceWorker
  if (sw) {
    let had = !!sw.controller
    sw.addEventListener('controllerchange', () => {
      if (had) apply()
      had = true
    })
  }

  // 2) 版番号を上げ忘れても気づけるように、読み込んだファイルの中身そのものを比べる
  const files = () => {
    const urls = [location.href.split('#')[0]]
    for (const el of document.querySelectorAll('script[src],link[rel="stylesheet"][href]')) {
      const u = new URL(el.getAttribute('src') || el.getAttribute('href'), location.href)
      if (u.origin === location.origin) urls.push(u.href)
    }
    return [...new Set(urls)]
  }
  const read = async (url, cache = 'no-cache') => {
    const res = await fetch(url, { cache })
    if (!res.ok) throw new Error(String(res.status))
    // 中身は持ち続けず、指紋だけを覚える（大きなスクリプトの写しでメモリを使わないため）
    if (!crypto.subtle) return res.text()
    return new Uint8Array(await crypto.subtle.digest('SHA-256', await res.arrayBuffer())).join()
  }
  let watched
  let baseline
  let checking = false
  let checkedAt = 0

  const check = async (minInterval = 0) => {
    if (pending) return apply()
    if (checking || navigator.onLine === false || Date.now() - checkedAt < minInterval) return
    checking = true
    checkedAt = Date.now()
    try {
      sw?.getRegistration().then((r) => r?.update()).catch(() => {})
      watched ??= files()
      // 最初の1回は、ブラウザに残っている版（= 今動いている版）を基準にする。古い版で開いた時もここで気づける
      baseline ??= await Promise.all(watched.map((u) => read(u, 'force-cache')))
      const now = await Promise.all(watched.map((u) => read(u)))
      if (now.some((text, i) => text !== baseline[i])) apply()
    } catch {
      // つながらない時は、次の機会に確かめる
    } finally {
      checking = false
    }
  }

  addEventListener('load', () => check())
  addEventListener('online', () => check(60000))
  addEventListener('pageshow', (e) => e.persisted && check())
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check(30000))
  setInterval(() => document.visibilityState === 'visible' && check(), 60 * 60000)
})()
