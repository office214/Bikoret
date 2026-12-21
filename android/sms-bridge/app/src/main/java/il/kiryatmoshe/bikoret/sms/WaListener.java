package il.kiryatmoshe.bikoret.sms;

import android.app.Notification;
import android.content.ComponentName;
import android.content.Context;
import android.database.Cursor;
import android.os.Bundle;
import android.os.Parcelable;
import android.provider.ContactsContract;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;

/**
 * תשובות בוואטסאפ — מתוך ההתראות שהטלפון מציג (לא מתחבר לוואטסאפ ולא נוגע בחשבון).
 * רק שיחות פרטיות (לא קבוצות), רק בזמן שהקליטה פתוחה (Bridge שואל את המערכת לפני כל העברה).
 * השולח: אם בהתראה מופיע מספר — המספר; אם מופיע שם של איש קשר — מחפשים את המספר שלו באנשי הקשר
 * (אם ניתנה הרשאה), ושולחים גם את השם כדי שהמערכת תוכל לזהות לפי שם התלמיד.
 */
public class WaListener extends NotificationListenerService {
    /** המופע הפעיל (null כשאנדרואיד ניתק את המאזין) — KeepAlive בודק אותו ומבקש חיבור מחדש */
    static volatile WaListener live;

    @Override
    public void onListenerConnected() {
        live = this;
        catchUp();
    }

    @Override
    public void onListenerDisconnected() {
        live = null;
        try { requestRebind(new ComponentName(this, WaListener.class)); } catch (Exception ignored) {}
    }

    /**
     * מעבר על כל ההתראות שעדיין על המסך: מה שהגיע בזמן שהמאזין היה מנותק, או שההתראה שלו התעדכנה בלי שנקלטה.
     * כל הודעה נקלטת פעם אחת בלבד (Bridge.firstTime), כך שאפשר להריץ שוב ושוב.
     */
    void catchUp() {
        try {
            StatusBarNotification[] all = getActiveNotifications();
            if (all != null) for (StatusBarNotification sbn : all) onNotificationPosted(sbn);
        } catch (Exception ignored) {}
    }

    /** נקרא מ-KeepAlive כל כמה דקות */
    static void ensure(Context c) {
        WaListener l = live;
        if (l != null) { l.catchUp(); return; }
        reconnect(c, false);
    }

