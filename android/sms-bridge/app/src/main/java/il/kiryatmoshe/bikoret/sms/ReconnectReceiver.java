package il.kiryatmoshe.bikoret.sms;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;

/** כפתור "חיבור מחדש" שבהתראת האזהרה */
public class ReconnectReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        final Context app = c.getApplicationContext();
        WaListener.reconnect(app, true);
        new Handler(Looper.getMainLooper()).postDelayed(() -> ListenerWatch.check(app), 3000);   // אם התחבר — האזהרה נעלמת
    }
}
