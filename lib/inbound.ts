import { randomBytes } from 'crypto';
import { db, audit } from './db';
import { getSetting, setSetting } from './secure';

/*
 * קליטת תשובות SMS של תלמידים.
 * אפליקציית העברה בטלפון של המזכירות (אנדרואיד) שולחת כל SMS נכנס לכתובת סודית במערכת.
 * המערכת מזהה את התלמיד לפי מספר הטלפון (מתוך הביקורת הפתוחה) ואת התשובה לפי הטקסט:
 *   1 / "בישוב"                       → בישוב
 *   2 / "מחוץ לישוב" / "לא בישוב" / "בחוץ" → חסר
 * מי שמסומן חסר וכתב סיבה — הסיבה נשמרת כהערה על "חסר".
 * מסמנים רק תלמיד שעדיין "לא ענה" (מי שכבר סומן נוכח — לא נוגעים), או שסומן קודם אוטומטית מ-SMS (תיקון).
 * תשובה שלא זוהתה — נשארת ברשימה לאישור בלחיצה אחת.
 */

export const AUTO_BY = 'תשובת SMS';
const KEY = 'sms_inbound_key';

export async function inboundKey(create: boolean, by: string): Promise<string> {
  let k = await getSetting(KEY);
  if (!k && create) { k = randomBytes(18).toString('base64url'); await setSetting(KEY, k, by); }
  return k;
}
export async function rotateInboundKey(by: string) {
  const k = randomBytes(18).toString('base64url');
  await setSetting(KEY, k, by);
  return k;
}

/** 9 הספרות האחרונות — 0501234567 / +972501234567 / 972-50-123-4567 משתווים */
const tail9 = (p: string) => String(p || '').replace(/\D/g, '').slice(-9);

