import { db, audit } from './db';
import { HttpError } from './http';
import { sendReviewSms } from './reviews';
import { trySendPush } from './push';

/*
 * SMS ל"לא ענו" בשעה שנבחרה: נשמר בבסיס הנתונים ונשלח בזמן גם כשהאפליקציה סגורה —
 * נבדק בכל רענון של מסך הביקורת (כל כמה שניות, מוגבל לפעם ב-20 שניות) ובבדיקה התקופתית (/api/cron/reminders).
 * כל תזמון נשלח פעם אחת בלבד: השורה מסומנת "בוצע" באופן אטומי לפני השליחה.
 */

export async function scheduledSms(reviewId: number) {
  const sql = await db();
  const [r] = await sql`select at from sms_schedule where review_id = ${reviewId} and done_at is null`;
  return r ? { at: new Date(r.at).toISOString() } : null;
}

export async function scheduleSms(reviewId: number, atRaw: string, user: string) {
  const at = new Date(atRaw);
  if (!Number.isFinite(at.getTime())) throw new HttpError(400, 'שעה לא תקינה');
  const ms = at.getTime() - Date.now();
  if (ms < 60_000) throw new HttpError(400, 'השעה כבר עברה — בחרו שעה מאוחרת יותר');
  if (ms > 24 * 3600_000) throw new HttpError(400, 'אפשר לתזמן עד 24 שעות קדימה');
  const sql = await db();
  const [rv] = await sql`select id from reviews where id = ${reviewId} and status = 'open'`;
  if (!rv) throw new HttpError(409, 'אין ביקורת פתוחה');
  await sql`
    insert into sms_schedule (review_id, kind, at, by_user) values (${reviewId}, 'noanswer', ${at}, ${user})
    on conflict (review_id) do update set at = excluded.at, by_user = excluded.by_user, created_at = now(), done_at = null, result = null`;
  await audit(user, 'sms-schedule', { reviewId, at: at.toISOString() });
  return { ok: true, at: at.toISOString() };
}

export async function cancelScheduledSms(reviewId: number, user: string) {
  const sql = await db();
  const r = await sql`delete from sms_schedule where review_id = ${reviewId} and done_at is null returning review_id`;
  if (r.length) await audit(user, 'sms-schedule-cancel', { reviewId });
  return { ok: true, cancelled: r.length > 0 };
}

let lastCheck = 0;
/** שולח את מה שהגיע זמנו */
export async function runDueSms(force = false) {
  if (!force && Date.now() - lastCheck < 20_000) return 0;
  lastCheck = Date.now();
  const sql = await db();
  const due = await sql`
    update sms_schedule set done_at = now()
    where done_at is null and at <= now() returning review_id, by_user`;
  for (const d of due) {
    let result: string;
    try {
      const r = await sendReviewSms(d.review_id, 'noanswer', true, `מתוזמן · ${d.by_user}`);
      result = `נשלחו ${r.sent}` + (r.errors.length ? ` · ${r.errors.length} שגיאות` : '');
      await trySendPush('admin', { title: 'SMS מתוזמן ל"לא ענו" יצא ✓', body: r.target ? `נשלח ל-${r.sent} תלמידים` : 'כבר אין מי שלא ענה — לא נשלח כלום', url: '/', tag: `sms-sched-${d.review_id}` });
    } catch (e) {
      result = 'נכשל: ' + (e as Error).message;
      await trySendPush('admin', { title: 'SMS מתוזמן לא יצא', body: (e as Error).message, url: '/', tag: `sms-sched-${d.review_id}` });
    }
    await sql`update sms_schedule set result = ${result} where review_id = ${d.review_id}`;
  }
  return due.length;
}
