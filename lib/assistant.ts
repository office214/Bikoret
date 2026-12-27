import { db } from './db';
import { getSetting, setSetting } from './secure';
import { bridgeSeen } from './inbound';

/*
 * קריאת SMS לעוזר האישי (אפליקציית השלט הרחוק), דרך אותה אפליקציית העברה שבטלפון המזכירות.
 * כבוי כברירת מחדל; מפעילים ומכבים מתוך העוזר. נשמרות רק הודעות ממספרים ניידים רגילים —
 * לא קודי אימות, לא בנקים ושולחים בשם — ונמחקות אחרי 7 ימים. וואטסאפ לא נשמר כאן.
 */
const KEY = 'assistant_sms_on';
const DAYS = 7;

export async function listening() { return (await getSetting(KEY)) === '1'; }
export async function setListening(on: boolean) { await setSetting(KEY, on ? '1' : '', 'שלט רחוק'); }

/** מספר נייד ישראלי בצורה 9725XXXXXXXX, או ריק */
export function mobile(p: string) {
  const d = String(p || '').replace(/[^\d]/g, '').replace(/^00/, '').replace(/^0/, '972');
  return /^9725\d{8}$/.test(d) ? d : '';
}
/** קוד כניסה / סיסמה חד פעמית */
export function looksLikeCode(t: string) {
  return /(^|\D)\d{3}[-\s]?\d{1,5}(\D|$)/.test(t) && /(קוד|סיסמ|אימות|חד[- ]?פעמי|code|otp|passcode|password|verif)/i.test(t);
}

export async function keepSms(from: string, text: string, at?: number) {
  const phone = mobile(from), body = String(text || '').trim().slice(0, 1500);
  if (!phone || !body || looksLikeCode(body) || !(await listening())) return false;
  const when = new Date(at && Number.isFinite(at) ? Math.min(at, Date.now()) : Date.now());
  if (Date.now() - when.getTime() > DAYS * 864e5) return false;
  const sql = await db();
  // אותה הודעה מגיעה לפעמים פעמיים (SMS + התראה)
  await sql`insert into assistant_sms (at, phone, text) select ${when}, ${phone}, ${body}
    where not exists (select 1 from assistant_sms where phone = ${phone} and text = ${body} and abs(extract(epoch from (at - ${when}::timestamptz))) < 180)`;
  await sql`delete from assistant_sms where at < now() - make_interval(days => ${DAYS})`;
  return true;
}

export async function readSms(limit = 60) {
  const sql = await db();
  const [on, seen, rows] = await Promise.all([listening(), bridgeSeen(),
    sql`select id, at, phone, text from assistant_sms where at > now() - make_interval(days => ${DAYS}) order by at desc limit ${Math.min(200, Math.max(1, limit))}`]);
  return { on, seen, items: rows.map((r) => ({ id: r.id, at: r.at, phone: r.phone, text: r.text })) };
}
