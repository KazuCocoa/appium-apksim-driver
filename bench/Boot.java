package dev.example.simcheck;
import android.app.Instrumentation;
import android.content.Intent;
import org.junit.runner.notification.RunListener;
import org.junit.runner.Description;

public class Boot extends RunListener {
    @Override public void testStarted(Description test) throws Exception {
        System.err.println("BOOT starting");
        try {
            Class<?> registry = Class.forName("androidx.test.platform.app.InstrumentationRegistry");
            android.os.Bundle args = (android.os.Bundle) registry.getMethod("getArguments").invoke(null);
            if (args.containsKey("benchPort")) {
                int port = Integer.parseInt(args.getString("benchPort"));
                Class<?> config = Class.forName("io.appium.uiautomator2.server.ServerConfig");
                config.getMethod("setServerPort", int.class).invoke(null, port);
                config.getMethod("setMjpegServerPort", int.class).invoke(null, port + 100);
            }
            Instrumentation i = (Instrumentation) registry.getMethod("getInstrumentation").invoke(null);
            Intent intent=new Intent().setClassName(i.getTargetContext(), "dev.example.simcheck.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            android.app.Activity a=i.startActivitySync(intent);
            i.waitForIdleSync();
            System.err.println("BOOT activity="+a.getComponentName());
        } catch(Throwable t) { t.printStackTrace(); throw new RuntimeException(t); }
    }
}
