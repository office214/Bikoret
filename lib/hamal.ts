import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';
import { config } from './config';
import { audit, db } from './db';
import { HttpError } from './http';
import { normId, normText, readCentralStudents, statusKind } from './students';
import { getUser, recordAttempt, tooManyAttempts, verifyLogin } from './auth';
import { getSetting } from './secure';

/** מצב בדיקה (מספר בדיקת SMS מוגדר): החמ"ל פתוח רק למי שמחובר לאפליקציית הביקורת — לא עם ת"ז */
export async function hamalTest() {
  return !!(await getSetting('sms_test_phone'));
}

/*
 * חמ"ל ביקורת אמת: בזמן ביקורת אמת פתוחה, תלמידים שכבר בישיבה נכנסים (עם ת"ז של תלמיד מהרשימה),
 * רואים מי עוד לא נמצא ומתקשרים אליו. "אני מתקשר" מסמן לכולם שמישהו כבר מטפל בו, ואחרי השיחה
 * מעדכנים מה הוא אמר — העדכון מופיע בחמ"ל ובאפליקציה של המזכירות (הסימון עצמו נשאר רק אצל המזכירות).
 */

export const HAMAL_COOKIE = 'bk_hamal';
export const HAMAL_STATES: Record<string, string> = {
  calling: 'מתקשר אליו עכשיו',
  coming: 'בדרך',
  noanswer: 'לא ענה',
  cant: 'לא יכול להגיע',
  other: 'עדכון',
};
/** "מתקשר עכשיו" שלא עודכן — אחרי 3 דקות כבר לא נחשב תפוס */
const CALLING_MINUTES = 3;

const isReal = (type: string) => type.startsWith('חיצונית');
function secret() {
  if (!config.authSecret) throw new Error('AUTH_SECRET לא מוגדר');
  return new TextEncoder().encode(config.authSecret + ':hamal');
}

async function openReal() {
  const sql = await db();
  const [r] = await sql`select id, type, time, date_heb from reviews where status = 'open'`;
  return r && isReal(r.type) ? r : null;
}

/** כל תלמידי 00 ו-02 מהמסד המרכזי (כל זמני הלימוד) — נשמר לכמה דקות, נקרא רק כשהת"ז לא ברשימת הביקורת הפתוחה */
let allCache: { at: number; byId: Map<string, { first: string; last: string }> } | null = null;
async function anyStudent(id: string) {
  if (!allCache || Date.now() - allCache.at > 10 * 60_000) {
    const byId = new Map<string, { first: string; last: string }>();
    for (const s of await readCentralStudents())
      if (s.id && ['00', '02'].includes(s.talmud) && statusKind(s.studyStatus)) byId.set(s.id, { first: s.firstName, last: s.lastName });
    allCache = { at: Date.now(), byId };
  }
  const s = allCache.byId.get(id);
  return s ? { student_id: id, first_name: s.first, last_name: s.last } : null;
}

/** כניסה עם ת"ז של כל תלמיד 00 או 02 — לא רק מי שברשימת הביקורת הפתוחה (בביקורת 00 גם חבר מ-02 עוזר, ולהפך) */
export async function hamalLogin(idRaw: string, ip: string) {
  const sql = await db();
  const [{ n }] = await sql`select count(*)::int as n from hamal_tries where ip = ${ip} and not ok and at > now() - interval '15 minutes'`;
  if (n >= 8) throw new HttpError(429, 'יותר מדי ניסיונות. נסו שוב בעוד רבע שעה.');
  const r = await openReal();
  if (!r) throw new HttpError(409, 'אין כרגע ביקורת אמת פתוחה');
  if (await hamalTest()) throw new HttpError(403, 'מצב בדיקה — כניסה למנהלים בלבד');
  const id = normId(idRaw);
  const [inList] = id ? await sql`select student_id, last_name, first_name from entries where review_id = ${r.id} and student_id = ${id}` : [];
  const me = inList || (id ? await anyStudent(id).catch((e) => { console.error('[hamal] central:', e); return null; }) : null);
  await sql`insert into hamal_tries (ip, ok) values (${ip}, ${!!me})`;
  await sql`delete from hamal_tries where at < now() - interval '1 day'`;
  if (!me) throw new HttpError(403, 'מספר הזהות לא נמצא ברשימת התלמידים');
  const name = `${me.first_name} ${me.last_name}`.trim();
  await audit('hamal:' + me.student_id, 'hamal-login', { reviewId: r.id, student: me.student_id });
  const token = await new SignJWT({ rid: r.id, sid: me.student_id, name })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('8h').sign(secret());
  return { token, name };
}

/** מצב בדיקה: כניסה עם הסיסמה של אפליקציית הביקורת (מנהלים בלבד) */
export async function hamalAdminLogin(pw: string, ip: string) {
  if (await tooManyAttempts(ip)) throw new HttpError(429, 'יותר מדי ניסיונות. נסו שוב בעוד רבע שעה.');
  const r = await openReal();
  if (!r) throw new HttpError(409, 'אין כרגע ביקורת אמת פתוחה');
  const role = pw ? await verifyLogin(pw) : null;
  await recordAttempt(ip, !!role);
  if (!role) throw new HttpError(403, 'מצב בדיקה — כניסה למנהלים בלבד. הסיסמה שגויה.');
  await audit('hamal:admin', 'hamal-login', { reviewId: r.id, test: true });
  const token = await new SignJWT({ rid: r.id, sid: 'app:' + role, name: 'מזכירות', test: true })
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('8h').sign(secret());
  return { token, name: 'מזכירות' };
}

