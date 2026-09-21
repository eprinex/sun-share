package com.kodkopru.app;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.PermissionState;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Iterator;

@CapacitorPlugin(
    name = "SunShareNative",
    permissions = {
        @Permission(
            alias = "mic",
            strings = { Manifest.permission.RECORD_AUDIO }
        ),
        @Permission(
            alias = "camera",
            strings = { Manifest.permission.CAMERA }
        )
    }
)
public class SunShareNativePlugin extends Plugin {

    @PluginMethod
    public void requestMic(PluginCall call) {
        if (getPermissionState("mic") == PermissionState.GRANTED) {
            call.resolve();
            return;
        }
        requestPermissionForAlias("mic", call, "onMic");
    }

    @PermissionCallback
    private void onMic(PluginCall call) {
        if (getPermissionState("mic") == PermissionState.GRANTED) {
            call.resolve();
        } else {
            call.reject("Mikrofon izni verilmedi");
        }
    }

    @PluginMethod
    public void requestCamera(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            call.resolve();
            return;
        }
        requestPermissionForAlias("camera", call, "onCamera");
    }

    @PermissionCallback
    private void onCamera(PluginCall call) {
        if (getPermissionState("camera") == PermissionState.GRANTED) {
            call.resolve();
        } else {
            call.reject("Kamera izni verilmedi");
        }
    }

    @PluginMethod
    public void readClipboard(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            ClipboardManager cm =
                (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null && cm.hasPrimaryClip()) {
                ClipData clip = cm.getPrimaryClip();
                if (clip != null && clip.getItemCount() > 0) {
                    CharSequence text = clip.getItemAt(0).coerceToText(getContext());
                    ret.put("text", text != null ? text.toString() : "");
                    call.resolve(ret);
                    return;
                }
            }
        } catch (Exception ignored) {
            /* fall through */
        }
        ret.put("text", "");
        call.resolve(ret);
    }

    @PluginMethod
    public void writeClipboard(PluginCall call) {
        String text = call.getString("text", "");
        ClipboardManager cm =
            (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm != null) {
            cm.setPrimaryClip(ClipData.newPlainText("SunShare", text == null ? "" : text));
        }
        call.resolve();
    }

    /**
     * Native document picker — returns content:// URIs so uploadUri can stream
     * binary without CapacitorHttp base64 (the ~1.5 MB/s ceiling).
     */
    @PluginMethod
    public void pickFiles(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        );
        startActivityForResult(call, intent, "pickResult");
    }

    @ActivityCallback
    private void pickResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("İptal");
            return;
        }
        Intent data = result.getData();
        JSArray files = new JSArray();
        ContentResolver resolver = getContext().getContentResolver();
        try {
            if (data.getClipData() != null) {
                ClipData clip = data.getClipData();
                for (int i = 0; i < clip.getItemCount(); i++) {
                    Uri uri = clip.getItemAt(i).getUri();
                    takePersistable(resolver, uri);
                    JSObject meta = describeUri(resolver, uri);
                    if (meta != null) files.put(meta);
                }
            } else if (data.getData() != null) {
                Uri uri = data.getData();
                takePersistable(resolver, uri);
                JSObject meta = describeUri(resolver, uri);
                if (meta != null) files.put(meta);
            }
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "Dosya seçilemedi");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("files", files);
        call.resolve(ret);
    }

    private void takePersistable(ContentResolver resolver, Uri uri) {
        try {
            resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (SecurityException ignored) {
            /* some providers disallow persistable grants */
        }
    }

    private JSObject describeUri(ContentResolver resolver, Uri uri) {
        String name = "dosya";
        long size = -1;
        String mime = resolver.getType(uri);
        try (Cursor c = resolver.query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int nameIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int sizeIdx = c.getColumnIndex(OpenableColumns.SIZE);
                if (nameIdx >= 0) name = c.getString(nameIdx);
                if (sizeIdx >= 0 && !c.isNull(sizeIdx)) size = c.getLong(sizeIdx);
            }
        } catch (Exception ignored) {
            /* fall through */
        }
        if (mime == null || mime.isEmpty()) {
            String ext = MimeTypeMap.getFileExtensionFromUrl(name);
            mime =
                ext != null
                    ? MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
                    : "application/octet-stream";
        }
        if (mime == null) mime = "application/octet-stream";
        JSObject meta = new JSObject();
        meta.put("uri", uri.toString());
        meta.put("name", name != null ? name : "dosya");
        meta.put("mime", mime);
        meta.put("size", size);
        return meta;
    }

    /**
     * Stream a content:// (or file://) URI to a LAN PUT URL as raw octets.
     * Avoids CapacitorHttp's FileReader→base64 bridge.
     */
    @PluginMethod
    public void uploadUri(PluginCall call) {
        String uriStr = call.getString("uri");
        String url = call.getString("url");
        if (uriStr == null || uriStr.isEmpty() || url == null || url.isEmpty()) {
            call.reject("uri ve url gerekli");
            return;
        }
        JSObject headers = call.getObject("headers", new JSObject());
        String mime = call.getString("mime", "application/octet-stream");
        long knownSize = call.getLong("size", -1L);

        bridge.execute(
            () -> {
                HttpURLConnection conn = null;
                try {
                    Uri uri = Uri.parse(uriStr);
                    ContentResolver resolver = getContext().getContentResolver();
                    long total = knownSize;
                    if (total < 0) {
                        try (Cursor c = resolver.query(uri, null, null, null, null)) {
                            if (c != null && c.moveToFirst()) {
                                int sizeIdx = c.getColumnIndex(OpenableColumns.SIZE);
                                if (sizeIdx >= 0 && !c.isNull(sizeIdx)) total = c.getLong(sizeIdx);
                            }
                        }
                    }

                    conn = (HttpURLConnection) new URL(url).openConnection();
                    conn.setConnectTimeout(30_000);
                    conn.setReadTimeout(600_000);
                    conn.setDoOutput(true);
                    conn.setRequestMethod("PUT");
                    conn.setRequestProperty("Content-Type", mime != null ? mime : "application/octet-stream");
                    if (headers != null) {
                        Iterator<String> keys = headers.keys();
                        while (keys.hasNext()) {
                            String key = keys.next();
                            Object val = headers.get(key);
                            if (val != null) conn.setRequestProperty(key, String.valueOf(val));
                        }
                    }
                    if (total >= 0) {
                        conn.setFixedLengthStreamingMode(total);
                    } else {
                        conn.setChunkedStreamingMode(256 * 1024);
                    }

                    long sent = 0;
                    long lastEmit = 0;
                    try (InputStream in = resolver.openInputStream(uri);
                        OutputStream out = conn.getOutputStream()) {
                        if (in == null) throw new IllegalStateException("Dosya açılamadı");
                        byte[] buf = new byte[256 * 1024];
                        int n;
                        while ((n = in.read(buf)) >= 0) {
                            out.write(buf, 0, n);
                            sent += n;
                            if (sent - lastEmit >= 512 * 1024 || (total > 0 && sent >= total)) {
                                lastEmit = sent;
                                JSObject progress = new JSObject();
                                progress.put("sent", sent);
                                progress.put("total", total);
                                notifyListeners("uploadProgress", progress);
                            }
                        }
                        out.flush();
                    }

                    int code = conn.getResponseCode();
                    if (code < 200 || code >= 300) {
                        call.reject("Yükleme hatası HTTP " + code);
                        return;
                    }
                    JSObject ret = new JSObject();
                    ret.put("bytes", sent);
                    ret.put("status", code);
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject(e.getMessage() != null ? e.getMessage() : "Yükleme başarısız");
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        );
    }
}
