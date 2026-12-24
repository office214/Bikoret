import { db, audit } from './db';
import { HttpError } from './http';
import { roshToken, SMS_TEST_KEY } from './reviews';
import { getSetting, setSetting } from './secure';
import { trySendPush } from './push';
import { greeting, normalizePhone, relaySend, waRecipients, type WaRecipient } from './whatsapp';

/*
 * עדכון בוואטסאפ אחרי סגירת ביקורת — מיידי או מתוזמן ליום ושעה.
 * מתוזמן: שורה לכל נמען, במרווח של כמה דקות בין אחד לשני (לא יוצאים יחד); כל אחד מקבל את הנוסח האישי שלו.
 * נבדק בכל רענון של האפליקציה ובבדיקה התקופתית (/api/cron/reminders). כל שורה נשלחת פעם אחת: done_at מתעדכן לפני השליחה.
 */

const typeLabel = (t: string) => t.replace(/^חיצונית/, 'ביקורת אמת').replace(/^פנימית$/, 'ביקורת פנימית');
const DEFAULT_ORIGIN = process.env.APP_URL || 'https://bikoret-gray.vercel.app';

/** שליחה לנמען אחד (נוסח אישי + תוצאות + קישור למסך ראש הישיבה). מצב בדיקה: רק למספר הבדיקה */
export async function sendUpdateTo(reviewId: number, x: WaRecipient, origin: string, by: string) {
  const sql = await db();
  const [r] = await sql`select number, type, date_heb, time, pct::float as pct, passed, chaser, lo_ana, nirsham, bishuv, status from reviews where id = ${reviewId}`;
  if (!r) throw new Error('הביקורת לא נמצאה');
  if (r.status !== 'closed') throw new Error('הביקורת עוד לא נסגרה');
  const phone = normalizePhone(x.phone);
  if (!phone) throw new Error(`אין מספר טלפון ל${x.name || 'נמען'} (ניהול ← מסך ראש הישיבה)`);
  const testPhone = normalizePhone(String((await getSetting(SMS_TEST_KEY)) || ''));
  const pct = r.pct === null ? '' : `נוכחות ${Math.round(r.pct * 1000) / 10}%`;
  const result = r.passed === null ? '' : r.passed ? 'עובר ✓' : 'נכשל ✗';
  const token = await roshToken(false, by);
  const text = [
    greeting(x, r.number),
    '',
    `${typeLabel(r.type)} · ${r.date_heb} ${r.time}${pct || result ? ' — ' + [pct, result].filter(Boolean).join(' · ') : ''}`,
    `חסר ${r.chaser} · לא ענה ${r.lo_ana} · נרשם ${r.nirsham} · בישוב ${r.bishuv}`,
    ...(token ? ['', `${origin}/rosh/${token}`] : []),
  ].join('\n');
  if (testPhone) await relaySend({ phone: testPhone }, `🧪 מצב בדיקה – ההודעה הייתה אמורה להגיע אל: ${x.name || phone}\n\n${text}`, `${x.name} – בדיקה`);
  else await relaySend({ phone }, text, x.name);
  await audit(by, testPhone ? 'wa-update-test' : 'wa-update-sent', { reviewId, number: r.number, to: x.name });
}

