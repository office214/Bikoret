package il.kiryatmoshe.bikoret.sms;

import android.app.Notification;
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
    private static final String[] PACKAGES = { "com.whatsapp", "com.whatsapp.w4b" };

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        if (sbn == null || !isWhatsApp(sbn.getPackageName())) return;
        Notification n = sbn.getNotification();
        if (n == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;     // סיכום של כמה שיחות — מדלגים
        Bundle x = n.extras;
        if (x == null) return;
        if (x.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION, false)) return;      // קבוצה
        if (x.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE) != null) return;   // קבוצה (גרסאות ישנות)
        CharSequence titleCs = x.getCharSequence(Notification.EXTRA_TITLE);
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
                if (!Bridge.firstTime(app, "wa|" + title + "|" + parts[0] + "|" + text)) continue;
                if (looksLikeSystem(text)) continue;
                Bridge.handle(app, number, text, "whatsapp", title);
            }
        }).start();
    }

    private static boolean isWhatsApp(String pkg) {
        for (String p : PACKAGES) if (p.equals(pkg)) return true;
        return false;
    }

    /** "2 הודעות חדשות", "מתקשר…" וכדומה */
    private static boolean looksLikeSystem(String t) {
        return t.matches("^\\d+ (הודעות חדשות|new messages)$") || t.startsWith("📞") || t.equals("Checking for new messages");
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
