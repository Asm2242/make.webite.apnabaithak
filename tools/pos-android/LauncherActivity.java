package in.asmtechnologies.pos;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.pm.ResolveInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.RemoteException;
import android.support.customtabs.ICustomTabsCallback;
import android.support.customtabs.ICustomTabsService;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

public final class LauncherActivity extends Activity {
    private static final Uri POS = Uri.parse("https://pos.asmtechnologies.in/studio/pos/?desktop=1");
    private static final String TABS_SERVICE = "android.support.customtabs.action.CustomTabsService";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView status;
    private Button open;
    private String browser;
    private boolean bound;
    private boolean starting;

    private final ICustomTabsCallback session = new ICustomTabsCallback.Stub() {
        public void onNavigationEvent(int event, Bundle extras) {}
        public void extraCallback(String name, Bundle extras) {}
        public Bundle extraCallbackWithResult(String name, Bundle extras) { return null; }
        public void onMessageChannelReady(Bundle extras) {}
        public void onPostMessage(String message, Bundle extras) {}
        public void onRelationshipValidationResult(int relation, Uri origin, boolean success, Bundle extras) {}
        public void onActivityResized(int height, int width, Bundle extras) {}
        public void onWarmupCompleted(Bundle extras) {}
        public void onActivityLayout(int left, int top, int right, int bottom, int state, Bundle extras) {}
        public void onMinimized(Bundle extras) {}
        public void onUnminimized(Bundle extras) {}
    };

    private final Runnable browserFallback = new Runnable() {
        @Override public void run() { launch(false); }
    };
    private final ServiceConnection connection = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder binder) {
            if (!starting) return;
            final ICustomTabsService service = ICustomTabsService.Stub.asInterface(binder);
            new Thread(new Runnable() {
                @Override public void run() {
                    boolean trusted = false;
                    try {
                        service.warmup(0L);
                        trusted = service.newSession(session);
                    } catch (RemoteException ignored) {}
                    final boolean launchTrusted = trusted;
                    handler.post(new Runnable() {
                        @Override public void run() { launch(launchTrusted); }
                    });
                }
            }, "asms-pos-browser").start();
        }
        @Override public void onServiceDisconnected(ComponentName name) {
            if (starting) launch(false);
        }
    };

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        final LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        int padding = (int) (24 * getResources().getDisplayMetrics().density);
        panel.setPadding(padding, padding, padding, padding);
        panel.setBackgroundColor(Color.rgb(242, 245, 252));
        final TextView title = new TextView(this);
        title.setText("ASMs POS");
        title.setTextColor(Color.rgb(17, 22, 46));
        title.setTextSize(28);
        status = new TextView(this);
        status.setGravity(Gravity.CENTER);
        status.setText("Open your billing counter");
        open = new Button(this);
        open.setText("Open ASMs POS");
        open.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View view) { startCounter(); }
        });
        panel.addView(title);
        panel.addView(status);
        panel.addView(open);
        setContentView(panel);
        if (saved == null) startCounter();
    }

    private void startCounter() {
        if (starting) return;
        if (bound) { unbindService(connection); bound = false; }
        starting = true;
        open.setEnabled(false);
        status.setText("Opening your counter…");
        final ResolveInfo preferred = getPackageManager().resolveActivity(new Intent(Intent.ACTION_VIEW, POS), 0);
        browser = null;
        final String[] candidates = {
            preferred == null || preferred.activityInfo == null ? null : preferred.activityInfo.packageName,
            "com.android.chrome", "com.chrome.beta", "com.chrome.dev", "com.microsoft.emmx"
        };
        for (String candidate : candidates) {
            if (candidate == null) continue;
            final Intent service = new Intent(TABS_SERVICE).setPackage(candidate);
            if (getPackageManager().resolveService(service, 0) == null) continue;
            browser = candidate;
            try {
                bound = bindService(service, connection, BIND_AUTO_CREATE);
                if (bound) break;
            } catch (SecurityException ignored) {}
        }
        if (bound) handler.postDelayed(browserFallback, 1800);
        else launch(false);
    }

    private void launch(boolean trusted) {
        if (!starting || isFinishing() || isDestroyed()) return;
        starting = false;
        handler.removeCallbacks(browserFallback);
        open.setEnabled(true);
        final Intent intent = new Intent(Intent.ACTION_VIEW, POS);
        if (browser != null) intent.setPackage(browser);
        if (trusted) {
            final Bundle options = new Bundle();
            options.putBinder("android.support.customtabs.extra.SESSION", session.asBinder());
            intent.putExtras(options);
            intent.putExtra("android.support.customtabs.extra.LAUNCH_AS_TRUSTED_WEB_ACTIVITY", true);
        }
        try {
            startActivity(intent);
            status.setText("Your counter opens in your browser profile.");
        } catch (ActivityNotFoundException failure) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, POS));
                status.setText("Your counter opens in your browser profile.");
            } catch (ActivityNotFoundException unavailable) {
                status.setText("Install a browser such as Chrome to open ASMs POS.");
            }
        }
    }

    @Override public void onDestroy() {
        handler.removeCallbacks(browserFallback);
        if (bound) unbindService(connection);
        super.onDestroy();
    }
}
