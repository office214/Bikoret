import { db, audit } from './db';
import { NO_ANSWER } from './config';
import { normId } from './students';

/**
 * דף היציאות (באפליקציית המזכירות): מי שרשום ביציאה עכשיו מסומן "נרשם" בביקורת הפתוחה — בשני סוגי הביקורת.
 * רק תלמיד שעדיין בסטטוס ההתחלתי ולא סומן ידנית (או שסומן קודם ע"י דף היציאות). סימון ידני לא נדרס לעולם.
 * מי שסומן ע"י דף היציאות והיציאה שלו בוטלה / חזר מוקדם — חוזר לסטטוס ההתחלתי.
 */
export const EXITS_BY = 'דף יציאות';

type Out = { id: string; name: string; from: number; to: number };

export async function fetchOut(): Promise<Out[] | null> {
  const url = (process.env.MAZKIRUT_URL || '').replace(/\/$/, ''), key = process.env.EXITS_API_KEY || '';
  if (!url || !key) return null;
  const r = await fetch(`${url}/api/exits/out`, { headers: { 'x-exits-key': key }, cache: 'no-store', signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`דף היציאות לא ענה (${r.status})`);
  const j = (await r.json()) as { out?: Out[] };
  return j.out || [];
}

export async function syncExits(reviewId: number) {
  const sql = await db();
  const [rv] = await sql`select id, type, status, created_at from reviews where id = ${reviewId}`;
  if (!rv || rv.status !== 'open') return { skipped: 'closed' };
  const out = await fetchOut();
  if (!out) return { skipped: 'not-configured' };
  const ids = [...new Set(out.map((o) => normId(o.id)))];
  if (!ids.length) ids.push('-');   // (מערך ריק — בלי לשבור את השאילתה)
  const def = String(rv.type).startsWith('חיצונית') ? 'חסר' : NO_ANSWER;
  const marked = await sql`
    update entries e set status = 'נרשם', note = '', updated_at = clock_timestamp(), updated_by = ${EXITS_BY}
    from reviews r
    where r.id = e.review_id and e.review_id = ${reviewId} and e.student_id = any(${ids}) and e.status = ${def}
      and (e.updated_at <= r.created_at + interval '2 seconds' or e.updated_by = ${EXITS_BY})
    returning e.student_id`;
  const back = await sql`
    update entries set status = ${def}, updated_at = clock_timestamp(), updated_by = ${EXITS_BY}
    where review_id = ${reviewId} and status = 'נרשם' and updated_by = ${EXITS_BY} and not (student_id = any(${ids}))
    returning student_id`;
  if (marked.length || back.length) await audit(EXITS_BY, 'exits-sync', { reviewId, marked: marked.map((m) => m.student_id), back: back.map((b) => b.student_id) });
  return { out: out.length, marked: marked.length, back: back.length };
}
