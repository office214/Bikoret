import { body, handler, HttpError } from '@/lib/http';
import { db, audit } from '@/lib/db';
import { getSetting } from '@/lib/secure';
import { SMS_TEST_KEY } from '@/lib/reviews';
import { normalizePhone, relaySend, waDirect, waGroup } from '@/lib/whatsapp';
import { cleanPlace, emergencyText } from '@/lib/emergencyText';
import { send019, smsSettings, toInternational972, validMobile } from '@/lib/sms';
import { readCentralStudents } from '@/lib/students';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** מספרי הנייד של כל תלמידי 00 ו-02 (בלי הבחנה בין המוסדות ובין בוקר/צהריים; רק מי שעדיין לומד), בלי כפילויות */
async function studentPhones(): Promise<string[]> {
  const all = await readCentralStudents();
  const set = new Set<string>();
  for (const s of all) {
    if (!['00', '02'].includes(s.talmud)) continue;
    const p = toInternational972(s.phone);
    if (validMobile(p)) set.add(p);
  }
  return [...set];
}

/** לאן תישלח הודעת החירום: קבוצת הוואטסאפ של הישיבה + כמה תלמידים יקבלו SMS */
export const GET = handler(async () => {
  const g = await waGroup();
  let sms = 0;
  try { sms = (await studentPhones()).length; } catch {}
  return { wa: waDirect() && !!g, group: g?.name || null, sms, test: !!(await getSetting(SMS_TEST_KEY)) };
});

type Res = 'ok' | 'no' | null;

/**
 * "ביקורת אמת מתקיימת במקום אחר": הודעה לקבוצת הוואטסאפ של הישיבה (החיבור הישיר הקיים) ו/או SMS לכל תלמידי 00 ו-02.
 * מצב בדיקה חל על שניהם — הכול הולך רק למספר הבדיקה. אותה הודעה לאותו ערוץ פעמיים בתוך 3 דקות — נחסמת.
 */
export const POST = handler(async (req, user) => {
  const b = await body<{ place?: string; wa?: boolean; sms?: boolean }>(req);
  const place = cleanPlace(b.place || '');
  if (place.length < 2) throw new HttpError(400, 'חסר המקום');
  if (!b.wa && !b.sms) throw new HttpError(400, 'לא נבחר ערוץ שליחה');
  const text = emergencyText(place);
  const sql = await db();
  const testPhone = normalizePhone(String((await getSetting(SMS_TEST_KEY)) || ''));
  const out: { wa: Res; sms: Res; errors: string[]; test: boolean; sent?: number } = { wa: null, sms: null, errors: [], test: !!testPhone };

  const dup = async (ch: string) => {
    const [d] = await sql`select 1 from audit_log where action in ('emergency-sent', 'emergency-test') and at > now() - interval '3 minutes' and detail->>'text' = ${text} and detail->>'channel' = ${ch} limit 1`;
    return !!d;
  };

  if (b.wa) {
    try {
      if (!waDirect()) throw new Error('וואטסאפ ישיר לא מוגדר');
      const g = await waGroup();
      if (!g) throw new Error('עוד לא נבחרה קבוצת וואטסאפ (ניהול ← מסך ראש הישיבה)');
      if (await dup('wa')) throw new Error('הודעה זהה כבר נשלחה לוואטסאפ לפני רגע');
      if (testPhone) await relaySend({ phone: testPhone }, `🧪 מצב בדיקה – ההודעה הייתה אמורה להגיע אל: הקבוצה "${g.name}"\n\n${text}`, 'ביקורת – חירום (בדיקה)');
      else await relaySend({ group: g.id }, text, `ביקורת – חירום – ${g.name}`);
      await audit(user.email, testPhone ? 'emergency-test' : 'emergency-sent', { channel: 'wa', place, group: g.name, text });
      out.wa = 'ok';
    } catch (e) {
      out.wa = 'no'; out.errors.push('וואטסאפ: ' + (e instanceof Error ? e.message : String(e)));
      await audit(user.email, 'emergency-failed', { channel: 'wa', place, error: out.errors[out.errors.length - 1] });
    }
  }

  if (b.sms) {
    try {
      if (await dup('sms')) throw new Error('הודעה זהה כבר נשלחה ב-SMS לפני רגע');
      const settings = await smsSettings();
      const phones = await studentPhones();
      if (!phones.length) throw new Error('לא נמצאו מספרי נייד של תלמידים');
      if (testPhone) {
        await send019(settings, [toInternational972(testPhone)], `[בדיקה — היה נשלח ל-${phones.length} תלמידים]\n${text}`);
        out.sent = 0;
      } else {
        for (let i = 0; i < phones.length; i += 100) await send019(settings, phones.slice(i, i + 100), text);
        out.sent = phones.length;
      }
      await audit(user.email, testPhone ? 'emergency-test' : 'emergency-sent', { channel: 'sms', place, count: phones.length, text });
      out.sms = 'ok';
    } catch (e) {
      out.sms = 'no'; out.errors.push('SMS: ' + (e instanceof Error ? e.message : String(e)));
      await audit(user.email, 'emergency-failed', { channel: 'sms', place, error: out.errors[out.errors.length - 1] });
    }
  }
  return out;
});