/** תזמון: לכל נמען שורה, בהפרשים של 4–7 דקות. מחליף תזמון קודם שעוד לא יצא */
export async function scheduleWaUpdates(reviewId: number, atRaw: string, user: string, origin: string) {
  const at = new Date(atRaw);
  if (!Number.isFinite(at.getTime())) throw new HttpError(400, 'תאריך או שעה לא תקינים');
  if (at.getTime() - Date.now() < 60_000) throw new HttpError(400, 'השעה כבר עברה — בחרו מועד מאוחר יותר');
  if (at.getTime() - Date.now() > 30 * 86400_000) throw new HttpError(400, 'אפשר לתזמן עד 30 יום קדימה');
  const sql = await db();
  const [rv] = await sql`select id from reviews where id = ${reviewId} and status = 'closed'`;
  if (!rv) throw new HttpError(409, 'הביקורת עוד לא נסגרה');
  const list = (await waRecipients()).filter((x) => normalizePhone(x.phone));
  if (!list.length) throw new HttpError(400, 'אין מספרי טלפון לנמענים (ניהול ← מסך ראש הישיבה)');
  await sql`delete from wa_update_schedule where review_id = ${reviewId} and done_at is null`;
  let t = at.getTime();
  for (const x of list) {
    await sql`insert into wa_update_schedule (review_id, at, rcpt, origin, by_user) values (${reviewId}, ${new Date(t)}, ${sql.json({ name: x.name, phone: x.phone, greet: x.greet || '' })}, ${origin}, ${user})`;
    t += (4 + Math.floor(Math.random() * 4)) * 60_000;
  }
  await audit(user, 'wa-update-schedule', { reviewId, at: at.toISOString(), to: list.length });
  return { ok: true, at: at.toISOString(), names: list.map((x) => x.name) };
}

export async function pendingWaUpdates(reviewId?: number) {
  const sql = await db();
  return sql`select u.id, u.review_id, r.number, u.at, u.rcpt->>'name' as name from wa_update_schedule u join reviews r on r.id = u.review_id
    where u.done_at is null ${reviewId ? sql`and u.review_id = ${reviewId}` : sql``} order by u.at`;
}

export async function cancelWaUpdates(reviewId: number, user: string) {
  const sql = await db();
  const r = await sql`delete from wa_update_schedule where review_id = ${reviewId} and done_at is null returning id`;
  if (r.length) await audit(user, 'wa-update-schedule-cancel', { reviewId });
  return { ok: true, cancelled: r.length };
}

/** חד-פעמי: הביקורת שנסגרה בלילה של 24→25.12.2026 — עדכון לרבנים ב-9:00 בבוקר (שישי). לא נוגע בשום דבר אחרי המועד */
async function seedOnce() {
  const KEY = 'wa_seed_20261225';
  if (Date.now() > Date.parse('2026-12-25T07:00:00Z')) return;   // 9:00 שעון ישראל
  if (await getSetting(KEY)) return;
  const sql = await db();
  const [rv] = await sql`select id from reviews where status = 'closed' and closed_at > now() - interval '10 hours' order by closed_at desc limit 1`;
  if (!rv) return;   // עוד לא נסגרה — ינסה שוב בבדיקה הבאה
  await setSetting(KEY, String(rv.id), 'seed');
  const [has] = await sql`select 1 from wa_update_schedule where review_id = ${rv.id} limit 1`;
  if (!has) await scheduleWaUpdates(Number(rv.id), '2026-12-25T07:00:00Z', 'תזמון חד-פעמי', DEFAULT_ORIGIN);
}

let lastCheck = 0;
/** שולח את מה שהגיע זמנו */
export async function runDueWaUpdates(force = false) {
  if (!force && Date.now() - lastCheck < 20_000) return 0;
  lastCheck = Date.now();
  await seedOnce().catch((e) => console.error('[wa-seed]', e));
  const sql = await db();
  const due = await sql`update wa_update_schedule set done_at = now() where done_at is null and at <= now() returning id, review_id, rcpt, origin, by_user`;
  for (const d of due) {
    let result = 'נשלח';
    try {
      await sendUpdateTo(Number(d.review_id), d.rcpt as WaRecipient, String(d.origin), String(d.by_user));
    } catch (e) {
      result = 'נכשל: ' + (e instanceof Error ? e.message : String(e));
      await trySendPush('admin', { title: `עדכון מתוזמן ל${(d.rcpt as WaRecipient).name || 'נמען'} בוואטסאפ לא נשלח`, body: `${result}\nאפשר לשלוח ידנית`, url: '/', tag: `wa-upd-${d.id}` });
    }
    await sql`update wa_update_schedule set result = ${result} where id = ${d.id}`;
  }
  return due.length;
}
