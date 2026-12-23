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

    /** צ'אט הבדיקה (ריק = אין) — למשל שיחה פרטית עם חבר, כדי לבדוק שההתראה עובדת */
    static String test(Context c) {
        String g = Bridge.prefs(c).getString("alert_test", "");
        return g == null ? "" : g.trim();
    }

    /** slot = "alert_group" / "alert_test"; exact = נבחר מהרשימה (התאמה מדויקת לשם הצ'אט) */
    static void set(Context c, String slot, String name, boolean exact) {
        Bridge.prefs(c).edit().putString(slot, name == null ? "" : name.trim()).putBoolean(slot + "_exact", exact).apply();
    }

    static boolean exact(Context c, String slot) { return Bridge.prefs(c).getBoolean(slot + "_exact", false); }

    /** רק אותיות (בלי רווחים, אימוג'י, מספרים וסימנים) — "איפה הביקורת 2 📍" → "איפההביקורת" */
    private static String letters(String s) {
        return s == null ? "" : s.replaceAll("[^\\p{L}]", "").toLowerCase();
    }

    /** השם כפי שהוא, בלי סימני כיווון נסתרים ורווחים כפולים */
    static String clean(CharSequence s) {
        return s == null ? "" : s.toString().replaceAll("[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]", "").trim().replaceAll("\\s+", " ");
    }

    private static boolean matchSlot(Context c, String slot, String want, String chat) {
        if (want.isEmpty() || chat.isEmpty()) return false;
        // נבחר מהרשימה: אותו שם. אם יש הבדל קטן (אימוג'י, רווחים, מירכאות) — אותן אותיות בדיוק
        if (exact(c, slot)) return clean(want).equalsIgnoreCase(chat) || (!letters(want).isEmpty() && letters(want).equals(letters(chat)));
        String w = letters(want);
        return !w.isEmpty() && letters(chat).contains(w);
    }

    /** "main" / "test" / null — האם הצ'אט הזה (שם הקבוצה, או שם איש הקשר בשיחה פרטית) הוא אחד מהשניים */
    static String which(Context c, CharSequence chatName) {
        String chat = clean(chatName);
        if (matchSlot(c, "alert_group", group(c), chat)) return "main";
        if (matchSlot(c, "alert_test", test(c), chat)) return "test";
        return null;
    }

    // ------------------------------------------------------------------ הצ'אטים שנראו בהתראות (לבחירה מהרשימה)
    /** כל צ'אט וואטסאפ שהגיעה ממנו התראה נשמר (רק השם והשעה, בלי תוכן) — עד 300 האחרונים */
    static synchronized void remember(Context c, CharSequence name) {
        String n = clean(name);
        if (n.isEmpty() || n.equalsIgnoreCase("WhatsApp")) return;
        try {
            org.json.JSONObject o = new org.json.JSONObject(Bridge.prefs(c).getString("wa_chats", "{}"));
            long prev = o.optLong(n, 0), now = System.currentTimeMillis();
            if (now - prev < 60_000) return;
            o.put(n, now);
            if (o.length() > 300) {
                String oldest = null; long t = Long.MAX_VALUE;
                for (java.util.Iterator<String> it = o.keys(); it.hasNext(); ) { String k = it.next(); if (o.optLong(k) < t) { t = o.optLong(k); oldest = k; } }
                if (oldest != null) o.remove(oldest);
            }
            Bridge.prefs(c).edit().putString("wa_chats", o.toString()).apply();
        } catch (Exception ignored) {}
    }

    /** הצ'אטים שמתאימים לחיפוש (כל המילים, בכל מקום בשם), מהאחרון שנראה */
    static java.util.List<String> chats(Context c, String q) {
        java.util.List<String> out = new java.util.ArrayList<>();
        try {
            final org.json.JSONObject o = new org.json.JSONObject(Bridge.prefs(c).getString("wa_chats", "{}"));
            for (java.util.Iterator<String> it = o.keys(); it.hasNext(); ) out.add(it.next());
            String[] words = clean(q).toLowerCase().split(" ");
            java.util.Iterator<String> it = out.iterator();
            while (it.hasNext()) {
                String k = it.next().toLowerCase();
                for (String w : words) if (!w.isEmpty() && !k.contains(w)) { it.remove(); break; }
            }
            out.sort((a, b) -> Long.compare(o.optLong(b), o.optLong(a)));
        } catch (Exception ignored) {}
        // גם אנשי הקשר בטלפון (אם אושרה גישה): בשיחה פרטית ההתראה של וואטסאפ מציגה את השם כפי שהוא שמור כאן.
        // אפשר לחפש לפי שם או לפי מספר.
        for (String n : contacts(c, q)) if (!out.contains(n)) out.add(n);
        return out;
    }

    static boolean contactsAllowed(Context c) {
        return c.checkSelfPermission(android.Manifest.permission.READ_CONTACTS) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    private static java.util.List<String> contacts(Context c, String q) {
        java.util.List<String> out = new java.util.ArrayList<>();
        String t = clean(q);
        if (t.isEmpty() || !contactsAllowed(c)) return out;
        String digits = t.replaceAll("\\D", "");
        android.database.Cursor cur = null;
        try {
            android.net.Uri uri = android.provider.ContactsContract.CommonDataKinds.Phone.CONTENT_URI;
            String name = android.provider.ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME;
            String sel; String[] args;
            if (digits.length() >= 4 && digits.length() * 2 >= t.replace(" ", "").length()) {
                // לפי מספר: 9 הספרות האחרונות (בלי 0 / 972 בהתחלה)
                String d = digits.length() > 9 ? digits.substring(digits.length() - 9) : digits.replaceFirst("^0", "");
                sel = "replace(replace(replace(" + android.provider.ContactsContract.CommonDataKinds.Phone.NUMBER + ",'-',''),' ',''),'+','') LIKE ?";
                args = new String[]{"%" + d + "%"};
            } else {
                String[] words = t.split(" ");
                StringBuilder sb = new StringBuilder();
                args = new String[words.length];
                for (int i = 0; i < words.length; i++) { if (i > 0) sb.append(" AND "); sb.append(name).append(" LIKE ?"); args[i] = "%" + words[i] + "%"; }
                sel = sb.toString();
            }
            cur = c.getContentResolver().query(uri, new String[]{name}, sel, args, name + " ASC");
            while (cur != null && cur.moveToNext() && out.size() < 20) {
                String n = clean(cur.getString(0));
                if (!n.isEmpty() && !out.contains(n)) out.add(n);
            }
        } catch (Exception ignored) {
        } finally { if (cur != null) cur.close(); }
        return out;
    }

    // ------------------------------------------------------------------ ערימת התראות שעוד לא אושרו (החדשה ראשונה)
    /** נשמרת עד "הבנתי" — כך אפשר לראות כמה הודעות הגיעו מאז הפעם האחרונה, כל אחת עם השעה שלה */
    static final class Item {
        final String chat, sender, text; final long at;
        Item(String chat, String sender, String text, long at) { this.chat = chat; this.sender = sender; this.text = text; this.at = at; }
    }
    private static final int MAX_STACK = 30;
    private static final long STACK_TTL = 12L * 3600_000;

    static synchronized java.util.List<Item> stack(Context c) {
        java.util.List<Item> out = new java.util.ArrayList<>();
        try {
            org.json.JSONArray a = new org.json.JSONArray(Bridge.prefs(c).getString("alert_stack", "[]"));
            long now = System.currentTimeMillis();
            for (int i = 0; i < a.length(); i++) {
                org.json.JSONObject o = a.getJSONObject(i);
                long at = o.optLong("at", 0);
                if (now - at > STACK_TTL) continue;
                out.add(new Item(o.optString("chat"), o.optString("sender"), o.optString("text"), at));
            }
        } catch (Exception ignored) {}
        out.sort((x, y) -> Long.compare(y.at, x.at));
        return out;
    }

    private static void save(Context c, java.util.List<Item> l) {
        org.json.JSONArray a = new org.json.JSONArray();
        try {
            for (Item it : l) a.put(new org.json.JSONObject().put("chat", it.chat).put("sender", it.sender).put("text", it.text).put("at", it.at));
        } catch (Exception ignored) {}
        Bridge.prefs(c).edit().putString("alert_stack", a.toString()).apply();
    }

    /** מוסיף לראש הערימה; אותה הודעה בדיוק בתוך 15 שניות (עדכון כפול של וואטסאפ) לא נספרת פעמיים */
    static synchronized void push(Context c, String chat, String sender, String text, long at) {
        java.util.List<Item> l = stack(c);
        for (Item it : l) if (it.chat.equals(chat) && it.text.equals(text) && Math.abs(at - it.at) < 15_000) return;
        l.add(0, new Item(chat, sender == null ? "" : sender, text == null ? "" : text, at));
        while (l.size() > MAX_STACK) l.remove(l.size() - 1);
        save(c, l);
    }

    /** "הבנתי": מוריד את העליונה (החדשה ביותר) — הקודמת עולה במקומה */
    static synchronized void popTop(Context c) {
        java.util.List<Item> l = stack(c);
        if (!l.isEmpty()) l.remove(0);
        save(c, l);
    }

    static synchronized void clearStack(Context c) { Bridge.prefs(c).edit().remove("alert_stack").apply(); }

    static void show(Context c, String sender, String text) { show(c, group(c), sender, text); }

    /** chat = הכותרת שעל המסך המהבהב (שם הקבוצה, או "בדיקה · שם") */
    static void show(Context c, String chat, String sender, String text) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        long now = System.currentTimeMillis();
        push(c, chat, sender, text, now);
        java.util.List<Item> pend = stack(c);
        int pending = pend.size();
        StringBuilder sbn = new StringBuilder();
        for (Item it : pend) { if (sbn.length() > 0) sbn.append("\n"); sbn.append(new java.text.SimpleDateFormat("HH:mm", java.util.Locale.getDefault()).format(new java.util.Date(it.at))).append(" — ").append(it.text); }
        String all = pending > 1 ? sbn.toString() : text;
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
            .putExtra("text", text).putExtra("sender", sender).putExtra("chat", chat).putExtra("at", now)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(c, (int) (System.currentTimeMillis() & 0xffff), i,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CH) : new Notification.Builder(c);
        b.setSmallIcon(R.drawable.icon)
            .setContentTitle("⚠ " + chat + (pending > 1 ? " · " + pending + " הודעות" : ""))
            .setContentText(all.replace("\n", "  |  "))
            .setStyle(new Notification.BigTextStyle().bigText(all + (pending > 1 || sender == null || sender.isEmpty() ? "" : "\n— " + sender)))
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
