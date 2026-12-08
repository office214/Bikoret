package il.kiryatmoshe.bikoret.sms;

import android.animation.ArgbEvaluator;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

/** המסך של "איפה הביקורת": נדלק גם על מסך נעול, מהבהב בחרדל, משולש אזהרה ומתחתיו הטקסט שנשלח בקבוצה */
public class AlertActivity extends Activity {
    private static final int MUSTARD = 0xFFF2D16B, MUSTARD_DEEP = 0xFFE1AD01, DARK = 0xFF2A2208;
    private LinearLayout root;
    private TextView textView, senderView, title;
    private ValueAnimator flash;
    private final Handler h = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        int pad = dp(24);
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setPadding(pad, pad, pad, pad);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);

        title = new TextView(this);
        title.setText(GroupAlert.group(this));
        title.setTextSize(22);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setTextColor(DARK);
        title.setGravity(Gravity.CENTER);
        root.addView(title);

        View tri = new Triangle(this);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(dp(170), dp(150));
        tp.topMargin = dp(18); tp.bottomMargin = dp(18);
        root.addView(tri, tp);

        textView = new TextView(this);
        textView.setTextSize(34);
        textView.setTypeface(Typeface.DEFAULT_BOLD);
        textView.setTextColor(Color.BLACK);
        textView.setGravity(Gravity.CENTER);
        root.addView(textView);

        senderView = new TextView(this);
        senderView.setTextSize(17);
        senderView.setTextColor(DARK);
        senderView.setGravity(Gravity.CENTER);
        senderView.setPadding(0, dp(10), 0, 0);
        root.addView(senderView);

        Button ok = new Button(this);
        ok.setText("הבנתי");
        ok.setTextSize(20);
        ok.setOnClickListener(v -> finish());
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        bp.topMargin = dp(36);
        root.addView(ok, bp);

        setContentView(root);
        show(getIntent());
    }

    @Override
    protected void onNewIntent(Intent i) {   // עוד הודעה בזמן שהמסך פתוח — מחליפים לטקסט החדש ומהבהבים שוב
        super.onNewIntent(i);
        setIntent(i);
        show(i);
    }

    private void show(Intent i) {
        String text = i.getStringExtra("text"), sender = i.getStringExtra("sender"), chat = i.getStringExtra("chat");
        title.setText(chat == null || chat.isEmpty() ? GroupAlert.group(this) : chat);
        textView.setText(text == null ? "" : text);
        long at = i.getLongExtra("at", System.currentTimeMillis());
        String time = new java.text.SimpleDateFormat("HH:mm", java.util.Locale.getDefault()).format(new java.util.Date(at));
        senderView.setText((sender == null || sender.isEmpty() ? "" : sender + " · ") + time);
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(7);
        startFlash();
    }

    /** הבהוב חרדל ↔ בהיר, כמו שורת תלמיד שסומן מתשובה; אחרי 2 דקות נשאר חרדל קבוע והמסך רשאי לכבות */
    private void startFlash() {
        if (flash != null) flash.cancel();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        flash = ValueAnimator.ofObject(new ArgbEvaluator(), MUSTARD, 0xFFFFF8E1);
        flash.setDuration(450);
        flash.setRepeatCount(ValueAnimator.INFINITE);
        flash.setRepeatMode(ValueAnimator.REVERSE);
        flash.addUpdateListener(a -> root.setBackgroundColor((int) a.getAnimatedValue()));
        flash.start();
        h.removeCallbacksAndMessages(null);
        h.postDelayed(() -> {
            if (flash != null) flash.cancel();
            root.setBackgroundColor(MUSTARD);
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }, 120_000);
    }

    @Override protected void onDestroy() { if (flash != null) flash.cancel(); h.removeCallbacksAndMessages(null); super.onDestroy(); }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    /** אותו משולש כמו במסך הביקורת: חרדל עם מסגרת שחורה וסימן קריאה */
    static class Triangle extends View {
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG), line = new Paint(Paint.ANTI_ALIAS_FLAG);
        Triangle(Context c) {
            super(c);
            fill.setColor(MUSTARD_DEEP);
            line.setColor(Color.BLACK);
            line.setStyle(Paint.Style.STROKE);
            line.setStrokeJoin(Paint.Join.ROUND);
            line.setStrokeCap(Paint.Cap.ROUND);
        }
        @Override protected void onDraw(Canvas cv) {
            float w = getWidth(), hgt = getHeight(), s = Math.min(w / 24f, hgt / 21f);
            float ox = (w - 24 * s) / 2, oy = (hgt - 21 * s) / 2;
            Path p = new Path();
            p.moveTo(ox + 12 * s, oy + 1.2f * s);
            p.lineTo(ox + 23 * s, oy + 20 * s);
            p.lineTo(ox + 1 * s, oy + 20 * s);
            p.close();
            cv.drawPath(p, fill);
            line.setStrokeWidth(1.4f * s);
            cv.drawPath(p, line);
            line.setStrokeWidth(2.4f * s);
            cv.drawLine(ox + 12 * s, oy + 7.5f * s, ox + 12 * s, oy + 13.2f * s, line);
            Paint dot = new Paint(Paint.ANTI_ALIAS_FLAG); dot.setColor(Color.BLACK);
            cv.drawCircle(ox + 12 * s, oy + 16.6f * s, 1.4f * s, dot);
        }
    }
}
