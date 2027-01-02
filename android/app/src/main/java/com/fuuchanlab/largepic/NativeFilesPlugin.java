package com.fuuchanlab.largepic;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.UUID;

/**
 * できたファイルの保存と共有（呼ぶ側は res/raw/native_files.js）。
 *   begin({ name, mime, share }) → { id } ／ append({ id, data（base64）}) ／ finish({ id }) ／ abort({ id })
 * 保存先は「ダウンロード」の中の LargePic（許可はいらない）。Android 9 以前はここに許可なしで書けないので、共有の画面で保存先を選んでもらう。
 */
@CapacitorPlugin(name = "NativeFiles")
public class NativeFilesPlugin extends Plugin {
    private String id;
    private OutputStream out;
    private Uri uri;
    private String mime;
    private boolean share;

    @PluginMethod
    public void begin(PluginCall call) {
        discard();
        String name = new File(call.getString("name", "LargePic")).getName();
        mime = call.getString("mime", "application/octet-stream");
        share = Build.VERSION.SDK_INT < 29 || call.getBoolean("share", false);
        try {
            if (share || Build.VERSION.SDK_INT < 29) {
                File dir = new File(getContext().getCacheDir(), "share");
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) f.delete();
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("mkdirs");
                File file = new File(dir, name);
                out = new FileOutputStream(file);
                uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            } else {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/LargePic");
                v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                uri = resolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                out = uri == null ? null : resolver().openOutputStream(uri);
                if (out == null) throw new IOException("MediaStore");
            }
        } catch (IOException | RuntimeException e) {
            discard();
            call.reject(String.valueOf(e.getMessage()));
            return;
        }
        id = UUID.randomUUID().toString();
        JSObject ret = new JSObject();
        ret.put("id", id);
        call.resolve(ret);
    }

    @PluginMethod
    public void append(PluginCall call) {
        if (stale(call)) return;
        try {
            out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            call.resolve();
        } catch (IOException | RuntimeException e) {
            discard();
            call.reject(String.valueOf(e.getMessage()));   // 空き容量が足りない時など
        }
    }

    @PluginMethod
    public void finish(PluginCall call) {
        if (stale(call)) return;
        try {
            out.close();
            out = null;
            if (share || Build.VERSION.SDK_INT < 29) {
                openShare();
            } else {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver().update(uri, v, null, null);
                getActivity().runOnUiThread(() -> Toast.makeText(getContext(), R.string.saved, Toast.LENGTH_LONG).show());
            }
            id = null;
            uri = null;
            call.resolve();
        } catch (IOException | RuntimeException e) {
            discard();
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void abort(PluginCall call) {
        if (stale(call)) return;
        discard();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        discard();
    }

    private void openShare() throws ActivityNotFoundException {
        Intent send = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newRawUri(null, uri));
        getActivity().startActivity(Intent.createChooser(send, null));
    }

    private boolean stale(PluginCall call) {
        if (out != null && id != null && id.equals(call.getString("id"))) return false;
        call.reject("expired");
        return true;
    }

    /** 書きかけを片付ける */
    private void discard() {
        if (out != null) try { out.close(); } catch (IOException ignored) { }
        if (uri != null && !share) try { resolver().delete(uri, null, null); } catch (RuntimeException ignored) { }
        out = null;
        uri = null;
        id = null;
    }

    private ContentResolver resolver() {
        Context c = getContext();
        return c.getContentResolver();
    }
}