/** מה התלמיד ענה: 'בישוב' / 'חסר' / null (לא ברור) */
export function parseReply(raw: string): 'בישוב' | 'חסר' | null {
  const t = String(raw || '')
    .replace(/[֑-ׇ]/g, '')               // ניקוד
    .replace(/[״"'׳`.,!?;:()\-–—_*]/g, ' ')
    .replace(/יישוב/g, 'ישוב')
    .toLowerCase().replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (/^[1١]$/.test(t)) return 'בישוב';
  if (/^[2٢]$/.test(t)) return 'חסר';
  const out = /(מחוץ ל?ה?ישוב|מחוץ|בחוץ|לא ב?ה?ישוב|אינני ב?ישוב|אני לא בישוב|off campus|off|outside|not on campus|out of (the )?(campus|yishuv|town))/.test(t);
  const inn = /(ב?ה?ישוב|on campus|in (the )?(campus|yishuv|town))/.test(t);
  if (out) return 'חסר';
  if (inn) return 'בישוב';
  // רק ספרה אחת בתחילת ההודעה ("1 תודה", "2.")
  const m = t.match(/^([12])(\s|$)/);
  if (m) return m[1] === '1' ? 'בישוב' : 'חסר';
  return null;
}

/**
 * הסיבה שהתלמיד כתב (למי שמסומן חסר) — נשמרת כהערה על "חסר", כמו בלחיצה ארוכה על "חסר".
 * "2" או "מחוץ לישוב" לבד — בלי הערה. "2 - בחתונה של אחי" → "בחתונה של אחי".
 */
export function reasonOf(raw: string): string {
  let t = String(raw || '').replace(/\s+/g, ' ').trim();
  t = t.replace(/^[2٢](?=\s|$|[-–—.,:)])\s*[-–—.,:)]*\s*/, '').trim();
  const bare = t.replace(/[\u0591-\u05C7]/g, '').replace(/[״"'׳`.,!?;:()\-–—_*]/g, ' ').replace(/יישוב/g, 'ישוב').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!bare || /^(אני )?(נמצא |הייתי |הייתה )?(מחוץ ל?ה?ישוב|מחוץ|בחוץ|לא ב?ה?ישוב|לא נמצא ב?ישוב|off campus|off|outside|not on campus)( תודה)?$/.test(bare)) return '';
  if (!/[\p{L}]/u.test(t)) return '';
  return t.slice(0, 120);
}

type Result = 'applied' | 'kept' | 'unclear' | 'unknown' | 'no_review' | 'multi';

/** הודעה נכנסת אחת: נשמרת, ואם אפשר — מסמנת את התלמיד */
export async function handleInbound(fromRaw: string, text: string): Promise<{ result: Result; student?: string; status?: string }> {
  const sql = await db();
  const from = String(fromRaw || '').trim().slice(0, 40);
  const body = String(text || '').trim().slice(0, 1000);
  const parsed = parseReply(body);
  const [review] = await sql`select id, created_at from reviews where status = 'open'`;
  const save = (result: Result, extra: { student_id?: string; student?: string; prev?: string } = {}) => sql`
    insert into sms_inbox (phone, text, review_id, student_id, student, parsed, result, prev_status)
    values (${from}, ${body}, ${review?.id ?? null}, ${extra.student_id ?? null}, ${extra.student ?? null}, ${parsed}, ${result}, ${extra.prev ?? null})`;
  if (!review) { await save('no_review'); return { result: 'no_review' }; }
  const t9 = tail9(from);
  const matches = t9.length === 9 ? await sql`
    select student_id, first_name, last_name, status, updated_by from entries
    where review_id = ${review.id} and right(regexp_replace(phone, '\\D', '', 'g'), 9) = ${t9}` : [];
  if (!matches.length) { await save('unknown'); return { result: 'unknown' }; }
  if (matches.length > 1) {
    await save('multi', { student: matches.map((m) => `${m.last_name} ${m.first_name}`).join(' / ') });
    return { result: 'multi' };
  }
  const e = matches[0];
  const name = `${e.last_name} ${e.first_name}`;
  if (!parsed) { await save('unclear', { student_id: e.student_id, student: name, prev: e.status }); return { result: 'unclear', student: name }; }
  // מסמנים רק מי שעוד "לא ענה", או מי שסומן קודם מ-SMS (התלמיד תיקן את עצמו)
  const [u] = await sql`
    update entries set status = ${parsed}, note = ${parsed === 'חסר' ? reasonOf(body) : ''}, updated_at = clock_timestamp(), updated_by = ${AUTO_BY}
    where review_id = ${review.id} and student_id = ${e.student_id}
      and (status = 'לא ענה' or (updated_by = ${AUTO_BY} and status in ('בישוב', 'חסר')))
    returning status`;
  await save(u ? 'applied' : 'kept', { student_id: e.student_id, student: name, prev: e.status });
  if (u) await audit(AUTO_BY, 'sms-reply-mark', { reviewId: review.id, student: e.student_id, status: parsed });
  return { result: u ? 'applied' : 'kept', student: name, status: parsed };
}

/** התשובות של הביקורת הפתוחה — לפס במסך הביקורת */
export async function reviewReplies(reviewId: number) {
  const sql = await db();
  return sql`
    select id, at, phone, text, student_id, student, parsed, result, prev_status, handled from sms_inbox
    where review_id = ${reviewId} order by at desc limit 100`;
}

/** תשובה לא ברורה: המזכירות בוחרת מה לסמן (או מתעלמת) */
export async function resolveReply(id: number, status: string | null, user: string) {
  const sql = await db();
  const [m] = await sql`select review_id, student_id, text from sms_inbox where id = ${id}`;
  if (!m) throw new Error('ההודעה לא נמצאה');
  if (status && m.student_id) {
    const rows = await sql`
      update entries e set status = ${status}, note = ${status === 'חסר' ? reasonOf(m.text) : ''}, updated_at = clock_timestamp(), updated_by = ${user}
      from reviews r where e.review_id = ${m.review_id} and e.student_id = ${m.student_id} and r.id = e.review_id and r.status = 'open'
      returning e.student_id`;
    if (!rows.length) throw new Error('הביקורת כבר נסגרה');
  }
  await sql`update sms_inbox set handled = true where id = ${id}`;
}

/** לבדיקה בהגדרות: מתי הגיעה ההודעה האחרונה, והאחרונות */
export async function inboxStatus() {
  const sql = await db();
  const rows = await sql`select at, phone, text, student, parsed, result from sms_inbox order by at desc limit 8`;
  return rows;
}
