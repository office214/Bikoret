package il.kiryatmoshe.bikoret.sms;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.ImageView;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONObject;

/**
 * מסך אחד: למעלה כרטיס מצב, ומתחתיו כרטיסים נפתחים (אייקון צבעוני, כותרת, שורת מצב):
 * חיבור ל"ביקורת", הרשאות, קריאה רטרואקטיבית, התראה דחופה מוואטסאפ.
 */
public class MainActivity extends Activity {
    // צבעים — כמו באפליקציית "ביקורת"
    static final int BG = 0xFFEEF3F8, CARD = 0xFFFFFFFF, INK = 0xFF1B2430, MUTED = 0xFF6B7684, LINE = 0xFFDCE4EE,
        ACCENT = 0xFF1E3A5F, SOFT = 0xFFE6EDF5, OK = 0xFF1E8E3E, WARN = 0xFFB06000;

    private TextView state;
    private EditText urlField;
    private EditText fromField;
    private TextView backState;
    private TextView sweepState;
    private TextView alertState;
    private TextView stateSum, connSum, permSum, backSum, alertSum;
    private TextView permSms, permBattery, permNotif, permContacts;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().setStatusBarColor(BG);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(16), dp(20), dp(16), dp(28));
        col.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        col.setBackgroundColor(BG);

        TextView h = text("ביקורת – קליטת SMS", 24, true);
        h.setTextColor(INK);
        col.addView(h);
        TextView sub = text("גרסה " + version() + " · מעבירה ל\"ביקורת\" תשובות של תלמידים (SMS, צ'אט RCS ווואטסאפ) — רק בזמן ביקורת פנימית פתוחה. בשאר הזמן שום הודעה לא יוצאת מהטלפון.", 14, false);
        sub.setPadding(0, dp(2), 0, dp(14));
        col.addView(sub);

        // ---- מצב (תמיד גלוי)
        LinearLayout c0 = fold(col, R.drawable.ic_pulse, 0xFF1A73E8, 0xFFE6EFFD, "מצב הקליטה");
        stateSum = sumOf(c0);
        LinearLayout st = bodyOf(c0);
        state = text("", 15, false);
        state.setTextColor(INK);
        state.setLineSpacing(dp(3), 1f);
        st.addView(state);
        st.addView(soft("רענון", v -> refresh()));

        // ---- 1. חיבור
        LinearLayout c1 = fold(col, R.drawable.ic_link, 0xFF1A73E8, 0xFFE6EFFD, "חיבור ל\"ביקורת\"");
        connSum = sumOf(c1);
        LinearLayout b1 = bodyOf(c1);
        b1.addView(note("הכתובת מ\"ביקורת\": ניהול ← הודעות SMS ← קליטת תשובות ← העתק כתובת."));
        urlField = field();
        urlField.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        urlField.setTextDirection(View.TEXT_DIRECTION_LTR);
        urlField.setText(Bridge.url(this));
        b1.addView(urlField);
        b1.addView(row(soft("הדבקה", v -> {
            ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            ClipData d = cm == null ? null : cm.getPrimaryClip();
            if (d != null && d.getItemCount() > 0) urlField.setText(String.valueOf(d.getItemAt(0).coerceToText(this)).trim());
        }), primary("שמירה ובדיקה", v -> save())));

        // ---- 2. הרשאות
        LinearLayout c2 = fold(col, R.drawable.ic_shield, OK, 0xFFE3F4E8, "הרשאות");
        permSum = sumOf(c2);
        LinearLayout b2 = bodyOf(c2);
        permSms = perm(b2, "קבלת SMS", "אישור", v -> requestPermissions(new String[]{Manifest.permission.RECEIVE_SMS}, 1));
        permBattery = perm(b2, "עבודה גם כשהמסך כבוי (בלי הגבלת סוללה)", "ביטול הגבלה", v -> {
            try {
                startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
            } catch (Exception e) { startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); }
        });
        permNotif = perm(b2, "גישה להתראות — קולט גם צ'אט (RCS), וגיבוי לוואטסאפ (מומלץ)", "אישור", v -> startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));
        permContacts = perm(b2, "אנשי קשר — לזהות תלמיד ששמור אצלך בשם (לא חובה)", "אישור", v -> requestPermissions(new String[]{Manifest.permission.READ_CONTACTS}, 2));
        LinearLayout help = box();
        help.addView(text("המתג אפור ולא לחיץ?", 14, true));
        help.addView(note("זו חסימה של אנדרואיד לאפליקציות שהותקנו מקובץ. משחררים פעם אחת:\n"
            + "א. לוחצים פעם אחת על המתג האפור ← אישור.\n"
            + "ב. \"פרטי האפליקציה\" ← ⋮ למעלה ← \"התר הגדרות מוגבלות\" ← קוד / טביעת אצבע.\n"
            + "ג. חוזרים לאישור — עכשיו המתגים לחיצים."));
        help.addView(soft("פרטי האפליקציה", v -> openAppDetails()));
        b2.addView(help);

        // ---- 3. קריאה רטרואקטיבית
        LinearLayout c3 = fold(col, R.drawable.ic_history, 0xFF6F4BD8, 0xFFEFE9FC, "קריאה רטרואקטיבית");
        backSum = sumOf(c3);
        LinearLayout b3 = bodyOf(c3);
        b3.addView(note("לא חובה. שולחת ל\"ביקורת\" את כל ה-SMS מהשעה שבוחרים, וממשיכה לבדוק לבד 24 שעות (או עד שהביקורת נסגרת). מה שכבר נקלט לא ייקלט שוב, ומה שסימנת ידנית לא ישתנה."));
        fromField = field();
        fromField.setInputType(InputType.TYPE_CLASS_DATETIME | InputType.TYPE_DATETIME_VARIATION_TIME);
        fromField.setTextDirection(View.TEXT_DIRECTION_LTR);
        fromField.setGravity(Gravity.CENTER);
        fromField.setHint("10:30");
        LinearLayout.LayoutParams fl = new LinearLayout.LayoutParams(dp(96), ViewGroup.LayoutParams.WRAP_CONTENT);
        fl.setMarginEnd(dp(8));
        LinearLayout r3 = new LinearLayout(this);
        r3.setGravity(Gravity.CENTER_VERTICAL);
        r3.addView(fromField, fl);
        r3.addView(primary("קרא הודעות מהשעה הזו", v -> backfill()), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        b3.addView(r3);
        backState = text("", 14, false);
        b3.addView(backState);
        sweepState = text("", 14, false);
        b3.addView(sweepState);
        b3.addView(soft("עצירת הקריאה הרציפה", v -> { Bridge.stopSweep(this); refresh(); }));

        // ---- 4. התראה דחופה מוואטסאפ
        LinearLayout c4 = fold(col, R.drawable.ic_bell, 0xFFC26401, 0xFFFEF1DD, "התראה דחופה מוואטסאפ");
        alertSum = sumOf(c4);
        LinearLayout b4 = bodyOf(c4);
        b4.addView(note("כל הודעה בצ'אט שנבחר מדליקה את המסך (גם נעול), מהבהבת בחרדל ומציגה את הטקסט. פועל תמיד, גם בלי ביקורת. צריך גישה להתראות (בהרשאות)."));
        b4.addView(chatPicker("alert_group", "הצ'אט הראשי"));
        b4.addView(chatPicker("alert_test", "צ'אט לבדיקה (למשל שיחה פרטית עם חבר)"));
        b4.addView(note("מקלידים חלק מהשם או מהמספר ובוחרים מהרשימה: אנשי הקשר בטלפון, וקבוצות/צ'אטים שהגיעה מהם התראה. קבוצה שלא מופיעה: מחכים להודעה ממנה, או \"שמירה כפי שהוקלד\"."));
        LinearLayout scr = box();
        scr.addView(text("מסך מהבהב על מסך נעול", 14, true));
        scr.addView(note("מספיק אחד משני האישורים."));
        scr.addView(soft("אישור מסך מלא", v -> {
            try {
                if (android.os.Build.VERSION.SDK_INT >= 34)
                    startActivity(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getPackageName())));
                else startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
            } catch (Exception e) { startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())); }
        }));
        scr.addView(soft("אישור הצגה מעל אפליקציות אחרות", v -> {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()))); }
            catch (Exception e) { openAppDetails(); }
        }));
        b4.addView(scr);
        b4.addView(primary("בדיקה — התראה בעוד 10 שניות (נעל את המסך)", v -> {
            alertState.setText("נעל עכשיו את המסך — בעוד 10 שניות תופיע התראת בדיקה");
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(
                () -> GroupAlert.show(getApplicationContext(), "בדיקה", "ביקורת בבית המדרש"), 10_000);
        }));
        b4.addView(soft("חיבור מחדש של מאזין ההתראות", v -> {
            WaListener.reconnect(getApplicationContext(), true);
            alertState.setText("מחבר מחדש…");
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(this::refresh, 2500);
        }));
        b4.addView(soft("דוגמה של אזהרת ניתוק", v -> startActivity(new Intent(this, WatchActivity.class).putExtra("kind", "down"))));
        alertState = text("", 14, false);
        alertState.setLineSpacing(dp(2), 1f);
        b4.addView(alertState);

        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(BG);
        sv.setFillViewport(true);
        sv.addView(col);
        setContentView(sv);
    }

    private String version() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return ""; }
    }

    @Override protected void onResume() {
        super.onResume();
        // התראה קבועה "הקליטה פעילה" — בלעדיה אנדרואיד מרדים את האפליקציה כמה דקות אחרי שהמסך נכבה
        if (android.os.Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 4);
        KeepAlive.start(this);
        if (WaListener.live == null) WaListener.reconnect(getApplicationContext(), false);   // מסומן מופעל אבל לא מחובר — מחברים מחדש
        refresh();
    }

    /** בחירת צ'אט: מה שנבחר עכשיו, חיפוש, ותוצאות מתוך הצ'אטים שנראו בהתראות */
    private View chatPicker(final String slot, String label) {
        final boolean main = "alert_group".equals(slot);
        LinearLayout box = box();
        box.addView(text(label, 14, true));
        final TextView now = text("", 15, false);
        box.addView(now);
        final Runnable show = () -> {
            String v = main ? GroupAlert.group(this) : GroupAlert.test(this);
            now.setText(v.isEmpty() ? "— לא נבחר —" : "✓ " + v + (GroupAlert.exact(this, slot) ? "  (בדיוק הצ'אט הזה)" : "  (כל צ'אט שהשם שלו מכיל את המילים)"));
        };
        show.run();
        final EditText q = field();
        q.setHint("שם או מספר…");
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
            if (found.isEmpty()) results.addView(note(GroupAlert.contactsAllowed(this)
                ? "לא נמצא — לא באנשי הקשר ולא בצ'אטים שהגיעה מהם התראה"
                : "לא נמצא בצ'אטים שהגיעה מהם התראה. כדי לחפש גם באנשי הקשר (לפי שם או מספר) — אשר גישה לאנשי קשר בכרטיס \"הרשאות\""));
            for (int i = 0; i < found.size() && i < 8; i++) {
                final String name = found.get(i);
                Button r = soft(name, v -> {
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
        box.addView(row(soft("שמירה כפי שהוקלד", v -> {
            String t = q.getText().toString().trim();
            if (t.isEmpty()) return;
            GroupAlert.set(this, slot, t, false);
            q.setText(""); show.run(); refresh();
        }), soft(main ? "חזרה ל\"איפה הביקורת\"" : "ביטול צ'אט הבדיקה", v -> {
            GroupAlert.set(this, slot, main ? GroupAlert.DEFAULT_GROUP : "", false);
            show.run(); refresh();
        })));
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
            + (seenGrp > 0 ? "\nהודעה אחרונה מהקבוצה: " + hm.format(new java.util.Date(seenGrp)) : "")
            + (pr.getLong("last_wa_at", 0) > 0 ? "\nוואטסאפ — התראה אחרונה שהמאזין ראה: \"" + pr.getString("last_wa_chat", "") + "\" ב-" + hm.format(new java.util.Date(pr.getLong("last_wa_at", 0))) + " — " + pr.getString("last_wa_why", "")
                : "\nוואטסאפ — המאזין עוד לא ראה אף התראה (אם שלחת הודעה ולא הופיע כאן כלום, ההתראות של וואטסאפ לא מגיעות לאפליקציה)"));
        mark(permSms, perm); mark(permBattery, battery); mark(permNotif, wa); mark(permContacts, contacts);
        int okCount = (perm ? 1 : 0) + (battery ? 1 : 0) + (wa ? 1 : 0);
        sum(permSum, okCount == 3 ? "✓ הכל מאושר" + (contacts ? "" : " (חוץ מאנשי קשר — לא חובה)") : "⚠ חסרות " + (3 - okCount) + " הרשאות", okCount == 3);
        sum(backSum, su > System.currentTimeMillis() ? "🔁 פעילה עד " + f.format(new java.util.Date(su)) : "כבויה", null);
        sum(alertSum, (wa ? "צ'אט: " + GroupAlert.group(this) : "⚠ אין גישה להתראות") + (wa && !full && !over ? " · בלי מסך מהבהב" : ""), wa ? (full || over ? Boolean.TRUE : null) : Boolean.FALSE);
        if (!hasUrl) sum(connSum, "✗ עוד לא נשמרה כתובת", false);
        state.setText("בודק…");
        sum(stateSum, "בודק…", null);
        new Thread(() -> {
            String conn;
            Boolean connOk = null;
            if (!hasUrl) conn = "✗ עוד לא נשמרה כתובת";
            else {
                try {
                    Bridge.flush(this);
                    JSONObject s = Bridge.status(this);
                    conn = "✓ מחובר ל\"ביקורת\"\n" + (s.optBoolean("open") ? "🟢 הקליטה פתוחה עכשיו" : "⚪ הקליטה סגורה עכשיו (אין ביקורת פנימית פתוחה)");
                    connOk = true;
                } catch (Exception e) { conn = "✗ אין חיבור: " + e.getMessage(); connOk = false; }
            }
            final String all = conn
                + "\n" + (perm ? "✓ יש הרשאה לקבל SMS" : "✗ חסרה הרשאה לקבל SMS")
                + "\n" + (battery ? "✓ הסוללה לא מגבילה" : "⚠ הסוללה עלולה להגביל — מומלץ לבטל")
                + "\nℹ וואטסאפ נקלט גם ישירות דרך שירותי המזכירות (בשרת, כשמסך הביקורת פתוח) — לא דרך הטלפון הזה"
                + "\n" + (wa ? "✓ קולט גם הודעות צ'אט (RCS) ותשובות בוואטסאפ מההתראות (גיבוי)" : "⚠ אין גישה להתראות — הודעות צ'אט (RCS) לא נקלטות, ווואטסאפ רק בדרך הישירה")
                + (wa ? "\n" + (contacts ? "✓ גישה לאנשי קשר" : "– אין גישה לאנשי קשר (תלמידים שמורים בשם יזוהו לפי השם)") : "")
                + (seenWa > 0 ? "\nוואטסאפ — תשובה אחרונה שנקראה: " + hm.format(new java.util.Date(seenWa)) : "")
                + (seenMsg > 0 ? "\nצ'אט/הודעות — אחרונה שנקראה מההתראות: " + hm.format(new java.util.Date(seenMsg)) : "")
                + (pending > 0 ? "\n⏳ " + pending + " הודעות ממתינות לשליחה חוזרת" : "")
                + (last.isEmpty() ? "" : "\nאחרון: " + last);
            final Boolean co = connOk;
            runOnUiThread(() -> {
                state.setText(all);
                if (hasUrl) sum(connSum, co != null && co ? "✓ מחובר" : "✗ אין חיבור", co);
                sum(stateSum, co == null || !co ? "✗ לא מחובר ל\"ביקורת\"" : (all.contains("🟢") ? "🟢 פתוחה עכשיו" : "⚪ סגורה — אין ביקורת פנימית") + (perm ? "" : " · ⚠ חסרה הרשאת SMS"), co != null && co && perm);
            });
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
        t.setTextColor(bold ? INK : MUTED);
        t.setGravity(Gravity.START);
        t.setPadding(0, dp(6), 0, dp(4));
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private TextView note(String s) {
        TextView t = text(s, 13, false);
        t.setLineSpacing(dp(2), 1f);
        return t;
    }

    private static GradientDrawable round(int color, int radius) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(radius);
        return g;
    }

    private LinearLayout card() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setBackground(round(CARD, dp(20)));
        c.setElevation(dp(2));
        c.setPadding(dp(16), dp(14), dp(16), dp(14));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(12);
        c.setLayoutParams(lp);
        return c;
    }

    /** תיבה פנימית בהירה בתוך כרטיס */
    private LinearLayout box() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setBackground(round(0xFFF4F7FA, dp(14)));
        c.setPadding(dp(12), dp(6), dp(12), dp(10));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(10);
        c.setLayoutParams(lp);
        return c;
    }

    /** שורת כותרת: אריח אייקון צבעוני, כותרת ושורת מצב (מוחזרת ב-tag), וחץ אם נפתח */
    private LinearLayout head(int icon, int color, int tint, String title, TextView[] sumOut, ImageView[] chevOut) {
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        ImageView ic = new ImageView(this);
        ic.setImageResource(icon);
        ic.setImageTintList(ColorStateList.valueOf(color));
        ic.setBackground(round(tint, dp(12)));
        ic.setPadding(dp(9), dp(9), dp(9), dp(9));
        LinearLayout.LayoutParams il = new LinearLayout.LayoutParams(dp(40), dp(40));
        il.setMarginEnd(dp(12));
        r.addView(ic, il);
        LinearLayout tx = new LinearLayout(this);
        tx.setOrientation(LinearLayout.VERTICAL);
        TextView t = text(title, 17, true);
        t.setPadding(0, 0, 0, 0);
        tx.addView(t);
        if (sumOut != null) {
            TextView s = text("", 13, false);
            s.setPadding(0, dp(1), 0, 0);
            s.setSingleLine(true);
            s.setEllipsize(android.text.TextUtils.TruncateAt.END);
            tx.addView(s);
            sumOut[0] = s;
        }
        r.addView(tx, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        if (chevOut != null) {
            ImageView ch = new ImageView(this);
            ch.setImageResource(R.drawable.ic_chev);
            ch.setImageTintList(ColorStateList.valueOf(MUTED));
            r.addView(ch, new LinearLayout.LayoutParams(dp(22), dp(22)));
            chevOut[0] = ch;
        }
        return r;
    }

    /** כרטיס נפתח: הכותרת לחיצה, הגוף מוסתר עד שפותחים */
    private LinearLayout fold(LinearLayout parent, int icon, int color, int tint, String title) {
        LinearLayout c = card();
        TextView[] s = new TextView[1];
        ImageView[] ch = new ImageView[1];
        LinearLayout h = head(icon, color, tint, title, s, ch);
        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setPadding(0, dp(8), 0, 0);
        body.setVisibility(View.GONE);
        h.setOnClickListener(v -> {
            boolean open = body.getVisibility() != View.VISIBLE;
            body.setVisibility(open ? View.VISIBLE : View.GONE);
            ch[0].animate().rotation(open ? 180 : 0).setDuration(180).start();
        });
        c.addView(h);
        c.addView(body);
        c.setTag(new Object[]{s[0], body});
        parent.addView(c);
        return c;
    }
    private TextView sumOf(LinearLayout c) { return (TextView) ((Object[]) c.getTag())[0]; }
    private LinearLayout bodyOf(LinearLayout c) { return (LinearLayout) ((Object[]) c.getTag())[1]; }

    private void sum(TextView t, String s, Boolean ok) {
        if (t == null) return;
        t.setText(s);
        t.setTextColor(ok == null ? MUTED : ok ? OK : WARN);
    }

    /** שורת הרשאה: מצב (✓/✗), הסבר, וכפתור */
    private TextView perm(LinearLayout parent, String label, String btn, View.OnClickListener l) {
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setPadding(0, dp(6), 0, dp(6));
        TextView mk = text("", 16, true);
        mk.setPadding(0, 0, 0, 0);
        mk.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams ml = new LinearLayout.LayoutParams(dp(22), ViewGroup.LayoutParams.WRAP_CONTENT);
        ml.setMarginEnd(dp(8));
        r.addView(mk, ml);
        TextView t = text(label, 14, false);
        t.setTextColor(INK);
        t.setPadding(0, 0, dp(8), 0);
        r.addView(t, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        Button b = soft(btn, l);
        b.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(40)));
        r.addView(b);
        parent.addView(r);
        return mk;
    }
    private void mark(TextView t, boolean ok) {
        t.setText(ok ? "✓" : "✗");
        t.setTextColor(ok ? OK : 0xFFD93025);
    }

    private EditText field() {
        EditText e = new EditText(this);
        GradientDrawable g = round(0xFFFFFFFF, dp(12));
        g.setStroke(dp(1), LINE);
        e.setBackground(g);
        e.setPadding(dp(12), dp(10), dp(12), dp(10));
        e.setTextSize(15);
        e.setTextColor(INK);
        e.setSingleLine(true);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(6);
        e.setLayoutParams(lp);
        return e;
    }

    private Button pill(String s, int bg, int fg, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(14);
        b.setTextColor(fg);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setStateListAnimator(null);
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x22000000), round(bg, dp(22)), null));
        b.setPadding(dp(16), 0, dp(16), 0);
        b.setMinHeight(dp(44));
        b.setMinimumHeight(dp(44));
        b.setOnClickListener(l);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(44));
        lp.topMargin = dp(8);
        b.setLayoutParams(lp);
        return b;
    }
    private Button primary(String s, View.OnClickListener l) { return pill(s, ACCENT, 0xFFFFFFFF, l); }
    private Button soft(String s, View.OnClickListener l) { return pill(s, SOFT, ACCENT, l); }

    /** שני כפתורים זה לצד זה */
    private LinearLayout row(Button a, Button b) {
        LinearLayout r = new LinearLayout(this);
        LinearLayout.LayoutParams la = new LinearLayout.LayoutParams(0, dp(44), 1);
        la.topMargin = dp(8); la.setMarginEnd(dp(8));
        LinearLayout.LayoutParams lb = new LinearLayout.LayoutParams(0, dp(44), 1);
        lb.topMargin = dp(8);
        r.addView(a, la);
        r.addView(b, lb);
        return r;
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
