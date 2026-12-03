package il.kiryatmoshe.bikoret.sms;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** אחרי הפעלה מחדש של הטלפון / עדכון של האפליקציה — הקליטה חוזרת לפעול לבד */
public class Boot extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) { KeepAlive.start(c.getApplicationContext()); }
}
