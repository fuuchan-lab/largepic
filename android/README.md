# 画像つなぎ LargePic Android アプリ

Capacitor 7 のアプリです。公開中のサイト（https://largepic.doitmyself.net/）の最新版を開き、画面の録画・ファイルの保存・共有を Android の機能で行います。

## いつも最新になる仕組み（`LiveSiteClient`）

- **つながる時**: 開くたびに、サイトのファイルをすべて最新で読み込みます。サイトを公開するだけで、アプリも新しくなります。使っている途中に公開された時は、サイトの `appver.js` が切り替えます
- **つながらない時**（圏外、10秒待っても開けない、サーバーの不調、Wi-Fi のログイン画面）: アプリに入っている `www/` の写しを開きます。圏外のまま開いた時は、次にアプリを起動し直した時に最新になります
- **作業中の画像**: どちらも同じ `https://largepic.doitmyself.net` として動くので、そのまま続きます（`capacitor.config.json` の `server.hostname`）
- **ネイティブの機能を使えるのは、このサイトのページだけ**です。ほかのサイトは、アプリの中では開かず、外のブラウザーで開きます。**`server.allowNavigation` にほかのサイトを足さないでください**（足したサイトからも録画や保存を呼べてしまいます）

### この方法にした理由

| 方法 | 結論 |
|---|---|
| Capacitor の `server.url` にサイトを書く | 使わない。開発中の自動読み込みのための設定で、圏外では別の origin のエラー画面になり、作業中の画像を開けない |
| `www/` を入れるだけ | 使わない。公開のたびに Play へ出し直しが要る |
| ファイルを落として入れ替える（ライブアップデート） | 使わない。仕組みが増え、途中で失敗した時の後始末も要る |
| **同じホスト名で、ネット優先・だめなら入っている版**（これ） | 圏外でも開け、作業も続く。Capacitor の中身は変えていない |

アプリの出し直しが要るのは、`android/` や `capacitor.config.json` を変えた時と、Google が対象 API の引き上げを求めた時だけです。`www/js/native.js` が呼ぶ機能を増やす時は、古いアプリでも動くように書いてください。

## 中身

| ファイル | 役目 |
|---|---|
| `MainActivity` | 起動、「戻る」、通知からの停止 |
| `LiveSiteClient` | 上の、最新版と入っている版の切り替え |
| `ScreenRecorderPlugin` / `ScreenRecordService` | 画面の録画（MediaProjection と前面サービス） |
| `NativeFilesPlugin` / `res/raw/native_files.js` | 保存（「ダウンロード」の LargePic）と共有。WebView にはどちらもないため。Android 9 以前の保存は、共有の画面で送り先を選ぶ |

| 項目 | 値 | 場所 |
|---|---|---|
| アプリ ID | `com.fuuchanlab.largepic`（Play に出すと変えられない） | `app/build.gradle`、`capacitor.config.json` |
| 対象 / 最低 | Android 16（API 36） / Android 6（API 23） | `variables.gradle` |
| アプリの番号 | `appVersionCode`（Play に送るたびに +1） | `gradle.properties` |
| 表示する版番号 | サイトの `www/index.html` の `data-version` と同じ（自動） | `app/build.gradle` |
| 権限 | INTERNET、FOREGROUND_SERVICE、FOREGROUND_SERVICE_MEDIA_PROJECTION、POST_NOTIFICATIONS（録画中の通知） | `app/src/main/AndroidManifest.xml` |

## 作る（自分の PowerShell で。パスワードは画面で直接入力する）

Node.js 20 以上、JDK 21、Android SDK（API 36）が必要です（Android Studio を入れれば、JDK と SDK はそろいます）。

1. **署名鍵を作る**（初回だけ）
   ```powershell
   powershell -ExecutionPolicy Bypass -File android\make-keystore.ps1
   ```
   鍵は `%USERPROFILE%\.bubblewrap\keys\largepic-upload.keystore`（別名 `largepic`）にできます。**Git に入れません**。なくさないよう、別の場所にも控えてください。
2. **AAB を作る**
   ```powershell
   powershell -ExecutionPolicy Bypass -File android\build.ps1
   ```
   できるもの: `android/app/build/outputs/bundle/release/app-release.aab`（Play に出す）、`…/outputs/apk/release/app-release.apk`（実機で試す）。

Android Studio や Mac・Linux では、次を実行します。鍵がなければ署名なしでできます。
```
npm ci && npx cap sync android
cd android
./gradlew assembleDebug                 # 試し用 APK（署名は試し用）
./gradlew lintRelease bundleRelease     # Play に出す .aab
```
この時の署名は、`android/keystore.properties`（Git では無視）に `storeFile` `storePassword` `keyAlias` `keyPassword` を書くと付きます。

## 公開の手順

1. Play Console でアプリを作る（無料／アプリ）。
2. 上の手順で鍵と `.aab` を作り、**内部テスト**に送る。
3. 実機で確かめる:
   - 録画 → ほかのアプリでスクロール → 通知の［停止して取り込む］→ つながる
   - ［保存］で「ダウンロード」の LargePic に入る。［共有］で送り先が出る
   - 機内モードで起動し直しても開け、作業の続きが残っている
   - サイトを公開し直した後に起動すると、下の版番号が新しくなる
   - 時計やナビゲーションバーと、画面のボタンが重ならない
4. `store/listing.md` の文章と画像で、ストアの掲載情報・データ セーフティ・対象年齢・**フォアグラウンド サービスの申告**（実機で撮った動画のリンクが必要）を入れる。プライバシーポリシーは https://largepic.doitmyself.net/privacy.html 。
5. 2023年11月13日より後に作った個人のアカウントは、**12人以上が14日間続けて参加するクローズドテスト**のあとに、製品版の申請ができる。

## 新しい版を出す時
`gradle.properties` の `appVersionCode` を 1 増やして、`build.ps1` を実行する。
