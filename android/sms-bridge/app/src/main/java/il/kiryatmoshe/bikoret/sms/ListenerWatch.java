package il.kiryatmoshe.bikoret.sms;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;

/**
 * שומר על מאזין ההתראות: אם הוא מנותק (או שהגישה להתראות כבויה) — אזהרה בולטת עם כפתור לחיבור מחדש,
 * כדי שתקלה כזאת לא תישאר שקטה ימים. נבדק מ-KeepAlive כל שתי דקות.
 * אזהרה ראשונה אחרי כמה דקות של ניתוק (מסך מלא אם מותר), ותזכורת אחת לשעה כל עוד זה לא תוקן.
 */
final class ListenerWatch {
    private static final String CH = "listener_watch_v1";
    static final int ID = 8;

    /** האם הגישה להתראות מאושרת לאפליקציה בהגדרות המערכת */
    static boolean enabled(Context c) {
        try {
            String s = Settings.Secure.getString(c.getContentResolver(), "enabled_notification_listeners");
            return s != null && s.contains(c.getPackageName());
        } catch (Exception e) { return true; }
    }

    static void check(Context c) {
        try {
            SharedPreferences p = Bridge.prefs(c);
            long now = System.currentTimeMillis();
            if (WaListener.live != null) {
                if (p.getLong("wd_since", 0) != 0) p.edit().remove("wd_since").remove("wd_shown").apply();
                cancel(c);
                return;
            }
            long since = p.getLong("wd_since", 0);
            if (since == 0) { p.edit().putLong("wd_since", now).apply(); return; }
            boolean on = enabled(c);
            if (now - since < (on ? 4 : 2) * 60_000L) return;        // רגע של חיבור (הפעלה מחדש וכד') — לא מתריעים
            long shown = p.getLong("wd_shown", 0);
            if (shown != 0 && now - shown < 60 * 60_000L) return;    // תזכורת אחת לשעה
            p.edit().putLong("wd_shown", now).apply();
            show(c, on ? "down" : "off", shown == 0);
        } catch (Exception ignored) {}
    }

    static void cancel(Context c) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(ID);
    }

    static String title(String kind) { return "off".equals(kind) ? "הגישה להתראות כבויה" : "מאזין ההתראות מנותק"; }

    static String body(String kind) {
        return "off".equals(kind)
            ? "בלי גישה להתראות האפליקציה לא רואה הודעות וואטסאפ, ולכן ההתראה הדחופה מהקבוצה \"איפה הביקורת\" לא תקפיץ כלום.\n\nמה לעשות: ללחוץ \"פתיחת הגישה להתראות\" ולהדליק את \"ביקורת – קליטת SMS\"."
            : "אנדרואיד ניתק את המאזין שקורא את התראות הוואטסאפ. עד שיתחבר מחדש, הודעה בקבוצה \"איפה הביקורת\" לא תקפיץ התראה דחופה.\n\nמה לעשות: ללחוץ \"חיבור מחדש\". אם זה לא עוזר — לפתוח את הגישה להתראות, לכבות ולהדליק את \"ביקורת – קליטת SMS\".";
    }

    static void show(Context c, String kind, boolean full) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CH) == null) {
            NotificationChannel ch = new NotificationChannel(CH, "אזהרה: מאזין ההתראות מנותק", NotificationManager.IMPORTANCE_HIGH);
            ch.enableVibration(true);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        Intent screen = new Intent(c, WatchActivity.class).putExtra("kind", kind).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open = PendingIntent.getActivity(c, 801, screen, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent fix = PendingIntent.getBroadcast(c, 802, new Intent(c, ReconnectReceiver.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent settings = PendingIntent.getActivity(c, 803, new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CH) : new Notification.Builder(c);
        b.setSmallIcon(R.drawable.icon)
            .setContentTitle("⚠ " + title(kind))
            .setContentText("ההתראה הדחופה מוואטסאפ לא תעבוד — לחצו לפרטים")
            .setStyle(new Notification.BigTextStyle().bigText(body(kind)))
            .setCategory(Notification.CATEGORY_ERROR)
            .setPriority(Notification.PRIORITY_MAX)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setColor(0xFFB3261E)
            .setOngoing(false)
            .setContentIntent(open);
        if ("off".equals(kind)) b.addAction(new Notification.Action.Builder(null, "פתיחת הגישה להתראות", settings).build());
        else {
            b.addAction(new Notification.Action.Builder(null, "חיבור מחדש", fix).build());
            b.addAction(new Notification.Action.Builder(null, "הגישה להתראות", settings).build());
        }
        if (full) b.setFullScreenIntent(open, true);
        nm.notify(ID, b.build());
        if (full && GroupAlert.overlayAllowed(c)) { try { c.startActivity(screen); } catch (Exception ignored) {} }
    }
}
