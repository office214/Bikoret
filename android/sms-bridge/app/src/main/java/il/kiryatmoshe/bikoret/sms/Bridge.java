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

    static void post(Context c, String from, String text) throws Exception {
        JSONObject j = new JSONObject();
        j.put("from", from);
        j.put("text", text);
        http("POST", url(c), j.toString());
    }

    /** הודעה אחת: שואלים אם פתוח; אם כן — שולחים. אם אין רשת — שומרים לאחר כך */
    static void handle(Context c, String from, String text) {
        if (!validUrl(url(c))) return;
        try {
            if (!status(c).optBoolean("open")) { note(c, "הגיעה הודעה — הקליטה סגורה, לא נשלחה"); return; }
            post(c, from, text);
            note(c, "הועברה הודעה");
        } catch (Exception e) {
            queue(c, from, text);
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
                try { post(c, m.getString("from"), m.getString("text")); } catch (Exception e) { left.put(m); }
            }
        } catch (Exception e) { left = q; }
        prefs(c).edit().putString("queue", left.toString()).apply();
    }

    static JSONArray pending(Context c) {
        try { return new JSONArray(prefs(c).getString("queue", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    private static void queue(Context c, String from, String text) {
        try {
            JSONArray q = pending(c);
            if (q.length() >= 200) return;
            JSONObject m = new JSONObject();
            m.put("from", from); m.put("text", text); m.put("at", System.currentTimeMillis());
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
