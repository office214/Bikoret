package il.kiryatmoshe.bikoret.sms;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Telephony;
import android.telephony.SmsMessage;

import java.util.LinkedHashMap;
import java.util.Map;

/** כל SMS שמגיע לטלפון: מחברים הודעה ארוכה (כמה חלקים) ומעבירים ל-Bridge ברקע */
public class SmsReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (!Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;
        SmsMessage[] parts = Telephony.Sms.Intents.getMessagesFromIntent(intent);
        if (parts == null || parts.length == 0) return;
        final Map<String, StringBuilder> bySender = new LinkedHashMap<>();
        for (SmsMessage p : parts) {
            String from = p.getDisplayOriginatingAddress();
            if (from == null) continue;
            StringBuilder b = bySender.get(from);
            if (b == null) { b = new StringBuilder(); bySender.put(from, b); }
            b.append(p.getDisplayMessageBody());
        }
        final Context app = context.getApplicationContext();
        final long now = System.currentTimeMillis();
        final PendingResult done = goAsync();   // עד ~10 שניות לעבודה ברקע
        new Thread(() -> {
            try {
                KeepAlive.start(app);
                Bridge.flush(app);
                for (Map.Entry<String, StringBuilder> e : bySender.entrySet()) Bridge.handle(app, e.getKey(), e.getValue().toString(), "sms", null, now, null);
                Bridge.sweep(app);   // קריאה רציפה: אם האפליקציה הייתה רדומה — משלימה מה שפוספס
            } finally { done.finish(); }
        }).start();
    }
}
