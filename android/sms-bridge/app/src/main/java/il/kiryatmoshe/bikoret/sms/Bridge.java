package il.kiryatmoshe.bikoret.sms;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * הקשר עם מערכת "ביקורת": הכתובת הסודית (מניהול ← הודעות SMS), שאלה אם הקליטה פתוחה, והעברת הודעה.
 * הודעה שלא הצליחה לעבור (אין רשת) נשמרת בטלפון ונשלחת שוב בהזדמנות הבאה — אבל רק אם הקליטה עדיין פתוחה.
 */
final class Bridge {
    private static final String PREFS = "bridge";
    private Bridge() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    static String url(Context c) { return prefs(c).getString("url", ""); }

    /** הכתובת חייבת להיות של מערכת ביקורת ולכלול את המפתח (?k=) */
    static boolean validUrl(String u) {
        return u != null && u.startsWith("https://") && u.contains("/api/inbound/sms?k=") && u.length() < 300;
    }

    static String http(String method, String u, String body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(12000);
        c.setRequestMethod(method);
        if (body != null) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            try (OutputStream o = c.getOutputStream()) { o.write(body.getBytes(StandardCharsets.UTF_8)); }
        }
        int code = c.getResponseCode();
        InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream();
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        if (in != null) { byte[] buf = new byte[4096]; int n; while ((n = in.read(buf)) > 0) b.write(buf, 0, n); in.close(); }
        c.disconnect();
        if (code == 403) throw new Exception("הכתובת לא תקינה (אולי הוחלפה בניהול)");
        if (code >= 400) throw new Exception("שגיאה " + code);
        return b.toString("UTF-8");
    }

    /** האם הקליטה פתוחה עכשיו (ביקורת פתוחה + SMS ב-24 השעות האחרונות) */
    static JSONObject status(Context c) throws Exception {
        return new JSONObject(http("GET", url(c), null));
    }

    static void post(Context c, String from, String text, String channel, String name) throws Exception { post(c, from, text, channel, name, 0); }

    /** at > 0: הודעה ישנה (קריאה רטרואקטיבית) — עם השעה המקורית שלה. מחזיר מה השרת עשה איתה */
    static String post(Context c, String from, String text, String channel, String name, long at) throws Exception {
        JSONObject j = new JSONObject();
        if (at > 0) j.put("at", at);
        j.put("from", from == null ? "" : from);
        j.put("text", text);
        j.put("channel", channel);
        if (name != null && !name.isEmpty()) j.put("name", name);
        return new JSONObject(http("POST", url(c), j.toString())).optString("result");
    }

    /**
     * קריאה רטרואקטיבית: כל ה-SMS שהגיעו לטלפון מהשעה from — נשלחים ל"ביקורת" עם השעה המקורית, מהישן לחדש.
     * רק כשהקליטה פתוחה. מה שכבר נקלט לא נקלט שוב, ומה שסומן ידנית לא משתנה (זה נבדק בשרת).
     */
    static String backfill(Context c, long from) throws Exception {
        if (!status(c).optBoolean("open")) return "⚪ הקליטה סגורה עכשיו (אין ביקורת פנימית פתוחה) — לא נשלח כלום";
        return send(c, from, true);
    }

    /**
     * קריאה רציפה: אחרי שהוזנה שעה — במשך 24 שעות ממנה (או עד שהביקורת נסגרת) האפליקציה בודקת לבד,
     * בכל התעוררות (כל 5 דקות, וכשמגיע SMS), שאין SMS שפוספס, ומשלימה אותו. השרת לא קולט הודעה פעמיים.
     */
    static void startSweep(Context c, long from) {
        prefs(c).edit().putLong("sweepFrom", from).putLong("sweepUntil", from + 24L * 3600 * 1000).putLong("swept", from).apply();
    }
    static void stopSweep(Context c) { prefs(c).edit().remove("sweepFrom").remove("sweepUntil").remove("swept").apply(); }
    static long sweepUntil(Context c) { return prefs(c).getLong("sweepUntil", 0); }
    static long sweepFrom(Context c) { return prefs(c).getLong("sweepFrom", 0); }

    static synchronized void sweep(Context c) {
        long until = sweepUntil(c), now = System.currentTimeMillis();
        if (until == 0) return;
        if (now > until) { stopSweep(c); return; }
        if (c.checkSelfPermission(android.Manifest.permission.READ_SMS) != android.content.pm.PackageManager.PERMISSION_GRANTED) return;
        try {
            if (!status(c).optBoolean("open")) { stopSweep(c); note(c, "הקריאה הרציפה הסתיימה — הביקורת נסגרה"); return; }
            // מה שכבר נבדק — לא שוב (עם חפיפה של 10 דקות, ליתר ביטחון; כפילויות לא נקלטות בשרת)
            long from = Math.max(sweepFrom(c), prefs(c).getLong("swept", 0) - 10 * 60_000);
            send(c, from, false);
            prefs(c).edit().putLong("swept", now).apply();
        } catch (Exception ignored) {}
    }

    private static String send(Context c, long from, boolean report) throws Exception {
        android.database.Cursor cur = c.getContentResolver().query(android.net.Uri.parse("content://sms/inbox"),
            new String[]{"address", "body", "date"}, "date >= ?", new String[]{String.valueOf(from)}, "date ASC");
        if (cur == null) return "✗ לא הצלחתי לקרוא את ההודעות בטלפון";
        int sent = 0, marked = 0, dup = 0, other = 0, failed = 0;
        try {
            while (cur.moveToNext()) {
                String addr = cur.getString(0), body = cur.getString(1);
                long at = cur.getLong(2);
                if (addr == null || body == null) continue;
                try {
                    String r = post(c, addr, body, "sms", null, at);
                    sent++;
                    if ("applied".equals(r) || "unclear".equals(r) || "kept".equals(r)) marked++;
                    else if ("duplicate".equals(r)) dup++;
                    else other++;
                } catch (Exception e) { failed++; }
            }
        } finally { cur.close(); }
        if (report) note(c, "קריאה רטרואקטיבית: " + sent + " הודעות");
        else if (marked > 0) note(c, "קריאה רציפה: הושלמו " + marked + " הודעות שפוספסו");
        return "✓ נקראו " + sent + " הודעות: " + marked + " של תלמידים נקלטו, " + dup + " כבר היו במערכת"
            + (other > 0 ? ", " + other + " לא מתלמידים / מלפני הביקורת" : "")
            + (failed > 0 ? "\n⚠ " + failed + " לא נשלחו (רשת) — אפשר ללחוץ שוב, כפילויות לא ייקלטו" : "");
    }

    /** כל הודעה מועברת פעם אחת (התראות של וואטסאפ חוזרות כשהן מתעדכנות) — זוכרים את ה-300 האחרונות */
    static synchronized boolean firstTime(Context c, String key) {
        String h = Integer.toHexString(key.hashCode());
        String seen = prefs(c).getString("seen", "");
        if (seen.contains("|" + h + "|")) return false;
        String next = seen + "|" + h + "|";
        if (next.length() > 16000) next = next.substring(next.length() - 12000);   // כ-1,300 הודעות אחרונות
        prefs(c).edit().putString("seen", next).apply();
        return true;
    }

    /** הודעה אחת: שואלים אם פתוח; אם כן — שולחים. אם אין רשת — שומרים לאחר כך */
    static void handle(Context c, String from, String text) { handle(c, from, text, "sms", null); }

    static void handle(Context c, String from, String text, String channel, String name) { handle(c, from, text, channel, name, 0, null); }

    /** at = שעת ההודעה (אם ידועה): כך השרת מזהה הודעה שהגיעה בשתי דרכים (SMS + התראה) ושומר את הסדר */
    static void handle(Context c, String from, String text, String channel, String name, long at, String via) {
        if (!validUrl(url(c))) return;
        String what = ("whatsapp".equals(channel) ? "וואטסאפ" : "SMS") + (via == null ? "" : " (" + via + ")");
        try {
            if (!status(c).optBoolean("open")) { note(c, "הגיעה הודעת " + what + " — הקליטה סגורה, לא נשלחה"); return; }
            post(c, from, text, channel, name, at);
            note(c, "הועברה הודעת " + what);
        } catch (Exception e) {
            queue(c, from, text, channel, name);
            note(c, "לא הועברה (" + e.getMessage() + ") — תישלח שוב");
        }
    }

    /** שליחה חוזרת של מה שנתקע — רק כל עוד הקליטה פתוחה; הודעות בנות יותר מיום נמחקות */
    static void flush(Context c) {
        JSONArray q = pending(c);
        if (q.length() == 0 || !validUrl(url(c))) return;
        JSONArray left = new JSONArray();
        try {
            boolean open = status(c).optBoolean("open");
            long now = System.currentTimeMillis();
            for (int i = 0; i < q.length(); i++) {
                JSONObject m = q.getJSONObject(i);
                if (!open || now - m.optLong("at") > 24L * 3600 * 1000) continue;
                try { post(c, m.optString("from"), m.getString("text"), m.optString("channel", "sms"), m.optString("name"), m.optLong("at")); } catch (Exception e) { left.put(m); }
            }
        } catch (Exception e) { left = q; }
        prefs(c).edit().putString("queue", left.toString()).apply();
    }

    static JSONArray pending(Context c) {
        try { return new JSONArray(prefs(c).getString("queue", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    private static void queue(Context c, String from, String text, String channel, String name) {
        try {
            JSONArray q = pending(c);
            if (q.length() >= 200) return;
            JSONObject m = new JSONObject();
            m.put("from", from == null ? "" : from); m.put("text", text); m.put("channel", channel); m.put("name", name == null ? "" : name);
            m.put("at", System.currentTimeMillis());
            q.put(m);
            prefs(c).edit().putString("queue", q.toString()).apply();
        } catch (Exception ignored) {}
    }

    /** מה קרה לאחרונה (בלי תוכן ובלי מספר) — מוצג במסך האפליקציה */
    static void note(Context c, String what) {
        String t = new java.text.SimpleDateFormat("dd/MM HH:mm", java.util.Locale.getDefault()).format(new java.util.Date());
        prefs(c).edit().putString("last", t + " · " + what).apply();
    }
}
