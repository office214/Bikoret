import { body, handler, HttpError } from '@/lib/http';
import { db, audit } from '@/lib/db';
import { getSetting } from '@/lib/secure';
import { SMS_TEST_KEY } from '@/lib/reviews';
import { normalizePhone, relaySend, waDirect, waGroup } from '@/lib/whatsapp';
import { cleanPlace, emergencyText } from '@/lib/emergencyText';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** לאן תישלח הודעת החירום (קבוצת הוואטסאפ של הישיבה, אותה קבוצה שמקבלת את פתיחת הביקורת) */
export const GET = handler(async () => {
  const g = await waGroup();
  return { ready: waDirect() && !!g, group: g?.name || null, test: !!(await getSetting(SMS_TEST_KEY)) };
});

/**
 * "ביקורת אמת נראית בישיבה אחרת": הודעה אחת לקבוצת הוואטסאפ של הישיבה, דרך אותו חיבור ישיר ואותן מגבלות שליחה כמו שאר ההודעות.
 * מצב בדיקה (של ה-SMS) חל גם כאן — ההודעה הולכת רק למספר הבדיקה. אותה הודעה פעמיים בתוך 3 דקות — נחסמת (לחיצה כפולה).
 */
export const POST = handler(async (req, user) => {
  if (!waDirect()) throw new HttpError(409, 'וואטסאפ ישיר לא מוגדר');
  const b = await body<{ place?: string; withWord?: boolean }>(req);
  const place = cleanPlace(b.place || '');
  if (place.length < 2) throw new HttpError(400, 'חסר שם הישיבה');
  const g = await waGroup();
  if (!g) throw new HttpError(409, 'עוד לא נבחרה קבוצת וואטסאפ (ניהול ← מסך ראש הישיבה)');
  const text = emergencyText(place, b.withWord !== false);

  const sql = await db();
  const [dup] = await sql`select 1 from audit_log where action in ('emergency-sent', 'emergency-test') and at > now() - interval '3 minutes' and detail->>'text' = ${text} limit 1`;
  if (dup) throw new HttpError(429, 'הודעה זהה כבר נשלחה לפני רגע');

  const testPhone = normalizePhone(String((await getSetting(SMS_TEST_KEY)) || ''));
  try {
    if (testPhone) await relaySend({ phone: testPhone }, `🧪 מצב בדיקה – ההודעה הייתה אמורה להגיע אל: הקבוצה "${g.name}"\n\n${text}`, 'ביקורת – חירום (בדיקה)');
    else await relaySend({ group: g.id }, text, `ביקורת – חירום – ${g.name}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await audit(user.email, 'emergency-failed', { place, group: g.name, error: msg });
    throw new HttpError(502, msg);
  }
  await audit(user.email, testPhone ? 'emergency-test' : 'emergency-sent', { place, group: g.name, text });
  return { ok: true, group: g.name, test: !!testPhone };
});
