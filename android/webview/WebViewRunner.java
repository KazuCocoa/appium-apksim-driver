package io.appium.apksim;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Starts the target activity and attaches ApkSimWebView to its first JavaScript-enabled
 * WebView. Finishes instrumentation when the activity ends or the bridge closes.
 * Sign this test APK with the same key as the application under test.
 */
public final class WebViewRunner extends Instrumentation {
    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        String expected = arguments.getString("appPackage");
        if (expected == null || !expected.equals(getTargetContext().getPackageName())) {
            throw new IllegalArgumentException("Unexpected target package");
        }
        start();
    }

    @Override public void onStart() {
        Intent intent = getTargetContext().getPackageManager()
                .getLaunchIntentForPackage(getTargetContext().getPackageName());
        if (intent == null) throw new IllegalStateException("No launcher activity");
        Activity activity = startActivitySync(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        AtomicBoolean attached = new AtomicBoolean();
        AtomicBoolean closed = new AtomicBoolean();
        for (int attempt = 0; attempt < 150 && !attached.get(); attempt++) {
            runOnMainSync(() -> {
                WebView view = firstWebView(activity.getWindow().getDecorView());
                if (view != null && view.getSettings().getJavaScriptEnabled()) {
                    ApkSimWebView.attach(view, () -> closed.set(true));
                    attached.set(true);
                }
            });
            SystemClock.sleep(100);
        }
        if (!attached.get()) throw new IllegalStateException("No JavaScript-enabled WebView in launcher");
        while (!closed.get() && !activity.isFinishing() && !activity.isDestroyed()) SystemClock.sleep(250);
        finish(Activity.RESULT_OK, new Bundle());
    }

    private static WebView firstWebView(View view) {
        if (view instanceof WebView) return (WebView) view;
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) {
                WebView match = firstWebView(group.getChildAt(i));
                if (match != null) return match;
            }
        }
        return null;
    }
}
