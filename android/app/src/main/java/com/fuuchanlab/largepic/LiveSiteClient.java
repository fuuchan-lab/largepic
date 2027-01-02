package com.fuuchanlab.largepic;

import android.net.Uri;
import android.net.http.SslError;
import android.os.Handler;
import android.os.Looper;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.webkit.WebViewFeature;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/**
 * 公開中のサイトの最新版を開き、つながらない時は、アプリに入っている版（www/ の写し）を開く。
 * どちらも同じ origin（capacitor.config.json の server.hostname）なので、作業中の画像（IndexedDB）はそのまま続く。
 * 1回の表示の中で新旧のファイルが混ざらないように、切り替えはページごとに行う。
 */
class LiveSiteClient extends BridgeWebViewClient {
    private static final long TIMEOUT = 10_000;

    private final MainActivity activity;
    private final Bridge bridge;
    private final Uri home;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable giveUp = this::useBundled;
    private volatile boolean bundled;
    private boolean finished;

    LiveSiteClient(MainActivity activity, Bridge bridge) {
        super(bridge);
        this.activity = activity;
        this.bridge = bridge;
        home = Uri.parse(bridge.getAppUrl());
        // 古い WebView では、外から読んだページに Capacitor のつなぎを入れられないので、入っている版だけを使う
        bundled = !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT);
    }

    void open() {
        WebView web = bridge.getWebView();
        // サーバーの版は10分まで端末に残せる設定なので、残りを使わず、いつも全部のファイルを最新でそろえる
        web.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
        handler.removeCallbacks(giveUp);
        if (!bundled) handler.postDelayed(giveUp, TIMEOUT);
        web.loadUrl(home.toString());
    }

    void close() {
        handler.removeCallbacks(giveUp);
    }

    private boolean isOwn(Uri url) {
        return home.getScheme().equals(url.getScheme()) && home.getEncodedAuthority().equals(url.getEncodedAuthority());
    }

    /** 録画ファイルの受け渡し（/_capacitor_file_ など）は、いつも端末の中から返す */
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri url = request.getUrl();
        String path = url.getPath();
        boolean live = !bundled && isOwn(url) && (path == null || !path.startsWith("/_capacitor_"));
        return live ? null : super.shouldInterceptRequest(view, request);
    }

    private void useBundled() {
        if (bundled) return;
        bundled = true;
        handler.post(this::open);
    }

    /** ページそのもの、または表示し終える前の部品が取れなかった時だけ切り替える（使っている途中の通信の失敗では切り替えない） */
    private boolean breaksPage(WebResourceRequest request) {
        if (bundled || !isOwn(request.getUrl())) return false;
        if (request.isForMainFrame()) return true;
        String path = String.valueOf(request.getUrl().getPath());
        return !finished && (path.endsWith(".js") || path.endsWith(".css"));
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (breaksPage(request)) useBundled();
        else super.onReceivedError(view, request, error);
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
        if (breaksPage(request)) useBundled();
        else super.onReceivedHttpError(view, request, response);
    }

    /** 店や駅の Wi-Fi のログイン画面などで証明書が合わない時。決して続けない */
    @Override
    public void onReceivedSslError(WebView view, SslErrorHandler ssl, SslError error) {
        ssl.cancel();
        if (!finished && isOwn(Uri.parse(error.getUrl()))) useBundled();
    }

    @Override
    public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
        finished = false;
        super.onPageStarted(view, url, favicon);
    }

    @Override
    public void onPageFinished(WebView view, String url) {
        super.onPageFinished(view, url);
        finished = true;
        handler.removeCallbacks(giveUp);
        if (isOwn(Uri.parse(url))) activity.addFileSupport(view);
    }

    /** 裏にいる間にページの処理が止められても、アプリごと落とさない（録画中のサービスも一緒に止まってしまうため） */
    @Override
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        activity.recreate();
        return true;
    }
}
