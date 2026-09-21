package com.kodkopru.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private String pendingShareText = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SunShareNativePlugin.class);
        super.onCreate(savedInstanceState);
        requestRuntimePerms();
        handleIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleIntent(intent);
    }

    private void requestRuntimePerms() {
        java.util.ArrayList<String> needed = new java.util.ArrayList<>();
        String[] perms = new String[] {
            Manifest.permission.RECORD_AUDIO,
            Manifest.permission.CAMERA
        };
        for (String p : perms) {
            if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                needed.add(p);
            }
        }
        if (Build.VERSION.SDK_INT >= 33) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS);
            }
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), 42);
        }
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text != null && !text.trim().isEmpty()) {
                pendingShareText = text.trim();
                deliverText();
            }
        }
    }

    private void deliverText() {
        if (pendingShareText == null || getBridge() == null || getBridge().getWebView() == null) return;
        final String text = pendingShareText;
        getBridge().getWebView().postDelayed(() -> {
            String escaped = text
                .replace("\\", "\\\\")
                .replace("`", "\\`")
                .replace("$", "\\$");
            getBridge().getWebView().evaluateJavascript(
                "window.sunshareInboundText = `" + escaped + "`;" +
                "window.dispatchEvent(new Event('sunshare-inbound'));",
                null
            );
        }, 900);
    }
}