/** מי מחובר לחמ"ל — רק לביקורת האמת שפתוחה עכשיו */
export async function hamalUser() {
  const test = await hamalTest();
  {
    // מי שכבר מחובר לאפליקציית הביקורת (מזכירות) באותו דפדפן — נכנס בלי להקליד שוב
    const r = await openReal();
    const user = r ? await getUser() : null;
    if (r && user) return { rid: r.id as number, sid: 'app:' + user.email, name: user.name.slice(0, 60), review: r };
  }
  const t = (await cookies()).get(HAMAL_COOKIE)?.value;
  if (!t) return null;
  try {
    const { payload } = await jwtVerify(t, secret());
    const r = await openReal();
    if (!r || r.id !== payload.rid) return null;
    if (test && !payload.test) return null; // במצב בדיקה — רק כניסת מנהלים
    return { rid: r.id as number, sid: String(payload.sid), name: String(payload.name || '').slice(0, 60), review: r };
  } catch { return null; }
}

const localPhone = (p: string) => {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('972')) d = '0' + d.slice(3);
  if (d.length === 9 && d.startsWith('5')) d = '0' + d;
  return d;
};

/** מי עוד לא נמצא (חסר / לא ענה), עם הטלפון והעדכון האחרון מהחמ"ל */
export async function hamalList(reviewId: number) {
  const sql = await db();
  const rows = await sql`
    select e.student_id, e.last_name, e.first_name, e.phone, e.status, e.note,
      h.caller_id, h.caller, h.state, h.note as call_note, h.at,
      (h.state = 'calling' and h.at > now() - make_interval(mins => ${CALLING_MINUTES})) as busy,
      extract(epoch from now() - h.at)::int as ago
    from entries e left join hamal_calls h on h.review_id = e.review_id and h.student_id = e.student_id
    where e.review_id = ${reviewId} and e.status in ('חסר', 'לא ענה')
    order by e.last_name, e.first_name`;
  return rows.map((r) => ({
    id: r.student_id as string, name: `${r.last_name} ${r.first_name}`.trim(), phone: localPhone(r.phone),
    note: (r.note as string) || '',
    call: r.caller ? { by: r.caller as string, byId: r.caller_id as string, state: r.state as string, note: r.call_note as string, busy: !!r.busy, ago: r.ago as number } : null,
  }));
}

/** כמה נוכחים מתוך כולם — לאחוז הנוכחות בחמ"ל (נוכח / בישוב / מילואים / אשפוז / חתונה, כמו באפליקציה) */
export async function hamalStats(reviewId: number) {
  const sql = await db();
  const [r] = await sql`
    select count(*)::int as total,
      count(*) filter (where status in ('נוכח', 'בישוב', 'מילואים', 'אשפוז', 'חתונה'))::int as present
    from entries where review_id = ${reviewId}`;
  return { total: r.total as number, present: r.present as number };
}

/** עדכוני החמ"ל לביקורת (לאפליקציה של המזכירות) */
export async function hamalCalls(reviewId: number) {
  const sql = await db();
  const rows = await sql`
    select student_id, caller, state, note, extract(epoch from now() - at)::int as ago,
      (state = 'calling' and at > now() - make_interval(mins => ${CALLING_MINUTES})) as busy
    from hamal_calls where review_id = ${reviewId}`;
  return rows.map((r) => ({ id: r.student_id as string, by: r.caller as string, state: r.state as string, note: r.note as string, ago: r.ago as number, busy: !!r.busy }));
}

export async function hamalAct(u: { rid: number; sid: string; name: string }, act: { action: string; id?: string; state?: string; note?: string }) {
  const sql = await db();
  const id = normId(act.id || '');
  if (!id) throw new HttpError(400, 'חסר תלמיד');
  if (act.action === 'claim') {
    await sql`
      insert into hamal_calls (review_id, student_id, caller_id, caller, state, note)
      values (${u.rid}, ${id}, ${u.sid}, ${u.name}, 'calling', '')
      on conflict (review_id, student_id) do update set caller_id = excluded.caller_id, caller = excluded.caller, state = 'calling', at = now()`;
    return { ok: true };
  }
  if (act.action === 'report') {
    const state = act.state && act.state in HAMAL_STATES && act.state !== 'calling' ? act.state : 'other';
    const note = normText(act.note || '').slice(0, 100);
    if (state === 'other' && !note) throw new HttpError(400, 'כתבו בקצרה מה הוא אמר');
    await sql`
      insert into hamal_calls (review_id, student_id, caller_id, caller, state, note)
      values (${u.rid}, ${id}, ${u.sid}, ${u.name}, ${state}, ${note})
      on conflict (review_id, student_id) do update set caller_id = excluded.caller_id, caller = excluded.caller, state = excluded.state, note = excluded.note, at = now()`;
    return { ok: true };
  }
  if (act.action === 'release') {
    await sql`delete from hamal_calls where review_id = ${u.rid} and student_id = ${id} and caller_id = ${u.sid} and state = 'calling'`;
    return { ok: true };
  }
  throw new HttpError(400, 'פעולה לא מוכרת');
}
