package il.kiryatmoshe.bikoret.sms;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.os.PowerManager;

/**
 * קבוצת הוואטסאפ "איפה הביקורת": כל הודעה בקבוצה מדליקה את המסך (גם כשהוא נעול) ומציגה מסך מהבהב בצבע חרדל
 * עם משולש אזהרה והטקסט שנשלח. תמיד — לא קשור לחלון הקליטה של הביקורת, ושום דבר לא נשלח מהטלפון.
 */
final class GroupAlert {
    static final String DEFAULT_GROUP = "איפה הביקורת";
    private static final String CH = "group_alert_v1";
    private static final int ID = 7;

    static String group(Context c) {
        String g = Bridge.prefs(c).getString("alert_group", DEFAULT_GROUP);
        return g == null || g.trim().isEmpty() ? DEFAULT_GROUP : g.trim();
    }

    /** רק אותיות (בלי רווחים, אימוג'י, מספרים וסימנים) — "איפה הביקורת 2 📍" → "איפההביקורת" */
    private static String letters(String s) {
        return s == null ? "" : s.replaceAll("[^\\p{L}]", "").toLowerCase();
    }

    /** האם שם השיחה הוא הקבוצה (מכיל את השם שהוגדר) */
    static boolean matches(Context c, CharSequence title) {
        String t = letters(title == null ? null : title.toString()), g = letters(group(c));
        return !g.isEmpty() && t.contains(g);
    }

    static void show(Context c, String sender, String text) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CH) == null) {
            NotificationChannel ch = new NotificationChannel(CH, "איפה הביקורת — התראה דחופה", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("הודעה בקבוצת הוואטסאפ: מדליק את המסך ומהבהב בחרדל");
            ch.enableVibration(true);
            ch.setVibrationPattern(new long[]{0, 600, 250, 600, 250, 900});
            ch.enableLights(true);
            ch.setLightColor(0xFFE1AD01);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            ch.setBypassDnd(true);   // בפועל רק אם המשתמש אישר "עקיפת נא לא להפריע" לערוץ הזה
            ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            nm.createNotificationChannel(ch);
        }
        Intent i = new Intent(c, AlertActivity.class)
            .putExtra("text", text).putExtra("sender", sender).putExtra("at", System.currentTimeMillis())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, (int) (System.currentTimeMillis() & 0xffff), i,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CH) : new Notification.Builder(c);
        b.setSmallIcon(R.drawable.icon)
            .setContentTitle("⚠ " + group(c))
            .setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text + (sender == null || sender.isEmpty() ? "" : "\n— " + sender)))
            .setCategory(Notification.CATEGORY_ALARM)
            .setPriority(Notification.PRIORITY_MAX)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setColor(0xFFE1AD01)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .setFullScreenIntent(pi, true);
        nm.notify(ID, b.build());

        // גיבוי: אם יש אישור "הצגה מעל אפליקציות אחרות" — פותחים את המסך המהבהב ישירות (עובד גם כשהמסך המלא לא אושר)
        if (overlayAllowed(c)) {
            try { c.startActivity(i); } catch (Exception ignored) {}
        }

        // מדליק את המסך לרגע גם אם המערכת לא מפעילה את המסך המלא (כמה שניות, ואז המסך המלא מחזיק אותו דלוק)
        try {
            PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
            @SuppressWarnings("deprecation")
            PowerManager.WakeLock wl = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP, "bikoret:alert");
            wl.acquire(8_000);
        } catch (Exception ignored) {}
    }

    static boolean overlayAllowed(Context c) {
        return Build.VERSION.SDK_INT < 23 || android.provider.Settings.canDrawOverlays(c);
    }

    /** האם אנדרואיד מרשה מסך מלא (באנדרואיד 14 ומעלה צריך לאשר פעם אחת) */
    static boolean fullScreenAllowed(Context c) {
        if (Build.VERSION.SDK_INT < 34) return true;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        return nm != null && nm.canUseFullScreenIntent();
    }
}
