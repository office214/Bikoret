// זמני — ניתוח חד-פעמי של היסטוריית הזיהוי הקולי. יימחק מיד אחרי השימוש.
import { createHash } from 'crypto';
import { db } from '@/lib/db';
export const dynamic = 'force-dynamic';
const H = '05858e1d777960c04e2c2a7b5273fbfd6165f71c2aa5c90a25339e56a0bdd4e1';
export async function GET(req: Request) {
  const t = new URL(req.url).searchParams.get('t') || '';
  if (createHash('sha256').update(t).digest('hex') !== H) return new Response('no', { status: 404 });
  const sql = await db();
  const reviews = await sql`select r.id, r.type, r.created_at from reviews r where exists (select 1 from voice_log v where v.review_id = r.id) order by r.id desc limit 3`;
  const out = [];
  for (const r of reviews) {
    const roster = await sql`select student_id as id, last_name, first_name, status, updated_by from entries where review_id = ${r.id} order by last_name, first_name`;
    const log = await sql`select id, sess, at, text, names from voice_log where review_id = ${r.id} order by sess, at, id`;
    const items = await sql`select at, heard, ids, why, done from voice_items where review_id = ${r.id} order by at, id`;
    out.push({ review: r, roster, log, items });
  }
  return Response.json(out);
}
