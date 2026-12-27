# ביקורת — כללי תחום שחשוב לזכור

## ביקורת פנימית מול ביקורת אמת
- `type` של ביקורת: `פנימית` או `חיצונית 00` / `חיצונית 02` (= "ביקורת אמת"; `isReal()` ב-app/ui/App.tsx).
- **ניתוח תשובות ה-SMS שהתלמידים שולחים חזרה — לביקורת פנימית בלבד.** קליטת התשובות (אפליקציית ההעברה בטלפון,
  וואטסאפ מההתראות), ניתוח מרוכז ב-Gemini (כפתור "נתח הודעות" — קריאה אחת לכל ההודעות, אין קריאות בזמן אמת), כרטיסיות "ממתינות לאישור", "סומנו לבד", הבהוב/פס חרדל של סימון מ-SMS.
  - השרת: `openWindow()` ב-lib/inbound.ts פותח חלון קליטה רק לביקורת פנימית.
  - המסך: `useReplies` מקבל מזהה רק לביקורת פנימית.
- **שליחת SMS יוצאים — בשני סוגי הביקורת.** בביקורת אמת: הודעת ההתראה ("להגיע מיד" + קישור לחמ"ל) וגם SMS למי שלא ענה / עוד לא הגיע.
  אסור לחסום אותם. החמ"ל (/hamal) — לביקורת אמת בלבד.
- סטטוסים: פנימית — נוכח / בישוב / חסר / לא ענה / נרשם (ברירת מחדל "לא ענה"); אמת — נוכח / חסר / נרשם (ברירת מחדל "חסר").
- **דף יציאות → "נרשם".** הרישומים נמצאים באפליקציית המזכירות (office214/mazkirut, lib/exits.js). בפתיחת ביקורת וכל דקה
  `syncExits` (lib/exitsSync.ts) שואל `${MAZKIRUT_URL}/api/exits/out` (כותרת x-exits-key = EXITS_API_KEY) ומסמן "נרשם" (updated_by 'דף יציאות')
  רק מי שעדיין בסטטוס ההתחלתי ולא סומן ידנית; יציאה שבוטלה מחזירה לסטטוס ההתחלתי. בשני סוגי הביקורת. בלי משתני הסביבה — לא עושה כלום.

- **העוזר האישי (שלט רחוק)** — lib/assistant.ts, app/api/assistant. כשהקריאה מופעלת בעוזר, הטלפון מעביר SMS גם בלי ביקורת פתוחה;
  נשמרים רק SMS ממספרים ניידים (בלי קודי אימות) ל-7 ימים. לא נוגע במערכת התשובות של הביקורת.

## Requests log — requests-log.json (keep it with every change)
The admin screen shows requests-log.json (repo root) as "יומן בקשות": the user reads it to see what he asked for and where each request stands. It is documentation only.
- Every change request from the user (in chat, or through the floating Claude button) gets an entry, committed together with the change. A message with several requests → one entry for each.
- Entry: `{ "at": "YYYY-MM-DD HH:MM", "status": "...", "text": "...", "more": "..." }` – newest first.
  - `at`: Israel time, when he asked.
  - Minimal – he asked for as little text as possible.
  - `text`: a few Hebrew words – what was asked (not how it was done).
  - `more`: usually none. Only when something is left for him (a test, a setup, a decision) – one short Hebrew line.
  - No personal data (ת"ז, students' phones, addresses).
- `status`: `done` · `waiting` (needs him: an answer, a test, a setup) · `open` (not done yet) · `partial` · `failed` (why, in `more`) · `dropped` · `suggest`.
- When a later step settles an earlier entry (a test passed, a setup was made, a fix replaced it), update that entry's status. Otherwise don't rewrite old entries.
- A request that touches several of the Yeshiva Gedola apps (mazkirut, milgana, bikoret) gets an entry in each one's log.
- Suggestions: `"status": "suggest"` plus a unique `"id"` (e.g. `"s-2026-12-14-mazkirut-1"`). The screen offers אישור / לא; an approved one reaches Claude through the floating-button routine with its id – do it, then set that entry to `done` (or `failed` with the reason).

## אפליקציית SMS (android/sms-bridge) — תיקונים שממתינים לגרסה הבאה
לא בונים גרסה חדשה רק בשביל אלה; מצרפים אותם כשבונים גרסה מסיבה אחרת (ואז מסמנים אותם כבוצעו כאן וביומן הבקשות):
- האייקון של האפליקציה בשורת ההתראות (הפס העליון בטלפון) — היום ריבוע אפור/מלא (`R.drawable.icon` כ-smallIcon), מכוער. להחליף באייקון שקוף בקווי מתאר (מונוכרום, לבן על שקוף), למשל מעטפה/בועת הודעה.

