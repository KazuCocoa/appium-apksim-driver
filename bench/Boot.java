package dev.example.simcheck;
import android.app.Instrumentation;
import android.content.Intent;
import org.junit.runner.notification.RunListener;
import org.junit.runner.Description;

public class Boot extends RunListener {
    @Override public void testStarted(Description test) throws Exception {
        System.err.println("BOOT starting");
        try {
            Instrumentation i=(Instrumentation)Class.forName("androidx.test.platform.app.InstrumentationRegistry").getMethod("getInstrumentation").invoke(null);
            Intent intent=new Intent().setClassName(i.getTargetContext(), "dev.example.simcheck.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            android.app.Activity a=i.startActivitySync(intent);
            i.waitForIdleSync();
            System.err.println("BOOT activity="+a.getComponentName());
        } catch(Throwable t) { t.printStackTrace(); throw new RuntimeException(t); }
    }
}
