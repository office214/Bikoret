import { db } from './db';
import { openWindow } from './inbound';

/*
 * קריאה ישירה מהוואטסאפ: כל עוד הביקורת הפנימית פתוחה (וחלון הקליטה שלה), אפליקציית המזכירות מחזיקה את החיבור שלה
 * לוואטסאפ פתוח ומעבירה לכאן מיד כל תשובה של תלמיד מהביקורת (‎/api/inbound/wa). המסך של הביקורת מזכיר לה כל דקה.
 */
let last = 0;
export async function pingWaListen(reviewId: number) {
  if (Date.now() - last < 60_000) return;
  const base = (process.env.MAZKIRUT_URL || '').replace(/\/$/, ''), key = process.env.EXITS_API_KEY || '';
  if (!base || !key) return;
  const w = await openWindow();
  if (!w || w.id !== reviewId) return;
  last = Date.now();
  const sql = await db();
  const rows = await sql<{ p: string }[]>`select distinct right(regexp_replace(phone, '\D', '', 'g'), 9) as p from entries where review_id = ${reviewId} and coalesce(phone, '') <> ''`;
  const numbers = rows.map((r) => r.p).filter((p) => p.length === 9);
  if (!numbers.length) return;
  const r = await fetch(`${base}/api/wa/listen`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-exits-key': key }, body: JSON.stringify({ numbers, until: w.until }) }).catch(() => null);
  if (!r?.ok) console.warn('[wa-listen] ping failed', r?.status);
}
