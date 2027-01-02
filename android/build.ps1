# 画像つなぎ LargePic の署名済み AAB（Play に出すファイル）と APK（実機で試すファイル）を作る
# 使い方（自分の PowerShell で、リポジトリのフォルダーから）: powershell -ExecutionPolicy Bypass -File android\build.ps1
# パスワードは、この画面で直接入力する。ファイル・スクリプト・ログ・履歴には書かない（ビルドの間だけ、このプロセスのメモリに置く）
# 新しい版を出す時は、先に gradle.properties の appVersionCode を 1 増やす
# 外のコマンドは、進行状況や警告を「エラー出力」に書く。Stop にするとそれだけで止まるので Continue にして、成否は終了コード（$LASTEXITCODE）で判断する
$ErrorActionPreference = "Continue"
$here = $PSScriptRoot
$store = "$env:USERPROFILE\.bubblewrap\keys\largepic-upload.keystore"
if (-not (Test-Path $store)) { throw "キーストアがありません。先に make-keystore.ps1 を実行してください: $store" }

function Read-Secret($prompt) {
  $s = Read-Host $prompt -AsSecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

# このアプリは Capacitor 7 を使うので JDK 21 が要る（Android Studio に入っているものでよい）
$jbr = "$env:ProgramFiles\Android\Android Studio\jbr"
if (-not $env:JAVA_HOME -and (Test-Path $jbr)) { $env:JAVA_HOME = $jbr }
if (-not $env:JAVA_HOME) { throw "JDK 21 が見つかりません（Android Studio を入れるか、JAVA_HOME を設定してください）" }
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:USERPROFILE\.bubblewrap\android_sdk" }
if (-not (Test-Path $env:ANDROID_HOME)) { throw "Android SDK が見つかりません（ANDROID_HOME を設定してください）: $env:ANDROID_HOME" }

# www/（圏外用の写し）と設定を android/ に入れる
Push-Location (Split-Path $here)
try {
  npm ci
  if ($LASTEXITCODE -ne 0) { throw "npm ci に失敗しました（Node.js が要ります）" }
  npx cap sync android
  if ($LASTEXITCODE -ne 0) { throw "cap sync に失敗しました" }
} finally { Pop-Location }

try {
  $pw = Read-Secret "キーストアのパスワード（キーのパスワードも同じ）"
  $env:LARGEPIC_KEYSTORE = $store
  $env:LARGEPIC_KEYSTORE_PASSWORD = $pw
  $env:LARGEPIC_KEY_ALIAS = "largepic"
  $env:LARGEPIC_KEY_PASSWORD = $pw
  # --no-daemon: パスワードを持ったままの Gradle を、裏に残さない
  & "$here\gradlew.bat" --no-daemon -p $here lintRelease bundleRelease assembleRelease
  if ($LASTEXITCODE -ne 0) { throw "ビルドに失敗しました（上の表示を確かめてください。パスワード違いの可能性もあります）" }
  Write-Host ""
  Write-Host "Play に出すファイル: $here\app\build\outputs\bundle\release\app-release.aab"
  Write-Host "実機で試すファイル : $here\app\build\outputs\apk\release\app-release.apk"
} finally {
  $env:LARGEPIC_KEYSTORE_PASSWORD = $null
  $env:LARGEPIC_KEY_PASSWORD = $null
  $pw = $null
}
