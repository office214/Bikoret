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
import android.widget.ScrollView;
import android.widget.TextView;

/** המסך של "איפה הביקורת": נדלק גם על מסך נעול, מהבהב בחרדל, משולש אזהרה ומתחתיו הטקסט שנשלח בקבוצה */
public class AlertActivity extends Activity {
    private static final int MUSTARD = 0xFFF2D16B, MUSTARD_DEEP = 0xFFE1AD01, DARK = 0xFF2A2208;
    private LinearLayout root;
    private TextView textView, senderView, title, count, olderHead;
    private LinearLayout older;
    private Button ok, all;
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

        count = new TextView(this);
        count.setTextSize(16); count.setTypeface(Typeface.DEFAULT_BOLD); count.setTextColor(0xFFFFF8E1); count.setGravity(Gravity.CENTER);
        count.setBackgroundColor(DARK); count.setPadding(dp(14), dp(5), dp(14), dp(5));
        count.setVisibility(View.GONE);
        LinearLayout.LayoutParams cp0 = new LinearLayout.LayoutParams(-2, -2); cp0.bottomMargin = dp(10);
        root.addView(count, cp0);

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

        ok = new Button(this);
        ok.setText("הבנתי");
        ok.setTextSize(20);
        ok.setOnClickListener(v -> { GroupAlert.popTop(this); render(); });
        LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        bp.topMargin = dp(36);
        root.addView(ok, bp);

        all = new Button(this);
        all.setText("הבנתי על כולן");
        all.setTextSize(15);
        all.setOnClickListener(v -> { GroupAlert.clearStack(this); finish(); });
        LinearLayout.LayoutParams ap = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        ap.topMargin = dp(8);
        root.addView(all, ap);

        olderHead = new TextView(this);
        olderHead.setTextSize(15); olderHead.setTypeface(Typeface.DEFAULT_BOLD); olderHead.setTextColor(DARK);
        olderHead.setText("הודעות קודמות שעוד לא אושרו");
        olderHead.setPadding(0, dp(26), 0, dp(6));
        root.addView(olderHead);
        older = new LinearLayout(this);
        older.setOrientation(LinearLayout.VERTICAL);
        root.addView(older, new LinearLayout.LayoutParams(-1, -2));

        ScrollView sv = new ScrollView(this);
        sv.setFillViewport(true);
        sv.addView(root, new ScrollView.LayoutParams(-1, -2));
        setContentView(sv);
        render();
    }

    @Override
    protected void onNewIntent(Intent i) {   // עוד הודעה בזמן שהמסך פתוח — היא כבר בערימה: מציגים אותה למעלה ומהבהבים שוב
        super.onNewIntent(i);
        setIntent(i);
        render();
    }

    private static String hhmm(long at) { return new java.text.SimpleDateFormat("HH:mm", java.util.Locale.getDefault()).format(new java.util.Date(at)); }

    /** העליונה = החדשה ביותר, בגדול. מתחתיה הקודמות, כל אחת עם שעת השליחה שלה */
    private void render() {
        java.util.List<GroupAlert.Item> l = GroupAlert.stack(this);
        if (l.isEmpty()) {   // הכול אושר (או שהמסך נפתח בלי ערימה)
            Intent i = getIntent();
            String text = i == null ? null : i.getStringExtra("text");
            if (text == null) { finish(); return; }
            l = new java.util.ArrayList<>();
            l.add(new GroupAlert.Item(i.getStringExtra("chat"), i.getStringExtra("sender"), text, i.getLongExtra("at", System.currentTimeMillis())));
        }
        GroupAlert.Item top = l.get(0);
        title.setText(top.chat == null || top.chat.isEmpty() ? GroupAlert.group(this) : top.chat);
        textView.setText(top.text == null ? "" : top.text);
        senderView.setText((top.sender == null || top.sender.isEmpty() ? "" : top.sender + " · ") + hhmm(top.at));
        boolean many = l.size() > 1;
        count.setVisibility(many ? View.VISIBLE : View.GONE);
        count.setText(l.size() + " הודעות מחכות להבנתי");
        all.setVisibility(many ? View.VISIBLE : View.GONE);
        olderHead.setVisibility(many ? View.VISIBLE : View.GONE);
        older.removeAllViews();
        for (int k = 1; k < l.size(); k++) {
            GroupAlert.Item it = l.get(k);
            TextView row = new TextView(this);
            row.setTextSize(17); row.setTextColor(Color.BLACK);
            row.setBackgroundColor(0x99FFFFFF);
            row.setPadding(dp(14), dp(10), dp(14), dp(10));
            String who = (it.chat == null || it.chat.isEmpty() ? "" : it.chat + " · ");
            row.setText(hhmm(it.at) + "  ·  " + who + it.text);
            LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(-1, -2);
            rp.bottomMargin = dp(8);
            older.addView(row, rp);
        }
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
