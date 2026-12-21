package il.kiryatmoshe.bikoret.sms;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;

/**
 * שומר את האפליקציה ערה: התראה קבועה ושקטה "הקליטה פעילה" (כך אנדרואיד לא מרדים אותה כשהמסך כבוי),
 * ובכל שתי דקות מודיע ל"ביקורת" שהטלפון מחובר — כדי שבמסך הביקורת תופיע אזהרה אם הוא שותק.
 * הדיווח: רק "אני כאן" (בלי שום הודעה), ובאותה הזדמנות נשלחות שוב הודעות שנתקעו (אין רשת וכו').
 */
public class KeepAlive extends Service {
    private static final String CH = "keepalive";
    private static final long EVERY = 2 * 60_000;
    private HandlerThread thread;
    private Handler h;

    static void start(Context c) {
        Intent i = new Intent(c, KeepAlive.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
        } catch (Exception ignored) {}   // אנדרואיד לא תמיד מאפשר להפעיל מהרקע — יופעל בפתיחה הבאה של האפליקציה
    }

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) nm.createNotificationChannel(new NotificationChannel(CH, "קליטה פעילה", NotificationManager.IMPORTANCE_MIN));
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, CH)
            .setSmallIcon(R.drawable.icon)
            .setContentTitle("ביקורת – הקליטה פעילה")
            .setContentText("תשובות התלמידים מועברות למערכת בזמן ביקורת")
            .setContentIntent(open)
            .setOngoing(true)
            .build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(1, n);
        thread = new HandlerThread("keepalive");
        thread.start();
        h = new Handler(thread.getLooper());
        h.post(tick);
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            try { WaListener.ensure(KeepAlive.this); } catch (Exception ignored) {}   // מאזין ההתראות מחובר + השלמה
            ListenerWatch.check(KeepAlive.this);   // מנותק יותר מכמה דקות — אזהרה בולטת עם כפתור לחיבור מחדש
            try {
                if (Bridge.validUrl(Bridge.url(KeepAlive.this))) {
                    Bridge.flush(KeepAlive.this);
                    Bridge.status(KeepAlive.this);   // "אני כאן" — השרת רושם מתי הטלפון דיווח לאחרונה
                    Bridge.sweep(KeepAlive.this);    // קריאה רציפה, אם הופעלה
                }
            } catch (Exception ignored) {}
            h.postDelayed(this, EVERY);
        }
    };

    @Override public int onStartCommand(Intent i, int flags, int id) { return START_STICKY; }
    @Override public IBinder onBind(Intent i) { return null; }
    @Override public void onDestroy() { if (thread != null) thread.quitSafely(); super.onDestroy(); }
}
