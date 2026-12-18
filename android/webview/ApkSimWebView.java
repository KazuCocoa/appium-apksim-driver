package io.appium.apksim;

import android.net.LocalSocket;
import android.net.LocalSocketAddress;
import android.webkit.WebView;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * Connects one test WebView to the driver's local bridge. Call attach once on the UI thread.
 * The worker handles socket I/O and posts scripts to the WebView for evaluation.
 * The driver supplies the DOM commands and interprets their results.
 */
public final class ApkSimWebView {
    private ApkSimWebView() {}

    public static void attach(WebView view) {
        attach(view, () -> {});
    }

    static void attach(WebView view, Runnable onClose) {
        String name = System.getenv("APKSIM_WEB_SOCKET");
        String token = System.getenv("APKSIM_WEB_TOKEN");
        if (name == null || token == null) return;
        new Thread(() -> {
            try (LocalSocket socket = new LocalSocket()) {
                LocalSocketAddress.Namespace namespace = name.startsWith("/")
                        ? LocalSocketAddress.Namespace.FILESYSTEM : LocalSocketAddress.Namespace.ABSTRACT;
                socket.connect(new LocalSocketAddress(name, namespace));
                BufferedReader input = new BufferedReader(new InputStreamReader(
                        socket.getInputStream(), StandardCharsets.UTF_8));
                PrintWriter output = new PrintWriter(new OutputStreamWriter(
                        socket.getOutputStream(), StandardCharsets.UTF_8), true);
                output.println(token);
                String line;
                while ((line = input.readLine()) != null) {
                    String script = line;
                    ArrayBlockingQueue<String> reply = new ArrayBlockingQueue<>(1);
                    view.post(() -> view.evaluateJavascript(script, value -> reply.offer(value == null ? "null" : value)));
                    String result = reply.poll(8, TimeUnit.SECONDS);
                    if (result == null) return;
                    output.println(result);
                }
            } catch (IOException e) {
                android.util.Log.w("ApkSimWebView", "Test connection closed", e);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } finally {
                onClose.run();
            }
        }, "ApkSimWebView").start();
    }
}
