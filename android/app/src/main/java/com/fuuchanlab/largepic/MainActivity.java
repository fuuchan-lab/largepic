package com.fuuchanlab.largepic;

import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Bundle;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

public class MainActivity extends BridgeActivity {
    private LiveSiteClient client;
    private String fileScript;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ScreenRecorderPlugin.class);
        registerPlugin(NativeFilesPlugin.class);
        super.onCreate(savedInstanceState);

        // 画面はいつも濃い色なので、時計やナビゲーションバーの下もそろえる
        getWindow().setBackgroundDrawable(new ColorDrawable(Color.rgb(0x14, 0x17, 0x1b)));
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(false);
        bars.setAppearanceLightNavigationBars(false);

        if (bridge != null) {   // WebView がない端末では null
            client = new LiveSiteClient(this, bridge);
            bridge.setWebViewClient(client);
            client.open();
        }
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                // 作業中の画面を閉じずに、ホームへ戻る
                if (bridge != null && bridge.getWebView().canGoBack()) bridge.getWebView().goBack();
                else moveTaskToBack(true);
            }
        });
        handleStopIntent(getIntent());
    }

    @Override
    public void onDestroy() {
        if (client != null) client.close();
        super.onDestroy();
    }

    /** 保存・共有を使えるようにする（res/raw/native_files.js） */
    void addFileSupport(WebView web) {
        if (fileScript == null) {
            try (InputStream in = getResources().openRawResource(R.raw.native_files)) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                fileScript = out.toString("UTF-8");
            } catch (IOException e) {
                throw new IllegalStateException(e);
            }
        }
        web.evaluateJavascript(fileScript, null);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleStopIntent(intent);
    }

    // 通知の［停止して取り込む］から起動されたら録画を止める
    private void handleStopIntent(Intent intent) {
        if (intent != null && ScreenRecordService.ACTION_STOP.equals(intent.getAction())) {
            ScreenRecordService.requestStop(this);
            intent.setAction(Intent.ACTION_MAIN);
        }
    }
}