    /**
     * המאזין מסומן כמופעל בהגדרות אבל אנדרואיד לא חיבר אותו (קורה אחרי עדכון / הפעלה מחדש / חיסול התהליך, בעיקר בשיאומי).
     * requestRebind לבדו לא תמיד מספיק — כיבוי והדלקה של הרכיב מכריחים את המערכת לחבר מחדש. לא יותר מפעם בשתי דקות (חוץ מלחיצה ידנית).
     */
    static synchronized void reconnect(Context c, boolean now) {
        try {
            android.content.SharedPreferences p = Bridge.prefs(c);
            long last = p.getLong("wa_rebind_at", 0), t = System.currentTimeMillis();
            if (!now && t - last < 2 * 60_000) return;
            p.edit().putLong("wa_rebind_at", t).apply();
            ComponentName cn = new ComponentName(c, WaListener.class);
            android.content.pm.PackageManager pm = c.getPackageManager();
            pm.setComponentEnabledSetting(cn, android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED, android.content.pm.PackageManager.DONT_KILL_APP);
            pm.setComponentEnabledSetting(cn, android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED, android.content.pm.PackageManager.DONT_KILL_APP);
            requestRebind(cn);
        } catch (Exception ignored) {}
    }
    private static final String[] PACKAGES = { "com.whatsapp", "com.whatsapp.w4b" };
    /**
     * אפליקציות ההודעות (SMS / צ'אט RCS): תשובה שנשלחה כ"צ'אט" לא מגיעה כ-SMS רגיל, ולכן רק ההתראה שלה נראית.
     * גם SMS רגיל מגיע כך — השרת מזהה שזו אותה הודעה (אותו תלמיד, אותו טקסט, אותן דקות) וקולט אותה פעם אחת.
     */
    private static final String[] SMS_APPS = { "com.google.android.apps.messaging", "com.samsung.android.messaging",
        "com.android.mms", "com.android.messaging", "com.oneplus.mms", "com.motorola.messaging", "com.sonyericsson.conversations" };

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null) return;
        final boolean wa = isWhatsApp(sbn.getPackageName());
        if (!wa && !isSmsApp(sbn.getPackageName())) return;
        Notification n = sbn.getNotification();
        if (n == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;     // סיכום של כמה שיחות — מדלגים
        Bundle x = n.extras;
        if (x == null) return;
        final CharSequence convTitle = x.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE);
        CharSequence titleCs = x.getCharSequence(Notification.EXTRA_TITLE);
        // שם הצ'אט: הקבוצה, או איש הקשר בשיחה פרטית — נשמר לרשימת הבחירה באפליקציה
        final CharSequence chatName = convTitle != null ? convTitle : titleCs;
        if (wa) GroupAlert.remember(this, chatName);
        // קבוצת "איפה הביקורת" (או צ'אט הבדיקה) — התראה דחופה על המסך (תמיד), ולא מועבר ל"ביקורת"
        final String slot = wa ? GroupAlert.which(this, chatName) : null;
        if (wa) trace(chatName, slot);
        if (slot != null) { groupAlert(sbn, x, titleCs, slot, GroupAlert.clean(chatName)); return; }
        if (x.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION, false)) return;      // קבוצה
        if (convTitle != null) return;   // קבוצה (גרסאות ישנות)
        if (titleCs == null) return;
        final String title = titleCs.toString().trim();

        // ההודעות עצמן (MessagingStyle); אם אין — הטקסט של ההתראה
        final JSONArray texts = new JSONArray();
        Parcelable[] msgs = x.getParcelableArray(Notification.EXTRA_MESSAGES);
        if (msgs != null && msgs.length > 0) {
            for (Parcelable p : msgs) {
                if (!(p instanceof Bundle)) continue;
                Bundle m = (Bundle) p;
                CharSequence t = m.getCharSequence("text");
                long time = m.getLong("time", 0);
                if (t != null) texts.put(time + "\u0001" + t);
            }
        } else {
            CharSequence t = x.getCharSequence(Notification.EXTRA_TEXT);
            if (t != null) texts.put(sbn.getPostTime() + "\u0001" + t);
        }
        if (texts.length() == 0) return;

        final Context app = getApplicationContext();
        new Thread(() -> {
            String number = phoneOf(app, title);
            for (int i = 0; i < texts.length(); i++) {
                String[] parts = texts.optString(i).split("\u0001", 2);
                if (parts.length < 2) continue;
                String text = parts[1];
                // אותה הודעה מופיעה שוב ושוב כשההתראה מתעדכנת — כל הודעה מועברת פעם אחת
                if (!Bridge.firstTime(app, (wa ? "wa|" : "msg|") + title + "|" + parts[0] + "|" + text)) continue;
                if (looksLikeSystem(text)) continue;
                Bridge.prefs(app).edit().putLong(wa ? "seen_wa" : "seen_msg", System.currentTimeMillis()).apply();
                if (wa) Bridge.handle(app, number, text, "whatsapp", title);
                else {
                    long at = 0;
                    try { at = Long.parseLong(parts[0]); } catch (Exception ignored) {}
                    if (at <= 0 || Math.abs(System.currentTimeMillis() - at) > 10 * 60_000) at = System.currentTimeMillis();
                    Bridge.handle(app, number, text, "sms", title, at, "התראה");
                }
            }
        }).start();
    }

    /** הודעות חדשות בקבוצת "איפה הביקורת" → מסך מהבהב (כל הודעה פעם אחת; הודעות ישנות מחצי שעה — לא) */
    private void groupAlert(StatusBarNotification sbn, Bundle x, CharSequence titleCs, String slot, String chat) {
        Context app = getApplicationContext();
        long now = System.currentTimeMillis();
        String lastText = null, lastSender = null;
        final boolean group = x.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION, false) || x.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE) != null;
        Parcelable[] msgs = x.getParcelableArray(Notification.EXTRA_MESSAGES);
        if (msgs != null && msgs.length > 0) {
            for (Parcelable p : msgs) {
                if (!(p instanceof Bundle)) continue;
                Bundle m = (Bundle) p;
                CharSequence t = m.getCharSequence("text");
                long time = m.getLong("time", 0);
                CharSequence who = m.getCharSequence("sender");
                if (who == null && android.os.Build.VERSION.SDK_INT >= 28) {
                    Object person = m.get("sender_person");
                    if (person instanceof android.app.Person) who = ((android.app.Person) person).getName();
                }
                // בלי שולח: בקבוצה = הודעה שנשלחה מהטלפון הזה. בשיחה פרטית (צ'אט הבדיקה) וואטסאפ לא תמיד נותן שולח — משתמשים בשם הצ'אט
                if (who == null && !group) who = chat;
                if (t == null || who == null) continue;
                if (time > 0 && now - time > 30 * 60_000) continue;
                if (!Bridge.firstTime(app, "grp|" + chat + "|" + time + "|" + t)) continue;
                lastText = t.toString().trim(); lastSender = who.toString().trim();
            }
        } else {
            // גרסאות ישנות: הכותרת "קבוצה: שולח" או "שולח @ קבוצה", הטקסט — ההודעה
            CharSequence t = x.getCharSequence(Notification.EXTRA_TEXT);
            if (t != null && now - sbn.getPostTime() < 30 * 60_000 && Bridge.firstTime(app, "grp|" + chat + "|" + sbn.getPostTime() + "|" + t)) {
                lastText = t.toString().trim();
                String title = titleCs == null ? "" : titleCs.toString();
                int at = title.indexOf(" @ "), colon = title.indexOf(": ");
                lastSender = at > 0 ? title.substring(0, at) : colon > 0 ? title.substring(colon + 2) : "";
            }
        }
        if (lastText == null || lastText.isEmpty() || looksLikeSystem(lastText)) {
            Bridge.prefs(app).edit().putString("last_wa_why", "הצ'אט תואם אבל לא נמצאה הודעה חדשה להצגה (ישנה מחצי שעה, כבר הוצגה, או הודעה שלך)").apply();
            return;
        }
        Bridge.prefs(app).edit().putLong("seen_grp", now).putString("last_wa_why", "הוצגה התראה דחופה").apply();
        GroupAlert.show(app, "test".equals(slot) ? "בדיקה · " + chat : GroupAlert.group(app), lastSender, lastText);
    }

    /** מה ראה המאזין בפעם האחרונה מוואטסאפ (שם הצ'אט כפי שמופיע בהתראה) — מוצג במסך האפליקציה, לאיתור תקלות */
    private void trace(CharSequence chatName, String slot) {
        Bridge.prefs(getApplicationContext()).edit()
            .putLong("last_wa_at", System.currentTimeMillis())
            .putString("last_wa_chat", GroupAlert.clean(chatName))
            .putString("last_wa_why", slot == null ? "לא תואם לצ'אט הראשי או לצ'אט הבדיקה" : "תואם (" + ("test".equals(slot) ? "בדיקה" : "ראשי") + ")")
            .apply();
    }

    private static boolean isSmsApp(String pkg) {
        for (String p : SMS_APPS) if (p.equals(pkg)) return true;
        return false;
    }

    private static boolean isWhatsApp(String pkg) {
        for (String p : PACKAGES) if (p.equals(pkg)) return true;
        return false;
    }

    /** "2 הודעות חדשות", "מתקשר…" וכדומה */
    private static boolean looksLikeSystem(String t) {
        return t.matches("^\\d+ (הודעות חדשות|הודעות|new messages|messages)$") || t.startsWith("📞") || t.equals("Checking for new messages");
    }

    /** מספר טלפון מתוך הכותרת, או מאנשי הקשר לפי השם (אם ניתנה הרשאה); ריק אם לא נמצא */
    static String phoneOf(Context c, String title) {
        String digits = title.replaceAll("[^\\d+]", "");
        if (digits.replace("+", "").length() >= 9 && title.replaceAll("[\\d+\\s()\\-‪-‮⁦-⁩]", "").isEmpty()) return digits;
        try (Cursor cur = c.getContentResolver().query(ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                new String[]{ ContactsContract.CommonDataKinds.Phone.NUMBER },
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " = ?", new String[]{ title }, null)) {
            if (cur != null && cur.moveToFirst()) return cur.getString(0);
        } catch (Exception ignored) {}   // אין הרשאה לאנשי קשר — מזהים לפי שם במערכת
        return "";
    }
}
