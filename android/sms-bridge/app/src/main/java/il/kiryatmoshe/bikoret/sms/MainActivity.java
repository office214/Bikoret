package il.kiryatmoshe.bikoret.sms;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

/** מסך אחד: הדבקת הכתובת מ"ביקורת", הרשאות, ומצב החיבור */
public class MainActivity extends Activity {
    private TextView state;
    private EditText urlField;
    private EditText fromField;
    private TextView backState;
    private TextView sweepState;
    private TextView alertState;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        int pad = dp(18);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(pad, pad, pad, pad);
        col.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);

        col.addView(text("ביקורת – קליטת SMS · גרסה 1.8", 22, true));
        col.addView(text("מעבירה למערכת \"ביקורת\" תשובות של תלמידים (SMS, צ'אט RCS ווואטסאפ) — רק בזמן ביקורת פנימית פתוחה. בשאר הזמן שום הודעה לא יוצאת מהטלפון.", 15, false));

        col.addView(text("1. הכתובת מ\"ביקורת\" (ניהול ← הודעות SMS ← העתק כתובת):", 15, true));
        urlField = new EditText(this);
        urlField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        urlField.setTextDirection(View.TEXT_DIRECTION_LTR);
        urlField.setText(Bridge.url(this));
        col.addView(urlField);
        LinearLayout row = new LinearLayout(this);
        row.addView(button("הדבקה", v -> {
            ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            ClipData d = cm == null ? null : cm.getPrimaryClip();
            if (d != null && d.getItemCount() > 0) urlField.setText(String.valueOf(d.getItemAt(0).coerceToText(this)).trim());
        }));
        row.addView(button("שמירה ובדיקה", v -> save()));
        col.addView(row);

        col.addView(text("2. הרשאה לקבל SMS:", 15, true));
        col.addView(button("אישור הרשאה", v -> requestPermissions(new String[]{Manifest.permission.RECEIVE_SMS}, 1)));

        col.addView(text("3. שתעבוד גם כשהמסך כבוי:", 15, true));
        col.addView(button("ביטול הגבלת סוללה", v -> {
            try {
                startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
            } catch (Exception e) { startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); }
        }));

        col.addView(text("4. מומלץ מאוד — גישה להתראות: קולט גם הודעות \"צ'אט\" (RCS, שלא מגיעות כ-SMS רגיל) ותשובות בוואטסאפ. האפליקציה רק קוראת את ההתראות שעל המסך — שיחות פרטיות בלבד, ורק בזמן ביקורת.", 15, true));
        col.addView(button("אישור גישה להתראות", v -> startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))));
        col.addView(text("המתג אפור ולא לחיץ? זו חסימה של אנדרואיד לאפליקציות שהותקנו מקובץ (\"הגדרה מוגבלת\"). משחררים פעם אחת:\n"
            + "א. לוחצים פעם אחת על המתג האפור (מופיעה הודעה \"הגדרה מוגבלת\") ← אישור.\n"
            + "ב. לוחצים כאן למטה \"פרטי האפליקציה\" ← בפינה העליונה שלוש הנקודות ⋮ ← \"התר הגדרות מוגבלות\" (Allow restricted settings) ← מאשרים בקוד/טביעת אצבע.\n"
            + "ג. חוזרים ל\"אישור גישה להתראות\" ול\"אישור מסך מלא\" — עכשיו המתגים לחיצים.", 14, false));
        col.addView(button("פרטי האפליקציה (לשחרור ההגדרות המוגבלות)", v -> openAppDetails()));
        col.addView(text("5. לא חובה: גישה לאנשי הקשר — כדי לזהות תלמיד ששמור אצלך בשם (בוואטסאפ ההתראה מציגה את השם ולא את המספר).", 15, true));
        col.addView(button("אישור גישה לאנשי קשר", v -> requestPermissions(new String[]{Manifest.permission.READ_CONTACTS}, 2)));

        col.addView(text("6. קריאה רטרואקטיבית (לא חובה): שולחים ל\"ביקורת\" את כל ה-SMS מהשעה שבוחרים, ומשם — במשך 24 שעות מהשעה הזו, או עד שהביקורת נסגרת — האפליקציה ממשיכה לבדוק לבד שלא פוספסה הודעה. מה שכבר נקלט לא ייקלט שוב, ומה שסימנת ידנית לא ישתנה.", 15, true));
        LinearLayout row2 = new LinearLayout(this);
        fromField = new EditText(this);
        fromField.setInputType(InputType.TYPE_CLASS_DATETIME | InputType.TYPE_DATETIME_VARIATION_TIME);
        fromField.setTextDirection(View.TEXT_DIRECTION_LTR);
        fromField.setHint("10:30");
        fromField.setEms(5);
        row2.addView(fromField);
        row2.addView(button("קרא הודעות מהשעה הזו", v -> backfill()));
        col.addView(row2);
        backState = text("", 15, false);
        col.addView(backState);
        sweepState = text("", 14, false);
        col.addView(sweepState);
        col.addView(button("עצירת הקריאה הרציפה", v -> { Bridge.stopSweep(this); refresh(); }));

        col.addView(text("7. התראה דחופה מצ'אט בוואטסאפ: כל הודעה בצ'אט שנבחר מדליקה את המסך (גם נעול), מהבהבת בחרדל עם משולש אזהרה ומציגה את הטקסט שנשלח. פועל תמיד, גם בלי ביקורת. צריך גישה להתראות (שלב 4).", 15, true));
        col.addView(text("מקלידים חלק מהשם ובוחרים מהרשימה. ברשימה מופיעים הצ'אטים שהגיעה מהם התראה מאז ההתקנה — צ'אט שלא מופיע: מחכים להודעה ממנו, או שומרים את מה שהוקלד (אז מספיק שהשם מכיל את המילים).", 13, false));
        col.addView(chatPicker("alert_group", "הצ'אט הראשי:"));
        col.addView(chatPicker("alert_test", "צ'אט לבדיקה (למשל שיחה פרטית עם חבר — שולחים ממנו הודעה ורואים שזה עובד):"));
        col.addView(button("אישור מסך מלא על מסך נעול", v -> {
            try {
                if (android.os.Build.VERSION.SDK_INT >= 34)
                    startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getPackageName())));
                else startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
            } catch (Exception e) { startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())); }
        }));
        col.addView(text("אם גם אחרי השחרור המסך המלא לא נפתח — יש דרך נוספת: \"הצגה מעל אפליקציות אחרות\". מספיק אחת מהשתיים.", 13, false));
        col.addView(button("אישור הצגה מעל אפליקציות אחרות", v -> {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()))); }
            catch (Exception e) { openAppDetails(); }
        }));
        col.addView(button("בדיקה — התראה בעוד 10 שניות (נעל את המסך)", v -> {
            alertState.setText("נעל עכשיו את המסך — בעוד 10 שניות תופיע התראת בדיקה");
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(
                () -> GroupAlert.show(getApplicationContext(), "בדיקה", "ביקורת בבית המדרש"), 10_000);
        }));
        alertState = text("", 14, false);
        col.addView(alertState);

        col.addView(text("מצב:", 15, true));
        state = text("", 15, false);
        col.addView(state);
        col.addView(button("רענון", v -> refresh()));

        ScrollView sv = new ScrollView(this);
        sv.addView(col);
        setContentView(sv);
    }

    @Override protected void onResume() {
        super.onResume();
        // התראה קבועה "הקליטה פעילה" — בלעדיה אנדרואיד מרדים את האפליקציה כמה דקות אחרי שהמסך נכבה
        if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 4);
        KeepAlive.start(this);
        refresh();
    }

    /** בחירת צ'אט: מה שנבחר עכשיו, חיפוש, ותוצאות מתוך הצ'אטים שנראו בהתראות */
    private View chatPicker(final String slot, String label) {
        final boolean main = "alert_group".equals(slot);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.addView(text(label, 14, true));
        final TextView now = text("", 15, false);
        box.addView(now);
        final Runnable show = () -> {
            String v = main ? GroupAlert.group(this) : GroupAlert.test(this);
            now.setText(v.isEmpty() ? "— לא נבחר —" : "✓ " + v + (GroupAlert.exact(this, slot) ? "  (בדיוק הצ'אט הזה)" : "  (כל צ'אט שהשם שלו מכיל את המילים)"));
        };
        show.run();
        final EditText q = new EditText(this);
        q.setHint("חיפוש צ'אט לפי שם…");
        q.setSingleLine(true);
        box.addView(q);
        final LinearLayout results = new LinearLayout(this);
        results.setOrientation(LinearLayout.VERTICAL);
        box.addView(results);
        final Runnable fill = () -> {
            results.removeAllViews();
            String t = q.getText().toString().trim();
            if (t.isEmpty()) return;
            java.util.List<String> found = GroupAlert.chats(this, t);
            if (found.isEmpty()) results.addView(text("לא נמצא צ'אט כזה ברשימה (עוד לא הגיעה ממנו התראה)", 13, false));
            for (int i = 0; i < found.size() && i < 8; i++) {
                final String name = found.get(i);
                Button r = button(name, v -> {
                    GroupAlert.set(this, slot, name, true);
                    q.setText(""); show.run(); refresh();
                });
                r.setAllCaps(false);
                results.addView(r);
            }
        };
        q.addTextChangedListener(new android.text.TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            public void onTextChanged(CharSequence s, int a, int b, int c) {}
            public void afterTextChanged(android.text.Editable e) { fill.run(); }
        });
        LinearLayout row = new LinearLayout(this);
        row.addView(button("שמירה כפי שהוקלד", v -> {
            String t = q.getText().toString().trim();
            if (t.isEmpty()) return;
            GroupAlert.set(this, slot, t, false);
            q.setText(""); show.run(); refresh();
        }));
        row.addView(button(main ? "חזרה ל\"איפה הביקורת\"" : "ביטול צ'אט הבדיקה", v -> {
            GroupAlert.set(this, slot, main ? GroupAlert.DEFAULT_GROUP : "", false);
            show.run(); refresh();
        }));
        box.addView(row);
        return box;
    }

    private void openAppDetails() {
        try { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))); }
        catch (Exception e) { startActivity(new Intent(Settings.ACTION_SETTINGS)); }
    }

    private void save() {
        String u = urlField.getText().toString().trim();
        if (!Bridge.validUrl(u)) { state.setText("✗ זו לא הכתובת מ\"ביקורת\". מעתיקים אותה מניהול ← הודעות SMS ← העתק כתובת."); return; }
        Bridge.prefs(this).edit().putString("url", u).apply();
        refresh();
    }

    private void refresh() {
        final boolean perm = checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED;
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        final boolean battery = pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
        final String last = Bridge.prefs(this).getString("last", "");
        final int pending = Bridge.pending(this).length();
        final boolean hasUrl = Bridge.validUrl(Bridge.url(this));
        String listeners = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
        final boolean wa = listeners != null && listeners.contains(getPackageName());
        final boolean contacts = checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED;
        long su = Bridge.sweepUntil(this);
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("dd/MM HH:mm", java.util.Locale.getDefault());
        sweepState.setText(su > System.currentTimeMillis()
            ? "🔁 קריאה רציפה פעילה: מ-" + f.format(new java.util.Date(Bridge.sweepFrom(this))) + " עד " + f.format(new java.util.Date(su))
              + ". כל כמה דקות האפליקציה בודקת לבד שאין SMS שפוספס ומשלימה. נעצרת לבד כשהביקורת נסגרת."
            : "הקריאה הרציפה כבויה (מופעלת מהכפתור למעלה, ל-24 שעות מהשעה שהוזנה)");
        final java.text.SimpleDateFormat hm = new java.text.SimpleDateFormat("dd/MM HH:mm", java.util.Locale.getDefault());
        final android.content.SharedPreferences pr = Bridge.prefs(this);
        final long seenWa = pr.getLong("seen_wa", 0), seenMsg = pr.getLong("seen_msg", 0), seenGrp = pr.getLong("seen_grp", 0);
        final boolean full = GroupAlert.fullScreenAllowed(this), over = GroupAlert.overlayAllowed(this);
        alertState.setText((wa ? "✓ מאזין להתראות" + (WaListener.live != null ? " (מחובר)" : " (מתחבר…)") : "✗ אין גישה להתראות — ההתראה לא תעבוד (שלב 4; אם המתג אפור — ההסבר בשלב 4)")
            + "\n" + (full ? "✓ מותר מסך מלא על מסך נעול" : "⚠ אין אישור למסך מלא")
            + "\n" + (over ? "✓ מותר להציג מעל אפליקציות אחרות" : "– אין אישור הצגה מעל אפליקציות אחרות")
            + (!full && !over ? "\n⚠ בלי אחד משני האישורים תופיע רק התראה רגילה (צליל ורטט), בלי המסך המהבהב" : "")
            + "\nהצ'אט הראשי: " + GroupAlert.group(this) + (GroupAlert.exact(this, "alert_group") ? " (מדויק)" : " (מכיל את המילים)")
            + (GroupAlert.test(this).isEmpty() ? "" : "\nצ'אט לבדיקה: " + GroupAlert.test(this) + (GroupAlert.exact(this, "alert_test") ? " (מדויק)" : " (מכיל את המילים)"))
            + (seenGrp > 0 ? "\nהודעה אחרונה מהקבוצה: " + hm.format(new java.util.Date(seenGrp)) : ""));
        state.setText("בודק…");
        new Thread(() -> {
            String conn;
            if (!hasUrl) conn = "✗ עוד לא נשמרה כתובת";
            else {
                try {
                    Bridge.flush(this);
                    JSONObject s = Bridge.status(this);
                    conn = "✓ מחובר ל\"ביקורת\"\n" + (s.optBoolean("open") ? "🟢 הקליטה פתוחה עכשיו" : "⚪ הקליטה סגורה עכשיו (אין ביקורת פנימית פתוחה)");
                } catch (Exception e) { conn = "✗ אין חיבור: " + e.getMessage(); }
            }
            final String all = conn
                + "\n" + (perm ? "✓ יש הרשאה לקבל SMS" : "✗ חסרה הרשאה לקבל SMS")
                + "\n" + (battery ? "✓ הסוללה לא מגבילה" : "⚠ הסוללה עלולה להגביל — מומלץ לבטל")
                + "\n" + (wa ? "✓ קולט גם הודעות צ'אט (RCS) ותשובות בוואטסאפ" : "⚠ אין גישה להתראות — הודעות צ'אט (RCS) ווואטסאפ לא נקלטות")
                + (wa ? "\n" + (contacts ? "✓ גישה לאנשי קשר" : "– אין גישה לאנשי קשר (תלמידים שמורים בשם יזוהו לפי השם)") : "")
                + (seenWa > 0 ? "\nוואטסאפ — תשובה אחרונה שנקראה: " + hm.format(new java.util.Date(seenWa)) : "")
                + (seenMsg > 0 ? "\nצ'אט/הודעות — אחרונה שנקראה מההתראות: " + hm.format(new java.util.Date(seenMsg)) : "")
                + (pending > 0 ? "\n⏳ " + pending + " הודעות ממתינות לשליחה חוזרת" : "")
                + (last.isEmpty() ? "" : "\nאחרון: " + last);
            runOnUiThread(() -> state.setText(all));
        }).start();
    }

    /** "10:30" → היום ב-10:30 (אם השעה עוד לא הגיעה — אתמול) */
    private long fromTime() {
        String t = fromField.getText().toString().trim();
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("^(\\d{1,2})[:.](\\d{2})$").matcher(t);
        if (!m.find()) return -1;
        int h = Integer.parseInt(m.group(1)), mi = Integer.parseInt(m.group(2));
        if (h > 23 || mi > 59) return -1;
        java.util.Calendar cal = java.util.Calendar.getInstance();
        cal.set(java.util.Calendar.HOUR_OF_DAY, h); cal.set(java.util.Calendar.MINUTE, mi);
        cal.set(java.util.Calendar.SECOND, 0); cal.set(java.util.Calendar.MILLISECOND, 0);
        if (cal.getTimeInMillis() > System.currentTimeMillis()) cal.add(java.util.Calendar.DAY_OF_MONTH, -1);
        return cal.getTimeInMillis();
    }

    private void backfill() {
        final long from = fromTime();
        if (from < 0) { backState.setText("✗ כתוב שעה כמו 10:30"); return; }
        if (checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) {
            backState.setText("צריך לאשר הרשאה לקרוא הודעות — ואז ללחוץ שוב");
            requestPermissions(new String[]{Manifest.permission.READ_SMS}, 3);
            return;
        }
        if (!Bridge.validUrl(Bridge.url(this))) { backState.setText("✗ עוד לא נשמרה כתובת (שלב 1)"); return; }
        backState.setText("קורא ושולח…");
        new Thread(() -> {
            String r;
            try {
                r = Bridge.backfill(this, from);
                if (r.startsWith("✓")) Bridge.startSweep(this, from);
            } catch (Exception e) { r = "✗ " + e.getMessage(); }
            final String out = r;
            runOnUiThread(() -> { backState.setText(out); refresh(); });
        }).start();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] p, int[] r) { refresh(); }

    private TextView text(String s, int sp, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setGravity(Gravity.START);
        t.setPadding(0, dp(10), 0, dp(4));
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private Button button(String s, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(s);
        b.setOnClickListener(l);
        return b;
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
