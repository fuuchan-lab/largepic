# 画像つなぎ LargePic の署名キー（アップロード鍵）を作り、SHA-256 を表示する
# 使い方（自分の PowerShell で、リポジトリのフォルダーから）: powershell -ExecutionPolicy Bypass -File android\make-keystore.ps1
# パスワードは、この画面で直接入力する。ファイル・スクリプト・ログ・履歴には書かない
# 外のコマンドは、進行状況や警告を「エラー出力」に書く。Stop にするとそれだけで止まるので Continue にして、成否は終了コード（$LASTEXITCODE）で判断する
$ErrorActionPreference = "Continue"
$store = "$env:USERPROFILE\.bubblewrap\keys\largepic-upload.keystore"
$alias = "largepic"

function Read-Secret($prompt) {
  $s = Read-Host $prompt -AsSecureString
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

# ほかのアプリで使っている Bubblewrap の JDK。なければ、JAVA_HOME のものを使う
$jdk = Get-ChildItem "$env:USERPROFILE\.bubblewrap" -Directory -Filter "jdk-17*" -ErrorAction SilentlyContinue | Select-Object -Last 1
if ($jdk) { $env:JAVA_HOME = $jdk.FullName }
$jbr = "$env:ProgramFiles\Android\Android Studio\jbr"
if (-not $env:JAVA_HOME -and (Test-Path $jbr)) { $env:JAVA_HOME = $jbr }
if (-not $env:JAVA_HOME) { throw "JDK が見つかりません（Android Studio を入れるか、JAVA_HOME を設定してください）" }
$keytool = "$env:JAVA_HOME\bin\keytool.exe"

try {
  if (Test-Path $store) {
    Write-Host "キーストアはすでにあります: $store"
    $pw = Read-Secret "キーストアのパスワード"
  } else {
    Write-Host "新しいキーストアを作ります: $store"
    $pw = Read-Secret "新しいパスワード（6文字以上。キーのパスワードも同じにします）"
    $pw2 = Read-Secret "もう一度"
    if ($pw -ne $pw2) { throw "パスワードが一致しません" }
    if ($pw.Length -lt 6) { throw "パスワードは 6 文字以上にしてください" }
    New-Item -ItemType Directory -Force (Split-Path $store) | Out-Null
    $env:LARGEPIC_KEYSTORE_PASSWORD = $pw
    & $keytool -genkeypair -keystore $store -alias $alias -keyalg RSA -keysize 2048 -validity 10000 `
      -dname "CN=fuuchan-lab, O=doitmyself.net, C=JP" "-storepass:env" LARGEPIC_KEYSTORE_PASSWORD "-keypass:env" LARGEPIC_KEYSTORE_PASSWORD
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $store)) { throw "キーストアを作れませんでした" }
    Write-Host "作りました。"
  }
  $env:LARGEPIC_KEYSTORE_PASSWORD = $pw
  $lines = & $keytool -list -v -keystore $store -alias $alias "-storepass:env" LARGEPIC_KEYSTORE_PASSWORD
  if ($LASTEXITCODE -ne 0) { throw "キーストアを開けません（パスワードが違う可能性）" }
  $sha = ($lines | Select-String "SHA256:" | Select-Object -First 1).Line.Trim() -replace "^SHA256:\s*", ""
  Write-Host ""
  Write-Host "キーストア: $store"
  Write-Host "SHA-256   : $sha"
  Write-Host ""
  Write-Host "次の手順: build.ps1 で AAB を作る"
  Write-Host "【重要】キーストアは、別の場所（USB・別の PC など）にも必ず控えを置き、パスワードはパスワード管理ツールに控えてください。"
} finally {
  $env:LARGEPIC_KEYSTORE_PASSWORD = $null
  $pw = $null; $pw2 = $null
}
