package il.kiryatmoshe.bikoret.sms;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** מסך מלא: מאזין ההתראות מנותק — מה קרה, מה לעשות, וכפתור לחיבור מחדש */
public class WatchActivity extends Activity {
    private final Handler h = new Handler(Looper.getMainLooper());
    private TextView title, text;
    private Button fix, open;
    private LinearLayout rootView;
    private String kind = "down";

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        int pad = dp(24);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(pad, pad, pad, pad);
        root.setBackgroundColor(0xFFB3261E);
        rootView = root;
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);

        title = new TextView(this);
        title.setTextSize(28); title.setTypeface(Typeface.DEFAULT_BOLD); title.setTextColor(Color.WHITE); title.setGravity(Gravity.CENTER);
        root.addView(title);
        text = new TextView(this);
        text.setTextSize(18); text.setTextColor(Color.WHITE); text.setGravity(Gravity.CENTER_HORIZONTAL); text.setLineSpacing(dp(3), 1f);
        text.setPadding(0, dp(20), 0, dp(20));
        root.addView(text);

        fix = new Button(this);
        fix.setTextSize(20);
        fix.setOnClickListener(v -> reconnect());
        root.addView(fix, new LinearLayout.LayoutParams(-1, -2));
        open = new Button(this);
        open.setTextSize(16);
        open.setText("פתיחת הגישה להתראות");
        open.setOnClickListener(v -> { try { startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); } catch (Exception ignored) {} });
        LinearLayout.LayoutParams op = new LinearLayout.LayoutParams(-1, -2); op.topMargin = dp(12);
        root.addView(open, op);
        Button close = new Button(this);
        close.setText("סגירה");
        close.setOnClickListener(v -> finish());
        LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(-1, -2); cp.topMargin = dp(12);
        root.addView(close, cp);
        setContentView(root);
        render(getIntent());
    }

    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); setIntent(i); render(i); }

    private void render(Intent i) {
        String k = i.getStringExtra("kind");
        kind = k == null ? "down" : k;
        title.setText("⚠ " + ListenerWatch.title(kind));
        text.setText(ListenerWatch.body(kind));
        fix.setText("חיבור מחדש");
        rootView.setBackgroundColor(0xFFB3261E);
        fix.setVisibility("off".equals(kind) ? View.GONE : View.VISIBLE);
    }

    private void reconnect() {
        WaListener.reconnect(getApplicationContext(), true);
        fix.setEnabled(false);
        fix.setText("מחבר…");
        h.postDelayed(() -> {
            if (WaListener.live != null) {
                ListenerWatch.cancel(this);
                rootView.setBackgroundColor(0xFF1B7F3B);   // חזר לעבוד — ירוק
                title.setText("✓ המאזין מחובר");
                text.setText("ההתראה הדחופה מוואטסאפ פעילה שוב.");
                fix.setVisibility(View.GONE); open.setVisibility(View.GONE);
                h.postDelayed(this::finish, 2500);
            } else {
                fix.setEnabled(true); fix.setText("חיבור מחדש");
                text.setText("לא הצלחתי לחבר אוטומטית.\n\nצריך לפתוח את הגישה להתראות, לכבות ולהדליק את \"ביקורת – קליטת SMS\", ואז לחזור לכאן.");
            }
        }, 3000);
    }

    private int dp(int v) { return (int) (v * getResources().getDisplayMetrics().density); }
}
