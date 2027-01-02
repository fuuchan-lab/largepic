# Play Store 掲載情報（画像つなぎ LargePic）

Play Console にそのまま貼り付けて使います。

## 基本情報
- パッケージ名: com.fuuchanlab.largepic
- アプリの種類: アプリ ／ カテゴリ（案）: ツール ／ 無料 ／ 広告なし ／ アプリ内購入なし
- 連絡先メール: support@doitmyself.net
- プライバシー ポリシー: https://largepic.doitmyself.net/privacy.html
- ウェブサイト: https://largepic.doitmyself.net/

## 日本語

**アプリ名**（30文字まで）
画像つなぎ LargePic

**簡単な説明**（80文字まで）
スクロールした画面の録画やスクリーンショットを、1枚の大きな画像に自動でつなぎます。処理はすべて端末の中。

**詳しい説明**（4000文字まで）
画像つなぎ LargePic は、画面を録画しながら縦横にスクロールするだけで、画面に入りきらない広い範囲を、1枚の大きな画像にするアプリです。

● 使い方
1. ［録画を開始］を押して、Android の確認画面で許可する
2. つなげたい画面を、ゆっくりスクロールする
3. 通知の［停止して取り込む］を押すと、自動でつながる

スクリーンショットや、録画済みの動画からも作れます。

● 主な機能
・縦・横・ジグザグのスクロールに対応
・足りない部分を、あとから追加の録画で埋められる
・動かないボタンや目印を、写らないように除ける
・四角・丸の切り抜き
・とても大きな画像は、画質そのままで分割保存
・保存した大きな画像を、拡大縮小して見られるビューア
・作業は自動で保存。続きから再開できる

● プライバシー
・録画も画像も、端末の中だけで処理します。外へ出るのは、利用者が［共有］を押した時だけです
・音声は録音しません
・ログイン不要、広告なし

● ご注意
・拡大・縮小・回転をした所は、つながりません
・録画中は、通知なども映ります。見せたくないものが出ないようにしてください
・地図などの画面には、それぞれのサービスの利用規約と著作権があります。認められた範囲で使ってください
・画面の録画を禁じているアプリは、黒く映ります

## English

**App name**
LargePic - Screen Stitcher

**Short description**
Joins scrolling screen recordings or screenshots into one large image on device.

**Full description**
LargePic turns an area too big for your screen into one large image. Just record the screen while you scroll.

● How to use
1. Tap the record button and allow it on Android's confirmation screen
2. Scroll slowly over what you want to capture
3. Tap the stop button in the notification, and the pieces are joined automatically

You can also start from screenshots or an existing video.

● Features
- Scroll vertically, horizontally or in a zigzag
- Fill missing parts later with another recording
- Leave out buttons and markers that stay in place
- Crop to a rectangle or a circle
- Save very large images in tiles at full quality
- A viewer to zoom around large images you saved
- Work is saved automatically so you can resume

● Privacy
- Recordings and images are processed only on your device. They leave it only when you tap Share
- No sound is recorded
- No sign-in, no ads

● Please note
- Parts where you zoomed or rotated cannot be joined
- Notifications are recorded too. Keep private things off the screen
- Maps and other content are subject to the terms and copyright of each service. Use the app only as they permit
- Apps that block screen recording appear black

The app's screens are in Japanese.

## 画像
- アプリアイコン（512×512）: `../../resources/store/play-icon-512.png`
- フィーチャーグラフィック（1024×500）: `../../resources/store/feature-graphic-1024x500.png`（日英共通）
- スマートフォンのスクリーンショット（1080×1920）:
- `screenshot-ja-1-start.png`（最初の画面）／ `screenshot-ja-2-record.png`（録画の手順）／ `screenshot-ja-3-result.png`（つながった画像）／ `screenshot-ja-4-save.png`（保存）
  - 写っている地図は、この資料のために描いた架空の町（実在の地図ではない）

## Play Console で答える項目（案。画面の説明を読んで最終判断する）
- 対象年齢: **13歳以上** だけを選ぶ（13歳未満を含めると「ファミリー ポリシー」の対象になり、要件が増える）
- データ セーフティ: 収集なし・共有なし（録画と画像は端末の中だけ。利用者が自分で「共有」した時は、申告の対象外）。通信は暗号化している
- アプリのアクセス権: すべての機能がログインなしで使える
- コンテンツのレーティング: 暴力・性的な内容・利用者どうしのやり取りはない

## フォアグラウンド サービスの申告（アプリのコンテンツ → フォアグラウンド サービスの権限）

- 種類: **メディア プロジェクション**（`FOREGROUND_SERVICE_MEDIA_PROJECTION`）
- 使いみち: 画面の録画（MediaProjection API を使ったコンテンツの録画）

**機能の説明（日本語）**
利用者が［録画を開始］を押し、Android の画面録画の確認画面で許可した時だけ、画面を録画します。利用者はほかのアプリに切り替えてスクロールし、その録画から、本アプリが1枚の大きな画像を作ります。録画中は通知を出し続け、［停止して取り込む］でいつでも止められます。音声は録音せず、録画は端末の外へ送りません。

**途中で止まる・後回しにされる時の影響（日本語）**
利用者がほかのアプリを操作している間に録画するので、サービスが止まると録画が途中で切れ、画像を作れません。後回しにされると、利用者がスクロールした所が録画されません。

**Description (English)**
The app records the screen only after the user taps the record button and accepts Android's screen capture confirmation. The user then switches to another app and scrolls; LargePic builds one large image from that recording. An ongoing notification is shown the whole time with an action to stop. No audio is recorded and the recording never leaves the device.

**User impact if deferred or interrupted (English)**
The recording happens while the user is operating another app. If the service is interrupted, the recording is cut off and the image cannot be created. If it is deferred, the part the user scrolled through is not captured.

**動画に映すもの**（実機で撮り、限定公開の YouTube などのリンクを貼る）
1. アプリを開き、［動画を取り込む］→［● 録画を開始］を押す
2. Android の確認画面で許可する
3. ほかのアプリに切り替えてスクロールする（自分の写真やホーム画面など、権利の問題がない画面にする）
4. 通知を開き、［停止して取り込む］を押す
5. アプリに戻り、つながった画像が出る
- 政府のアプリ: いいえ ／ 金融取引の機能: なし ／ ニュース アプリ: いいえ
